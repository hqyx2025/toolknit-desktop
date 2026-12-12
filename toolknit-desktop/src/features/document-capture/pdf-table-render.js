import { independentTextGroups } from '../pdf-to-word/core/text-paint-groups.js';
import { captureError, makeCanvas, pageViewport, releaseCanvas } from './media.js';
import { planPdfTableSections } from './pdf-table.js';

function imageOperators(ops) {
  return new Set([
    ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageMaskXObject,
    ops.paintImageXObjectRepeat, ops.paintInlineImageXObjectGroup,
    ops.paintImageMaskXObjectRepeat, ops.paintImageMaskXObjectGroup
  ]);
}

function boundsAt(bounds, index) {
  if (index >= bounds.length || bounds.isEmpty(index)) return null;
  return [bounds.minX(index), bounds.minY(index), Math.min(1, bounds.maxX(index)), Math.min(1, bounds.maxY(index))];
}

async function render(page, canvas, viewport, operation, options) {
  const task = page.render({
    canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff', annotationMode: 0, ...options
  });
  operation.renderTask = task;
  try {
    await task.promise;
    operation.check();
    // Read the same pinned PDF.js display list used by the PDF-to-Word renderer.
    const list = task._internalRenderTask?.operatorList;
    if (!list?.lastChunk) throw captureError('failed');
    return list;
  } finally {
    operation.renderTask = null;
  }
}

function marginTextOperators(list, bounds, ops, masks) {
  const names = Object.fromEntries(Object.entries(ops).map(([name, code]) => [code, name]));
  const operations = list.fnArray.map((code, index) => ({ name: names[code] ?? '', args: list.argsArray[index] }));
  // PDF.js quantizes to a 256-step grid and font fallback can slightly extend the glyphs.
  const tolerance = 4 / 256;
  const matches = index => {
    const box = boundsAt(bounds, index);
    return box && masks.some(({ x, y, width, height }) =>
      box[0] >= x - tolerance && box[1] >= y - tolerance
      && box[2] <= x + width + tolerance && box[3] <= y + height + tolerance);
  };
  const excluded = new Set();
  for (const group of independentTextGroups(operations, { relativeMoves: true })) {
    const visible = group.filter(index => boundsAt(bounds, index));
    if (visible.length && visible.every(matches)) {
      for (const index of group) excluded.add(index);
    }
  }
  const textPaint = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
  if (list.fnArray.some((code, index) => textPaint.has(code) && matches(index) && !excluded.has(index))) {
    throw captureError('table-recognition-incomplete');
  }
  return excluded;
}

export async function withPdfTableSections(pdf, pageNumber, operation, readSections) {
  operation.check();
  const page = await pdf.getPage(pageNumber);
  let canvas;
  try {
    operation.check();
    const [{ items }, { OPS }, rawList] = await Promise.all([
      page.getTextContent(), import('pdfjs-dist/legacy/build/pdf.mjs'), page.getOperatorList({ annotationMode: 0 })
    ]);
    operation.check();
    const images = imageOperators(OPS);
    const base = page.getViewport({ scale: 1 });
    if (!rawList.fnArray.some(code => images.has(code))) {
      return await readSections(planPdfTableSections(items, base));
    }
    const viewport = pageViewport(page);
    canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    // Cleanup can rebuild the display list with different operator indexes on retry.
    page.recordedBBoxes = null;
    const list = await render(page, canvas, viewport, operation, { recordOperations: true });
    const bounds = page.recordedBBoxes;
    if (!bounds || bounds.length < list.fnArray.length) throw captureError('failed');
    const boxes = list.fnArray.flatMap((code, index) => {
      if (!images.has(code)) return [];
      const box = boundsAt(bounds, index);
      return box && box[2] > box[0] && box[3] > box[1]
        ? [[box[0] * base.width, box[1] * base.height, box[2] * base.width, box[3] * base.height]] : [];
    });
    const sections = planPdfTableSections(items, base, boxes);
    const masks = sections.flatMap(section => section.masks ?? []);
    if (masks.length) {
      const excluded = marginTextOperators(list, bounds, OPS, masks);
      if (excluded.size) {
        // Removing text paint operations preserves the pixels underneath them.
        const filtered = await render(page, canvas, viewport, operation, { operationsFilter: index => !excluded.has(index) });
        if (filtered !== list) throw captureError('table-recognition-incomplete');
      }
    }
    return await readSections(sections, canvas);
  } finally {
    if (canvas) page.recordedBBoxes = null;
    releaseCanvas(canvas);
    page.cleanup();
  }
}
