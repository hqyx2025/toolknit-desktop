import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import sharp from 'sharp';
import { runWebKitToolAcceptance } from './lib/webkit-tool-acceptance.mjs';

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const green = [0, 255, 0, 255];
const black = [0, 0, 0, 255];
const white = [255, 255, 255, 255];

async function pngFile(name, width, height, colorAt) {
  const bytes = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) bytes.set(colorAt(x, y), (y * width + x) * 4);
  }
  const buffer = await sharp(bytes, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { name, buffer, mimeType: 'image/png' };
}

async function pickFile(page, button, source) {
  const chooserReady = page.waitForEvent('filechooser');
  await button.click();
  await (await chooserReady).setFiles(source);
}

async function downloadFile(page, button, fileName) {
  const downloadReady = page.waitForEvent('download');
  await button.click();
  const download = await downloadReady;
  assert.equal(download.suggestedFilename(), fileName);
  return await readFile(await download.path());
}

async function assertPng(bytes, width, height, pixels) {
  const image = sharp(bytes);
  const metadata = await image.metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, width);
  assert.equal(metadata.height, height);
  const data = await image.ensureAlpha().raw().toBuffer();
  for (const [x, y, rgba, tolerance = 0] of pixels) {
    const offset = (y * width + x) * 4;
    const actual = [...data.subarray(offset, offset + 4)];
    assert.ok(actual.every((channel, index) => Math.abs(channel - rgba[index]) <= tolerance),
      `pixel at ${x}, ${y}: expected ${rgba}, got ${actual}`);
  }
}

await runWebKitToolAcceptance('image-tools', {
  'image-crop': {
    overlayId: 'imageCropOverlay', close: '#imageCropBack',
    async run(page, overlay) {
      const source = await pngFile('原始 图片.png', 80, 60, x => x < 40 ? red : blue);
      await pickFile(page, overlay.locator('#imageCropPick'), source);
      await page.waitForFunction(() => !document.querySelector('#imageCropExport').disabled);
      await overlay.locator('[data-ratio="1:1"]').click();
      await overlay.locator('[data-crop-transform="rotate-right"]').click();
      await overlay.locator('#imageCropUndo').click();
      await overlay.locator('#imageCropRedo').click();
      const bytes = await downloadFile(page, overlay.locator('#imageCropExport'), '原始 图片_crop.png');
      await assertPng(bytes, 52, 52, [[26, 6, red], [26, 46, blue]]);
      await page.locator('#imageCropSuccessOverlay.visible').waitFor();
      await page.locator('#imageCropSuccessOk').click();
    }
  },
  'icon-gen': {
    overlayId: 'iconGenOverlay', close: '#iconGenBack',
    async run(page, overlay) {
      const source = await pngFile('源图.png', 80, 60, x => x < 40 ? red : blue);
      await pickFile(page, overlay.locator('#iconGenCta'), source);
      await overlay.locator('#iconGenFiles .audio-convert-file-thumb').waitFor();
      const bytes = await downloadFile(page, overlay.locator('#iconGenProcessBtn'), 'icons.zip');
      const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
      assert.equal(Object.values(zip.files).filter(entry => !entry.dir).length, 19);
      for (const size of [16, 192, 1024]) {
        const bytes = await zip.file(`icons/icon-${size}x${size}.png`).async('nodebuffer');
        await assertPng(bytes, size, size, [[2, 2, red], [size - 3, 2, blue]]);
      }
      for (const [name, count] of [['icon.ico', 7], ['favicon.ico', 3]]) {
        const ico = await zip.file(`icons/${name}`).async('nodebuffer');
        assert.equal(ico.readUInt16LE(2), 1);
        assert.equal(ico.readUInt16LE(4), count);
        const offset = ico.readUInt32LE(18);
        const length = ico.readUInt32LE(14);
        await assertPng(ico.subarray(offset, offset + length), 16, 16, [[2, 2, red]]);
      }
      const svg = await zip.file('icons/icon.svg').async('string');
      assert.match(svg, /viewBox="0 0 1024 1024"[\s\S]*?data:image\/png;base64,/);
      await page.locator('#iconGenSuccessOverlay.visible').waitFor();
      await page.locator('#iconGenSuccessOk').click();
    }
  },
  'image-color-replace': {
    overlayId: 'imageColorReplaceOverlay', close: '[data-cr-close]',
    async run(page, overlay) {
      const source = await pngFile('分离 区域.png', 80, 40, x => x >= 35 && x < 45 ? black : white);
      await pickFile(page, overlay.locator('.color-replace-stage-actions [data-cr-pick]'), source);
      await overlay.locator('[data-cr-stage].has-image').waitFor();
      const canvas = overlay.locator('[data-cr-canvas]');
      const stage = await overlay.locator('[data-cr-stage]').boundingBox();
      const scale = Math.min((stage.width - 48) / 80, (stage.height - 48) / 40);
      await canvas.click({ position: { x: stage.width / 2 - 20 * scale, y: stage.height / 2 } });
      await overlay.locator('label').filter({ has: page.locator('[data-cr-luminance]') }).click();
      assert.equal(await overlay.locator('[data-cr-luminance]').isChecked(), false);
      await overlay.locator('[data-cr-target]').fill('#00ff00');
      assert.equal(await overlay.locator('[data-cr-source-label]').textContent(), '#FFFFFF');
      assert.equal(await overlay.locator('[data-cr-target-label]').textContent(), '#00FF00');
      const bytes = await downloadFile(page, overlay.locator('[data-cr-export]'), '分离 区域_recolor.png');
      await assertPng(bytes, 80, 40, [[10, 20, green, 1], [40, 20, black], [70, 20, white]]);
    }
  }
});
