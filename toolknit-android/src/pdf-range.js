import { selectPdfSplitRange } from '@toolknit-desktop/features/pdf-split/selection.js';

export function pagesInRange(pages, range = '') {
  const text = range.normalize('NFKC').trim();
  if (!text) return pages;
  const selection = pages.map(page => ({ ...page, selected: false }));
  const errors = { rangeEmpty: '页码之间请用逗号分隔', rangeFormat: '请输入页码或范围，例如 1,3-5', rangeBounds: `页码应在 1 至 ${pages.length} 之间`, rangeOrder: '页码范围应从小到大' };
  try {
    for (const part of text.split(/[,、]/)) selectPdfSplitRange(selection, part);
  } catch (error) { throw new Error(errors[error.code] || '无法解析页码范围'); }
  return selection.filter(page => page.selected);
}
