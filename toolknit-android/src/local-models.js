const registry = {
  speech: {
    repo: 'onnx-community/whisper-tiny', revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7', dtype: 'q8',
    files: ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json'],
    weights: [
      ['onnx/encoder_model_quantized.onnx', 10124990, '2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19'],
      ['onnx/decoder_model_merged_quantized.onnx', 30719241, '25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3']
    ]
  },
  portrait: {
    repo: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12', dtype: 'fp32',
    files: ['config.json', 'preprocessor_config.json'],
    weights: [['onnx/model.onnx', 25888640, '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9']]
  },
  objects: {
    repo: 'nfa04/u2netp-onnx', revision: '8e72726f035efc3d1918c96b020d536f2b69ba0c',
    files: [],
    weights: [['u2netp.onnx', 4574861, '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8']]
  },
  'zh-en': {
    repo: 'Xenova/opus-mt-zh-en', revision: '39d480d52a9ea3065a1f117adfe4dbc55de10e6f', dtype: 'q8',
    files: ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json'],
    weights: [
      ['onnx/encoder_model_quantized.onnx', 52899742, '84d5e171b626bc8b6b220d022ac58696e9528c25deeacca62b5cbf4364547a99'],
      ['onnx/decoder_model_merged_quantized.onnx', 60212804, 'c6b7f04ff1ba0fbd1bf6852599b4c0cad6fe512d57cd887f44ef36cf705424cb']
    ]
  },
  'en-zh': {
    repo: 'Xenova/opus-mt-en-zh', revision: '046f55aec303cdee3e0318604406d4df20f1e8ea', dtype: 'q8',
    files: ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json'],
    weights: [
      ['onnx/encoder_model_quantized.onnx', 52899742, 'd3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee'],
      ['onnx/decoder_model_merged_quantized.onnx', 60212804, '023be4f841f4c47cd65fffcbaa81c0d99d7f7e0138f7ba0e03fa220a4e688aff']
    ]
  }
};

function modelCacheName(id) {
  return `toolknit-model-${id}-${registry[id].revision}`;
}

export function assetUrl(model, file) {
  return `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file}`;
}

function assets(model) {
  return [...model.files.map(file => [file, null, null]), ...model.weights];
}

export function modelInfo(id) {
  return registry[id];
}

export function openModelCache(id) {
  return caches.open(modelCacheName(id));
}

export async function hasModel(id) {
  const model = registry[id];
  if (!model || typeof caches === 'undefined' || !await caches.has(modelCacheName(id))) return false;
  const cache = await openModelCache(id);
  const items = await cache.keys();
  const urls = new Set(items.map(item => item.url));
  return assets(model).every(([file]) => urls.has(assetUrl(model, file)));
}

export async function removeModel(id) {
  return caches.delete(modelCacheName(id));
}

export async function installModel(id, signal, progress) {
  const model = registry[id];
  if (!model) throw new Error('找不到模型');
  const cache = await openModelCache(id);
  const total = model.weights.reduce((sum, [, size]) => sum + size, 0);
  const storage = await navigator.storage?.estimate?.();
  if (storage?.quota && storage.quota - storage.usage < total * 1.1 && !await hasModel(id)) {
    throw new Error('用于模型的本地存储空间不足');
  }
  let complete = 0;
  for (const [file, size, sha] of assets(model)) {
    signal.throwIfAborted();
    const url = assetUrl(model, file);
    if (await cache.match(url)) { complete += size || 0; continue; }
    const response = await fetch(url, { signal, credentials: 'omit', cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}）`);
    const reader = response.body.getReader();
    const limit = size || (file === 'tokenizer.json' ? 10 : 1) * 1024 * 1024;
    const buffer = new Uint8Array(limit);
    let offset = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (offset + part.value.length > limit) throw new Error('模型文件超出预期大小');
        buffer.set(part.value, offset);
        offset += part.value.length;
        progress((complete + (size ? offset : 0)) / total * 100);
      }
    } finally { await reader.cancel().catch(() => {}); }
    signal.throwIfAborted();
    const bytes = buffer.subarray(0, offset);
    if (sha) {
      if (offset !== size) throw new Error('模型文件大小不一致');
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      if (actual !== sha) throw new Error('模型文件校验失败');
    } else JSON.parse(new TextDecoder().decode(bytes));
    await cache.put(url, new Response(bytes, { headers: { 'Content-Length': String(offset) } }));
    complete += size || 0;
  }
  progress(100);
}

export async function runLocalModel(id, input, signal, progress = () => {}, extra = {}) {
  if (!await hasModel(id)) throw new Error('请先安装离线模型');
  signal.throwIfAborted();
  const worker = new Worker(new URL('./model.worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      const finish = (result, error) => {
        signal.removeEventListener('abort', abort);
        if (error) reject(new Error(error));
        else resolve(result);
      };
      worker.onerror = () => finish(null, '模型引擎无法启动');
      worker.onmessage = ({ data }) => {
        if (data.progress !== undefined) progress(data.progress);
        else finish(data.result, data.error);
      };
      worker.postMessage({ id, input, extra });
    });
  } finally { worker.terminate(); }
}
