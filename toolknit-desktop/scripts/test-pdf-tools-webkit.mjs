import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { withPdf } from '../cli/lib/pdf-headless.mjs';
import { runWebKitToolAcceptance } from './lib/webkit-tool-acceptance.mjs';

async function pdfFile(name, pages) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const [width, height, rotation, color] of pages) {
    const page = document.addPage([width, height]);
    page.setRotation(degrees(rotation));
    page.drawRectangle({ x: width / 4, y: height / 4, width: width / 2, height: height / 2, color });
    page.drawText(`Source ${width}`, { x: 20, y: height - 30, size: 12, font });
  }
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) };
}

const source = await pdfFile('测试 文件.pdf', [
  [216, 288, 0, rgb(1, 0, 0)],
  [252, 324, 90, rgb(0, 0, 1)],
  [288, 360, 0, rgb(0, 1, 0)]
]);
const extra = await pdfFile('另一个.pdf', [[180, 216, 0, rgb(1, 0, 1)]]);

async function pick(page, button, files) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(files);
}

async function download(page, button, fileName) {
  const [finished] = await Promise.all([page.waitForEvent('download'), button.click()]);
  assert.match(finished.suggestedFilename(), fileName);
  return await readFile(await finished.path());
}

async function dismissSuccess(page, root) {
  await page.locator(`#${root}SuccessOverlay.visible`).waitFor();
  await page.locator(`#${root}SuccessOk`).click();
}

async function verifyPdf(bytes, expected) {
  const document = await PDFDocument.load(bytes);
  assert.deepEqual(document.getPages().map(page => [page.getWidth(), page.getRotation().angle]), expected);
}

await runWebKitToolAcceptance('pdf-tools', {
  'pdf-merge': {
    overlayId: 'pdfMergeOverlay', close: '#pdfMergeBack',
    async run(page, overlay) {
      await pick(page, overlay.locator('#pdfMergeCta'), [source, extra]);
      await overlay.locator('#pdfMergeProcessBtn').click();
      const workspace = page.locator('#pdfMergeWorkspace.visible');
      await workspace.locator('.pdf-editor-tile').last().click();
      await workspace.locator('#pdfMergeMoveUpBtn').click();
      const bytes = await download(page, workspace.locator('#pdfMergeCommitBtn'), /^merged\.pdf$/);
      await verifyPdf(bytes, [[216, 0], [252, 90], [180, 0], [288, 0]]);
      await dismissSuccess(page, 'pdfMerge');
    }
  },
  'pdf-split': {
    overlayId: 'pdfSplitOverlay', close: '#pdfSplitBack',
    async run(page, overlay) {
      await pick(page, overlay.locator('#pdfSplitCta'), [source, extra]);
      await overlay.locator('#pdfSplitProcessBtn').click();
      const workspace = page.locator('#pdfSplitWorkspace.visible');
      const range = page.locator('#pdfSplitRangeDialog');
      await workspace.locator('#pdfSplitRangeBtn').click();
      await range.locator('#pdfSplitRangeInput').fill('2-5');
      await range.locator('[type="submit"]').click();
      assert.equal(await range.locator('#pdfSplitRangeInput').getAttribute('aria-invalid'), 'true');
      await range.locator('#pdfSplitRangeInput').fill('2-3');
      await range.locator('[type="submit"]').click();
      await range.locator('[data-range-close]').last().click();
      const bytes = await download(page, workspace.locator('#pdfSplitDownloadAllBtn'), /\.pdf$/);
      await verifyPdf(bytes, [[252, 90], [288, 0]]);
      await dismissSuccess(page, 'pdfSplit');
      await workspace.locator('#pdfSplitWorkspaceClose').click();
    }
  },
  'pdf-rotate': {
    overlayId: 'pdfRotateOverlay', close: '#pdfRotateBack',
    async run(page, overlay) {
      await pick(page, overlay.locator('#pdfRotateCta'), source);
      await overlay.locator('#pdfRotateProcessBtn').click();
      const workspace = page.locator('#pdfRotateWorkspace.visible');
      await workspace.locator('.pdf-editor-tile').nth(1).click();
      await workspace.locator('[data-rotate-turn="90"]').click();
      assert.match(await workspace.locator('[data-rotate-angle]').textContent(), /90/);
      const bytes = await download(page, workspace.locator('#pdfRotateDownloadAllBtn'), /\.pdf$/);
      await verifyPdf(bytes, [[216, 0], [252, 180], [288, 0]]);
      await dismissSuccess(page, 'pdfRotate');
      await workspace.locator('#pdfRotateWorkspaceClose').click();
    }
  },
  'pdf-page-number': {
    overlayId: 'pdfPageNumberOverlay', close: '#pdfPageNumberBack',
    async run(page, overlay) {
      await pick(page, overlay.locator('#pdfPageNumberEmptyAdd'), source);
      await page.waitForFunction(() => !document.querySelector('#pdfPageNumberExport').disabled);
      await overlay.locator('#pdfPageNumberStart').fill('7');
      const preset = overlay.locator('#pdfPageNumberTemplatePreset + .tool-custom-select button');
      await preset.click();
      const menuId = await preset.getAttribute('aria-controls');
      await page.locator(`#${menuId} [data-tool-select-value="chinese"]`).click();
      await overlay.locator('#pdfPageNumberOutputName').fill('编号 文件');
      const bytes = await download(page, overlay.locator('#pdfPageNumberExport'), /^编号 文件.*\.pdf$/);
      await verifyPdf(bytes, [[216, 0], [252, 90], [288, 0]]);
      await withPdf(bytes, async document => {
        for (let number = 1; number <= document.numPages; number += 1) {
          const page = await document.getPage(number);
          const { items } = await page.getTextContent();
          assert.ok(items.some(item => item.str.replace(/\s/g, '') === `第${number + 6}页`));
        }
      });
      await dismissSuccess(page, 'pdfPageNumber');
    }
  },
  'pdf-to-image': {
    overlayId: 'pdfToImageOverlay', close: '#pdfToImageBack',
    async run(page, overlay) {
      await pick(page, overlay.locator('#pdfToImageCta'), source);
      const workspace = page.locator('#pdfToImageWorkspace.visible');
      await workspace.locator('.pdf-editor-tile-select').nth(0).click();
      await workspace.locator('.pdf-editor-tile-select').nth(2).click();
      await workspace.locator('#pdfToImageClarityOptions [data-value="standard"]').click();
      const bytes = await download(page, workspace.locator('#pdfToImageExportImagesBtn'), /(?:page|p)[_-]?0*2\.png$/i);
      const png = sharp(bytes);
      const { format, width, height } = await png.metadata();
      assert.deepEqual([format, width, height], ['png', 648, 504]);
      const { data, info } = await png.raw().toBuffer({ resolveWithObject: true });
      const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * info.channels;
      assert.deepEqual([...data.subarray(center, center + 3)], [0, 0, 255]);
      assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255]);
      await dismissSuccess(page, 'pdfToImage');
      await workspace.locator('#pdfToImageWorkspaceClose').click();
    }
  }
});
