const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'src-tauri', 'resources', 'qpdf');
const destination = path.join(root, 'cli', 'vendor', 'qpdf');
const whisperSource = path.join(root, 'src-tauri', 'resources', 'whisper', 'Release');
const whisperLegalSource = path.join(root, 'src-tauri', 'resources', 'whisper');
const whisperDestination = path.join(root, 'cli', 'vendor', 'whisper');
const whisperFiles = [
  'whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll',
  'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll',
  'ggml-cpu-alderlake.dll', 'ggml-cpu-cannonlake.dll', 'ggml-cpu-cascadelake.dll',
  'ggml-cpu-haswell.dll', 'ggml-cpu-icelake.dll', 'ggml-cpu-sandybridge.dll',
  'ggml-cpu-skylakex.dll', 'ggml-cpu-sse42.dll', 'ggml-cpu-x64.dll'
];
const macWhisperLibraries = ['libggml-base.dylib', 'libggml-cpu.dylib', 'libggml.dylib', 'libwhisper.dylib'];
const whisperLegalFiles = ['LICENSE.txt', 'NOTICE.txt', 'RUNTIME-NOTICE.txt', 'msvc-runtime.json'];
const coreSource = path.join(root, 'src');
const coreDestination = path.join(root, 'cli', 'lib', 'core');
const sharedSource = path.join(root, 'shared');
const sharedDestination = path.join(root, 'cli', 'lib', 'shared');
const guideSource = path.join(root, 'docs');
const guideDestination = path.join(root, 'cli', 'guides');
const guideFiles = [
  'CLI_CAPABILITIES.md',
  'CLI_CAPABILITIES.json',
  'agent-guide.zh-CN.md',
  'agent-guide.en.md',
  'orcarouter.zh-CN.md',
  'orcarouter.en.md',
  'ai-document-project-spec.md',
  'ai-document-project.schema.json'
];
const fontSource = path.join(root, 'public', 'assets', 'fonts');
const fontDestination = path.join(root, 'cli', 'resources', 'fonts');
const fontFiles = ['NotoSansSC-Regular.ttf', 'NotoSansSC-Semibold.ttf'];
const coreFiles = [
  'features/pdf-to-word/ai-runtime.js',
  'features/markdown-editor/core.js',
  'ai-polish-core.js',
  'ai-translate-core.js',
  'features/pdf-ai-markdown/pipeline.js',
  'features/pdf-ai-markdown/core.js',
  'features/pdf-ai-markdown/ai-messages.js',
  'features/pdf-ai-markdown/markdown-serializer.js',
  'features/image-to-pdf/core.js',
  'features/image-color-replace/core.js',
  'features/icon-generator/core.js',
  'core/image-resolution.js',
  'pdf-page-number-core.js',
  'word-watermark-core.js',
  'word-encryption-core.js',
  'word-watermark-image.js',
  'features/pdf-crop/core.js',
  'features/pdf-text-extract/core.js',
  'features/pdf-text-extract/table-grid.js',
  'core/pdf-scan.js',
  'core/pdf-page-copy.js',
  'shared/scanned-pdf-writer.js',
  'text-format-core.js',
  'features/developer-toolbox/core.js',
  'features/bmi-calculator/core.js',
  'features/mortgage-calculator/core.js',
  'features/interest-calculator/core.js',
  'features/color-space-compare/core.js',
  'pdf-merge-core.js',
  'pdf-document-structure.js',
  'pdf-split-core.js',
  'pdf-rotate-core.js',
  'pdf-encrypt-core.js',
  'pdf-decrypt-core.js',
  'pdf-compress-core.js',
  'core/pdf-compression.js',
  'core/pdf-raster-candidate.js',
  'core/limits/bytes.js',
  'core/image-dimensions.js',
  'core/limits/pdf.js',
  'core/limits/ai.js',
  'core/limits/image.js',
  'core/limits/markdown.js',
  'pdf-enhance-core.js',
  'pdf-enhance-engine.js',
  'pdf-to-image-core.js',
  'ppt-image-extract-core.js',
  'ppt-text-extract-core.js',
  'ppt-compress-core.js',
  'ppt-render-core.js',
  'ppt-outline-core.js',
  'ppt-draft-core.js',
  'ppt-draft-export.js',
  'ppt-draft-package.js',
  'ppt-draft-slide-dispatch.js',
  'audio-convert-core.js',
  'audio-clip-core.js',
  'audio-extract-core.js',
  'video-convert-core.js',
  'video-frame-core.js',
  'video-gif-core.js',
  'image-stitch-core.js',
  'text-stats-core.js',
  'teleprompter-core.js',
  'core/chinese-text.js',
  'core/opencc/t2s.json',
  'core/opencc/LICENSE.txt',
  'core/opencc/NOTICE.txt',
  'color-extractor-core.js',
  'bpm-detect-core.js',
  'ai-doc-core.js',
  'ai-doc-project-core.js',
  'ai-provider-core.js',
  'core/bounded-response.js',
  'ai-table-core.js',
  'ai-table-project-core.js',
  'ai-doc-pdf-core.js',
  'pdf-lib-fontkit.js'
];
// Only platform-free engine modules are copied, never their UI controllers.
for (const directory of ['features/pdf-to-word/core', 'features/pdf-to-word/adapters']) {
  for (const entry of fs.readdirSync(path.join(coreSource, directory), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js')) coreFiles.push(`${directory}/${entry.name}`);
  }
}
const sharedFiles = [
  'task-contract.mjs',
  'task-runtime.mjs'
];
const lockPath = path.join(root, 'cli', '.stage-cli-resources.lock');

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireStageLock({ timeoutMs = 120000, staleMs = 300000 } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const startedAt = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
      return fd;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch (statError) {
        if (statError?.code !== 'ENOENT') throw statError;
        continue;
      }
      if (Date.now() - startedAt > timeoutMs) {
        throw new Error(`Timed out waiting for CLI resource staging lock: ${lockPath}`);
      }
      sleep(100);
    }
  }
}

function releaseStageLock(fd) {
  try { fs.closeSync(fd); } catch {}
  try { fs.rmSync(lockPath, { force: true }); } catch {}
}

function copyFileAtomic(sourceFile, destinationFile) {
  fs.mkdirSync(path.dirname(destinationFile), { recursive: true });
  const tempFile = `${destinationFile}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.copyFileSync(sourceFile, tempFile);
    try {
      fs.renameSync(tempFile, destinationFile);
    } catch (error) {
      // Windows cannot rename over an existing file. The staging lock keeps
      // this fallback serialized while copyFileSync replaces the destination.
      if (process.platform !== 'win32' || !['EEXIST', 'EPERM'].includes(error?.code)) throw error;
      fs.copyFileSync(tempFile, destinationFile);
    }
  } finally {
    try { fs.rmSync(tempFile, { force: true }); } catch {}
  }
}

const stageLockFd = acquireStageLock();
let stageLockReleased = false;
function releaseStageLockOnce() {
  if (stageLockReleased) return;
  stageLockReleased = true;
  releaseStageLock(stageLockFd);
}
process.once('exit', releaseStageLockOnce);

function requiredEnvironmentPath(name, description) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required to stage the macOS ${description}.`);
  if (!fs.existsSync(value)) throw new Error(`${name} points to a missing ${description}: ${value}`);
  return path.resolve(value);
}

function runMacTool(command, args) {
  execFileSync(command, args, { stdio: 'inherit' });
}

function stageMacRuntimes() {
  const target = process.env.TOOLKNIT_MACOS_TARGET;
  const architecture = process.env.TOOLKNIT_MACOS_ARCH;
  if (!target || !architecture || !['aarch64-apple-darwin', 'x86_64-apple-darwin'].includes(target)
    || !['arm64', 'x86_64'].includes(architecture)) {
    throw new Error('Set TOOLKNIT_MACOS_TARGET and TOOLKNIT_MACOS_ARCH to the matching macOS build target.');
  }
  const expectedTarget = architecture === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  if (target !== expectedTarget) throw new Error(`TOOLKNIT_MACOS_TARGET must be ${expectedTarget} for ${architecture}.`);
  if (process.platform !== 'darwin') throw new Error('macOS CLI runtimes must be staged on a macOS runner.');

  const qpdfSource = requiredEnvironmentPath('TOOLKNIT_MACOS_QPDF_PATH', 'qpdf executable');
  const qpdfLibrarySource = requiredEnvironmentPath('TOOLKNIT_MACOS_QPDF_LIBRARY', 'qpdf library');
  const whisperSource = requiredEnvironmentPath('TOOLKNIT_MACOS_WHISPER_PATH', 'whisper executable');
  const whisperFrameworksSource = requiredEnvironmentPath('TOOLKNIT_MACOS_WHISPER_FRAMEWORKS', 'whisper frameworks directory');
  const qpdfDirectory = path.join(root, 'cli', 'vendor', 'qpdf');
  const qpdfFrameworks = path.join(qpdfDirectory, 'Frameworks');
  const whisperDirectory = path.join(root, 'cli', 'vendor', 'whisper');
  const whisperFrameworks = path.join(whisperDirectory, 'Frameworks');
  fs.mkdirSync(qpdfFrameworks, { recursive: true });
  fs.mkdirSync(whisperFrameworks, { recursive: true });
  copyFileAtomic(qpdfSource, path.join(qpdfDirectory, 'qpdf'));
  copyFileAtomic(qpdfLibrarySource, path.join(qpdfFrameworks, 'libqpdf.30.dylib'));
  copyFileAtomic(whisperSource, path.join(whisperDirectory, 'whisper-cli'));
  for (const name of macWhisperLibraries) {
    const filePath = path.join(whisperFrameworksSource, name);
    if (!fs.existsSync(filePath)) throw new Error(`macOS whisper framework is missing: ${filePath}`);
    copyFileAtomic(filePath, path.join(whisperFrameworks, name));
  }
  fs.chmodSync(path.join(qpdfDirectory, 'qpdf'), 0o755);
  fs.chmodSync(path.join(whisperDirectory, 'whisper-cli'), 0o755);

  const macBinaries = [path.join(qpdfDirectory, 'qpdf'), path.join(qpdfFrameworks, 'libqpdf.30.dylib'),
    path.join(whisperDirectory, 'whisper-cli'), ...macWhisperLibraries.map(name => path.join(whisperFrameworks, name))];
  for (const filePath of macBinaries) runMacTool('lipo', [filePath, '-verify_arch', architecture]);

  const qpdf = path.join(qpdfDirectory, 'qpdf');
  const qpdfDependencies = execFileSync('otool', ['-L', qpdf], { encoding: 'utf8' }).split(/\r?\n/).slice(1);
  for (const line of qpdfDependencies) {
    const dependency = line.trim().split(' (', 1)[0];
    if (dependency.includes('libqpdf')) runMacTool('install_name_tool', ['-change', dependency, '@loader_path/Frameworks/libqpdf.30.dylib', qpdf]);
  }
  runMacTool('install_name_tool', ['-id', '@rpath/libqpdf.30.dylib', path.join(qpdfFrameworks, 'libqpdf.30.dylib')]);
  const whisperCli = path.join(whisperDirectory, 'whisper-cli');
  const whisperDependencies = execFileSync('otool', ['-L', whisperCli], { encoding: 'utf8' }).split(/\r?\n/).slice(1);
  for (const line of whisperDependencies) {
    const dependency = line.trim().split(' (', 1)[0];
    const frameworkName = macWhisperLibraries.find(name => dependency.endsWith(`/${name}`));
    if (frameworkName && dependency.startsWith('@loader_path/../Frameworks/')) {
      runMacTool('install_name_tool', ['-change', dependency, `@loader_path/Frameworks/${frameworkName}`, whisperCli]);
    }
  }
  for (const filePath of [...macBinaries]) runMacTool('codesign', ['--force', '--sign', '-', filePath]);
  runMacTool(qpdf, ['--version']);
  runMacTool(whisperCli, ['--help']);

  const runtimeRoot = path.dirname(qpdfSource);
  copyFileAtomic(path.join(runtimeRoot, 'licenses', 'qpdf', 'LICENSE.txt'), path.join(qpdfDirectory, 'LICENSE.txt'));
  copyFileAtomic(path.join(runtimeRoot, 'licenses', 'qpdf', 'NOTICE.md'), path.join(qpdfDirectory, 'NOTICE.md'));
  const whisperRuntime = path.dirname(path.dirname(path.dirname(whisperSource)));
  copyFileAtomic(path.join(whisperRuntime, 'licenses', 'whisper', 'LICENSE'), path.join(whisperDirectory, 'LICENSE.txt'));
  const manifest = {
    platform: 'darwin', architecture, target,
    qpdf: { executable: 'qpdf', version: execFileSync(qpdf, ['--version'], { encoding: 'utf8' }).trim(), library: 'Frameworks/libqpdf.30.dylib' },
    whisper: { executable: 'whisper-cli', frameworks: macWhisperLibraries.map(name => `Frameworks/${name}`) }
  };
  fs.writeFileSync(path.join(qpdfDirectory, 'macos-runtime-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

if (process.platform === 'darwin') {
  stageMacRuntimes();
} else {
if (!fs.existsSync(source)) {
  throw new Error(`qpdf resources are missing: ${source}`);
}
if (!fs.existsSync(whisperSource)) {
  throw new Error(`whisper resources are missing: ${whisperSource}`);
}
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.cpSync(source, destination, { recursive: true, force: true });
fs.mkdirSync(whisperDestination, { recursive: true });
for (const fileName of whisperFiles) {
  const filePath = path.join(whisperSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`whisper resource is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(whisperDestination, fileName));
}
for (const fileName of whisperLegalFiles) {
  const filePath = path.join(whisperLegalSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`whisper legal notice is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(whisperDestination, fileName));
}
copyFileAtomic(path.join(root, 'LICENSES', 'Download-Whisper-MIT.txt'), path.join(root, 'cli', 'LICENSES', 'Download-Whisper-MIT.txt'));
}
fs.mkdirSync(coreDestination, { recursive: true });
for (const fileName of coreFiles) {
  const filePath = path.join(coreSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`CLI core source is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(coreDestination, fileName));
}
fs.mkdirSync(sharedDestination, { recursive: true });
for (const fileName of sharedFiles) {
  const filePath = path.join(sharedSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`CLI shared source is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(sharedDestination, fileName));
}
fs.mkdirSync(guideDestination, { recursive: true });
for (const fileName of guideFiles) {
  const filePath = path.join(guideSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`CLI guide source is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(guideDestination, fileName));
}
fs.mkdirSync(fontDestination, { recursive: true });
for (const fileName of fontFiles) {
  const filePath = path.join(fontSource, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`CLI font resource is missing: ${filePath}`);
  copyFileAtomic(filePath, path.join(fontDestination, fileName));
}
for (const fileName of ['LICENSE', 'NOTICE', 'LICENSES/Apache-2.0.txt', 'LICENSES/MIT.txt']) {
  copyFileAtomic(path.join(root, fileName), path.join(root, 'cli', fileName));
}
for (const name of ['word-to-pdf.py', 'word_layout.py', 'word_font_metrics.py', 'word_fields.py']) {
  copyFileAtomic(path.join(root, 'src-tauri/resources/office', name), path.join(root, 'cli/resources/office', name));
}
copyFileAtomic(path.join(root, 'office-kernel/runtime.lock.json'), path.join(root, 'cli/resources/office/runtime.lock.json'));
releaseStageLockOnce();
console.log('Staged CLI runtime resources: qpdf, whisper binaries and legal notices, core modules, shared task contracts, guides, and fonts. FFmpeg is downloaded on demand by ToolKnit Desktop or resolved from PATH.');
