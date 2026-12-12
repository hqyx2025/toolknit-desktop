import { createCaptureWorkspace, appendBox } from './workspace.js';
import { buildTableWorkbook, columnName, readTable } from './table.js';
import { MAX_TABLE_CELL_LENGTH } from './table-limits.js';
import { makeCanvas, releaseCanvas } from './media.js';
import { PDF_TO_EXCEL_MAX_INPUT_BYTES } from '../pdf-to-excel/limits.js';
import './capture.css';

export function initTableScanTool(context, { toolId = 'table-scan', extractPdfText = false } = {}) {
  const prefix = extractPdfText ? 'pdfExcel' : 'table';
  return createCaptureWorkspace(context, toolId, api => {
    const { q, tr, event, state, notice, sync, run, save, annotations, clearOutput, ocr, hasOcr } = api;
    const crops = new Map();
    const tables = new Map();
    let focusedCell = null;

    function reset() {
      crops.clear();
      tables.clear();
      focusedCell = null;
    }
    function controls() {
      const table = tables.get(state.page);
      const hasPdfText = Boolean(extractPdfText && state.source?.pdf);
      q('desktop').hidden = hasOcr || hasPdfText;
      q('recognize').disabled = state.busy || !state.view || !(hasOcr || hasPdfText);
      q('recognize').textContent = tr(table ? `${prefix}.recognizeAgain` : `${prefix}.recognize`);
      q('clearCrop').disabled = state.busy || !crops.has(state.page);
      q('save').disabled = state.busy || !tables.size;
      q('tableLabel').hidden = !table;
      if (table) q('tableLabel').textContent = tr(`${prefix}.size`, { rows: table.values.length, columns: table.values[0].length });
      for (const field of q('grid').querySelectorAll('textarea')) field.readOnly = state.busy;
    }
    function header(value, scope) {
      const cell = document.createElement('th');
      cell.textContent = value;
      if (scope) cell.scope = scope;
      return cell;
    }
    function show() {
      focusedCell = null;
      const root = q('grid');
      const result = tables.get(state.page);
      const empty = q('gridEmpty');
      root.replaceChildren(empty);
      empty.hidden = !!result;
      if (!result) return;
      const table = document.createElement('table');
      table.setAttribute('aria-label', tr('table.result'));
      const columnHeaders = table.createTHead().insertRow();
      columnHeaders.append(header(''));
      result.values[0].forEach((_, column) => columnHeaders.append(header(columnName(column), 'col')));
      const body = table.createTBody();
      result.values.forEach((values, rowIndex) => {
        const row = body.insertRow();
        row.append(header(String(rowIndex + 1), 'row'));
        values.forEach((value, column) => {
          const field = document.createElement('textarea');
          field.value = value;
          field.rows = Math.min(3, Math.max(1, value.split('\n').length));
          field.maxLength = MAX_TABLE_CELL_LENGTH;
          field.spellcheck = false;
          field.dataset.row = String(rowIndex);
          field.dataset.column = String(column);
          field.setAttribute('aria-label', columnName(column) + (rowIndex + 1));
          row.insertCell().append(field);
        });
      });
      root.append(table);
      controls();
    }
    function withoutPageEdgeText(canvas, fragments) {
      if (!fragments?.length) return canvas;
      const masked = makeCanvas(canvas.width, canvas.height);
      const context = masked.getContext('2d');
      context.drawImage(canvas, 0, 0);
      context.fillStyle = '#fff';
      for (const fragment of fragments) {
        context.fillRect(
          fragment.x * canvas.width - 2,
          fragment.y * canvas.height - 2,
          fragment.width * canvas.width + 4,
          fragment.height * canvas.height + 4
        );
      }
      return masked;
    }
    function recognize() {
      if (!state.view || !(hasOcr || (extractPdfText && state.source?.pdf))) return;
      const page = state.page;
      const table = tables.get(page);
      if (table?.edited && !window.confirm(tr('table.replaceEdits'))) return;
      return run(`${prefix}.reading`, async (operation, progress) => {
        let result;
        if (extractPdfText && state.source?.pdf && !crops.has(page)) {
          const { readPdfTable } = await import('./pdf-table.js');
          result = await readPdfTable(state.source.pdf, page + 1, operation);
        }
        const hasRasterScan = extractPdfText && state.source?.pdf && !crops.has(page)
          && result?.hasRasterImages;
        if (!result?.values?.length || hasRasterScan) {
          if (!hasOcr) {
            if (hasRasterScan || !result?.values?.length) throw new Error('capture:ocr-unavailable');
          } else {
            const sourceCanvas = hasRasterScan
              ? withoutPageEdgeText(state.view.canvas, result.edgeText)
              : state.view.canvas;
            let ocrResult;
            try {
              ocrResult = await readTable(sourceCanvas, crops.get(page), ocr, operation, progress);
            } finally {
              if (sourceCanvas !== state.view.canvas) releaseCanvas(sourceCanvas);
            }
            operation.check();
            if (hasRasterScan && ocrResult.values.flat().filter(value => value.trim()).length < 2) {
              throw new Error('capture:table-recognition-incomplete');
            }
            if (!result?.values?.length || hasRasterScan || ocrResult.values.some(row => row.some(Boolean))) result = ocrResult;
          }
        }
        operation.check();
        if (result.values.some(row => row.some(value => value.length > MAX_TABLE_CELL_LENGTH))) {
          throw new Error('capture:cell-size');
        }
        tables.set(page, result);
        clearOutput();
        show();
        annotations();
        notice(result.values.some(row => row.some(Boolean)) ? `${prefix}.recognized` : 'table.noText');
      });
    }
    event('recognize', 'click', recognize);
    event('clearCrop', 'click', () => {
      crops.delete(state.page);
      annotations();
      sync();
      notice('table.cropCleared');
    });
    event('grid', 'focusin', e => {
      if (e.target.tagName !== 'TEXTAREA') return;
      focusedCell = { row: Number(e.target.dataset.row), column: Number(e.target.dataset.column) };
      annotations();
    });
    event('grid', 'focusout', () => { focusedCell = null; annotations(); });
    event('grid', 'input', e => {
      const field = e.target;
      if (field.tagName !== 'TEXTAREA' || state.busy) return;
      const table = tables.get(state.page);
      table.values[Number(field.dataset.row)][Number(field.dataset.column)] = field.value;
      table.edited = true;
      clearOutput();
      notice('table.edited');
    });
    event('grid', 'paste', e => {
      const field = e.target;
      if (field.tagName !== 'TEXTAREA' || state.busy) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text?.includes('\t')) return;
      e.preventDefault();
      const table = tables.get(state.page);
      const startRow = Number(field.dataset.row);
      const startColumn = Number(field.dataset.column);
      text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').forEach((line, offset) => {
        const row = table.values[startRow + offset];
        if (!row) return;
        line.split('\t').slice(0, row.length - startColumn).forEach((value, index) => {
          const column = startColumn + index;
          const next = value.slice(0, MAX_TABLE_CELL_LENGTH);
          row[column] = next;
          q('grid').querySelector('textarea[data-row="' + (startRow + offset) + '"][data-column="' + column + '"]').value = next;
        });
      });
      table.edited = true;
      clearOutput();
      notice('table.edited');
    });
    event('save', 'click', () => save({
      label: `${prefix}.exporting`,
      folder: extractPdfText ? 'PDF_To_Excel' : 'Excel_OCR',
      suffix: extractPdfText ? '-tables' : '-table',
      extension: 'xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      build: () => buildTableWorkbook(tables, page => tr(`${prefix}.sheet`, { page })), done: `${prefix}.saved`
    }));
    return {
      reset, sync: controls, show,
      mark(box) {
        crops.set(state.page, box);
        focusedCell = null;
        annotations();
        sync();
        notice('table.cropSet');
      },
      draw(layer) {
        const crop = crops.get(state.page);
        if (crop) appendBox(layer, crop);
        const table = tables.get(state.page);
        if (!table?.rows?.length || !table?.columns?.length) return;
        const { rows, columns } = table;
        const left = columns[0];
        const top = rows[0];
        const width = columns.at(-1) - left;
        const height = rows.at(-1) - top;
        for (const x of columns) appendBox(layer, { x, y: top, width: 0, height }, 'is-grid');
        for (const y of rows) appendBox(layer, { x: left, y, width, height: 0 }, 'is-grid');
        if (focusedCell) {
          const { row, column } = focusedCell;
          appendBox(layer, {
            x: columns[column], y: rows[row], width: columns[column + 1] - columns[column], height: rows[row + 1] - rows[row]
          }, 'is-active');
        }
      }
    };
  }, extractPdfText ? { maxPdfBytes: PDF_TO_EXCEL_MAX_INPUT_BYTES, pdfSizeErrorCode: 'pdf-excel-size' } : undefined);
}
