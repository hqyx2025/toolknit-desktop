import { MAX_TABLE_CELL_LENGTH } from './table-limits.js';

const MAX_ROWS = 1200;
const MAX_COLUMNS = 50;

function textFragments(items) {
  return items.flatMap(item => {
    if (typeof item?.str !== 'string' || !item.str.trim() || !Array.isArray(item.transform)) return [];
    const x = Number(item.transform[4]);
    const y = Number(item.transform[5]);
    const height = Math.abs(Number(item.transform[3])) || Number(item.height) || 10;
    const width = Number(item.width);
    if (![x, y, height, width].every(Number.isFinite) || height <= 0 || width < 0) return [];
    return [{ text: item.str.trim(), x, y, height, width }];
  });
}

function groupRows(fragments) {
  const rows = [];
  for (const fragment of fragments.sort((left, right) => right.y - left.y || left.x - right.x)) {
    let row = rows.at(-1);
    const tolerance = Math.max(2, fragment.height * 0.35);
    if (!row || Math.abs(row.y - fragment.y) > tolerance) {
      row = { y: fragment.y, height: fragment.height, fragments: [] };
      rows.push(row);
    }
    row.fragments.push(fragment);
    row.height = Math.max(row.height, fragment.height);
  }
  return rows;
}

function splitCells(row) {
  const cells = [];
  for (const fragment of row.fragments) {
    const previous = cells.at(-1);
    const gap = previous ? fragment.x - (previous.x + previous.width) : Infinity;
    if (!previous || gap > Math.max(12, row.height * 1.6)) {
      cells.push({ text: fragment.text, x: fragment.x, width: fragment.width });
    } else {
      previous.text += ` ${fragment.text}`;
      previous.width = Math.max(previous.x + previous.width, fragment.x + fragment.width) - previous.x;
    }
  }
  return cells;
}

function columnAnchors(rows) {
  const positions = rows.flatMap(row => row.cells.map(cell => cell.x)).sort((a, b) => a - b);
  const clusters = [];
  for (const x of positions) {
    const nearest = clusters.at(-1);
    if (nearest && x - nearest.last <= 18) {
      nearest.total += x;
      nearest.count += 1;
      nearest.last = x;
    } else {
      clusters.push({ x, last: x, total: x, count: 1 });
    }
  }
  const repeated = clusters.filter(cluster => cluster.count >= 2);
  const selected = repeated.length
    ? repeated
    : (rows.length === 1 ? clusters : []);
  return selected.map(cluster => cluster.total / cluster.count);
}

export function extractPdfTextTable(items) {
  const rows = groupRows(textFragments(items)).map(row => ({ ...row, cells: splitCells(row) }));
  if (!rows.length) return { values: [], rows: [], columns: [] };
  if (rows.length > MAX_ROWS) throw new Error('capture:grid-size');

  const anchors = columnAnchors(rows);
  if (anchors.length > MAX_COLUMNS) throw new Error('capture:grid-size');
  const columns = anchors.length ? anchors : [0];
  if (rows.length * columns.length > MAX_ROWS) throw new Error('capture:grid-size');
  const values = rows.map(row => {
    const cells = Array.from({ length: columns.length }, () => '');
    for (const cell of row.cells) {
      let column = columns.findIndex(anchor => Math.abs(cell.x - anchor) <= 32);
      if (column < 0) column = columns.reduce((best, anchor, index) =>
        Math.abs(cell.x - anchor) < Math.abs(cell.x - columns[best]) ? index : best, 0);
      cells[column] = cells[column] ? `${cells[column]} ${cell.text}` : cell.text;
    }
    return cells;
  });
  if (values.some(row => row.some(value => value.length > MAX_TABLE_CELL_LENGTH))) throw new Error('capture:cell-size');
  return { values, rows: [], columns: [] };
}

export async function readPdfTable(pdf, pageNumber, operation) {
  operation.check();
  const page = await pdf.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    operation.check();
    const table = extractPdfTextTable(content.items);
    if (table.values.length > 1 && table.values[0]?.length > 1) return table;

    const [{ OPS }, operatorList] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'), page.getOperatorList()
    ]);
    operation.check();
    const imageOperations = new Set(Object.keys(OPS)
      .filter(name => name.startsWith('paint') && name.toLowerCase().includes('image'))
      .map(name => OPS[name]));
    const hasRasterImages = operatorList.fnArray.some(operation => imageOperations.has(operation));
    return Object.assign(table, { hasRasterImages });
  } finally {
    page.cleanup?.();
  }
}
