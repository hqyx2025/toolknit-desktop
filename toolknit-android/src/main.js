import './style.css';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { ArrowLeft, Clock3, LayoutGrid, Moon, Settings, Star, Sun } from 'lucide';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { isNative, MAX_FILE_BYTES, mobileWorkspace, probeRuntime, setSystemAppearance } from './platform.js';
import { toolsForFilename } from '@toolknit-desktop/features/workbench/launcher-core.js';
import { icon, renderLibrary, tools } from './tool-library.js';
import { createFileTools, fileModes } from './file-tools.js';
import { renderTextTool } from './text-tools.js';
import { calculatorTools } from './calculator-tools.js';
import { developerTools } from './developer-tools.js';
import { colorTools } from './color-tools.js';
import { renderTeleprompter } from './teleprompter.js';
import { renderLogo } from './logo-design.js';
import { renderWorkflows } from './workflow-tools.js';
import logo from './assets/toolknit-logo.png';
import { version } from '../package.json';

const root = document.querySelector('#app');
document.documentElement.classList.toggle('native', isNative);
const stateLabels = { running: '运行中', queued: '排队中', cancelling: '正在取消', cancelled: '已取消', succeeded: '已完成', failed: '失败', interrupted: '已中断' };
const toolViews = { ...calculatorTools, ...developerTools, ...colorTools, teleprompter: renderTeleprompter,
  'logo-design': renderLogo, 'tool-workflows': renderWorkflows };
const documentToolIds = new Set(['markdown-editor', 'document-compare', 'subtitle-workbench']);
const workspaceToolIds = new Set(['file-search', 'content-search', 'batch-rename', 'clipboard-history']);
const mediaToolIds = new Set(['audio-clip', 'audio-extract', 'convert', 'video-frame', 'video-gif', 'video-convert', 'bpm-detect']);
const aiToolIds = new Set(['ai-polish', 'ai-translate', 'ai-doc', 'ai-table', 'pdf-ai-markdown', 'ppt-text', 'ppt-outline', 'ppt-draft']);
const captureToolIds = new Set(['quick-screenshot', 'ocr-editor', 'table-scan', 'pdf-to-excel']);
const pdfStudioToolIds = new Set(['pdf-redact', 'pdf-editor']);
const modelToolIds = new Set(['bg-removal', 'transcription', 'meeting-notes']);

function lazyTool(id) {
  if (documentToolIds.has(id)) return import('./document-tools.js').then(module => module.documentTools);
  if (workspaceToolIds.has(id)) return import('./workspace-tools.js').then(module => module.workspaceTools);
  if (mediaToolIds.has(id)) return import('./media-tools.js').then(module => module.mediaTools);
  if (aiToolIds.has(id)) return import('./ai-tools.js').then(module => module.aiTools);
  if (captureToolIds.has(id)) return import('./capture-tools.js').then(module => module.captureTools);
  if (pdfStudioToolIds.has(id)) return import('./pdf-studio.js').then(module => module.pdfStudioTools);
  if (modelToolIds.has(id)) return import('./model-tools.js').then(module => module.modelTools);
  return null;
}
let runtime = '检测中';
let favorites = [];
let theme = 'dark';
let sharedRevision = 0;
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
const fileTools = createFileTools(page, route);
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
  page.dataset.route = current;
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
  fileTools.clearPreview();
  if (tool && Object.hasOwn(fileModes, tool.id)) fileTools.render(tool.id, tool.title);
  else if (tool && Object.hasOwn(toolViews, tool.id)) toolViews[tool.id](page);
  else if (tool && renderLazyTool(tool.id)) { /* module owns the tool view */ }
  else if (tool) renderTextTool(page, tool.id);
  else if (current === 'tasks') renderTasks();
  else if (current === 'settings') renderSettings();
  else {
    renderLibrary(page, id => favorites.includes(id), toggleFavorite);
    if (isNative) void showSharedFiles();
  }
  window.scrollTo(0, 0);
}

async function showSharedFiles() {
  const revision = ++sharedRevision;
  const old = page.querySelector('#shared-files');
  try {
    const files = await mobileWorkspace('shared-list');
    if (revision !== sharedRevision || route() !== 'home') return;
    old?.remove();
    if (!files.length) return;
    const first = files[0];
    const kind = first.mime?.startsWith('image/') ? 'image' : first.mime?.endsWith('presentation') ? 'pptx' : 'pdf';
    const candidates = new Set([...toolsForFilename(first.name), ...(kind === 'pptx' ? ['ppt-images', 'ppt-compress'] : kind === 'pdf' ? ['pdf-split'] : [])]);
    const compatible = tools.filter(tool => candidates.has(tool.id) && (fileModes[tool.id]?.kind || 'pdf') === kind &&
      fileModes[tool.id] && files.length >= (fileModes[tool.id].minimum || 1) && (fileModes[tool.id].multiple || files.length === 1));
    const pane = document.createElement('section');
    pane.id = 'shared-files';
    pane.className = 'section';
    const title = document.createElement('strong');
    title.textContent = `共享文件 · ${files.length} 个`;
    const message = document.createElement('p');
    message.className = 'status';
    message.textContent = files.map(file => file.name || '文件').join(' · ');
    pane.append(title, message);
    for (const tool of compatible) {
      const button = document.createElement('button');
      button.textContent = tool.title;
      button.className = 'secondary';
      button.onclick = async () => {
        button.disabled = true;
        message.textContent = '正在读取共享文件…';
        try {
          let size = 0;
          const inputs = [];
          for (const file of files) {
            const encoded = await mobileWorkspace('shared-read', { index: file.index });
            const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
            size += bytes.length;
            if (size > MAX_FILE_BYTES) throw new Error('共享文件超过 32 MiB');
            inputs.push({ name: file.name || '共享文件', bytes });
          }
          if (!pane.isConnected || !location.hash.endsWith('home') && location.hash) return;
          fileTools.acceptShared(tool.id, tool.title, inputs);
          await mobileWorkspace('shared-clear');
          location.hash = tool.id;
        } catch (error) { message.textContent = String(error?.message || error); }
        finally { button.disabled = false; }
      };
      pane.append(button);
    }
    if (!compatible.length) message.textContent += ' · 请分别导入不同类型的文件，或在对应工具中选择文件';
    const dismiss = document.createElement('button');
    dismiss.className = 'secondary';
    dismiss.textContent = '清除共享文件';
    dismiss.onclick = async () => {
      try { await mobileWorkspace('shared-clear'); pane.remove(); }
      catch (error) { message.textContent = String(error?.message || error); }
    };
    pane.append(dismiss);
    page.querySelector('.hero')?.after(pane);
  } catch { /* the user can still select the file inside the target tool */ }
}

if (isNative) window.addEventListener('focus', () => {
  if (route() === 'home') void showSharedFiles();
});

function renderLazyTool(id) {
  const load = lazyTool(id);
  if (load) {
    page.textContent = '正在加载工具…';
    void load.then(views => {
      if (route() === id) views[id](page);
    }).catch(() => { if (route() === id) page.textContent = '工具加载失败，请返回后重试'; });
  }
  return Boolean(load);
}

function toggleFavorite(id) {
  favorites = favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id];
  try { localStorage.setItem('toolknit.android.favorites', JSON.stringify(favorites)); } catch { /* keep session state */ }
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
    } else if (tools.some(tool => tool.id === task.tool)) {
      const link = document.createElement('a');
      link.className = 'task-tool-link';
      link.href = `#${task.tool}`;
      link.textContent = ['failed', 'cancelled', 'interrupted'].includes(task.state) ? '返回工具重试' : '打开工具';
      row.append(link);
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
    else if (fileTools.busy()) location.hash = 'tasks';
    else void exit(0);
  }).catch(() => { /* fall back to the system back behavior */ });
}
applyTheme();
render();
