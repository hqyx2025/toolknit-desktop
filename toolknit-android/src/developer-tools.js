import { decodeJwt, formatJwt } from '@toolknit-desktop/features/developer-toolbox/core.js';
import { bindCopy, bindFilePicker, decodeText, encodeText } from './tool-ui.js';

function renderJwt(page) {
  page.innerHTML = `<form class="section"><label for="jwt-input">JWT</label>
    <textarea id="jwt-input" rows="5" maxlength="2097152" spellcheck="false" autocomplete="off"></textarea>
    <button class="primary">查看</button><p class="status" role="status"></p>
    <label for="jwt-output">Header 与 Payload</label><textarea id="jwt-output" rows="10" readonly></textarea>
    <button class="secondary" type="button">复制结果</button></form>`;
  const input = page.querySelector('#jwt-input');
  const output = page.querySelector('#jwt-output');
  const status = page.querySelector('.status');
  bindCopy(page.querySelector('.secondary'), output, status);
  input.oninput = () => { output.value = ''; status.textContent = ''; };
  page.querySelector('form').onsubmit = event => {
    event.preventDefault();
    try {
      const { header, payload } = formatJwt(input.value);
      const expiry = decodeJwt(input.value).payload?.exp;
      const date = typeof expiry === 'number' ? new Date(expiry * 1000) : null;
      status.textContent = date && Number.isFinite(date.getTime())
        ? `签名未验证 · ${expiry <= Date.now() / 1000 ? '已过期' : '到期'} ${date.toISOString()}`
        : '签名未验证';
      output.value = `Header\n${header}\n\nPayload\n${payload}`;
    } catch { status.textContent = '无法解析 JWT，请检查格式和 Base64URL 内容'; }
  };
}

function toBase64(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 32768) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
  }
  return btoa(binary);
}

const CRYPTO_PREFIX = 'TK1.';
const SALT_SIZE = 16;
const NONCE_SIZE = 12;
const PBE_ITERATIONS = 600_000;

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encodeText(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBE_ITERATIONS, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encrypt(value, password) {
  const header = crypto.getRandomValues(new Uint8Array(SALT_SIZE + NONCE_SIZE));
  const key = await deriveKey(password, header.subarray(0, SALT_SIZE));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: header.subarray(SALT_SIZE) }, key, encodeText(value)));
  const packet = new Uint8Array(header.length + ciphertext.length);
  packet.set(header);
  packet.set(ciphertext, header.length);
  return CRYPTO_PREFIX + toBase64(packet);
}

async function decrypt(value, password) {
  if (!value.startsWith(CRYPTO_PREFIX)) throw new Error('请选择 TK1 格式的密文');
  const bytes = Uint8Array.from(atob(value.slice(CRYPTO_PREFIX.length)), character => character.charCodeAt(0));
  const headerSize = SALT_SIZE + NONCE_SIZE;
  if (bytes.length < headerSize + 16) throw new Error('密文不完整');
  const key = await deriveKey(password, bytes.subarray(0, SALT_SIZE));
  return decodeText(new Uint8Array(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bytes.subarray(SALT_SIZE, headerSize)
  }, key, bytes.subarray(headerSize))));
}

function renderCrypto(page) {
  page.innerHTML = `<form class="section"><label for="operation">操作</label><select id="operation">
    <option>SHA-256</option><option>SHA-384</option><option>SHA-512</option>
    <option value="encrypt">AES-GCM 加密文本</option><option value="decrypt">AES-GCM 解密文本</option>
    </select><label for="crypto-input">输入文本</label><textarea id="crypto-input" rows="5" maxlength="2097152" spellcheck="false"></textarea>
    <div id="crypto-file"><button class="secondary" type="button">选择文件计算哈希</button><input type="file" hidden></div>
    <label id="password-label" hidden>口令<input id="crypto-password" type="password" autocomplete="off" maxlength="1024"></label>
    <button class="primary">计算</button><p class="status" role="status"></p>
    <label for="crypto-output">结果</label><textarea id="crypto-output" rows="5" readonly></textarea>
    <button id="crypto-copy" type="button" class="secondary">复制结果</button></form>`;
  const form = page.querySelector('form');
  const operation = form.querySelector('#operation');
  const input = form.querySelector('#crypto-input');
  const output = form.querySelector('#crypto-output');
  const password = form.querySelector('#crypto-password');
  const status = form.querySelector('.status');
  const picker = form.querySelector('#crypto-file');
  const run = form.querySelector('.primary');
  const isHash = () => operation.value.startsWith('SHA-');
  let revision = 0;
  function update() {
    revision++;
    output.value = '';
    status.textContent = '';
    picker.hidden = !isHash();
    password.closest('label').hidden = isHash();
    password.required = !isHash();
    run.textContent = isHash() ? '计算哈希' : operation.value === 'encrypt' ? '加密' : '解密';
  }
  async function process(file) {
    const current = ++revision;
    const action = operation.value;
    const value = input.value;
    const secret = password.value;
    output.value = '';
    status.textContent = '处理中…';
    try {
      let result;
      if (action.startsWith('SHA-')) {
        const hash = await crypto.subtle.digest(action, file?.bytes ?? encodeText(value));
        result = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      } else if (action === 'encrypt') {
        if (!value) throw new Error('请输入要加密的文字');
        result = await encrypt(value, secret);
        if (result.length > input.maxLength) throw new Error('密文超过输入限制，请缩短文本');
      } else {
        result = await decrypt(value.trim(), secret);
      }
      if (current !== revision || !form.isConnected) return;
      output.value = result;
      status.textContent = file ? `已计算 ${file.name}` : '处理完成';
    } catch (error) {
      if (current === revision) status.textContent = action === 'decrypt'
        ? '解密失败，请检查口令与 TK1 密文' : String(error?.message || error);
    }
  }
  form.oninput = update;
  form.onsubmit = event => { event.preventDefault(); void process(); };
  bindFilePicker(picker, {
    onFiles: files => isHash() && process(files[0]),
    onError: message => { status.textContent = message; }
  });
  bindCopy(form.querySelector('#crypto-copy'), output, status);
  update();
}

export const developerTools = { jwt: renderJwt, 'hash-crypto': renderCrypto };
