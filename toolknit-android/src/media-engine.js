import { FFmpeg } from '@ffmpeg/ffmpeg';
import coreUrl from '@ffmpeg/core?url';
import wasmUrl from '@ffmpeg/core/wasm?url';
import { analyzeBpmPcm } from '@toolknit-desktop/bpm-detect-core.js';
import { MAX_FILE_BYTES } from './platform.js';

const MAX_SECONDS = 600;
const MAX_MEDIA_PIXELS = 3840 * 2160;

export async function withMediaEngine(signal, work) {
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const abort = () => ffmpeg.terminate();
  signal.addEventListener('abort', abort, { once: true });
  try {
    await ffmpeg.load({ coreURL: new URL(coreUrl, location.href).href, wasmURL: new URL(wasmUrl, location.href).href });
    signal.throwIfAborted();
    return await work(ffmpeg);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    ffmpeg.terminate();
  }
}

async function inspect(ffmpeg, path) {
  let data;
  try {
    await ffmpeg.ffprobe(['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height',
      '-of', 'json', '-o', 'probe.json', path], 15000);
    data = JSON.parse(await ffmpeg.readFile('probe.json', 'utf8'));
  } catch {
    throw new Error('无法识别音视频格式');
  } finally { await ffmpeg.deleteFile('probe.json').catch(() => {}); }
  const duration = Number(data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS) throw new Error('请输入时长不超过 10 分钟的媒体文件');
  const video = data.streams?.find(stream => stream.codec_type === 'video');
  const audio = data.streams?.some(stream => stream.codec_type === 'audio');
  if (video && video.width * video.height > MAX_MEDIA_PIXELS) throw new Error('视频分辨率超过 4K 处理上限');
  return { duration, video, audio };
}

export async function decodePcm(ffmpeg, path, sampleRate, seconds) {
  const result = await ffmpeg.exec(['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(sampleRate),
    '-t', String(seconds), '-f', 'f32le', 'decoded.pcm'], 120000);
  if (result) throw new Error('无法解码音轨');
  const bytes = await ffmpeg.readFile('decoded.pcm');
  await ffmpeg.deleteFile('decoded.pcm');
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

export async function decodeMediaInput(input, signal, sampleRate = 16000, seconds = 120) {
  return withMediaEngine(signal, async ffmpeg => {
    await ffmpeg.writeFile('input', input.bytes.slice());
    const source = await inspect(ffmpeg, 'input');
    if (!source.audio) throw new Error('文件没有音轨');
    return { pcm: await decodePcm(ffmpeg, 'input', sampleRate, Math.min(seconds, source.duration)), duration: source.duration };
  });
}

function audioCodec(format) {
  switch (format) {
    case 'wav': return ['-c:a', 'pcm_s16le'];
    case 'm4a': return ['-c:a', 'aac', '-b:a', '160k'];
    case 'mp3': return ['-c:a', 'libmp3lame', '-b:a', '192k'];
    case 'flac': return ['-c:a', 'flac'];
    default: throw new Error('不支持的音频输出格式');
  }
}

function span(options, duration, limit) {
  const start = Number(options.start);
  const end = options.end ? Number(options.end) : Math.min(duration, start + limit);
  if (!(start >= 0 && start < end && end <= duration + 0.05 && end - start <= limit)) {
    throw new Error(`请选择有效的时间区间，最长 ${limit} 秒`);
  }
  return ['-ss', String(start), '-t', String(end - start)];
}

function command(tool, source, options) {
  const format = options.format;
  if (['audio-clip', 'audio-extract', 'convert'].includes(tool)) {
    if (!source.audio) throw new Error('文件没有音轨');
    const interval = tool === 'audio-clip' ? span(options, source.duration, 300) : [];
    return { format, args: [...interval, '-map', '0:a:0', '-vn', '-ar', options.rate, ...audioCodec(format)] };
  }
  if (!source.video) throw new Error('文件没有视频画面');
  if (tool === 'video-frame') {
    const time = Number(options.start);
    if (!(time >= 0 && time < source.duration)) throw new Error('取帧时间超出视频时长');
    return { format, args: ['-ss', String(time), '-map', '0:v:0', '-frames:v', '1',
      '-vf', 'scale=min(2560\\,iw):-1', ...(format === 'jpeg' ? ['-q:v', '3'] : [])] };
  }
  if (tool === 'video-gif') {
    const filter = `fps=${options.fps},scale=min(${options.width}\\,iw):-1:flags=lanczos`;
    return { format: 'gif', args: [...span(options, source.duration, 15), '-map', '0:v:0', '-an', '-vf', filter, '-loop', '0'] };
  }
  if (source.duration > 300) throw new Error('视频转换一次最多支持 5 分钟');
  const scale = `scale=w='min(${options.width},iw)':h=-2`;
  const codec = format === 'mp4'
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-c:a', 'aac', '-movflags', '+faststart']
    : ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '6', '-crf', '34', '-b:v', '0', '-c:a', 'libopus'];
  return { format, args: ['-map', '0:v:0', '-map', '0:a:0?', '-vf', scale, '-pix_fmt', 'yuv420p', ...codec] };
}

export async function processMedia(tool, inputs, options, signal, progress) {
  return withMediaEngine(signal, async ffmpeg => {
    const results = [];
    const failures = [];
    let total = 0;
    for (const [index, input] of inputs.entries()) {
      signal.throwIfAborted();
      try {
        await ffmpeg.writeFile('input', input.bytes.slice());
        const source = await inspect(ffmpeg, 'input');
        if (tool === 'bpm-detect') {
          if (!source.audio) throw new Error('文件没有音轨');
          const sampleRate = 22050;
          const pcm = await decodePcm(ffmpeg, 'input', sampleRate, Math.min(source.duration, 120));
          return { tempo: analyzeBpmPcm(pcm, sampleRate), duration: source.duration };
        }
        const { args, format } = command(tool, source, options);
        const output = `output.${format === 'jpeg' ? 'jpg' : format}`;
        const listener = event => progress((index + Math.max(0, Math.min(.95, event.progress || 0))) / inputs.length * 95);
        ffmpeg.on('progress', listener);
        try {
          const code = await ffmpeg.exec(['-v', 'error', '-threads', '1', '-i', 'input', ...args,
            '-map_metadata', '-1', '-fs', String(MAX_FILE_BYTES - 65536), output], 240000);
          signal.throwIfAborted();
          if (code !== 0) throw new Error('转换失败，文件或编码格式可能不受支持');
          const bytes = await ffmpeg.readFile(output);
          if (!bytes.length || bytes.length >= MAX_FILE_BYTES - 131072) throw new Error('结果过大或为空，请缩短区间或降低分辨率');
          total += bytes.length;
          if (total > MAX_FILE_BYTES - 65536) throw new Error('批量结果超过 32 MiB，请减少文件数量');
          results.push({ bytes, format, name: input.name, index });
        } finally {
          ffmpeg.off('progress', listener);
          if (!signal.aborted) await ffmpeg.deleteFile(output).catch(() => {});
        }
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        failures.push({ index, name: input.name, error: error.message || String(error) });
      } finally {
        if (!signal.aborted) await ffmpeg.deleteFile('input').catch(() => {});
      }
      progress((index + 1) / inputs.length * 95);
    }
    if (!results.length) throw new Error(failures[0]?.error || '没有可用结果');
    return { results, failures };
  });
}

export async function burnSubtitles(input, srt, signal, progress) {
  return withMediaEngine(signal, async ffmpeg => {
    await ffmpeg.writeFile('input', input.bytes.slice());
    const source = await inspect(ffmpeg, 'input');
    if (!source.video || source.duration > 180) throw new Error('请导入 3 分钟以内的视频');
    const { default: fontUrl } = await import('../../toolknit-desktop/public/assets/fonts/NotoSansSC-Regular.ttf?url');
    const font = await fetch(fontUrl, { signal });
    if (!font.ok) throw new Error('无法读取字幕字体');
    await ffmpeg.createDir('fonts');
    await ffmpeg.writeFile('fonts/NotoSansSC-Regular.ttf', new Uint8Array(await font.arrayBuffer()));
    await ffmpeg.writeFile('captions.srt', new TextEncoder().encode(srt));
    const listener = event => progress(Math.max(0, Math.min(98, event.progress * 100 || 0)));
    ffmpeg.on('progress', listener);
    try {
      const code = await ffmpeg.exec(['-v', 'error', '-i', 'input', '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', 'scale=w=\'min(1280,iw)\':h=-2,subtitles=captions.srt:fontsdir=fonts:force_style=FontName=Noto Sans SC',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-map_metadata', '-1', '-movflags', '+faststart', '-fs', String(MAX_FILE_BYTES - 65536), 'subtitled.mp4'], 240000);
      if (code !== 0) throw new Error('字幕烧录失败，请检查视频格式与字幕时间');
      const bytes = await ffmpeg.readFile('subtitled.mp4');
      if (!bytes.length || bytes.length >= MAX_FILE_BYTES - 131072) throw new Error('烧录结果过大，请缩短视频');
      return bytes;
    } finally { ffmpeg.off('progress', listener); }
  });
}
