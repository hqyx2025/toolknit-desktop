import { bindFilePicker, decodeText } from './tool-ui.js';

export function renderTeleprompter(page) {
  page.innerHTML = `<section class="section">
    <label for="script">台词</label><textarea id="script" rows="8" maxlength="120000"></textarea>
    <div id="script-file"><button class="secondary">导入台词</button><input type="file" hidden></div>
    <label>速度（像素/秒）<input id="scroll-speed" type="range" min="12" max="180" value="45"></label>
    <label>字号（像素）<input id="script-size" type="range" min="22" max="88" value="42"></label>
    <label><input type="checkbox" id="mirror"> 镜像台词</label>
    <button class="primary">开始提词</button><p class="status" role="status"></p>
    <dialog class="teleprompter"><div class="teleprompter-viewport" tabindex="0"><p></p></div>
      <div class="actions"><button class="secondary" id="play-script">暂停</button>
      <button class="secondary" id="restart-script">从头播放</button><button class="secondary" id="close-script">退出</button></div>
    </dialog></section>`;
  const section = page.querySelector('section');
  const script = section.querySelector('#script');
  const status = section.querySelector('.status');
  const dialog = section.querySelector('dialog');
  const viewport = dialog.querySelector('.teleprompter-viewport');
  const text = viewport.querySelector('p');
  const speed = section.querySelector('#scroll-speed');
  const size = section.querySelector('#script-size');
  const mirror = section.querySelector('#mirror');
  const play = dialog.querySelector('#play-script');
  const draft = 'toolknit.android.teleprompter';
  let frame;
  let last;
  let carry = 0;
  let running = false;
  try { script.value = localStorage.getItem(draft) || ''; } catch { /* optional draft */ }
  script.oninput = () => {
    try { localStorage.setItem(draft, script.value); } catch { /* storage may be unavailable */ }
  };
  bindFilePicker(section.querySelector('#script-file'), {
    accept: '.txt,.md,text/plain',
    onFiles([file]) {
      const value = decodeText(file.bytes);
      if (value.length > script.maxLength) throw new Error('台词超过 12 万字符');
      script.value = value;
      script.oninput();
      status.textContent = `已导入 ${file.name}`;
    },
    onError: message => { status.textContent = message; }
  });
  function stop() {
    running = false;
    cancelAnimationFrame(frame);
    last = undefined;
    play.textContent = '继续';
  }
  function tick(now) {
    if (!section.isConnected || !dialog.open || !running) return stop();
    if (last !== undefined) {
      carry += Math.min(80, now - last) * Number(speed.value) / 1000;
      const pixels = Math.floor(carry);
      carry -= pixels;
      viewport.scrollTop += pixels;
    }
    last = now;
    if (viewport.scrollTop >= viewport.scrollHeight - viewport.clientHeight - 1) return stop();
    frame = requestAnimationFrame(tick);
  }
  function resume() {
    if (running) return;
    running = true;
    play.textContent = '暂停';
    frame = requestAnimationFrame(tick);
  }
  section.querySelector('.primary').onclick = () => {
    if (!script.value.trim()) { status.textContent = '请输入台词'; return; }
    text.textContent = script.value;
    text.style.fontSize = `${size.value}px`;
    text.classList.toggle('mirrored', mirror.checked);
    dialog.showModal();
    viewport.scrollTop = 0;
    carry = 0;
    resume();
  };
  play.onclick = () => running ? stop() : resume();
  dialog.querySelector('#restart-script').onclick = () => { viewport.scrollTop = 0; carry = 0; resume(); };
  dialog.querySelector('#close-script').onclick = () => dialog.close();
  dialog.onclose = stop;
  viewport.onpointerdown = stop;
}
