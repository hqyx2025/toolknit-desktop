import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { regionsFromOcr } from '@toolknit-desktop/features/ocr-editor/core.js';
import { capturePage, openPdf, pixelBox, releaseCanvas } from '@toolknit-desktop/features/document-capture/media.js';
import { coverPixels } from '@toolknit-desktop/features/document-capture/redaction.js';
import { buildTableWorkbook, readTable } from '@toolknit-desktop/features/document-capture/table.js';
import { extractPdfTextTable } from '@toolknit-desktop/features/document-capture/pdf-table.js';
import { MAX_FILE_BYTES } from './platform.js';
import { pagesInRange } from './pdf-range.js';
import { drawImageInput } from './image-processing.js';
import { bindCopy, bindFilePicker, publishBytes, publishText } from './tool-ui.js';
import { withOcr } from './ocr-engine.js';
import fontUrl from '../../toolknit-desktop/public/assets/fonts/NotoSansSC-Regular.ttf?url';

export function operation(controller, progress = () => {}) {
  const active = { abort: controller, check: () => controller.signal.throwIfAborted(), progress };
  controller.signal.addEventListener('abort', () => {
    active.renderTask?.cancel();
    void active.loadingTask?.destroy().catch(() => {});
  }, { once: true });
  return active;
}

async function imageCanvas(input, maxSide = 2200) {
  return drawImageInput(input, bitmap => {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  });
}

export async function canvasPng(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法保存画布');
  return new Uint8Array(await blob.arrayBuffer());
}

export function canvasPoint(canvas, event) {
  const bounds = canvas.getBoundingClientRect();
  const clamp = value => Math.max(0, Math.min(1, value));
  return {
    x: clamp((event.clientX - bounds.left) / bounds.width),
    y: clamp((event.clientY - bounds.top) / bounds.height)
  };
}

export function rectangle(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

function paintAnnotation(canvas, { from, to, kind, text, color }) {
  const context = canvas.getContext('2d');
  const box = rectangle(from, to);
  if (kind === 'mosaic') return coverPixels(canvas, [box]);
  const start = { x: from.x * canvas.width, y: from.y * canvas.height };
  const end = { x: to.x * canvas.width, y: to.y * canvas.height };
  context.strokeStyle = context.fillStyle = color;
  context.lineWidth = Math.max(2, canvas.width / 240);
  if (kind === 'text') {
    const size = Math.max(16, Math.round(canvas.width / 30));
    context.font = `700 ${size}px sans-serif`;
    context.fillText(text, start.x, Math.max(size, start.y), Math.max(1, canvas.width - start.x));
    return;
  }
  if (kind === 'rect') {
    const bounds = pixelBox(box, canvas.width, canvas.height);
    context.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
    return;
  }
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const size = Math.min(30, Math.max(10, canvas.width / 48));
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.moveTo(end.x - size * Math.cos(angle - .5), end.y - size * Math.sin(angle - .5));
  context.lineTo(end.x, end.y);
  context.lineTo(end.x - size * Math.cos(angle + .5), end.y - size * Math.sin(angle + .5));
  context.stroke();
}

function renderImageTools(page, editor) {
  page.innerHTML = `<section class="section">
    <div id="capture-picker"><button class="primary">选择${editor ? '文字图片' : '系统截图'}</button><input type="file" hidden></div>
    <canvas class="touch-image annotation-canvas" aria-label="图片预览与编辑" hidden></canvas>
    ${editor ? '<p class="muted">识别后点按文字框，或在列表选中一行修改。</p><label>文字框<select id="ocr-region"></select></label><label>替换文字<input id="ocr-replacement" maxlength="500"></label><button class="secondary" id="apply-ocr-edit" disabled>应用修改</button>'
      : '<label>标注<select id="annotation-type"><option value="rect">矩形</option><option value="arrow">箭头</option><option value="mosaic">马赛克</option><option value="text">文字</option></select></label><label>标注文字<input id="annotation-text" maxlength="120"></label><label>标注颜色<input id="annotation-color" type="color" value="#e22d2d"></label>'}
    <label>识别语言<select id="ocr-language"><option value="chi_sim">中文及英文</option><option value="eng">英文</option></select></label>
    <div class="actions"><button id="capture-run" class="primary" disabled>识别文字</button><button id="capture-cancel" class="secondary" disabled>取消</button>
    <button id="capture-undo" class="secondary" disabled>撤销</button></div>
    <p class="status" role="status"></p><label for="capture-output">识别结果</label><textarea id="capture-output" rows="6"></textarea>
    <div class="actions"><button id="copy-ocr" class="secondary">复制文字</button><button id="save-capture" class="secondary" disabled>保存 PNG</button>
    ${editor ? '<button id="save-searchable" class="secondary" disabled>保存可搜索 PDF</button>' : ''}</div></section>`;
  const root = page.querySelector('section');
  const canvas = root.querySelector('canvas');
  const status = root.querySelector('.status');
  const output = root.querySelector('textarea');
  const regionsSelect = root.querySelector('#ocr-region');
  const replacement = root.querySelector('#ocr-replacement');
  const save = root.querySelector('#save-capture');
  const searchable = root.querySelector('#save-searchable');
  const run = root.querySelector('#capture-run');
  const cancel = root.querySelector('#capture-cancel');
  const undo = root.querySelector('#capture-undo');
  const apply = root.querySelector('#apply-ocr-edit');
  let source;
  let active;
  let regions = [];
  let annotations = [];
  let modifications = [];
  let start;

  const observer = new MutationObserver(() => {
    if (root.isConnected) return;
    observer.disconnect();
    active?.abort();
    releaseCanvas(source);
  });
  observer.observe(page, { childList: true });

  function editedRegions() {
    const values = regions.map(region => ({ ...region }));
    for (const frame of modifications) if (values[frame.index]) values[frame.index].text = frame.text;
    return values;
  }
  function compose(result) {
    if (!source) return;
    result.width = source.width;
    result.height = source.height;
    const context = result.getContext('2d');
    context.drawImage(source, 0, 0);
    if (editor) {
      for (const region of editedRegions().filter(region => region.text !== region.original)) {
        context.fillStyle = '#ffffff';
        context.fillRect(region.x, region.y, region.width, region.height);
        context.fillStyle = '#171717';
        context.font = `${Math.max(4, Math.floor(region.height * .83))}px sans-serif`;
        context.textBaseline = 'middle';
        context.fillText(region.text, region.x, region.y + region.height / 2, region.width);
      }
    } else for (const annotation of annotations) paintAnnotation(result, annotation);
  }
  function selectRegion() {
    if (!editor || !regions.length) return;
    const region = editedRegions()[Number(regionsSelect.value)];
    if (region) replacement.value = region.text;
  }
  function display() {
    if (!source || !root.isConnected) return;
    compose(canvas);
    canvas.hidden = false;
    run.disabled = save.disabled = Boolean(active);
    cancel.disabled = !active;
    undo.disabled = !(editor ? modifications.length : annotations.length) || Boolean(active);
    if (editor) {
      apply.disabled = searchable.disabled = !regions.length || Boolean(active);
      output.value = editedRegions().map(region => region.text).join('\n');
      const index = Number(regionsSelect.value);
      if (regions[index]) {
        const region = regions[index];
        const context = canvas.getContext('2d');
        context.strokeStyle = '#e55440';
        context.lineWidth = Math.max(2, canvas.width / 500);
        context.strokeRect(region.x, region.y, region.width, region.height);
      }
    }
  }
  bindFilePicker(root.querySelector('#capture-picker'), {
    kind: 'image', accept: 'image/jpeg,image/png,image/webp',
    async onFiles([input]) {
      if (active) return;
      const next = await imageCanvas(input);
      releaseCanvas(source);
      source = next;
      regions = [];
      annotations = [];
      modifications = [];
      if (regionsSelect) regionsSelect.replaceChildren();
      output.value = '';
      status.textContent = `已导入 ${input.name}`;
      display();
    },
    onError: message => { status.textContent = message; }
  });
  if (editor) {
    regionsSelect.onchange = () => { selectRegion(); display(); };
    canvas.onclick = event => {
      const point = canvasPoint(canvas, event);
      const x = point.x * canvas.width, y = point.y * canvas.height;
      const index = regions.findIndex(region => x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height);
      if (index >= 0) { regionsSelect.value = String(index); selectRegion(); display(); }
    };
    apply.onclick = () => {
      modifications.push({ index: Number(regionsSelect.value), text: replacement.value });
      display();
    };
  } else {
    canvas.onpointerdown = event => {
      if (active || !event.isPrimary || annotations.length >= 100) return;
      start = canvasPoint(canvas, event);
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointerup = event => {
      if (!start || !event.isPrimary) return;
      const kind = root.querySelector('#annotation-type').value;
      const to = canvasPoint(canvas, event);
      const text = root.querySelector('#annotation-text').value.trim();
      if ((kind === 'text' && text) || (kind !== 'text' && Math.hypot(to.x - start.x, to.y - start.y) > .005)) {
        annotations.push({ from: start, to, kind, text, color: root.querySelector('#annotation-color').value });
        display();
      }
      start = undefined;
    };
    canvas.onpointercancel = () => { start = undefined; };
  }
  undo.onclick = () => {
    (editor ? modifications : annotations).pop();
    selectRegion();
    display();
  };
  cancel.onclick = () => active?.abort();
  run.onclick = async () => {
    if (!source || active) return;
    const controller = new AbortController();
    active = controller;
    display();
    const task = taskCenter.begin({ label: editor ? 'OCR 改字' : '截图文字识别', tool: editor ? 'ocr-editor' : 'quick-screenshot',
      cancel: () => controller.abort() });
    const working = document.createElement('canvas');
    compose(working);
    try {
      const result = await withOcr(root.querySelector('#ocr-language').value, controller.signal, percent => {
        status.textContent = `正在识别 ${Math.round(percent)}%`;
        task.progress(percent, status.textContent);
      }, ocr => ocr.recognize(working));
      if (!result.text) throw new Error('未识别到文字');
      if (editor) {
        source.getContext('2d').drawImage(working, 0, 0);
        regions = regionsFromOcr(result, source.width, source.height);
        modifications = [];
        regionsSelect.replaceChildren(...regions.map((region, index) => new Option(region.text.slice(0, 66), String(index))));
        selectRegion();
      } else output.value = result.text;
      status.textContent = `识别完成 · ${result.lines.length} 行`;
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = controller.signal.aborted ? '已取消识别' : String(error?.message || error);
    } finally {
      active = null;
      releaseCanvas(working);
      taskCenter.flush();
      display();
    }
  };
  bindCopy(root.querySelector('#copy-ocr'), output, status);

  async function exportImage(pdf) {
    if (!source || active) return;
    const result = document.createElement('canvas');
    compose(result);
    try {
      const png = await canvasPng(result);
      if (!pdf) return await publishBytes(png, 'png', editor ? 'ToolKnit-OCR' : 'ToolKnit-annotated', status);
      const [{ PDFDocument, setTextRenderingMode, TextRenderingMode }, { default: fontkit }] = await Promise.all([
        import('pdf-lib'), import('@toolknit-desktop/pdf-lib-fontkit.js')
      ]);
      const doc = await PDFDocument.create();
      doc.registerFontkit(fontkit);
      const font = await doc.embedFont(await (await fetch(fontUrl)).arrayBuffer(), { subset: true });
      const write = doc.addPage([result.width * .75, result.height * .75]);
      write.drawImage(await doc.embedPng(png), { x: 0, y: 0, width: write.getWidth(), height: write.getHeight() });
      write.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
      for (const region of editedRegions()) {
        if (region.text) write.drawText(region.text, { font, size: Math.max(3, region.height * .6),
          x: region.x * .75, y: (result.height - region.y - region.height) * .75 });
      }
      await publishBytes(await doc.save(), 'pdf', 'ToolKnit-OCR-searchable', status);
    } catch (error) { status.textContent = String(error?.message || error); }
    finally { releaseCanvas(result); }
  }
  save.onclick = () => exportImage(false);
  if (searchable) searchable.onclick = () => exportImage(true);
}

function renderTable(page, pdfInput) {
  const id = pdfInput ? 'pdf-to-excel' : 'table-scan';
  const title = pdfInput ? 'PDF 转 Excel' : '表格扫描';
  page.innerHTML = `<section class="section">
    <div id="table-picker"><button type="button" class="primary">选择${pdfInput ? ' PDF 文件' : '表格图片'}</button><input type="file" hidden></div>
    ${pdfInput ? '<label>页码<input id="table-range" maxlength="120" placeholder="例如 1,3-5，留空处理全部"></label>' : ''}
    <label>OCR 语言<select id="table-lang"><option value="chi_sim">中文及英文</option><option value="eng">英文</option></select></label>
    <div class="actions"><button id="table-run" class="primary" disabled>识别表格</button><button id="table-cancel" class="secondary" disabled>取消</button></div>
    <p class="status" role="status"></p><label id="sheet-label" hidden>校对页<select id="table-sheet"></select></label>
    <div id="table-grid" class="table-scroll"></div><button id="table-save" class="secondary" disabled>保存 XLSX</button></section>`;
  const root = page.querySelector('section');
  const status = root.querySelector('.status');
  const run = root.querySelector('#table-run');
  const cancel = root.querySelector('#table-cancel');
  const select = root.querySelector('#table-sheet');
  const save = root.querySelector('#table-save');
  const grid = root.querySelector('#table-grid');
  const tables = new Map();
  let file;
  let active;

  function display() {
    run.disabled = !file || Boolean(active);
    cancel.disabled = !active;
    save.disabled = !tables.size || Boolean(active);
    select.closest('label').hidden = !tables.size;
    const result = tables.get(Number(select.value));
    grid.replaceChildren();
    if (!result) return;
    const table = document.createElement('table');
    for (const [row, cells] of result.values.entries()) {
      const line = table.insertRow();
      for (const [column, value] of cells.entries()) {
        const cell = line.insertCell();
        const input = document.createElement('input');
        input.setAttribute('aria-label', `第 ${row + 1} 行第 ${column + 1} 列`);
        input.maxLength = 32767;
        input.value = value;
        input.oninput = () => { result.values[row][column] = input.value; };
        cell.append(input);
      }
    }
    grid.append(table);
  }
  const observer = new MutationObserver(() => {
    if (!root.isConnected) { observer.disconnect(); active?.abort(); }
  });
  observer.observe(page, { childList: true });
  select.onchange = display;
  bindFilePicker(root.querySelector('#table-picker'), {
    kind: pdfInput ? 'pdf' : 'image', accept: pdfInput ? '.pdf' : 'image/jpeg,image/png,image/webp',
    onFiles([input]) {
      if (active) return;
      file = input;
      tables.clear();
      status.textContent = `已选择 ${input.name}`;
      display();
    },
    onError: message => { status.textContent = message; }
  });
  cancel.onclick = () => active?.abort();
  run.onclick = async () => {
    if (!file || active) return;
    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    tables.clear();
    display();
    const task = taskCenter.begin({ tool: id, label: title, cancel: () => controller.abort() });
    const progress = percent => {
      status.textContent = `正在识别表格 ${Math.round(percent)}%`;
      task.progress(percent, status.textContent);
    };
    const op = operation(controller, progress);
    const language = root.querySelector('#table-lang').value;
    let pdf;
    const processed = new Map();
    try {
      if (!pdfInput) {
        const canvas = await imageCanvas(file);
        try {
          const table = await withOcr(language, signal, progress, ocr => readTable(canvas, null, ocr, op, progress));
          processed.set(0, table);
        } finally { releaseCanvas(canvas); }
      } else {
        pdf = await openPdf(file.bytes, op);
        const pages = pagesInRange(Array.from({ length: pdf.numPages }, (_, index) => ({ pageIndex: index + 1 })), root.querySelector('#table-range').value);
        if (pages.length > 15) throw new Error('一次最多处理 15 页，请缩小页码范围');
        const scans = [];
        for (const { pageIndex } of pages) {
          signal.throwIfAborted();
          const source = await pdf.getPage(pageIndex);
          try {
            const content = await source.getTextContent();
            let table;
            try { table = extractPdfTextTable(content.items); } catch { /* try OCR for non-text and irregular pages */ }
            if (table?.values?.some(row => row.some(Boolean))) processed.set(pageIndex - 1, table);
            else scans.push(pageIndex - 1);
          } finally { source.cleanup(); }
        }
        if (scans.length) await withOcr(language, signal, progress, async ocr => {
          for (const index of scans) {
            const { canvas } = await capturePage({ pdf }, index, op);
            try {
              const table = await readTable(canvas, null, ocr, op, progress);
              if (table.values.some(row => row.some(Boolean))) processed.set(index, table);
            } finally { releaseCanvas(canvas); }
          }
        });
      }
      if (!processed.size) throw new Error('未识别到表格内容');
      for (const [index, table] of [...processed].sort(([a], [b]) => a - b)) tables.set(index, table);
      select.replaceChildren(...[...tables.keys()].map(index => new Option(`第 ${index + 1} 页`, String(index))));
      status.textContent = `已识别 ${tables.size} 个工作表，可逐格校对`;
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = signal.aborted ? '已取消识别' : String(error?.message || error);
    } finally {
      await pdf?.loadingTask.destroy().catch(() => {});
      active = null;
      taskCenter.flush();
      display();
    }
  };
  save.onclick = async () => {
    try {
      const bytes = await buildTableWorkbook(tables, index => `Page ${index}`);
      if (bytes.length > MAX_FILE_BYTES) throw new Error('表格结果超过 32 MiB');
      await publishBytes(bytes, 'xlsx', `ToolKnit-${id}`, status);
    } catch (error) { status.textContent = String(error?.message || error); }
  };
}

export const captureTools = {
  'quick-screenshot': page => renderImageTools(page, false),
  'ocr-editor': page => renderImageTools(page, true),
  'table-scan': page => renderTable(page, false),
  'pdf-to-excel': page => renderTable(page, true)
};
