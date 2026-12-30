import { PDFDocument, degrees } from 'pdf-lib';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { capturePage, openPdf, releaseCanvas } from '@toolknit-desktop/features/document-capture/media.js';
import { buildRedactedPdf, coverPixels } from '@toolknit-desktop/features/document-capture/redaction.js';
import { canvasPng, canvasPoint, operation, rectangle } from './capture-tools.js';
import { drawImageInput } from './image-processing.js';
import { MAX_FILE_BYTES } from './platform.js';
import { bindFilePicker, publishBytes } from './tool-ui.js';

const historyLimit = 64 * 1024 * 1024;

function imagePlacement(sheet, width, height) {
  const size = sheet.getSize();
  const scale = Math.min(size.width * .7 / width, size.height * .5 / height, 1);
  const w = width * scale, h = height * scale;
  return { x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h };
}

async function editorImage(file) {
  return drawImageInput(file, async bitmap => {
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    try { return await canvasPng(canvas); } finally { releaseCanvas(canvas); }
  });
}

function renderPdfStudio(page, redact) {
  const tool = redact ? 'pdf-redact' : 'pdf-editor';
  const title = redact ? 'PDF 遮盖' : 'PDF 编辑器';
  page.innerHTML = `<section class="section">
    <div class="actions"><div id="studio-picker"><button class="primary">导入 PDF</button><input type="file" hidden></div>
    ${redact ? '' : '<button id="studio-new" class="secondary">新建空白 PDF</button>'}</div>
    ${redact ? '<p class="muted">拖选需遮盖的区域。导出为重新生成的图像 PDF，移除文字层、附件和原文档对象。</p>'
      : '<p class="muted">可管理页面，插入居中的文字图片或照片。使用预览缩放查看。</p>'}
    <div class="actions"><button class="secondary" id="studio-prev" disabled>上一页</button><button class="secondary" id="studio-next" disabled>下一页</button></div>
    <p id="studio-page"></p><label>预览缩放<input id="studio-zoom" type="range" min="100" max="250" step="10" value="100"></label>
    <div class="studio-preview"><canvas class="${redact ? 'annotation-canvas' : ''}" aria-label="PDF 页面预览" hidden></canvas></div>
    <div class="actions">
      <button id="studio-undo" class="secondary" disabled>撤销</button>
      ${redact ? '' : '<button id="studio-redo" class="secondary" disabled>重做</button>'}
    </div>
    ${redact ? '' : `<div class="actions">
      <button id="studio-blank" class="secondary" disabled>插入空白页</button><button id="studio-delete" class="secondary" disabled>删除当前页</button>
      <button id="studio-rotate" class="secondary" disabled>旋转 90°</button><button id="studio-move" class="secondary" disabled>向前移动</button></div>
      <label>页面标注文字<input id="studio-text" maxlength="160"></label><button id="studio-insert-text" class="secondary" disabled>插入文字</button>
      <div id="studio-image"><button class="secondary" disabled>插入图片</button><input type="file" hidden></div>`}
    <p class="status" role="status"></p><div class="actions"><button id="studio-save" class="primary" disabled>保存 PDF</button>
    <button id="studio-cancel" class="secondary" disabled>取消处理</button></div></section>`;
  const root = page.querySelector('section');
  const view = root.querySelector('canvas');
  const status = root.querySelector('.status');
  const control = key => root.querySelector(`#studio-${key}`);
  const marks = new Map();
  const markedPages = [];
  const previous = [];
  const future = [];
  let source;
  let pageIndex = 0;
  let rendered;
  let active;
  let start;
  const observer = new MutationObserver(() => {
    if (root.isConnected) return;
    observer.disconnect();
    active?.abort();
    releaseCanvas(rendered);
    void source?.pdf.loadingTask.destroy().catch(() => {});
  });
  observer.observe(page, { childList: true });

  function update() {
    const available = Boolean(source && !active);
    control('prev').disabled = !available || pageIndex <= 0;
    control('next').disabled = !available || pageIndex >= source.count - 1;
    control('save').disabled = !available || (redact && !marks.size);
    control('undo').disabled = !available || (redact ? !markedPages.length : !previous.length);
    control('cancel').disabled = !active;
    if (!redact) {
      control('redo').disabled = !available || !future.length;
      control('blank').disabled = !available || source.count >= 40;
      control('delete').disabled = !available || source.count <= 1;
      control('move').disabled = !available || pageIndex < 1;
      control('rotate').disabled = control('insert-text').disabled = control('image').querySelector('button').disabled = !available;
    }
    control('page').textContent = source ? `第 ${pageIndex + 1} / ${source.count} 页` : '';
  }

  async function action(work) {
    if (active) return;
    active = new AbortController();
    update();
    try { await work(operation(active)); }
    catch (error) { status.textContent = active.signal.aborted ? '已取消' : String(error?.message || error); }
    finally { active = null; update(); }
  }

  function paint(drag) {
    if (!rendered) return;
    view.width = rendered.width;
    view.height = rendered.height;
    view.getContext('2d').drawImage(rendered, 0, 0);
    if (redact) coverPixels(view, [...(marks.get(pageIndex) || []), ...(drag ? [drag] : [])]);
    view.hidden = false;
  }

  async function preview(op) {
    const result = await capturePage(source, pageIndex, op);
    if (!root.isConnected) { releaseCanvas(result.canvas); return; }
    releaseCanvas(rendered);
    rendered = result.canvas;
    paint();
  }

  async function open(bytes, op, index = 0) {
    const pdf = await openPdf(bytes, op);
    const old = source;
    source = { pdf, count: pdf.numPages, bytes };
    pageIndex = Math.min(Math.max(index, 0), source.count - 1);
    if (old) await old.pdf.loadingTask.destroy();
    await preview(op);
  }

  function remember(stack, entry) {
    stack.push(entry);
    while (stack.length > 6 || (stack.length > 1 && stack.reduce((sum, item) => sum + item.bytes.length, 0) > historyLimit)) stack.shift();
  }

  bindFilePicker(control('picker'), {
    kind: 'pdf', accept: '.pdf,application/pdf',
    onFiles: ([file]) => action(async op => {
      await open(file.bytes, op);
      marks.clear();
      markedPages.length = previous.length = future.length = 0;
      paint();
      status.textContent = `已导入 ${file.name}`;
    }),
    onError: message => { status.textContent = message; }
  });
  control('zoom').oninput = event => { view.style.width = `${event.currentTarget.value}%`; };
  control('prev').onclick = () => action(async op => { pageIndex--; await preview(op); });
  control('next').onclick = () => action(async op => { pageIndex++; await preview(op); });
  control('cancel').onclick = () => active?.abort();

  if (redact) {
    view.onpointerdown = event => {
      if (!source || active || !event.isPrimary || markedPages.length >= 100) return;
      start = canvasPoint(view, event);
      view.setPointerCapture(event.pointerId);
    };
    view.onpointerup = event => {
      if (!start || !event.isPrimary) return;
      const box = rectangle(start, canvasPoint(view, event));
      start = undefined;
      if (box.width < .004 || box.height < .004) return;
      const list = marks.get(pageIndex) || [];
      list.push(box);
      marks.set(pageIndex, list);
      markedPages.push(pageIndex);
      paint();
      update();
    };
    view.onpointermove = event => {
      if (start && event.isPrimary) paint(rectangle(start, canvasPoint(view, event)));
    };
    view.onpointercancel = () => { start = undefined; paint(); };
    control('undo').onclick = () => {
      const index = markedPages.pop();
      if (index === undefined) return;
      const list = marks.get(index);
      list.pop();
      if (!list.length) marks.delete(index);
      if (index === pageIndex) paint();
      update();
    };
  } else {
    async function edit(change) {
      if (!source) return;
      return action(async op => {
        const snapshot = { bytes: source.bytes, index: pageIndex };
        const document = await PDFDocument.load(snapshot.bytes, { updateMetadata: false });
        const index = await change(document, pageIndex);
        op.check();
        const bytes = await document.save();
        if (bytes.length > MAX_FILE_BYTES) throw new Error('PDF 超过 32 MiB');
        await open(bytes, op, index);
        remember(previous, snapshot);
        future.length = 0;
        status.textContent = '编辑已应用';
      });
    }
    control('new').onclick = () => action(async op => {
      const pdf = await PDFDocument.create();
      pdf.addPage([595.28, 841.89]);
      await open(await pdf.save(), op);
      previous.length = future.length = 0;
      status.textContent = '已创建空白 PDF';
    });
    control('blank').onclick = () => edit((doc, index) => { doc.insertPage(index + 1, [595.28, 841.89]); return index + 1; });
    control('delete').onclick = () => edit((doc, index) => { doc.removePage(index); return index; });
    control('rotate').onclick = () => edit((doc, index) => {
      const sheet = doc.getPage(index);
      sheet.setRotation(degrees((sheet.getRotation().angle + 90) % 360));
      return index;
    });
    control('move').onclick = () => edit(async (doc, index) => {
      const [copy] = await doc.copyPages(doc, [index]);
      doc.removePage(index);
      doc.insertPage(index - 1, copy);
      return index - 1;
    });
    function step(from, to) {
      if (!from.length) return;
      return action(async op => {
        const snapshot = { bytes: source.bytes, index: pageIndex };
        const last = from.at(-1);
        await open(last.bytes, op, last.index);
        from.pop();
        remember(to, snapshot);
      });
    }
    control('undo').onclick = () => step(previous, future);
    control('redo').onclick = () => step(future, previous);
    function insert(bytes) {
      return edit(async (doc, index) => {
        const image = await doc.embedPng(bytes);
        const sheet = doc.getPage(index);
        sheet.drawImage(image, imagePlacement(sheet, image.width, image.height));
        return index;
      });
    }
    bindFilePicker(control('image'), { kind: 'image', accept: 'image/png,image/jpeg,image/webp',
      onFiles: async ([file]) => insert(await editorImage(file)), onError: message => { status.textContent = message; } });
    control('insert-text').onclick = async () => {
      const value = control('text').value.trim();
      if (!value || active) return;
      const canvas = document.createElement('canvas');
      const font = '42px sans-serif';
      const measure = canvas.getContext('2d');
      measure.font = font;
      canvas.width = Math.min(1600, Math.ceil(measure.measureText(value).width) + 12);
      canvas.height = 58;
      const context = canvas.getContext('2d');
      context.font = font;
      context.fillText(value, 6, 47, canvas.width - 12);
      try { await insert(await canvasPng(canvas)); }
      catch (error) { status.textContent = String(error?.message || error); }
      finally { releaseCanvas(canvas); }
    };
  }

  control('save').onclick = () => {
    if (!source || active) return;
    if (!redact) return publishBytes(source.bytes, 'pdf', 'ToolKnit-edited', status);
    return action(async op => {
      const task = taskCenter.begin({ label: title, tool, cancel: () => active?.abort() });
      try {
        const bytes = await buildRedactedPdf(source, marks, op, percent => {
          task.progress(percent, '正在重建并校验 PDF');
          status.textContent = `正在重建并校验 PDF ${Math.round(percent)}%`;
        });
        if (bytes.length > MAX_FILE_BYTES) throw new Error('遮盖结果超过 32 MiB');
        await publishBytes(bytes, 'pdf', 'ToolKnit-redacted', status);
        task.finish({ message: status.textContent });
      } catch (error) {
        task.fail(error);
        throw error;
      } finally { taskCenter.flush(); }
    });
  };
  update();
}

export const pdfStudioTools = {
  'pdf-redact': page => renderPdfStudio(page, true),
  'pdf-editor': page => renderPdfStudio(page, false)
};
