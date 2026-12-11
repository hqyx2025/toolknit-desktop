import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { preview } from 'vite';

const require = createRequire(process.env.TOOLKNIT_TEST_MODULES
  ? path.join(process.env.TOOLKNIT_TEST_MODULES, 'package.json') : import.meta.url);
const { chromium } = require('playwright');
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const server = await preview({ configFile: false, logLevel: 'error', build: { outDir: process.env.TOOLKNIT_TEST_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false } });
const browser = await chromium.launch({ headless: true, ...(process.env.TOOLKNIT_TEST_BROWSER
  ? { executablePath: process.env.TOOLKNIT_TEST_BROWSER } : process.platform === 'win32' ? { channel: 'msedge' } : {}) });
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
const report = { checks: [], errors: [], scope: 'Real app DOM with simulated Windows and macOS native replies.' };
const testRuns = path.resolve('tmp/test-runs');
await mkdir(testRuns, { recursive: true });
const output = await mkdtemp(path.join(testRuns, 'window-controls-browser-'));
try {
  for (const { theme, mac = false } of [{ theme: 'light' }, { theme: 'dark' }, { theme: 'light', mac: true }]) {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 920 },
      userAgent: mac ? 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    });
    let updateTagRequests = 0;
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === new URL(url).origin) return route.continue();
      if (mac && target.pathname.endsWith('/tags')) {
        updateTagRequests++;
        return route.fulfill({ body: '[{"name":"v999.0.0"}]', contentType: 'application/json' });
      }
      return route.fulfill({ body: '[]', contentType: 'application/json' });
    });
    await context.addInitScript(({ theme, mac, version }) => {
      localStorage.setItem('toolknit.theme.v3', theme);
      localStorage.setItem('toolknit-lang', 'zh');
      localStorage.setItem('toolknit_release_notice_acknowledged_version', version);
      if (mac) localStorage.setItem('toolknit.update-check.v2', JSON.stringify({ checkedAt: Date.now(),
        release: { version: '999.0.0', source: 'github', htmlUrl: 'https://toolknit.com/exe.html' } }));
      let id = 0, resizable = false;
      const callbacks = new Map(), listeners = new Map();
      window.__windowTest = { calls: [], visible: true, fail: false };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_, key) => listeners.delete(key) };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: fn => { callbacks.set(++id, fn); return id; }, unregisterCallback: key => callbacks.delete(key),
        invoke: async (command, args = {}) => {
          const state = window.__windowTest; state.calls.push(command);
          if (command === 'hide_main_window') {
            if (state.fail) throw Error('window:hide-failed');
            state.visible = false; return;
          }
          if (command === 'plugin:window|hide') throw Error('Unexpected cached hide path');
          if (command === 'plugin:event|listen') { listeners.set(++id, args); return id; }
          if (command === 'plugin:event|unlisten') return;
          if (command === 'plugin:window|set_resizable') { resizable = args.value; return; }
          if (command === 'plugin:window|is_resizable') return resizable;
          if (command === 'plugin:window|is_decorated') return mac;
          if (/plugin:window\|(?:is_maximized|is_fullscreen)/.test(command)) return false;
          if (command === 'plugin:window|current_monitor') return { scaleFactor: 1, size: { width: 1920, height: 1080 }, workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } } };
          if (command === 'plugin:app|version') return version;
          if (command === 'get_install_lang') return 'zh';
          if (/get_(?:output_root|default_output_root|documents_dir|download_dir)/.test(command)) return 'C:/TestOutput';
          if (command === 'get_autostart') return { supported: true, enabled: false };
          if (command === 'get_f12_devtools') return { supported: !mac, enabled: false };
          if (command === 'get_libreoffice_runtime_status') return { installed: false };
          if (command === 'clipboard_history') return { enabled: false, total: 0, items: [] };
          if (command === 'local_ocr') return { ready: false, installing: false };
          if (command === 'local_translation') return { ready: false, installing: false, progress: {}, targetLanguage: 'zh-Hans' };
          if (command === 'quick_screenshot') return { history: false, shortcut: 'Alt+Q' };
          if (command === 'shortcut_scopes') return {};
          if (command === 'screen_recording_hotkey' || command === 'launcher_settings') return { shortcut: null, registered: false };
          if (command === 'get_screen_picker_shortcut') return { value: null, registered: false };
          if (command.startsWith('list_')) return [];
          if (command.startsWith('is_') || command.startsWith('check_')) return false;
          return null;
        }
      };
    }, { theme, mac, version });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => report.errors.push(error.message));
    const settle = () => page.waitForFunction(() => {
      const veil = document.querySelector('[data-tk-page-transition-veil]');
      return !veil || getComputedStyle(veil).visibility === 'hidden';
    });
    await page.goto(url);
    await page.locator('#appStartupMask').waitFor({ state: 'hidden' });
    await page.waitForSelector('#homeToolGrid .tool-result-card'); await settle();
    if (mac) {
      const html = page.locator('html');
      assert.equal(await html.getAttribute('data-native-window-chrome'), '');
      assert.equal(await page.locator('body').evaluate(node => getComputedStyle(node).clipPath), 'none');
      assert.equal(await page.locator('.app > .home-v2-topbar [data-action="close"]').isVisible(), false);
      await page.locator('#homeV2Settings').click(); await settle();
      assert.equal(await page.locator('#settingsOverlay [data-action="close"]').isVisible(), false);
      assert.equal(await page.locator('#settingsOverlay .settings-v2-radius-grid').isVisible(), false);
      assert.equal(await page.locator('#windowResizeToggle').getAttribute('aria-pressed'), 'true');
      const updateStatus = page.locator('#versionUpdateStatus');
      assert.equal(await updateStatus.getAttribute('data-kind'), 'pending');
      assert.equal(await updateStatus.textContent(), `当前版本 ${version} · macOS 更新检查待开放`);
      const updateCheck = page.locator('#checkVersionUpdateBtn');
      const releasePage = page.locator('#openReleasePageBtn');
      assert.equal(await updateCheck.isVisible(), false);
      assert.equal(await releasePage.isVisible(), false);
      await updateCheck.evaluate(button => button.click());
      await releasePage.evaluate(button => button.click());
      assert.equal(await page.locator('#updateDialog').isVisible(), false);
      assert.equal(await page.evaluate(() => window.__windowTest.calls.includes('open_url')), false);
      await page.locator('#settingsOverlay [data-lang="en"]').click();
      await page.waitForFunction(() => document.getElementById('versionUpdateStatus').textContent.includes('macOS update checking pending'));
      assert.equal(await updateStatus.textContent(), `Current version ${version} · macOS update checking pending`);
      await page.locator('#settingsOverlay [data-lang="zh"]').click();
      await page.waitForFunction(() => document.getElementById('versionUpdateStatus').textContent.includes('macOS 更新检查待开放'));
      assert.equal(updateTagRequests, 0);
      report.checks.push('macOS update status in both languages with no Windows tag requests, dialog or download');
      await page.locator('#manageLibreOfficeRuntime').click();
      const officeManager = page.locator('#libreOfficeRuntimeOverlay');
      const retry = officeManager.getByRole('button', { name: '重新检测' });
      await retry.waitFor();
      assert.equal(await officeManager.locator('.transcription-source-row').isVisible(), false);
      const before = await page.evaluate(() => window.__windowTest.calls.filter(command => command === 'get_libreoffice_runtime_status').length);
      await retry.click();
      await page.waitForFunction(previous => window.__windowTest.calls.filter(command => command === 'get_libreoffice_runtime_status').length > previous, before);
      assert.equal(await page.evaluate(() => window.__windowTest.calls.includes('download_libreoffice_runtime')), false);
      await page.locator('#libreOfficeRuntimeClose').click();
      report.checks.push('macOS Office manager detects an existing install without offering the Windows download');
      await page.locator('#settingsBack').click(); await settle();
      await page.locator('[data-tool="pdf-text-markdown"]').first().evaluate(node => node.click());
      await page.waitForSelector('#pdfTextExtractOverlay.visible'); await settle();
      assert.equal(await page.locator('#pdfTextExtractOverlay [data-tool-window="close"]').isVisible(), false);
      assert.equal(await page.locator('[data-tauri-drag-region], [data-tk-window-drag-bound]').count(), 0);
      const overrides = await page.evaluate(() => window.__windowTest.calls.filter(command =>
        /set_decorations|set_shadow|set_window_corner_radius|start_dragging/.test(command)));
      assert.deepEqual(overrides, []);
      report.checks.push('macOS main: native frame, resize preference, settings and lazy tool controls and drag regions');
      await context.close();
      continue;
    }
    const closeAndRestore = async (name, selector, overlay) => {
      for (let iteration = 0; iteration < 3; iteration++) {
        const before = await page.evaluate(() => window.__windowTest.calls.filter(name => name === 'hide_main_window').length);
        await page.locator(selector).click();
        await page.waitForFunction(() => !window.__windowTest.visible);
        assert.equal(await page.evaluate(() => window.__windowTest.calls.filter(name => name === 'hide_main_window').length), before + 1);
        if (overlay) assert.equal(await page.locator(overlay).evaluate(node => node.classList.contains('visible') && !node.inert), true,
          'closing to tray must retain the current page');
        await page.evaluate(() => { window.__windowTest.visible = true; window.dispatchEvent(new Event('focus')); });
        await page.locator(selector).waitFor({ state: 'visible' });
      }
      report.checks.push(`${theme}: ${name}, single click and 3 restore/close cycles`);
    };
    await closeAndRestore('home', '.app > .home-v2-topbar [data-action="close"]');
    await page.locator('#homeV2Settings').click(); await settle();
    await closeAndRestore('settings', '#settingsOverlay [data-action="close"]', '#settingsOverlay');
    await page.locator('#settingsBack').click(); await settle();
    await page.waitForFunction(() => !document.querySelector('#settingsOverlay').classList.contains('visible'));
    await page.locator('[data-tool="pdf-merge"]').first().evaluate(node => node.click());
    await page.waitForSelector('#pdfMergeOverlay.visible'); await settle();
    await closeAndRestore('PDF tool', '#pdfMergeOverlay [data-action="close"]', '#pdfMergeOverlay');
    await context.close();
  }
  assert.deepEqual(report.errors, []);
  await writeFile(path.join(output, 'browser.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser.close(); await new Promise(resolve => server.httpServer.close(resolve));
}
