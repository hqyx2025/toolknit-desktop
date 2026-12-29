import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@toolknit-desktop': fileURLToPath(new URL('../toolknit-desktop/src', import.meta.url))
    },
    dedupe: ['pdf-lib']
  },
  server: {
    host: '0.0.0.0',
    port: 1421,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] }
  },
  build: { target: 'chrome109' }
});
