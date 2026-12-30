import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { pdfjsDocumentOptions } from '@toolknit-desktop/shared/pdfjs-options.js';
import { reconstructPdfPage, convertPdfPagesToMarkdown } from '@toolknit-desktop/features/pdf-text-extract/core.js';
import { pagesInRange } from './pdf-range.js';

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

async function renderPage(pdf, options, signal, progress) {
  const index = Number(options.page);
  if (!Number.isInteger(index) || index < 1 || index > pdf.numPages) throw new Error(`页码应在 1 至 ${pdf.numPages} 之间`);
  const page = await pdf.getPage(index);
  const base = page.getViewport({ scale: 1 });
  if (!(base.width > 0 && base.height > 0)) throw new Error('PDF 页面尺寸无效');
  const maxSide = Number(options.maxSide);
  const viewport = page.getViewport({ scale: maxSide / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('无法创建图片画布');
  const task = page.render({ canvas, canvasContext: context, viewport, background: '#ffffff' });
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    progress(55);
    await task.promise;
    signal.throwIfAborted();
    const type = `image/${options.format}`;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .92));
    if (blob?.type !== type) throw new Error('当前设备无法导出此图片格式');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, format: options.format };
  } finally {
    signal.removeEventListener('abort', cancel);
    page.cleanup();
    canvas.width = canvas.height = 1;
  }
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
    return tool === 'pdf-to-image' ? await renderPage(pdf, options, signal, progress)
      : await extractText(pdf, input, options, signal, progress);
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
