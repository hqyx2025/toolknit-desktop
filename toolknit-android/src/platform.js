import { invoke } from '@tauri-apps/api/core';

export const isNative = Boolean(window.__TAURI_INTERNALS__);
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_PDF_FILES = 10;

export async function probeRuntime() {
  return isNative ? invoke('runtime_probe') : 'browser';
}

export function setSystemAppearance(light) {
  if (isNative) void invoke('set_system_appearance', { light }).catch(() => {});
}

export async function pickNativePdfs(multiple) {
  const selected = await invoke('pick_pdf_inputs', { multiple });
  let remaining = MAX_PDF_BYTES;
  const inputs = [];
  for (const file of selected) {
    if (remaining <= 0) throw new Error('PDF 总大小超过 32 MiB');
    const result = await invoke('read_pdf_input', { index: file.index, maxBytes: remaining });
    const bytes = new Uint8Array(result);
    remaining -= bytes.byteLength;
    inputs.push({ name: file.name, bytes });
  }
  return inputs;
}

export async function readBrowserPdfs(files) {
  const selected = Array.from(files);
  if (selected.length > MAX_PDF_FILES) throw new Error('最多选择 10 个 PDF');
  if (selected.reduce((size, file) => size + file.size, 0) > MAX_PDF_BYTES) {
    throw new Error('PDF 总大小超过 32 MiB');
  }
  const inputs = [];
  for (const file of selected) inputs.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  return inputs;
}

export async function savePdf(bytes, tool) {
  if (isNative) {
    const id = await invoke('begin_pdf_output', { totalBytes: bytes.byteLength });
    try {
      const chunkSize = 512 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        const chunk = bytes.subarray(offset, offset + chunkSize);
        let binary = '';
        for (let index = 0; index < chunk.length; index += 0x8000) {
          binary += String.fromCharCode(...chunk.subarray(index, index + 0x8000));
        }
        await invoke('append_pdf_output', { id, offset, encoded: btoa(binary) });
      }
      return await invoke('finish_pdf_output', { id, tool });
    } finally {
      await invoke('abort_pdf_output', { id }).catch(() => {});
    }
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  const names = { 'pdf-merge': 'merged', 'pdf-split': 'pages', 'pdf-rotate': 'rotated' };
  anchor.download = `ToolKnit-${names[tool]}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
