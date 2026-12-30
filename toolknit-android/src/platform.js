import { invoke } from '@tauri-apps/api/core';

export const isNative = Boolean(window.__TAURI_INTERNALS__);
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_FILES = 10;
const formats = {
  pdf: { mime: 'application/pdf', extension: 'pdf' },
  png: { mime: 'image/png', extension: 'png' },
  jpeg: { mime: 'image/jpeg', extension: 'jpg' },
  webp: { mime: 'image/webp', extension: 'webp' },
  text: { mime: 'text/plain;charset=utf-8', extension: 'txt' },
  markdown: { mime: 'text/markdown;charset=utf-8', extension: 'md' },
  csv: { mime: 'text/csv;charset=utf-8', extension: 'csv' },
  html: { mime: 'text/html;charset=utf-8', extension: 'html' },
  srt: { mime: 'application/x-subrip', extension: 'srt' },
  vtt: { mime: 'text/vtt;charset=utf-8', extension: 'vtt' },
  svg: { mime: 'image/svg+xml', extension: 'svg' },
  zip: { mime: 'application/zip', extension: 'zip' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extension: 'pptx' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx' },
  gif: { mime: 'image/gif', extension: 'gif' },
  wav: { mime: 'audio/wav', extension: 'wav' },
  webm: { mime: 'video/webm', extension: 'webm' },
  mp3: { mime: 'audio/mpeg', extension: 'mp3' },
  m4a: { mime: 'audio/mp4', extension: 'm4a' },
  mp4: { mime: 'video/mp4', extension: 'mp4' },
  flac: { mime: 'audio/flac', extension: 'flac' }
};

export async function probeRuntime() {
  return isNative ? invoke('runtime_probe') : 'browser';
}

export function setSystemAppearance(light) {
  if (isNative) void invoke('set_system_appearance', { light }).catch(() => {});
}

export async function mobileWorkspace(operation, payload = {}) {
  const result = await invoke('mobile_workspace', { operation, payload: JSON.stringify(payload) });
  return JSON.parse(result).data;
}

export async function capturePhoto() {
  let result;
  try {
    result = await mobileWorkspace('camera-start');
    if (!result.bytes) return [];
    const bytes = new Uint8Array(result.bytes);
    for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
      const chunk = atob(await mobileWorkspace('camera-read', { offset }));
      for (let i = 0; i < chunk.length; i++) bytes[offset + i] = chunk.charCodeAt(i);
    }
    return [{ name: `ToolKnit-photo-${Date.now()}.jpg`, bytes }];
  } finally {
    await mobileWorkspace('camera-clear').catch(() => {});
  }
}
export async function pickNativeFiles(kind, multiple) {
  const selected = await invoke('pick_file_inputs', { kind, multiple });
  let remaining = MAX_FILE_BYTES;
  const inputs = [];
  for (const file of selected) {
    if (remaining <= 0) throw new Error('文件总大小超过 32 MiB');
    const result = await invoke('read_file_input', { kind, index: file.index, maxBytes: remaining });
    const bytes = new Uint8Array(result);
    remaining -= bytes.byteLength;
    inputs.push({ name: file.name, bytes });
  }
  return inputs;
}

export async function readBrowserFiles(files) {
  const selected = Array.from(files);
  if (selected.length > MAX_FILES) throw new Error('最多选择 10 个文件');
  if (selected.reduce((size, file) => size + file.size, 0) > MAX_FILE_BYTES) {
    throw new Error('文件总大小超过 32 MiB');
  }
  const inputs = [];
  for (const file of selected) inputs.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  return inputs;
}

export function fileBlob(bytes, format) {
  return new Blob([bytes], { type: formats[format].mime });
}

export async function saveFile(bytes, format, name) {
  if (isNative) {
    const id = await invoke('begin_file_output', { totalBytes: bytes.byteLength, format });
    try {
      const chunkSize = 512 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        const chunk = bytes.subarray(offset, offset + chunkSize);
        let binary = '';
        for (let index = 0; index < chunk.length; index += 0x8000) {
          binary += String.fromCharCode(...chunk.subarray(index, index + 0x8000));
        }
        await invoke('append_file_output', { id, offset, encoded: btoa(binary) });
      }
      return await invoke('finish_file_output', { id, name });
    } finally {
      await invoke('abort_file_output', { id }).catch(() => {});
    }
  }
  const url = URL.createObjectURL(fileBlob(bytes, format));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${name}.${formats[format].extension}`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
