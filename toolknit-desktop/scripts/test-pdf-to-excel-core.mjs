import assert from 'node:assert/strict';
import { extractPdfTextTable, readPdfTableSections } from '../src/features/document-capture/pdf-table.js';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractOcrTextTable } from '../src/features/document-capture/ocr-table.js';
import { MAX_TABLE_CELL_LENGTH } from '../src/features/document-capture/table-limits.js';
import { PDF_TO_EXCEL_MAX_INPUT_BYTES } from '../src/features/pdf-to-excel/limits.js';

assert.equal(PDF_TO_EXCEL_MAX_INPUT_BYTES, 50 * 1024 * 1024);

const item = (str, x, y, width = 48, height = 12) => ({
  str,
  width,
  height,
  transform: [height, 0, 0, height, x, y]
});

const table = extractPdfTextTable([
  item('Name', 40, 220), item('Amount', 190, 220),
  item('Books', 40, 200), item('12.50', 190, 200),
  item('Pens', 40, 180), item('3.00', 190, 180)
]);

assert.deepEqual(table.values, [
  ['Name', 'Amount'],
  ['Books', '12.50'],
  ['Pens', '3.00']
]);

const oneColumn = extractPdfTextTable([
  item('First line', 40, 120), item('Second line', 40, 100)
]);
assert.deepEqual(oneColumn.values, [['First line'], ['Second line']]);
const compactColumns = extractPdfTextTable([
  item('A', 40, 150, 7), item('B', 70, 150, 7),
  item('1', 40, 120, 7), item('2', 70, 120, 7)
]);
assert.deepEqual(compactColumns.values, [['A', 'B'], ['1', '2']]);

const offsetRightCell = extractPdfTextTable([
  item('A', 40, 150, 7), item('B', 230, 150, 7),
  item('1', 40, 120, 7), item('2', 231, 121, 7),
  item('3', 40, 90, 7), item('4', 230, 90, 7)
]);
assert.deepEqual(offsetRightCell.values, [['A', 'B'], ['1', '2'], ['3', '4']]);

const sparseColumn = extractPdfTextTable([
  item('A', 40, 150, 7), item('B', 230, 150, 7), item('1', 40, 120, 7)
]);
assert.deepEqual(sparseColumn.values, [['A', 'B'], ['1', '']]);
assert.deepEqual(extractPdfTextTable([]).values, []);
assert.throws(() => extractPdfTextTable([item('x'.repeat(MAX_TABLE_CELL_LENGTH + 1), 40, 120)]), /capture:cell-size/);

const nativePdfItems = [
  item('Name', 40, 150), item('Amount', 230, 150),
  item('Books', 40, 120), item('12', 230, 120)
];
async function inspectPdfPage(items, operations) {
  return readPdfTableSections({ getPage: async () => ({
    view: [0, 0, 580, 255],
    getViewport: () => ({ width: 580, height: 255, transform: [1, 0, 0, -1, 0, 255],
      convertToViewportPoint: (x, y) => [x, 255 - y] }),
    getTextContent: async () => ({ items }),
    getOperatorList: async () => ({
      fnArray: operations.map(([name]) => OPS[name]),
      argsArray: operations.map(([, args]) => args)
    }),
    cleanup() {}
  }) }, 1, { check() {} });
}
const logoTable = await inspectPdfPage(nativePdfItems, [
  ['save'], ['transform', [1, 0, 0, 1, 40, 220]], ['transform', [30, 0, 0, 30, 0, 0]],
  ['paintImageXObject', ['logo', 100, 100]], ['restore'], ['restore']
]);
assert.equal(logoTable.length, 1, 'a small logo must not replace a vector-text table with OCR');
assert.deepEqual(logoTable[0].table.values, [['Name', 'Amount'], ['Books', '12']]);

const edgeText = [item('Inventory', 40, 230), item('2026', 430, 230),
  item('Internal', 40, 10), item('Page 1', 430, 10)];
const scanWithEdgeText = await inspectPdfPage(edgeText, [
  ['save'], ['transform', [580, 0, 0, 255, 0, 0]], ['paintImageXObject', ['scan', 840, 330]], ['restore']
]);
assert.equal(scanWithEdgeText.length, 1);
assert.deepEqual(scanWithEdgeText[0].crop, { x: 0, y: 0, width: 1, height: 1 },
  'a page-sized raster must request OCR even with native header and footer text');
assert.equal(scanWithEdgeText[0].masks.length, 4);

const ocrLine = (left, right, y, offset = 0) => ({
  text: left + ' ' + right,
  x: 50,
  y,
  width: 410,
  height: 16,
  words: [
    { text: left, x: 50 + offset, y, width: 70, height: 16 },
    { text: right, x: 390 + offset, y, width: 70, height: 16 }
  ]
});
assert.deepEqual(extractOcrTextTable({ width: 600, height: 300, lines: [
  ocrLine('Name', 'Amount', 40), ocrLine('Books', '12.50', 90, 28), ocrLine('Pens', '3.00', 140, -25)
]}).values, [
  ['Name', 'Amount'], ['Books', '12.50'], ['Pens', '3.00']
]);

const crowded = Array.from({ length: 52 }, (_, index) => item(`C${index}`, index * 100, 100));
assert.throws(() => extractPdfTextTable(crowded), /capture:grid-size/);

console.log('PASS PDF text extraction groups positioned content into reviewable Excel rows and columns');
