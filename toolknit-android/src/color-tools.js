import { assertColorExtractorImageBytes, colorFromRgb, paletteFromRgba } from '@toolknit-desktop/color-extractor-core.js';
import {
  COLOR_SPACE_SLIDER_CONFIG, fmtColorNumber, getSpaceValues, parseHexColor, rgbToHex,
  rgbToAllSpaces, spaceToXyz, xyzToAllSpaces, xyzToDisplayRgb
} from '@toolknit-desktop/features/color-space-compare/core.js';
import { bindCopy, bindFilePicker } from './tool-ui.js';

function renderPalette(page) {
  page.innerHTML = `<section class="section"><div id="palette-picker"><button class="primary">选择图片</button><input type="file" hidden></div>
    <canvas class="touch-image" hidden aria-label="取色图片"></canvas>
    <label for="pixel-color">颜色值</label><input type="color" id="pixel-color" value="#000000">
    <div id="swatches" class="swatches"></div><output id="color-value"></output>
    <button class="secondary">复制颜色值</button><p class="status" role="status"></p></section>`;
  const canvas = page.querySelector('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const color = page.querySelector('#pixel-color');
  const output = page.querySelector('output');
  const status = page.querySelector('.status');
  const swatches = page.querySelector('#swatches');
  function show(r, g, b) {
    const { hex, rgb, hsl } = colorFromRgb(r, g, b);
    color.value = hex;
    output.textContent = `${hex}\nRGB ${rgb.r}, ${rgb.g}, ${rgb.b}\nHSL ${hsl.h}, ${hsl.s}%, ${hsl.l}%`;
    status.textContent = '';
  }
  canvas.onclick = event => {
    const bounds = canvas.getBoundingClientRect();
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor((event.clientX - bounds.left) / bounds.width * canvas.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((event.clientY - bounds.top) / bounds.height * canvas.height)));
    const [r, g, b, alpha] = context.getImageData(x, y, 1, 1).data;
    if (alpha) show(r, g, b);
    else status.textContent = '该像素完全透明';
  };
  color.oninput = () => {
    const { r, g, b } = parseHexColor(color.value);
    show(r, g, b);
  };
  bindFilePicker(page.querySelector('#palette-picker'), {
    kind: 'image', accept: 'image/png,image/jpeg,image/webp',
    async onFiles([file]) {
      assertColorExtractorImageBytes(file.bytes);
      const bitmap = await createImageBitmap(new Blob([file.bytes]));
      try {
        const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally { bitmap.close(); }
      canvas.hidden = false;
      const source = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const stride = Math.max(1, Math.floor(source.length / 4 / 8000));
      const sample = new Uint8ClampedArray(Math.ceil(source.length / 4 / stride) * 4);
      for (let i = 0, j = 0; i < source.length; i += stride * 4, j += 4) sample.set(source.subarray(i, i + 4), j);
      const palette = paletteFromRgba(sample);
      swatches.replaceChildren(...palette.map(entry => {
        const button = document.createElement('button');
        button.className = 'secondary';
        button.textContent = entry.hex;
        button.style.borderBottom = `8px solid ${entry.hex}`;
        button.onclick = () => {
          const { r, g, b } = parseHexColor(entry.hex);
          show(r, g, b);
        };
        return button;
      }));
      if (swatches.firstChild) swatches.firstChild.click();
      status.textContent = palette.length ? '点按图片或色卡取色' : '图片没有可提取的颜色';
    },
    onError: message => { status.textContent = message; }
  });
  bindCopy(page.querySelector('section > button'), () => output.textContent, status);
  show(0, 0, 0);
}

const names = { rgb: 'sRGB', hsl: 'HSL', hsv: 'HSV', cmyk: 'CMYK', lab: 'CIELAB D65', lch: 'CIELCH D65', oklab: 'OKLab', oklch: 'OKLCH' };

function renderColorSpaces(page) {
  page.innerHTML = `<form class="section">
    <label for="color-hex">十六进制颜色</label><input id="color-hex" maxlength="7" spellcheck="false" value="#375a9e">
    <label for="color-space">输入色彩空间</label><select id="color-space">${Object.entries(names).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select>
    <div id="channels" class="channel-grid"></div><button class="primary">转换</button>
    <div id="color-preview" class="color-preview" aria-label="颜色预览"></div>
    <output aria-live="polite"></output><button class="secondary" type="button">复制色值</button><p class="status" role="status"></p></form>`;
  const form = page.querySelector('form');
  const hex = form.querySelector('#color-hex');
  const space = form.querySelector('#color-space');
  const inputs = form.querySelector('#channels');
  const output = form.querySelector('output');
  const status = form.querySelector('.status');
  let rgb = parseHexColor(hex.value);
  let values = rgbToAllSpaces(rgb.r, rgb.g, rgb.b);

  function channels() {
    const value = getSpaceValues(space.value, values, rgb);
    inputs.innerHTML = COLOR_SPACE_SLIDER_CONFIG[space.value].channels.map(channel =>
      `<label>${channel.key}<input type="number" name="${channel.key}" min="${channel.min}" max="${channel.max}" step="any" required value="${Math.min(channel.max, Math.max(channel.min, Number(value[channel.key].toFixed(channel.decimals))))}"></label>`).join('');
  }
  function display() {
    hex.value = rgbToHex(rgb.r, rgb.g, rgb.b);
    form.querySelector('#color-preview').style.background = hex.value;
    const lines = Object.entries(names).map(([id, name]) => {
      const value = getSpaceValues(id, values, rgb);
      const parts = COLOR_SPACE_SLIDER_CONFIG[id].channels.map(channel => fmtColorNumber(value[channel.key], channel.decimals));
      return `${name} ${parts.join(' ')}`;
    });
    output.textContent = [hex.value, ...lines].join('\n');
    status.textContent = '';
  }
  hex.onchange = () => {
    const parsed = parseHexColor(hex.value);
    if (!parsed) { hex.setCustomValidity('请输入有效的十六进制色值'); hex.reportValidity(); return; }
    hex.setCustomValidity('');
    rgb = parsed;
    values = rgbToAllSpaces(rgb.r, rgb.g, rgb.b);
    channels();
    display();
  };
  hex.oninput = () => hex.setCustomValidity('');
  space.onchange = channels;
  form.onsubmit = event => {
    event.preventDefault();
    const input = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
    const xyz = spaceToXyz(space.value, input);
    rgb = xyzToDisplayRgb(xyz.x, xyz.y, xyz.z);
    values = xyzToAllSpaces(xyz, rgb);
    display();
  };
  bindCopy(form.querySelector('.secondary'), () => output.textContent, status);
  channels();
  display();
}

export const colorTools = { 'color-extractor': renderPalette, 'color-space-compare': renderColorSpaces };
