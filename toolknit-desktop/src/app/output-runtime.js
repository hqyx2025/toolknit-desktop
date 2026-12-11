import { getLocalStorage } from '../platform/safe-storage.js';
import { reportFeatureFailure } from '../platform/feature-diagnostics.js';
export const OUTPUT_ROOT_KEY = 'toolknit.output-root.v1';

function joinOutputSubFolder(root, child) {
  const base = String(root || '').trim();
  const separator = /^[a-z]:\\|^\\\\/i.test(base) ? '\\' : '/';
  const normalizedChild = String(child || '')
    .replace(/[\\/]+/g, separator)
    .replace(separator === '\\' ? /^\\+|\\+$/g : /^\/+|\/+$/g, '');
  const normalizedRoot = base.replace(separator === '\\' ? /[\\/]+$/ : /\/+$/, '');
  return normalizedChild ? normalizedRoot + separator + normalizedChild : base;
}

export function displayFilesystemPath(path) {
  const value = String(path || '').trim();
  if (!value) return '';
  const cleaned = value
    .replace(/^\\\\\?\\UNC\\/i, '\\\\')
    .replace(/^\\\\\?\\/i, '')
    .replace(/^\/\/\?\/UNC\//i, '//')
    .replace(/^\/\/\?\//i, '');
  const windowsPath = /^[a-z]:[\\/]/i.test(cleaned) || /^\\\\/.test(cleaned) || /^\/\//.test(cleaned);
  return windowsPath ? cleaned.replace(/\//g, '\\') : cleaned;
}

function outputParentFolder(outputPath) {
  const value = String(outputPath || '').trim();
  if (!value) return '';
  if (/^\/[^/]|^\/$/.test(value)) {
    const normalized = value.replace(/\/+$/, '') || '/';
    return normalized.slice(0, normalized.lastIndexOf('/')) || '/';
  }
  const normalized = value.replace(/[\\/]+$/, '');
  const parent = normalized.replace(/[/\\][^/\\]+$/, '');
  return parent && parent !== normalized ? parent : normalized;
}

/** Shared output-root persistence and safe output reveal/open behavior. */
export function createOutputRuntime({
  isTauri = false,
  tauriCorePromise,
  storage = getLocalStorage(),
  windowRef = globalThis.window,
  notify = () => {},
  translate = key => key
} = {}) {
  const configuredRoot = () => {
    try { return storage?.getItem(OUTPUT_ROOT_KEY)?.trim() || ''; } catch { return ''; }
  };

  const syncConfiguredRoot = async () => {
    if (!isTauri) return;
    try {
      const { invoke } = await tauriCorePromise;
      const browserRoot = configuredRoot();
      let nativeRoot = await invoke('get_output_root');
      if (!nativeRoot && browserRoot) {
        await invoke('set_output_root', { outputDir: browserRoot });
        nativeRoot = browserRoot;
      }
      if (nativeRoot) storage?.setItem(OUTPUT_ROOT_KEY, nativeRoot);
      else storage?.removeItem(OUTPUT_ROOT_KEY);
    } catch (error) { reportFeatureFailure('output-settings', 'sync-root', error); }
  };

  const getOutputDir = async subFolder => {
    let root = configuredRoot();
    if (isTauri) {
      try {
        const { invoke } = await tauriCorePromise;
        const nativeRoot = await invoke('get_output_root');
        root = typeof nativeRoot === 'string' ? nativeRoot.trim() : '';
        if (root) storage?.setItem(OUTPUT_ROOT_KEY, root);
        else storage?.removeItem(OUTPUT_ROOT_KEY);
      } catch (error) { reportFeatureFailure('output-settings', 'read-root', error); }
    }
    if (root) return joinOutputSubFolder(root, subFolder);
    if (!isTauri) return joinOutputSubFolder('~/Downloads/ToolKnit', subFolder);
    try {
      const { invoke } = await tauriCorePromise;
      const defaultRoot = await invoke('get_default_output_root');
      if (typeof defaultRoot !== 'string' || !defaultRoot.trim()) {
        throw new Error('Cannot find a default output folder');
      }
      return joinOutputSubFolder(defaultRoot, subFolder);
    } catch (error) {
      reportFeatureFailure('output-settings', 'default-root', error);
      throw error;
    }
  };

  const openFolder = async outputPath => {
    if (!isTauri || !outputPath) return false;
    const targetPath = String(outputPath).trim();
    if (!targetPath) return false;
    try {
      const { invoke } = await tauriCorePromise;
      await invoke('open_path', { path: targetPath });
      return true;
    } catch (error) {
      reportFeatureFailure('output-settings', 'open-root', error);
      notify(translate('common.openFolderFailed'));
      return false;
    }
  };

  return Object.freeze({
    configuredRoot,
    displayFilesystemPath,
    displayOutputParentFolder: path => displayFilesystemPath(outputParentFolder(path)),
    getOutputDir,
    openFolder,
    outputParentFolder,
    syncConfiguredRoot
  });
}
