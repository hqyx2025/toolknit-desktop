import assert from 'node:assert/strict';
import { createTaskCenter } from '../src/app/task-center.js';
import { createTrackedInvoke } from '../src/platform/tracked-invoke.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const args = { inputPaths: ['C:/audit/first.png', 'C:/audit/second.png'], outputDir: 'C:/audit/output', targetFormat: 'PNG' };
const success = { success_count: 2, fail_count: 0, output_dir: args.outputDir };
function harness({ command = 'convert_image_batch', input = args } = {}) {
  const center = createTaskCenter(), runs = [], cancels = [], listeners = new Map();
  const tracked = createTrackedInvoke({ center, listen: async (event, fn) => { listeners.set(event, fn); return () => listeners.delete(event); },
    invoke: async (name, payload) => {
      if (name === 'inspect_conversion_sources') return payload.inputPaths.map(inputPath => ({ inputPath, stamp: '1:2:3' }));
      const pending = deferred();
      (name.startsWith('cancel_') ? cancels : runs).push({ ...pending, name, payload });
      return pending.promise;
    } });
  const begin = () => tracked(command, input);
  const row = () => center.list()[0];
  const progress = current => listeners.get('convert-task-progress')?.({ payload: { task_id: runs[0].payload.taskId,
    current, total: input.inputPaths.length, file_name: input.inputPaths[current - 1].split('/').pop(), status: 'done', progress: 1 } });
  return { center, tracked, runs, cancels, begin, row, progress };
}

// A rejected cancellation does not poison a later successful native result.
{
  const h = harness(), run = h.begin(); await tick();
  const cancel = h.center.cancel(h.row().id); await tick();
  h.cancels[0].reject(new Error('Cancellation IPC unavailable'));
  assert.equal(await cancel, false); assert.equal(h.row().state, 'running'); assert(h.row().canCancel);
  h.runs[0].resolve(success); await run;
  assert.equal(h.row().state, 'succeeded'); assert.equal(h.row().canRecover, false);
  assert.deepEqual(h.row().recovery.files.map(file => file.status), ['success', 'success']); h.center.dispose();
}

// Retrying cancellation after failure works, and partial checkpoints survive.
{
  const h = harness(), run = h.begin(); await tick(); h.progress(1);
  let cancel = h.center.cancel(h.row().id); await tick(); h.cancels[0].reject(new Error('first request failed'));
  assert.equal(await cancel, false);
  cancel = h.center.cancel(h.row().id); await tick(); h.cancels[1].resolve(); assert.equal(await cancel, true);
  h.runs[0].resolve({ success_count: 1, fail_count: 0, cancelled: true, output_dir: args.outputDir }); await run;
  assert.equal(h.row().state, 'cancelled'); assert(h.row().canRecover);
  assert.deepEqual(h.row().recovery.files.map(file => file.status), ['success', 'pending']); h.center.dispose();
}

// Cancelling queued work never invokes the global native cancellation command.
{
  const h = harness(), first = h.begin(); await tick();
  const queued = h.begin().catch(error => error); await tick();
  assert.equal(await h.center.cancel(h.row().id), true); assert.equal(h.cancels.length, 0);
  h.runs[0].resolve(success); await first; assert.equal((await queued).code, 'CANCELLED');
  assert.equal(h.runs.length, 1); h.center.dispose();
}

// Finishing while cancellation is in flight keeps ownership until the IPC
// settles. A successful completion wins; the late cancel cannot kill job two.
for (const rejectCancellation of [false, true]) {
  const h = harness(), first = h.begin(); await tick(); const firstId = h.row().id;
  const cancel = h.tracked('cancel_convert', { toolknitTaskTool: 'image-convert' }); await tick();
  const second = h.begin(); await tick(); h.runs[0].resolve(success); await tick();
  assert.equal(h.runs.length, 1, 'queue is held while old cancellation is pending');
  if (rejectCancellation) h.cancels[0].reject(new Error('late rejected cancellation')); else h.cancels[0].resolve();
  assert.equal(await cancel, !rejectCancellation); await first; await tick();
  const completed = h.center.list().find(row => row.id === firstId);
  assert.equal(completed.state, 'succeeded'); assert.equal(completed.canRecover, false);
  assert.equal(h.runs.length, 2); h.runs[1].resolve(success); await second; h.center.dispose();
}

// A process rejection before cancellation acknowledgment still gets the final
// confirmed cancellation state, and native false does not count as acceptance.
{
  const h = harness(), run = h.begin().catch(error => error); await tick();
  const cancel = h.center.cancel(h.row().id); await tick(); h.runs[0].reject(new Error('process stopped')); await tick();
  h.cancels[0].resolve(); await cancel; assert.equal((await run).code, 'CANCELLED');
  assert.equal(h.row().state, 'cancelled'); h.center.dispose();
}
{
  const h = harness(), run = h.begin(); await tick();
  const cancel = h.center.cancel(h.row().id); await tick(); h.cancels[0].resolve(false);
  assert.equal(await cancel, false); assert.equal(h.row().state, 'running');
  h.runs[0].resolve(success); await run; assert.equal(h.row().state, 'succeeded'); h.center.dispose();
}

// Word jobs use their own cancellation identity; successful encrypted jobs
// clear the password and preserve the real final per-file result in a race.
{
  const input = { inputPaths: ['C:/audit/source.docx'], jobId: 'audit-word', encryption: { password: 'test-secret' } };
  const h = harness({ command: 'convert_word_to_pdf', input }), run = h.begin(); await tick();
  const cancel = h.tracked('cancel_word_to_pdf', { jobId: input.jobId }); await tick();
  assert.deepEqual(h.cancels[0].payload, { jobId: input.jobId }); h.cancels[0].resolve(); await cancel;
  h.runs[0].resolve({ files: [{ inputPath: input.inputPaths[0], status: 'success', outputPath: 'C:/audit/output/source.pdf' }] }); await run;
  assert.equal(h.row().state, 'succeeded'); assert.equal(input.encryption.password, '');
  assert.equal(h.row().recovery.files[0].status, 'success'); h.center.dispose();
}

// A sensitive Word job also retains the shared queue until its cancellation
// IPC settles, without leaking its secret into history or the next request.
for (const rejectCancellation of [false, true]) {
  const input = { inputPaths: ['C:/audit/source.docx'], jobId: 'audit-sensitive-race', encryption: { password: 'test-secret' } };
  const h = harness({ command: 'convert_word_to_pdf', input }), first = h.begin(); await tick();
  const firstId = h.row().id;
  const cancel = h.tracked('cancel_word_to_pdf', { jobId: input.jobId }); await tick();
  const second = h.tracked('convert_image_batch', args); await tick();
  h.runs[0].resolve({ files: [{ inputPath: input.inputPaths[0], status: 'success', outputPath: 'C:/audit/output/source.pdf' }] });
  await tick();
  assert.equal(h.runs.length, 1, 'sensitive job retains ownership while cancellation is pending');
  assert(!JSON.stringify(h.center.list()).includes('test-secret'), 'history never includes the password');
  if (rejectCancellation) h.cancels[0].reject(new Error('late Word cancellation rejected')); else h.cancels[0].resolve();
  assert.equal(await cancel, !rejectCancellation); await first; await tick();
  assert.equal(input.encryption.password, '');
  assert.equal(h.center.list().find(row => row.id === firstId).state, 'succeeded');
  assert.equal(h.runs.length, 2); assert.equal(h.runs[1].name, 'convert_image_batch');
  assert.equal(h.cancels.length, 1); assert.deepEqual(h.cancels[0].payload, { jobId: input.jobId });
  assert(!JSON.stringify(h.runs[1].payload).includes('test-secret'));
  h.runs[1].resolve(success); await second;
  assert.equal(h.center.list().find(row => row.id !== firstId).state, 'succeeded'); h.center.dispose();
}
console.log('Tracked cancellation: rejected IPC, retry, partial checkpoints, queued cancellation, completion races, ownership and Word identity passed.');
