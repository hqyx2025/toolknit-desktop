import { Upload } from 'lucide';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { capturePhoto, fileBlob, isNative, pickNativeFiles, readBrowserFiles, saveFile } from './platform.js';
import { icon } from './tool-library.js';

const select = (key, label, choices) => ({ key, label, choices, value: choices[0][0] });
const number = (key, label, min, max, value) => ({ key, label, min, max, value });
const range = { key: 'range', id: 'pdf-range', label: '处理页码', value: '', hint: '例如 1,3-5，留空为全部' };
const format = select('format', '输出格式', [['png', 'PNG'], ['jpeg', 'JPEG（白底）'], ['webp', 'WebP']]);
const borders = [['top', '上'], ['right', '右'], ['bottom', '下'], ['left', '左']]
  .map(([key, label]) => number(key, `${label}侧裁边（%）`, 0, 90, 0));
export const fileModes = {
  'pdf-merge': { description: '将多个 PDF 按顺序合并为一个文件。', action: '合并', name: 'merged', multiple: true, minimum: 2 },
  'pdf-split': { description: '选取指定页面合成新 PDF，或将选中页逐页拆分为 ZIP。', action: '提取', name: 'pages', fields: [range, select('split', '拆分方式', [['combined', '合成一份 PDF'], ['separate', '逐页拆分 ZIP']])] },
  'pdf-rotate': { description: '旋转指定页面，保留 PDF 的其余页面。', action: '旋转', name: 'rotated', fields: [range, { ...select('rotation', '旋转角度', [['90', '顺时针 90°'], ['180', '180°'], ['270', '逆时针 90°']]), id: 'pdf-angle' }] },
  'pdf-page-number': { description: '按文档顺序编号，可只在指定页面显示。', action: '添加页码', name: 'numbered', fields: [range, number('start', '文档首页编号', 1, 999999, 1), select('position', '页码位置', [['bottom-center', '底部居中'], ['bottom-right', '右下角'], ['bottom-left', '左下角'], ['top-center', '顶部居中']])] },
  'pdf-crop': { description: '按可见页面比例裁边，保留全部页面。适用于版面调整。', action: '裁剪', name: 'cropped', fields: [range, ...borders] },
  'pdf-text-markdown': { description: '从可选文字的 PDF 中提取内容，支持选页和本地导出。', action: '提取文字', name: 'text', reader: true, output: '文本', fields: [range, select('format', '输出格式', [['text', '纯文本（TXT）'], ['markdown', 'Markdown']])] },
  'pdf-to-image': { description: '将一页 PDF 保存为图片，或输入页码范围批量打包。', action: '导出图片', name: 'pdf-page', reader: true, output: '图片', fields: [number('page', '单页页码', 1, 200, 1), { ...range, label: '批量导出范围', hint: '例如 1,3-5 或 全部，留空只导出单页' }, select('maxSide', '图片最长边', [['1600', '1600 像素'], ['2400', '2400 像素']]), select('format', '输出格式', [['png', 'PNG'], ['jpeg', 'JPEG']])] },
  'pdf-to-scan': { description: '把选中页面栅格化为彩色或灰度 PDF。', action: '生成扫描件', name: 'scan', reader: true, fields: [range, select('dpi', '分辨率', [['150', '150 DPI'], ['100', '100 DPI'], ['220', '220 DPI']]), select('color', '颜色', [['color', '彩色'], ['gray', '灰度']])] },
  'pdf-to-ppt': { description: '将选中页面以整页图像放入 PPTX 幻灯片。', action: '生成 PPTX', name: 'slides', reader: true, output: 'PPTX', fields: [range, select('dpi', '分辨率', [['150', '150 DPI'], ['100', '100 DPI'], ['220', '220 DPI']])] },
  'pdf-compress': { description: '重新压缩 PDF 的对象结构，保留可选文字和原始页面。', action: '压缩', name: 'compact' },
  'ppt-images': { kind: 'pptx', description: '从 PPTX 提取图片，按顺序打包保存。', action: '提取图片', name: 'slides-images',
    output: 'ZIP', fields: [{ ...range, hint: '例如 1,3-5' }, select('duplicates', '重复图片', [['skip', '合并重复图'], ['keep', '保留重复图']])] },
  'ppt-compress': { kind: 'pptx', description: '压缩幻灯片中的图片与重复资源，保留页面和文字。', action: '压缩', name: 'slides-compact',
    output: 'PPTX', fields: [select('level', '压缩等级', [['medium', '平衡'], ['low', '轻量'], ['high', '高压缩']])] },
  'image-to-pdf': { kind: 'image', description: '将图片按列表顺序逐张放到 PDF 页面。', action: '转换', name: 'images', multiple: true, fields: [select('paper', '纸张', [['a4', 'A4（自动方向）'], ['original', '按原图尺寸']])] },
  'image-convert': { kind: 'image', description: '在 JPEG、PNG 或 WebP 间转换，多张图片打包为 ZIP。', action: '转换', name: 'converted', multiple: true, fields: [format] },
  'image-compress': { kind: 'image', description: '调整图片质量和最长边，多张图片打包为 ZIP。', action: '压缩', name: 'compressed', multiple: true, fields: [select('format', '输出格式', [['webp', 'WebP'], ['jpeg', 'JPEG']]), number('quality', '质量（%）', 10, 95, 75), number('maxSide', '最长边（像素）', 128, 8192, 1920)] },
  'image-crop': { kind: 'image', description: '按常用比例居中裁剪，或指定四边裁剪比例。', action: '裁剪', name: 'cropped', fields: [select('ratio', '裁剪比例', [['1', '1:1'], ['1.3333333333', '4:3'], ['1.7777777778', '16:9'], ['0.5625', '9:16'], ['free', '自由裁边']]), ...borders.map(field => ({ ...field, show: options => options.ratio === 'free' })), format] },
  'image-color-replace': { kind: 'image', description: '点按原图取样，按颜色容差替换并保留透明度。', action: '替换', name: 'colors', sample: true, fields: [
    { key: 'source', label: '原颜色', value: '#ffffff', type: 'color' },
    { key: 'target', label: '新颜色', value: '#000000', type: 'color' },
    number('threshold', '容差', 1, 100, 20), number('softness', '羽化（%）', 0, 100, 24)
  ] },
  'icon-gen': { kind: 'image', description: '生成 16–512 像素透明 PNG 和 ICO 图标包。', action: '生成图标', name: 'icons', output: 'ZIP' },
  'image-stitch': { kind: 'image', description: '按顺序横向或纵向拼接图片。', action: '拼接', name: 'stitched', multiple: true, minimum: 2, fields: [select('direction', '排列方向', [['vertical', '纵向'], ['horizontal', '横向']]), number('spacing', '图片间距（像素）', 0, 200, 0), number('scale', '按首图缩放（%）', 25, 100, 100)] }
};

function renderField(field) {
  const id = field.id || `option-${field.key}`;
  const label = `<label for="${id}">${field.label}</label>`;
  let control;
  if (field.choices) control = `<select id="${id}">${field.choices.map(([value, title]) => `<option value="${value}">${title}</option>`).join('')}</select>`;
  else if (field.type === 'color') control = `<input id="${id}" type="color">`;
  else if (field.min !== undefined) control = `<input id="${id}" type="number" inputmode="numeric" min="${field.min}" max="${field.max}" required>`;
  else control = `<input id="${id}" type="text" maxlength="464" placeholder="${field.hint}">`;
  return `<div class="file-field">${label}${control}</div>`;
}

export function createFileTools(page, route) {
  const states = new Map();
  let active = null;
  let previewUrl;

  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  function refresh() {
    const current = route();
    if (states.has(current)) render(current);
  }

  async function choose(state, picker, append = false) {
    if (active) return;
    active = state;
    state.status = '正在读取文件…';
    refresh();
    try {
      const inputs = await picker();
      if (inputs.length) {
        const selected = append ? [...state.inputs, ...inputs] : inputs;
        if (selected.length > 10 || selected.reduce((sum, file) => sum + file.bytes.length, 0) > 32 * 1024 * 1024) {
          throw new Error('合计最多 10 个文件、32 MiB');
        }
        state.inputs = selected;
        state.bytes = null;
        state.status = '已选择文件';
      } else state.status = '已取消选择';
    } catch (error) { state.status = String(error?.message || error); }
    finally { active = null; refresh(); }
  }

  function start(state, mode) {
    if (active || state.inputs.length < (mode.minimum || 1)) return;
    active = state;
    state.bytes = null;
    state.status = `正在${mode.action}…`;
    let worker;
    const abort = mode.reader ? new AbortController() : null;
    const task = taskCenter.begin({ label: mode.title, tool: state.id, cancel });

    function finish(error, result) {
      if (state.cancel !== cancel) return;
      worker?.terminate();
      state.cancel = null;
      active = null;
      if (error) {
        task.fail(error);
        state.status = error.message;
      } else {
        state.bytes = result.bytes;
        state.format = result.format;
        state.text = result.text;
        if (result.status) {
          state.status = result.status;
        } else if (result.pageCount) {
          state.status = state.id === 'pdf-merge' ? `已合并 ${result.pageCount} 页，可保存结果`
            : `${mode.action}完成，结果包含 ${result.pageCount} 页`;
        } else {
          state.status = `${result.width} × ${result.height} · ${(result.bytes.byteLength / 1024).toFixed(1)} KiB`;
          if (state.id === 'image-compress') {
            state.status += result.bytes.byteLength < result.originalBytes
              ? ` · 比原图小 ${Math.round((1 - result.bytes.byteLength / result.originalBytes) * 100)}%`
              : ' · 结果未减小，可降低质量或尺寸';
          }
        }
        task.finish({ message: state.status });
      }
      taskCenter.flush();
      refresh();
    }

    function cancel() {
      if (!state.cancel) return;
      const error = new DOMException('已取消处理', 'AbortError');
      if (abort) abort.abort(error);
      else finish(error);
    }

    state.cancel = cancel;
    if (abort) {
      import('./pdf-document-tools.js')
        .then(({ processPdfDocument }) => processPdfDocument(state.id, state.inputs[0], state.options, abort.signal,
          value => task.progress(value, '正在处理 PDF')))
        .then(result => finish(null, result), error => finish(abort.signal.reason || error));
      refresh();
      return;
    }
    try {
      worker = new Worker(new URL('./file-tools.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (state.cancel !== cancel) return;
        if (data.error) finish(new Error(data.error));
        else if (data.bytes) finish(null, data);
        else if (data.progress !== undefined) task.progress(data.progress, '正在处理文件');
      };
      worker.onerror = () => { if (state.cancel === cancel) finish(new Error('文件处理任务失败')); };
      worker.postMessage({ tool: state.id, kind: mode.kind || 'pdf', inputs: state.inputs, options: state.options });
    } catch (error) { finish(error); }
    refresh();
  }

  async function publish(state, mode) {
    if (active || !state.bytes) return;
    active = state;
    state.status = '正在准备保存…';
    refresh();
    const label = outputLabel(state.id, mode, state.format);
    try { state.status = await saveFile(state.bytes, state.format, `ToolKnit-${mode.name}`) ? `${label} 已保存` : '已取消保存，可再次尝试'; }
    catch (error) { state.status = String(error?.message || error); }
    finally { active = null; refresh(); }
  }

  function outputLabel(id, mode, format) {
    if (format === 'zip') return 'ZIP';
    return mode.output || (mode.kind === 'image' && id !== 'image-to-pdf' ? '图片' : 'PDF');
  }

  function render(id, title) {
    clearPreview();
    const mode = { ...fileModes[id], title: title || states.get(id)?.title };
    const fields = mode.fields || [];
    if (!states.has(id)) states.set(id, { id, title, inputs: [], options: Object.fromEntries(fields.map(field => [field.key, field.value])), status: '', bytes: null, cancel: null });
    const state = states.get(id);
    const image = mode.kind === 'image';
    const ppt = mode.kind === 'pptx';
    const label = outputLabel(id, mode, state.bytes ? state.format : null);
    page.innerHTML = `<div class="tool-intro"><p>${mode.description}</p></div>
      <div class="upload-panel"><span class="upload-icon">${icon(Upload)}</span>
      <button id="pick" class="primary">选择${image ? '图片' : ppt ? ' PPTX 文件' : ' PDF 文件'}</button><input id="file-input" type="file" accept="${image ? 'image/jpeg,image/png,image/webp' : ppt ? '.pptx' : 'application/pdf,.pdf'}" ${mode.multiple ? 'multiple' : ''} hidden>
      ${image && isNative ? '<button id="capture-photo" class="secondary" type="button">拍照导入</button>' : ''}
      <p class="muted">${mode.multiple ? '最多 10 个文件、共' : '1 个文件，最多'} 32 MiB${image ? ' · JPEG、PNG、WebP' : ppt ? '' : '、200 页'}</p></div>
      <form class="section pdf-workspace"><ol id="inputs" class="file-list"></ol>
      ${mode.sample ? '<canvas class="touch-image" aria-label="点按原图取色" hidden></canvas>' : ''}${fields.map(renderField).join('')}
      <p id="pdf-status" role="status" class="status"></p>
      <div class="actions"><button id="merge" class="primary">开始${mode.action}</button><button id="cancel" type="button" class="secondary">取消</button></div>
      <img id="image-result" class="result-image" alt="处理结果" hidden>
      ${label === '文本' ? '<label for="document-text" id="document-text-label" hidden>提取结果</label><textarea id="document-text" rows="8" readonly hidden></textarea><button id="copy-text" class="secondary" type="button" hidden>复制文字</button>' : ''}
      <button id="save" type="button" class="secondary wide">保存 ${label}</button></form>`;
    const form = page.querySelector('.pdf-workspace');
    form.hidden = !state.inputs.length && !state.status && !active;
    const list = page.querySelector('#inputs');
    const status = page.querySelector('#pdf-status');
    const save = page.querySelector('#save');
    const fileInput = page.querySelector('#file-input');
    const pick = page.querySelector('#pick');
    status.textContent = active && active !== state ? '另一项文件操作正在进行' : state.status;
    pick.disabled = Boolean(active);
    pick.onclick = () => isNative ? choose(state, () => pickNativeFiles(ppt ? 'any' : mode.kind || 'pdf', Boolean(mode.multiple))) : fileInput.click();
    const camera = page.querySelector('#capture-photo');
    if (camera) {
      camera.disabled = Boolean(active);
      camera.onclick = () => choose(state, capturePhoto, mode.multiple);
    }
    fileInput.onchange = () => { const files = Array.from(fileInput.files); void choose(state, () => readBrowserFiles(files)); };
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
          button.type = 'button';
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
    const preview = page.querySelector('#image-result');
    if (state.bytes && label === '图片') {
      previewUrl = URL.createObjectURL(fileBlob(state.bytes, state.format));
      preview.src = previewUrl;
      preview.hidden = false;
    }
    const textOutput = page.querySelector('#document-text');
    const textLabel = page.querySelector('#document-text-label');
    const copy = page.querySelector('#copy-text');
    if (textOutput && state.bytes) {
      textOutput.hidden = textLabel.hidden = copy.hidden = false;
      textOutput.value = state.text;
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(textOutput.value); status.textContent = '已复制'; }
        catch { textOutput.focus(); textOutput.select(); status.textContent = '请长按复制文字'; }
      };
    }
    function updateFields() {
      for (const field of fields) {
        const control = page.querySelector(`#${field.id || `option-${field.key}`}`);
        const hidden = Boolean(field.show && !field.show(state.options));
        control.closest('.file-field').hidden = hidden;
        control.disabled = hidden || Boolean(active) || !state.inputs.length;
      }
    }
    for (const field of fields) {
      const control = page.querySelector(`#${field.id || `option-${field.key}`}`);
      control.value = state.options[field.key];
      control.oninput = () => {
        state.options[field.key] = control.value;
        updateFields();
        if (state.bytes) {
          state.bytes = null;
          state.status = '参数已修改，请重新处理';
          status.textContent = state.status;
          save.disabled = true;
          preview.hidden = true;
          if (textOutput) textOutput.hidden = textLabel.hidden = copy.hidden = true;
          clearPreview();
        }
      };
    }
    updateFields();
    if (mode.sample && state.inputs.length && !active) {
      const canvas = form.querySelector('canvas');
      void import('./image-processing.js').then(({ drawImageInput }) => drawImageInput(state.inputs[0], bitmap => {
        if (!canvas.isConnected) return;
        const scale = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        canvas.hidden = false;
        canvas.onclick = event => {
          const rect = canvas.getBoundingClientRect();
          const x = Math.min(canvas.width - 1, Math.floor((event.clientX - rect.left) * canvas.width / rect.width));
          const y = Math.min(canvas.height - 1, Math.floor((event.clientY - rect.top) * canvas.height / rect.height));
          const [r, g, b, alpha] = context.getImageData(x, y, 1, 1).data;
          if (!alpha) { status.textContent = '该位置完全透明'; return; }
          const source = form.querySelector('#option-source');
          source.value = '#' + [r, g, b].map(value => value.toString(16).padStart(2, '0')).join('');
          source.oninput();
        };
      })).catch(error => { if (canvas.isConnected) status.textContent = error.message; });
    }
    page.querySelector('#merge').disabled = Boolean(active) || state.inputs.length < (mode.minimum || 1);
    form.onsubmit = event => { event.preventDefault(); start(state, mode); };
    page.querySelector('#cancel').disabled = !state.cancel;
    page.querySelector('#cancel').onclick = state.cancel;
    save.disabled = Boolean(active) || !state.bytes;
    save.onclick = () => publish(state, mode);
  }

  function acceptShared(id, title, inputs) {
    if (active) throw new Error('当前有文件任务正在处理');
    const mode = fileModes[id];
    if (!mode || (!mode.multiple && inputs.length !== 1)) throw new Error('该工具仅支持单文件导入');
    const options = Object.fromEntries((mode.fields || []).map(field => [field.key, field.value]));
    states.set(id, { id, title, inputs, options, status: '已导入共享文件', bytes: null, cancel: null });
  }

  return { render, clearPreview, acceptShared, busy: () => Boolean(active) };
}
