// Shown in place of the game when it cannot be drawn. There is no lesser
// renderer to fall back to: a browser without WebGPU is sent to one that has
// it, and one whose graphics card did not answer is told what to look at.
import { t } from './i18n/index.js';

const NOTICES = {
  'webgpu-missing': { text: 'missing', steps: ['browser', 'update', 'apple'], copy: true },
  'webgpu-failed': { text: 'failed', steps: ['restart', 'acceleration', 'driver'] },
  'webgpu-lost': { text: 'lost', steps: ['restart', 'tabs', 'driver'] },
};

export function showGraphicsNotice(code, reason = '') {
  const panel = document.getElementById('graphics-notice');
  if (!panel) return;
  document.getElementById('loading')?.classList.add('hidden');
  window.deepSpaceBoot?.done();
  const { text, steps, copy = false } = NOTICES[code] ?? NOTICES['webgpu-failed'];
  const el = (id) => document.getElementById('graphics-notice-' + id);
  el('title').textContent = t(`gpu.${text}.title`);
  el('summary').textContent = t(`gpu.${text}.summary`);
  el('steps').replaceChildren(...steps.map((step, index) => {
    const item = document.createElement('li');
    const number = document.createElement('span');
    number.textContent = `0${index + 1}`;
    const body = document.createElement('div'), heading = document.createElement('b'), words = document.createElement('p');
    heading.textContent = t(`gpu.${step}.title`);
    words.textContent = t(`gpu.${step}.body`);
    body.append(heading, words);
    item.append(number, body);
    return item;
  }));
  el('detail').textContent = reason ? t('gpu.detail', { reason }) : '';
  el('detail').parentElement.classList.toggle('hidden', !reason);

  // Another browser needs the address; this one needs another try.
  const copyButton = el('copy'), retryButton = el('retry');
  copyButton.classList.toggle('hidden', !copy);
  copyButton.classList.toggle('is-primary', copy);
  retryButton.classList.toggle('is-primary', !copy);
  copyButton.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      copyButton.textContent = t('gpu.copied');
    } catch { /* the address bar still has it */ }
  };
  retryButton.onclick = () => location.reload();
  panel.classList.remove('hidden');
  (copy ? copyButton : retryButton).focus({ preventScroll: true });
}
