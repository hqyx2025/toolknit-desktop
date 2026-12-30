import { PDFDocument } from 'pdf-lib';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { mergePdfPages } from '@toolknit-desktop/pdf-merge-core.js';
import { exportPdfWithPageNumbers } from '@toolknit-desktop/pdf-page-number-core.js';
import { processImages } from './image-processing.js';
import { MAX_FILE_BYTES } from './platform.js';
import { bindFilePicker, publishBytes } from './tool-ui.js';

export function renderWorkflows(page) {
  page.innerHTML = `<section class="section"><label>处理步骤<select id="workflow">
    <option value="images">图片转 PDF → 加页码</option><option value="merge">PDF 合并 → 加页码</option>
    <option value="gray">PDF 转灰度扫描件</option><option value="reverse">PDF 倒序</option></select></label>
    <div id="workflow-picker"><button class="primary">选择文件</button><input type="file" hidden></div>
    <ol class="file-list"></ol><div class="actions"><button id="workflow-run" class="primary" disabled>运行串联</button>
    <button class="secondary" id="workflow-cancel" disabled>取消</button></div>
    <p class="status" role="status"></p><button id="workflow-save" class="secondary" disabled>保存 PDF</button></section>`;
  const root = page.querySelector('section');
  const mode = root.querySelector('select');
  const list = root.querySelector('ol');
  const status = root.querySelector('.status');
  const run = root.querySelector('#workflow-run');
  const cancel = root.querySelector('#workflow-cancel');
  const save = root.querySelector('#workflow-save');
  let active;
  let inputs = [];
  let checkpoint;
  let result;

  function display() {
    run.disabled = Boolean(active) || inputs.length < (mode.value === 'merge' ? 2 : 1);
    cancel.disabled = !active;
    save.disabled = Boolean(active) || !result;
    mode.disabled = Boolean(active);
    root.querySelector('#workflow-picker button').disabled = Boolean(active);
    list.replaceChildren(...inputs.map((input, index) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = input.name;
      item.append(name);
      for (const [offset, label] of [[-1, '上移文件'], [1, '下移文件']]) {
        const button = document.createElement('button');
        const target = index + offset;
        button.className = 'order';
        button.textContent = offset > 0 ? '↓' : '↑';
        button.setAttribute('aria-label', label);
        button.disabled = Boolean(active) || target < 0 || target >= inputs.length;
        button.onclick = () => {
          [inputs[index], inputs[target]] = [inputs[target], inputs[index]];
          checkpoint = result = null;
          display();
        };
        item.append(button);
      }
      return item;
    }));
  }

  function selectMode() {
    inputs = [];
    checkpoint = result = null;
    const image = mode.value === 'images';
    bindFilePicker(root.querySelector('#workflow-picker'), {
      kind: image ? 'image' : 'pdf', accept: image ? 'image/jpeg,image/png,image/webp' : '.pdf',
      multiple: image || mode.value === 'merge',
      onFiles(files) {
        inputs = files;
        checkpoint = result = null;
        status.textContent = '已选择文件';
        display();
      },
      onError: message => { status.textContent = message; }
    });
    display();
  }
  mode.onchange = selectMode;
  selectMode();
  cancel.onclick = () => active?.abort();
  run.onclick = async () => {
    if (active || !inputs.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    display();
    const task = taskCenter.begin({ label: '工具串联', tool: 'tool-workflows', cancel: () => controller.abort() });
    const report = (percent, label) => {
      signal.throwIfAborted();
      status.textContent = label;
      task.progress(percent, label);
    };
    try {
      if (mode.value === 'gray') {
        const { processPdfDocument } = await import('./pdf-document-tools.js');
        const output = await processPdfDocument('pdf-to-scan', inputs[0], { dpi: '150', color: 'gray' }, signal,
          value => report(value, '生成灰度 PDF'));
        result = output.bytes;
      } else if (mode.value === 'reverse') {
        const source = await PDFDocument.load(inputs[0].bytes, { updateMetadata: false });
        if (source.getPageCount() > 200) throw new Error('最多支持 200 页');
        report(50, '正在倒排页码');
        result = await mergePdfPages({ documents: [{ fileData: inputs[0].bytes }],
          pages: source.getPageIndices().reverse().map(index => ({ fileIndex: 0, pageIndex: index + 1 })) });
      } else {
        if (!checkpoint) {
          report(5, '步骤 1/2 · 生成 PDF');
          if (mode.value === 'images') {
            const output = await processImages('image-to-pdf', inputs, { paper: 'a4' },
              value => report(value / 2, '步骤 1/2 · 转换图片'));
            checkpoint = { bytes: output.bytes, count: output.pageCount };
          } else {
            const documents = [];
            const pages = [];
            for (const [fileIndex, input] of inputs.entries()) {
              const pdf = await PDFDocument.load(input.bytes, { updateMetadata: false });
              documents.push({ fileData: input.bytes });
              pages.push(...pdf.getPageIndices().map(index => ({ fileIndex, pageIndex: index + 1 })));
              if (pages.length > 200) throw new Error('最多支持 200 页');
            }
            checkpoint = { bytes: await mergePdfPages({ documents, pages }), count: pages.length };
          }
        }
        report(55, '步骤 2/2 · 添加页码');
        result = await exportPdfWithPageNumbers({
          sources: [{ id: 'stage', bytes: checkpoint.bytes }],
          pages: Array.from({ length: checkpoint.count }, (_, sourcePageIndex) => ({ sourceId: 'stage', sourcePageIndex })),
          settings: { start: 1, position: 'bottom-center' },
          onProgress: ({ percent }) => report(55 + percent * .4, '步骤 2/2 · 添加页码')
        });
      }
      signal.throwIfAborted();
      if (result.length > MAX_FILE_BYTES) throw new Error('输出超过 32 MiB');
      status.textContent = '串联已完成';
      task.finish({ message: status.textContent });
    } catch (error) {
      result = null;
      status.textContent = `${signal.aborted ? '已取消' : String(error?.message || error)}${checkpoint ? '，可从已生成的 PDF 继续' : ''}`;
      task.fail(error);
    } finally {
      active = null;
      taskCenter.flush();
      display();
    }
  };
  save.onclick = () => publishBytes(result, 'pdf', 'ToolKnit-workflow', status);
}
