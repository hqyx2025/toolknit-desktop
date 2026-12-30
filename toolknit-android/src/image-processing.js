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

export async function drawImageInput(input, paint, image = inspect(input.bytes)) {
  let bitmap;
  try { bitmap = await createImageBitmap(new Blob([input.bytes], { type: image.mime })); }
  catch { throw new Error('图片解码失败，请检查文件是否损坏'); }
  try { return await paint(bitmap); }
  finally { bitmap.close(); }
}

const draw = (input, image, paint) => drawImageInput(input, paint, image);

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
  const images = inputs.length > 1 && ['image-convert', 'image-compress'].includes(tool)
    ? [] : inputs.map(input => inspect(input.bytes));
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

  if (tool === 'icon-gen') {
    const [{ default: JSZip }, { encodeIco }] = await Promise.all([
      import('jszip'), import('@toolknit-desktop/features/icon-generator/core.js')
    ]);
    return draw(inputs[0], images[0], async bitmap => {
      const zip = new JSZip();
      const icons = [];
      for (const size of [16, 32, 48, 64, 128, 192, 256, 512]) {
        const { canvas, context } = canvasFor(size, size, false);
        const scale = size / Math.max(bitmap.width, bitmap.height);
        const width = bitmap.width * scale;
        const height = bitmap.height * scale;
        context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
        const bytes = await encode(canvas, 'png');
        zip.file(`icon-${size}.png`, bytes);
        if (size <= 256) icons.push({ size, data: bytes });
      }
      zip.file('favicon.ico', encodeIco(icons));
      return { bytes: await zip.generateAsync({ type: 'uint8array' }), format: 'zip', status: '已生成 8 种 PNG 尺寸与 ICO' };
    });
  }

  if (tool === 'image-color-replace') {
    const { hexToRgb, replaceImageColors } = await import('@toolknit-desktop/features/image-color-replace/core.js');
    return draw(inputs[0], images[0], async bitmap => {
      const { width, height } = bitmap;
      if (width * height > 8_000_000) throw new Error('颜色替换最多支持 800 万像素');
      const { canvas, context } = canvasFor(width, height, false);
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, width, height);
      const result = replaceImageColors(pixels.data, width, height, {
        source: hexToRgb(options.source), target: hexToRgb(options.target), threshold: Number(options.threshold),
        softness: Number(options.softness), smart: false, preserveLuminance: false
      });
      context.putImageData(new ImageData(result.data, width, height), 0, 0);
      return { bytes: await encode(canvas, 'png'), format: 'png', width, height, status: `已替换 ${result.changedPixels.toLocaleString()} 个像素` };
    });
  }

  if (inputs.length > 1 && ['image-convert', 'image-compress'].includes(tool)) {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const failed = [];
    let total = 0;
    for (const [index, input] of inputs.entries()) {
      let result;
      try { result = await processImages(tool, [input], options, () => {}); }
      catch (error) { failed.push(`${input.name}: ${error.message}`); }
      if (result) {
        total += result.bytes.length;
        if (total > 31 * 1024 * 1024) throw new Error('结果超过 32 MiB，请减少图片数量或降低质量');
        const name = input.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 70) || 'image';
        zip.file(`${index + 1}-${name}.${result.format === 'jpeg' ? 'jpg' : result.format}`, result.bytes);
      }
      onProgress((index + 1) / inputs.length * 95);
    }
    if (failed.length === inputs.length) throw new Error(failed[0]);
    if (failed.length) zip.file('failed.txt', failed.join('\n'));
    return { bytes: await zip.generateAsync({ type: 'uint8array' }), format: 'zip',
      status: `完成 ${inputs.length - failed.length}/${inputs.length} 张${failed.length ? '，ZIP 内含失败文件清单' : ''}` };
  }

  return draw(inputs[0], images[0], async bitmap => {
    const bounds = { width: bitmap.width, height: bitmap.height };
    let crop = { x: 0, y: 0, ...bounds };
    if (tool === 'image-crop') {
      if (options.ratio === 'free') {
        const [left, right, top, bottom] = ['left', 'right', 'top', 'bottom'].map(key => Number(options[key]) / 100);
        if (left + right >= 1 || top + bottom >= 1) throw new Error('相对两侧的裁边总和应低于 100%');
        crop = { x: Math.floor(left * bounds.width), y: Math.floor(top * bounds.height),
          width: Math.max(1, Math.round((1 - left - right) * bounds.width)),
          height: Math.max(1, Math.round((1 - top - bottom) * bounds.height)) };
      } else {
        crop = exportCropRect(fitCropToRatio(bounds, Number(options.ratio), 1), bounds);
      }
    }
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
