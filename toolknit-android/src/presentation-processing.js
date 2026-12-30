import JSZip from 'jszip';
import { analyzePptxImages, planPptImageExport } from '@toolknit-desktop/ppt-image-extract-core.js';
import { compressPptxBytes } from '@toolknit-desktop/ppt-compress-core.js';
import { readRasterDimensions } from '@toolknit-desktop/core/image-dimensions.js';
const MAX_FILE_BYTES = 32 * 1024 * 1024;

async function compressImage({ bytes, extension, maxDimension, quality }) {
  const dimensions = readRasterDimensions(bytes, extension);
  if (!dimensions || dimensions.width * dimensions.height > 20_000_000) return null;
  const mime = extension === 'png' ? 'image/png' : 'image/jpeg';
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }), { imageOrientation: 'none' });
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    if (mime === 'image/png' && scale === 1) return null;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: mime === 'image/png' });
    context.drawImage(bitmap, 0, 0, width, height);
    const encoded = await canvas.convertToBlob({ type: mime, quality });
    canvas.width = canvas.height = 1;
    if (encoded.type !== mime) return null;
    return { bytes: new Uint8Array(await encoded.arrayBuffer()), extension, width, height };
  } finally { bitmap.close(); }
}

export async function processPresentation(tool, input, options, progress) {
  const sourceName = input.name.endsWith('.pptx') ? input.name : 'presentation.pptx';
  progress(15);
  if (tool === 'ppt-compress') {
    const result = await compressPptxBytes(input.bytes, { sourceName, level: options.level, imageCompressor: compressImage });
    const percent = Math.round((1 - result.bytes.length / input.bytes.length) * 100);
    return { bytes: result.bytes, format: 'pptx',
      status: `${result.slide_count} 页 · ${percent > 0 ? `缩小 ${percent}%` : '已保留原始文件大小'}` };
  }
  const info = await analyzePptxImages(input.bytes, { sourceName });
  if (!info.image_count) throw new Error('演示文稿没有可提取的图片');
  const plan = planPptImageExport(info, { pages: options.range, skip_duplicates: options.duplicates === 'skip' });
  if (plan.selected_bytes > MAX_FILE_BYTES - 256 * 1024) throw new Error('图片总大小超过 32 MiB，请缩小页码范围');
  const archive = new JSZip();
  const original = await JSZip.loadAsync(input.bytes);
  for (const [index, item] of plan.selected_images.entries()) {
    const entry = original.file(item.media_path);
    if (!entry) throw new Error('找不到演示文稿中的图片');
    archive.file(`image-${String(index + 1).padStart(3, '0')}.${item.media_path.split('.').pop().toLowerCase()}`, await entry.async('uint8array'));
    progress(25 + (index + 1) / plan.selected_count * 65);
  }
  return { bytes: await archive.generateAsync({ type: 'uint8array' }), format: 'zip',
    status: `已提取 ${plan.selected_count} 张图片` };
}
