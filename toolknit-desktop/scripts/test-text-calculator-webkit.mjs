import assert from 'node:assert/strict';
import { runWebKitToolAcceptance } from './lib/webkit-tool-acceptance.mjs';

const tests = {
  'text-stats': {
    overlayId: 'textStatsOverlay',
    close: '#textStatsBack',
    async run(page, tool) {
      await tool.locator('#textStatsInput').fill('AB 中文\n🧵');
      await page.waitForFunction(() => document.querySelector('#textStatsChars')?.textContent === '7');
      assert.equal(await tool.locator('#textStatsChineseChars').textContent(), '2');
      assert.equal(await tool.locator('#textStatsEnglishWords').textContent(), '1');
      assert.equal(await tool.locator('#textStatsLines').textContent(), '2');
      await tool.locator('#textStatsClearBtn').click();
      assert.equal(await tool.locator('#textStatsChars').textContent(), '0');
    }
  },
  'text-format': {
    overlayId: 'textFormatOverlay',
    close: '#textFormatBack',
    async run(_page, tool) {
      const input = tool.locator('#textFormatInput');
      const output = tool.locator('#textFormatOutput');
      await input.fill('ａｂ 中文\n\n🧵');
      await tool.locator('[data-action="toHalfWidth"]').click();
      assert.equal(await output.inputValue(), 'ab 中文\n\n🧵');
      await tool.locator('#textFormatUseAsInputBtn').click();
      await tool.locator('[data-action="removeEmptyLines"]').click();
      assert.equal(await output.inputValue(), 'ab 中文\n🧵');
    }
  },
  'bmi-calc': {
    overlayId: 'bmiCalcOverlay',
    close: '#bmiCalcBack',
    async run(_page, tool) {
      await tool.locator('#bmiCalcHeight').fill('175');
      await tool.locator('#bmiCalcWeight').fill('70');
      assert.equal(await tool.locator('#bmiValue').textContent(), '22.9');
      await tool.locator('#bmiCalcModeTabs [data-mode="advanced"]').click();
      assert.equal(await tool.locator('#bodyFatValue').textContent(), '--');
      await tool.locator('#bmiCalcGenderTabs [data-gender="male"]').click();
      await tool.locator('#bmiCalcWaist').fill('82');
      await tool.locator('#bmiCalcNeck').fill('37');
      assert.match(await tool.locator('#bodyFatValue').textContent(), /^\d+\.\d%$/);
      await tool.locator('#bmiCalcNeck').fill('');
      assert.equal(await tool.locator('#bodyFatValue').textContent(), '--');
    }
  },
  'timestamp-calc': {
    overlayId: 'tsCalcOverlay',
    close: '#tsCalcBack',
    timezoneId: 'America/Los_Angeles',
    async run(_page, tool) {
      const input = tool.locator('#tsCalcInput');
      const result = tool.locator('#tsCalcResultValue');
      const utc = '2024-03-10T10:30:00.000Z';
      const milliseconds = Date.parse(utc);
      await input.fill(String(milliseconds));
      assert.equal(await result.textContent(), '2024-03-10 03:30:00');
      await tool.locator('#tsCalcFormatTabs [data-fmt="iso"]').click();
      assert.equal(await result.textContent(), utc);
      await input.fill(String(milliseconds / 1000));
      assert.equal(await result.textContent(), utc);
      await input.fill('invalid');
      assert.equal(await result.textContent(), '--');
      await tool.locator('#tsCalcModeTabs [data-mode="date2ts"]').click();
      await tool.locator('#tsCalcDateInput').fill('2024-03-10T03:30');
      assert.equal(await result.textContent(), String(milliseconds / 1000));
    }
  },
  'mortgage-calc': {
    overlayId: 'mortgageCalcOverlay',
    close: '#mortgageCalcBack',
    async run(_page, tool) {
      await tool.locator('#mortgageCalcAmount').fill('12');
      await tool.locator('#mortgageCalcTerm').fill('1');
      await tool.locator('#mortgageCalcRate').fill('12');
      const calculate = tool.locator('#mortgageCalcBtn');
      const monthly = tool.locator('#mortgageCalcMonthlyValue');
      await calculate.click();
      assert.equal(await monthly.textContent(), '10,661.85');
      const equalPrincipal = tool.locator('#mortgageCalcMethodTabs [data-method="equalPrincipal"]');
      await equalPrincipal.press('Enter');
      assert.equal(await equalPrincipal.getAttribute('aria-pressed'), 'true');
      await calculate.click();
      assert.equal(await monthly.textContent(), '11,200.00 → 10,100.00');
      assert.equal(await tool.locator('#mortgageCalcScheduleBody .mortgage-calc-schedule-row').count(), 12);
    }
  },
  'interest-calc': {
    overlayId: 'interestCalcOverlay',
    close: '#interestCalcBack',
    async run(page, tool) {
      await tool.locator('#interestCalcModeTabs [data-mode="simple"]').click();
      await tool.locator('#interestCalcPrincipal').fill('10000');
      await tool.locator('#interestCalcRate').fill('5');
      await tool.locator('#interestCalcTerm').fill('1.5');
      await tool.locator('#interestCalcBtn').click();
      assert.equal(await tool.locator('#interestCalcTotalValue').textContent(), '10,750.00');
      assert.equal(await tool.locator('#interestCalcScheduleBody .mortgage-calc-schedule-row').count(), 2);
      const pendingDownload = page.waitForEvent('download');
      await tool.locator('#interestCalcExport').click();
      const download = await pendingDownload;
      assert.match(download.suggestedFilename(), /\.csv$/i);
      const chunks = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk);
      assert.match(Buffer.concat(chunks).toString('utf8'), /10750\.00/);
      await tool.locator('#interestCalcRate').fill('101');
      await tool.locator('#interestCalcBtn').click();
      assert.equal(await tool.locator('#interestCalcRate').getAttribute('aria-invalid'), 'true');
    }
  },
  'password-gen': {
    overlayId: 'passwordGenOverlay',
    close: '#passwordGenBack',
    async run(_page, tool) {
      await tool.locator('[data-strength="ultimate"]').click();
      await tool.locator('#passwordGenBtn').click();
      await tool.locator('#passwordGenResultContent').waitFor();
      const output = tool.locator('#passwordGenOutput');
      const password = await output.textContent();
      assert.equal(password.length, 24);
      for (const family of [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/]) assert.match(password, family);
      await tool.locator('#passwordGenClearBtn').click();
      assert.equal(await output.textContent(), '');
      assert.equal(await tool.locator('.password-gen-history-item').count(), 0);
    }
  },
  'typing-test': {
    overlayId: 'typingTestOverlay',
    close: '#typingTestBack',
    async run(page, tool) {
      await tool.locator('#typingTestLangOptions [data-value="en"]').click();
      await tool.locator('#typingTestStartBtn').click();
      const text = tool.locator('#typingTestText');
      const input = tool.locator('#typingTestInput');
      const target = await text.textContent();
      await input.focus();
      await page.keyboard.insertText(target[0]);
      assert.equal(await text.locator('.typing-test-char.correct').count(), 1);
      await page.keyboard.insertText(target[1] === 'x' ? 'z' : 'x');
      assert.equal(await text.locator('.typing-test-char.wrong').count(), 1);
      await page.keyboard.press('Backspace');
      await page.keyboard.insertText(target.slice(1));
      await tool.locator('#typingTestResult').waitFor();
      assert.equal(await tool.locator('#typingTestResultAccuracy').textContent(), '100%');
      await tool.locator('#typingTestBackBtn').click();
      await tool.locator('#typingTestLangOptions [data-value="zh"]').click();
      await tool.locator('#typingTestStartBtn').click();
      const first = (await text.textContent())[0];
      await input.evaluate((element, character) => {
        element.dispatchEvent(new CompositionEvent('compositionstart'));
        element.dispatchEvent(new CompositionEvent('compositionend', { data: character }));
      }, first);
      assert.equal(await text.locator('.typing-test-char.correct').count(), 1);
    }
  },
  'color-space-compare': {
    overlayId: 'colorSpaceCompareOverlay',
    close: '[data-csc-close]',
    async run(_page, tool) {
      const input = tool.locator('[data-role="hex-input"]');
      const hex = tool.locator('[data-role="hex"]');
      await input.fill('FF0080');
      await input.press('Enter');
      assert.equal(await hex.textContent(), '#FF0080');
      assert.equal(await tool.locator('.color-space-compare-section').count(), 8);
      assert.equal(await tool.locator('.color-space-compare-slider-row[data-space="rgb"][data-channel="r"] input').inputValue(), '255');
      await input.fill('ZZ0080');
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      assert.equal(await hex.textContent(), '#FF0080');
      await input.press('Escape');
      assert.equal(await input.inputValue(), 'FF0080');
    }
  }
};

await runWebKitToolAcceptance('text-calculator', tests);
