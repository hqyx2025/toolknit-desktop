import { MAX_TABLE_CELL_LENGTH } from './table-limits.js';

const MAX_ROWS = 1200;
const MAX_COLUMNS = 50;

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
    if (nearest && x - nearest.last <= 8) {
      nearest.total += x;
      nearest.count += 1;
      nearest.last = x;
    } else {
      clusters.push({ x, last: x, total: x, count: 1 });
    }
  }
  return clusters.map(cluster => cluster.total / cluster.count);
}

function multiplyMatrices(left, right) {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5]
  ];
}

function hasDominantRasterImage(operatorList, ops, bounds) {
  const identity = [1, 0, 0, 1, 0, 0];
  let transform = identity;
  const savedTransforms = [];
  let coveredArea = 0;
  for (let index = 0; index < operatorList.fnArray.length; index++) {
    const operation = operatorList.fnArray[index];
    if (operation === ops.save) savedTransforms.push(transform);
    else if (operation === ops.restore) transform = savedTransforms.pop() || identity;
    else if (operation === ops.transform) {
      transform = multiplyMatrices(transform, operatorList.argsArray[index]);
    } else if (operation === ops.paintImageXObject || operation === ops.paintInlineImageXObject
      || operation === ops.paintImageMaskXObject || operation === ops.paintInlineImageMaskXObject) {
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [
        transform[0] * x + transform[2] * y + transform[4],
        transform[1] * x + transform[3] * y + transform[5]
      ]);
      const x = corners.map(point => point[0]);
      const y = corners.map(point => point[1]);
      const visibleWidth = Math.max(0, Math.min(bounds.right, Math.max(...x)) - Math.max(bounds.left, Math.min(...x)));
      const visibleHeight = Math.max(0, Math.min(bounds.top, Math.max(...y)) - Math.max(bounds.bottom, Math.min(...y)));
      coveredArea += visibleWidth * visibleHeight;
    }
  }
  return coveredArea / bounds.area >= 0.2;
}

export function extractPdfTextTable(items) {
  const rows = groupRows(textFragments(items)).map(row => ({ ...row, cells: splitCells(row) }));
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

export async function readPdfTable(pdf, pageNumber, operation) {
  operation.check();
  const page = await pdf.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    operation.check();
    const table = extractPdfTextTable(content.items);
    const [left, bottom, right, top] = page.view;
    const pageWidth = right - left;
    const pageHeight = top - bottom;
    const edgeText = content.items.flatMap(item => {
      if (typeof item?.str !== 'string' || !item.str.trim() || !Array.isArray(item.transform)) return [];
      const x = Number(item.transform[4]);
      const y = Number(item.transform[5]);
      const width = Number(item.width);
      const height = Math.abs(Number(item.transform[3])) || Number(item.height) || 10;
      const topRatio = (top - y) / pageHeight;
      const bottomRatio = (top - y + height) / pageHeight;
      if (![x, y, width, height].every(Number.isFinite) || width <= 0
        || (topRatio > 0.1 && bottomRatio < 0.9)) return [];
      return [{
        x: Math.max(0, (x - left) / pageWidth),
        y: Math.max(0, (top - y - height) / pageHeight),
        width: Math.min(1, width / pageWidth),
        height: Math.min(1, height / pageHeight)
      }];
    });
    const [{ OPS }, operatorList] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'), page.getOperatorList()
    ]);
    operation.check();
    const isPageEdgeText = item => {
      const y = Number(item.transform?.[5]);
      const height = Math.abs(Number(item.transform?.[3])) || Number(item.height) || 10;
      const topRatio = (top - y) / pageHeight;
      const bottomRatio = (top - y + height) / pageHeight;
      return topRatio <= 0.1 || bottomRatio >= 0.9;
    };
    const bodyTable = extractPdfTextTable(content.items.filter(item => !isPageEdgeText(item)));
    const hasNativeTable = bodyTable.values.length > 1 && bodyTable.values[0]?.length > 1;
    const hasRasterScan = !hasNativeTable && hasDominantRasterImage(operatorList, OPS, {
      left, bottom, right, top, area: pageWidth * pageHeight
    });
    return Object.assign(hasNativeTable ? bodyTable : table, { hasRasterScan, edgeText });
  } finally {
    page.cleanup?.();
  }
}
