import { publishBytes, publishText } from './tool-ui.js';

const escapeXml = value => value.replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
const shapes = {
  circle: '<circle cx="256" cy="256" r="210"/>',
  square: '<rect x="46" y="46" width="420" height="420" rx="76"/>',
  diamond: '<path d="M256 28 484 256 256 484 28 256Z"/>',
  hexagon: '<path d="M256 26 455 141V371L256 486 57 371V141Z"/>'
};

export function renderLogo(page) {
  page.innerHTML = `<form class="section">
    <canvas class="logo-preview" width="512" height="512" aria-label="Logo 预览"></canvas>
    <label>文字<input name="title" value="TK" maxlength="16"></label>
    <label>形状<select name="shape"><option value="circle">圆形</option><option value="square">圆角矩形</option>
      <option value="diamond">菱形</option><option value="hexagon">六边形</option></select></label>
    <div class="channel-grid"><label>图形色<input type="color" name="fill" value="#202020"></label>
    <label>文字色<input type="color" name="ink" value="#ffffff"></label>
    <label>底色<input type="color" name="background" value="#ffffff"></label></div>
    <label><input type="checkbox" name="transparent" checked> 透明背景</label>
    <div class="actions"><button id="logo-png" class="primary" type="button">保存 PNG</button>
    <button id="logo-svg" class="secondary" type="button">保存 SVG</button></div><p class="status" role="status"></p></form>`;
  const form = page.querySelector('form');
  const canvas = form.querySelector('canvas');
  const context = canvas.getContext('2d');
  const status = form.querySelector('.status');
  const png = form.querySelector('#logo-png');
  let revision = 0;
  let source = '';
  function update() {
    const current = ++revision;
    png.disabled = true;
    const { title, shape, fill, ink, background, transparent } = Object.fromEntries(new FormData(form));
    const size = Math.min(136, 500 / Math.max(1, Array.from(title).length));
    source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${transparent ? '' : `<path fill="${background}" d="M0 0h512v512H0z"/>`}<g fill="${fill}">${shapes[shape]}</g><text x="256" y="256" dominant-baseline="central" text-anchor="middle" font-family="sans-serif" font-size="${size}" font-weight="700" fill="${ink}">${escapeXml(title)}</text></svg>`;
    const image = new Image();
    const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (current !== revision || !form.isConnected) return;
      context.clearRect(0, 0, 512, 512);
      context.drawImage(image, 0, 0);
      png.disabled = false;
    };
    image.onerror = () => { URL.revokeObjectURL(url); status.textContent = '无法预览图标'; };
    image.src = url;
  }
  form.oninput = update;
  png.onclick = () => canvas.toBlob(async blob => {
    if (blob) await publishBytes(new Uint8Array(await blob.arrayBuffer()), 'png', 'ToolKnit-logo', status);
  });
  form.querySelector('#logo-svg').onclick = () => publishText(source, 'svg', 'ToolKnit-logo', status);
  update();
}
