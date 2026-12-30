import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { pdfjsDocumentOptions } from '@toolknit-desktop/shared/pdfjs-options.js';
import { reconstructPdfPage, convertPdfPagesToMarkdown } from '@toolknit-desktop/features/pdf-text-extract/core.js';
import { pagesInRange } from './pdf-range.js';
import { MAX_FILE_BYTES } from './platform.js';

GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PAGES = 200;
const MAX_TEXT_CHARS = 500_000;
const MAX_ITEMS_PER_PAGE = 5_000;

async function readTextPage(page, budget, signal) {
  const reader = page.streamTextContent().getReader();
  const items = [];
  let completed = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) { completed = true; break; }
      for (const item of value.items) {
        if (typeof item.str !== 'string' || !item.str) continue;
        budget.remaining -= item.str.length;
        if (budget.remaining < 0 || items.length >= MAX_ITEMS_PER_PAGE) throw new Error('文字量超出手机版处理限制，请缩小页码范围');
        items.push(item);
      }
    }
    const viewport = page.getViewport({ scale: 1 });
    return reconstructPdfPage(items, { pageNumber: page.pageNumber, pageWidth: viewport.width, pageHeight: viewport.height });
  } finally {
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function extractText(pdf, input, options, signal, progress) {
  const indices = pagesInRange(Array.from({ length: pdf.numPages }, (_, index) => ({ pageIndex: index + 1 })), options.range);
  const pages = [];
  const budget = { remaining: MAX_TEXT_CHARS };
  for (const [index, { pageIndex }] of indices.entries()) {
    signal.throwIfAborted();
    const page = await pdf.getPage(pageIndex);
    try { pages.push(await readTextPage(page, budget, signal)); }
    finally { page.cleanup(); }
    progress((index + 1) / indices.length * 95);
  }
  const withText = pages.filter(page => page.hasText).length;
  if (!withText) throw new Error('所选页面没有可提取的文字。扫描件需要 OCR');
  const text = options.format === 'markdown'
    ? convertPdfPagesToMarkdown(pages, { sourceName: input.name }).markdown
    : pages.map(page => `[第 ${page.pageNumber} 页]\n${page.hasText ? page.lines.map(line => line.text).join('\n') : '（无文字层）'}`).join('\n\n');
  const output = text.replaceAll('\0', '');
  return { bytes: new TextEncoder().encode(output), text: output, format: options.format, pageCount: pages.length,
    status: `已提取 ${withText}/${pages.length} 页的文字${withText < pages.length ? '，其余页面无文字层' : ''}` };
}

async function renderPage(pdf, options, signal) {
  const index = Number(options.page);
  if (!Number.isInteger(index) || index < 1 || index > pdf.numPages) throw new Error(`页码应在 1 至 ${pdf.numPages} 之间`);
  const page = await pdf.getPage(index);
  const base = page.getViewport({ scale: 1 });
  if (!(base.width > 0 && base.height > 0)) throw new Error('PDF 页面尺寸无效');
  const edgeScale = Number(options.maxSide || 3000) / Math.max(base.width, base.height);
  const scale = options.dpi ? Math.min(edgeScale, Number(options.dpi) / 72) : edgeScale;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('无法创建图片画布');
  const task = page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
    signal.throwIfAborted();
    if (options.color === 'gray') {
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const gray = Math.round(.2126 * pixels.data[i] + .7152 * pixels.data[i + 1] + .0722 * pixels.data[i + 2]);
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
      }
      context.putImageData(pixels, 0, 0);
    }
    const type = `image/${options.format}`;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .92));
    if (blob?.type !== type) throw new Error('当前设备无法导出此图片格式');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height,
      pageWidth: base.width, pageHeight: base.height, format: options.format };
  } finally {
    signal.removeEventListener('abort', cancel);
    page.cleanup();
    canvas.width = canvas.height = 1;
  }
}

async function renderSelection(tool, pdf, options, signal, progress) {
  const range = (options.range || '').trim();
  if (tool === 'pdf-to-image' && !range) {
    progress(20);
    return renderPage(pdf, options, signal);
  }
  const pages = pagesInRange(Array.from({ length: pdf.numPages }, (_, index) => ({ pageIndex: index + 1 })), range === '全部' ? '' : range);
  let target;
  let format;
  let addPage;
  let finish;
  if (tool === 'pdf-to-image') {
    const { default: JSZip } = await import('jszip');
    target = new JSZip();
    format = 'zip';
    addPage = (image, index) => target.file(`page-${String(index).padStart(3, '0')}.${options.format === 'jpeg' ? 'jpg' : 'png'}`, image.bytes);
    finish = () => target.generateAsync({ type: 'uint8array' });
  } else if (tool === 'pdf-to-scan') {
    const { PDFDocument } = await import('pdf-lib');
    target = await PDFDocument.create();
    format = 'pdf';
    addPage = async image => {
      const embedded = await target.embedJpg(image.bytes);
      const page = target.addPage([image.pageWidth, image.pageHeight]);
      page.drawImage(embedded, { x: 0, y: 0, width: image.pageWidth, height: image.pageHeight });
    };
    finish = () => target.save();
  } else {
    const [{ default: PptxGenJS }, { fitPptImage, pptSlideSize }] = await Promise.all([
      import('pptxgenjs'), import('@toolknit-desktop/features/pdf-to-ppt/core.js')
    ]);
    target = new PptxGenJS();
    format = 'pptx';
    let size;
    addPage = async image => {
      if (!size) {
        size = pptSlideSize(image.pageWidth, image.pageHeight);
        target.defineLayout({ name: 'Source PDF', width: size.cx / 914400, height: size.cy / 914400 });
        target.layout = 'Source PDF';
      }
      const slide = target.addSlide();
      slide.background = { color: 'FFFFFF' };
      let binary = '';
      for (let i = 0; i < image.bytes.length; i += 32768) binary += String.fromCharCode(...image.bytes.subarray(i, i + 32768));
      const { x, y, cx, cy } = fitPptImage(image.width, image.height, size);
      slide.addImage({ data: `image/jpeg;base64,${btoa(binary)}`, x: x / 914400, y: y / 914400, w: cx / 914400, h: cy / 914400 });
    };
    finish = async () => new Uint8Array(await target.write({ outputType: 'arraybuffer', compression: true }));
  }
  let imageBytes = 0;
  for (const [index, { pageIndex }] of pages.entries()) {
    signal.throwIfAborted();
    const image = await renderPage(pdf, { ...options, page: pageIndex, format: tool === 'pdf-to-image' ? options.format : 'jpeg' }, signal);
    imageBytes += image.bytes.length;
    if (imageBytes > MAX_FILE_BYTES - 1024 * 1024) throw new Error('结果超过 32 MiB，请减少页数或降低分辨率');
    await addPage(image, pageIndex);
    progress((index + 1) / pages.length * 94);
  }
  const bytes = await finish();
  signal.throwIfAborted();
  if (bytes.length > MAX_FILE_BYTES) throw new Error('结果超过 32 MiB，请减少页数或降低分辨率');
  return { bytes, format, pageCount: pages.length };
}

export async function processPdfDocument(tool, input, options, signal, progress) {
  signal.throwIfAborted();
  const task = getDocument(pdfjsDocumentOptions({ data: input.bytes.slice(), stopAtErrors: true, maxImageSize: 24_000_000 }));
  let destruction;
  const destroy = () => { destruction ||= task.destroy().catch(() => {}); return destruction; };
  // Abort the loading worker and actively unblock reads during cancellation.
  signal.addEventListener('abort', destroy, { once: true });
  try {
    const pdf = await task.promise;
    signal.throwIfAborted();
    if (pdf.numPages > MAX_PAGES) throw new Error('手机版最多支持 200 页');
    return tool === 'pdf-text-markdown' ? await extractText(pdf, input, options, signal, progress)
      : await renderSelection(tool, pdf, options, signal, progress);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error.name === 'PasswordException') throw new Error('此 PDF 需要密码，请选择可直接打开的文件');
    if (error.name === 'InvalidPDFException') throw new Error('无法读取 PDF，请检查文件是否损坏');
    throw error;
  } finally {
    signal.removeEventListener('abort', destroy);
    await destroy();
  }
}
