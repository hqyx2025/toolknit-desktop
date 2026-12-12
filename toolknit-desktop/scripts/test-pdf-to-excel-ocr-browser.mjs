import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ExcelJS = require('exceljs');
const runExecutable = promisify(execFile);
const modelRunner = process.env.TOOLKNIT_TEST_OCR_RUNNER;
assert(modelRunner, 'Set TOOLKNIT_TEST_OCR_RUNNER to run the real OCR browser acceptance.');
let failRecognition = false;
const testRoot = path.resolve('tmp/test-runs');
await mkdir(testRoot, { recursive: true });
const output = await mkdtemp(path.join(testRoot, 'pdf-to-excel-ocr-'));
await mkdir(output, { recursive: true });

const canvas = createCanvas(840, 330);
const context = canvas.getContext('2d');
context.fillStyle = '#fff';
context.fillRect(0, 0, canvas.width, canvas.height);
context.fillStyle = '#222';
context.font = '24px Arial';
for (const [text, x, y] of [
  ['Name', 55, 75], ['Amount', 440, 75],
  ['Books', 55, 165], ['12', 440, 165],
  ['Pens', 55, 255], ['7', 440, 255]
]) context.fillText(text, x, y);

const scannedPdf = await PDFDocument.create();
const image = await scannedPdf.embedPng(canvas.toBuffer('image/png'));
const imageFixture = path.join(output, 'scan-table.png');
await writeFile(imageFixture, canvas.toBuffer('image/png'));
const page = scannedPdf.addPage([420, 165]);
page.drawImage(image, { x: 0, y: 0, width: 420, height: 165 });
const input = path.join(output, 'scan-only.pdf');
await writeFile(input, await scannedPdf.save());
const textOnlyPdf = await PDFDocument.create();
const textOnlyPage = textOnlyPdf.addPage([420, 165]);
const textOnlyFont = await textOnlyPdf.embedFont(StandardFonts.Helvetica);
textOnlyPage.drawText('Page 2', { x: 390, y: 154, size: 6, font: textOnlyFont });
const textOnlyInput = path.join(output, 'text-only-page.pdf');
await writeFile(textOnlyInput, await textOnlyPdf.save());

const fixture = path.join(output, 'fixture.html');
await writeFile(fixture, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/styles/index.css"></head><body><main class="app"></main><script type="module">
import markup from '/src/features/pdf-to-excel/template.js';
import { initPdfToExcelTool } from '/src/features/pdf-to-excel/tool.js';
import { applyTranslations } from '/src/i18n.js';
document.body.insertAdjacentHTML('beforeend', markup);
applyTranslations(document);
window.__pdfExcel = initPdfToExcelTool({
  overlay: document.getElementById('pdfToExcelOverlay'),
  isTauri: false,
  ocrRuntime: {
    browserAvailable: true,
    ensure: async () => {},
    recognize: async imageData => window.__recognizePdfExcelFixture(imageData)
  }
});
window.__pdfExcel.open();
</script></body></html>`);

const server = await createServer({
  configFile: false,
  logLevel: 'error',
  optimizeDeps: { entries: [fixture], include: ['exceljs'], noDiscovery: true },
  server: {
    host: '127.0.0.1',
    port: 0,
    hmr: false,
    watch: { ignored: ['**/tmp/**', '**/src-tauri/target/**', '**/.git/**'] }
  }
});
await server.listen();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.TOOLKNIT_TEST_BROWSER
    ? { executablePath: process.env.TOOLKNIT_TEST_BROWSER }
    : { channel: 'msedge' })
});

try {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  let recognitionCalls = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('__recognizePdfExcelFixture', async imageData => {
    recognitionCalls += 1;
    if (failRecognition) throw new Error('ocr:inference');
    const inputImage = path.join(output, 'model-input.png');
    await writeFile(inputImage, Buffer.from(imageData.split(',')[1], 'base64'));
    await runExecutable(modelRunner, ['ocr_native_model_matrix', '--ignored', '--nocapture'], {
      cwd: path.dirname(modelRunner),
      env: { ...process.env, TOOLKNIT_OCR_FIXTURES: output }
    });
    return JSON.parse(await readFile(inputImage.replace(/\.png$/i, '.ocr.json'), 'utf8'));
  });
  const projectRoot = path.resolve('.').replaceAll('\\', '/') + '/';
  const fixturePath = fixture.replaceAll('\\', '/').replace(projectRoot, '');
  await page.goto(server.resolvedUrls.local[0] + fixturePath);
  await page.locator('#pdfToExcelOverlay [data-part="file"]').setInputFiles(input);
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="fileName"]')
    ?.textContent.includes('scan-only'));
  await page.locator('#pdfToExcelOverlay [data-part="recognize"]').click();
  try {
    await page.waitForFunction(() => {
      const status = document.querySelector('#pdfToExcelOverlay [data-part="status"]')?.textContent || '';
      return document.querySelectorAll('#pdfToExcelOverlay [data-part="grid"] textarea').length >= 6
        || /capture\.error|无法|failed|error/i.test(status);
    }, null, { timeout: 5000 });
  } catch {
    throw new Error('OCR extraction stalled. Status: '
      + await page.locator('#pdfToExcelOverlay [data-part="status"]').textContent()
      + '; dialog: ' + await page.locator('#pdfToExcelOverlay').getAttribute('aria-hidden')
      + '; grid: ' + await page.locator('#pdfToExcelOverlay [data-part="grid"]').innerHTML()
      + '; OCR calls: ' + recognitionCalls + '; page errors: ' + errors.join(' | '));
  }
  const cellCount = await page.locator('#pdfToExcelOverlay [data-part="grid"] textarea').count();
  if (cellCount < 6) {
    throw new Error('OCR did not create the table. Status: '
      + await page.locator('#pdfToExcelOverlay [data-part="status"]').textContent()
      + '; page errors: ' + errors.join(' | '));
  }
  const cells = await page.locator('#pdfToExcelOverlay [data-part="grid"] textarea')
    .evaluateAll(fields => fields.map(field => field.value));
  if (modelRunner) {
    const recognized = cells.join('').replace(/\s+/g, '').toLowerCase();
    assert(cells.length >= 6);
    for (const value of ['name', 'amount', 'books', '12', 'pens', '7']) {
      assert(recognized.includes(value), `the installed OCR model output should contain ${value}`);
    }
  } else {
    assert.deepEqual(cells, ['Name', 'Amount', 'Books', '12', 'Pens', '7']);
  }

  const saveButton = page.locator('#pdfToExcelOverlay [data-part="save"]');
  assert.equal(await saveButton.isEnabled(), true, 'save is enabled after OCR populated cells');
  const downloadReady = page.waitForEvent('download', { timeout: 10000 }).catch(error => error);
  await saveButton.click();
  const download = await downloadReady;
  if (download instanceof Error) {
    throw new Error('XLSX export did not start. Status: '
      + await page.locator('#pdfToExcelOverlay [data-part="status"]').textContent()
      + '; page errors: ' + errors.join(' | '));
  }
  const workbookPath = path.join(output, download.suggestedFilename());
  await download.saveAs(workbookPath);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(workbookPath);
  assert.equal(workbook.worksheets.length, 1);
  const exportedCells = workbook.worksheets[0].getSheetValues().flat().map(value => String(value ?? ''));
  const exportedText = exportedCells.join('').replace(/\s+/g, '').toLowerCase();
  for (const value of ['name', 'amount', 'books', '12', 'pens', '7']) {
    assert(exportedText.includes(value), `the exported XLSX should contain ${value}`);
  }

  const mixedPdf = await PDFDocument.create();
  const mixedImage = await mixedPdf.embedPng(canvas.toBuffer('image/png'));
  const mixedPage = mixedPdf.addPage([420, 165]);
  mixedPage.drawImage(mixedImage, { x: 0, y: 0, width: 420, height: 165 });
  const nativeFont = await mixedPdf.embedFont(StandardFonts.Helvetica);
  mixedPage.drawText('Inventory', { x: 20, y: 155, size: 8, font: nativeFont });
  mixedPage.drawText('2026', { x: 380, y: 155, size: 8, font: nativeFont });
  mixedPage.drawText('Internal', { x: 20, y: 3, size: 8, font: nativeFont });
  mixedPage.drawText('Page 1', { x: 380, y: 3, size: 8, font: nativeFont });
  const mixedInput = path.join(output, 'mixed-scan-and-page-text.pdf');
  await writeFile(mixedInput, await mixedPdf.save());
  const callsBeforeMixedPage = recognitionCalls;
  await page.locator('#pdfToExcelOverlay [data-part="file"]').setInputFiles(mixedInput);
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="fileName"]')
    ?.textContent.includes('mixed-scan-and-page-text'));
  await page.locator('#pdfToExcelOverlay [data-part="recognize"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#pdfToExcelOverlay [data-part="grid"] textarea').length >= 6);
  assert(recognitionCalls > callsBeforeMixedPage, 'a mixed page with a raster table must invoke OCR');
  const mixedCalls = recognitionCalls - callsBeforeMixedPage;
  assert(mixedCalls >= 1, 'the mixed page OCR call count should be recorded');
  const mixedCells = await page.locator('#pdfToExcelOverlay [data-part="grid"] textarea')
    .evaluateAll(fields => fields.map(field => field.value));
  const mixedText = mixedCells.join('').replace(/\s+/g, '').toLowerCase();
  for (const value of ['name', 'amount', 'books', '12', 'pens', '7']) {
    assert(mixedText.includes(value), `mixed-page OCR should retain scanned table cell ${value}`);
  }
  assert(!mixedText.includes('inventory') && !mixedText.includes('page1'),
    'page header and footer should not replace the scanned table body');

  const mixedDownloadReady = page.waitForEvent('download', { timeout: 10000 });
  await page.locator('#pdfToExcelOverlay [data-part="save"]').click();
  const mixedDownload = await mixedDownloadReady;
  const mixedWorkbookPath = path.join(output, mixedDownload.suggestedFilename());
  await mixedDownload.saveAs(mixedWorkbookPath);
  const mixedWorkbook = new ExcelJS.Workbook();
  await mixedWorkbook.xlsx.readFile(mixedWorkbookPath);
  const mixedSheet = mixedWorkbook.worksheets[0];
  assert.equal(String(mixedSheet.getCell('A1').value).toLowerCase(), 'name');
  assert.equal(String(mixedSheet.getCell('B1').value).toLowerCase(), 'amount');
  assert.equal(String(mixedSheet.getCell('A2').value).toLowerCase(), 'books');
  assert.equal(String(mixedSheet.getCell('B2').value), '12');
  assert.equal(String(mixedSheet.getCell('A3').value).toLowerCase(), 'pens');
  assert.equal(String(mixedSheet.getCell('B3').value), '7');

  const failedPdf = await PDFDocument.create();
  const failedImage = await failedPdf.embedPng(canvas.toBuffer('image/png'));
  const failedPage = failedPdf.addPage([420, 165]);
  failedPage.drawImage(failedImage, { x: 0, y: 0, width: 420, height: 165 });
  const failedFont = await failedPdf.embedFont(StandardFonts.Helvetica);
  failedPage.drawText('Page 1', { x: 380, y: 155, size: 8, font: failedFont });
  const failedInput = path.join(output, 'scan-with-page-number.pdf');
  await writeFile(failedInput, await failedPdf.save());
  await page.locator('#pdfToExcelOverlay [data-part="file"]').setInputFiles(failedInput);
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="fileName"]')
    ?.textContent.includes('scan-with-page-number'));
  failRecognition = true;
  await page.locator('#pdfToExcelOverlay [data-part="recognize"]').click();
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="progress"]')?.hidden);
  assert.equal(await page.locator('#pdfToExcelOverlay [data-part="grid"] textarea').count(), 0,
    'OCR failure must not report an isolated native page number as recognized table data');
  const failedStatus = await page.locator('#pdfToExcelOverlay [data-part="status"]').textContent();
  assert(!/recognized|已识别|识别完成/i.test(failedStatus), 'OCR failure must not show a success status');
  failRecognition = false;

  await page.locator('#pdfToExcelOverlay [data-part="file"]').setInputFiles(textOnlyInput);
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="fileName"]')
    ?.textContent.includes('text-only-page'));
  await page.locator('#pdfToExcelOverlay [data-part="recognize"]').click();
  await page.waitForFunction(() => document.querySelector('#pdfToExcelOverlay [data-part="grid"] textarea')?.value === 'Page 2');
  assert.equal(await page.locator('#pdfToExcelOverlay [data-part="grid"] textarea').inputValue(), 'Page 2');
  assert.deepEqual(errors, []);
  console.log('PASS installed OCR model handles scanned and mixed-content pages, verifies XLSX cells, and preserves sparse text-only pages');
} finally {
  await browser.close();
  await server.close();
}
