import { MAX_TABLE_CELL_LENGTH } from './table-limits.js';

const MAX_ROWS = 1200;
const MAX_COLUMNS = 50;
const COLUMN_ALIGNMENT = 8;

function textFragments(items) {
  return items.flatMap(item => {
    if (typeof item?.str !== 'string' || !item.str.trim() || !Array.isArray(item.transform)) return [];
    const x = Number(item.transform[4]);
    const y = Number(item.transform[5]);
    const height = Math.abs(Number(item.transform[3])) || Number(item.height) || 10;
    const width = Number(item.width);
    if (![x, y, height, width].every(Number.isFinite) || height <= 0 || width < 0) return [];
    return [{ text: item.str.trim(), x, y, height, width }];
  });
}

function groupRows(fragments) {
  const rows = [];
  for (const fragment of fragments.sort((left, right) => right.y - left.y || left.x - right.x)) {
    let row = rows.at(-1);
    const tolerance = Math.max(2, fragment.height * 0.35);
    if (!row || Math.abs(row.y - fragment.y) > tolerance) {
      row = { y: fragment.y, height: fragment.height, fragments: [] };
      rows.push(row);
    }
    row.fragments.push(fragment);
    row.height = Math.max(row.height, fragment.height);
  }
  return rows;
}

function splitCells(row) {
  const cells = [];
  for (const fragment of row.fragments.sort((left, right) => left.x - right.x)) {
    const previous = cells.at(-1);
    const gap = previous ? fragment.x - (previous.x + previous.width) : Infinity;
    if (!previous || gap > Math.max(12, row.height * 1.6)) {
      cells.push({ text: fragment.text, x: fragment.x, width: fragment.width });
    } else {
      previous.text += ` ${fragment.text}`;
      previous.width = Math.max(previous.x + previous.width, fragment.x + fragment.width) - previous.x;
    }
  }
  return cells;
}

function columnAnchors(rows) {
  const positions = rows.flatMap(row => row.cells.map(cell => cell.x)).sort((a, b) => a - b);
  const clusters = [];
  for (const x of positions) {
    const nearest = clusters.at(-1);
    if (nearest && x - nearest.last <= COLUMN_ALIGNMENT) {
      nearest.total += x;
      nearest.count += 1;
      nearest.last = x;
    } else {
      clusters.push({ x, last: x, total: x, count: 1 });
    }
  }
  return clusters.map(cluster => cluster.total / cluster.count);
}

function areNeighboringRows(upper, lower) {
  return upper.y - lower.y <= 5 * Math.max(upper.height, lower.height);
}

function hasAlignedTableRows(rows) {
  // Aligned headers and footers can share columns while spanning the whole page.
  return rows.some((row, index) => {
    const next = rows[index + 1];
    return next && areNeighboringRows(row, next) && row.cells.filter(cell =>
      next.cells.some(other => Math.abs(cell.x - other.x) <= COLUMN_ALIGNMENT)).length >= 2;
  });
}

function pdfRows(items) {
  return groupRows(textFragments(items)).map(row => ({ ...row, cells: splitCells(row) }));
}

function extractRows(rows) {
  if (!rows.length) return { values: [], rows: [], columns: [] };
  if (rows.length > MAX_ROWS) throw new Error('capture:grid-size');

  const anchors = columnAnchors(rows);
  if (anchors.length > MAX_COLUMNS) throw new Error('capture:grid-size');
  const columns = anchors.length ? anchors : [0];
  if (rows.length * columns.length > MAX_ROWS) throw new Error('capture:grid-size');
  const values = rows.map(row => {
    const cells = Array.from({ length: columns.length }, () => '');
    for (const cell of row.cells) {
      const column = columns.reduce((best, anchor, index) =>
        Math.abs(cell.x - anchor) < Math.abs(cell.x - columns[best]) ? index : best, 0);
      cells[column] = cells[column] ? `${cells[column]} ${cell.text}` : cell.text;
    }
    return cells;
  });
  if (values.some(row => row.some(value => value.length > MAX_TABLE_CELL_LENGTH))) throw new Error('capture:cell-size');
  return { values, rows: [], columns: [] };
}

export function extractPdfTextTable(items) {
  return extractRows(pdfRows(items));
}

function isolatedMarginText(page, rows) {
  if (!rows.length) return [];
  const [, bottom, , top] = page.view;
  const viewport = page.getViewport({ scale: 1 });
  return rows.flatMap((row, index) => {
    const above = rows[index - 1];
    const below = rows[index + 1];
    const position = (top - row.y) / (top - bottom);
    if ((position > 0.25 && position < 0.75)
      || (above && areNeighboringRows(above, row)) || (below && areNeighboringRows(row, below))) return [];
    return row.fragments.filter(({ width }) => width > 0).map(({ x, y, width, height }) => {
      const [x1, y1] = viewport.convertToViewportPoint(x, y - height * 0.25);
      const [x2, y2] = viewport.convertToViewportPoint(x + width, y + height);
      return {
        x: Math.min(x1, x2) / viewport.width,
        y: Math.min(y1, y2) / viewport.height,
        width: Math.abs(x2 - x1) / viewport.width,
        height: Math.abs(y2 - y1) / viewport.height
      };
    });
  });
}

export async function readPdfTable(pdf, pageNumber, operation) {
  operation.check();
  const page = await pdf.getPage(pageNumber);
  try {
    const [content, { OPS }, operatorList] = await Promise.all([
      page.getTextContent(), import('pdfjs-dist/legacy/build/pdf.mjs'), page.getOperatorList({ annotationMode: 0 })
    ]);
    operation.check();
    const rows = pdfRows(content.items);
    const imageOperators = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject,
      OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup,
      OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat]);
    if (!hasAlignedTableRows(rows) && operatorList.fnArray.some(op => imageOperators.has(op))) {
      return { hasRasterScan: true, edgeText: isolatedMarginText(page, rows) };
    }
    return extractRows(rows);
  } finally {
    page.cleanup?.();
  }
}
