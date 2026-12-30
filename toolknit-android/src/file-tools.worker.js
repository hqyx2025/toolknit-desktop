import { PDFDocument } from 'pdf-lib';
import { mergePdfPages, assertPdfMergeSelection } from '@toolknit-desktop/pdf-merge-core.js';
import { rotatePdfPages } from '@toolknit-desktop/pdf-rotate-core.js';
import { pagesInRange } from './pdf-range.js';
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
    if (kind === 'pptx') {
      const { processPresentation } = await import('./presentation-processing.js');
      const result = await processPresentation(tool, inputs[0], options, progress => self.postMessage({ progress }));
      if (result.bytes.byteLength > MAX_BYTES) throw new Error('PPTX 结果超过 32 MiB');
      self.postMessage(result, [result.bytes.buffer]);
      return;
    }
    if (tool === 'pdf-merge') assertPdfMergeSelection(inputs, totalBytes);
    else if (inputs.length !== 1) throw new Error('请选择一个 PDF 文件');

    const pages = await readPages(inputs);
    const selected = pagesInRange(pages, options.range || '');
    if (tool === 'pdf-compress') {
      const source = inputs[0].bytes;
      const pdf = await PDFDocument.load(source, { updateMetadata: false });
      const candidate = await pdf.save({ useObjectStreams: true, objectsPerTick: 40, addDefaultPage: false, updateFieldAppearances: false });
      const bytes = candidate.length < source.length ? candidate : source;
      const percent = Math.round((1 - bytes.length / source.length) * 100);
      const status = percent ? `缩小 ${percent}% · ${source.length.toLocaleString()} → ${bytes.length.toLocaleString()} 字节`
        : '原文件已较紧凑，保留原始大小';
      self.postMessage({ bytes, format: 'pdf', pageCount: pages.length, status }, [bytes.buffer]);
      return;
    }
    if (tool === 'pdf-split' && options.split === 'separate') {
      const { default: JSZip } = await import('jszip');
      const source = await PDFDocument.load(inputs[0].bytes, { updateMetadata: false });
      const zip = new JSZip();
      let total = 0;
      for (const [index, { pageIndex }] of selected.entries()) {
        const output = await PDFDocument.create();
        const [page] = await output.copyPages(source, [pageIndex - 1]);
        output.addPage(page);
        const bytes = await output.save();
        total += bytes.length;
        if (total > MAX_BYTES - 65536) throw new Error('拆分页超过 32 MiB，请缩小页码范围');
        zip.file(`page-${String(pageIndex).padStart(3, '0')}.pdf`, bytes);
        self.postMessage({ progress: 35 + (index + 1) / selected.length * 60 });
      }
      const bytes = await zip.generateAsync({ type: 'uint8array' });
      self.postMessage({ bytes, format: 'zip', pageCount: selected.length }, [bytes.buffer]);
      return;
    }
    let bytes;
    let pageCount = selected.length;
    if (tool === 'pdf-crop') {
      const { exportCroppedPdf } = await import('@toolknit-desktop/features/pdf-crop/core.js');
      const [left, top, right, bottom] = ['left', 'top', 'right', 'bottom'].map(key => Number(options[key]) / 100);
      if (left + right >= .95 || top + bottom >= .95) throw new Error('左右或上下裁边之和应小于 95%');
      if (left + right + top + bottom === 0) throw new Error('请至少设置一侧裁边');
      const selectedIndices = new Set(selected.map(page => page.pageIndex));
      const rect = { x: left, y: top, width: 1 - left - right, height: 1 - top - bottom };
      bytes = await exportCroppedPdf({ bytes: inputs[0].bytes,
        crops: pages.map(page => ({ explicit: selectedIndices.has(page.pageIndex), rect })),
        onProgress: ({ completed, total }) => self.postMessage({ progress: 35 + completed / total * 60 }) });
      pageCount = pages.length;
    } else if (tool === 'pdf-page-number') {
      const { exportPdfWithPageNumbers } = await import('@toolknit-desktop/pdf-page-number-core.js');
      bytes = await exportPdfWithPageNumbers({
        sources: [{ id: 'input', bytes: inputs[0].bytes }],
        pages: pages.map(page => ({ sourceId: 'input', sourcePageIndex: page.pageIndex - 1 })),
        settings: { scope: 'custom', customRange: selected.map(page => page.pageIndex).join(','), start: options.start, position: options.position },
        onProgress: ({ percent }) => self.postMessage({ progress: 35 + percent * .6 })
      });
      pageCount = pages.length;
    } else if (tool === 'pdf-rotate') {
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
