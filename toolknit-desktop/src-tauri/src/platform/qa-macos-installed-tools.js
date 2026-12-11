async ({ runId, reportDirectory }) => {
  const source = location.href;
  if (window !== window.top || !/^tauri:\/\/localhost(?:\/|\/index\.html)?$/.test(source)) return;
  const started = Symbol.for('toolknit.qa-macos-installed-tools');
  if (window[started]) return;
  window[started] = true;

  const report = { runId, source, userAgent: navigator.userAgent, tools: {}, smokeTools: {}, complete: false };
  const overlaySelector = '#developerToolboxOverlay';
  const input = '[data-dev-input]';
  const output = '[data-dev-output]';
  const status = '[data-dev-status]';
  const query = selector => document.querySelector(selector);
  const tool = selector => query(`${overlaySelector} ${selector}`);
  const visible = element => Boolean(element?.getClientRects().length && getComputedStyle(element).visibility === 'visible');

  async function waitFor(check, description, timeout = 4000) {
    const deadline = performance.now() + timeout;
    do {
      const result = check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (performance.now() < deadline);
    if (description === 'the desktop home page') {
      const app = query('.app');
      const mask = query('#appStartupMask');
      throw new Error(`Timed out waiting for ${description}: ${JSON.stringify({
        readyState: document.readyState,
        appFound: Boolean(app),
        appInert: app?.inert,
        startup: document.documentElement.dataset.tkStartup ?? null,
        startupMaskPresent: Boolean(mask),
        startupMaskVisible: visible(mask),
        searchFound: Boolean(query(searchSelector)),
        searchVisible: visible(query(searchSelector)),
        bodyText: document.body.innerText.slice(0, 400)
      })}`);
    }
    throw new Error(`Timed out waiting for ${description}`);
  }

  function setValue(element, value) {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function expect(condition, description) {
    if (!condition) throw new Error(description);
  }

  async function persistReport() {
    try {
      await window.__TAURI_INTERNALS__.invoke('write_file_bytes', {
        path: `${reportDirectory}/native-report.json`,
        bytes: Array.from(new TextEncoder().encode(JSON.stringify(report, null, 2)))
      });
    } catch (error) {
      console.error('Could not update the installed macOS tools acceptance report.', error);
    }
  }

  async function clickTool(selector) {
    const control = await waitFor(() => visible(tool(selector)) && tool(selector), selector);
    control.click();
  }

  async function expectOutput(expected) {
    try {
      await waitFor(() => tool(output)?.value === expected, 'the expected output');
    } catch {
      throw new Error(`Expected output ${JSON.stringify(expected)}, received ${JSON.stringify(tool(output)?.value)}`);
    }
  }

  async function expectInvalid(value, message) {
    setValue(tool(input), value);
    const error = await waitFor(() => tool(`${status}.is-error`), 'the validation error');
    expect(message.test(error.textContent), `Unexpected validation error: ${error.textContent}`);
    expect(tool(output).value === '', 'Invalid input left a previous result visible');
  }

  async function checkFormatting(sample, formatted, invalid, message) {
    setValue(tool(input), sample);
    await expectOutput(formatted);
    await clickTool('[data-json-indent-trigger]');
    await clickTool('[data-json-indent-option="0"]');
    await expectOutput(sample);
    await expectInvalid(invalid, message);
  }

  async function checkCodec(sample, encoded, invalid, message) {
    setValue(tool(input), sample);
    await expectOutput(encoded);
    await clickTool('[data-codec-direction="decode"]');
    setValue(tool(input), encoded);
    await expectOutput(sample);
    await expectInvalid(invalid, message);
  }

  const tests = {
    'json-tools': () => checkFormatting(
      '{"b":2,"a":["中文",true]}', '{\n  "b": 2,\n  "a": [\n    "中文",\n    true\n  ]\n}', '{"a":', /JSON/
    ),
    'xml-tools': () => checkFormatting(
      '<x:r xmlns:x="urn:toolknit"><x:a>中文</x:a></x:r>',
      '<x:r xmlns:x="urn:toolknit">\n  <x:a>中文</x:a>\n</x:r>', '<r><a></r>', /XML/
    ),
    base64: () => checkCodec('ToolKnit 中文 🧵', 'VG9vbEtuaXQg5Lit5paHIPCfp7U=', '@@@', /Base64/),
    'url-codec': () => checkCodec('a & b/中文', 'a%20%26%20b%2F%E4%B8%AD%E6%96%87', '%ZZ', /URL/),
    async uuid() {
      setValue(tool('[data-uuid-count]'), '3');
      await clickTool('[data-uuid-generate]');
      const values = tool(output).value.split('\n');
      expect(values.length === 3 && new Set(values).size === 3, 'Expected three unique UUIDs');
      const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      expect(values.every(value => uuidV4.test(value)), 'A generated UUID did not have the v4 format');
      await clickTool('[data-dev-clear]');
      await expectOutput('');
    },
    async jwt() {
      const header = '[data-jwt-header]';
      const payload = '[data-jwt-payload]';
      setValue(tool(input), 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ0b29sa25pdCIsIm5hbWUiOiLkuK3mlocifQ.');
      await waitFor(() => tool(status)?.textContent === '已解析，未验证签名', 'the decoded JWT status');
      expect(JSON.stringify(JSON.parse(tool(header).textContent)) === '{"alg":"none","typ":"JWT"}', 'Unexpected JWT header');
      expect(JSON.stringify(JSON.parse(tool(payload).textContent)) === '{"sub":"toolknit","name":"中文"}', 'Unexpected JWT payload');
      setValue(tool(input), 'invalid');
      await waitFor(() => tool(`${status}.is-error`), 'the JWT validation error');
      expect(tool(header).textContent === '无法解析' && /JWT/.test(tool(payload).textContent), 'Invalid JWT left a previous result visible');
    }
  };

  async function checkPdfPageNumber(search) {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    await invoke('set_output_root', { outputDir: reportDirectory });
    const inputBytes = await invoke('read_file_bytes', {
      path: `${reportDirectory}/pdf-page-number-input.pdf`
    });
    const file = new File([Uint8Array.from(inputBytes)], 'macOS 验收输入.pdf', { type: 'application/pdf' });
    const transfer = new DataTransfer();
    transfer.items.add(file);

    setValue(search, query('.audio-list-item[data-tool="pdf-page-number"] .audio-list-title').textContent.trim());
    const card = await waitFor(() => {
      const result = query('[data-home-tool="pdf-page-number"]');
      return visible(result) && result;
    }, 'the PDF page numbering launch result');
    card.click();
    const overlay = query('#pdfPageNumberOverlay');
    await waitFor(() => overlay?.classList.contains('visible'), 'the PDF page numbering tool');
    const input = query('#pdfPageNumberFileInput');
    Object.defineProperty(input, 'files', { configurable: true, value: transfer.files });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => document.querySelectorAll('#pdfPageNumberOverlay .pdf-page-number-page-item').length === 3
      && !query('#pdfPageNumberExport').disabled, 'the imported three-page PDF');

    const scope = query('#pdfPageNumberScope');
    scope.value = 'custom';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    setValue(query('#pdfPageNumberCustomRange'), '4-5');
    await waitFor(() => query('#pdfPageNumberSettingStatus')?.classList.contains('is-error'), 'invalid page-range feedback');
    const invalidRangeRejected = query('#pdfPageNumberSettingStatus').classList.contains('is-error');
    expect(query('#pdfPageNumberExport').disabled === false, 'An invalid range unexpectedly changed document availability');

    scope.value = 'all';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    setValue(query('#pdfPageNumberStart'), '7');
    const preset = query('#pdfPageNumberTemplatePreset + .tool-custom-select button');
    preset.click();
    const menuId = preset.getAttribute('aria-controls');
    await waitFor(() => query(`#${menuId} [data-tool-select-value="chinese"]`), 'the Chinese numbering template option');
    query(`#${menuId} [data-tool-select-value="chinese"]`).click();
    setValue(query('#pdfPageNumberOutputName'), 'macos-page-number-acceptance');
    query('#pdfPageNumberExport').click();
    await waitFor(() => query('#pdfPageNumberSuccessOverlay')?.classList.contains('visible'), 'the exported numbered PDF');
    const outputPath = query('#pdfPageNumberSuccessPath').textContent.trim();
    expect(outputPath.endsWith('/PDF_Page_Number/macos-page-number-acceptance.pdf'), `Unexpected output path: ${outputPath}`);
    report.tools['pdf-page-number'] = {
      passed: true,
      inputPages: 3,
      invalidRangeRejected,
      outputPath
    };
    query('#pdfPageNumberSuccessOk').click();
    await waitFor(() => !overlay.classList.contains('visible') && visible(search), 'return from the PDF page numbering tool');
  }

  const searchSelector = '#homeToolSearch';
  const overlayOpen = () => query(overlaySelector)?.getAttribute('aria-hidden') === 'false';
  const visibleToolOverlays = () => [...document.querySelectorAll('[id$="Overlay"]')]
    .filter(element => element.getAttribute('aria-hidden') === 'false' && visible(element));
  const smokeTools = report.smokeTools;
  const pageErrors = [];
  const captureError = event => pageErrors.push(String(event.message ?? event.reason));
  window.addEventListener('error', captureError);
  window.addEventListener('unhandledrejection', captureError);
  try {
    const search = await waitFor(() => {
      const app = query('.app');
      const search = query(searchSelector);
      return app && !query('#appStartupMask') && visible(search) && search;
    }, 'the desktop home page', 25000);

    const releaseNotice = query('#releaseAnnouncement');
    if (releaseNotice) {
      try {
        await waitFor(() => releaseNotice.classList.contains('visible') && !releaseNotice.inert,
          'the release announcement', 5000);
        const acknowledge = query('#releaseNoticeAcknowledge');
        await waitFor(() => visible(acknowledge) && !acknowledge.disabled,
          'the release announcement acknowledgement', 15000);
        acknowledge.click();
        await waitFor(() => !releaseNotice.classList.contains('visible')
          && !query('.app')?.inert, 'the interactive desktop home page', 5000);
      } catch (error) {
        if (releaseNotice.classList.contains('visible')) throw error;
      }
    }
    report.homeInteractive = !query('.app')?.inert;
    await persistReport();

    const catalog = [...document.querySelectorAll('.audio-list-item[data-tool]')];
    const toolIds = [...new Set(catalog.map(card => card.dataset.tool).filter(Boolean))].sort();
    expect(toolIds.length === 93, `Expected 93 catalog tools, found ${toolIds.length}`);
    for (const id of toolIds) {
      const start = performance.now();
      const result = { opened: false, returned: false };
      smokeTools[id] = result;
      try {
        const card = catalog.find(item => item.dataset.tool === id);
        const title = card?.querySelector('.audio-list-title')?.textContent.trim();
        expect(title, `Tool ${id} is missing its catalog title`);
        setValue(search, title);
        const searchResult = await waitFor(() => {
          const candidate = query(`[data-home-tool="${id}"]`);
          return visible(candidate) && candidate;
        }, `the ${id} launch result`);
        const overlaysBefore = new Set(visibleToolOverlays());
        searchResult.click();
        const activeOverlays = await waitFor(() => {
          const current = visibleToolOverlays().filter(element => !overlaysBefore.has(element));
          return current.length ? current : visibleToolOverlays();
        }, `the ${id} tool surface`, 10000);
        result.opened = true;
        const overlay = activeOverlays.at(-1);
        const close = overlay.querySelector('[data-tool-close], .tool-page-v2-back, [id$="Back"]');
        if (close && visible(close)) {
          close.click();
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
        await waitFor(() => !visibleToolOverlays().length && visible(search), `the ${id} return to home`, 10000);
        result.returned = true;
      } catch (error) {
        result.error = error.message;
        const active = visibleToolOverlays();
        const overlay = active.at(-1);
        const close = overlay?.querySelector('[data-tool-close], .tool-page-v2-back, [id$="Back"]');
        if (close && visible(close)) close.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } finally {
        result.durationMs = Math.round(performance.now() - start);
        await persistReport();
      }
    }

    for (const [id, test] of Object.entries(tests)) {
      const start = performance.now();
      const result = { passed: false };
      report.tools[id] = result;
      try {
        const title = query(`.audio-list-item[data-tool="${id}"] .audio-list-title`)?.textContent.trim();
        expect(title, `Tool ${id} is missing from the home catalog`);
        setValue(search, title);
        const card = await waitFor(() => {
          const card = query(`[data-home-tool="${id}"]`);
          return visible(card) && card;
        }, `the ${id} search result`);
        card.click();
        await waitFor(() => overlayOpen() && visible(tool(`[data-developer-tool="${id}"]`)), `the ${id} tool page`);
        await test();
        await clickTool('[data-dev-close]');
        await waitFor(() => !overlayOpen() && visible(search), 'the return to the home page');
        result.passed = true;
      } catch (error) {
        result.error = error.message;
        if (overlayOpen()) tool('[data-dev-close]')?.click();
      } finally {
        result.durationMs = Math.round(performance.now() - start);
        await persistReport();
      }
    }
    {
      const start = performance.now();
      const result = { passed: false };
      report.tools['pdf-page-number'] = result;
      try {
        await checkPdfPageNumber(search);
        Object.assign(result, report.tools['pdf-page-number'], { durationMs: Math.round(performance.now() - start) });
      } catch (error) {
        result.error = error.message;
        const overlay = query('#pdfPageNumberOverlay');
        overlay?.querySelector('#pdfPageNumberBack')?.click();
      } finally {
        result.durationMs = Math.round(performance.now() - start);
        await persistReport();
      }
    }
    setValue(search, '');
  } catch (error) {
    report.error = error.message;
  } finally {
    window.removeEventListener('error', captureError);
    window.removeEventListener('unhandledrejection', captureError);
  }

  report.pageErrors = pageErrors;
  report.smokeTools = smokeTools;
  report.complete = true;
  try {
    await persistReport();
  } catch (error) {
    console.error('Could not write the installed macOS tools acceptance report.', error);
  }
}
