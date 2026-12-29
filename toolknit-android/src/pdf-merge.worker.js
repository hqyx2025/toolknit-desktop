import { PDFDocument } from 'pdf-lib';
import { mergePdfPages, assertPdfMergeSelection } from '@toolknit-desktop/pdf-merge-core.js';

self.onmessage = async ({ data: { inputs } }) => {
  try {
    assertPdfMergeSelection(inputs, inputs.reduce((sum, item) => sum + item.bytes.byteLength, 0));
    const documents = [];
    const pages = [];
    for (const [fileIndex, item] of inputs.entries()) {
      const document = await PDFDocument.load(item.bytes);
      for (let pageIndex = 1; pageIndex <= document.getPageCount(); pageIndex++) {
        pages.push({ fileIndex, pageIndex });
      }
      if (pages.length > 200) throw new Error('试验版合并最多支持 200 页');
      documents.push({ fileData: item.bytes });
      self.postMessage({ progress: (fileIndex + 1) / inputs.length * 35 });
    }
    const bytes = await mergePdfPages({ documents, pages });
    if (bytes.byteLength > 32 * 1024 * 1024) throw new Error('合并结果超过 32 MiB');
    self.postMessage({ bytes, pageCount: pages.length }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
