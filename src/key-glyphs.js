// Prompt glyphs. Game strings name keys by their default code, written as
// "[F] 起身", "[SPACE / W] 点火起飞" or "<b>W/S</b> 推进". This turns those
// tokens into drawn keycaps that show the player's own binding, mouse glyphs,
// or, while a controller is in use, the button that does it in the current
// context (flight or on foot), drawn for that controller's family.

import { boundCode, keyLabel } from './input-remap.js';
import { gamePrefs } from './game-prefs.js';
import { buttonForCode, buttonLabel, buttonShape, LMB, RMB, WHEEL, WHEEL_CODES } from './pad-bindings.js';
import { pad } from './pad-state.js';

let device = 'kbm';
const listeners = new Set();
export function inputDevice() { return device; }
export function padFamily() { return pad.family; }

function setBodyClasses() {
  const body = document.body;
  if (!body) return;
  body.classList.toggle('input-gamepad', device === 'pad');
  for (const family of ['xbox', 'playstation', 'switch', 'generic']) {
    body.classList.toggle('pad-' + family, device === 'pad' && pad.family === family);
  }
}

function notify() {
  relabelStaticKeys();
  for (const fn of listeners) fn(device);
}

export function setInputDevice(next, family = pad.family) {
  if (next === device && family === pad.family) return;
  device = next;
  pad.family = family;
  pad.active = device === 'pad';
  setBodyClasses();
  // Legends built after the first pass (the star map) pick up their labels.
  if (device === 'pad' && typeof document !== 'undefined' && document.body) decorateStaticKeys();
  notify();
}

// Plain-text key name for HUD lines that are written with textContent.
export function keyText(code) {
  if (device === 'pad') {
    const button = buttonForCode(code, promptContext, gamePrefs.get().controls.padBindings);
    if (button) return buttonLabel(button, pad.family);
  }
  return keyLabel(boundCode(code));
}

// The context the prompts describe changed (ship <-> on foot).
let promptContext = 'flight';
export function setPromptContext(context) {
  if (context !== 'flight' && context !== 'foot') return;
  if (context === promptContext) return;
  promptContext = context;
  if (device === 'pad') notify();
}
export function onInputDevice(fn) { listeners.add(fn); return () => listeners.delete(fn); }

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

// PlayStation face buttons are shapes, not letters.
const PS_FACE = {
  A: '<path d="M4 4l8 8M12 4l-8 8"/>',
  B: '<circle cx="8" cy="8" r="4.6"/>',
  X: '<rect x="3.6" y="3.6" width="8.8" height="8.8"/>',
  Y: '<path d="M8 3.2l5 8.6H3Z"/>',
};

// One controller button -> glyph HTML. `stick` draws a stick to tilt
// (movement, look) rather than one to click.
export function padGlyph(button, { stick = null } = {}) {
  const family = pad.family;
  if (stick) {
    return `<kbd class="kc kc-pad kc-stick kc-tilt" data-pad="${stick}S" aria-label="${stick === 'L' ? '左' : '右'}摇杆">${stick}</kbd>`;
  }
  const shape = buttonShape(button);
  const label = buttonLabel(button, family);
  if (family === 'playstation' && PS_FACE[button]) {
    return `<kbd class="kc kc-pad kc-face kc-ps" data-pad="${button}" aria-label="${label}">\u200b`
      + `<svg viewBox="0 0 16 16" aria-hidden="true">${PS_FACE[button]}</svg></kbd>`;
  }
  return `<kbd class="kc kc-pad kc-${shape}${label.length > 2 ? ' kc-wide' : ''}" data-pad="${button}">${label}</kbd>`;
}

function cap(label, wide = false) {
  return `<kbd class="kc${wide || label.length > 1 ? ' kc-wide' : ''}">${label}</kbd>`;
}

function padContext() {
  if (pad.context === 'cinematic') return 'cinematic';
  return promptContext;
}

// A default code (or mouse button) -> controller glyph, or null if no
// button does it here.
function padFor(code) {
  const context = padContext();
  if (context === 'cinematic') return code === 'Space' || code === 'Enter' ? padGlyph('A') : null;
  if (code === 'Escape') return padGlyph('MENU');
  if (code === 'Enter') return padGlyph('A');
  const bindings = gamePrefs.get().controls.padBindings;
  // In the ship the triggers are the throttle (W / S, looked up below) and
  // the left stick lifts, rolls and strafes; on foot it walks.
  if (context === 'flight' && ['KeyA', 'KeyD', 'KeyR', 'KeyC', 'KeyQ', 'KeyE'].includes(code)) return padGlyph(null, { stick: 'L' });
  if (context !== 'flight' && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(code)) return padGlyph(null, { stick: 'L' });
  // A code with no button of its own in this context is reached through
  // the quick wheel, when the wheel offers it.
  const play = context === 'foot' ? 'foot' : 'flight';
  const button = buttonForCode(code, play, bindings)
    ?? (WHEEL_CODES.has(code) ? buttonForCode(WHEEL, play, bindings) : null);
  return button ? padGlyph(button) : null;
}

// One key token ("W", "SPACE", "RMB", "WASD") -> glyph HTML, or null.
function glyph(token) {
  const t = token.trim();
  if (!t) return null;
  if (/^WASD$/i.test(t)) {
    if (device === 'pad') return padGlyph(null, { stick: 'L' });
    return ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => cap(keyLabel(boundCode(code)))).join('');
  }
  if (/^(MOUSE|鼠标)$/i.test(t) && device === 'pad') return padGlyph(null, { stick: 'R' });
  const mouse = MOUSE[t.toUpperCase()] || MOUSE[t];
  if (mouse) {
    if (device === 'pad') {
      const code = { l: LMB, r: RMB }[mouse];
      const g = code == null ? null : padFor(code);
      if (g) return g;
      if (mouse === 'w' || mouse === 'm') return padGlyph(null, { stick: 'R' });
    }
    return mouseGlyph(mouse);
  }
  const code = codeFor(t);
  if (!code) return null;
  if (device === 'pad') {
    const g = padFor(code);
    if (g) return g;
  }
  const label = code === 'Escape' ? 'ESC' : code === 'Enter' ? 'ENTER' : keyLabel(boundCode(code));
  return cap(label);
}

// "W/S", "SPACE / W", "RMB/Z/中键" -> glyphs joined by a thin slash; null if
// any part is not a key (so "<b>1.5×</b>" or "<b>单指</b>" stay text).
function keyGroup(inner) {
  const parts = inner.split('/');
  const glyphs = parts.map(glyph);
  if (glyphs.some((g) => !g)) return null;
  // On a controller, W/S A/D pairs collapse to one stick glyph.
  const unique = [...new Set(glyphs)];
  return `<span class="kg">${unique.join('<i class="kc-or">/</i>')}</span>`;
}

// Whole prompts that read differently on a controller.
const PAD_PROMPTS = {
  // Ship power: hold the map button and use the d-pad (gamepad.js).
  '[ALT] + 方向键': () => {
    const map = buttonForCode('KeyM', 'flight', gamePrefs.get().controls.padBindings) || 'VIEW';
    return `按住 <span class="kg">${padGlyph(map)}</span>+ <span class="kg">${padGlyph('UP')}</span>`;
  },
};

export function formatPrompt(text) {
  if (!text) return '';
  if (device === 'pad' && PAD_PROMPTS[text]) return PAD_PROMPTS[text]();
  return String(text)
    .replace(/\[([^\]]{1,24})\]/g, (whole, inner) => keyGroup(inner) || whole)
    .replace(/<b>([^<]{1,24})<\/b>/g, (whole, inner) => keyGroup(inner) || whole);
}

// Static menu legends (<kbd>ESC</kbd> in a menu row or footer) get the
// controller button that does the same thing in menus (gamepad.js MENU_KEYS);
// CSS swaps the label while a pad is in use and hides keys a controller has
// no button for.
const STATIC_PAD = {
  ENTER: 'A', ESC: 'B', Q: 'LB', E: 'RB', R: 'Y', F: 'X', M: 'VIEW', V: 'RS',
  '↑': 'UP', '↓': 'DOWN', '←': 'LEFT', '→': 'RIGHT',
};
// Legends shown during flight, not in a menu.
const STATIC_FLIGHT = { '#fold-abort kbd': 'KeyX', '#star-map-btn kbd': 'KeyM' };
// Legends whose controller button is fixed by the screen they sit on.
const STATIC_BUTTON = { '#sm-routeAction kbd': 'Y' };
const STATIC_SCOPE = '.menu-item kbd, .hero-card-foot kbd, #pause-overlay footer kbd, .gfx-tabs > kbd, #graphics-settings-panel footer kbd, #fold-abort kbd, #star-map-btn kbd, #sm-back kbd, #sm-routeAction kbd, .gfx-compare kbd, [data-pad-legend] kbd';

function relabelStaticKeys(root = document) {
  for (const kbd of root.querySelectorAll?.('kbd.kc-static[data-pad]') || []) {
    kbd.dataset.padLabel = buttonLabel(kbd.dataset.pad, pad.family);
  }
}

export function decorateStaticKeys(root = document) {
  const bindings = gamePrefs.get().controls.padBindings;
  const flight = new Map();
  for (const [selector, code] of Object.entries(STATIC_FLIGHT)) {
    for (const kbd of root.querySelectorAll(selector)) flight.set(kbd, code);
  }
  const fixed = new Map();
  for (const [selector, button] of Object.entries(STATIC_BUTTON)) {
    for (const kbd of root.querySelectorAll(selector)) fixed.set(kbd, button);
  }
  for (const kbd of root.querySelectorAll(STATIC_SCOPE)) {
    if (kbd.classList.contains('kc')) continue;
    kbd.classList.add('kc-static');
    const pad = fixed.get(kbd) || (flight.has(kbd)
      ? buttonForCode(flight.get(kbd), 'flight', bindings)
      : STATIC_PAD[kbd.textContent.trim().toUpperCase()]);
    if (pad) kbd.dataset.pad = pad; else delete kbd.dataset.pad;
  }
  relabelStaticKeys(root);
}
gamePrefs.subscribe(() => { if (typeof document !== 'undefined' && document.body) decorateStaticKeys(); });
