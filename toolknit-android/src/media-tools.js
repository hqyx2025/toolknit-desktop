import { taskCenter } from '@toolknit-desktop/app/task-center.js';
import { bindFilePicker, publishBytes } from './tool-ui.js';
import { decodeMediaInput, processMedia } from './media-engine.js';
import { fileBlob } from './platform.js';

const audioFormats = [['wav', 'WAV'], ['mp3', 'MP3'], ['m4a', 'M4A (AAC)'], ['flac', 'FLAC']];
const options = (id, label, values) =>
  `<label>${label}<select name="${id}">${values.map(([value, title]) => `<option value="${value}">${title}</option>`).join('')}</select></label>`;
const time = (id, label, initial) =>
  `<label>${label}<input name="${id}" type="number" inputmode="decimal" min="0" max="600" step="0.01" value="${initial}"></label>`;
const range = time('start', '开始时间（秒）', '0') + time('end', '结束时间（秒），留空使用默认区间', '');
const audioSettings = options('format', '输出格式', audioFormats)
  + options('rate', '采样率', [['44100', '44.1 kHz'], ['48000', '48 kHz'], ['16000', '16 kHz']]);
const videoWidths = [['720', '720 像素'], ['1280', '1280 像素'], ['1920', '1920 像素']];

const modes = {
  'audio-clip': { title: '音频剪辑', fields: range + audioSettings, accept: 'audio/*', preview: 'audio' },
  'audio-extract': { title: '音频提取', fields: audioSettings, accept: 'video/*', preview: 'video' },
  convert: { title: '音频转换', fields: audioSettings, accept: 'audio/*', preview: 'audio', multiple: true },
  'video-frame': { title: '视频单帧', fields: time('start', '取帧时间（秒）', '0')
    + options('format', '图片格式', [['png', 'PNG'], ['jpeg', 'JPEG']]), accept: 'video/*', preview: 'video' },
  'video-gif': { title: '视频转 GIF', fields: range + options('width', '最长宽度', [['320', '320 像素'], ['480', '480 像素'], ['720', '720 像素']])
    + options('fps', '帧率', [['10', '10 FPS'], ['15', '15 FPS'], ['20', '20 FPS']]), accept: 'video/*', preview: 'video' },
  'video-convert': { title: '视频转换', fields: options('format', '输出格式', [['mp4', 'MP4 (H.264/AAC)'], ['webm', 'WebM (VP9/Opus)']])
    + options('width', '最长宽度', videoWidths), accept: 'video/*', preview: 'video', multiple: true },
  'bpm-detect': { title: 'BPM 测速', fields: '', accept: 'audio/*', preview: 'audio' }
};

function renderMedia(page, id) {
  const mode = modes[id];
  page.innerHTML = `<form class="section">
    <div id="media-picker"><button type="button" class="primary">选择媒体文件</button><input type="file" hidden></div>
    <p id="media-inputs" class="muted">最多 ${mode.multiple ? '10 个文件，总计' : '1 个文件，最多'} 32 MiB</p>
    <${mode.preview} class="media-preview" controls preload="metadata" hidden></${mode.preview}>
    ${id === 'audio-clip' ? '<button id="load-wave" type="button" class="secondary" disabled>查看波形</button><canvas class="waveform" width="640" height="110" aria-label="音频波形" hidden></canvas><div class="actions"><button type="button" id="mark-start" class="secondary">当前位置设为起点</button><button type="button" id="mark-end" class="secondary">当前位置设为终点</button></div>' : ''}
    ${mode.fields}
    <div class="actions"><button id="media-run" class="primary" disabled>${id === 'bpm-detect' ? '开始测速' : '开始处理'}</button>
    <button type="button" id="media-cancel" class="secondary" disabled>取消</button></div>
    <p class="status" role="status"></p><div id="media-results" class="workspace-results"></div></form>`;
  const form = page.querySelector('form');
  const status = form.querySelector('.status');
  const player = form.querySelector('.media-preview');
  const run = form.querySelector('#media-run');
  const cancel = form.querySelector('#media-cancel');
  const waveform = form.querySelector('.waveform');
  const waveButton = form.querySelector('#load-wave');
  const results = form.querySelector('#media-results');
  const picker = form.querySelector('#media-picker button');
  let inputs = [];
  let active;
  let sourceUrl;
  const observer = new MutationObserver(() => {
    if (form.isConnected) return;
    observer.disconnect();
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    player.pause();
    player.removeAttribute('src');
    player.load();
    active?.abort();
  });
  observer.observe(page, { childList: true });

  function preview(input) {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    const types = { mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime',
      mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg' };
    const type = types[input.name.split('.').at(-1).toLowerCase()] || '';
    sourceUrl = URL.createObjectURL(new Blob([input.bytes], { type }));
    player.src = sourceUrl;
    player.hidden = false;
  }

  function update() {
    run.disabled = Boolean(active) || !inputs.length;
    picker.disabled = Boolean(active);
    if (waveButton) waveButton.disabled = Boolean(active) || !inputs.length;
    cancel.disabled = !active;
  }

  bindFilePicker(form.querySelector('#media-picker'), {
    accept: mode.accept, multiple: mode.multiple,
    onFiles(files) {
      inputs = files;
      results.replaceChildren();
      if (waveform) waveform.hidden = true;
      form.querySelector('#media-inputs').textContent = files.map(file => file.name).join(' · ');
      status.textContent = '已选择文件';
      preview(inputs[0]);
      update();
    },
    onError: message => { status.textContent = message; }
  });
  cancel.onclick = () => active?.abort();
  player.onerror = () => { if (form.isConnected && !active) status.textContent = '设备播放器无法预览此格式，可尝试离线转换'; };

  if (waveform) {
    const start = form.elements.start;
    const end = form.elements.end;
    form.querySelector('#mark-start').onclick = () => { start.value = player.currentTime.toFixed(2); };
    form.querySelector('#mark-end').onclick = () => { end.value = player.currentTime.toFixed(2); };
    waveButton.onclick = async () => {
      active = new AbortController();
      update();
      status.textContent = '正在读取波形…';
      try {
        const { pcm, duration } = await decodeMediaInput(inputs[0], active.signal, 4000, 600);
        const context = waveform.getContext('2d');
        context.clearRect(0, 0, waveform.width, waveform.height);
        context.fillStyle = '#858585';
        const step = Math.max(1, Math.ceil(pcm.length / waveform.width));
        for (let x = 0; x < waveform.width; x++) {
          let peak = 0;
          for (let i = x * step; i < Math.min((x + 1) * step, pcm.length); i++) peak = Math.max(peak, Math.abs(pcm[i]));
          const height = Math.min(waveform.height, Math.max(1, peak * waveform.height));
          context.fillRect(x, (waveform.height - height) / 2, 1, height);
        }
        waveform.hidden = false;
        waveform.onclick = event => {
          const bounds = waveform.getBoundingClientRect();
          const time = Math.min(duration, Math.max(0, (event.clientX - bounds.left) / bounds.width * duration));
          start.value = time.toFixed(2);
          if (Number.isFinite(player.duration)) player.currentTime = time;
        };
        status.textContent = '点按波形选取开始位置';
      } catch (error) { status.textContent = String(error?.message || error); }
      finally { active = null; update(); }
    };
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (active || !inputs.length) return;
    const controller = new AbortController();
    active = controller;
    update();
    results.replaceChildren();
    status.textContent = '正在加载离线媒体引擎…';
    const task = taskCenter.begin({ label: mode.title, tool: id, cancel: () => controller.abort() });
    try {
      const data = await processMedia(id, inputs, Object.fromEntries(new FormData(form)), controller.signal,
        percent => {
          status.textContent = `正在处理 ${Math.round(percent)}%`;
          task.progress(percent, status.textContent);
        });
      if (data.tempo) {
        const bpm = data.tempo.bpm ?? data.tempo.primaryBpm ?? data.tempo.candidates?.[0]?.bpm;
        if (!(bpm > 0)) throw new Error('未检测到稳定节拍');
        status.textContent = `${Number(bpm.toFixed(1))} BPM`;
      } else {
        for (const item of data.results) {
          const row = document.createElement('article');
          const label = document.createElement('p');
          label.textContent = `${item.name} · ${item.format.toUpperCase()} · ${(item.bytes.length / 1024).toFixed(1)} KiB`;
          const save = document.createElement('button');
          save.type = 'button';
          save.className = 'secondary';
          save.textContent = '保存结果';
          save.onclick = () => publishBytes(item.bytes, item.format, `ToolKnit-${id}-${item.index + 1}`, status);
          row.append(label);
          if (['png', 'jpeg', 'gif'].includes(item.format)) {
            const result = document.createElement('img');
            result.className = 'result-image';
            result.alt = '画面预览';
            const url = URL.createObjectURL(fileBlob(item.bytes, item.format));
            result.onload = result.onerror = () => URL.revokeObjectURL(url);
            result.src = url;
            row.append(result);
          }
          row.append(save);
          results.append(row);
        }
        for (const failure of data.failures) {
          const item = document.createElement('p');
          item.textContent = `${failure.name} · ${failure.error}`;
          results.append(item);
        }
        status.textContent = `完成 ${data.results.length}/${inputs.length} 项`;
      }
      task.finish({ message: status.textContent });
    } catch (error) {
      task.fail(error);
      status.textContent = controller.signal.aborted ? '已取消处理' : String(error?.message || error);
    } finally {
      taskCenter.flush();
      active = null;
      update();
    }
  };
}

export const mediaTools = Object.fromEntries(Object.keys(modes).map(id => [id, page => renderMedia(page, id)]));
