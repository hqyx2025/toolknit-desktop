import { capturePhoto, isNative, pickNativeFiles, readBrowserFiles, saveFile } from './platform.js';

export const encodeText = value => new TextEncoder().encode(value);
export const decodeText = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

export function bindFilePicker(root, { kind = 'any', accept = '', multiple = false, onFiles, onError }) {
  const button = root.querySelector('button');
  const input = root.querySelector('input[type=file]');
  let camera = root.querySelector('.camera-button');
  input.accept = accept;
  input.multiple = multiple;
  async function read(picker) {
    button.disabled = true;
    if (camera) camera.disabled = true;
    try {
      const files = await picker();
      if (files.length && root.isConnected) await onFiles(files);
    } catch (error) {
      if (root.isConnected) onError(String(error?.message || error));
    } finally {
      button.disabled = false;
      if (camera) camera.disabled = false;
      input.value = '';
    }
  }
  button.onclick = () => isNative ? read(() => pickNativeFiles(kind, multiple)) : input.click();
  input.onchange = () => read(() => readBrowserFiles(input.files));
  if (isNative && kind === 'image') {
    if (!camera) {
      camera = document.createElement('button');
      camera.className = 'secondary camera-button';
      camera.type = 'button';
      camera.textContent = '拍照导入';
      root.append(camera);
    }
    camera.hidden = false;
    camera.onclick = () => read(capturePhoto);
  } else if (camera) camera.hidden = true;
}

export function bindCopy(button, source, status) {
  button.onclick = async () => {
    const text = typeof source === 'function' ? source() : source.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = '已复制';
    } catch {
      source.focus?.();
      source.select?.();
      status.textContent = '请选中文字后手动复制';
    }
  };
}

export async function publishBytes(bytes, format, name, status) {
  try { status.textContent = await saveFile(bytes, format, name) ? '已保存' : '已取消保存'; }
  catch (error) { status.textContent = String(error?.message || error); }
}

export function publishText(value, format, name, status) {
  return publishBytes(encodeText(value), format, name, status);
}
