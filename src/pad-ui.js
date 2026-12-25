// Controller-only overlays: the quick wheel, the hold-progress ring and a
// short notice line. Drawn in the HUD's cold white line language
// (docs/ui-design-language.md); styles live in gamepad.css.
//
// The wheel is opened by a held button (gamepad.js). The right stick points
// at a slot; the slot stays chosen when the stick is let go, and returning
// to the centre for a moment clears it, so letting go of the button there
// cancels. While open the simulation runs slowly (pad.timeScale).

import { pad } from './pad-state.js';
import { padGlyph } from './key-glyphs.js';
import { t } from './i18n/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SLOW = 0.25;
const OUTER = 182;
const INNER = 92;

let root = null;
let wheel = null;   // { pages, page, slot, centreAt, ctx }

function el(tag, className, parent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  parent?.appendChild(node);
  return node;
}

function sectorPath(a0, a1, r0, r1) {
  const p = (a, r) => `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${p(a0, r1)} A ${r1} ${r1} 0 ${large} 1 ${p(a1, r1)} L ${p(a1, r0)} A ${r0} ${r0} 0 ${large} 0 ${p(a0, r0)} Z`;
}

function ensureRoot() {
  if (root) return root;
  root = el('div', 'pad-wheel', document.body);
  root.id = 'pad-wheel';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = `
    <div class="pad-wheel-tabs"></div>
    <div class="pad-wheel-ring">
      <svg viewBox="${-OUTER - 2} ${-OUTER - 2} ${OUTER * 2 + 4} ${OUTER * 2 + 4}"></svg>
      <div class="pad-wheel-labels"></div>
      <div class="pad-wheel-centre"><b></b><span></span></div>
    </div>
    <div class="pad-wheel-foot"></div>`;
  return root;
}

function render() {
  const r = ensureRoot();
  const page = wheel.pages[wheel.page];
  const items = page.items;
  const n = Math.max(items.length, 1);
  const step = (Math.PI * 2) / n;
  const svg = r.querySelector('svg');
  svg.replaceChildren();
  const labels = r.querySelector('.pad-wheel-labels');
  labels.replaceChildren();
  items.forEach((item, i) => {
    const a = i * step;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', sectorPath(a - step / 2 + 0.012, a + step / 2 - 0.012, INNER, OUTER));
    path.setAttribute('class', 'pad-wheel-slot'
      + (i === wheel.slot ? ' is-selected' : '')
      + (item.disabled ? ' is-disabled' : '')
      + (item.active ? ' is-active' : ''));
    svg.appendChild(path);
    const mid = (INNER + OUTER) / 2;
    const label = el('div', 'pad-wheel-label'
      + (i === wheel.slot ? ' is-selected' : '')
      + (item.disabled ? ' is-disabled' : '')
      + (item.active ? ' is-active' : ''), labels);
    label.style.left = `calc(50% + ${(Math.sin(a) * mid).toFixed(1)}px)`;
    label.style.top = `calc(50% + ${(-Math.cos(a) * mid).toFixed(1)}px)`;
    el('b', '', label).textContent = item.label;
    if (item.sub) el('span', '', label).textContent = item.sub;
  });
  const chosen = items[wheel.slot];
  r.querySelector('.pad-wheel-centre b').textContent = chosen ? chosen.label : page.title;
  r.querySelector('.pad-wheel-centre span').textContent = chosen
    ? (chosen.disabled ? chosen.why || t('wheel.unavailable') : chosen.hint || t('wheel.release'))
    : t('wheel.howTo');
  const tabs = r.querySelector('.pad-wheel-tabs');
  tabs.replaceChildren();
  if (wheel.pages.length > 1) {
    wheel.pages.forEach((p, i) => {
      el('span', i === wheel.page ? 'is-current' : '', tabs).textContent = p.title;
    });
  }
  const foot = r.querySelector('.pad-wheel-foot');
  foot.innerHTML = wheel.pages.length > 1
    ? `<span class="kg">${padGlyph('RB')}</span> ${t('wheel.page')}`
    : '';
}

export function wheelIsOpen() { return !!wheel; }

export function openWheel(ctx, pages) {
  const usable = (pages || []).filter((p) => p.items.length);
  if (!usable.length) return false;
  const remembered = Math.min(openWheel.lastPage?.[ctx] ?? 0, usable.length - 1);
  wheel = { pages: usable, page: remembered, slot: -1, centreAt: 0, ctx };
  pad.wheelOpen = true;
  pad.timeScale = SLOW;
  render();
  ensureRoot().classList.add('is-open');
  document.body.classList.add('pad-wheel-open');
  window.dispatchEvent(new CustomEvent('ui-sound', { detail: 'ui_hover' }));
  return true;
}

export function wheelTurnPage(step) {
  if (!wheel || wheel.pages.length < 2) return;
  wheel.page = (wheel.page + step + wheel.pages.length) % wheel.pages.length;
  (openWheel.lastPage ||= {})[wheel.ctx] = wheel.page;
  wheel.slot = -1;
  render();
  window.dispatchEvent(new CustomEvent('ui-sound', { detail: 'ui_hover' }));
}

export function wheelPoint(x, y) {
  if (!wheel) return;
  const m = Math.hypot(x, y);
  const items = wheel.pages[wheel.page].items;
  let slot = wheel.slot;
  const now = performance.now();
  if (m > 0.5) {
    const angle = (Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2);
    const step = (Math.PI * 2) / items.length;
    slot = Math.round(angle / step) % items.length;
    wheel.centreAt = 0;
  } else if (m < 0.25) {
    // Back at the centre for a moment: nothing chosen.
    if (!wheel.centreAt) wheel.centreAt = now;
    else if (now - wheel.centreAt > 180) slot = -1;
  }
  if (slot !== wheel.slot) {
    wheel.slot = slot;
    render();
    if (slot >= 0) window.dispatchEvent(new CustomEvent('ui-sound', { detail: 'ui_hover' }));
  }
}

// Close; returns the chosen item (or null when cancelled or unavailable).
export function closeWheel() {
  if (!wheel) return null;
  const item = wheel.pages[wheel.page].items[wheel.slot] || null;
  wheel = null;
  pad.wheelOpen = false;
  pad.timeScale = 1;
  root?.classList.remove('is-open');
  document.body.classList.remove('pad-wheel-open');
  if (item && !item.disabled) {
    window.dispatchEvent(new CustomEvent('ui-sound', { detail: 'ui_click' }));
    return item;
  }
  return null;
}

// ---- hold ring ----------------------------------------------------------------
let ring = null;
export function holdRing(label, progress = 0) {
  if (!label) {
    ring?.classList.remove('is-open');
    return;
  }
  if (!ring) {
    ring = el('div', 'pad-hold', document.body);
    ring.setAttribute('aria-hidden', 'true');
    ring.innerHTML = '<i></i><span></span>';
  }
  ring.style.setProperty('--p', `${Math.round(progress * 100)}%`);
  ring.lastChild.textContent = label;
  ring.classList.add('is-open');
}

// ---- notice -------------------------------------------------------------------
let toast = null;
let toastTimer = 0;
export function padToast(text, ms = 2600) {
  if (!toast) {
    toast = el('div', 'pad-toast', document.body);
    toast.setAttribute('role', 'status');
  }
  clearTimeout(toastTimer);
  if (!text) { toast.classList.remove('is-open'); return; }
  toast.textContent = text;
  toast.classList.add('is-open');
  if (ms > 0) toastTimer = setTimeout(() => toast.classList.remove('is-open'), ms);
}
