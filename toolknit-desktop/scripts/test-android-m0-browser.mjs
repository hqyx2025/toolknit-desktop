import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';

const output = resolve(process.env.TOOLKNIT_ANDROID_TEST_OUTPUT || 'tmp/test-runs/android-m0/browser');
await mkdir(output, { recursive: true });
const server = await preview({ root: resolve('../toolknit-android'), configFile: false, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true, timezoneId: 'UTC' });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByRole('heading', { name: '你的日常工具箱' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByRole('button', { name: '切换浅色主题' }).click();
  await page.reload();
  await page.getByRole('button', { name: '切换深色主题' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.screenshot({ path: resolve(output, 'home-light.png') });
  await page.getByRole('button', { name: '切换深色主题' }).click();
  await page.getByRole('button', { name: '打开工具库' }).click();
  assert.equal(await page.locator('#library-title').evaluate(heading => heading === document.activeElement), true);
  const pdfCategory = page.locator('.tool-category').filter({ has: page.locator('a[href="#pdf-merge"]') });
  await pdfCategory.locator('summary').click();
  assert.equal(await pdfCategory.getAttribute('open'), null);
  await pdfCategory.locator('summary').click();
  await page.getByRole('searchbox').fill('JSON');
  assert.equal(await page.locator('#tools .tool-card').count(), 1);
  await page.getByRole('button', { name: '收藏JSON 格式化' }).click();
  await page.getByRole('button', { name: '取消收藏JSON 格式化' }).waitFor();
  await page.getByRole('link', { name: /JSON 格式化/ }).click();
  await page.locator('#json-input').fill('{"中文":12345678901234567890,"value":true}');
  await page.locator('#format').click();
  assert.match(await page.locator('#json-output').inputValue(), /12345678901234567890/);
  await page.locator('#minify').click();
  assert.equal(await page.locator('#json-output').inputValue(), '{"中文":12345678901234567890,"value":true}');
  await page.locator('#json-input').fill('{');
  await page.locator('#format').click();
  assert.match(await page.locator('#json-status').textContent(), /JSON 格式错误/);
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.getByRole('heading', { name: '你的日常工具箱' }).waitFor();
  await page.locator('#favorites').getByRole('link', { name: /JSON 格式化/ }).waitFor();
  await page.screenshot({ path: resolve(output, 'home.png') });
  await page.getByRole('link', { name: /PDF 合并/ }).click();
  const fixtures = [];
  for (const [name, width, count] of [['中文文件.pdf', 420, 2], ['source-b.pdf', 612, 1]]) {
    const pdf = await PDFDocument.create();
    for (let index = 0; index < count; index++) pdf.addPage([width, 792]);
    fixtures.push({ name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  }
  await page.locator('#file-input').setInputFiles(fixtures);
  await page.getByText(/已选择文件/).waitFor();
  await page.getByRole('button', { name: '上移文件' }).nth(1).click();
  await page.locator('#merge').click();
  await page.getByText('已合并 3 页，可保存结果').waitFor({ timeout: 8000 }).catch(async error => {
    throw new Error(`PDF merge status: ${await page.locator('#pdf-status').textContent()}. Page errors: ${errors.join(', ')}`, { cause: error });
  });
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  const path = resolve(output, 'merged.pdf');
  await (await download).saveAs(path);
  const merged = await PDFDocument.load(await readFile(path));
  assert.equal(merged.getPageCount(), 3);
  assert.deepEqual(merged.getPages().map(page => page.getWidth()), [612, 420, 420]);
  await page.screenshot({ path: resolve(output, 'pdf-result.png') });

  async function open(tool) {
    await page.locator('[data-route="home"]').click();
    await page.getByRole('heading', { name: '你的日常工具箱' }).waitFor();
    await page.getByRole('searchbox').fill(tool);
    await page.locator('#tools .tool-card a').filter({ has: page.getByText(tool, { exact: true }) }).click();
    await page.locator('#title').filter({ hasText: tool }).waitFor();
  }

  async function convert(tool, source, expected, action = '#format') {
    await open(tool);
    await page.locator('#convert-input').fill(source);
    await page.locator(action).click();
    assert.equal(await page.locator('#convert-output').inputValue(), expected);
  }

  await convert('Base64 编解码', '你好🙂', Buffer.from('你好🙂').toString('base64'));
  await page.locator('#convert-input').fill(await page.locator('#convert-output').inputValue());
  await page.locator('#minify').click();
  assert.equal(await page.locator('#convert-output').inputValue(), '你好🙂');
  await convert('URL 编解码', '%E4%BD%A0%E5%A5%BD%20%26', '你好 &', '#minify');
  await page.locator('#convert-input').fill('%zz');
  await page.locator('#minify').click();
  await page.getByText(/URL 编码格式无效/).waitFor();
  await convert('XML 格式化', '<root><value><![CDATA[a<b]]></value></root>', '<root>\n  <value><![CDATA[a<b]]></value>\n</root>');
  await open('UUID 生成器');
  await page.locator('#quantity').fill('4');
  await page.getByRole('button', { name: '生成 UUID' }).click();
  const ids = (await page.locator('#generated').inputValue()).split('\n');
  assert.equal(new Set(ids).size, 4);
  assert.ok(ids.every(id => /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(id)));
  await open('密码生成器');
  await page.getByLabel('排除易混淆字符').check();
  await page.getByRole('button', { name: '生成密码' }).click();
  const password = await page.locator('#generated').inputValue();
  assert.ok(password.length === 16 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^a-z\d]/i.test(password) && !/[0O1lI]/.test(password));
  await open('时间戳转换');
  await page.locator('#epoch').fill('1700000000000');
  await page.locator('#unit').selectOption('milliseconds');
  await page.getByRole('button', { name: '转换为日期' }).click();
  assert.match(await page.locator('#dates').textContent(), /UTC  2023-11-14 22:13:20/);
  await page.locator('#local-date').fill('1970-01-01T00:00');
  await page.getByRole('button', { name: '转换为时间戳' }).click();
  assert.equal(await page.locator('#timestamps').textContent(), '秒  0\n毫秒  0');
  await open('文本统计');
  await page.locator('#stats-input').fill('你好 world\n第二行');
  await page.getByRole('button', { name: '统计文本' }).click();
  for (const [field, value] of [['chineseChars', '5'], ['englishWords', '1'], ['lines', '2']]) {
    assert.equal(await page.locator(`[data-metric="${field}"]`).textContent(), value);
  }
  await page.screenshot({ path: resolve(output, 'text-stats.png') });

  async function processPdf(tool, range, fileName, expectedStatus) {
    await open(tool);
    await page.locator('#file-input').setInputFiles(fixtures[0]);
    await page.getByText('已选择文件').waitFor();
    await page.locator('#pdf-range').fill('99');
    await page.locator('#merge').click();
    await page.getByText('页码应在 1 至 2 之间').waitFor();
    assert.equal(await page.locator('#save').isDisabled(), true);
    await page.locator('#pdf-range').fill(range);
    await page.locator('#merge').click();
    await page.getByText(expectedStatus).waitFor();
    const download = page.waitForEvent('download');
    await page.locator('#save').click();
    const result = await download;
    assert.equal(result.suggestedFilename(), fileName);
    const path = resolve(output, fileName);
    await result.saveAs(path);
    await page.locator('#pdf-range').fill('1,2');
    assert.equal(await page.locator('#save').isDisabled(), true);
    return PDFDocument.load(await readFile(path));
  }
  const extracted = await processPdf('PDF 页面提取', '２', 'ToolKnit-pages.pdf', '提取完成，结果包含 1 页');
  assert.equal(extracted.getPageCount(), 1);
  const rotated = await processPdf('PDF 旋转', '2', 'ToolKnit-rotated.pdf', '旋转完成，结果包含 2 页');
  assert.deepEqual(rotated.getPages().map(pdfPage => pdfPage.getRotation().angle), [0, 90]);

  const sample = await PDFDocument.create();
  const font = await sample.embedFont(StandardFonts.Helvetica);
  for (const phrase of ['First printable page', 'Second printable page']) {
    const originalPage = sample.addPage([400, 600]);
    originalPage.drawText(phrase, { x: 55, y: 470, size: 24, font });
  }
  sample.getPage(1).setRotation(degrees(90));
  sample.addPage([400, 600]);
  const sampleFile = { name: 'native-sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await sample.save()) };
  await writeFile(resolve(output, sampleFile.name), sampleFile.buffer);

  async function startDocumentTool(tool, source = sampleFile) {
    await open(tool);
    await page.locator('#file-input').setInputFiles(source);
    await page.getByText('已选择文件').waitFor();
  }

  async function saveDocumentTool(name) {
    const pending = page.waitForEvent('download');
    await page.locator('#save').click();
    const result = await pending;
    assert.equal(result.suggestedFilename(), name);
    const outputPath = resolve(output, name);
    await result.saveAs(outputPath);
    return readFile(outputPath);
  }

  await startDocumentTool('PDF 裁剪');
  await page.locator('#pdf-range').fill('2');
  await page.locator('#option-left').fill('10');
  await page.locator('#option-top').fill('20');
  await page.locator('#merge').click();
  await page.getByText('裁剪完成，结果包含 3 页').waitFor();
  const cut = await PDFDocument.load(await saveDocumentTool('ToolKnit-cropped.pdf'));
  assert.deepEqual(cut.getPage(0).getCropBox(), { x: 0, y: 0, width: 400, height: 600 });
  const cropBox = cut.getPage(1).getCropBox();
  assert.deepEqual(Object.values(cropBox).map(Math.round), [80, 60, 320, 540]);
  assert.equal(cut.getPage(1).getRotation().angle, 90);

  await startDocumentTool('PDF 加页码');
  await page.locator('#pdf-range').fill('2');
  await page.locator('#option-start').fill('42');
  await page.locator('#merge').click();
  await page.getByText('添加页码完成，结果包含 3 页').waitFor();
  const numbered = await saveDocumentTool('ToolKnit-numbered.pdf');
  assert.equal((await PDFDocument.load(numbered)).getPageCount(), 3);

  await startDocumentTool('PDF 文字提取', { ...sampleFile, buffer: numbered });
  await page.locator('#pdf-range').fill('3');
  await page.locator('#merge').click();
  await page.getByText(/所选页面没有可提取的文字/).waitFor();
  assert.equal(await page.locator('#save').isDisabled(), true);
  await page.locator('#pdf-range').fill('2-3');
  await page.locator('#merge').click();
  await page.getByText('已提取 1/2 页的文字，其余页面无文字层').waitFor();
  let text = (await saveDocumentTool('ToolKnit-text.txt')).toString('utf8');
  assert.match(text, /\[第 2 页\][\s\S]*Second printable page/);
  assert.match(text, /\b43\b/);
  assert.doesNotMatch(text, /First printable page/);
  await page.locator('#option-format').selectOption('markdown');
  assert.equal(await page.locator('#save').isDisabled(), true);
  await page.locator('#merge').click();
  await page.getByText('已提取 1/2 页的文字，其余页面无文字层').waitFor();
  text = (await saveDocumentTool('ToolKnit-text.md')).toString('utf8');
  assert.match(text, /<!-- source-page: 2 -->/);
  assert.match(text, /Second printable page/);
  await page.screenshot({ path: resolve(output, 'pdf-text.png') });

  await startDocumentTool('PDF 转图片');
  await page.evaluate(() => {
    document.querySelector('#merge').click();
    document.querySelector('#cancel').click();
  });
  await page.getByText('已取消处理').waitFor();
  assert.equal(await page.locator('#save').isDisabled(), true);
  await page.locator('#option-page').fill('2');
  await page.locator('#merge').click();
  await page.waitForFunction(() => !document.querySelector('#save').disabled, null, { timeout: 8000 }).catch(async error => {
    throw new Error(`PDF render: ${await page.locator('#pdf-status').textContent()}`, { cause: error });
  });
  const raster = await saveDocumentTool('ToolKnit-pdf-page.png');
  const rasterMeta = await sharp(raster).metadata();
  assert.equal(rasterMeta.width, 1600);
  assert.equal(rasterMeta.height, 1067);
  assert.ok((await sharp(raster).stats()).channels[0].min < 64);

  const images = [];
  for (const [name, width, height, color] of [['测试横图.png', 320, 240, '#ff4422'], ['测试竖图.png', 160, 320, '#33aaff']]) {
    const buffer = await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
    images.push({ name, mimeType: 'image/png', buffer });
    await writeFile(resolve(output, name), buffer);
  }
  async function processImage(tool, sources, fileName, configure = async () => {}) {
    await open(tool);
    await page.locator('#file-input').setInputFiles(sources);
    await page.getByText('已选择文件').waitFor();
    await configure();
    await page.locator('#merge').click();
    await page.waitForFunction(() => !document.querySelector('#save').disabled, null, { timeout: 8000 }).catch(async error => {
      throw new Error(`${tool}: ${await page.locator('#pdf-status').textContent()}`, { cause: error });
    });
    const pending = page.waitForEvent('download');
    await page.locator('#save').click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), fileName);
    const path = resolve(output, fileName);
    await download.saveAs(path);
    return readFile(path);
  }

  const converted = await processImage('图片格式转换', images[0], 'ToolKnit-converted.jpg', () => page.locator('#option-format').selectOption('jpeg'));
  assert.equal((await sharp(converted).metadata()).format, 'jpeg');
  const compressed = await processImage('图片压缩', images[0], 'ToolKnit-compressed.webp', () => page.locator('#option-maxSide').fill('128'));
  const compression = await sharp(compressed).metadata();
  assert.deepEqual([compression.format, compression.width, compression.height], ['webp', 128, 96]);
  const cropped = await processImage('图片裁剪', images[0], 'ToolKnit-cropped.png');
  const crop = await sharp(cropped).metadata();
  assert.deepEqual([crop.width, crop.height], [240, 240]);
  const stitched = await processImage('长图拼接', images, 'ToolKnit-stitched.png', () => page.locator('#option-spacing').fill('8'));
  const stitch = await sharp(stitched).metadata();
  assert.deepEqual([stitch.width, stitch.height], [320, 888]);
  const photosPdf = await processImage('图片转 PDF', images, 'ToolKnit-images.pdf', () => page.getByRole('button', { name: '上移文件' }).nth(1).click());
  const photos = await PDFDocument.load(photosPdf);
  assert.deepEqual(photos.getPages().map(pdfPage => pdfPage.getWidth() > pdfPage.getHeight()), [false, true]);
  await page.screenshot({ path: resolve(output, 'image-to-pdf.png') });

  await open('图片格式转换');
  const oversized = Buffer.from(images[0].buffer);
  oversized.writeUInt32BE(9000, 16);
  await page.locator('#file-input').setInputFiles({ ...images[0], buffer: oversized });
  await page.getByText('已选择文件').waitFor();
  await page.locator('#merge').click();
  await page.getByText(/图片超过 8192/).waitFor();
  assert.equal(await page.locator('#save').isDisabled(), true);

  await open('文本格式化');
  await page.locator('#format-input').fill('甲\n乙\n甲');
  await page.locator('#format-action').selectOption('removeDuplicateLines');
  await page.getByRole('button', { name: '处理文本' }).click();
  assert.equal(await page.locator('#format-output').inputValue(), '甲\n乙');

  async function route(id, selector) {
    await page.evaluate(id => { location.hash = id; }, id);
    await page.locator(`#page[data-route="${id}"]`).waitFor();
    await page.locator(selector).waitFor({ state: 'attached' });
  }

  async function outputFile(name) {
    const pending = page.waitForEvent('download');
    await page.locator('#save').click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), name);
    return readFile(await file.path());
  }

  await route('jwt', '#jwt-input');
  const claim = Buffer.from(JSON.stringify({ exp: 1700000000, name: '中文' })).toString('base64url');
  await page.locator('#jwt-input').fill(`eyJhbGciOiJub25lIn0.${claim}.`);
  await page.getByRole('button', { name: '查看', exact: true }).click();
  assert.match(await page.locator('#jwt-output').inputValue(), /"name": "中文"/);
  assert.match(await page.locator('.status').textContent(), /签名未验证 · 已过期/);

  await route('hash-crypto', '#crypto-input');
  await page.locator('#crypto-input').fill('abc');
  await page.getByRole('button', { name: '计算哈希', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#crypto-output').value.length === 64);
  assert.equal(await page.locator('#crypto-output').inputValue(), createHash('sha256').update('abc').digest('hex'));
  await page.locator('#crypto-file input').setInputFiles(fixtures[0]);
  await page.getByText('已计算 中文文件.pdf').waitFor();
  assert.equal(await page.locator('#crypto-output').inputValue(), createHash('sha256').update(fixtures[0].buffer).digest('hex'));
  await page.locator('#operation').selectOption('encrypt');
  await page.locator('#crypto-password').fill('ToolKnit 测试口令');
  await page.locator('#crypto-input').fill('你好🙂');
  await page.getByRole('button', { name: '加密', exact: true }).click();
  await page.getByText('处理完成').waitFor();
  const ciphertext = await page.locator('#crypto-output').inputValue();
  assert.match(ciphertext, /^TK1\./);
  await page.locator('#operation').selectOption('decrypt');
  await page.locator('#crypto-password').fill('错误口令');
  await page.locator('#crypto-input').fill(ciphertext);
  await page.getByRole('button', { name: '解密', exact: true }).click();
  await page.getByText('解密失败，请检查口令与 TK1 密文').waitFor();
  await page.locator('#crypto-password').fill('ToolKnit 测试口令');
  await page.getByRole('button', { name: '解密', exact: true }).click();
  await page.getByText('处理完成').waitFor();
  assert.equal(await page.locator('#crypto-output').inputValue(), '你好🙂');

  await route('interest-calc', '[name=annualRate]');
  await page.locator('[name=annualRate]').fill('0');
  await page.locator('[name=termYears]').fill('25.5');
  await page.getByRole('button', { name: '计算', exact: true }).click();
  assert.match(await page.locator('output').textContent(), /总利息 0\.00 元/);
  await page.locator('#next').click();
  assert.equal(await page.locator('#schedule-page').textContent(), '第 2 / 2 页');
  const csvDownload = page.waitForEvent('download');
  await page.locator('#csv').click();
  assert.match(await readFile(await (await csvDownload).path(), 'utf8'), /26,0\.00,0\.00,10000\.00/);
  await route('mortgage-calc', '[name=method]');
  await page.getByRole('button', { name: '计算', exact: true }).click();
  assert.match(await page.locator('output').textContent(), /月供 4,490\.45 元/);
  await page.locator('[name=method]').selectOption('equalPrincipal');
  await page.getByRole('button', { name: '计算', exact: true }).click();
  assert.match(await page.locator('output').textContent(), /月供 5,694\.44 → 2,785\.88 元/);
  await route('bmi-calc', '[name=height]');
  await page.getByRole('button', { name: '计算', exact: true }).click();
  assert.match(await page.locator('output').textContent(), /BMI 22\.5 kg\/m²/);

  await route('color-extractor', '#pixel-color');
  await page.locator('#palette-picker input').setInputFiles(images[0]);
  await page.locator('.swatches button').first().waitFor();
  assert.match(await page.locator('#color-value').textContent(), /#[a-f0-9]{6}/i);
  await route('color-space-compare', '#color-hex');
  await page.locator('#color-hex').fill('#ff0000');
  await page.locator('#color-hex').press('Tab');
  assert.match(await page.locator('output').textContent(), /sRGB 255 0 0/);

  await route('markdown-editor', '#markdown-input');
  const markdown = '# 中文\n\n| A | B |\n| --- | --- |\n| x | y |\n\n$x^2$\n\n```mermaid\nflowchart TD\n  A --> B\n```';
  await page.locator('#markdown-input').fill(markdown);
  await page.locator('.markdown-preview table').waitFor();
  await page.locator('.markdown-preview math').waitFor({ state: 'attached' });
  await page.locator('.markdown-preview svg').waitFor();
  await page.reload();
  assert.equal(await page.locator('#markdown-input').inputValue(), markdown);
  await route('document-compare', '#before');
  await page.locator('#before').fill('甲\n乙');
  await page.locator('#pick-after input').setInputFiles({ name: '新文本.txt', mimeType: 'text/plain', buffer: Buffer.from('甲\n丙') });
  await page.getByRole('button', { name: '比较', exact: true }).click();
  assert.match(await page.locator('#diff-result').textContent(), /-2 乙\+2 丙/);
  await route('subtitle-workbench', '#subtitle-source');
  await page.locator('#subtitle-source').fill('1\n00:00:01,000 --> 00:00:02,000\n你好\n');
  await page.locator('#subtitle-offset').fill('500');
  await page.locator('#subtitle-format').selectOption('vtt');
  await page.getByRole('button', { name: '校验并转换' }).click();
  assert.match(await page.locator('#subtitle-result').inputValue(), /WEBVTT[\s\S]*00:00:01\.500 --> 00:00:02\.500/);
  await route('teleprompter', '#script');
  await page.locator('#script').fill('移动端台词\n'.repeat(60));
  await page.locator('#mirror').check();
  await page.getByRole('button', { name: '开始提词' }).click();
  await page.locator('dialog[open] .mirrored').waitFor();
  await page.waitForFunction(() => document.querySelector('.teleprompter-viewport').scrollTop > 0);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();

  await route('pdf-split', '#file-input');
  await page.locator('#file-input').setInputFiles(fixtures[0]);
  await page.locator('#option-split').selectOption('separate');
  await page.locator('#merge').click();
  await page.getByRole('button', { name: '保存 ZIP' }).waitFor();
  const splitZip = await JSZip.loadAsync(await outputFile('ToolKnit-pages.zip'));
  assert.deepEqual(Object.keys(splitZip.files), ['page-001.pdf', 'page-002.pdf']);
  assert.equal((await PDFDocument.load(await splitZip.file('page-002.pdf').async('uint8array'))).getPageCount(), 1);
  await route('pdf-to-scan', '#file-input');
  await page.locator('#file-input').setInputFiles(fixtures[0]);
  await page.locator('#option-color').selectOption('gray');
  await page.locator('#merge').click();
  await page.getByText('生成扫描件完成，结果包含 2 页').waitFor();
  assert.equal((await PDFDocument.load(await outputFile('ToolKnit-scan.pdf'))).getPageCount(), 2);
  await route('pdf-to-ppt', '#file-input');
  await page.locator('#file-input').setInputFiles(fixtures[0]);
  await page.locator('#merge').click();
  await page.getByText('生成 PPTX完成，结果包含 2 页').waitFor();
  const ppt = await JSZip.loadAsync(await outputFile('ToolKnit-slides.pptx'));
  assert.ok(ppt.file('ppt/slides/slide2.xml'));
  assert.ok(Object.keys(ppt.files).some(path => /^ppt\/media\/.*\.jpe?g$/i.test(path)));
  await route('pdf-compress', '#file-input');
  await page.locator('#file-input').setInputFiles(fixtures[0]);
  await page.locator('#merge').click();
  await page.getByText(/原文件已较紧凑|缩小 \d+%/).waitFor();
  assert.equal((await PDFDocument.load(await outputFile('ToolKnit-compact.pdf'))).getPageCount(), 2);
  await route('icon-gen', '#file-input');
  await page.locator('#file-input').setInputFiles(images[0]);
  await page.locator('#merge').click();
  await page.getByText('已生成 8 种 PNG 尺寸与 ICO').waitFor();
  const icons = await JSZip.loadAsync(await outputFile('ToolKnit-icons.zip'));
  const iconImage = await sharp(await icons.file('icon-512.png').async('nodebuffer')).metadata();
  assert.deepEqual([iconImage.width, iconImage.height], [512, 512]);
  assert.ok(icons.file('favicon.ico'));

  // Every planned Android ID routes to a real view. The launcher and task
  // center live in the main navigation and do not use tool cards.
  const plan = await readFile('../docs/ANDROID_APP_IMPLEMENTATION.zh-CN.md', 'utf8');
  const stages = plan.slice(plan.indexOf('### M1 基础工具与导航'), plan.indexOf('### M5 复杂引擎'));
  const plannedIds = [...stages.matchAll(/^\| ☐ \| [^|]+ `([^`]+)`/gm)].map(match => match[1]);
  assert.equal(new Set(plannedIds).size, 71);
  await page.locator('[data-route="home"]').click();
  await page.locator('#tools').waitFor();
  const cards = await page.locator('#tools a').evaluateAll(links => links.map(link => link.hash.slice(1)));
  assert.deepEqual(cards.sort(), plannedIds.filter(id => id !== 'quick-launcher' && id !== 'task-center').sort());
  for (const id of cards) {
    await route(id, '#title');
    await page.waitForFunction(() => document.querySelector('#page').children.length > 0, undefined, { timeout: 15000 });
    assert.doesNotMatch(await page.locator('#page').textContent(), /工具加载失败/);
  }
  await page.locator('[data-route="home"]').click();
  await page.getByRole('searchbox').fill('example.png');
  await page.locator('#tools a[href="#image-convert"]').waitFor();

  const pptFile = { name: 'slides.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: await ppt.generateAsync({ type: 'nodebuffer' }) };
  await route('ppt-images', '#file-input');
  await page.locator('#file-input').setInputFiles(pptFile);
  await page.locator('#merge').click();
  await page.getByText(/已提取 \d+ 张图片/).waitFor();
  const extractedImages = await JSZip.loadAsync(await outputFile('ToolKnit-slides-images.zip'));
  assert.ok(extractedImages.file('image-001.jpg') || extractedImages.file('image-001.jpeg'));
  await route('ppt-compress', '#file-input');
  await page.locator('#file-input').setInputFiles(pptFile);
  await page.locator('#merge').click();
  await page.getByText(/2 页 · (已保留原始文件大小|缩小 \d+%)/).waitFor();
  const compact = await JSZip.loadAsync(await outputFile('ToolKnit-slides-compact.pptx'));
  assert.ok(compact.file('ppt/slides/slide2.xml'));

  await route('tool-workflows', '#workflow');
  await page.locator('#workflow-picker input').setInputFiles(images[0]);
  await page.locator('#workflow-run').click();
  await page.getByText('串联已完成').waitFor();
  const workflowDownload = page.waitForEvent('download');
  await page.locator('#workflow-save').click();
  const workflow = await PDFDocument.load(await readFile(await (await workflowDownload).path()));
  assert.equal(workflow.getPageCount(), 1);

  await route('pdf-editor', '#studio-new');
  await page.locator('#studio-new').click();
  await page.locator('#studio-blank').click();
  await page.getByText('第 2 / 2 页').waitFor();
  await page.locator('#studio-undo').click();
  await page.getByText('第 1 / 1 页').waitFor();
  await page.locator('#studio-redo').click();
  await page.getByText('第 2 / 2 页').waitFor();
  const editedDownload = page.waitForEvent('download');
  await page.locator('#studio-save').click();
  assert.equal((await PDFDocument.load(await readFile(await (await editedDownload).path()))).getPageCount(), 2);

  await route('pdf-redact', '#studio-picker');
  await page.locator('#studio-picker input').setInputFiles(fixtures[0]);
  await page.locator('.studio-preview canvas').waitFor();
  const canvas = await page.locator('.studio-preview canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width * .2, canvas.y + canvas.height * .12);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * .65, canvas.y + canvas.height * .24, { steps: 3 });
  await page.mouse.up();
  const redactedDownload = page.waitForEvent('download');
  await page.locator('#studio-save').click();
  const redacted = await readFile(await (await redactedDownload).path());
  assert.equal((await PDFDocument.load(redacted)).getPageCount(), 2);

  await route('logo-design', '#logo-png');
  await page.locator('[name=title]').fill('移动');
  const logoDownload = page.waitForEvent('download');
  await page.locator('#logo-png').click();
  const logoImage = await sharp(await readFile(await (await logoDownload).path())).metadata();
  assert.deepEqual([logoImage.width, logoImage.height, logoImage.hasAlpha], [512, 512, true]);

  await route('clipboard-history', '#snippet');
  await page.locator('#snippet').fill('中文常用语');
  await page.locator('#clipboard-save').click();
  await page.locator('.workspace-results').getByText('中文常用语').waitFor();
  await page.getByRole('button', { name: '收藏', exact: true }).click();
  await page.locator('#only-favorites').check();
  await page.locator('.workspace-results').getByText('中文常用语').waitFor();

  await route('ai-doc', '#ai-output');
  await page.locator('#ai-output').fill('# 安卓迁移\n\n正文');
  const docxDownload = page.waitForEvent('download');
  await page.locator('#ai-export').click();
  const docx = await JSZip.loadAsync(await readFile(await (await docxDownload).path()));
  assert.match(await docx.file('word/document.xml').async('string'), /安卓迁移/);
  await route('ai-table', '#ai-output');
  await page.locator('#ai-output').fill(JSON.stringify({ ready: true, columns: [{ key: 'a', label: '名称' }], rows: [['安卓']] }));
  const xlsxDownload = page.waitForEvent('download');
  await page.locator('#ai-export').click();
  const xlsx = await JSZip.loadAsync(await readFile(await (await xlsxDownload).path()));
  assert.ok(xlsx.file('xl/worksheets/sheet1.xml'));

  const fixturePng = await sharp(Buffer.from('<svg width="760" height="220"><rect width="760" height="220" fill="white"/><text x="32" y="132" font-size="60" font-family="sans-serif" fill="black">TOOLKNIT TEST 123</text></svg>')).png().toBuffer();
  await route('ocr-editor', '#capture-picker');
  await page.locator('#capture-picker input').setInputFiles({ name: 'ocr.png', mimeType: 'image/png', buffer: fixturePng });
  await page.locator('#ocr-language').selectOption('eng');
  await page.locator('#capture-run').click();
  await page.getByText(/识别完成 · \d+ 行/).waitFor({ timeout: 60000 });
  assert.match(await page.locator('#capture-output').inputValue(), /TOOLKNIT TEST 123/i);
  await page.locator('#ocr-replacement').fill('TOOLKNIT EDITED');
  await page.locator('#apply-ocr-edit').click();
  assert.match(await page.locator('#capture-output').inputValue(), /TOOLKNIT EDITED/);
  const searchableDownload = page.waitForEvent('download');
  await page.locator('#save-searchable').click();
  const searchableFile = await searchableDownload.catch(async error => {
    throw new Error(`Searchable PDF: ${await page.locator('.status').textContent()}`, { cause: error });
  });
  const searchable = await readFile(await searchableFile.path());
  assert.equal((await PDFDocument.load(searchable)).getPageCount(), 1);

  const rate = 8000;
  const wave = Buffer.alloc(44 + rate * 2 * 3);
  wave.write('RIFF', 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(wave.length - 44, 40);
  for (let i = 0; i < rate * 3; i++) wave.writeInt16LE(Math.round(Math.sin(i * Math.PI * 2 * 440 / rate) * 5000), 44 + i * 2);
  await route('audio-clip', '#media-picker');
  await page.locator('#media-picker input').setInputFiles({ name: 'signal.wav', mimeType: 'audio/wav', buffer: wave });
  await page.locator('[name=start]').fill('0.5');
  await page.locator('[name=end]').fill('1.5');
  await page.locator('[name=rate]').selectOption('16000');
  await page.locator('#media-run').click();
  await page.getByText('完成 1/1 项').waitFor({ timeout: 60000 }).catch(async error => {
    throw new Error(`Media status: ${await page.locator('.status').textContent()}. Errors: ${errors.join(', ')}`, { cause: error });
  });
  const clipDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '保存结果' }).click();
  const clip = await readFile(await (await clipDownload).path());
  assert.equal(clip.toString('ascii', 0, 4), 'RIFF');
  assert.equal(clip.readUInt32LE(24), 16000);
  assert.ok(clip.length >= 32044 && clip.length < 32400);

  await page.locator('[data-route="tasks"]').click();
  await page.getByText('已完成 · 100%').first().waitFor();
  await page.reload();
  await page.getByText('已完成 · 100%').first().waitFor();
  await page.locator('[data-route="settings"]').click();
  await page.getByText('运行环境：browser').waitFor();
  assert.deepEqual(errors, []);
  console.log('Android browser checks passed: 71 IDs, text and calculations, image/OCR, PDF and PPTX, DOCX/XLSX, workflows and offline WAV clipping.');
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
