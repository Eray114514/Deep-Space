// Shown in place of the game when it cannot be drawn, or before it when it may
// not hold. There is no lesser renderer to fall back to: a browser without
// WebGPU is sent to one that has it, and one whose graphics card did not answer
// is told what to look at.
import { t } from './i18n/index.js';
import { closePanel, openPanel } from './panel-motion.js';
import { VERSION } from './version.js';

const NOTICES = {
  'webgpu-missing': { text: 'gpu.missing', steps: ['browser', 'update', 'apple'], actions: ['copy', 'retry'] },
  'webgpu-failed': { text: 'gpu.failed', steps: ['restart', 'acceleration', 'driver'], actions: ['retry'] },
  'webgpu-lost': { text: 'gpu.lost', steps: ['restart', 'tabs', 'driver'], actions: ['retry'] },
  'webgpu-memory': { text: 'gpu.memory', steps: ['programs', 'paging', 'restart'], actions: ['light', 'retry'] },
  // Questions of start-guard.js: the game waits for the answer.
  'graphics-integrated': { text: 'gpu.integrated', steps: ['windows', 'choose', 'relaunch'], actions: ['settings', 'copy', 'insist'] },
  'graphics-integrated-elsewhere': { text: 'gpu.integrated', steps: ['dedicated', 'computer'], actions: ['copy', 'insist'] },
  'memory-narrow': { text: 'memory.narrow', steps: ['browser'], actions: ['copy', 'anyway'] },
  'memory-low': { text: 'memory.low', steps: ['programs', 'browser'], actions: ['light', 'go'] },
  'memory-loading': { text: 'memory.loading', steps: ['programs', 'browser'], actions: ['light', 'go'] },
  'memory-playing': { text: 'memory.playing', steps: ['programs', 'browser'], actions: ['light', 'go'] },
};

// What a player's screenshot has to tell: which release, browser and system.
const browserName = () => navigator.userAgent
  .replace(/Mozilla\/5\.0 |AppleWebKit\/[\d.]+ |\(KHTML, like Gecko\) | Safari\/[\d.]+/g, '');

// Where Windows has to be shown the browser, if it is one that says its name.
function browserPlace() {
  const brands = navigator.userAgentData?.brands?.map(({ brand }) => brand) ?? [];
  if (brands.includes('Microsoft Edge')) return 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  if (brands.includes('Google Chrome')) return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (/Firefox\//.test(navigator.userAgent)) return 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
  return t('gpu.choose.find');
}

/** Resolves with the answer to a question ('light' or 'go'); a verdict has none. */
export function showGraphicsNotice(code, reason = '', { memory, gpu, light = true } = {}) {
  const panel = document.getElementById('graphics-notice');
  if (!panel) return Promise.resolve('go');
  const { text, steps, actions } = NOTICES[code] ?? NOTICES['webgpu-failed'];
  const asks = /^(?:memory|graphics)-/.test(code);
  if (!asks) {
    document.getElementById('loading')?.classList.add('hidden');
    window.deepSpaceBoot?.done();
  }
  const el = (id) => document.getElementById('graphics-notice-' + id);
  el('title').textContent = t(`${text}.title`);
  el('summary').textContent = t(`${text}.summary`, { memory, gpu });
  el('steps').replaceChildren(...steps.map((step, index) => {
    const item = document.createElement('li');
    const number = document.createElement('span');
    number.textContent = `0${index + 1}`;
    const body = document.createElement('div'), heading = document.createElement('b'), words = document.createElement('p');
    heading.textContent = t(`gpu.${step}.title`);
    words.textContent = t(`gpu.${step}.body`, { place: step === 'choose' && browserPlace() });
    body.append(heading, words);
    item.append(number, body);
    return item;
  }));
  el('detail').textContent = t('gpu.detail', {
    reason: [reason, `v${VERSION}`, browserName(), navigator.deviceMemory && `${navigator.deviceMemory} GB`].filter(Boolean).join(' · '),
  });

  return new Promise((answer) => {
    const choose = choice => () => { closePanel(panel, { kind: 'notice' }); answer(choice); };
    const run = {
      // Another browser needs the address.
      async copy({ target }) {
        try {
          await navigator.clipboard.writeText(location.origin + location.pathname);
          target.textContent = t('gpu.copied');
        } catch { /* the address bar still has it */ }
      },
      retry: () => location.reload(),
      // The page of Windows that decides which card a program gets.
      settings: () => { location.href = 'ms-settings:display-advancedgraphics'; },
      light: choose('light'), go: choose('go'), anyway: choose('go'), insist: choose('go'),
    };
    const buttons = actions.filter(name => name !== 'light' || light).map((name, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `graphics-notice-${name}`;
      button.textContent = t(`gpu.${name}`);
      button.classList.toggle('is-primary', !index);
      button.onclick = run[name];
      return button;
    });
    el('actions').replaceChildren(...buttons);
    openPanel(panel, { kind: 'notice' });
    buttons[0].focus({ preventScroll: true });
  });
}
