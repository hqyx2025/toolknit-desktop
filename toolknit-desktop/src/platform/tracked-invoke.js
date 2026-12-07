import { createWordHistory, updateWordHistory } from '../app/word-conversion-history.js';
import { wordErrorCode } from '../features/word-to-pdf/core.js';
import { createBatchHistory, sanitizeBatchHistory, prepareBatchHistory, recordBatchProgress, batchRecoveryArgs } from '../app/batch-conversion-history.js';
// Explicit allowlist keeps reads, credentials, and binary output payloads out of history.
const COMMANDS = {
  convert_word_to_pdf: ['Word → PDF', 'word-to-pdf', 'cancel_word_to_pdf'],
  convert_image_batch: ['图片格式转换 / Image conversion', 'image-convert', 'cancel_convert'],
  compress_image_batch: ['图片压缩 / Image compression', 'image-compress', 'cancel_convert'],
  convert_audio_batch: ['音频转换 / Audio conversion', 'audio-convert', 'cancel_convert'],
  convert_video_batch: ['视频转换 / Video conversion', 'video-convert', 'cancel_convert'],
};

function protectedWordError(error) {
  const code = wordErrorCode(error);
  return code === 'render-failed' ? 'word-render:encryption-failed' : `word-render:${code}`;
}

export function resultOutputs(value) {
  const paths = new Set();
  function visit(item, key = '') {
    if (typeof item === 'string' && /^(output_path|output_dir|outputPath|outputDir|output_paths|path)$/.test(key) && item) paths.add(item);
    else if (Array.isArray(item)) item.forEach(child => visit(child, key));
    else if (item && typeof item === 'object') Object.entries(item).forEach(([name, child]) => visit(child, name));
  }
  visit(value); return [...paths];
}

export function createTrackedInvoke({ invoke, listen, center, isEnabled = () => true }) {
  let tail = Promise.resolve();
  let active = null;
  const operations = new Set();
  async function trackedInvoke(command, args, options) {
    if (command === 'cancel_word_to_pdf') {
      const owner = [...operations].find(item => item.tool === 'word-to-pdf' && item.args?.jobId === args?.jobId);
      if (owner) return center.cancel(owner.id);
    }
    if (command === 'cancel_convert' && args?.toolknitTaskTool) {
      const owner = [...operations].reverse().find(item => item.tool === args.toolknitTaskTool);
      if (owner) return center.cancel(owner.id);
      // An untracked tool must not cancel a conversion owned by a different page.
      if (active) return false;
      return invoke(command, {}, options);
    }
    if (['cancel_convert', 'cancel_word_to_pdf'].includes(command) && active
      && (command === 'cancel_convert' && active.command !== 'convert_word_to_pdf'
        || command === 'cancel_word_to_pdf' && active.command === 'convert_word_to_pdf' && args?.jobId === active.args?.jobId)) {
      return center.cancel(active.id);
    }
    const spec = COMMANDS[command];
    if (!spec || !isEnabled()) return invoke(command, args, options);
    const sensitive = command === 'convert_word_to_pdf' && Boolean(args?.encryption);
    const restoring = command !== 'convert_word_to_pdf' && Boolean(args?.toolknitRecovery);
    let recovery = command === 'convert_word_to_pdf' ? createWordHistory(args)
      : restoring ? sanitizeBatchHistory(args.toolknitRecovery) : createBatchHistory(command,args);
    if (restoring) {
      if (!recovery || recovery.command !== command) throw new Error('batch-history:invalid-recovery');
      const { toolknitRecovery, ...nativeArgs } = batchRecoveryArgs(recovery);
      args = nativeArgs;
    }
    let cancelled = false, started = false, cancellation, unlisten;
    const cancelledError = () => Object.assign(new Error('已取消 / Cancelled'), { code: 'CANCELLED' });
    const previous = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    const task = center.begin({ label: spec[0], tool: spec[1], recovery,
      cancel: async () => {
        if (!started) {
          cancelled = true;
          if (sensitive) args.encryption.password = '';
          task.fail(cancelledError());
          return;
        }
        // A request is not confirmation: failed cancellation leaves the job
        // running and allows another attempt. Keep ownership until it settles
        // so a late global cancel cannot target the next queued conversion.
        if (!cancellation) cancellation = Promise.resolve().then(() => invoke(spec[2],
          command === 'convert_word_to_pdf' ? { jobId: args.jobId } : {})).then(result => {
          if (result === false) throw new Error('取消请求未被接受 / Cancellation was not accepted');
          cancelled = true;
        });
        const pending = cancellation;
        try { await pending; } finally { if (cancellation === pending) cancellation = null; }
      },
      retry: sensitive || command === 'convert_word_to_pdf' && recovery ? undefined
        : () => recovery?.kind === 'batch' ? trackedInvoke(command,batchRecoveryArgs(recovery),options)
          : trackedInvoke(command, { ...args, ...(command === 'convert_word_to_pdf' ? { jobId: crypto.randomUUID() } : {}) }, options)
    });
    const operation = { id: task.id, tool: spec[1], args }; operations.add(operation);
    if (command !== 'convert_word_to_pdf') args = { ...args, taskId: task.id };
    task.queued();
    try {
      await previous;
      if (cancelled) throw cancelledError();
      task.start();
      if (recovery?.kind === 'batch') {
        try { recovery = await prepareBatchHistory(recovery,invoke,{restoring}); }
        catch (error) { if (restoring) throw error; recovery = null; }
        if (cancelled) throw cancelledError();
        task.recovery?.(recovery);
      }
      try {
        unlisten = await listen(command === 'convert_word_to_pdf' ? 'word-to-pdf-progress' : 'convert-task-progress', event => {
          const value = event?.payload || {};
          if (command === 'convert_word_to_pdf' && (value.job_id ?? value.jobId) !== args.jobId) return;
          if (command !== 'convert_word_to_pdf' && value.task_id !== task.id) return;
          if (recovery?.kind === 'batch') {
            const next = recordBatchProgress(recovery,args.inputPaths,value);
            if (next !== recovery) { recovery = next; task.recovery?.(recovery); }
          } else if (recovery && value.file) { recovery = updateWordHistory(recovery, value.file); task.recovery?.(recovery); }
          const percent = value.percent ?? (command !== 'convert_word_to_pdf' && value.total > 0
            ? (Math.max(0,Number(value.current)-1)+Math.max(0,Math.min(1,Number(value.progress)||0)))/value.total*100
            : value.progress ?? (value.total > 0 ? value.current / value.total * 100 : null));
          task.progress(percent, value.message || value.current_file || value.file_name || '');
        });
      } catch { /* progress is optional */ }
      if (cancelled) throw cancelledError();
      started = true;
      active = { command, args, id: task.id };
      const result = await invoke(command, args, options, id => {
        if (!cancelled) task.incident?.(id);
      });
      if (cancellation) await cancellation.catch(() => {});
      const inputs = Array.isArray(args?.inputPaths) ? args.inputPaths : [];
      const allSucceeded = inputs.length > 0 && (command === 'convert_word_to_pdf'
        ? result?.files?.length === inputs.length && result.files.every(file => file.status === 'success')
        : Number(result?.fail_count) === 0 && Number(result?.success_count) === inputs.length);
      if (recovery?.kind === 'batch') {
        if (allSucceeded) {
          recovery = sanitizeBatchHistory({ ...recovery, files: recovery.files.map(file => args.inputPaths.includes(file.inputPath) ? { ...file,status:'success' } : file) });
        }
        task.recovery?.(recovery);
      } else if (recovery) { for (const file of result?.files || []) recovery = updateWordHistory(recovery, file); task.recovery?.(recovery); }
      started = false;
      const outputs = resultOutputs(result);
      if (result?.cancelled || cancelled && !allSucceeded) task.fail(cancelledError(), { outputs });
      else if (Number(result?.fail_count) > 0 || result?.files?.some(row => row.status === 'failed')) {
        const errors = result.errors || result.files?.filter(row => row.error).map(row => row.error) || [];
        const message = sensitive
          ? errors.map(protectedWordError).join('\n') || protectedWordError()
          : errors.join('\n') || '部分文件处理失败 / Some files failed';
        task.fail(new Error(message), { outputs });
      } else if (recovery?.kind === 'batch' && recovery.files.some(file => file.status !== 'success')) {
        task.fail(Object.assign(new Error('任务未全部完成 / Task did not finish all files'), { code: 'CANCELLED' }), { outputs });
      } else task.finish({ outputs });
      return result;
    } catch (error) {
      if (cancellation) await cancellation.catch(() => {});
      const safeError = cancelled ? cancelledError() : sensitive ? new Error(protectedWordError(error)) : error;
      task.fail(cancelled ? Object.assign(new Error('Cancelled'), { code: 'CANCELLED' }) : safeError,
        { outputs: recovery?.kind === 'batch' && recovery.files.some(file=>file.status==='success') ? [recovery.outputDir] : [] }); throw safeError;
    } finally {
      if (cancellation) await cancellation.catch(() => {});
      if (sensitive) args.encryption.password = '';
      try { unlisten?.(); } catch {}
      operations.delete(operation); if (active?.args === args) active = null; release();
    }
  }
  center.setRecoveryRunner?.(history => trackedInvoke(history.command,batchRecoveryArgs(history)));
  return trackedInvoke;
}
