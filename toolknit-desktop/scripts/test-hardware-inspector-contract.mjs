import { readAppMarkup } from './lib/app-markup.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LAZY_TOOL_SPECS } from '../src/features/lazy-tools.js';
import { createHardwareSnapshotController } from '../src/features/hardware-inspector/controller.js';
import { createHardwareRenderHelpers, escapeHardwareHtml } from '../src/features/hardware-inspector/core.js';
import { createCpuMemoryDefinition } from '../src/features/hardware-inspector/cpu-memory.js';
import { createGpuDisplayDefinition } from '../src/features/hardware-inspector/gpu-display.js';
import { createMainboardDefinition } from '../src/features/hardware-inspector/mainboard.js';
import { createNetworkDevicesDefinition } from '../src/features/hardware-inspector/network-devices.js';
import { createHardwareOverviewDefinition } from '../src/features/hardware-inspector/overview.js';
import { createPowerSensorsDefinition } from '../src/features/hardware-inspector/power-sensors.js';
import { createStorageDefinition } from '../src/features/hardware-inspector/storage.js';
import {
  hardwareCpuMemoryTemplate,
  hardwareGpuDisplayTemplate,
  hardwareMainboardTemplate,
  hardwareNetworkDevicesTemplate,
  hardwareOverviewTemplate,
  hardwarePowerSensorsTemplate,
  hardwareStorageTemplate
} from '../src/features/hardware-inspector/templates.js';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const main = read('src/main.js');
const html = readAppMarkup(import.meta.url);
const controller = read('src/features/hardware-inspector/controller.js');
const tool = read('src/features/hardware-inspector/tool.js');
const renderers = [
  read('src/features/hardware-inspector/overview.js'),
  read('src/features/hardware-inspector/cpu-memory.js'),
  read('src/features/hardware-inspector/gpu-display.js'),
  read('src/features/hardware-inspector/mainboard.js'),
  read('src/features/hardware-inspector/storage.js'),
  read('src/features/hardware-inspector/network-devices.js'),
  read('src/features/hardware-inspector/power-sensors.js')
].join('\n');

const specs = {
  'hardware-overview': ['hardwareOverviewOverlay', 'initHardwareOverviewTool'],
  'hardware-cpu-memory': ['hardwareCpuMemoryOverlay', 'initHardwareCpuMemoryTool'],
  'hardware-gpu-display': ['hardwareGpuDisplayOverlay', 'initHardwareGpuDisplayTool'],
  'hardware-mainboard': ['hardwareMainboardOverlay', 'initHardwareMainboardTool'],
  'hardware-storage': ['hardwareStorageOverlay', 'initHardwareStorageTool'],
  'hardware-network-devices': ['hardwareNetworkDevicesOverlay', 'initHardwareNetworkDevicesTool'],
  'hardware-power-sensors': ['hardwarePowerSensorsOverlay', 'initHardwarePowerSensorsTool']
};
for (const [toolId, [overlayId, initializer]] of Object.entries(specs)) {
  const spec = LAZY_TOOL_SPECS[toolId];
  assert.equal(spec?.overlayId, overlayId);
  assert.equal(spec?.init, initializer);
  assert.match(spec.load.toString(), /\.\/hardware-inspector\/tool\.js/);
  assert.match(html, new RegExp(`id="${overlayId}"[^>]*aria-hidden="true"[^>]*><\\/div>`));
}

for (const stale of [
  'get_hardware_overview', 'get_cpu_memory_info', 'get_cpu_memory_live_stats',
  'get_gpu_display_info', 'get_mainboard_firmware_info',
  'get_storage_health_info', 'get_network_devices_info',
  'get_power_sensors_info', 'hardwareOverviewContent',
  'hardwareCpuMemoryContent', 'hardwareGpuDisplayContent',
  'hardwareMainboardContent', 'hardwareStorageContent',
  'hardwareNetworkDevicesContent', 'hardwarePowerSensorsContent',
  'createHardwareRenderHelpers'
]) assert.doesNotMatch(main, new RegExp(stale));

const markup = [
  hardwareOverviewTemplate(), hardwareCpuMemoryTemplate(), hardwareGpuDisplayTemplate(),
  hardwareMainboardTemplate(), hardwareStorageTemplate(), hardwareNetworkDevicesTemplate(),
  hardwarePowerSensorsTemplate()
].join('');
for (const id of [
  'hardwareOverviewRefresh', 'hardwareOverviewContent',
  'hardwareCpuMemoryRefresh', 'hardwareCpuMemoryContent',
  'hardwareGpuDisplayRefresh', 'hardwareGpuDisplayContent',
  'hardwareMainboardRefresh', 'hardwareMainboardContent',
  'hardwareStorageRefresh', 'hardwareStorageContent',
  'hardwareNetworkDevicesRefresh', 'hardwareNetworkDevicesContent',
  'hardwarePowerSensorsRefresh', 'hardwarePowerSensorsContent'
]) assert.match(markup, new RegExp(`id="${id}"`));

assert.match(controller, /isCurrent\(operation\)/);
assert.match(controller, /revision \+= 1/);
assert.match(controller, /lifecycle\.use\(onLangChange/);
assert.match(controller, /viewState = 'desktop-only'/);
assert.match(controller, /viewState = 'error'/);
assert.match(controller, /renderCurrentState\(\)/);
assert.match(controller, /async function refreshLiveData\(\)/);
assert.match(controller, /if \(!isCurrent\(operation\)\) return/);
assert.match(controller, /stopLiveUpdates\(\)/);
assert.match(controller, /content\.replaceChildren\(wrapper\)/);
assert.doesNotMatch(controller, /from ['"]@tauri-apps\//);
assert.match(tool, /controller\.close\(\)/);
assert.match(tool, /controller\.dispose\(\)/);
assert.match(tool, /disposeStandardToolPlasma\(plasma\)/);
assert.match(tool, /import ['"]\.\/hardware-inspector\.css['"]/);
assert.match(tool, /import ['"]\.\/hardware-inspector-overrides\.css['"]/);
assert.doesNotMatch(html, /features\/hardware-inspector\/hardware-inspector(?:-overrides)?\.css/);
assert.match(renderers, /escapeHtml/);

assert.equal(escapeHardwareHtml('<img src=x onerror="bad">'), '&lt;img src=x onerror=&quot;bad&quot;&gt;');
const helpers = createHardwareRenderHelpers({
  t: key => key.endsWith('unavailable') ? 'N/A' : key,
  getLang: () => 'en'
});
assert.equal(helpers.hardwareReadableText('System Manufacturer', 'N/A'), 'N/A');
assert.equal(helpers.hardwareReadableText('  Real   Device  ', 'N/A'), 'Real Device');
assert.match(helpers.hardwareOverviewSection('<title>', ['<field>']), /&lt;title&gt;/);

const unsafeValue = '<img src=x onerror="bad">';
const definitionContext = {
  t: (key, vars = {}) => `${key}${Object.values(vars).join('')}`,
  getLang: () => 'en'
};
const renderCases = [
  [createHardwareOverviewDefinition, { device: { manufacturer: unsafeValue } }],
  [createCpuMemoryDefinition, { cpu: { name: unsafeValue }, memory: { modules: [] }, current: {} }],
  [createGpuDisplayDefinition, { gpus: [{ name: unsafeValue }], monitors: [], dxgi_adapters: [], display_configurations: [] }],
  [createMainboardDefinition, { board: { manufacturer: unsafeValue }, pci_devices: [] }],
  [createStorageDefinition, { disks: [{ friendly_name: unsafeValue }], volumes: [] }],
  [createNetworkDevicesDefinition, { network_adapters: [{ name: unsafeValue }], bluetooth_devices: [], audio_devices: [], usb_devices: [], cameras: [] }],
  [createPowerSensorsDefinition, { power_plan: { name: unsafeValue }, batteries: [], thermal_zones: [], fans: [] }]
];
for (const [createDefinition, data] of renderCases) {
  const target = { innerHTML: '' };
  createDefinition(definitionContext).render(target, data);
  assert.doesNotMatch(target.innerHTML, /<img\b/);
  assert.match(target.innerHTML, /&lt;img/);
}

const macOverview = {
  platform: 'macos',
  device: { manufacturer: 'Apple', model: 'Mac15,7' },
  system: { caption: 'macOS', version: '15.0', build: '24A335', architecture: 'arm64', boot_at: Date.now() - 60_000 },
  core: {
    cpu_name: 'Apple M3 Pro', cpu_cores: 11, cpu_threads: 11,
    memory_total_bytes: 18 * 1024 ** 3, memory_available_bytes: null,
    startup_volume: { size_bytes: 460 * 1024 ** 3, free_bytes: 0 },
    gpus: [{ name: 'Apple M3 Pro' }]
  },
  firmware: { hypervisor_available: null },
  battery: { status: 'present' }
};
const macCpu = {
  platform: 'macos',
  cpu: { name: 'Apple M3 Pro', architecture: 'arm64', cores: 11, threads: 11, hypervisor_available: true },
  memory: { total_bytes: 18 * 1024 ** 3, unified: true },
  current: { cpu_usage_percent: null, memory_used_bytes: null, memory_available_bytes: null, swap_used_bytes: 0 }
};
for (const [lang, expectations] of [
  ['en', { unified: 'Unified memory', supported: 'Supported', unsupported: 'Not supported', missing: 'Not provided by the system', startup: '0 GB free' }],
  ['zh', { unified: '统一内存', supported: '支持', unsupported: '不支持', missing: '系统未提供', startup: '0 GB 可用' }]
]) {
  const messages = JSON.parse(read(`src/locales/${lang}.json`));
  const context = {
    getLang: () => lang,
    t(key, vars = {}) {
      const template = key.split('.').reduce((value, part) => value?.[part], messages);
      assert.equal(typeof template, 'string', `Missing ${lang} text for ${key}`);
      return template.replace(/\{(\w+)\}/g, (_, name) => vars[name]);
    }
  };
  const target = { innerHTML: '' };
  createHardwareOverviewDefinition(context).render(target, macOverview);
  for (const text of ['Mac15,7', 'macOS', '24A335', 'arm64', 'Apple M3 Pro', expectations.missing, expectations.startup]) {
    assert.ok(target.innerHTML.includes(text), `Overview omitted ${text} in ${lang}`);
  }
  assert.doesNotMatch(target.innerHTML, /Windows|TPM|100%/);

  const cpuDefinition = createCpuMemoryDefinition(context);
  cpuDefinition.render(target, macCpu);
  for (const text of [expectations.unified, expectations.supported, expectations.missing, '0 GB']) {
    assert.ok(target.innerHTML.includes(text), `CPU and memory omitted ${text} in ${lang}`);
  }
  assert.doesNotMatch(target.innerHTML, /0%|SLAT|Hyper-V|WSL/);

  const intelMac = {
    ...macCpu,
    cpu: { name: 'Intel Core i7', architecture: 'x86_64', cores: 6, threads: 12, hypervisor_available: false },
    memory: {
      total_bytes: 16 * 1024 ** 3, unified: false,
      modules: [{ slot: 'BANK 0/DIMM0', manufacturer: unsafeValue, capacity: '8 GB', memory_type: 'DDR4', reported_speed: '2667 MHz' }]
    }
  };
  cpuDefinition.render(target, cpuDefinition.live.merge(intelMac, {
    cpu_usage_percent: 0, memory_used_bytes: 7 * 1024 ** 3, memory_available_bytes: 9 * 1024 ** 3
  }));
  for (const text of ['Intel Core i7', 'x86_64', '>0%<', '7 GB', '9 GB', 'BANK 0/DIMM0', 'DDR4', '2667 MHz', expectations.unsupported]) {
    assert.ok(target.innerHTML.includes(text), `Intel CPU and memory omitted ${text} in ${lang}`);
  }
  assert.ok(!target.innerHTML.includes(expectations.unified));
  assert.doesNotMatch(target.innerHTML, /<img\b/);
  assert.match(target.innerHTML, /&lt;img/);

  createGpuDisplayDefinition(context).render(target, {
    platform: 'macos',
    gpus: [
      { name: 'Intel UHD Graphics 630', vendor: 'Intel', shared_memory: '1536 MB' },
      { name: 'AMD Radeon Pro', vendor: 'AMD', video_memory: '8 GB', metal: 'Metal 3', has_main_display: true },
      { name: 'Apple M3 Pro', vendor: 'Apple', unified_memory: true, metal: 'Metal 4', cores: 18 }
    ],
    monitors: [{ model: unsafeValue, main: true, connection: 'hdmi', pixel_resolution: '3840 x 2160', current_mode: '1920 x 1080 @ 60.00Hz' }]
  });
  for (const text of ['Intel UHD Graphics 630', 'AMD Radeon Pro', 'Apple M3 Pro', expectations.unified, '1536 MB', 'Metal 3', 'Metal 4', 'HDMI', '3840 x 2160', '1920 x 1080 @ 60.00Hz']) {
    assert.ok(target.innerHTML.includes(text), `GPU and displays omitted ${text} in ${lang}`);
  }
  assert.match(target.innerHTML, /AMD Radeon Pro[\s\S]*?Intel UHD Graphics 630/, 'GPU hosting the main display appears in the primary section');
  assert.doesNotMatch(target.innerHTML, /<img\b|DXGI|WMI/);
  assert.match(target.innerHTML, /&lt;img/);

  createMainboardDefinition(context).render(target, {
    platform: 'macos',
    board: { manufacturer: 'Apple', model_name: 'MacBook Pro', product: 'Mac15,7', architecture: 'arm64' },
    firmware: { system_firmware_version: '11881.41.7', os_loader_version: '11881.41.7.0.0' },
    security: { sip_status: 'custom', hypervisor_available: true },
    pci_devices: [{ name: unsafeValue, vendor_id: '0x106b', driver_installed: true }]
  });
  for (const text of ['Apple', 'MacBook Pro', 'Mac15,7', 'arm64', '11881.41.7.0.0', '0x106b']) {
    assert.ok(target.innerHTML.includes(text), `Mainboard and firmware omitted ${text} in ${lang}`);
  }
  assert.doesNotMatch(target.innerHTML, /<img\b|BIOS|TPM|Hyper-V|WSL/);
  assert.match(target.innerHTML, /&lt;img/);
}

class FakeNode extends EventTarget {
  constructor() {
    super();
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.disabled = false;
    this.scrollTop = 0;
    this.tables = [];
    this.classList = {
      add: () => {},
      remove: () => {}
    };
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  querySelectorAll() { return this.tables; }
}

const originalDocument = globalThis.document;
globalThis.document = { createElement: () => new FakeNode() };
try {
  const refresh = new FakeNode();
  const updatedAt = new FakeNode();
  const content = new FakeNode();
  const nodes = new Map([
    ['#hardwareTestRefresh', refresh],
    ['#hardwareTestUpdatedAt', updatedAt],
    ['#hardwareTestContent', content]
  ]);
  const overlay = { querySelector: selector => nodes.get(selector) || null };
  let lang = 'zh';
  let languageListener = null;
  const labels = {
    zh: { scanning: '扫描中', desktopOnlyTitle: '仅支持桌面端', desktopOnlyDesc: '请使用桌面版' },
    en: { scanning: 'Scanning', desktopOnlyTitle: 'Desktop only', desktopOnlyDesc: 'Use the desktop app' }
  };
  const snapshot = createHardwareSnapshotController({
    overlay,
    definition: {
      prefix: 'hardwareTest',
      command: 'unused_in_browser_test',
      text: key => labels[lang][key] || key,
      render: () => {},
      updatedAt: () => ''
    },
    isTauri: false,
    onLangChange: callback => {
      languageListener = callback;
      return () => { languageListener = null; };
    }
  });
  snapshot.open();
  await Promise.resolve();
  assert.equal(content.children[0].children[0].textContent, '仅支持桌面端');
  assert.equal(content.children[0].children[1].textContent, '请使用桌面版');
  lang = 'en';
  languageListener();
  assert.equal(content.children[0].children[0].textContent, 'Desktop only');
  assert.equal(content.children[0].children[1].textContent, 'Use the desktop app');
  snapshot.dispose();
  assert.equal(languageListener, null);

  let resolveLive;
  const rendered = [];
  const liveSnapshot = createHardwareSnapshotController({
    overlay,
    definition: {
      prefix: 'hardwareTest',
      command: 'full_snapshot',
      text: key => labels.en[key] || key,
      render: (content, data) => {
        rendered.push(data.current.value);
        content.tables = [{ scrollLeft: 0 }];
        content.scrollTop = 0;
      },
      updatedAt: () => '',
      live: {
        command: 'live_snapshot',
        intervalMs: 60_000,
        merge: (data, live) => ({ ...data, current: { ...data.current, ...live } })
      }
    },
    isTauri: true,
    onLangChange: () => () => {},
    tauri: Promise.resolve({
      invoke(command) {
        if (command === 'full_snapshot') return Promise.resolve({ current: { value: 1 } });
        return new Promise(resolve => { resolveLive = resolve; });
      }
    })
  });
  liveSnapshot.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(rendered, [1]);
  content.scrollTop = 500;
  content.tables[0].scrollLeft = 180;
  const currentLive = liveSnapshot.refreshLive();
  await Promise.resolve();
  resolveLive({ value: 2 });
  await currentLive;
  assert.deepEqual(rendered, [1, 2]);
  assert.equal(content.scrollTop, 500, 'live refresh preserves the reading position');
  assert.equal(content.tables[0].scrollLeft, 180, 'live refresh preserves table horizontal scroll');
  const staleLive = liveSnapshot.refreshLive();
  await Promise.resolve();
  liveSnapshot.close();
  resolveLive({ value: 3 });
  await staleLive;
  assert.deepEqual(rendered, [1, 2]);
  liveSnapshot.dispose();
} finally {
  globalThis.document = originalDocument;
}

console.log('Hardware inspector lazy family and lifecycle contract checks passed.');
