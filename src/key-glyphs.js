// Prompt glyphs. Game strings name keys by their default code, written as
// "[F] 起身", "[SPACE / W] 点火起飞" or "<b>W/S</b> 推进". This turns those
// tokens into drawn keycaps that show the player's own binding, mouse glyphs,
// or gamepad buttons while a controller is in use.

import { boundCode, keyLabel } from './input-remap.js';

let device = 'kbm';
const listeners = new Set();
export function inputDevice() { return device; }
export function setInputDevice(next) {
  if (next === device) return;
  device = next;
  document.body.classList.toggle('input-gamepad', device === 'pad');
  for (const fn of listeners) fn(device);
}
export function onInputDevice(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Default code -> gamepad button (standard mapping, Xbox names).
export const PAD_GLYPHS = {
  KeyW: 'L', KeyA: 'L', KeyS: 'L', KeyD: 'L',
  Space: 'A', KeyC: 'B', KeyF: 'X', KeyV: 'Y', KeyQ: 'LB', KeyE: 'RB',
  KeyR: '↑', KeyX: '↓', KeyG: '←', KeyL: '→', KeyT: '→',
  ShiftLeft: 'L3', KeyZ: 'R3', KeyM: 'VIEW', Escape: 'MENU',
  LMB: 'RT', RMB: 'LT', MOVE: 'L', LOOK: 'R',
};

const MOUSE = {
  LMB: 'l', 左键: 'l', RMB: 'r', 右键: 'r', MMB: 'm', 中键: 'm', 滚轮: 'w', WHEEL: 'w',
};
const NAMED = {
  SPACE: 'Space', 空格: 'Space', SHIFT: 'ShiftLeft', CTRL: 'ControlLeft', ALT: 'AltLeft', TAB: 'Tab',
  ESC: 'Escape', ENTER: 'Enter', BACKSPACE: 'Backspace', '[': 'BracketLeft', ']': 'BracketRight',
};

function codeFor(token) {
  const upper = token.toUpperCase();
  if (/^[A-Z]$/.test(upper)) return 'Key' + upper;
  if (/^[0-9]$/.test(upper)) return 'Digit' + upper;
  return NAMED[upper] || NAMED[token] || null;
}

function mouseGlyph(part) {
  const fill = (p) => (p === part ? ' class="on"' : '');
  return `<kbd class="kc kc-mouse" aria-label="${{ l: '鼠标左键', r: '鼠标右键', m: '鼠标中键', w: '鼠标滚轮' }[part]}">`
    // A zero-width text run gives the glyph the same baseline as lettered keycaps.
    + '\u200b<svg viewBox="0 0 12 16" aria-hidden="true"><rect x=".75" y=".75" width="10.5" height="14.5" rx="5.25"/>'
    + `<path${fill('l')} d="M6 .75A5.25 5.25 0 0 0 .75 6v.5H6Z"/><path${fill('r')} d="M6 .75A5.25 5.25 0 0 1 11.25 6v.5H6Z"/>`
    + `<rect${fill(part === 'w' || part === 'm' ? part : '')} x="5" y="2.6" width="2" height="3.4" rx="1"/></svg></kbd>`;
}

function padGlyph(name) {
  const shape = /^[ABXY]$/.test(name) ? 'face' : /^[LR]$/.test(name) ? 'stick' : /^[↑↓←→]$/.test(name) ? 'dpad' : 'shoulder';
  return `<kbd class="kc kc-pad kc-${shape}" data-pad="${name}">${name}</kbd>`;
}

function cap(label, wide = false) {
  return `<kbd class="kc${wide || label.length > 1 ? ' kc-wide' : ''}">${label}</kbd>`;
}

// One key token ("W", "SPACE", "RMB", "WASD") -> glyph HTML, or null.
function glyph(token) {
  const t = token.trim();
  if (!t) return null;
  if (/^WASD$/i.test(t)) {
    if (device === 'pad') return padGlyph('L');
    return ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => cap(keyLabel(boundCode(code)))).join('');
  }
  const mouse = MOUSE[t.toUpperCase()] || MOUSE[t];
  if (mouse) {
    const pad = { l: 'RT', r: 'LT' }[mouse];
    return device === 'pad' && pad ? padGlyph(pad) : mouseGlyph(mouse);
  }
  const code = codeFor(t);
  if (!code) return null;
  if (device === 'pad' && PAD_GLYPHS[code]) return padGlyph(PAD_GLYPHS[code]);
  const label = code === 'Escape' ? 'ESC' : code === 'Enter' ? 'ENTER' : keyLabel(boundCode(code));
  return cap(label);
}

// "W/S", "SPACE / W", "RMB/Z/中键" -> glyphs joined by a thin slash; null if
// any part is not a key (so "<b>1.5×</b>" or "<b>单指</b>" stay text).
function keyGroup(inner) {
  const parts = inner.split('/');
  const glyphs = parts.map(glyph);
  if (glyphs.some((g) => !g)) return null;
  // On a controller, W/S A/D R/C pairs collapse to one stick or pad glyph.
  const unique = [...new Set(glyphs)];
  return `<span class="kg">${unique.join('<i class="kc-or">/</i>')}</span>`;
}

export function formatPrompt(text) {
  if (!text) return '';
  return String(text)
    .replace(/\[([^\]]{1,24})\]/g, (whole, inner) => keyGroup(inner) || whole)
    .replace(/<b>([^<]{1,24})<\/b>/g, (whole, inner) => keyGroup(inner) || whole);
}

// Static menu legends (<kbd>ESC</kbd> in a menu row or footer) get the
// controller button they map to; CSS swaps the label while a pad is in use
// and hides keys a controller has no button for.
const STATIC_PAD = {
  ENTER: 'A', ESC: 'B', Q: 'LB', E: 'RB', R: 'Y', F: 'X', M: 'VIEW', X: '↓',
  '↑': '↑', '↓': '↓', '←': '←', '→': '→',
};
const STATIC_SCOPE = '.menu-item kbd, .hero-card-foot kbd, #pause-overlay footer kbd, .gfx-tabs > kbd, #graphics-settings-panel footer kbd, #fold-abort kbd, #star-map-btn kbd';
export function decorateStaticKeys(root = document) {
  for (const kbd of root.querySelectorAll(STATIC_SCOPE)) {
    if (kbd.classList.contains('kc')) continue;
    kbd.classList.add('kc-static');
    const pad = STATIC_PAD[kbd.textContent.trim().toUpperCase()];
    if (pad) kbd.dataset.pad = pad; else delete kbd.dataset.pad;
  }
}
