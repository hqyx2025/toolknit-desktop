import DOMPurify from 'dompurify';
import { compareDocuments, exportComparison } from '@toolknit-desktop/features/workbench/diff-core.js';
import { exportSubtitles, parseSubtitles, shiftSubtitles, subtitleIssues } from '@toolknit-desktop/features/workbench/subtitle-core.js';
import {
  buildStandaloneMarkdownHtml, createMarkdownRenderer, markdownNeedsMath, stripMarkdownMetadata
} from '@toolknit-desktop/features/markdown-editor/core.js';
import { safeLivePreviewFragment } from '@toolknit-desktop/features/markdown-editor/preview-security.js';
import { bindCopy, bindFilePicker, decodeText, publishBytes, publishText } from './tool-ui.js';

const DRAFT_KEY = 'toolknit.android.markdown';
const textPicker = (id, label) => `<div id="${id}"><button type="button" class="secondary">${label}</button><input type="file" hidden></div>`;

function importText(root, input, status, accept, changed = () => {}) {
  bindFilePicker(root, {
    accept,
    onFiles([file]) {
      const value = decodeText(file.bytes);
      if (value.length > input.maxLength) throw new Error('文本超过当前工具的导入限制');
      input.value = value;
      changed();
      status.textContent = `已导入 ${file.name}`;
    },
    onError: message => { status.textContent = message; }
  });
}

function renderCompare(page) {
  page.innerHTML = `<form class="section">
    <label for="before">原文</label><textarea id="before" rows="6" maxlength="1000000"></textarea>${textPicker('pick-before', '导入原文')}
    <label for="after">新文</label><textarea id="after" rows="6" maxlength="1000000"></textarea>${textPicker('pick-after', '导入新文')}
    <label><input type="checkbox" id="ignore-space"> 忽略空白差异</label>
    <button class="primary">比较</button><p class="status" role="status"></p>
    <div id="diff-result" class="diff-result" hidden></div><div class="actions">
    <button id="diff-more" class="secondary" type="button" hidden>显示更多行</button>
    <button id="diff-save" class="secondary" type="button" disabled>保存差异</button></div></form>`;
  const form = page.querySelector('form');
  const before = form.querySelector('#before');
  const after = form.querySelector('#after');
  const status = form.querySelector('.status');
  const output = form.querySelector('#diff-result');
  const more = form.querySelector('#diff-more');
  const save = form.querySelector('#diff-save');
  let result;
  let rendered = 0;
  function reset() {
    result = null;
    output.hidden = more.hidden = save.disabled = true;
    status.textContent = '';
  }
  importText(form.querySelector('#pick-before'), before, status, '.txt,.md,.csv,text/plain', reset);
  importText(form.querySelector('#pick-after'), after, status, '.txt,.md,.csv,text/plain', reset);
  function appendRows() {
    for (const row of result.edits.slice(rendered, rendered + 150)) {
      const line = document.createElement('div');
      line.className = `diff-${row.kind}`;
      line.textContent = row.kind === 'add' ? `+${row.rightLine} ${row.right}`
        : `${row.kind === 'delete' ? '-' : ' '}${row.leftLine} ${row.left}`;
      output.append(line);
    }
    rendered += 150;
    more.hidden = rendered >= result.edits.length;
  }
  more.onclick = appendRows;
  save.onclick = () => publishText(exportComparison(result), 'text', 'ToolKnit-diff', status);
  form.oninput = reset;
  form.onsubmit = event => {
    event.preventDefault();
    try {
      result = compareDocuments(before.value, after.value, { ignoreSpace: form.querySelector('#ignore-space').checked });
      output.replaceChildren();
      rendered = 0;
      appendRows();
      output.hidden = false;
      save.disabled = false;
      status.textContent = `新增 ${result.added} 行 · 删除 ${result.removed} 行${result.coarse ? ' · 大段改动按块展示' : ''}`;
    } catch (error) { reset(); status.textContent = error.message; }
  };
}

let diagramCount = 0;
let diagramRenderer;

function renderMarkdown(page) {
  page.innerHTML = `<section class="section"><label for="markdown-input">Markdown 原文</label>
    <textarea id="markdown-input" rows="12" maxlength="250000" spellcheck="false" placeholder="# 标题"></textarea>
    ${textPicker('pick-markdown', '导入 Markdown')}
    <div class="actions"><button id="md-source" class="secondary">保存 Markdown</button><button id="md-html" class="secondary" disabled>保存 HTML</button></div>
    <p role="status" class="status"></p><article class="markdown-preview" aria-label="Markdown 预览"></article></section>`;
  const view = page.querySelector('section');
  const input = view.querySelector('textarea');
  const status = view.querySelector('.status');
  const preview = view.querySelector('article');
  const saveHtml = view.querySelector('#md-html');
  const renderer = createMarkdownRenderer('mathml');
  let revision = 0;
  let timer;
  try { input.value = localStorage.getItem(DRAFT_KEY) || ''; } catch { /* optional draft */ }
  async function render(current) {
    if (!view.isConnected || current !== revision) return;
    try {
      const tokens = renderer.parse(stripMarkdownMetadata(input.value), {});
      if (markdownNeedsMath(tokens)) renderer.setMathRenderer((await import('katex')).default);
      if (current !== revision || !view.isConnected) return;
      const html = DOMPurify.sanitize(renderer.renderer.render(tokens, renderer.options, {}), {
        USE_PROFILES: { html: true, mathMl: true }
      });
      preview.replaceChildren(safeLivePreviewFragment(html));
      const diagrams = [...preview.querySelectorAll('pre > code.language-mermaid')];
      if (diagrams.length) {
        diagramRenderer ||= import('mermaid').then(({ default: mermaid }) => {
          mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', flowchart: { htmlLabels: false } });
          return mermaid;
        }).catch(error => { diagramRenderer = null; throw error; });
        const mermaid = await diagramRenderer;
        for (const code of diagrams.slice(0, 8)) {
          if (current !== revision || !view.isConnected) return;
          if (code.textContent.length > 6000) continue;
          try {
            const { svg } = await mermaid.render(`tk-android-diagram-${++diagramCount}`, code.textContent);
            if (current !== revision || !view.isConnected) return;
            const diagram = document.createElement('div');
            diagram.className = 'markdown-diagram';
            diagram.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });
            code.parentElement.replaceWith(diagram);
          } catch { code.parentElement.title = '图表语法无法解析'; }
        }
      }
      saveHtml.disabled = !input.value.trim();
    } catch { if (current === revision) status.textContent = '预览生成失败，请检查文档内容'; }
  }
  function changed() {
    try { localStorage.setItem(DRAFT_KEY, input.value); } catch { status.textContent = '无法保存本地草稿'; }
    clearTimeout(timer);
    saveHtml.disabled = true;
    const current = ++revision;
    timer = setTimeout(() => void render(current), 150);
  }
  input.oninput = changed;
  importText(view.querySelector('#pick-markdown'), input, status, '.md,.markdown,.txt,text/plain', changed);
  view.querySelector('#md-source').onclick = () => input.value && publishText(input.value, 'markdown', 'ToolKnit-Markdown', status);
  saveHtml.onclick = () => publishText(buildStandaloneMarkdownHtml({ title: 'ToolKnit Markdown', renderedHtml: preview.innerHTML }), 'html', 'ToolKnit-Markdown', status);
  changed();
}

function renderSubtitles(page) {
  page.innerHTML = `<form class="section"><label for="subtitle-source">SRT / VTT 字幕</label>
    <textarea id="subtitle-source" rows="12" maxlength="500000" spellcheck="false"></textarea>
    ${textPicker('pick-subtitles', '导入字幕')}
    <label for="subtitle-offset">时间偏移（毫秒）</label><input id="subtitle-offset" type="number" value="0" min="-600000" max="600000" step="1">
    <label for="subtitle-format">输出格式</label><select id="subtitle-format"><option value="srt">SRT</option><option value="vtt">VTT</option></select>
    <button class="primary">校验并转换</button><p class="status" role="status"></p>
    <label for="subtitle-result">预览结果</label><textarea id="subtitle-result" rows="8" readonly></textarea>
    <div class="actions"><button id="subtitle-copy" class="secondary" type="button">复制</button>
    <button id="subtitle-save" class="secondary" type="button" disabled>保存字幕</button></div>
    ${textPicker('pick-subtitle-video', '导入视频试听')}
    <video class="media-preview" controls hidden></video>
    <label id="cue-label" hidden>字幕选段<select id="cue-list"></select></label>
    <div class="actions"><button id="subtitle-burn" type="button" class="secondary" disabled>烧录字幕并保存 MP4</button>
    <button id="subtitle-cancel" type="button" class="secondary" disabled>取消烧录</button></div></form>`;
  const form = page.querySelector('form');
  const input = form.querySelector('#subtitle-source');
  const output = form.querySelector('#subtitle-result');
  const status = form.querySelector('.status');
  const format = form.querySelector('#subtitle-format');
  const save = form.querySelector('#subtitle-save');
  const video = form.querySelector('video');
  const cueList = form.querySelector('#cue-list');
  const burn = form.querySelector('#subtitle-burn');
  const cancel = form.querySelector('#subtitle-cancel');
  let source;
  let sourceUrl;
  let cues = [];
  let active;
  let stopAt;
  function controls() { burn.disabled = !cues.length || !source || Boolean(active); }
  function reset() {
    save.disabled = true;
    cues = [];
    cueList.closest('label').hidden = true;
    output.value = '';
    status.textContent = '';
    controls();
  }
  input.oninput = reset;
  format.onchange = reset;
  form.querySelector('#subtitle-offset').oninput = reset;
  importText(form.querySelector('#pick-subtitles'), input, status, '.srt,.vtt,text/plain', reset);
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const parsed = parseSubtitles(input.value);
      if (!parsed.length) throw new Error('未找到可读取的字幕段');
      cues = shiftSubtitles(parsed, Number(form.querySelector('#subtitle-offset').value));
      const issues = subtitleIssues(cues).filter(Boolean);
      output.value = exportSubtitles(cues, format.value);
      status.textContent = `已处理 ${cues.length} 段${issues.length ? `，${issues.length} 处时间问题` : ''}`;
      save.disabled = false;
      cueList.replaceChildren(new Option('选择要播放的字幕段', ''),
        ...cues.map((cue, index) => new Option(`${index + 1} · ${cue.text.slice(0, 80)}`, String(index))));
      cueList.closest('label').hidden = false;
      controls();
    } catch (error) { reset(); status.textContent = error.message; }
  };
  bindCopy(form.querySelector('#subtitle-copy'), output, status);
  save.onclick = () => publishText(output.value, format.value, 'ToolKnit-subtitles', status);
  bindFilePicker(form.querySelector('#pick-subtitle-video'), {
    accept: 'video/*',
    onFiles([file]) {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      source = file;
      sourceUrl = URL.createObjectURL(new Blob([file.bytes]));
      video.src = sourceUrl;
      video.hidden = false;
      controls();
    },
    onError: message => { status.textContent = message; }
  });
  cueList.onchange = () => {
    if (!source || cueList.value === '' || !Number.isFinite(video.duration)) return;
    const cue = cues[Number(cueList.value)];
    video.currentTime = cue.start / 1000;
    stopAt = cue.end / 1000;
    void video.play().catch(() => { status.textContent = '设备无法预览此视频格式'; });
  };
  video.ontimeupdate = () => {
    if (stopAt !== undefined && video.currentTime >= stopAt) { video.pause(); stopAt = undefined; }
  };
  cancel.onclick = () => active?.abort();
  burn.onclick = async () => {
    if (!source || !cues.length || active) return;
    const controller = new AbortController();
    active = controller;
    controls();
    cancel.disabled = false;
    status.textContent = '正在加载离线编码器…';
    try {
      const { burnSubtitles } = await import('./media-engine.js');
      const bytes = await burnSubtitles(source, exportSubtitles(cues), controller.signal, percent => {
        status.textContent = `正在烧录 ${Math.round(percent)}%`;
      });
      await publishBytes(bytes, 'mp4', 'ToolKnit-subtitled', status);
    } catch (error) { status.textContent = controller.signal.aborted ? '已取消烧录' : String(error?.message || error); }
    finally { active = null; cancel.disabled = true; controls(); }
  };
  const observer = new MutationObserver(() => {
    if (!form.isConnected) {
      observer.disconnect();
      active?.abort();
      video.pause();
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    }
  });
  observer.observe(page, { childList: true });
}

export const documentTools = {
  'document-compare': renderCompare, 'markdown-editor': renderMarkdown, 'subtitle-workbench': renderSubtitles
};
