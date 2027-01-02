// One input seam between the devices and the game. Gameplay code reads the
// default key codes (KeyW, Space, ...) and raw mouse movement everywhere; this
// layer sits in the window capture phase and rewrites what arrives:
//   - key bindings: a permutation of codes chosen in Settings > Controls;
//   - mouse look: sensitivity, per-context Y inversion and small steps eased (look-ease.js);
//   - virtual devices (gamepad) inject already-logical events through here.
// Rewritten events are re-dispatched at the original target and marked so the
// layer never processes its own output.

import './soft-pointer.js';   // (its listeners are to hear of the mouse before the ones below)
import { gamePrefs } from './game-prefs.js';
import { LookEase, setMovement } from './look-ease.js';
import { pad } from './pad-state.js';
import { t } from './i18n/index.js';

const ours = new WeakSet();
let forward = new Map();   // default code -> physical code
let reverse = new Map();   // physical code -> default code
let suspended = () => false;
let lookContext = () => 'flight';
// The browser tells of every move twice; each of the two is eased by itself.
const eased = { pointermove: { ease: new LookEase(), last: null }, mousemove: { ease: new LookEase(), last: null } };
let buttons = 0, settling = 0, settledAt = 0;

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
  ['move', ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyR', 'KeyC', 'ShiftLeft', 'Space']],
  ['flight', ['KeyQ', 'KeyE', 'KeyX', 'KeyG', 'KeyL', 'KeyZ', 'KeyV']],
  ['use', ['KeyF', 'KeyT', 'KeyY', 'KeyM', 'KeyN', 'KeyK', 'BracketLeft', 'BracketRight', 'KeyP', 'KeyH', 'KeyB']],
];

export const actionText = (code) => t('keys.' + code);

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

function cloneMove(e, dx, dy, buttons = e.buttons) {
  const init = {
    bubbles: true, cancelable: true, composed: true, view: window,
    screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
    button: e.button, buttons,
    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
  };
  return setMovement(e.type === 'pointermove'
    ? new PointerEvent('pointermove', { ...init, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary })
    : new MouseEvent('mousemove', init), dx, dy);
}

function onMove(e) {
  if (ours.has(e) || !document.pointerLockElement || e.pointerType === 'touch') return;
  // With a controller in hand the mouse only says that it is being taken up (gamepad.js).
  if (pad.active) return;
  buttons = e.buttons;
  const [kx, ky] = lookScale(), way = eased[e.type];
  const [dx, dy] = way.ease.add((e.movementX || 0) * kx, (e.movementY || 0) * ky);
  way.last = e;
  if (way.ease.waiting && !settling) {
    settledAt = performance.now();
    settling = requestAnimationFrame(settle);
  }
  if (dx === e.movementX && dy === e.movementY) return;
  e.stopImmediatePropagation();
  const copy = cloneMove(e, dx, dy);
  ours.add(copy);
  (e.target || document).dispatchEvent(copy);
}

function settle() {
  const now = performance.now(), dt = Math.max(0.001, (now - settledAt) / 1000), target = document.pointerLockElement;
  settling = 0; settledAt = now;
  for (const { ease, last } of Object.values(eased)) {
    if (!ease.waiting) continue;
    if (!target) { ease.clear(); continue; }
    const copy = cloneMove(last, ...ease.settle(dt), buttons);
    ours.add(copy);
    target.dispatchEvent(copy);
    if (ease.waiting && !settling) settling = requestAnimationFrame(settle);
  }
}

const onButton = (e) => { if (!ours.has(e)) buttons = e.buttons; };

// Virtual devices: dispatch logical input as if it came from the keyboard.
export function injectKey(code, down, { repeat = false, shift = false } = {}) {
  const event = new KeyboardEvent(down ? 'keydown' : 'keyup', {
    code, key: keyValue(code, shift), repeat, shiftKey: shift, bubbles: true, cancelable: true, composed: true,
  });
  ours.add(event);
  (document.activeElement && document.activeElement !== document.body ? document.activeElement : window).dispatchEvent(event);
  return event;
}

/** Movement of the mouse that the mouse did not make: as sensitive, and the same way up, as its own. */
export function goOnLooking(dx, dy) { const [kx, ky] = lookScale(); injectLook(dx * kx, dy * ky); }

export function injectLook(dx, dy) {
  const target = document.pointerLockElement || document;
  if (!dx && !dy) return;
  const mouse = setMovement(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, view: window }), dx, dy);
  ours.add(mouse);
  target.dispatchEvent(mouse);
  if (target instanceof Element) {
    const pointer = setMovement(new PointerEvent('pointermove', {
      bubbles: true, cancelable: true, composed: true, view: window,
      pointerId: 1, pointerType: 'mouse', isPrimary: true,
    }), dx, dy);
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
  window.addEventListener('pointerdown', onButton, true);
  window.addEventListener('pointerup', onButton, true);
  gamePrefs.subscribe((prefs) => load(prefs.controls.bindings));
}
installInputRemap();
