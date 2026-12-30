import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { exportSubtitles, parseSubtitles } from '@toolknit-desktop/features/workbench/subtitle-core.js';
import { simplifyChineseText } from '@toolknit-desktop/core/chinese-text.js';
import { isNative, mobileWorkspace } from './platform.js';
import { bindCopy, bindFilePicker, publishBytes, publishText } from './tool-ui.js';
import { modelControls, bindModelControls } from './model-controls.js';
import { runLocalModel } from './local-models.js';
import { drawImageInput } from './image-processing.js';
import { canvasPng } from './capture-tools.js';

const transcriptLimit = 180;

function renderBackground(page) {
  page.innerHTML = `<section class="section">
    <div id="background-picker"><button class="primary">选择照片</button><input type="file" hidden></div>
    <label>识别主体<select id="background-model"><option value="objects">通用物品</option><option value="portrait">人像</option></select></label>
    ${modelControls}<canvas class="background-preview touch-image" aria-label="抠图结果" hidden></canvas>
    <div class="actions"><button id="remove-background" class="primary" disabled>移除背景</button><button id="cancel-background" class="secondary" disabled>取消</button></div>
    <p role="status" class="status"></p><button class="secondary" id="save-background" disabled>保存透明 PNG</button></section>`;
  const root = page.querySelector('section');
  const canvas = root.querySelector('canvas');
  const run = root.querySelector('#remove-background');
  const cancel = root.querySelector('#cancel-background');
  const save = root.querySelector('#save-background');
  const mode = root.querySelector('#background-model');
  const status = root.querySelector(':scope > .status');
  let file;
  let installed = false;
  let active;
  const dispose = new MutationObserver(() => {
    if (!root.isConnected) { dispose.disconnect(); active?.abort(); }
  });
  dispose.observe(page, { childList: true });
  function display() {
    run.disabled = !file || !installed || Boolean(active);
    cancel.disabled = !active;
    save.disabled = canvas.hidden || Boolean(active);
  }
  const refresh = bindModelControls(root.querySelector('.model-controls'), () => mode.value, value => { installed = value; display(); });
  mode.onchange = () => { installed = false; display(); void refresh(); };
  bindFilePicker(root.querySelector('#background-picker'), {
    kind: 'image', accept: 'image/png,image/jpeg,image/webp',
    onFiles([input]) {
      if (active) return;
      file = input;
      canvas.hidden = true;
      status.textContent = `已选择 ${input.name}`;
      display();
    },
    onError: message => { status.textContent = message; }
  });
  cancel.onclick = () => active?.abort();
  run.onclick = async () => {
    if (!file || !installed || active) return;
    const controller = new AbortController();
    const modelId = mode.value;
    active = controller;
    display();
    const task = taskCenter.begin({ label: '图片背景移除', tool: 'bg-removal', cancel: () => controller.abort() });
    try {
      status.textContent = '正在加载离线抠图模型…';
      const image = await drawImageInput(file, bitmap => {
        const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
        const preview = new OffscreenCanvas(width, height);
        const context = preview.getContext('2d', { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0, width, height);
        return { rgba: context.getImageData(0, 0, width, height).data, width, height };
      });
      const result = await runLocalModel(modelId, image, controller.signal, percent => {
        task.progress(percent, '正在识别主体边界');
        status.textContent = '正在识别主体边界…';
      });
      canvas.width = result.width;
      canvas.height = result.height;
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(result.rgba), result.width, result.height), 0, 0);
      canvas.hidden = false;
      status.textContent = '抠图已完成';
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = controller.signal.aborted ? '已取消' : String(error?.message || error);
    } finally { active = null; taskCenter.flush(); display(); }
  };
  save.onclick = async () => {
    try { await publishBytes(await canvasPng(canvas), 'png', 'ToolKnit-background-removed', status); }
    catch (error) { status.textContent = String(error?.message || error); }
  };
}

function cuesFromResult(result, duration) {
  const cues = (result.chunks || []).flatMap(({ text, timestamp }, index) => {
    const start = Math.max(0, Math.round((timestamp?.[0] || 0) * 1000));
    const end = Math.min(Math.round(duration * 1000), Math.round((timestamp?.[1] ?? duration) * 1000));
    const clean = text.replace(/\s*\n\s*/g, ' ').trim();
    return clean && end > start ? [{ id: `cue-${index + 1}`, start, end, text: clean }] : [];
  });
  if (cues.length) return cues;
  if (!result.text?.trim()) throw new Error('没有检测到清晰的语音');
  return [{ id: 'cue-1', start: 0, end: Math.round(duration * 1000), text: result.text.trim().replace(/\s*\n\s*/g, ' ') }];
}

async function readRecording(status) {
  const bytes = new Uint8Array(status.bytes);
  for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
    const data = atob(await mobileWorkspace('record-read', { offset }));
    for (let i = 0; i < data.length; i++) bytes[offset + i] = data.charCodeAt(i);
  }
  const current = await mobileWorkspace('record-status');
  if (current.modified !== status.modified || current.bytes !== status.bytes) throw new Error('录音已更改，请重新载入');
  return bytes;
}

function renderSpeech(page, meeting) {
  const id = meeting ? 'meeting-notes' : 'transcription';
  const title = meeting ? '会议录音与纪要' : '音视频转文字';
  page.innerHTML = `<section class="section">
    ${meeting ? `<p id="recording-state" role="status"></p><div class="actions">
      <button class="primary" id="record-start">开始录音</button><button class="secondary" id="record-pause" disabled>暂停</button>
      <button class="secondary" id="record-stop" disabled>停止</button></div><div class="actions">
      <button class="secondary" id="record-load" disabled>载入上次录音</button><button class="secondary" id="record-save" disabled>保存音频</button>
      <button class="secondary" id="record-delete" disabled>删除录音草稿</button></div>` : ''}
    <div id="speech-file"><button class="secondary">导入音视频文件</button><input type="file" hidden></div>
    <audio controls class="media-preview" hidden></audio>
    ${modelControls}
    <label>语言<select id="speech-lang"><option value="">自动检测</option><option value="chinese">中文（简体结果）</option><option value="english">英语</option></select></label>
    <div class="actions"><button class="primary" id="speech-run" disabled>离线转写</button><button class="secondary" id="speech-cancel" disabled>取消</button></div>
    <p id="speech-status" class="status" role="status"></p>
    <label for="transcript">转写时间轴（SRT，可编辑）</label><textarea id="transcript" rows="11" maxlength="500000"></textarea>
    <div class="actions"><button class="secondary" id="copy-transcript">复制</button>
    <label>输出格式<select id="speech-format"><option value="text">TXT</option><option value="srt">SRT</option><option value="vtt">VTT</option><option value="markdown">Markdown</option></select></label>
    <button class="secondary" id="save-transcript">保存转写</button></div>
    ${meeting ? '<button class="secondary" id="save-meeting-draft">保存转写草稿</button><p id="meeting-ai-source" class="muted"></p><button id="make-minutes" class="secondary" disabled>将转写发送给 AI 生成纪要</button><label for="meeting-minutes">纪要</label><textarea id="meeting-minutes" rows="8"></textarea><button class="secondary" id="save-minutes">保存纪要 Markdown</button>' : ''}
    </section>`;
  const root = page.querySelector('section');
  const control = key => root.querySelector(`#${key}`);
  const output = control('transcript');
  const status = control('speech-status');
  const player = root.querySelector('audio');
  let installed = false;
  let active;
  let input;
  let audioUrl;
  let phase = 'idle';
  let timing;
  let profile;
  let lastAudio = 0;

  function display() {
    control('speech-run').disabled = !input || !installed || Boolean(active);
    control('speech-cancel').disabled = !active;
    if (meeting && isNative) control('make-minutes').disabled = !profile?.endpoint || !output.value.trim() || Boolean(active);
  }
  function choose(file) {
    input = file;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(new Blob([file.bytes]));
    player.src = audioUrl;
    player.hidden = false;
    status.textContent = `已选择 ${file.name}`;
    display();
  }
  bindModelControls(root.querySelector('.model-controls'), () => 'speech', value => { installed = value; display(); });
  bindFilePicker(control('speech-file'), {
    accept: 'audio/*,video/*',
    onFiles: ([file]) => { if (!active) choose(file); },
    onError: message => { status.textContent = message; }
  });
  const observer = new MutationObserver(() => {
    if (!root.isConnected) {
      observer.disconnect();
      active?.abort();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      player.pause();
      clearTimeout(timing);
    }
  });
  observer.observe(page, { childList: true });

  async function monitor() {
    if (!root.isConnected) return;
    try {
      const value = await mobileWorkspace('record-status');
      if (!root.isConnected) return;
      phase = value.phase;
      const elapsed = Math.floor(value.elapsed / 1000);
      control('recording-state').textContent = phase === 'idle' ? value.message || (value.bytes ? '有一份本地录音草稿' : '准备录音')
        : `${phase === 'paused' ? '已暂停' : '正在录音'} · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
      control('record-start').disabled = phase !== 'idle';
      control('record-pause').disabled = control('record-stop').disabled = phase === 'idle';
      control('record-pause').textContent = phase === 'paused' ? '继续' : '暂停';
      for (const name of ['record-load', 'record-save', 'record-delete']) control(name).disabled = phase !== 'idle' || !value.bytes;
      if (phase === 'idle' && lastAudio && lastAudio !== value.modified) status.textContent = '新录音已保存为本地草稿，可点击载入后转写';
      lastAudio = value.modified;
    } catch (error) { status.textContent = String(error?.message || error); }
    if (root.isConnected) timing = setTimeout(monitor, 800);
  }
  if (meeting && isNative) {
    const recordingAction = operation => async () => {
      try { await mobileWorkspace(operation); }
      catch (error) { status.textContent = String(error?.message || error); }
    };
    control('record-start').onclick = recordingAction('record-start');
    control('record-pause').onclick = () => recordingAction(phase === 'paused' ? 'record-resume' : 'record-pause')();
    control('record-stop').onclick = recordingAction('record-stop');
    control('record-delete').onclick = recordingAction('record-delete');
    async function lastFile() {
      const current = await mobileWorkspace('record-status');
      if (!current.bytes || current.phase !== 'idle') throw new Error('没有可用的录音草稿');
      return { bytes: await readRecording(current), name: 'meeting.m4a' };
    }
    control('record-load').onclick = async () => {
      try { choose(await lastFile()); }
      catch (error) { status.textContent = String(error?.message || error); }
    };
    control('record-save').onclick = async () => {
      try { await publishBytes((await lastFile()).bytes, 'm4a', 'ToolKnit-meeting-audio', status); }
      catch (error) { status.textContent = String(error?.message || error); }
    };
    control('save-meeting-draft').onclick = async () => {
      try {
        await mobileWorkspace('write-private', { slot: 'meeting-transcript', value: output.value });
        status.textContent = '转写草稿已保存';
      } catch (error) { status.textContent = String(error?.message || error); }
    };
    void mobileWorkspace('read-private', { slot: 'meeting-transcript' })
      .then(value => { if (!output.value && root.isConnected) { output.value = value; display(); } })
      .catch(() => {});
    void mobileWorkspace('ai-profile').then(value => {
      profile = value;
      control('meeting-ai-source').textContent = value.endpoint ? `纪要服务 ${value.endpoint}` : '如需生成纪要，请先在任意 AI 工具配置服务';
      display();
    }).catch(() => {});
    control('make-minutes').onclick = async () => {
      if (active || !profile?.endpoint || !output.value.trim()) return;
      if (output.value.length > 48000) { status.textContent = '转写超过纪要请求长度，请先选取所需段落'; return; }
      const controller = new AbortController();
      active = controller;
      display();
      try {
        const { generateAiText } = await import('./ai-tools.js');
        status.textContent = '正在生成纪要…';
        control('meeting-minutes').value = await generateAiText(profile,
          '按议题总结会议决定及行动项。每项附对应时间戳和简短原文引语。原文未明确的内容标为待确认。', output.value, controller.signal);
        status.textContent = '纪要已生成';
      } catch (error) { status.textContent = String(error?.message || error); }
      finally { active = null; display(); }
    };
    void monitor();
  } else if (meeting) {
    control('record-start').disabled = control('save-meeting-draft').disabled = true;
    control('recording-state').textContent = '系统录音请在 Android 应用中启动';
  }
  if (meeting) control('save-minutes').onclick = () => {
    const value = control('meeting-minutes').value.trim();
    if (value) return publishText(value, 'markdown', 'ToolKnit-minutes', status);
  };
  output.oninput = display;
  control('speech-cancel').onclick = () => active?.abort();
  control('speech-run').onclick = async () => {
    if (active || !input || !installed) return;
    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    display();
    const task = taskCenter.begin({ label: title, tool: id, cancel: () => controller.abort() });
    try {
      status.textContent = '正在解码音轨…';
      const { decodeMediaInput } = await import('./media-engine.js');
      const { pcm, duration } = await decodeMediaInput(input, signal, 16000, transcriptLimit);
      if (duration > transcriptLimit) throw new Error('当前一次可转写 3 分钟，请先剪辑所需片段');
      const language = control('speech-lang').value;
      const raw = await runLocalModel('speech', pcm, signal, percent => {
        status.textContent = '正在离线转写…';
        task.progress(15 + percent * .8, status.textContent);
      }, { language });
      const cues = cuesFromResult(raw, duration);
      if (language === 'chinese') for (const cue of cues) cue.text = simplifyChineseText(cue.text);
      output.value = exportSubtitles(cues);
      if (meeting && isNative) await mobileWorkspace('write-private', { slot: 'meeting-transcript', value: output.value });
      status.textContent = `转写完成 · ${cues.length} 段`;
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = signal.aborted ? '已取消转写' : String(error?.message || error);
    } finally { active = null; taskCenter.flush(); display(); }
  };
  bindCopy(control('copy-transcript'), output, status);
  control('save-transcript').onclick = () => {
    try {
      const cues = parseSubtitles(output.value);
      const format = control('speech-format').value;
      const text = format === 'srt' || format === 'vtt' ? exportSubtitles(cues, format)
        : cues.map(cue => format === 'markdown' ? `- **${(cue.start / 1000).toFixed(2)}s** ${cue.text}` : cue.text).join('\n');
      return publishText(text, format, `ToolKnit-${id}`, status);
    } catch (error) { status.textContent = String(error?.message || error); }
  };
}

export const modelTools = {
  'bg-removal': renderBackground,
  transcription: page => renderSpeech(page, false),
  'meeting-notes': page => renderSpeech(page, true)
};
