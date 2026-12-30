import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { buildRenamePlan } from '@toolknit-desktop/features/productivity/rename-core.js';
import { searchTextRecords } from '@toolknit-desktop/features/workbench/search-core.js';
import { isNative, mobileWorkspace } from './platform.js';
import { bindCopy, decodeText } from './tool-ui.js';

let browserClipboard = [];
let pendingIndex;
let lastRename = [];

const errorText = error => String(error?.message || error);

function renderClipboard(page) {
  page.innerHTML = `<section class="section">
    <label for="snippet">常用语或剪贴板文字</label><textarea id="snippet" maxlength="8000" rows="5"></textarea>
    <div class="actions"><button class="secondary" id="clipboard-read">读取剪贴板</button>
    <button class="primary" id="clipboard-save" disabled>保存</button></div>
    <label for="clipboard-search">搜索历史</label><input type="search" id="clipboard-search">
    <label><input type="checkbox" id="only-favorites"> 只看收藏</label>
    <p role="status" class="status"></p><div class="workspace-results"></div></section>`;
  const root = page.querySelector('section');
  const input = root.querySelector('textarea');
  const save = root.querySelector('#clipboard-save');
  const search = root.querySelector('input[type=search]');
  const onlyFavorites = root.querySelector('#only-favorites');
  const status = root.querySelector('.status');
  const results = root.querySelector('.workspace-results');
  let records = [];
  let busy = true;

  function display() {
    const query = search.value.trim().toLocaleLowerCase();
    results.replaceChildren();
    for (const item of records.filter(item => (!onlyFavorites.checked || item.favorite) && item.text.toLocaleLowerCase().includes(query))) {
      const card = document.createElement('article');
      const text = document.createElement('p');
      text.textContent = item.text;
      const actions = document.createElement('div');
      actions.className = 'actions';
      for (const label of ['复制', item.favorite ? '取消收藏' : '收藏', '删除']) {
        const button = document.createElement('button');
        button.className = 'secondary';
        button.textContent = label;
        button.disabled = busy;
        if (label === '复制') bindCopy(button, () => item.text, status);
        else if (label === '删除') button.onclick = () => store(records.filter(record => record.id !== item.id), '已删除');
        else button.onclick = () => store(records.map(record => record.id === item.id ? { ...record, favorite: !record.favorite } : record), '收藏已更新');
        actions.append(button);
      }
      card.append(text, actions);
      results.append(card);
    }
    save.disabled = busy || !input.value.trim();
    if (!results.childElementCount) results.textContent = '没有匹配的记录';
  }
  async function store(next, message) {
    if (busy) return;
    busy = true;
    display();
    try {
      if (isNative) await mobileWorkspace('write-private', { slot: 'clipboard', value: JSON.stringify(next) });
      else browserClipboard = next;
      records = next;
      status.textContent = message;
    } catch (error) { status.textContent = errorText(error); }
    finally { busy = false; display(); }
  }
  save.onclick = () => {
    const text = input.value.trim();
    const previous = records.find(record => record.text === text);
    const next = [{ id: previous?.id || crypto.randomUUID(), text, favorite: previous?.favorite || false }, ...records.filter(record => record !== previous)];
    const firstUnpinned = next.findLastIndex(record => !record.favorite);
    if (next.length > 120 && firstUnpinned > 0) next.splice(firstUnpinned, 1);
    if (next.length > 120) { status.textContent = '记录已满，请先删除一项'; return; }
    return store(next, '常用语已保存');
  };
  root.querySelector('#clipboard-read').onclick = async () => {
    try {
      input.value = (await navigator.clipboard.readText()).slice(0, input.maxLength);
      display();
    } catch { status.textContent = '请长按输入框粘贴剪贴板文字'; }
  };
  search.oninput = onlyFavorites.onchange = input.oninput = display;
  void (async () => {
    try {
      records = isNative ? JSON.parse((await mobileWorkspace('read-private', { slot: 'clipboard' })) || '[]') : browserClipboard;
      if (!isNative) status.textContent = '浏览器预览中的记录仅保留在当前页面会话';
      busy = false;
      display();
    } catch (error) { status.textContent = errorText(error); }
  })();
}

function contentExtractable(file) {
  return /\.(?:txt|md|markdown|pdf)$/i.test(file.name) && file.bytes <= 3 * 1024 * 1024;
}

async function extractDocument(file, signal) {
  const data = await mobileWorkspace('read', { id: file.id });
  signal.throwIfAborted();
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  if (!/\.pdf$/i.test(file.name)) return decodeText(bytes);
  const { processPdfDocument } = await import('./pdf-document-tools.js');
  const result = await processPdfDocument('pdf-text-markdown', { name: file.name, bytes }, { format: 'text' }, signal, () => {});
  return result.text;
}

function renderWorkspace(page, kind) {
  const content = kind === 'content-search';
  const rename = kind === 'batch-rename';
  page.innerHTML = `<section class="section">
    <div class="actions"><button id="folder" class="primary">授权目录</button><button id="refresh-folder" class="secondary">刷新</button>
    <button id="forget-folder" class="secondary">解除授权</button></div>
    ${rename ? `<label>命名模板<input id="rename-pattern" maxlength="200" value="{name}_{n}"></label>
      <div class="channel-grid"><label>起始序号<input id="rename-start" type="number" min="0" max="999999999" value="1"></label>
      <label>序号位数<input id="rename-digits" type="number" min="1" max="10" value="3"></label></div>
      <label>查找<input id="rename-find" maxlength="120"></label><label>替换为<input id="rename-replace" maxlength="240"></label>
      <label><input id="rename-regex" type="checkbox"> 按正则表达式查找</label>
      <p class="muted">模板可用 {name}、{n} 和 {date}，文件扩展名自动保留。</p>
      <div class="actions"><button id="rename-preview" class="secondary">预览</button><button id="rename-apply" class="primary">执行更名</button>
      <button id="rename-undo" class="secondary">撤销上次更名</button></div><div id="rename-preview-list"></div>`
      : `<label for="workspace-query">${content ? '文档关键词' : '文件名或拼音'}</label><input type="search" id="workspace-query" autocomplete="off">
        ${content ? '<div class="actions"><button id="reindex" class="primary">更新索引</button><button id="pause-index" class="secondary">暂停索引</button></div>'
          : '<label>文件类型<select id="workspace-type"><option value="">全部</option><option value="application/pdf">PDF</option><option value="image/">图片</option><option value="text/">文本</option><option value="audio/">音频</option><option value="video/">视频</option></select></label><label>排序<select id="workspace-sort"><option value="name">名称</option><option value="modified">最近修改</option><option value="bytes">文件大小</option></select></label>'}`}
    ${rename ? '<label for="workspace-query">筛选文件名</label><input type="search" id="workspace-query" autocomplete="off">' : ''}
    <p class="status" role="status"></p><div class="workspace-results"></div></section>`;
  const root = page.querySelector('section');
  const status = root.querySelector('.status');
  const query = root.querySelector('#workspace-query');
  const results = root.querySelector('.workspace-results');
  const picker = root.querySelector('#folder');
  const refresh = root.querySelector('#refresh-folder');
  const forget = root.querySelector('#forget-folder');
  const reindex = root.querySelector('#reindex');
  const pause = root.querySelector('#pause-index');
  const preview = root.querySelector('#rename-preview-list');
  const apply = root.querySelector('#rename-apply');
  const undo = root.querySelector('#rename-undo');
  const selected = new Set();
  let files = [];
  let records = [];
  let plan = [];
  let authorized = false;
  let busy = false;
  let editing = false;

  function controls() {
    picker.disabled = refresh.disabled = busy || !isNative;
    forget.disabled = busy || !authorized;
    if (reindex) reindex.disabled = busy || !authorized;
    if (pause) pause.disabled = !editing;
    if (apply) apply.disabled = busy || !plan.some(row => row.changed) || plan.some(row => row.error);
    if (undo) undo.disabled = busy || !authorized || !lastRename.length;
    if (rename) root.querySelector('#rename-preview').disabled = busy || !selected.size;
  }
  function recordRow(item) {
    const row = document.createElement('article');
    const title = document.createElement('p');
    title.textContent = item.path || item.name;
    row.append(title);
    if (item.snippet) {
      const excerpt = document.createElement('p');
      excerpt.className = 'muted';
      excerpt.textContent = item.snippet;
      row.append(excerpt);
    }
    if (rename) {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selected.has(item.id);
      check.disabled = busy || !item.writable;
      label.append(check, ' 选择');
      check.onchange = () => {
        if (check.checked && selected.size >= 100) { check.checked = false; status.textContent = '最多选择 100 个文件'; return; }
        if (check.checked) selected.add(item.id);
        else selected.delete(item.id);
        plan = [];
        preview.textContent = '';
        controls();
      };
      row.append(label);
    } else {
      const button = document.createElement('button');
      button.className = 'secondary';
      button.textContent = '打开';
      button.onclick = () => mobileWorkspace('open', { id: item.id }).catch(error => { status.textContent = errorText(error); });
      row.append(button);
    }
    return row;
  }
  function display() {
    if (!root.isConnected) return;
    const value = query.value.trim().toLowerCase();
    const type = root.querySelector('#workspace-type')?.value || '';
    const sort = root.querySelector('#workspace-sort')?.value || 'name';
    const matches = content ? searchTextRecords(records, value)
      : files.filter(file => file.mime.startsWith(type) &&
        (file.path.toLowerCase().includes(value) || file.pinyin.includes(value.replace(/\s+/g, ''))))
        .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b[sort] - a[sort]).slice(0, 100);
    results.replaceChildren(...matches.map(recordRow));
    if (!results.childElementCount && authorized) results.textContent = content && value.length < 2 ? '输入至少两个字符搜索' : '没有匹配的文件';
    controls();
  }
  async function action(fn) {
    if (busy || !isNative) return;
    busy = true;
    display();
    try { await fn(); }
    catch (error) { status.textContent = errorText(error); }
    finally { busy = false; display(); }
  }
  async function load() {
    const snapshot = await mobileWorkspace('list');
    files = snapshot.files;
    authorized = snapshot.authorized;
    if (content && authorized) {
      const previous = JSON.parse((await mobileWorkspace('read-private', { slot: 'content-index' })) || '[]');
      const current = new Map(files.map(file => [file.id, file]));
      records = previous.filter(record => {
        const file = current.get(record.id);
        return file && file.path === record.path && file.modified === record.modified && file.bytes === record.bytes;
      });
    }
    status.textContent = authorized ? `已读取 ${files.length} 个文件${snapshot.limited ? '，本次扫描达到 3000 项上限' : ''}`
      : '选择需要处理的目录';
  }
  picker.onclick = () => action(async () => {
    if (!await mobileWorkspace('pick-folder')) return;
    await mobileWorkspace('write-private', { slot: 'content-index', value: '' });
    lastRename = [];
    selected.clear();
    plan = [];
    if (preview) preview.textContent = '';
    await load();
  });
  refresh.onclick = () => action(load);
  forget.onclick = () => action(async () => {
    await mobileWorkspace('forget-folder');
    await mobileWorkspace('write-private', { slot: 'content-index', value: '' });
    records = [];
    lastRename = [];
    selected.clear();
    plan = [];
    if (preview) preview.textContent = '';
    await load();
  });
  query.oninput = display;
  for (const select of root.querySelectorAll('select')) select.onchange = display;

  if (content) {
    pause.onclick = () => pendingIndex?.abort();
    reindex.onclick = () => action(async () => {
      if (pendingIndex) { status.textContent = '索引任务正在进行'; return; }
      await load();
      const controller = new AbortController();
      const { signal } = controller;
      pendingIndex = controller;
      editing = true;
      controls();
      const task = taskCenter.begin({ label: '更新文档索引', tool: kind, cancel: () => controller.abort() });
      const cached = new Map(records.map(record => [record.id, record]));
      const eligible = files.filter(contentExtractable).slice(0, 200);
      let skipped = 0;
      let remaining = 650_000 - records.reduce((sum, record) => sum + record.text.length, 0);
      try {
        for (const [index, file] of eligible.entries()) {
          if (signal.aborted || remaining <= 0) break;
          if (!cached.has(file.id)) {
            status.textContent = `正在索引 ${index + 1} / ${eligible.length}`;
            try {
              const text = (await extractDocument(file, signal)).slice(0, Math.min(50000, remaining));
              records.push({ id: file.id, name: file.name, path: file.path, modified: file.modified, bytes: file.bytes, text });
              remaining -= text.length;
            } catch { if (!signal.aborted) skipped++; }
          }
          task.progress((index + 1) / eligible.length * 98, '正在更新索引');
        }
        await mobileWorkspace('write-private', { slot: 'content-index', value: JSON.stringify(records) });
        status.textContent = `${signal.aborted ? '已暂停' : '索引已更新'} · ${records.length} 份文档${skipped ? ` · 跳过 ${skipped} 份无法读取的文档` : ''}`;
        if (signal.aborted) task.fail(new DOMException('已暂停索引', 'AbortError'));
        else task.finish({ message: status.textContent });
      } catch (error) {
        task.fail(error);
        throw error;
      } finally {
        pendingIndex = null;
        editing = false;
        taskCenter.flush();
      }
    });
  }
  if (rename) {
    const params = id => root.querySelector(`#rename-${id}`);
    for (const field of root.querySelectorAll('input[id^="rename-"]')) field.oninput = () => { plan = []; preview.textContent = ''; controls(); };
    params('preview').onclick = () => {
      try {
        const items = files.filter(file => selected.has(file.id));
        plan = buildRenamePlan(items, {
          pattern: params('pattern').value, start: Number(params('start').value), digits: Number(params('digits').value),
          find: params('find').value, replace: params('replace').value, regex: params('regex').checked
        }).map((row, index) => {
          const item = items[index];
          const folder = item.path.slice(0, -item.name.length);
          const conflict = files.some(file => file.id !== item.id && file.path.toLowerCase() === (folder + row.newName).toLowerCase());
          return { ...row, id: item.id, error: row.error || (conflict ? '目标名称已存在' : '') };
        });
        preview.textContent = plan.map(row => `${row.name} → ${row.newName}${row.error ? ` · ${row.error}` : ''}`).join('\n');
      } catch (error) { plan = []; preview.textContent = errorText(error); }
      controls();
    };
    async function renameBatch(entries, undoing) {
      const updated = await mobileWorkspace('rename', { entries });
      lastRename = undoing ? entries.filter((_, index) => updated[index].error)
        : updated.filter(row => !row.error).map(row => ({ id: row.id, name: row.name }));
      selected.clear();
      plan = [];
      await load();
      preview.textContent = updated.map(row => `${row.name} → ${row.target}${row.error ? ` · ${row.error}` : ''}`).join('\n');
      status.textContent = `处理完成 ${updated.filter(row => !row.error).length}/${updated.length} 项`;
    }
    apply.onclick = () => action(() => renameBatch(plan.filter(row => row.changed).map(row => ({ id: row.id, name: row.newName })), false));
    undo.onclick = () => action(() => renameBatch(lastRename, true));
  }
  if (isNative) void action(load);
  else { status.textContent = '请在 Android 上选择要授权的目录'; controls(); }
}

export const workspaceTools = {
  'file-search': page => renderWorkspace(page, 'file-search'),
  'content-search': page => renderWorkspace(page, 'content-search'),
  'batch-rename': page => renderWorkspace(page, 'batch-rename'),
  'clipboard-history': renderClipboard
};
