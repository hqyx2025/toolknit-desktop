import assert from 'node:assert/strict';
import { runWebKitToolAcceptance } from './lib/webkit-tool-acceptance.mjs';

const inputSelector = '#developerToolboxOverlay [data-dev-input]';
const outputSelector = '#developerToolboxOverlay [data-dev-output]';
const errorSelector = '#developerToolboxOverlay [data-dev-status].is-error';

async function expectOutput(page, expected) {
  await page.waitForFunction(({ selector, value }) => document.querySelector(selector)?.value === value, {
    selector: outputSelector,
    value: expected
  });
}

async function expectInputError(page, input, expected) {
  await page.locator(inputSelector).fill(input);
  await page.locator(errorSelector).waitFor();
  assert.match(await page.locator(errorSelector).textContent(), expected);
  assert.equal(await page.locator(outputSelector).inputValue(), '');
}

const tests = {
  async 'json-tools'(page, tool) {
    await page.locator(inputSelector).fill('{"b":2,"a":["中文",true]}');
    await expectOutput(page, '{\n  "b": 2,\n  "a": [\n    "中文",\n    true\n  ]\n}');
    await tool.locator('[data-json-indent-trigger]').click();
    await tool.locator('[data-json-indent-option="0"]').click();
    await expectOutput(page, '{"b":2,"a":["中文",true]}');
    await expectInputError(page, '{"a":', /JSON/);
  },
  async 'xml-tools'(page, tool) {
    await page.locator(inputSelector).fill('<x:r xmlns:x="urn:toolknit"><x:a>中文</x:a></x:r>');
    await expectOutput(page, '<x:r xmlns:x="urn:toolknit">\n  <x:a>中文</x:a>\n</x:r>');
    await tool.locator('[data-json-indent-trigger]').click();
    await tool.locator('[data-json-indent-option="0"]').click();
    await expectOutput(page, '<x:r xmlns:x="urn:toolknit"><x:a>中文</x:a></x:r>');
    await expectInputError(page, '<r><a></r>', /XML/);
  },
  async base64(page, tool) {
    const value = 'ToolKnit 中文 🧵';
    const encoded = Buffer.from(value).toString('base64');
    await page.locator(inputSelector).fill(value);
    await expectOutput(page, encoded);
    await tool.locator('[data-codec-direction="decode"]').click();
    await page.locator(inputSelector).fill(encoded);
    await expectOutput(page, value);
    await expectInputError(page, '@@@', /Base64/);
  },
  async 'url-codec'(page, tool) {
    const value = 'a & b/中文';
    const encoded = 'a%20%26%20b%2F%E4%B8%AD%E6%96%87';
    await page.locator(inputSelector).fill(value);
    await expectOutput(page, encoded);
    await tool.locator('[data-codec-direction="decode"]').click();
    await page.locator(inputSelector).fill(encoded);
    await expectOutput(page, value);
    await expectInputError(page, '%ZZ', /URL/);
  },
  async uuid(page, tool) {
    await tool.locator('[data-uuid-count]').fill('3');
    await tool.locator('[data-uuid-generate]').click();
    const lines = (await page.locator(outputSelector).inputValue()).split('\n');
    assert.equal(lines.length, 3);
    assert.equal(new Set(lines).size, 3);
    for (const uuid of lines) {
      assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    }
    await tool.locator('[data-dev-clear]').click();
    await expectOutput(page, '');
  },
  async jwt(page, tool) {
    const header = { alg: 'none', typ: 'JWT' };
    const payload = { sub: 'toolknit', name: '中文' };
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    await page.locator(inputSelector).fill(`${encode(header)}.${encode(payload)}.`);
    await tool.locator('[data-dev-status]').filter({ hasText: '已解析，未验证签名' }).waitFor();
    assert.deepEqual(JSON.parse(await tool.locator('[data-jwt-header]').textContent()), header);
    assert.deepEqual(JSON.parse(await tool.locator('[data-jwt-payload]').textContent()), payload);
    await page.locator(inputSelector).fill('invalid');
    await page.locator(errorSelector).waitFor();
    assert.equal(await tool.locator('[data-jwt-header]').textContent(), '无法解析');
    assert.match(await tool.locator('[data-jwt-payload]').textContent(), /JWT/);
  }
};

const cases = Object.fromEntries(Object.entries(tests).map(([id, run]) => [id, {
  overlayId: 'developerToolboxOverlay',
  close: '[data-dev-close]',
  async run(page, overlay) {
    const tool = overlay.locator(`[data-developer-tool="${id}"]`);
    await tool.waitFor();
    await run(page, tool);
  }
}]));

await runWebKitToolAcceptance('developer-toolbox', cases);
