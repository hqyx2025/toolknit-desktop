import './style.css';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { ArrowLeft, Clock3, LayoutGrid, Moon, Settings, Star, Sun, Upload } from 'lucide';
import { formatJsonText, describeDeveloperToolError } from '@toolknit-desktop/features/developer-toolbox/core.js';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { isNative, probeRuntime, pickNativePdfs, readBrowserPdfs, savePdf, setSystemAppearance } from './platform.js';
import { icon, renderLibrary, tools } from './tool-library.js';
import logo from './assets/toolknit-logo.png';
import { version } from '../package.json';

const root = document.querySelector('#app');
document.documentElement.classList.toggle('native', isNative);
const stateLabels = { running: '运行中', queued: '排队中', cancelling: '正在取消', cancelled: '已取消', succeeded: '已完成', failed: '失败', interrupted: '已中断' };
const jsonState = { input: '', output: '', status: '' };
const pdfState = { inputs: [], result: null, pageCount: 0, status: '', busy: false, loading: false, saving: false, worker: null, task: null };
let runtime = '检测中';
let favorites = [];
let theme = 'dark';
try { theme = localStorage.getItem('toolknit.android.theme') === 'light' ? 'light' : 'dark'; } catch { /* use the default */ }
try { favorites = JSON.parse(localStorage.getItem('toolknit.android.favorites') || '[]'); } catch { /* storage may be unavailable */ }
if (!Array.isArray(favorites)) favorites = [];

root.innerHTML = `
  <header class="topbar"><div class="topbar-content">
    <a href="#home" class="brand" aria-label="ToolKnit 首页"><img src="${logo}" alt="" width="36" height="36"><span>ToolKnit</span></a>
    <button id="back" class="icon-button" aria-label="返回首页" hidden>${icon(ArrowLeft)}</button>
    <span id="title" hidden></span>
    <button id="tool-favorite" class="icon-button star" type="button" hidden>${icon(Star)}</button>
    <button id="theme" class="icon-button theme-button" type="button"></button>
  </div></header>
  <main id="page"></main>
  <nav class="bottom" aria-label="主要导航">
    <a href="#home" data-route="home">${icon(LayoutGrid)}工具箱</a>
    <a href="#tasks" data-route="tasks">${icon(Clock3)}任务</a>
    <a href="#settings" data-route="settings">${icon(Settings)}我的</a>
  </nav>`;
const page = root.querySelector('#page');
const back = root.querySelector('#back');
const themeButton = root.querySelector('#theme');
const toolFavorite = root.querySelector('#tool-favorite');
back.addEventListener('click', () => { location.hash = 'home'; });
themeButton.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('toolknit.android.theme', theme); } catch { /* keep session state */ }
  applyTheme();
});

function applyTheme() {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = isDark ? '#0c0c0d' : '#fafafa';
  themeButton.innerHTML = icon(isDark ? Sun : Moon);
  themeButton.setAttribute('aria-label', isDark ? '切换浅色主题' : '切换深色主题');
  setSystemAppearance(!isDark);
}

function route() { return location.hash.slice(1) || 'home'; }
function render() {
  const current = route();
  const tool = tools.find(item => item.id === current);
  const home = !tool && current !== 'tasks' && current !== 'settings';
  const title = root.querySelector('#title');
  title.textContent = tool?.title || (current === 'tasks' ? '任务中心' : '我的');
  title.hidden = home;
  root.querySelector('.brand').hidden = !home;
  back.hidden = home;
  toolFavorite.hidden = !tool;
  if (tool) {
    const updateStar = () => {
      const favored = favorites.includes(tool.id);
      toolFavorite.setAttribute('aria-pressed', String(favored));
      toolFavorite.setAttribute('aria-label', `${favored ? '取消收藏' : '收藏'}${tool.title}`);
    };
    toolFavorite.onclick = () => { toggleFavorite(tool.id); updateStar(); };
    updateStar();
  }
  root.querySelectorAll('[data-route]').forEach(link => {
    const active = link.dataset.route === (tool || home ? 'home' : current);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (current === 'json-tools') renderJson();
  else if (current === 'pdf-merge') renderPdf();
  else if (current === 'tasks') renderTasks();
  else if (current === 'settings') renderSettings();
  else renderLibrary(page, id => favorites.includes(id), toggleFavorite);
  window.scrollTo(0, 0);
}

function toggleFavorite(id) {
  favorites = favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id];
  try { localStorage.setItem('toolknit.android.favorites', JSON.stringify(favorites)); } catch { /* keep session state */ }
}

function renderJson() {
  page.innerHTML = `<div class="section"><label for="json-input">输入 JSON</label><textarea id="json-input" spellcheck="false" rows="8" placeholder='{"name":"ToolKnit"}'></textarea>
    <div class="actions"><button id="format" class="primary">格式化</button><button id="minify" class="secondary">压缩</button><button id="clear" class="secondary">清空</button></div>
    <p id="json-status" class="status" role="status"></p><label for="json-output">处理结果</label><textarea id="json-output" rows="8" readonly></textarea><button id="copy" class="secondary wide">复制结果</button></div>`;
  const input = page.querySelector('#json-input');
  const output = page.querySelector('#json-output');
  const status = page.querySelector('#json-status');
  input.value = jsonState.input;
  output.value = jsonState.output;
  status.textContent = jsonState.status;
  input.addEventListener('input', () => { jsonState.input = input.value; });
  function process(indent) {
    try { jsonState.output = formatJsonText(input.value, indent); jsonState.status = '处理完成'; }
    catch (error) { jsonState.output = ''; jsonState.status = describeDeveloperToolError(error, 'json-tools'); }
    output.value = jsonState.output;
    status.textContent = jsonState.status;
  }
  page.querySelector('#format').onclick = () => process('2');
  page.querySelector('#minify').onclick = () => process('0');
  page.querySelector('#clear').onclick = () => { Object.assign(jsonState, { input: '', output: '', status: '' }); renderJson(); };
  page.querySelector('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText(output.value); status.textContent = '已复制'; }
    catch { output.select(); status.textContent = '请长按复制结果'; }
  };
}

function updatePdf() { if (route() === 'pdf-merge') renderPdf(); }

async function choosePdfs(choose) {
  if (pdfState.busy || pdfState.loading || pdfState.saving) return;
  pdfState.loading = true;
  pdfState.status = '正在读取文件…';
  updatePdf();
  try {
    const inputs = await choose();
    if (inputs.length) {
      pdfState.inputs = inputs;
      pdfState.result = null;
      pdfState.status = '已选择文件';
    } else pdfState.status = '已取消选择';
  } catch (error) { pdfState.status = String(error?.message || error); }
  finally { pdfState.loading = false; updatePdf(); }
}

function finishMerge(error, result = null) {
  pdfState.worker?.terminate();
  pdfState.worker = null;
  pdfState.busy = false;
  if (error) {
    pdfState.task.fail(error);
    pdfState.status = error.message;
  } else {
    pdfState.result = result.bytes;
    pdfState.pageCount = result.pageCount;
    pdfState.task.finish({ message: `已生成 ${result.pageCount} 页 PDF，请保存结果` });
    pdfState.status = `已合并 ${result.pageCount} 页，可保存结果`;
  }
  pdfState.task = null;
  taskCenter.flush();
  updatePdf();
}

function startMerge() {
  if (pdfState.inputs.length < 2 || pdfState.busy || pdfState.loading || pdfState.saving) return;
  pdfState.result = null;
  pdfState.busy = true;
  pdfState.status = '正在合并 PDF…';
  pdfState.task = taskCenter.begin({ label: 'PDF 合并', tool: 'pdf-merge', cancel: cancelMerge, retry: startMerge });
  try {
    const worker = new Worker(new URL('./pdf-merge.worker.js', import.meta.url), { type: 'module' });
    pdfState.worker = worker;
    worker.onmessage = ({ data }) => {
      if (pdfState.worker !== worker) return;
      if (data.error) finishMerge(new Error(data.error));
      else if (data.bytes) finishMerge(null, data);
      else if (data.progress !== undefined) pdfState.task.progress(data.progress, '正在读取页面');
    };
    worker.onerror = () => { if (pdfState.worker === worker) finishMerge(new Error('PDF 合并任务失败')); };
    worker.postMessage({ inputs: pdfState.inputs });
  } catch (error) { finishMerge(error); }
  updatePdf();
}

function cancelMerge() {
  if (!pdfState.busy) return;
  finishMerge(new DOMException('已取消合并', 'AbortError'));
}

async function publishPdf() {
  if (!pdfState.result || pdfState.saving) return;
  pdfState.saving = true;
  updatePdf();
  try { pdfState.status = await savePdf(pdfState.result) ? 'PDF 已保存' : '已取消保存，可再次尝试'; }
  catch (error) { pdfState.status = String(error?.message || error); }
  finally { pdfState.saving = false; updatePdf(); }
}

function renderPdf() {
  page.innerHTML = `<div class="tool-intro"><p>将多个 PDF 按顺序合并为一个文件。</p></div>
    <div class="upload-panel"><span class="upload-icon">${icon(Upload)}</span>
    <button id="pick" class="primary">选择 PDF 文件</button><input id="file-input" type="file" accept="application/pdf,.pdf" multiple hidden>
    <p class="muted">最多 10 个文件、共 32 MiB、200 页</p></div>
    <div class="section pdf-workspace">
    <ol id="inputs" class="file-list"></ol>
    <p id="pdf-status" role="status" class="status"></p>
    <div class="actions"><button id="merge" class="primary">开始合并</button><button id="cancel" class="secondary">取消</button></div>
    <button id="save" class="secondary wide">保存 PDF</button></div>`;
  const locked = pdfState.busy || pdfState.loading || pdfState.saving;
  page.querySelector('.pdf-workspace').hidden = !pdfState.inputs.length && !pdfState.status;
  const list = page.querySelector('#inputs');
  pdfState.inputs.forEach((input, index) => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = `${index + 1}. ${input.name} (${(input.bytes.byteLength / 1024).toFixed(0)} KB)`;
    item.append(name);
    for (const [text, offset] of [['↑', -1], ['↓', 1]]) {
      const button = document.createElement('button');
      button.className = 'order'; button.textContent = text;
      button.setAttribute('aria-label', offset < 0 ? '上移文件' : '下移文件');
      button.disabled = locked || index + offset < 0 || index + offset >= pdfState.inputs.length;
      button.onclick = () => {
        const other = index + offset;
        [pdfState.inputs[index], pdfState.inputs[other]] = [pdfState.inputs[other], pdfState.inputs[index]];
        pdfState.result = null; updatePdf();
      };
      item.append(button);
    }
    list.append(item);
  });
  page.querySelector('#pdf-status').textContent = pdfState.status;
  const fileInput = page.querySelector('#file-input');
  page.querySelector('#pick').disabled = locked;
  page.querySelector('#pick').onclick = () => isNative ? choosePdfs(pickNativePdfs) : fileInput.click();
  fileInput.onchange = () => { const files = Array.from(fileInput.files); void choosePdfs(() => readBrowserPdfs(files)); };
  page.querySelector('#merge').disabled = locked || pdfState.inputs.length < 2;
  page.querySelector('#merge').onclick = startMerge;
  page.querySelector('#cancel').disabled = !pdfState.busy;
  page.querySelector('#cancel').onclick = cancelMerge;
  page.querySelector('#save').disabled = locked || !pdfState.result;
  page.querySelector('#save').onclick = publishPdf;
}

function renderTasks() {
  page.innerHTML = '<h2>本次任务与历史</h2><div id="task-list"></div>';
  const list = page.querySelector('#task-list');
  for (const task of taskCenter.list()) {
    const row = document.createElement('article');
    row.className = 'task-row';
    const label = document.createElement('strong'); label.textContent = task.label;
    const status = document.createElement('p'); status.textContent = `${stateLabels[task.state] || task.state}${Number.isFinite(task.progress) ? ` · ${Math.round(task.progress)}%` : ''}`;
    const message = document.createElement('small'); message.textContent = task.message;
    row.append(label, status, message);
    if (task.canCancel) {
      const button = document.createElement('button'); button.className = 'secondary'; button.textContent = '取消';
      button.onclick = () => taskCenter.cancel(task.id); row.append(button);
    }
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = '暂无处理记录';
}

function renderSettings() {
  page.innerHTML = `<h2>应用信息</h2><div class="section"><p>版本 ${version} · Android 技术体验版</p><p id="runtime"></p><p>桌面算法复用基准 3.5.0</p></div>`;
  page.querySelector('#runtime').textContent = `运行环境：${runtime}`;
}

window.addEventListener('hashchange', render);
taskCenter.subscribe(() => { if (route() === 'tasks') renderTasks(); });
probeRuntime().then(value => { runtime = value; if (route() === 'settings') renderSettings(); }).catch(() => { runtime = '原生桥未就绪'; if (route() === 'settings') renderSettings(); });
if (isNative) {
  void onBackButtonPress(() => {
    if (route() !== 'home') location.hash = 'home';
    else if (pdfState.busy || pdfState.loading || pdfState.saving) location.hash = 'tasks';
    else void exit(0);
  }).catch(() => { /* fall back to the system back behavior */ });
}
applyTheme();
render();
