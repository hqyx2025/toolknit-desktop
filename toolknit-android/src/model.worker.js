import { env, pipeline, RawImage } from '@huggingface/transformers';
import wasm from '@transformers-wasm/ort-wasm-simd-threaded.jsep.wasm?url';
import module from '@transformers-wasm/ort-wasm-simd-threaded.jsep.mjs?url';
import { assetUrl, modelInfo, openModelCache } from './local-models.js';

const absolute = path => new URL(path, self.location.href).href;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;
env.backends.onnx.wasm.wasmPaths = { wasm: absolute(wasm), mjs: absolute(module) };
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = './assets/model-cache/';
env.useBrowserCache = false;
env.useCustomCache = true;

async function segmentObjects(model, cache, input) {
  const runtime = await import('onnxruntime-web/webgpu');
  runtime.env.wasm.numThreads = 1;
  runtime.env.wasm.proxy = false;
  runtime.env.wasm.wasmPaths = env.backends.onnx.wasm.wasmPaths;
  const response = await cache.match(assetUrl(model, model.weights[0][0]));
  const session = await runtime.InferenceSession.create(await response.arrayBuffer(), { executionProviders: ['wasm'] });
  try {
    const side = 320;
    const original = new OffscreenCanvas(input.width, input.height);
    const originalContext = original.getContext('2d');
    originalContext.putImageData(new ImageData(new Uint8ClampedArray(input.rgba), input.width, input.height), 0, 0);
    const reduced = new OffscreenCanvas(side, side);
    const context = reduced.getContext('2d', { willReadFrequently: true });
    context.drawImage(original, 0, 0, side, side);
    const rgba = context.getImageData(0, 0, side, side).data;
    const plane = side * side;
    const data = new Float32Array(3 * plane);
    const mean = [.485, .456, .406];
    const sd = [.229, .224, .225];
    for (let channel = 0; channel < 3; channel++) {
      for (let index = 0; index < plane; index++) data[channel * plane + index] = (rgba[index * 4 + channel] / 255 - mean[channel]) / sd[channel];
    }
    const result = await session.run({ [session.inputNames[0]]: new runtime.Tensor('float32', data, [1, 3, side, side]) });
    const mask = result[session.outputNames[0]].data;
    if (mask.length !== plane) throw new Error('物品模型输出尺寸不匹配');
    let min = Infinity;
    let max = -Infinity;
    for (const value of mask) { min = Math.min(min, value); max = Math.max(max, value); }
    const pixels = context.createImageData(side, side);
    for (let index = 0; index < plane; index++) pixels.data[index * 4 + 3] = max > min ? (mask[index] - min) * 255 / (max - min) : 255;
    context.putImageData(pixels, 0, 0);
    originalContext.globalCompositeOperation = 'destination-in';
    originalContext.drawImage(reduced, 0, 0, input.width, input.height);
    return { rgba: originalContext.getImageData(0, 0, input.width, input.height).data, width: input.width, height: input.height };
  } finally { await session.release(); }
}

self.onmessage = async ({ data: { id, input, extra } }) => {
  let engine;
  try {
    const model = modelInfo(id);
    const cache = await openModelCache(id);
    if (id === 'objects') {
      self.postMessage({ progress: 20 });
      self.postMessage({ result: await segmentObjects(model, cache, input) });
      return;
    }
    env.customCache = { match: url => cache.match(url), put: () => Promise.resolve() };
    const task = id === 'speech' ? 'automatic-speech-recognition'
      : id === 'portrait' ? 'background-removal' : 'translation';
    const progress = value => self.postMessage({ progress: value });
    progress(5);
    engine = await pipeline(task, model.repo, {
      device: 'wasm', dtype: model.dtype, revision: model.revision, local_files_only: true,
      progress_callback: event => { if (event.status === 'ready') progress(28); }
    });
    let result;
    if (id === 'speech') {
      result = await engine(input, { language: extra.language || undefined,
        task: 'transcribe', return_timestamps: true, chunk_length_s: 25, stride_length_s: 4,
        max_new_tokens: 320 });
    } else if (id === 'portrait') {
      const image = new RawImage(new Uint8ClampedArray(input.rgba), input.width, input.height, 4);
      const [output] = await engine(image);
      result = { rgba: output.data, width: output.width, height: output.height };
    } else {
      const pieces = String(input).split(/(?<=[。！？.!?])\s*|\n+/u).flatMap(line => {
        const chars = Array.from(line);
        return Array.from({ length: Math.ceil(chars.length / 180) }, (_, index) => chars.slice(index * 180, (index + 1) * 180).join(''));
      }).filter(text => text.trim());
      const parts = [];
      for (const [index, piece] of pieces.entries()) {
        const [translated] = await engine(piece, { max_new_tokens: 256 });
        parts.push(translated.translation_text);
        progress(30 + (index + 1) / pieces.length * 66);
      }
      result = parts.join('\n');
    }
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  } finally {
    await engine?.dispose().catch(() => {});
  }
};
