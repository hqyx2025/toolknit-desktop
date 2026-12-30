import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { pdfjsAssets } from '../toolknit-desktop/scripts/lib/pdfjs-assets.mjs';

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [pdfjsAssets({ root: dirname(require.resolve('pdfjs-dist/package.json')), includeLicense: true })],
  resolve: {
    alias: {
      '@toolknit-desktop': fileURLToPath(new URL('../toolknit-desktop/src', import.meta.url))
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
