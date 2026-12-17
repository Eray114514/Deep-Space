// Gamepad (standard mapping). The game reads the keyboard and a locked mouse
// everywhere, so a controller drives it through the input seam: buttons become
// the default key codes, the right stick becomes mouse look, the triggers the
// mouse buttons. A controller cannot take a real pointer lock (it is not a user
// activation), so while it is the active device the lock is virtual: the game
// sees its canvas as locked, and the first real click takes a native lock.

import { gamePrefs } from './game-prefs.js';
import { currentLookContext, injectButton, injectKey, injectLook } from './input-remap.js';
import { inputDevice, setInputDevice } from './key-glyphs.js';

const DEAD = 0.16;
const STICK_ON = 0.42;
const STICK_OFF = 0.3;
const LOOK_PX_PER_S = 1150;

// Button index -> default code in play.
const PLAY = {
  0: 'Space', 1: 'KeyC', 2: 'KeyF', 3: 'KeyV', 4: 'KeyQ', 5: 'KeyE',
  8: 'KeyM', 9: 'Escape', 10: 'ShiftLeft', 11: 'KeyZ', 12: 'KeyR', 13: 'KeyX', 14: 'KeyG',
};
// Button index -> default code in menus (settings uses Q/E tabs, F save, R reset).
const MENU = { 1: 'Escape', 2: 'KeyF', 3: 'KeyR', 4: 'KeyQ', 5: 'KeyE', 9: 'Escape', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };

let virtualLock = null;
let held = new Map();        // source id -> code or mouse button currently down
let prevButtons = [];
let stickKeys = { x: 0, y: 0 };
let menuStick = { dir: '', next: 0 };
let fireRumbleAt = 0;
let last = 0;
let gameCanvas = () => null;

const visible = (el) => !!el && !el.classList.contains('hidden') && el.getClientRects().length > 0
  && getComputedStyle(el).visibility !== 'hidden';
function menuOpen() {
  const body = document.body;
  const hero = document.getElementById('hero-overlay');
  return (visible(hero) && !hero.classList.contains('hero-leaving'))
    || body.classList.contains('starmap-open') || body.classList.contains('radio-open')
    || [...document.querySelectorAll('dialog[open]')].some(visible)
    || visible(document.getElementById('hero-splash'))
    || visible(document.getElementById('pause-overlay'))
    || visible(document.getElementById('graphics-settings-panel'))
    || [...document.querySelectorAll('[aria-modal="true"]')].some(visible);
}

// ---- virtual pointer lock ---------------------------------------------------
function installVirtualLock() {
  const proto = Document.prototype;
  const nativeGet = Object.getOwnPropertyDescriptor(proto, 'pointerLockElement')?.get;
  const nativeExit = proto.exitPointerLock;
  const nativeRequest = Element.prototype.requestPointerLock;
  if (!nativeGet || !nativeRequest) return;
  const announce = () => queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange')));
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    get() { return virtualLock || nativeGet.call(document); },
  });
  document.exitPointerLock = function exitPointerLock() {
    if (virtualLock) {
      virtualLock = null;
      document.body.classList.remove('pad-locked');
      announce();
      return;
    }
    return nativeExit.call(document);
  };
  Element.prototype.requestPointerLock = function requestPointerLock(options) {
    if (inputDevice() === 'pad' && !navigator.userActivation?.isActive) {
      virtualLock = this;
      document.body.classList.add('pad-locked');
      announce();
      return Promise.resolve();
    }
    return nativeRequest.call(this, options);
  };
  // A real click while the lock is virtual hands it over to a native lock.
  window.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.pointerType === 'touch') return;
    setInputDevice('kbm');
    if (!virtualLock) return;
    const target = virtualLock;
    virtualLock = null;
    document.body.classList.remove('pad-locked');
    try { nativeRequest.call(target)?.catch?.(() => {}); } catch { /* lock refused */ }
  }, true);
}

// ---- output helpers ---------------------------------------------------------
function press(id, code) {
  if (held.get(id) === code) return;
  release(id);
  held.set(id, code);
  if (typeof code === 'number') injectButton(code, true);
  else injectKey(code, true);
}
function release(id) {
  const code = held.get(id);
  if (code == null) return;
  held.delete(id);
  if (typeof code === 'number') injectButton(code, false);
  else injectKey(code, false);
}
function releaseAll() { for (const id of [...held.keys()]) release(id); stickKeys = { x: 0, y: 0 }; }

export function rumble(strength = 0.5, ms = 80) {
  if (!gamePrefs.get().controls.vibration || inputDevice() !== 'pad') return;
  const pad = activePad();
  pad?.vibrationActuator?.playEffect?.('dual-rumble', {
    duration: ms, strongMagnitude: strength, weakMagnitude: Math.min(1, strength * 1.4),
  }).catch?.(() => {});
}

function activePad() {
  for (const pad of navigator.getGamepads?.() || []) if (pad?.connected) return pad;
  return null;
}

function confirmMenu() {
  const active = document.activeElement;
  const target = (active && active !== document.body && visible(active) && active.matches('button, [role="button"], a, summary, input[type="checkbox"]'))
    ? active
    : [document.getElementById('hero-splash'), ...document.querySelectorAll('.menu-list .menu-item.is-current')].find(visible);
  if (target) target.click();
  else injectKey('Enter', true), injectKey('Enter', false);
}

const axis = (v) => (Math.abs(v) < DEAD ? 0 : Math.sign(v) * ((Math.abs(v) - DEAD) / (1 - DEAD)));

function stickAxisKey(id, value, neg, pos, state) {
  const was = stickKeys[state];
  let now = 0;
  if (value > (was === 1 ? STICK_OFF : STICK_ON)) now = 1;
  else if (value < -(was === -1 ? STICK_OFF : STICK_ON)) now = -1;
  if (now === was) return;
  stickKeys[state] = now;
  if (now === 0) release(id);
  else press(id, now > 0 ? pos : neg);
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - (last || now)) / 1000);
  last = now;
  const pad = activePad();
  if (!pad) { if (held.size) releaseAll(); prevButtons = []; return; }
  const buttons = pad.buttons.map((b) => b.pressed || b.value > 0.5);
  const [lx = 0, ly = 0, rx = 0, ry = 0] = pad.axes;
  const activity = buttons.some(Boolean) || Math.hypot(lx, ly) > 0.5 || Math.hypot(rx, ry) > 0.5;
  if (activity && inputDevice() !== 'pad') setInputDevice('pad');
  if (inputDevice() !== 'pad') { if (held.size) releaseAll(); prevButtons = buttons; return; }
  const edge = (i) => buttons[i] && !prevButtons[i];

  if (menuOpen()) {
    if (held.size) releaseAll();
    if (edge(0)) confirmMenu();
    for (const [i, code] of Object.entries(MENU)) {
      if (edge(+i)) { injectKey(code, true); injectKey(code, false); }
    }
    // Left stick steps through lists with key repeat.
    const dir = ly < -STICK_ON ? 'ArrowUp' : ly > STICK_ON ? 'ArrowDown' : lx < -STICK_ON ? 'ArrowLeft' : lx > STICK_ON ? 'ArrowRight' : '';
    if (dir && (dir !== menuStick.dir || now >= menuStick.next)) {
      injectKey(dir, true); injectKey(dir, false);
      menuStick.next = now + (dir === menuStick.dir ? 110 : 380);
    }
    menuStick.dir = dir;
    prevButtons = buttons;
    return;
  }

  // Play owns the view: hold the (virtual) lock on the game canvas.
  const canvas = gameCanvas();
  if (canvas && !document.pointerLockElement) canvas.requestPointerLock();
  const walk = currentLookContext() === 'walk';
  for (const [i, code] of Object.entries(PLAY)) {
    if (buttons[+i]) press('b' + i, code); else release('b' + i);
  }
  // D-pad right: land in flight, recall the ship on foot.
  if (buttons[15]) press('b15', walk ? 'KeyT' : 'KeyL'); else release('b15');
  if (buttons[7]) press('rt', 0); else release('rt');
  if (buttons[6]) press('lt', 2); else release('lt');
  stickAxisKey('lx', lx, 'KeyA', 'KeyD', 'x');
  stickAxisKey('ly', ly, 'KeyW', 'KeyS', 'y');

  const c = gamePrefs.get().controls;
  const k = LOOK_PX_PER_S * dt * (c.gamepadLook / 100);
  const ax = axis(rx);
  const ay = axis(ry) * ((walk ? c.invertWalkY : c.invertFlightY) ? -1 : 1);
  const curve = (v) => Math.sign(v) * v * v;
  if (ax || ay) injectLook(curve(ax) * k, curve(ay) * k * 0.8);

  if (buttons[7] && walk && now >= fireRumbleAt) { rumble(0.32, 45); fireRumbleAt = now + 120; }
  if (edge(0) && !walk) rumble(0.55, 140);
  prevButtons = buttons;
}

let installed = false;
export function installGamepad({ canvas } = {}) {
  if (installed || typeof window === 'undefined' || !navigator.getGamepads) return;
  installed = true;
  if (canvas) gameCanvas = canvas;
  installVirtualLock();
  window.addEventListener('keydown', (e) => { if (e.isTrusted) setInputDevice('kbm'); }, true);
  window.addEventListener('mousemove', (e) => {
    if (e.isTrusted && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) setInputDevice('kbm');
  }, true);
  window.addEventListener('gamepaddisconnected', () => { releaseAll(); if (!activePad()) setInputDevice('kbm'); });
  window.addEventListener('blur', releaseAll);
  requestAnimationFrame(frame);
}
