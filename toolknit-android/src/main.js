import './style.css';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { ArrowLeft, Clock3, LayoutGrid, Moon, Settings, Star, Sun } from 'lucide';
import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { isNative, probeRuntime, setSystemAppearance } from './platform.js';
import { icon, renderLibrary, tools } from './tool-library.js';
import { createFileTools, fileModes } from './file-tools.js';
import { renderTextTool } from './text-tools.js';
import { calculatorTools } from './calculator-tools.js';
import { developerTools } from './developer-tools.js';
import { colorTools } from './color-tools.js';
import { renderTeleprompter } from './teleprompter.js';
import logo from './assets/toolknit-logo.png';
import { version } from '../package.json';

const root = document.querySelector('#app');
document.documentElement.classList.toggle('native', isNative);
const stateLabels = { running: '运行中', queued: '排队中', cancelling: '正在取消', cancelled: '已取消', succeeded: '已完成', failed: '失败', interrupted: '已中断' };
const toolViews = { ...calculatorTools, ...developerTools, ...colorTools, teleprompter: renderTeleprompter };
const documentToolIds = new Set(['markdown-editor', 'document-compare', 'subtitle-workbench']);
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
  else if (tool && documentToolIds.has(tool.id)) {
    page.textContent = '正在加载工具…';
    void import('./document-tools.js').then(({ documentTools }) => {
      if (route() === current) documentTools[tool.id](page);
    }).catch(() => { if (route() === current) page.textContent = '工具加载失败，请返回后重试'; });
  }
  else if (tool) renderTextTool(page, tool.id);
  else if (current === 'tasks') renderTasks();
  else if (current === 'settings') renderSettings();
  else renderLibrary(page, id => favorites.includes(id), toggleFavorite);
  window.scrollTo(0, 0);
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
