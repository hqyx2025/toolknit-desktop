import {
  formatJsonText, describeDeveloperToolError, encodeBase64Utf8, decodeBase64Utf8,
  encodeUrlComponent, decodeUrlComponent, generateUuidV4
} from '@toolknit-desktop/features/developer-toolbox/core.js';
import { formatXmlText } from '@toolknit-desktop/features/developer-toolbox/xml.js';
import { generatePassword, PASSWORD_LIMITS } from '@toolknit-desktop/features/password-generator/core.js';
import { formatLocalDate, formatUtcDate } from '@toolknit-desktop/features/timestamp-calculator/core.js';
import { calculateTextStats, TEXT_STATS_LIMITS } from '@toolknit-desktop/text-stats-core.js';
import { executeTextFormat, TEXT_FORMAT_LIMITS } from '@toolknit-desktop/text-format-core.js';
import { simplifyChineseText } from '@toolknit-desktop/core/chinese-text.js';

const converters = {
  'json-tools': { input: '输入 JSON', hint: '{"name":"ToolKnit"}', labels: ['格式化', '压缩'], run: [value => formatJsonText(value, '2'), value => formatJsonText(value, '0')] },
  'xml-tools': { input: '输入 XML', hint: '<tool><name>ToolKnit</name></tool>', labels: ['格式化', '压缩'], run: [value => formatXmlText(value, '2'), value => formatXmlText(value, '0')] },
  'base64': { input: '输入文本或 Base64', hint: '支持 UTF-8 文本和 Emoji', labels: ['编码', '解码'], run: [encodeBase64Utf8, decodeBase64Utf8] },
  'url-codec': { input: '输入 URL 参数或路径片段', hint: '例如：你好 world', labels: ['编码', '解码'], run: [encodeUrlComponent, decodeUrlComponent] }
};
const drafts = new Map();

function bindCopy(button, output, status) {
  button.onclick = async () => {
    if (!output.value) return;
    try { await navigator.clipboard.writeText(output.value); status.textContent = '已复制'; }
    catch { output.focus(); output.select(); status.textContent = '请长按复制结果'; }
  };
}

function conversionError(error, id) {
  if (id === 'xml-tools' && String(error.message).startsWith('xml:')) {
    const { line, column } = error.location || {};
    if (line && column) return `XML 格式错误（第 ${line} 行，第 ${column} 列）`;
    if (error.message === 'xml:invalid') return 'XML 格式错误，请检查标签和属性';
    return 'XML 结构或输出超出支持范围';
  }
  return describeDeveloperToolError(error, id);
}

function renderConverter(page, id, spec) {
  const prefix = id === 'json-tools' ? 'json' : 'convert';
  const draft = drafts.get(id) || { input: '', output: '', status: '' };
  drafts.set(id, draft);
  page.innerHTML = `<section class="section"><label for="${prefix}-input">${spec.input}</label>
    <textarea id="${prefix}-input" spellcheck="false" autocapitalize="off" rows="7"></textarea>
    <div class="actions"><button id="format" class="primary">${spec.labels[0]}</button><button id="minify" class="secondary">${spec.labels[1]}</button><button id="clear" class="secondary">清空</button></div>
    <p id="${prefix}-status" class="status" role="status"></p><label for="${prefix}-output">处理结果</label>
    <textarea id="${prefix}-output" rows="7" readonly></textarea><button id="copy" class="secondary wide">复制结果</button></section>`;
  const input = page.querySelector(`#${prefix}-input`);
  const output = page.querySelector(`#${prefix}-output`);
  const status = page.querySelector(`#${prefix}-status`);
  input.placeholder = spec.hint;
  input.value = draft.input;
  output.value = draft.output;
  status.textContent = draft.status;
  input.oninput = () => { draft.input = input.value; };
  function process(transform) {
    try { draft.output = transform(input.value); draft.status = '处理完成'; }
    catch (error) { draft.output = ''; draft.status = conversionError(error, id); }
    output.value = draft.output;
    status.textContent = draft.status;
  }
  page.querySelector('#format').onclick = () => process(spec.run[0]);
  page.querySelector('#minify').onclick = () => process(spec.run[1]);
  page.querySelector('#clear').onclick = () => {
    draft.input = draft.output = draft.status = '';
    input.value = output.value = status.textContent = '';
    input.focus();
  };
  bindCopy(page.querySelector('#copy'), output, status);
}

function renderGenerator(page, passwordTool) {
  const options = [ ['uppercase', '大写字母'], ['lowercase', '小写字母'], ['numbers', '数字'], ['symbols', '符号'], ['excludeSimilar', '排除易混淆字符'] ];
  const checks = options.map(([name, label]) => `<label class="check-option"><input type="checkbox" name="${name}" ${name === 'excludeSimilar' ? '' : 'checked'}>${label}</label>`).join('');
  page.innerHTML = `<form class="section"><label for="quantity">${passwordTool ? '密码长度' : '生成数量'}</label>
    <input id="quantity" type="number" inputmode="numeric" required
      min="${passwordTool ? PASSWORD_LIMITS.minLength : 1}" max="${passwordTool ? PASSWORD_LIMITS.maxLength : 50}" value="${passwordTool ? 16 : 1}">
    ${passwordTool ? `<fieldset class="check-options"><legend>字符选项</legend>${checks}</fieldset>` : ''}
    <button class="primary">${passwordTool ? '生成密码' : '生成 UUID'}</button>
    <label for="generated">生成结果</label><textarea id="generated" rows="${passwordTool ? 2 : 5}" readonly></textarea>
    <p class="status" role="status"></p><button type="button" id="copy" class="secondary">复制结果</button></form>`;
  const form = page.querySelector('form');
  const quantity = form.querySelector('#quantity');
  const output = form.querySelector('#generated');
  const status = form.querySelector('.status');
  form.onsubmit = event => {
    event.preventDefault();
    const count = quantity.valueAsNumber;
    try {
      if (passwordTool) {
        const categories = Object.fromEntries(options.map(([name]) => [name, form.elements.namedItem(name).checked]));
        if (!options.slice(0, 4).some(([name]) => categories[name])) {
          output.value = '';
          status.textContent = '请至少选择一种字符';
          return;
        }
        output.value = generatePassword({ length: count, ...categories }).password;
      } else output.value = Array.from({ length: count }, () => generateUuidV4()).join('\n');
      status.textContent = '已生成';
    } catch { output.value = ''; status.textContent = '生成失败，请检查输入后重试'; }
  };
  bindCopy(form.querySelector('#copy'), output, status);
}

function renderTimestamp(page) {
  page.innerHTML = `<form id="from-epoch" class="section"><label for="epoch">Unix 时间戳</label>
    <input id="epoch" type="text" inputmode="numeric" placeholder="例如 1700000000" required>
    <label for="unit">时间戳单位</label><select id="unit"><option value="seconds">秒</option><option value="milliseconds">毫秒</option></select>
    <button class="primary">转换为日期</button><output id="dates" role="status"></output></form>
    <form id="from-date" class="section"><label for="local-date">本地日期与时间</label>
    <input id="local-date" type="datetime-local" step="1" required>
    <button class="primary">转换为时间戳</button><output id="timestamps" role="status"></output></form>`;
  const epoch = page.querySelector('#epoch');
  const unit = page.querySelector('#unit');
  const dates = page.querySelector('#dates');
  page.querySelector('#from-epoch').onsubmit = event => {
    event.preventDefault();
    const text = epoch.value.trim();
    const value = Number(text);
    const date = new Date(unit.value === 'seconds' ? value * 1000 : value);
    if (!/^[+-]?\d+$/.test(text) || !Number.isSafeInteger(value) || Number.isNaN(date.getTime())) {
      dates.textContent = '请输入支持范围内的整数时间戳';
      return;
    }
    dates.textContent = `本地时间  ${formatLocalDate(date)}\nUTC  ${formatUtcDate(date)}`;
  };
  page.querySelector('#from-date').onsubmit = event => {
    event.preventDefault();
    const value = new Date(page.querySelector('#local-date').value).getTime();
    page.querySelector('#timestamps').textContent = Number.isFinite(value)
      ? `秒  ${Math.floor(value / 1000)}\n毫秒  ${value}` : '请输入有效的本地日期与时间';
  };
}

function renderTextStats(page) {
  const metrics = { chars: '字符数', charsNoSpace: '不含空白字符', chineseChars: '中文字符', englishWords: '英文单词', lines: '行数', paragraphs: '段落数' };
  page.innerHTML = `<form class="section"><label for="stats-input">输入文本</label>
    <textarea id="stats-input" rows="8" maxlength="${TEXT_STATS_LIMITS.maxInputChars}" placeholder="粘贴需要统计的文本"></textarea>
    <button class="primary">统计文本</button><dl class="metrics" aria-live="polite">${Object.entries(metrics).map(([key, label]) => `<div><dt>${label}</dt><dd data-metric="${key}">0</dd></div>`).join('')}</dl></form>`;
  page.querySelector('form').onsubmit = event => {
    event.preventDefault();
    const stats = calculateTextStats(page.querySelector('#stats-input').value);
    for (const field of page.querySelectorAll('[data-metric]')) field.textContent = stats[field.dataset.metric].toLocaleString('zh-CN');
  };
}

function renderTextFormat(page) {
  const actions = [ ['trimLines', '去除每行首尾空白'], ['trimSpaces', '合并多余空格'], ['removeEmptyLines', '删除空行'], ['removeDuplicateLines', '去除重复行'], ['sortAsc', '升序排列'], ['sortDesc', '降序排列'], ['uppercase', '转大写'], ['lowercase', '转小写'], ['toHalfWidth', '转半角'], ['toFullWidth', '转全角'], ['addLineNumbers', '添加行号'], ['removeLineNumbers', '去除连续行号'] ];
  actions.push(['simplifyChinese', '繁体转简体']);
  const draft = drafts.get('text-format') || { input: '', output: '', action: actions[0][0], status: '' };
  drafts.set('text-format', draft);
  page.innerHTML = `<form class="section"><label for="format-input">输入文本</label>
    <textarea id="format-input" rows="7" maxlength="${TEXT_FORMAT_LIMITS.maxInputChars}"></textarea>
    <label for="format-action">处理方式</label><select id="format-action">${actions.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
    <button class="primary">处理文本</button><p class="status" role="status"></p>
    <label for="format-output">处理结果</label><textarea id="format-output" rows="7" readonly></textarea><button type="button" id="copy" class="secondary">复制结果</button></form>`;
  const input = page.querySelector('#format-input');
  const action = page.querySelector('#format-action');
  const output = page.querySelector('#format-output');
  const status = page.querySelector('.status');
  input.value = draft.input;
  action.value = draft.action;
  output.value = draft.output;
  status.textContent = draft.status;
  input.oninput = () => { draft.input = input.value; };
  action.onchange = () => { draft.action = action.value; };
  page.querySelector('form').onsubmit = event => {
    event.preventDefault();
    try {
      draft.output = action.value === 'simplifyChinese' ? simplifyChineseText(input.value) : executeTextFormat(action.value, input.value);
      draft.status = '处理完成';
    }
    catch { draft.output = ''; draft.status = '文本或行数超出处理限制'; }
    output.value = draft.output;
    status.textContent = draft.status;
  };
  bindCopy(page.querySelector('#copy'), output, status);
}

export function renderTextTool(page, id) {
  if (Object.hasOwn(converters, id)) renderConverter(page, id, converters[id]);
  else if (id === 'uuid' || id === 'password-gen') renderGenerator(page, id === 'password-gen');
  else if (id === 'timestamp-calc') renderTimestamp(page);
  else if (id === 'text-stats') renderTextStats(page);
  else if (id === 'text-format') renderTextFormat(page);
}
