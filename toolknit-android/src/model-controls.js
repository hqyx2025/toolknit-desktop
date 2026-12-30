import { hasModel, installModel, modelInfo, removeModel } from './local-models.js';

export const modelControls = `<details class="model-controls"><summary>离线模型</summary>
  <p class="model-source muted"></p><div class="actions"><button class="secondary model-install" type="button">下载模型</button>
  <button class="secondary model-cancel" type="button" disabled>暂停下载</button>
  <button class="secondary model-remove" type="button" disabled>删除模型</button></div>
  <p class="model-status status" role="status"></p></details>`;

export function bindModelControls(root, modelId, changed) {
  const source = root.querySelector('.model-source');
  const status = root.querySelector('.model-status');
  const download = root.querySelector('.model-install');
  const pause = root.querySelector('.model-cancel');
  const remove = root.querySelector('.model-remove');
  let active;
  let revision = 0;
  let model;
  let installed = false;
  async function update() {
    const id = modelId();
    const current = ++revision;
    const info = modelInfo(id);
    const amount = Math.ceil(info.weights.reduce((sum, [, bytes]) => sum + bytes, 0) / 1024 / 1024);
    if (model !== id) { model = id; status.textContent = ''; }
    source.textContent = `${info.repo} · 约 ${amount} MiB · 下载后可离线运行`;
    if (active) { download.disabled = remove.disabled = true; pause.disabled = false; return; }
    let present;
    try { present = await hasModel(id); }
    catch { status.textContent = '设备无法打开本地模型缓存'; }
    if (current !== revision || !root.isConnected) return;
    installed = Boolean(present);
    download.disabled = installed;
    remove.disabled = !installed && !await caches.has(`toolknit-model-${id}-${info.revision}`).catch(() => false);
    pause.disabled = true;
    if (installed) status.textContent = '模型已安装';
    changed?.(installed);
  }
  download.onclick = async () => {
    if (active || installed) return;
    const id = modelId();
    const controller = new AbortController();
    active = controller;
    void update();
    try {
      await installModel(id, controller.signal, percent => {
        if (modelId() === id) status.textContent = `下载并校验模型 ${Math.round(percent)}%`;
      });
      status.textContent = '模型已安装';
    } catch (error) {
      status.textContent = controller.signal.aborted ? '已暂停，可再次点击下载继续' : String(error?.message || error);
    } finally { active = null; void update(); }
  };
  pause.onclick = () => active?.abort();
  remove.onclick = async () => {
    try { await removeModel(modelId()); status.textContent = '模型已删除'; }
    catch { status.textContent = '无法删除模型'; }
    void update();
  };
  const observer = new MutationObserver(() => {
    if (!root.isConnected) { observer.disconnect(); active?.abort(); }
  });
  observer.observe(root.closest('#page'), { childList: true });
  void update();
  return update;
}
