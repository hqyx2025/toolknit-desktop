import { MAX_TABLE_CELL_LENGTH } from './table-limits.js';

const MAX_ROWS = 1200;
const MAX_COLUMNS = 50;
const COLUMN_ALIGNMENT = 8;
const MIN_SCAN_WIDTH = 48;
const MIN_SCAN_HEIGHT = 24;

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

function hasNativeCells(rows) {
  return rows.some((row, index) => {
    const next = rows[index + 1];
    return row.cells.length > 1 || (next && areNeighboringRows(row, next)
      && Math.abs(row.cells[0].x - next.cells[0].x) <= COLUMN_ALIGNMENT);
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

function fragmentBox(viewport, { x, y, width, height }) {
  const [x1, y1] = viewport.convertToViewportPoint(x, y - height * 0.25);
  const [x2, y2] = viewport.convertToViewportPoint(x + width, y + height);
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

function normalizeBox([left, top, right, bottom], viewport) {
  return {
    x: left / viewport.width, y: top / viewport.height,
    width: (right - left) / viewport.width, height: (bottom - top) / viewport.height
  };
}

function imageBounds({ fnArray, argsArray }, viewport, { OPS, Util }) {
  const pageBounds = [0, 0, viewport.width, viewport.height];
  let state = { matrix: viewport.transform, clip: pageBounds };
  const stack = [];
  const images = [];
  const transformedBounds = (bounds, matrix) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    Util.axialAlignedBoundingBox(bounds, matrix, box);
    return box;
  };

  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    const args = argsArray[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push(state);
      if (op === OPS.paintFormXObjectBegin) {
        const [formMatrix, formBounds] = args;
        const matrix = formMatrix ? Util.transform(state.matrix, formMatrix) : state.matrix;
        const clip = formBounds && state.clip
          ? Util.intersect(state.clip, transformedBounds(formBounds, matrix))
          : state.clip;
        state = { matrix, clip };
      }
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      state = stack.pop() ?? state;
    } else if (op === OPS.transform) {
      state = { ...state, matrix: Util.transform(state.matrix, args) };
    } else if (state.clip && (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject
      || op === OPS.paintImageMaskXObject)) {
      // This unoptimized operator list paints each image into a unit square.
      const bounds = Util.intersect(state.clip, transformedBounds([0, 0, 1, 1], state.matrix));
      if (bounds && bounds[2] > bounds[0] && bounds[3] > bounds[1]) images.push(bounds);
    }
  }
  return images;
}

function joinedImageBounds(images) {
  const regions = [];
  for (const image of images) {
    let bounds = image;
    // Neighboring tiles can make up a single scanned table.
    for (let i = regions.length - 1; i >= 0; i--) {
      const other = regions[i];
      if (bounds[0] > other[2] + 1 || bounds[1] > other[3] + 1
        || other[0] > bounds[2] + 1 || other[1] > bounds[3] + 1) continue;
      bounds = [Math.min(bounds[0], other[0]), Math.min(bounds[1], other[1]),
        Math.max(bounds[2], other[2]), Math.max(bounds[3], other[3])];
      regions.splice(i, 1);
      i = regions.length;
    }
    regions.push(bounds);
  }
  return regions;
}

function marginFragments(rows, viewport) {
  const blocks = [];
  for (const row of rows) {
    const previous = blocks.at(-1);
    if (previous && areNeighboringRows(previous.at(-1), row)) previous.push(row);
    else blocks.push([row]);
  }
  return new Set(blocks.flatMap(block => {
    const fragments = block.flatMap(row => row.fragments);
    const boxes = fragments.map(fragment => fragmentBox(viewport, fragment));
    const edge = viewport.height * 0.25;
    return boxes.every(box => box[3] <= edge) || boxes.every(box => box[1] >= viewport.height - edge)
      ? fragments : [];
  }));
}

function pageSections(rows, scans, viewport) {
  const margins = marginFragments(rows, viewport);
  const decorations = [...margins].map(fragment => fragmentBox(viewport, fragment));
  const sections = scans.map(bounds => ({
    y: bounds[1], x: bounds[0], crop: normalizeBox(bounds, viewport),
    masks: decorations.filter(box => box[0] < bounds[2] && box[2] > bounds[0]
      && box[1] < bounds[3] && box[3] > bounds[1]).map(box => normalizeBox(box, viewport))
  }));
  const native = [];
  for (const [rowIndex, row] of rows.entries()) {
    const outside = row.fragments.filter(fragment => {
      const [left, top, right, bottom] = fragmentBox(viewport, fragment);
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      return !scans.some(box => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
    });
    if (!outside.length) continue;
    const above = rows[rowIndex - 1];
    const below = rows[rowIndex + 1];
    const isolated = !(above && areNeighboringRows(above, row)) && !(below && areNeighboringRows(row, below));
    if (isolated && outside.length === 1 && margins.has(outside[0])) continue;
    const [x, y] = fragmentBox(viewport, outside[0]);
    const nativeRow = { ...row, cells: splitCells({ ...row, fragments: outside }) };
    const previous = native.at(-1);
    if (!previous || scans.some(box => box[1] >= previous.lastY && box[3] <= y)) {
      native.push({ x, y, lastY: y, rows: [nativeRow] });
    } else {
      previous.rows.push(nativeRow);
      previous.lastY = y;
    }
  }
  sections.push(...native.map(({ x, y, rows }) => ({ x, y, table: extractRows(rows) })));
  return sections.sort((a, b) => a.y - b.y || a.x - b.x);
}

export async function readPdfTableSections(pdf, pageNumber, operation) {
  operation.check();
  const page = await pdf.getPage(pageNumber);
  try {
    operation.check();
    const [content, pdfjs, operatorList] = await Promise.all([
      page.getTextContent(), import('pdfjs-dist/legacy/build/pdf.mjs'), page.getOperatorList({ annotationMode: 0 })
    ]);
    operation.check();
    const rows = pdfRows(content.items);
    const viewport = page.getViewport({ scale: 1 });
    const images = joinedImageBounds(imageBounds(operatorList, viewport, pdfjs));
    // A page number alone cannot rule out a small scanned table.
    const hasNativeTable = hasNativeCells(rows);
    const scans = images.filter(box => !hasNativeTable
      || (box[2] - box[0] >= MIN_SCAN_WIDTH && box[3] - box[1] >= MIN_SCAN_HEIGHT));
    if (scans.length > MAX_COLUMNS) throw new Error('capture:grid-size');
    return scans.length ? pageSections(rows, scans, viewport) : [{ table: extractRows(rows) }];
  } finally {
    page.cleanup?.();
  }
}

export function combinePdfTables(tables) {
  if (tables.length === 1) return tables[0];
  const values = tables.flatMap(table => table.values);
  if (values.length > MAX_ROWS) throw new Error('capture:grid-size');
  const columns = Math.max(0, ...values.map(row => row.length));
  if (values.length * columns > MAX_ROWS) throw new Error('capture:grid-size');
  return {
    values: values.map(row => [...row, ...Array(columns - row.length).fill('')]),
    rows: [],
    columns: []
  };
}
