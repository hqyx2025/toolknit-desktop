import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const output = path.resolve('tmp/test-runs', `recording-review-${Date.now()}`);
await mkdir(output, { recursive: true });
const server = await createServer({ configFile: false, logLevel: 'error', cacheDir: path.join(output, 'vite-cache'),
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } });
await server.listen();
const browser = await chromium.launch({ headless: true,
  ...(process.env.TOOLKNIT_TEST_BROWSER ? { executablePath: process.env.TOOLKNIT_TEST_BROWSER } : {}) });
const results = [];
const errors = [];

async function fixture(lang = 'zh') {
  const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/review-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body></body></html>' }));
  await page.goto(server.resolvedUrls.local[0] + 'review-fixture');
  await page.evaluate(async lang => {
    const [{ default: template }, { createRecordingReview }, { createLifecycleScope }, { default: locale }] = await Promise.all([
      import('/src/features/screen-recording/template.js'), import('/src/features/screen-recording/review.js'),
      import('/src/app/tool-lifecycle.js'), import(`/src/locales/${lang}.json?import`)
    ]);
    await import('/src/styles/index.css');
    await import('/src/features/screen-recording/screen-recording.css');
    document.body.innerHTML = template;
    const overlay = document.querySelector('#screenRecordingOverlay');
    overlay.inert = false;
    overlay.classList.add('visible');
    overlay.setAttribute('aria-hidden', 'false');
    const q = window.q = key => document.querySelector(`[data-rec-${key}]`);
    // Control metadata and IPC timing independently of codecs and installed runtimes.
    q('video').load = () => {};
    q('video').pause = () => {};
    Object.defineProperty(q('video'), 'duration', { get: () => 5 });
    Object.defineProperty(q('video'), 'src', { get: () => '', set() {} });
    const pending = new Map();
    window.qa = { calls: [], dialogs: [], gates: [], available: true, saved: 0, holds: [] };
    const hold = async (key, value) => {
      if (!qa.holds.includes(key)) return value;
      return new Promise((resolve, reject) => pending.set(key, { resolve, reject }));
    };
    qa.release = (key, value, reject = false) => {
      const deferred = pending.get(key);
      if (!deferred) throw Error(`No pending operation: ${key}`);
      pending.delete(key);
      qa.holds = qa.holds.filter(item => item !== key);
      deferred[reject ? 'reject' : 'resolve'](value);
    };
    qa.pending = key => pending.has(key);
    window.__TAURI_INTERNALS__ = {
      convertFileSrc: () => '',
      invoke: async (command, args) => {
        if (command !== 'plugin:dialog|save') throw Error(command);
        qa.dialogs.push(args);
        return hold('saveDialog', 'C:/Videos/output.mp4');
      }
    };
    const scope = qa.scope = createLifecycleScope();
    const tr = key => locale.home.screenRecording[key] ?? key;
    overlay.querySelectorAll('[data-i18n]').forEach(node => {
      node.textContent = node.dataset.i18n.split('.').reduce((value, key) => value?.[key], locale) ?? '';
    });
    const clock = ms => new Date(ms).toISOString().slice(11, 19);
    qa.review = createRecordingReview({ find: q, scope, tr, clock,
      ensureFfmpegAvailable: () => hold('dependency', qa.available),
      showDependencyGate: options => qa.gates.push(options),
      openLazyTool: async () => ({ raw: { openRecording() {} } }),
      onSaved: () => { qa.saved++; },
      async call(action, fields) {
        qa.calls.push({ action, ...fields });
        if (action === 'previewHistory' || action === 'previewSaved') {
          return hold('preview', { id: fields?.id ?? null, path: `C:/Videos/clip-${fields?.id ?? 'saved'}.mp4`, markers: [1000], chapters: [] });
        }
        if (action === 'defaultVideoPath') return hold('defaultPath', 'C:/Videos/output.mp4');
        if (action === 'playHistory') return hold('player', null);
        if (action === 'estimateTargetSize') return hold('estimate', { quality: 'targetQualityStandard', estimatedBytes: 80000000 });
        if (action === 'exportTargetSize') return hold('export', { bytes: 80000000 });
        return null;
      }
    });
    qa.open = async id => { await qa.review.open(id); q('video').dispatchEvent(new Event('loadedmetadata')); };
    await qa.open(1);
  }, lang);
  return page;
}

const cases = [
  ['chapter dependency check cannot open a dialog after switching recordings', async page => {
    await page.evaluate(() => qa.holds.push('dependency'));
    await page.locator('[data-rec-chapter-export]').click();
    await page.waitForFunction(() => qa.pending('dependency'));
    await page.evaluate(async () => { await qa.open(2); qa.release('dependency', true); });
    await page.waitForFunction(() => !q('estimate-target').disabled);
    assert.equal(await page.evaluate(() => qa.dialogs.length), 0);
  }],
  ['trim dependency check cannot open a dialog after closing the review', async page => {
    await page.evaluate(() => qa.holds.push('dependency'));
    await page.locator('[data-rec-trim]').click();
    await page.waitForFunction(() => qa.pending('dependency'));
    await page.evaluate(() => { qa.review.close(); qa.release('dependency', true); });
    await page.waitForFunction(() => q('trim').disabled);
    // Flush the asynchronous dialog module and default path calls.
    await page.evaluate(async () => { await import('/src/platform/tauri-runtime.js').then(module => module.loadTauriDialog()); });
    assert.equal(await page.evaluate(() => qa.dialogs.length), 0);
    assert.equal(await page.evaluate(() => qa.calls.some(call => call.action === 'defaultVideoPath')), false);
  }],
  ['stale dependency retry cannot export a different recording', async page => {
    await page.evaluate(() => qa.available = false);
    await page.locator('[data-rec-chapter-export]').click();
    await page.waitForFunction(() => qa.gates.length === 1 && !q('estimate-target').disabled);
    await page.evaluate(async () => { await qa.open(2); qa.available = true; await qa.gates[0].openFn(); });
    assert.equal(await page.evaluate(() => qa.calls.some(call => call.action === 'exportChapters')), false);
    assert.equal(await page.evaluate(() => qa.dialogs.length), 0);
  }],
  ['late default path cannot open an export dialog in a new review', async page => {
    await page.evaluate(() => qa.holds.push('defaultPath'));
    await page.locator('[data-rec-chapter-export]').click();
    await page.waitForFunction(() => qa.pending('defaultPath'));
    await page.evaluate(async () => { await qa.open(2); qa.release('defaultPath', 'C:/Videos/output.mp4'); });
    await page.waitForFunction(() => !q('estimate-target').disabled);
    assert.equal(await page.evaluate(() => qa.dialogs.length), 0);
  }],
  ['old player failure cannot replace the new review message', async page => {
    await page.evaluate(() => { qa.holds.push('player'); q('video').dispatchEvent(new Event('error')); });
    await page.locator('[data-rec-open-player]').click();
    await page.waitForFunction(() => qa.pending('player'));
    await page.evaluate(async () => { await qa.open(2); qa.release('player', 'playFailed', true); });
    await page.evaluate(() => Promise.resolve());
    assert.equal(await page.locator('[data-rec-review-message]').textContent(), '');
  }],
  ['trim identifies the previewed file even without history metadata', async page => {
    await page.evaluate(() => qa.open(null));
    await page.locator('[data-rec-trim]').click();
    await page.waitForFunction(() => qa.calls.some(call => call.action === 'trim'));
    assert.equal(await page.evaluate(() => qa.calls.find(call => call.action === 'trim').inputPath), 'C:/Videos/clip-saved.mp4');
  }],
  ['valid estimate, export and chapter save still work', async page => {
    await page.locator('[data-rec-estimate-target]').click();
    await page.waitForFunction(() => !q('export-target').disabled);
    await page.locator('[data-rec-export-target]').click();
    await page.waitForFunction(() => qa.saved === 1);
    await page.locator('[data-rec-chapter-save]').click();
    await page.waitForFunction(() => qa.calls.some(call => call.action === 'saveChapterTitles'));
    assert.equal(await page.evaluate(() => qa.calls.find(call => call.action === 'exportTargetSize').inputPath), 'C:/Videos/clip-1.mp4');
  }],
  ['dependency retry still exports the original recording when its review stays open', async page => {
    await page.evaluate(() => qa.available = false);
    await page.locator('[data-rec-chapter-export]').click();
    await page.waitForFunction(() => qa.gates.length === 1 && !q('estimate-target').disabled);
    await page.evaluate(async () => { qa.available = true; await qa.gates[0].openFn(); });
    assert.equal(await page.evaluate(() => qa.calls.find(call => call.action === 'exportChapters').inputPath), 'C:/Videos/clip-1.mp4');
    assert.equal(await page.evaluate(() => qa.saved), 1);
  }],
  ['closing the review lets a submitted export finish', async page => {
    await page.evaluate(() => qa.holds.push('export'));
    await page.locator('[data-rec-estimate-target]').click();
    await page.waitForFunction(() => !q('export-target').disabled);
    await page.locator('[data-rec-export-target]').click();
    await page.waitForFunction(() => qa.pending('export'));
    await page.evaluate(() => qa.review.close());
    assert.equal(await page.locator('[data-rec-review-panel]').isHidden(), true);
    assert.equal(await page.evaluate(() => qa.pending('export')), true);
    await page.evaluate(() => qa.release('export', { bytes: 80000000 }));
    await page.waitForFunction(() => qa.saved === 1);
    assert.equal(await page.locator('[data-rec-review-panel]').isHidden(), true);
  }],
  ['closing the review while the save dialog is open cannot start an export', async page => {
    await page.evaluate(() => qa.holds.push('saveDialog'));
    await page.locator('[data-rec-trim]').click();
    await page.waitForFunction(() => qa.pending('saveDialog'));
    await page.evaluate(async () => { await qa.open(2); qa.release('saveDialog', 'C:/Videos/output.mp4'); });
    await page.waitForFunction(() => !q('estimate-target').disabled);
    assert.equal(await page.evaluate(() => qa.calls.some(call => call.action === 'trim')), false);
  }],
  ['disposal releases media and prevents a late preview from reopening', async page => {
    await page.evaluate(() => { qa.holds.push('preview'); qa.opening = qa.review.open(2); });
    await page.waitForFunction(() => qa.pending('preview'));
    await page.evaluate(async () => {
      qa.scope.dispose();
      qa.release('preview', { id: 2, path: 'C:/Videos/clip-2.mp4', markers: [] });
      await qa.opening;
    });
    assert.equal(await page.locator('[data-rec-review-panel]').isHidden(), true);
    assert.equal(await page.locator('[data-rec-video]').getAttribute('src'), null);
  }],
  ['target export cannot open a delayed dialog after switching recordings', async page => {
    await page.locator('[data-rec-estimate-target]').click();
    await page.waitForFunction(() => !q('export-target').disabled);
    await page.evaluate(() => qa.holds.push('defaultPath'));
    await page.locator('[data-rec-export-target]').click();
    await page.waitForFunction(() => qa.pending('defaultPath'));
    await page.evaluate(async () => { await qa.open(2); qa.release('defaultPath', 'C:/Videos/output.mp4'); });
    await page.waitForFunction(() => !q('estimate-target').disabled);
    assert.equal(await page.evaluate(() => qa.dialogs.length), 0);
  }]
];

try {
  for (const lang of ['zh', 'en']) {
    for (const [name, run] of cases) {
      const page = await fixture(lang);
      try { await run(page); results.push({ lang, name, passed: true }); }
      catch (error) { results.push({ lang, name, passed: false, error: error.message }); }
      await page.close();
    }
  }
  for (const [lang, theme, width] of [['zh', 'light', 1024], ['en', 'dark', 700]]) {
    const page = await fixture(lang);
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async theme => {
      const { applyTheme } = await import('/src/app/theme-palette.js');
      applyTheme(document.documentElement, { mode: theme, preset: 'neutral' });
    }, theme);
    assert.equal(await page.locator('[data-rec-review-panel]').evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), true, 'review fits the viewport');
    await page.locator('[data-rec-review-panel]').screenshot({ path: path.join(output, `${lang}-${theme}-${width}.png`) });
    await page.close();
  }
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  for (const result of results) console.log(`${result.passed ? 'PASS' : 'FAIL'} ${result.lang}: ${result.name}${result.error ? ': ' + result.error : ''}`);
  console.log(`Evidence: ${output}`);
  assert.deepEqual(errors, [], 'no browser exceptions');
  assert.equal(results.filter(result => !result.passed).length, 0, 'recording review regressions');
} finally {
  await browser.close();
  await server.close();
}
