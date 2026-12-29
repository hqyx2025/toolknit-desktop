import { Upload } from 'lucide';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { isNative, pickNativePdfs, readBrowserPdfs, savePdf } from './platform.js';
import { icon } from './tool-library.js';

const modes = {
  'pdf-merge': { description: '将多个 PDF 按顺序合并为一个文件。', action: '合并', multiple: true },
  'pdf-split': { description: '选取 PDF 的指定页面，按原顺序保存为新文件。', action: '提取' },
  'pdf-rotate': { description: '旋转指定页面，保留 PDF 的其余页面。', action: '旋转' }
};

export function createPdfTools(page, route) {
  const states = new Map();
  let active = null;

  function refresh() {
    const current = route();
    if (states.has(current)) render(current);
  }

  async function choose(state, picker) {
    if (active) return;
    active = state;
    state.status = '正在读取文件…';
    refresh();
    try {
      const inputs = await picker();
      if (inputs.length) {
        state.inputs = inputs;
        state.bytes = null;
        state.status = '已选择文件';
      } else state.status = '已取消选择';
    } catch (error) { state.status = String(error?.message || error); }
    finally { active = null; refresh(); }
  }

  function start(state, mode) {
    if (active || state.inputs.length < (mode.multiple ? 2 : 1)) return;
    active = state;
    state.bytes = null;
    state.status = `正在${mode.action} PDF…`;
    let worker;
    const task = taskCenter.begin({ label: mode.title, tool: state.id, cancel });

    function finish(error, result) {
      worker?.terminate();
      state.cancel = null;
      active = null;
      if (error) {
        task.fail(error);
        state.status = error.message;
      } else {
        state.bytes = result.bytes;
        task.finish({ message: `已生成 ${result.pageCount} 页 PDF，请保存结果` });
        state.status = mode.multiple ? `已合并 ${result.pageCount} 页，可保存结果`
          : `${mode.action}完成，结果包含 ${result.pageCount} 页`;
      }
      taskCenter.flush();
      refresh();
    }

    function cancel() {
      if (state.cancel) finish(new DOMException('已取消处理', 'AbortError'));
    }

    state.cancel = cancel;
    try {
      worker = new Worker(new URL('./pdf-tools.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (state.cancel !== cancel) return;
        if (data.error) finish(new Error(data.error));
        else if (data.bytes) finish(null, data);
        else if (data.progress !== undefined) task.progress(data.progress, '正在处理页面');
      };
      worker.onerror = () => { if (state.cancel === cancel) finish(new Error('PDF 处理任务失败')); };
      worker.postMessage({ tool: state.id, inputs: state.inputs, range: state.range, rotation: state.rotation });
    } catch (error) { finish(error); }
    refresh();
  }

  async function publish(state) {
    if (active || !state.bytes) return;
    active = state;
    state.status = '正在准备保存…';
    refresh();
    try { state.status = await savePdf(state.bytes, state.id) ? 'PDF 已保存' : '已取消保存，可再次尝试'; }
    catch (error) { state.status = String(error?.message || error); }
    finally { active = null; refresh(); }
  }

  function render(id, title) {
    const mode = { ...modes[id], title: title || states.get(id)?.title };
    if (!states.has(id)) states.set(id, { id, title, inputs: [], range: '', rotation: 90, status: '', bytes: null, cancel: null });
    const state = states.get(id);
    const rotation = id === 'pdf-rotate';
    const options = mode.multiple ? '' : `
      <label for="pdf-range">处理页码</label><input id="pdf-range" type="text" maxlength="464" placeholder="例如 1,3-5，留空为全部">
      ${rotation ? '<label for="pdf-angle">旋转角度</label><select id="pdf-angle"><option value="90">顺时针 90°</option><option value="180">180°</option><option value="270">逆时针 90°</option></select>' : ''}`;
    page.innerHTML = `<div class="tool-intro"><p>${mode.description}</p></div>
      <div class="upload-panel"><span class="upload-icon">${icon(Upload)}</span>
      <button id="pick" class="primary">选择 PDF 文件</button><input id="file-input" type="file" accept="application/pdf,.pdf" ${mode.multiple ? 'multiple' : ''} hidden>
      <p class="muted">${mode.multiple ? '最多 10 个文件、共' : '1 个文件，最多'} 32 MiB、200 页</p></div>
      <section class="section pdf-workspace"><ol id="inputs" class="file-list"></ol>${options}
      <p id="pdf-status" role="status" class="status"></p>
      <div class="actions"><button id="merge" class="primary">开始${mode.action}</button><button id="cancel" class="secondary">取消</button></div>
      <button id="save" class="secondary wide">保存 PDF</button></section>`;
    page.querySelector('.pdf-workspace').hidden = !state.inputs.length && !state.status;
    const list = page.querySelector('#inputs');
    const status = page.querySelector('#pdf-status');
    const save = page.querySelector('#save');
    const fileInput = page.querySelector('#file-input');
    const pick = page.querySelector('#pick');
    status.textContent = active && active !== state ? '另一项 PDF 操作正在进行' : state.status;
    pick.disabled = Boolean(active);
    pick.onclick = () => isNative ? choose(state, () => pickNativePdfs(Boolean(mode.multiple))) : fileInput.click();
    fileInput.onchange = () => { const files = Array.from(fileInput.files); void choose(state, () => readBrowserPdfs(files)); };
    for (const [index, input] of state.inputs.entries()) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `${index + 1}. ${input.name} (${(input.bytes.byteLength / 1024).toFixed(0)} KB)`;
      item.append(name);
      if (mode.multiple) {
        for (const [text, offset] of [['↑', -1], ['↓', 1]]) {
          const button = document.createElement('button');
          const target = index + offset;
          button.className = 'order';
          button.textContent = text;
          button.setAttribute('aria-label', offset < 0 ? '上移文件' : '下移文件');
          button.disabled = Boolean(active) || target < 0 || target >= state.inputs.length;
          button.onclick = () => {
            [state.inputs[index], state.inputs[target]] = [state.inputs[target], state.inputs[index]];
            state.bytes = null;
            state.status = '文件顺序已修改';
            refresh();
          };
          item.append(button);
        }
      }
      list.append(item);
    }
    for (const [selector, field] of [['#pdf-range', 'range'], ['#pdf-angle', 'rotation']]) {
      const control = page.querySelector(selector);
      if (!control) continue;
      control.value = state[field];
      control.disabled = Boolean(active) || !state.inputs.length;
      control.oninput = () => {
        state[field] = field === 'rotation' ? Number(control.value) : control.value;
        if (state.bytes) {
          state.bytes = null;
          state.status = '参数已修改，请重新处理';
          status.textContent = state.status;
          save.disabled = true;
        }
      };
    }
    page.querySelector('#merge').disabled = Boolean(active) || state.inputs.length < (mode.multiple ? 2 : 1);
    page.querySelector('#merge').onclick = () => start(state, mode);
    page.querySelector('#cancel').disabled = !state.cancel;
    page.querySelector('#cancel').onclick = state.cancel;
    save.disabled = Boolean(active) || !state.bytes;
    save.onclick = () => publish(state);
  }

  return { render, busy: () => Boolean(active) };
}
