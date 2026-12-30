import { PDFDocument } from 'pdf-lib';
import { readRasterDimensions } from '@toolknit-desktop/core/image-dimensions.js';
import { readImageResolution } from '@toolknit-desktop/core/image-resolution.js';
import { pagePlan } from '@toolknit-desktop/features/image-to-pdf/core.js';
import { fitCropToRatio, exportCropRect } from '@toolknit-desktop/features/image-crop/core.js';
import { calculateImageStitchLayout } from '@toolknit-desktop/image-stitch-core.js';

const MAX_SIDE = 8192;
const MAX_PIXELS = 24_000_000;
const photoFormats = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function inspect(bytes) {
  for (const [extension, mime] of Object.entries(photoFormats)) {
    const dimensions = readRasterDimensions(bytes, extension);
    if (!dimensions) continue;
    const { width, height } = dimensions;
    if (Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('图片超过 8192 像素长边或 2400 万像素限制');
    const { orientation, dpiX, dpiY } = readImageResolution(bytes, extension);
    return orientation >= 5
      ? { width: height, height: width, dpiX: dpiY, dpiY: dpiX, mime }
      : { width, height, dpiX, dpiY, mime };
  }
  throw new Error('无法读取图片，请选择有效的 JPEG、PNG 或 WebP 文件');
}

async function draw(input, image, paint) {
  let bitmap;
  try { bitmap = await createImageBitmap(new Blob([input.bytes], { type: image.mime })); }
  catch { throw new Error('图片解码失败，请检查文件是否损坏'); }
  try { return await paint(bitmap); }
  finally { bitmap.close(); }
}

function canvasFor(width, height, opaque) {
  if (Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('结果尺寸过大，请减少图片或降低拼接比例');
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建图片画布');
  if (opaque) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
  }
  return { canvas, context };
}

async function encode(canvas, format, quality) {
  const type = `image/${format}`;
  try {
    const result = await canvas.convertToBlob({ type, quality });
    if (result.type !== type) throw new Error('当前设备不支持该图片输出格式');
    return new Uint8Array(await result.arrayBuffer());
  } finally { canvas.width = canvas.height = 1; }
}

export async function processImages(tool, inputs, options, onProgress) {
  const images = inputs.map(input => inspect(input.bytes));
  if (tool === 'image-to-pdf') {
    const pdf = await PDFDocument.create();
    let encodedBytes = 0;
    for (const [index, image] of images.entries()) {
      await draw(inputs[index], image, async bitmap => {
        const plan = pagePlan({ ...image, width: bitmap.width, height: bitmap.height }, { paper: options.paper });
        const page = pdf.addPage([plan.width, plan.height]);
        const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
        const { canvas, context } = canvasFor(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)), true);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const encoded = await encode(canvas, 'jpeg', .9);
        encodedBytes += encoded.length;
        if (encodedBytes > 32 * 1024 * 1024) throw new Error('PDF 输出超过 32 MiB，请减少图片数量');
        const photo = await pdf.embedJpg(encoded);
        page.drawImage(photo, { x: plan.x, y: plan.y, width: plan.drawWidth, height: plan.drawHeight });
      });
      onProgress((index + 1) / images.length * 90);
    }
    return { bytes: await pdf.save(), format: 'pdf', pageCount: images.length };
  }

  if (tool === 'image-stitch') {
    let layout;
    try { layout = calculateImageStitchLayout(images, { mode: options.direction, spacing_px: Number(options.spacing), scale_percent: Number(options.scale) }); }
    catch { throw new Error('无法拼接这些图片，请检查间距或降低拼接比例'); }
    const { width, height } = layout;
    const { canvas, context } = canvasFor(width, height, true);
    try {
      let position = 0;
      for (const [index, image] of layout.items.entries()) {
        const vertical = layout.mode === 'vertical';
        await draw(inputs[index], image, bitmap => context.drawImage(bitmap, vertical ? 0 : position, vertical ? position : 0, image.target_width, image.target_height));
        position += (vertical ? image.target_height : image.target_width) + layout.spacing_px;
        onProgress((index + 1) / images.length * 90);
      }
      return { bytes: await encode(canvas, 'png'), format: 'png', width, height };
    } finally { canvas.width = canvas.height = 1; }
  }

  return draw(inputs[0], images[0], async bitmap => {
    const bounds = { width: bitmap.width, height: bitmap.height };
    const crop = tool === 'image-crop' ? exportCropRect(fitCropToRatio(bounds, Number(options.ratio), 1), bounds) : { x: 0, y: 0, ...bounds };
    const scale = tool === 'image-compress' ? Math.min(1, Number(options.maxSide) / Math.max(crop.width, crop.height)) : 1;
    const width = Math.max(1, Math.round(crop.width * scale));
    const height = Math.max(1, Math.round(crop.height * scale));
    const format = options.format;
    const { canvas, context } = canvasFor(width, height, format === 'jpeg');
    context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    const quality = tool === 'image-compress' ? Number(options.quality) / 100 : .92;
    const bytes = await encode(canvas, format, quality);
    return { bytes, format, width, height, originalBytes: inputs[0].bytes.byteLength };
  });
}
