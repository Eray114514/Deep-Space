// One input seam between the devices and the game. Gameplay code reads the
// default key codes (KeyW, Space, ...) and raw mouse movement everywhere; this
// layer sits in the window capture phase and rewrites what arrives:
//   - key bindings: a permutation of codes chosen in Settings > Controls;
//   - mouse look: sensitivity and per-context Y inversion;
//   - virtual devices (gamepad) inject already-logical events through here.
// Rewritten events are re-dispatched at the original target and marked so the
// layer never processes its own output.

import { gamePrefs } from './game-prefs.js';

const ours = new WeakSet();
let forward = new Map();   // default code -> physical code
let reverse = new Map();   // physical code -> default code
let suspended = () => false;
let lookContext = () => 'flight';
const carry = { mousemove: [0, 0], pointermove: [0, 0] };

// Codes a player may bind. Escape, Enter and arrows stay fixed: menus need them.
export const BINDABLE = new Set([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(c => 'Key' + c),
  ...'0123456789'.split('').map(d => 'Digit' + d),
  'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltLeft', 'Tab', 'CapsLock',
  'BracketLeft', 'BracketRight', 'Backquote', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash',
  'Minus', 'Equal', 'Backslash',
]);

// The actions shown in Settings > Controls, by the default key that drives
// them. One key often serves a flight and an on-foot action.
export const ACTIONS = [
  ['移动', [
    ['KeyW', '前进推力 / 向前走'],
    ['KeyS', '反推 / 后退'],
    ['KeyA', '左侧推 / 左移'],
    ['KeyD', '右侧推 / 右移'],
    ['KeyR', '上升 / 换弹'],
    ['KeyC', '下降 / 蹲伏'],
    ['ShiftLeft', '加力 / 奔跑'],
    ['Space', '脉冲冲刺 / 跳跃 / 开伞'],
  ]],
  ['飞行', [
    ['KeyQ', '左滚转 / 投掷手雷'],
    ['KeyE', '右滚转 / 开关尾舱门'],
    ['KeyX', '制动至停'],
    ['KeyG', '高速航行、前往航标 / 取出或收起武器'],
    ['KeyL', '自动着陆（Shift 定高悬停）'],
    ['KeyZ', '按住自由视角'],
    ['KeyV', '切换视角'],
  ]],
  ['交互', [
    ['KeyF', '交互 / 起身 / 入座'],
    ['KeyT', '召回飞船'],
    ['KeyM', '银河星图'],
    ['KeyN', '舰载电台'],
    ['KeyK', '电台开关'],
    ['BracketLeft', '上一首'],
    ['BracketRight', '下一首'],
    ['KeyP', '拍照模式'],
    ['KeyH', '隐藏界面'],
  ]],
];

export function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return ({
    Space: 'SPACE', ShiftLeft: 'SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'CTRL', AltLeft: 'ALT', Tab: 'TAB',
    CapsLock: 'CAPS', BracketLeft: '[', BracketRight: ']', Backquote: '`', Semicolon: ';', Quote: "'",
    Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', Backslash: '\\', Escape: 'ESC', Enter: 'ENTER',
  })[code] || code;
}

function keyValue(code, shift) {
  if (code.startsWith('Key')) return shift ? code.slice(3) : code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  return ({
    Space: ' ', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', AltLeft: 'Alt', Tab: 'Tab',
    CapsLock: 'CapsLock', BracketLeft: '[', BracketRight: ']', Backquote: '`', Semicolon: ';', Quote: "'",
    Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', Backslash: '\\',
  })[code] || code;
}

// The physical key the player presses for a default code.
export function boundCode(defaultCode) { return forward.get(defaultCode) || defaultCode; }
export function boundLabel(defaultCode) { return keyLabel(boundCode(defaultCode)); }

// Bind defaultCode to physical; whichever action held physical takes the
// key defaultCode leaves, so the map stays a permutation.
export function rebind(bindings, defaultCode, physical) {
  const map = new Map(Object.entries(bindings || {}));
  const get = (d) => map.get(d) || d;
  const previous = get(defaultCode);
  if (previous === physical) return Object.fromEntries(map);
  let holder = null;
  for (const d of new Set([...map.keys(), physical])) if (get(d) === physical) holder = d;
  map.set(defaultCode, physical);
  if (holder && holder !== defaultCode) map.set(holder, previous);
  for (const [d, p] of [...map]) if (d === p) map.delete(d);
  return Object.fromEntries(map);
}

function load(bindings) {
  forward = new Map(Object.entries(bindings || {}));
  reverse = new Map();
  for (const [d, p] of forward) reverse.set(p, d);
  // A key that was rebound away and not taken back maps to nothing new: the
  // permutation guarantees every physical key resolves to exactly one code.
}

export function setRemapSuspended(fn) { suspended = fn; }
export function setLookContext(fn) { lookContext = fn; }
export function currentLookContext() { return lookContext(); }

function editableTarget(target) {
  return target?.closest?.('input[type="text"], input[type="search"], textarea, [contenteditable="true"]');
}

function cloneKey(e, code) {
  return new KeyboardEvent(e.type, {
    code, key: keyValue(code, e.shiftKey), location: e.location, repeat: e.repeat,
    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
    bubbles: true, cancelable: true, composed: true,
  });
}

function onKey(e) {
  if (ours.has(e) || suspended() || editableTarget(e.target)) return;
  const logical = reverse.get(e.code) || (forward.has(e.code) ? `Unbound:${e.code}` : null);
  if (!logical) return;
  e.stopImmediatePropagation();
  if (logical.startsWith('Unbound:')) return;
  const copy = cloneKey(e, logical);
  ours.add(copy);
  (e.target || window).dispatchEvent(copy);
  if (copy.defaultPrevented) e.preventDefault();
}

function lookScale() {
  const c = gamePrefs.get().controls;
  const k = c.sensitivity / 100;
  const invert = lookContext() === 'walk' ? c.invertWalkY : c.invertFlightY;
  return [k, invert ? -k : k];
}

function cloneMove(e, dx, dy) {
  const init = {
    bubbles: true, cancelable: true, composed: true, view: window,
    screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
    button: e.button, buttons: e.buttons, movementX: dx, movementY: dy,
    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
  };
  return e.type === 'pointermove'
    ? new PointerEvent('pointermove', { ...init, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary })
    : new MouseEvent('mousemove', init);
}

function integerStep(type, dx, dy) {
  const acc = carry[type];
  acc[0] += dx; acc[1] += dy;
  const ix = Math.trunc(acc[0]), iy = Math.trunc(acc[1]);
  acc[0] -= ix; acc[1] -= iy;
  return [ix, iy];
}

function onMove(e) {
  if (ours.has(e) || !document.pointerLockElement || e.pointerType === 'touch') return;
  const [kx, ky] = lookScale();
  if (kx === 1 && ky === 1) return;
  e.stopImmediatePropagation();
  const [dx, dy] = integerStep(e.type, (e.movementX || 0) * kx, (e.movementY || 0) * ky);
  const copy = cloneMove(e, dx, dy);
  ours.add(copy);
  (e.target || document).dispatchEvent(copy);
}

// Virtual devices: dispatch logical input as if it came from the keyboard.
export function injectKey(code, down, { repeat = false, shift = false } = {}) {
  const event = new KeyboardEvent(down ? 'keydown' : 'keyup', {
    code, key: keyValue(code, shift), repeat, shiftKey: shift, bubbles: true, cancelable: true, composed: true,
  });
  ours.add(event);
  (document.activeElement && document.activeElement !== document.body ? document.activeElement : window).dispatchEvent(event);
  return event;
}

export function injectLook(dx, dy) {
  const target = document.pointerLockElement || document;
  const [ix, iy] = integerStep('mousemove', dx, dy);
  if (!ix && !iy) return;
  const mouse = new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, view: window, movementX: ix, movementY: iy });
  ours.add(mouse);
  target.dispatchEvent(mouse);
  if (target instanceof Element) {
    const pointer = new PointerEvent('pointermove', {
      bubbles: true, cancelable: true, composed: true, view: window, movementX: ix, movementY: iy,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    });
    ours.add(pointer);
    target.dispatchEvent(pointer);
  }
}

export function injectButton(button, down) {
  const target = document.pointerLockElement;
  if (!target) return;
  const mask = button === 0 ? 1 : button === 2 ? 2 : 4;
  const init = { bubbles: true, cancelable: true, composed: true, view: window, button, buttons: down ? mask : 0,
    clientX: innerWidth / 2, clientY: innerHeight / 2 };
  for (const type of down ? ['pointerdown', 'mousedown'] : ['pointerup', 'mouseup']) {
    const event = type.startsWith('pointer')
      ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true })
      : new MouseEvent(type, init);
    ours.add(event);
    target.dispatchEvent(event);
  }
}

export function isInjected(event) { return ours.has(event); }

let installed = false;
export function installInputRemap() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('pointermove', onMove, true);
  gamePrefs.subscribe((prefs) => load(prefs.controls.bindings));
}
installInputRemap();
