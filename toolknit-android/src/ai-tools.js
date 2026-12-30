import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { normalizeAiPolishedText } from '@toolknit-desktop/ai-polish-core.js';
import { normalizeAiTableData } from '@toolknit-desktop/ai-table-core.js';
import { isNative, mobileWorkspace } from './platform.js';
import { bindCopy, bindFilePicker, publishBytes, publishText } from './tool-ui.js';
import { modelControls, bindModelControls } from './model-controls.js';
import { runLocalModel } from './local-models.js';

const modes = {
  'ai-polish': { title: 'AI 文字润色', input: '原文', instruction: '润色用户文字，保留原意、专有名词和事实。只输出润色后的文字。' },
  'ai-translate': { title: 'AI 智能翻译', input: '待翻译文字', instruction: '逐段准确翻译并保留换行。只输出译文。' },
  'ai-doc': { title: 'AI 文档生成', input: '文档要求', instruction: '按用户要求写出一份完整文档。使用 Markdown 标题和段落输出，不添加代码块围栏。', exportLabel: '保存 DOCX' },
  'ai-table': { title: 'AI 表格生成', input: '表格要求', instruction: '只输出 JSON 对象，结构为 {"ready":true,"title":"表名","columns":[{"key":"name","label":"表头","type":"text"}],"rows":[["内容"]]}。数据类型只能是 text、number、currency、percent、date 或 boolean。', exportLabel: '保存 XLSX' },
  'pdf-ai-markdown': { title: 'PDF AI 转 Markdown', input: '将提交的文字', kind: 'pdf', instruction: '将分段抽取的 PDF 正文转换为 Markdown。保留原文与表格，只返回 Markdown 正文。' },
  'ppt-text': { title: 'PPT AI 文本提取', input: '提取文字', kind: 'pptx', instruction: '整理以下幻灯片文字，保留页码、原文的数字和结论。输出为 Markdown。' },
  'ppt-outline': { title: 'PPT AI 大纲', input: '演示文稿要求', exportLabel: '保存大纲' },
  'ppt-draft': { title: 'PPT AI 草稿', input: '演示文稿要求', exportLabel: '保存 PPTX' }
};

function parseJson(value) {
  return JSON.parse(value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
}

function splitInput(value) {
  const parts = [];
  let rest = value;
  while (rest.length > 12000) {
    const newline = rest.lastIndexOf('\n', 12000);
    let position = newline > 6000 ? newline + 1 : 12000;
    if (/[\uD800-\uDBFF]/.test(rest[position - 1])) position--;
    parts.push(rest.slice(0, position));
    rest = rest.slice(position);
  }
  if (rest.length) parts.push(rest);
  return parts;
}

async function callProvider(profile, messages, signal) {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const abort = () => void mobileWorkspace('ai-cancel', { id }).catch(() => {});
  signal.addEventListener('abort', abort, { once: true });
  try {
    const value = await mobileWorkspace('ai-complete', { id, endpoint: profile.endpoint, messages });
    signal.throwIfAborted();
    return value;
  } finally { signal.removeEventListener('abort', abort); }
}

async function exportDocx(value) {
  const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
  const children = value.replaceAll('\r', '').split('\n').filter(line => line.trim()).map(line => {
    const title = /^(#{1,3})\s+(.+)$/.exec(line);
    if (title) return new Paragraph({ text: title[2], heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][title[1].length - 1] });
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    return bullet ? new Paragraph({ text: bullet[1], bullet: { level: 0 } }) : new Paragraph({ text: line });
  });
  if (!children.length) throw new Error('请输入可保存的正文');
  return new Uint8Array(await (await Packer.toBlob(new Document({ sections: [{ children }] }))).arrayBuffer());
}

async function exportTable(value) {
  const table = normalizeAiTableData(parseJson(value));
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ToolKnit');
  sheet.addRow(table.columns.map(column => column.label));
  sheet.getRow(1).font = { bold: true };
  for (const row of table.rows) sheet.addRow(row);
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

async function outlineApi() {
  return import('@toolknit-desktop/ppt-outline-core.js');
}

export async function generateAiText(profile, instruction, source, signal) {
  return callProvider(profile, [{ role: 'system', content: instruction }, { role: 'user', content: source }], signal);
}

function renderAi(page, id) {
  const mode = modes[id];
  const slides = id === 'ppt-draft' || id === 'ppt-outline';
  page.innerHTML = `<section class="section">
    <details id="provider">
      <summary>AI 服务配置</summary><form class="provider-form">
      <label>HTTPS API 地址<input name="endpoint" type="url" placeholder="https://服务地址/v1" maxlength="512" required></label>
      <label>模型名称<input name="model" maxlength="160" autocomplete="off" required></label>
      <label>API 密钥<input name="key" type="password" maxlength="2048" autocomplete="off" required></label>
      <div class="actions"><button class="secondary">保存配置</button><button id="forget-ai" type="button" class="secondary">删除配置</button></div></form>
    </details>
    ${mode.kind ? `<label>提取页码<input id="ai-range" maxlength="120" placeholder="留空表示全部"></label>
      <div id="ai-picker"><button class="secondary">导入 ${mode.kind === 'pdf' ? 'PDF' : 'PPTX'}</button><input type="file" hidden></div>
      <button class="secondary" type="button" id="extract-again" disabled>按页码重新提取</button>` : ''}
    ${id === 'ai-translate' ? `<label>目标语言<select id="target-language"><option>简体中文</option><option>英语</option></select></label>
      ${modelControls}<button class="secondary" id="local-translate" disabled>离线翻译</button>` : ''}
    ${slides ? '<label>幻灯片页数<input id="slide-count" type="number" value="6" min="3" max="20" required></label>' : ''}
    <label for="ai-input">${mode.input}</label><textarea id="ai-input" rows="8" maxlength="48000"></textarea>
    <p class="muted" id="send-preview"></p>
    <div class="actions"><button class="primary" id="ai-send" disabled>${id === 'ppt-text' ? '发送并整理文字' : '发送给 AI'}</button>
    <button class="secondary" id="ai-cancel" disabled>取消请求</button></div>
    <p role="status" class="status"></p>
    <label for="ai-output">结果，可继续编辑</label><textarea id="ai-output" rows="10" maxlength="250000"></textarea>
    <div class="actions"><button id="ai-copy" class="secondary">复制</button>
    <button id="ai-export" class="secondary">${mode.exportLabel || '保存 Markdown'}</button></div></section>`;
  const root = page.querySelector('section');
  const config = root.querySelector('.provider-form');
  const provider = root.querySelector('#provider');
  const input = root.querySelector('#ai-input');
  const output = root.querySelector('#ai-output');
  const send = root.querySelector('#ai-send');
  const cancel = root.querySelector('#ai-cancel');
  const status = root.querySelector('.status');
  const share = root.querySelector('#send-preview');
  let profile;
  let active;
  let imported;
  let request;
  let extracting = false;
  let localInstalled = false;
  const local = root.querySelector('#local-translate');
  const target = root.querySelector('#target-language');
  const observer = new MutationObserver(() => {
    if (root.isConnected) return;
    observer.disconnect();
    active?.abort();
  });
  observer.observe(page, { childList: true });
  function update() {
    send.disabled = !isNative || !profile?.endpoint || !input.value.trim() || Boolean(active);
    cancel.disabled = !active;
    if (local) local.disabled = !localInstalled || !input.value.trim() || Boolean(active);
    share.textContent = profile?.endpoint
      ? `发送至 ${profile.endpoint} · 模型 ${profile.model} · ${input.value.length.toLocaleString()} 字符`
      : isNative ? '请配置自有的 OpenAI 兼容 HTTPS 服务' : '浏览器预览支持编辑和导出。AI 请求请在 Android 中配置服务后使用。';
  }
  async function loadProfile() {
    profile = await mobileWorkspace('ai-profile');
    config.elements.endpoint.value = profile.endpoint || '';
    config.elements.model.value = profile.model || '';
    config.elements.key.value = '';
    update();
  }
  config.onsubmit = async event => {
    event.preventDefault();
    if (!isNative || active) return;
    try {
      await mobileWorkspace('ai-configure', Object.fromEntries(new FormData(config)));
      await loadProfile();
      provider.open = false;
      status.textContent = 'AI 服务配置已保存';
    } catch (error) { status.textContent = String(error?.message || error); }
  };
  root.querySelector('#forget-ai').onclick = async () => {
    if (!isNative || active) return;
    try { await mobileWorkspace('ai-configure', { remove: true }); await loadProfile(); status.textContent = 'AI 服务配置已删除'; }
    catch (error) { status.textContent = String(error?.message || error); }
  };
  if (isNative) void loadProfile().catch(error => { status.textContent = String(error?.message || error); });
  input.oninput = update;
  update();
  if (local) {
    const modelId = () => target.value === '英语' ? 'zh-en' : 'en-zh';
    const refreshModel = bindModelControls(root.querySelector('.model-controls'), modelId, installed => {
      localInstalled = installed;
      update();
    });
    target.onchange = () => { localInstalled = false; update(); void refreshModel(); };
    local.onclick = async () => {
      if (!localInstalled || active || !input.value.trim()) return;
      if (input.value.length > 3000) { status.textContent = '离线翻译一次最多处理 3000 字符'; return; }
      const controller = new AbortController();
      active = controller;
      update();
      const task = taskCenter.begin({ tool: id, label: '离线翻译', cancel: () => controller.abort() });
      try {
        status.textContent = '正在加载离线翻译模型…';
        output.value = await runLocalModel(modelId(), input.value, controller.signal, percent => {
          status.textContent = `正在离线翻译 ${Math.round(percent)}%`;
          task.progress(percent, status.textContent);
        });
        status.textContent = '离线翻译完成';
        task.finish({ message: status.textContent });
      } catch (error) {
        task.fail(error);
        status.textContent = controller.signal.aborted ? '已取消翻译' : String(error?.message || error);
      } finally { active = null; taskCenter.flush(); update(); }
    };
  }

  if (mode.kind) {
    const again = root.querySelector('#extract-again');
    async function extract() {
      if (!imported || extracting) return;
      extracting = true;
      again.disabled = true;
      status.textContent = '正在本地提取…';
      try {
        const range = root.querySelector('#ai-range').value;
        let text;
        if (mode.kind === 'pdf') {
          const { processPdfDocument } = await import('./pdf-document-tools.js');
          ({ text } = await processPdfDocument('pdf-text-markdown', imported, { format: 'markdown', range }, new AbortController().signal, () => {}));
        } else {
          const { analyzePptxText, planPptTextExport, createPptTextMarkdown } = await import('@toolknit-desktop/ppt-text-extract-core.js');
          const manifest = await analyzePptxText(imported.bytes, { sourceName: imported.name });
          text = createPptTextMarkdown(planPptTextExport(manifest, { pages: range || undefined }));
        }
        input.value = text.slice(0, input.maxLength);
        if (id === 'ppt-text') output.value = text;
        status.textContent = text.length > input.maxLength ? '已提取前 48000 字符用于发送，可缩小页码范围' : '已本地提取，可检查或编辑后发送';
        update();
      } catch (error) { status.textContent = String(error?.message || error); }
      finally { extracting = false; again.disabled = false; }
    }
    again.onclick = extract;
    bindFilePicker(root.querySelector('#ai-picker'), {
      kind: mode.kind === 'pdf' ? 'pdf' : 'any', accept: `.${mode.kind}`,
      onFiles: async ([file]) => { imported = file; await extract(); },
      onError: message => { status.textContent = message; }
    });
  }

  cancel.onclick = () => active?.abort();
  send.onclick = async () => {
    if (!profile?.endpoint || active || !input.value.trim()) return;
    const controller = new AbortController();
    active = controller;
    update();
    const task = taskCenter.begin({ tool: id, label: mode.title, cancel: () => controller.abort() });
    try {
      const value = input.value.trim();
      let response;
      if (slides) {
        const outline = await outlineApi();
        request = outline.normalizePptOutlineRequest({ prompt: value, slideCount: Number(root.querySelector('#slide-count').value) });
        status.textContent = '正在生成可编辑的大纲…';
        const messages = outline.buildPptOutlineMessages(request);
        const raw = await callProvider(profile, messages, controller.signal);
        response = JSON.stringify(outline.normalizePptOutlineResult(outline.extractPptOutlineJson(raw), request), null, 2);
      } else {
        const chunks = ['pdf-ai-markdown', 'ai-translate', 'ppt-text'].includes(id) ? splitInput(value) : [value];
        const parts = [];
        for (const [index, chunk] of chunks.entries()) {
          status.textContent = `正在请求 ${index + 1} / ${chunks.length}`;
          const instruction = id === 'ai-translate' ? mode.instruction + `目标语言为${root.querySelector('#target-language').value}。` : mode.instruction;
          parts.push(await generateAiText(profile, instruction, chunk, controller.signal));
          task.progress((index + 1) / chunks.length * 96, status.textContent);
        }
        response = parts.join('\n\n');
        if (id === 'ai-table') response = JSON.stringify(normalizeAiTableData(parseJson(response)), null, 2);
        if (id === 'ai-polish') response = normalizeAiPolishedText(response);
      }
      output.value = response;
      status.textContent = '已生成，可继续编辑或导出';
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = controller.signal.aborted ? 'AI 请求已取消' : String(error?.message || error);
    } finally {
      active = null;
      taskCenter.flush();
      update();
    }
  };
  bindCopy(root.querySelector('#ai-copy'), output, status);
  root.querySelector('#ai-export').onclick = async () => {
    try {
      const text = output.value.trim();
      if (!text) throw new Error('请输入或生成可保存的结果');
      if (id === 'ai-doc') await publishBytes(await exportDocx(text), 'docx', 'ToolKnit-AI-document', status);
      else if (id === 'ai-table') await publishBytes(await exportTable(text), 'xlsx', 'ToolKnit-AI-table', status);
      else if (id === 'ppt-draft') {
        const { buildPptDraftPptx } = await import('@toolknit-desktop/ppt-draft-core.js');
        const result = await buildPptDraftPptx(parseJson(text), { request });
        await publishBytes(result.bytes, 'pptx', 'ToolKnit-AI-slides', status);
      } else if (id === 'ppt-outline') {
        const { createPptOutlineMarkdown } = await outlineApi();
        await publishText(createPptOutlineMarkdown(parseJson(text)), 'markdown', 'ToolKnit-AI-outline', status);
      } else await publishText(text, 'markdown', `ToolKnit-${id}`, status);
    } catch (error) { status.textContent = String(error?.message || error); }
  };
}

export const aiTools = Object.fromEntries(Object.keys(modes).map(id => [id, page => renderAi(page, id)]));
