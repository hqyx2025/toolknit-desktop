import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { pdfjsAssets } from '../toolknit-desktop/scripts/lib/pdfjs-assets.mjs';

const require = createRequire(import.meta.url);

function ocrAssets() {
  const models = new Map(['eng', 'chi_sim'].map(language => [
    `assets/ocr/${language}.traineddata.gz`,
    require.resolve(`@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`)
  ]));
  return {
    name: 'toolknit-android-ocr-assets',
    generateBundle() {
      for (const [fileName, source] of models) this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const model = models.get(request.url?.slice(1));
        if (!model) return next();
        response.setHeader('Content-Type', 'application/octet-stream');
        response.end(readFileSync(model));
      });
    }
  };
}

export default defineConfig({
  plugins: [pdfjsAssets({ root: dirname(require.resolve('pdfjs-dist/package.json')), includeLicense: true }), ocrAssets()],
  resolve: {
    alias: {
      '@toolknit-desktop': fileURLToPath(new URL('../toolknit-desktop/src', import.meta.url)),
      '@transformers-wasm': dirname(require.resolve('@huggingface/transformers'))
    },
    dedupe: ['pdf-lib', 'fontkit', 'pdfjs-dist']
  },
  server: {
    host: '0.0.0.0',
    port: 1421,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] }
  },
  build: { target: 'chrome109' }
});
