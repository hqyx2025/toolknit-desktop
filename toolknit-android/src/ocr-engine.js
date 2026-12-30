import { createWorker, OEM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

function recognitionBox(item) {
  const { x0, y0, x1, y1 } = item.bbox;
  return { text: item.text.trim(), x: x0, y: y0, width: x1 - x0, height: y1 - y0, confidence: item.confidence };
}

const absolute = path => new URL(path, location.href).href;

export async function withOcr(language, signal, progress, run) {
  const lang = language === 'eng' ? 'eng' : 'chi_sim+eng';
  signal.throwIfAborted();
  let worker;
  const abort = () => { void worker?.terminate(); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    worker = await createWorker(lang, OEM.LSTM_ONLY, {
      workerPath: absolute(workerPath),
      corePath: absolute(corePath),
      langPath: absolute('./assets/ocr'),
      workerBlobURL: false,
      cacheMethod: 'none',
      logger: event => progress(event.status === 'recognizing text' ? 35 + event.progress * 50 : 10 + event.progress * 20),
      errorHandler: () => {}
    });
    signal.throwIfAborted();
    return await run({
      async ensure() { signal.throwIfAborted(); },
      async recognize(source) {
        signal.throwIfAborted();
        // Tesseract's terminate() releases its worker without settling a running recognition.
        const result = await new Promise((resolve, reject) => {
          const cancel = () => reject(signal.reason);
          signal.addEventListener('abort', cancel, { once: true });
          worker.recognize(source, {}, { text: true, blocks: true })
            .then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
        });
        signal.throwIfAborted();
        const lines = (result.data.blocks || []).flatMap(block => (block.paragraphs || [])
          .flatMap(paragraph => paragraph.lines.map(line => ({
            ...recognitionBox(line), words: line.words.map(recognitionBox)
          }))));
        if (typeof source === 'string') {
          const bytes = Uint8Array.from(atob(source.split(',')[1].slice(0, 32)), char => char.charCodeAt(0));
          const header = new DataView(bytes.buffer);
          return { text: result.data.text.trim(), lines, width: header.getUint32(16), height: header.getUint32(20) };
        }
        return { text: result.data.text.trim(), lines, width: source.width, height: source.height };
      }
    });
  } finally {
    signal.removeEventListener('abort', abort);
    await worker?.terminate();
  }
}
