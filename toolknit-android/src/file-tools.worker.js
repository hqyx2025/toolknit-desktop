import { PDFDocument } from 'pdf-lib';
import { mergePdfPages, assertPdfMergeSelection } from '@toolknit-desktop/pdf-merge-core.js';
import { rotatePdfPages } from '@toolknit-desktop/pdf-rotate-core.js';
import { selectPdfSplitRange } from '@toolknit-desktop/features/pdf-split/selection.js';
import { processImages } from './image-processing.js';

const MAX_PAGES = 200;
const MAX_BYTES = 32 * 1024 * 1024;

async function readPages(inputs) {
  const pages = [];
  for (const [fileIndex, item] of inputs.entries()) {
    let pdf;
    try { pdf = await PDFDocument.load(item.bytes, { updateMetadata: false }); }
    catch (error) {
      if (error.name === 'EncryptedPDFError') throw new Error('此 PDF 需要密码，请选择可直接打开的文件');
      throw new Error('无法读取 PDF，请检查文件是否损坏');
    }
    const count = pdf.getPageCount();
    if (!count) throw new Error('PDF 没有可处理的页面');
    if (pages.length + count > MAX_PAGES) throw new Error('试验版最多支持 200 页');
    for (let pageIndex = 1; pageIndex <= count; pageIndex++) pages.push({ fileIndex, pageIndex });
    self.postMessage({ progress: (fileIndex + 1) / inputs.length * 35 });
  }
  return pages;
}

function pagesInRange(pages, range) {
  const text = range.normalize('NFKC').trim();
  if (!text) return pages;
  const selection = pages.map(page => ({ ...page, selected: false }));
  const errors = { rangeEmpty: '页码之间请用逗号分隔', rangeFormat: '请输入页码或范围，例如 1,3-5', rangeBounds: `页码应在 1 至 ${pages.length} 之间`, rangeOrder: '页码范围应从小到大' };
  try {
    for (const part of text.split(/[,、]/)) selectPdfSplitRange(selection, part);
  } catch (error) { throw new Error(errors[error.code] || '无法解析页码范围'); }
  return selection.filter(page => page.selected);
}

self.onmessage = async ({ data: { tool, kind, inputs, options } }) => {
  try {
    const totalBytes = inputs.reduce((sum, item) => sum + item.bytes.byteLength, 0);
    if (totalBytes > MAX_BYTES) throw new Error('文件总大小超过 32 MiB');
    if (kind === 'image') {
      const result = await processImages(tool, inputs, options, progress => self.postMessage({ progress }));
      if (result.bytes.byteLength > MAX_BYTES) throw new Error('输出超过 32 MiB，请降低尺寸或质量');
      self.postMessage(result, [result.bytes.buffer]);
      return;
    }
    if (tool === 'pdf-merge') assertPdfMergeSelection(inputs, totalBytes);
    else if (inputs.length !== 1) throw new Error('请选择一个 PDF 文件');

    const pages = await readPages(inputs);
    const selected = pagesInRange(pages, options.range || '');
    let bytes;
    let pageCount = selected.length;
    if (tool === 'pdf-rotate') {
      const selectedIndices = new Set(selected.map(page => page.pageIndex));
      bytes = await rotatePdfPages({
        fileData: inputs[0].bytes,
        pages: pages.map(page => ({ ...page, rotation: selectedIndices.has(page.pageIndex) ? Number(options.rotation) : 0 })),
        onProgress: ({ completed, total }) => self.postMessage({ progress: 35 + completed / total * 60 })
      });
      pageCount = pages.length;
    } else {
      bytes = await mergePdfPages({ documents: inputs.map(item => ({ fileData: item.bytes })), pages: selected });
    }
    if (bytes.byteLength > MAX_BYTES) throw new Error('PDF 结果超过 32 MiB');
    self.postMessage({ bytes, pageCount, format: 'pdf' }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
