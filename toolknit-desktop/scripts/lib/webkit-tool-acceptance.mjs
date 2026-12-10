import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright';
import { createServer } from 'vite';

const project = fileURLToPath(new URL('../../', import.meta.url));

export async function runWebKitToolAcceptance(group, tests) {
  const runs = path.join(project, 'tmp', 'test-runs');
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(path.join(runs, `${group}-webkit-`));
  const report = { engine: 'Playwright WebKit', host: process.platform, evidence: output, tools: {} };
  const server = await createServer({
    root: project,
    cacheDir: path.join(output, 'vite-cache'),
    server: { host: '127.0.0.1', port: 0, open: false },
    logLevel: 'error'
  });
  let browser;
  try {
    await server.listen();
    browser = await webkit.launch({ headless: true });
    report.browserVersion = browser.version();
    for (const [id, test] of Object.entries(tests)) {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
        timezoneId: test.timezoneId
      });
      page.setDefaultTimeout(12000);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      try {
        await page.addInitScript(() => {
          localStorage.setItem('toolknit-lang', 'zh');
          localStorage.setItem('toolknit.recording-mode.prompt-dismissed.v1', 'true');
        });
        await page.goto(server.resolvedUrls.local[0]);
        await page.waitForFunction(
          () => !document.getElementById('appStartupMask') && !document.querySelector('.app')?.inert,
          undefined,
          { timeout: 20000 }
        );
        const title = await page.locator(`.audio-list-item[data-tool="${id}"] .audio-list-title`).textContent();
        await page.locator('#homeToolSearch').fill(title.trim());
        await page.locator(`[data-home-tool="${id}"]`).click();
        const overlay = page.locator(`#${test.overlayId}`);
        await overlay.waitFor();
        await test.run(page, overlay);
        await overlay.locator(test.close).click();
        await overlay.waitFor({ state: 'hidden' });
        assert.deepEqual(pageErrors, []);
        report.tools[id] = { passed: true };
        console.log(`PASS ${id}`);
      } catch (error) {
        report.tools[id] = { passed: false, error: error.message, stack: error.stack, pageErrors };
        await page.screenshot({ path: path.join(output, `${id}.png`) }).catch(() => {});
        console.error(`FAIL ${id}\n${error.message}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser?.close();
    await server.close();
    await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }

  console.log(`WebKit report: ${path.join(output, 'report.json')}`);
  const failed = Object.keys(tests).filter(id => !report.tools[id]?.passed);
  assert.deepEqual(failed, [], `WebKit tool failures. Evidence in ${output}`);
}
