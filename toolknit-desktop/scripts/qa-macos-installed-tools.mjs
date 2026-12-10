import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, mkdir, open, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { withPdf } from '../cli/lib/pdf-headless.mjs';

const runCommand = promisify(execFile);
const functionalTools = ['json-tools', 'xml-tools', 'base64', 'url-codec', 'uuid', 'jwt', 'pdf-page-number'];
const [dmgArgument, architecture, ...extra] = process.argv.slice(2);
assert(dmgArgument && ['arm64', 'x86_64'].includes(architecture) && extra.length === 0,
  'Usage: node scripts/qa-macos-installed-tools.mjs <QA.dmg> <arm64|x86_64>');
assert.equal(process.platform, 'darwin', 'Installed DMG acceptance requires macOS');

const project = fileURLToPath(new URL('../', import.meta.url));
const catalog = await readFile(path.join(project, 'index.html'), 'utf8');
const toolIds = [...new Set([...catalog.matchAll(/\bdata-tool="([\w-]+)"/g)].map(match => match[1]))].sort();
assert.equal(toolIds.length, 93, 'The installed-app smoke suite expects the 93-tool catalog');
const runsPath = process.env.TMPDIR || path.join(project, 'tmp', 'test-runs');
await mkdir(runsPath, { recursive: true });
const runs = await realpath(runsPath);
const runId = randomBytes(16).toString('hex');
const runDirectory = path.join(runs, `macos-installed-tools-${runId}`);
await mkdir(runDirectory, { mode: 0o700 });
console.log(`Installed macOS acceptance evidence: ${runDirectory}`);

const mount = path.join(runDirectory, 'volume');
const appData = path.join(runDirectory, 'app-data');
const nativeReport = path.join(runDirectory, 'native-report.json');
const report = {
  runId,
  architecture,
  installedAcceptance: {
    surfaceSmoke: { status: 'not-run', total: toolIds.length },
    functionalScenarios: { status: 'not-run', coverage: 'partial', covered: functionalTools.length, total: toolIds.length },
    toolDetails: { status: 'not-run', tools: ['pdf-page-number'] }
  },
  tools: {},
  smokeTools: {},
  passed: false
};
const env = { ...process.env, TMPDIR: runs, TEMP: runs, TMP: runs };
delete env.TOOLKNIT_QA_DEBUG_PORT;
const commandOptions = { cwd: runDirectory, env, timeout: 120_000 };
let mounted = false;
let app;
let appExit;

async function command(file, args) {
  const { stdout } = await runCommand(file, args, commandOptions);
  return stdout.trim();
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function launch(executable) {
  const stdout = await open(path.join(runDirectory, 'app-stdout.log'), 'wx');
  try {
    const stderr = await open(path.join(runDirectory, 'app-stderr.log'), 'wx');
    try {
      app = spawn(executable, [], {
        cwd: runDirectory,
        env: { ...env, TOOLKNIT_QA_APP_DATA_DIR: appData, TOOLKNIT_QA_MACOS_RUN_ID: runId },
        stdio: ['ignore', stdout.fd, stderr.fd]
      });
      report.pid = app.pid;
      appExit = new Promise(resolve => {
        app.once('error', error => {
          report.appExit = { error: error.message };
          resolve();
        });
        app.once('close', (code, signal) => {
          report.appExit ??= { code, signal };
          resolve();
        });
      });
    } finally {
      await stderr.close();
    }
  } finally {
    await stdout.close();
  }
}

async function waitForNativeReport() {
  const deadline = Date.now() + 15 * 60_000;
  do {
    if (report.appExit) throw new Error(`App exited before writing a report: ${JSON.stringify(report.appExit)}`);
    try {
      const received = JSON.parse(await readFile(nativeReport, 'utf8'));
      if (received.complete === true) return received;
    } catch (error) {
      // The application's write command creates the file before writing all bytes.
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error('App did not complete its WKWebView acceptance report within 15 minutes');
}

async function stopApp() {
  if (!app || report.appExit) return;
  app.kill('SIGTERM');
  if (await Promise.race([appExit.then(() => true), delay(4000, false, { ref: false })])) return;
  app.kill('SIGKILL');
  await appExit;
}

try {
  const [machine, translated, macOSVersion, macOSBuild] = await Promise.all([
    command('/usr/bin/uname', ['-m']),
    command('/usr/sbin/sysctl', ['-in', 'sysctl.proc_translated']),
    command('/usr/bin/sw_vers', ['-productVersion']),
    command('/usr/bin/sw_vers', ['-buildVersion'])
  ]);
  report.host = { machine, macOSVersion, macOSBuild, nodeArchitecture: process.arch };
  assert.equal(machine, architecture, 'This test requires a runner of the same architecture as the DMG');
  assert.equal(process.arch, architecture === 'arm64' ? 'arm64' : 'x64', 'Node must match the runner architecture');
  assert.notEqual(translated, '1', 'Run the acceptance script with a native Node process');

  const dmg = await realpath(dmgArgument);
  const imageInfo = await stat(dmg);
  assert(imageInfo.isFile() && dmg.toLowerCase().endsWith('.dmg'), 'Expected a DMG file');
  report.image = { path: dmg, bytes: imageInfo.size, sha256: await sha256(dmg) };
  await Promise.all([mkdir(mount), mkdir(appData)]);
  const inputPdf = path.join(runDirectory, 'pdf-page-number-input.pdf');
  const inputDocument = await PDFDocument.create();
  const inputFont = await inputDocument.embedFont(StandardFonts.Helvetica);
  for (const label of ['First', 'Second', 'Third']) {
    const page = inputDocument.addPage([360, 480]);
    page.drawText(label, { x: 24, y: 440, size: 18, font: inputFont });
  }
  await writeFile(inputPdf, await inputDocument.save());
  await command('/usr/bin/hdiutil', ['verify', dmg]);
  await command('/usr/bin/hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-mountpoint', mount]);
  mounted = true;

  const bundles = (await readdir(mount, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && entry.name.endsWith('.app'));
  assert.equal(bundles.length, 1, 'A ToolKnit DMG must contain exactly one app bundle');
  const installedBundle = path.join(runDirectory, bundles[0].name);
  await command('/usr/bin/ditto', [path.join(mount, bundles[0].name), installedBundle]);
  await command('/usr/bin/hdiutil', ['detach', mount]);
  mounted = false;

  const plist = path.join(installedBundle, 'Contents', 'Info.plist');
  const [identifier, version, executableName] = await Promise.all(
    ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleExecutable'].map(key =>
      command('/usr/bin/plutil', ['-extract', key, 'raw', '-expect', 'string', '-o', '-', plist])));
  assert.equal(identifier, 'com.toolknit.desktop', 'Installed bundle identifier');
  assert(executableName && executableName === path.basename(executableName) && !['.', '..'].includes(executableName),
    'Invalid app executable name');
  const executable = await realpath(path.join(installedBundle, 'Contents', 'MacOS', executableName));
  assert(executable.startsWith(`${installedBundle}${path.sep}`), 'App executable escaped the copied bundle');
  await access(executable, constants.X_OK);
  const binaryArchitecture = await command('/usr/bin/lipo', ['-archs', executable]);
  assert.equal(binaryArchitecture, architecture, 'Installed executable architecture');
  report.bundle = { path: installedBundle, identifier, version, executable, architecture: binaryArchitecture };

  await launch(executable);
  const received = await waitForNativeReport();
  assert.equal(received.runId, runId, 'Native receipt must belong to this run');
  assert.match(received.source, /^tauri:\/\/localhost(?:\/|\/index\.html)?$/, 'Native receipt must come from the packaged main page');
  assert.match(received.userAgent, /Macintosh.*AppleWebKit\//, 'Native receipt must come from the macOS WKWebView');
  report.source = received.source;
  report.userAgent = received.userAgent;
  report.tools = received.tools;
  report.smokeTools = received.smokeTools;
  report.pageErrors = received.pageErrors;
  assert(!received.error, received.error);
  assert.deepEqual(Object.keys(received.smokeTools).sort(), toolIds, 'Native receipt must include a launch/return smoke result for every catalog tool');
  for (const id of toolIds) {
    const result = received.smokeTools[id];
    console.log(`${result.opened && result.returned ? 'SMOKE PASS' : 'SMOKE FAIL'} ${id}${result.error ? ` — ${result.error}` : ''}`);
  }
  const smokeFailures = toolIds.filter(id => received.smokeTools[id].opened !== true || received.smokeTools[id].returned !== true);
  assert.deepEqual(smokeFailures, [], 'One or more installed tool surfaces failed launch/return smoke checks');
  report.installedAcceptance.surfaceSmoke.status = 'passed';

  assert.deepEqual(Object.keys(received.tools).sort(), functionalTools.slice().sort(), 'Native receipt must contain all six detailed functional checks');
  for (const id of functionalTools) {
    const result = received.tools[id];
    console.log(`${result.passed === true ? 'FUNCTIONAL PASS' : 'FUNCTIONAL FAIL'} ${id}${result.error ? ` — ${result.error}` : ''}`);
  }
  const pageNumber = received.tools['pdf-page-number'];
  assert.equal(pageNumber.invalidRangeRejected, true, 'PDF page numbering must report an invalid out-of-bounds range');
  const expectedOutput = path.join(runDirectory, 'PDF_Page_Number', 'macos-page-number-acceptance.pdf');
  assert.equal(await realpath(pageNumber.outputPath), expectedOutput, 'Numbered PDF was written to the isolated QA output folder');
  const numberedPdfBytes = await readFile(expectedOutput);
  await withPdf(numberedPdfBytes, async document => {
    assert.equal(document.numPages, 3, 'Numbering must preserve the input PDF page count');
    for (let number = 7; number <= 9; number += 1) {
      const page = await document.getPage(number - 6);
      const { items } = await page.getTextContent();
      assert.ok(items.some(item => item.str.replace(/\s/g, '') === `第${number}页`),
        `The exported PDF must contain page number ${number}`);
    }
  });
  report.installedAcceptance.toolDetails.status = 'passed';
  assert.deepEqual(received.pageErrors, [], 'The packaged page logged unhandled errors');
  assert.deepEqual(functionalTools.filter(id => received.tools[id].passed !== true), [], 'One or more detailed functional scenarios failed');
  report.installedAcceptance.functionalScenarios.status = 'passed';
  report.passed = true;
} catch (error) {
  report.error = error.message;
} finally {
  try {
    await stopApp();
    if (mounted) await command('/usr/bin/hdiutil', ['detach', mount]);
  } catch (error) {
    report.cleanupError = error.message;
    report.passed = false;
  }
  await writeFile(path.join(runDirectory, 'report.json'), JSON.stringify(report, null, 2));
}

if (!report.passed) {
  console.error(report.error ?? report.cleanupError);
  process.exitCode = 1;
}
