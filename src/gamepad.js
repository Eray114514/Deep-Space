// Controller support (Standard Gamepad mapping, any family).
//
// The controller is a device of its own, not a keyboard in disguise:
//   - Sticks and triggers are analog. On foot the left stick sets walking
//     pace and the right stick turns the view at a rate, with a response
//     curve, edge acceleration, a slower aim and aim assist. In the ship the
//     right trigger is the throttle and the left one brakes and reverses,
//     the left stick lifts and rolls (or strafes) and the right stick
//     commands a pitch / yaw rate (controls.js reads pad-state.js).
//   - A held button opens the quick wheel (pad-ui.js): the weapons
//     and every d-pad function, picked with the right stick.
//   - Buttons drive actions laid out per context (flight, on foot), which the
//     player rebinds in Settings > Controls (pad-bindings.js). An action is
//     delivered as its default key code, which is what gameplay listens for.
//   - Menus are navigated by position: the d-pad or left stick moves focus to
//     the nearest control in that direction, A confirms, B goes back, the
//     right stick scrolls, sliders step left and right. Menus with their own
//     arrow handling (lists, settings rows) keep it. The cursor is hidden and
//     hover is suppressed while a controller is in use.
//   - The star map and photo mode register surfaces with stick handling of
//     their own (a centre reticle, a free camera).
//
// A controller cannot take a real pointer lock (it is not a user activation),
// so while it is the active device the lock is virtual: the game sees its
// canvas as locked, and the first real click takes a native lock.
// Fullscreen, a native lock is not let go for a menu either: soft-pointer.js.

import { gamePrefs } from './game-prefs.js';
import { escIsOurs } from './game-shell.js';
import { giveMouse, installSoftPointer, keepMouse, mouseIsKept, mouseReadAs } from './soft-pointer.js';
import { currentLookContext, goOnLooking, injectButton, injectKey, injectLook } from './input-remap.js';
import { installMouseEdge } from './mouse-edge.js';
import { inputDevice, setInputDevice, setPromptContext } from './key-glyphs.js';
import { ANALOG_ACTIONS, BUTTON_INDEX as I, SWAP, WHEEL, familyOf, padLayout, padTable } from './pad-bindings.js';
import { pad } from './pad-state.js';
import { closeWheel, holdRing, openWheel, padToast, wheelIsOpen, wheelPoint, wheelTurnPage } from './pad-ui.js';
import { aimAssistPull, aimAssistScale } from './aim-assist.js';
import { wheelPages } from './pad-wheel-items.js';
import { t } from './i18n/index.js';

const TRIGGER_ON = 0.3;
const TRIGGER_OFF = 0.16;
const NAV_ON = 0.55;           // a stick stepping through a menu
const NAV_OFF = 0.38;
// Look rates at full deflection, rad/s, in the 0.0024 rad/px convention the
// mouse-look consumers share.
const LOOK_YAW = 3.3;
const LOOK_PITCH = 2.3;
const LOOK_EDGE_BOOST = 0.75;  // extra yaw after holding the stick at its edge
const PX_PER_RAD = 1 / 0.0024;
const HOLD_MS = 300;           // the map button held becomes a modifier
const HOVER_HOLD_MS = 450;     // the land button held: hover and drop out
const BOOST_ON = 0.95;         // throttle travel that engages the boost
const BOOST_OFF = 0.86;

// Menus: fixed, conventional buttons (not rebindable).
const MENU_KEYS = [
  [I.B, 'Escape'], [I.MENU, 'Escape'], [I.X, 'KeyF'], [I.Y, 'KeyR'],
  [I.LB, 'KeyQ'], [I.RB, 'KeyE'], [I.VIEW, 'KeyM'], [I.RS, 'KeyV'],
];

let virtualLock = null;
let gameCanvas = () => null;
const held = new Map();        // source id -> code or mouse button currently down
let prevPressed = [];
let triggers = [false, false];
let nav = { dir: '', next: 0, count: 0 };
let context = '';
let last = 0;
let activeIndex = -1;
const lastStamp = new Map();
let sprintLatch = false;
let lookBoost = 0;
let mapHold = { down: false, at: 0, mode: false };
let landHold = { down: false, at: 0, fired: false };
let interactCode = null;
let lostPad = false;
let boostDetent = false;
let scrollCarry = { x: 0, y: 0 };
let fireRumbleAt = 0;
let capture = null;
const suppressed = new Set();
// Trigger rest calibration, per pad. Some drivers report a released trigger
// as half pulled (an axis resting at its centre) until it is first moved;
// a trigger only counts once it has been seen at rest or seen to move, and
// is measured from the lowest value it has shown.
const triggerCal = new Map();
const readout = { id: '', mapping: '', lt: 0, rt: 0, rawLt: 0, rawRt: 0 };

// Settings > Controls: the next button pressed is handed to fn(index).
export function setPadCapture(fn) { capture = fn; }
// Live trigger values for the settings page.
export function padReadout() { return readout; }

function calibrated(key, slot, v) {
  let cal = triggerCal.get(key);
  if (!cal) triggerCal.set(key, cal = [null, null]);
  const c = cal[slot] || (cal[slot] = { first: v, min: v, armed: v < 0.08 });
  if (!c.armed && Math.abs(v - c.first) > 0.12) c.armed = true;
  if (!c.armed) return 0;
  c.min = Math.min(c.min, v);
  const rest = Math.min(c.min, 0.9);
  return Math.max(0, (v - rest) / (1 - rest));
}

const visible = (el) => !!el && el.isConnected && !el.classList.contains('hidden') && el.getClientRects().length > 0
  && getComputedStyle(el).visibility !== 'hidden';

// ---- where input goes -------------------------------------------------------
function zIndexOf(el) {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const z = parseInt(getComputedStyle(node).zIndex, 10);
    if (Number.isFinite(z)) return z;
  }
  return 0;
}

// The topmost open menu or dialog, or null in play.
function menuScope() {
  const body = document.body;
  const modals = [...document.querySelectorAll('dialog[open], [aria-modal="true"], [role="alertdialog"]')]
    .filter((el) => visible(el) && !el.closest('[inert]'));
  if (modals.length) {
    let best = modals[0];
    let bestZ = zIndexOf(best);
    for (const el of modals.slice(1)) {
      const z = zIndexOf(el);
      // A dialog inside another dialog is on top of it.
      if (z > bestZ || (z === bestZ && (best.contains(el) || best.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))) {
        best = el; bestZ = z;
      }
    }
    return best;
  }
  if (body.classList.contains('radio-open')) {
    const radio = document.getElementById('ship-radio-panel');
    if (visible(radio)) return radio;
  }
  if (body.classList.contains('starmap-open')) {
    return document.getElementById('starmap-overlay') || body;
  }
  const hero = document.getElementById('hero-overlay');
  if (visible(hero) && !hero.classList.contains('hero-leaving')) return hero;
  const splash = document.getElementById('hero-splash');
  if (visible(splash)) return splash;
  return null;
}

// A panel with its own controller handling (radio, fleet viewer): the
// surface whose panelElement() is the topmost open menu.
function panelSurface(scope) {
  if (!scope) return null;
  for (const surface of Object.values(pad.surfaces)) {
    if (surface?.padFrame && surface.panelElement?.() === scope) return surface;
  }
  return null;
}

function resolveContext() {
  if (document.body.classList.contains('starmap-open') && pad.surfaces.starmap?.isOpen && !anyModalOverMap()) return 'map';
  const scope = menuScope();
  if (scope) return panelSurface(scope) ? 'panel' : 'menu';
  if (pad.surfaces.photo?.active) return 'photo';
  return currentLookContext() === 'walk' ? (pad.riding ?? 'foot') : 'flight';
}
function anyModalOverMap() {
  return [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some(visible);
}

// ---- virtual pointer lock ---------------------------------------------------
function installVirtualLock() {
  const proto = Document.prototype;
  const nativeGet = Object.getOwnPropertyDescriptor(proto, 'pointerLockElement')?.get;
  const nativeExit = proto.exitPointerLock;
  const nativeRequest = Element.prototype.requestPointerLock;
  if (!nativeGet || !nativeRequest) return;
  // Raw movement comes straight from the mouse. Otherwise the browser works it
  // out from a cursor that it keeps putting back, and now and then takes that for a move.
  let plainOnly = false, asking = false, dropped = false;      // asking the browser to take over the virtual lock; the page let go of it meanwhile
  const wantsRaw = () => gamePrefs.get().controls.rawMouse && !plainOnly;
  const lock = (element, options) => {
    mouseReadAs(!!(options ? options.unadjustedMovement : wantsRaw()));
    if (options || !wantsRaw()) return nativeRequest.call(element, options);
    return nativeRequest.call(element, { unadjustedMovement: true })?.catch((error) => {
      if (error.name !== 'NotSupportedError') throw error;
      mouseReadAs(false);
      return nativeRequest.call(element);
    });
  };
  installSoftPointer({
    held: () => nativeGet.call(document), exit: () => nativeExit.call(document), request: (element, options) => nativeRequest.call(element, options),
    keysHeld: escIsOurs, wantsRaw, hand: realMouse,
  });
  const announce = () => queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange')));
  Object.defineProperty(document, 'pointerLockElement', {
    configurable: true,
    get() { return virtualLock || (mouseIsKept() ? null : nativeGet.call(document)); },
  });
  document.exitPointerLock = function exitPointerLock() {
    if (virtualLock) {
      virtualLock = null; dropped = asking;
      document.body.classList.remove('pad-locked');
      announce();
      return;
    }
    const kept = keepMouse();
    if (kept === 'now') announce();
    if (kept) return;
    return nativeExit.call(document);
  };
  // A browser that never yet gave the lock, and refused it time after time to a player who had pressed something, will not:
  // it is then played with the cursor as it is, and mouse-edge.js sees to what lies beyond the window.
  let given = false, refused = 0, refusedAt = 0, refusedLast = 0;
  document.addEventListener('pointerlockchange', (e) => {
    const element = e.isTrusted && nativeGet.call(document); if (!element) return; given = true;
    if (virtualLock === element) { virtualLock = null; document.body.classList.remove('pad-locked'); }
  }, true);
  // (one refusal is told twice, by the event and by the promise)
  const refuse = () => {
    const now = performance.now(); if (given || navigator.userActivation && !navigator.userActivation.isActive || refused && now - refusedLast < 80) return;
    refusedAt ||= now; refusedLast = now; refused++;
  };
  document.addEventListener('pointerlockerror', (e) => { if (e.isTrusted) refuse(); }, true);
  const never = () => !given && refused >= 3 && performance.now() - refusedAt > 2000;
  installMouseEdge({
    loose: () => !!virtualLock && inputDevice() !== 'pad' && !nativeGet.call(document), held: () => !!nativeGet.call(document) && !mouseIsKept(), turn: goOnLooking,
    readPlain() {
      const element = nativeGet.call(document); if (!element || !wantsRaw()) return false;
      plainOnly = true; mouseReadAs(false); nativeRequest.call(element, { unadjustedMovement: false })?.catch?.(() => {}); return true;
    },
  });
  Element.prototype.requestPointerLock = function requestPointerLock(options) {
    const kept = giveMouse(this);
    if (kept) return kept;
    if (never() || inputDevice() === 'pad' && !navigator.userActivation?.isActive) {
      virtualLock = this;
      document.body.classList.add('pad-locked');
      announce();
      return Promise.resolve();
    }
    const answer = lock(this, options); answer?.catch?.(refuse); return answer;
  };
  // A real click while the lock is virtual hands it over to a native lock, and so does a key one walks or flies with:
  // whoever takes up the mouse need not click with it first. Until the browser has given it the virtual one stays.
  const takeOver = () => {
    if (!virtualLock || asking) return; const target = virtualLock; asking = true; dropped = false;
    const done = () => {
      asking = false; if (nativeGet.call(document) !== target) return;
      if (dropped) { dropped = false; nativeExit.call(document); } else { virtualLock = null; document.body.classList.remove('pad-locked'); }
    };
    try { Promise.resolve(lock(target)).then(done, done); } catch { asking = false; }
  };
  window.addEventListener('pointerdown', (e) => { if (!e.isTrusted) return; setInputDevice('kbm'); if (e.pointerType !== 'touch') takeOver(); }, true);
  window.addEventListener('keydown', (e) => { if (e.isTrusted && !e.repeat && /^(Key[WASD]|Space|Arrow\w+)$/.test(e.code)) takeOver(); }, true);
}

// ---- output helpers ---------------------------------------------------------
const shiftHeld = () => [...held.values()].includes('ShiftLeft');
function press(id, code) {
  if (held.get(id) === code) return;
  release(id);
  held.set(id, code);
  if (typeof code === 'number') injectButton(code, true);
  else injectKey(code, true, { shift: shiftHeld() });
}
function release(id) {
  const code = held.get(id);
  if (code == null) return;
  held.delete(id);
  if (typeof code === 'number') injectButton(code, false);
  else injectKey(code, false, { shift: shiftHeld() });
}
function hold(id, code, down) { if (down && code != null) press(id, code); else release(id); }
function tap(code, options) {
  const event = injectKey(code, true, options);
  injectKey(code, false, options);
  return event;
}
function releaseAll() {
  for (const id of [...held.keys()]) release(id);
  pad.stickKeys.clear();
  sprintLatch = false;
  boostDetent = false;
  endMapHold();
  landHold = { down: false, at: 0, fired: false };
  holdRing(null);
  if (wheelIsOpen()) closeWheel();
  pad.move.x = pad.move.y = pad.look.x = pad.look.y = pad.pedal = 0;
  pad.steer.at = -1;
  pad.axes.at = -1;
}

// ---- haptics ----------------------------------------------------------------
function activePad() {
  const pads = navigator.getGamepads?.() || [];
  if (activeIndex >= 0 && pads[activeIndex]?.connected) return pads[activeIndex];
  for (const p of pads) if (p?.connected) return p;
  return null;
}

export function rumble(strong = 0.5, ms = 80, weak = Math.min(1, strong * 1.4)) {
  const gain = gamePrefs.get().controls.vibration / 100;
  if (!gain || inputDevice() !== 'pad') return;
  activePad()?.vibrationActuator?.playEffect?.('dual-rumble', {
    duration: ms, strongMagnitude: Math.min(1, strong * gain), weakMagnitude: Math.min(1, weak * gain),
  }).catch?.(() => {});
}

// Game events (audio cues, weapon events) -> a feel for each.
const HAPTICS = {
  fire: [0.3, 70, 0.55], pulse: [0.7, 220, 0.4], boost: [0.8, 260, 0.6], 'boost-cut': [0.12, 110, 0.22], touchdown: [0.8, 260, 0.5], board: [0.25, 90, 0.2],
  'voyage-charge': [0.12, 900, 0.3], 'voyage-enter': [1, 520, 0.8], 'voyage-exit': [1, 260, 0.9],
  'warp-enter': [0.9, 420, 0.6], 'warp-exit': [0.6, 320, 0.5], denied: [0, 70, 0.35],
  'weapon:fire': [0.38, 55, 0.6], 'weapon:reload': [0.08, 60, 0.18], 'weapon:empty': [0, 40, 0.25],
  'weapon:hit': [0.15, 40, 0.3], land: [0.55, 140, 0.3], hurt: [0.7, 180, 0.4],
};
function hapticCue(kind, data) {
  const spec = HAPTICS[kind];
  if (!spec || inputDevice() !== 'pad') return;
  if (kind === 'fire' || kind === 'weapon:fire') {
    const now = performance.now();
    if (now < fireRumbleAt) return;
    fireRumbleAt = now + 70;
  }
  const scale = kind === 'land' && Number.isFinite(data) ? 0.4 + data : 1;
  rumble(spec[0] * scale, spec[1], spec[2] * scale);
}

// ---- stick shaping ----------------------------------------------------------
function deadzone() { return gamePrefs.get().controls.padDeadzone / 100; }

// Radial dead zone with a small outer zone, so a worn stick still reaches 1.
function shapeStick(x, y, inner) {
  const m = Math.hypot(x, y);
  if (m <= inner) return [0, 0];
  const outer = 0.94;
  const k = Math.min(1, (m - inner) / (outer - inner)) / m;
  return [x * k, y * k];
}

const curve = (v, power) => Math.sign(v) * Math.abs(v) ** power;

// ---- menus ------------------------------------------------------------------
const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="tab"], [role="option"]';
function focusables(scope) {
  if (!scope) return [];
  const list = [...scope.querySelectorAll(FOCUSABLE)];
  if (scope.matches?.(FOCUSABLE)) list.unshift(scope);
  // data-pad-skip: opens a new tab, which the browser refuses a controller press.
  return list.filter((el) => !el.disabled && !el.hasAttribute('data-pad-skip') && el.getAttribute('aria-hidden') !== 'true'
    && !el.closest('[inert], [aria-hidden="true"], .hidden') && visible(el));
}

function inScope(el, scope) { return !!el && el !== document.body && !!scope && (scope === el || scope.contains(el)); }

export function initialFocus(scope) {
  const pick = scope.querySelector('.menu-item.is-current, .gfx-row.selected, [aria-pressed="true"], [aria-selected="true"], .is-selected, [autofocus]');
  const list = focusables(scope);
  return (pick && list.includes(pick)) ? pick : list[0] || null;
}

export function focusEl(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

// The nearest control in a direction, by edge distance with a penalty for
// sideways offset, so a column walks down itself before jumping across.
// What lies straight above or below has no offset, however wide it is.
export function spatialTarget(from, dir, scope) {
  const [dx, dy] = DIRS[dir];
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of focusables(scope)) {
    if (el === from || el.contains(from) || from.contains(el)) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    let along, across;
    if (dx) {
      along = dx > 0 ? b.left - a.right : a.left - b.right;
      if ((bx - ax) * dx <= 2) continue;
      const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      across = overlap > 0 ? 0 : Math.abs(by - ay);
    } else {
      along = dy > 0 ? b.top - a.bottom : a.top - b.bottom;
      if ((by - ay) * dy <= 2) continue;
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      across = ax >= b.left && ax <= b.right ? 0 : overlap > 0 ? Math.abs(bx - ax) * 0.15 : Math.abs(bx - ax);
    }
    const score = Math.max(0, along) + across * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

function stepRange(input, step) {
  const before = input.value;
  if (step > 0) input.stepUp(); else input.stepDown();
  if (input.value === before) return;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function uiSound(name) { window.dispatchEvent(new CustomEvent('ui-sound', { detail: name })); }

function menuNavigate(dir, scope) {
  const code = 'Arrow' + dir[0].toUpperCase() + dir.slice(1);
  const active = document.activeElement;
  const event = tap(code);
  if (event.defaultPrevented) return;
  if (!scope) return;
  const focused = inScope(active, scope) && visible(active) ? active : null;
  if (focused?.matches?.('input[type="range"]') && (dir === 'left' || dir === 'right') && !focused.disabled) {
    stepRange(focused, dir === 'right' ? 1 : -1);
    return;
  }
  if (focused?.tagName === 'SELECT' && (dir === 'left' || dir === 'right')) {
    const n = focused.options.length;
    if (n) {
      focused.selectedIndex = (focused.selectedIndex + (dir === 'right' ? 1 : -1) + n) % n;
      focused.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }
  const next = focused ? spatialTarget(focused, dir, scope) : initialFocus(scope);
  if (next && next !== focused) {
    focusEl(next);
    uiSound('ui_hover');
  }
}

function menuConfirm(scope) {
  const active = document.activeElement;
  if (inScope(active, scope) && visible(active) && active.matches?.(FOCUSABLE)) {
    if (active.matches('input[type="text"], input[type="search"], textarea')) { active.blur(); return; }
    if (active.matches('input[type="range"]')) return;
    active.click();
    return;
  }
  const current = scope?.querySelector?.('.menu-item.is-current');
  if (visible(current)) { current.click(); return; }
  if (scope?.id === 'hero-splash') { scope.click(); return; }
  const event = tap('Enter');
  if (!event.defaultPrevented && scope) focusEl(initialFocus(scope));
}

let scrollCache = { scope: null, el: null, at: 0 };
function scrollTarget(scope, now) {
  const scrollable = (el) => {
    const s = getComputedStyle(el);
    return (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(s.overflowY))
      || (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(s.overflowX));
  };
  for (let el = document.activeElement; inScope(el, scope); el = el.parentElement) {
    if (scrollable(el)) return el;
  }
  if (scrollCache.scope === scope && now - scrollCache.at < 1000) return scrollCache.el;
  let best = null, area = 0;
  for (const el of scope.querySelectorAll('*')) {
    if (!scrollable(el) || !visible(el)) continue;
    const a = el.clientWidth * el.clientHeight;
    if (a > area) { area = a; best = el; }
  }
  scrollCache = { scope, el: best, at: now };
  return best;
}

function menuScroll(scope, x, y, dt, now) {
  if (!scope || (!x && !y)) { scrollCarry.x = scrollCarry.y = 0; return; }
  const el = scrollTarget(scope, now);
  if (!el) return;
  scrollCarry.x += curve(x, 1.6) * 1100 * dt;
  scrollCarry.y += curve(y, 1.6) * 1100 * dt;
  const sx = Math.trunc(scrollCarry.x), sy = Math.trunc(scrollCarry.y);
  scrollCarry.x -= sx; scrollCarry.y -= sy;
  if (sx || sy) el.scrollBy(sx, sy);
}

// One directional step per press, then a repeat that speeds up.
function navDirection(s) {
  if (s.pressed[I.UP]) return 'up';
  if (s.pressed[I.DOWN]) return 'down';
  if (s.pressed[I.LEFT]) return 'left';
  if (s.pressed[I.RIGHT]) return 'right';
  const { lx, ly } = s;
  const was = nav.dir;
  const on = (v, d) => Math.abs(v) > (was === d ? NAV_OFF : NAV_ON);
  if (Math.abs(ly) >= Math.abs(lx)) {
    if (ly < 0 && on(ly, 'up')) return 'up';
    if (ly > 0 && on(ly, 'down')) return 'down';
  } else {
    if (lx < 0 && on(lx, 'left')) return 'left';
    if (lx > 0 && on(lx, 'right')) return 'right';
  }
  return '';
}
function navRepeat(s, now) {
  const dir = navDirection(s);
  let fire = false;
  if (dir && dir !== nav.dir) { fire = true; nav.next = now + 340; nav.count = 0; }
  else if (dir && now >= nav.next) { fire = true; nav.count++; nav.next = now + Math.max(55, 120 - nav.count * 10); }
  nav.dir = dir;
  return fire ? dir : '';
}

function menuFrame(s, dt, now, { scope = menuScope(), consumed = null, sticks = true } = {}) {
  const used = (i) => consumed?.has(i);
  if (s.edge(I.A) && !used(I.A)) menuConfirm(scope);
  for (const [i, code] of MENU_KEYS) if (s.edge(i) && !used(i)) tap(code);
  // A surface that handles the d-pad itself keeps it out of focus moves.
  const dpad = [I.UP, I.DOWN, I.LEFT, I.RIGHT];
  const pressed = consumed && dpad.some(used) ? s.pressed.map((p, i) => (dpad.includes(i) && used(i) ? false : p)) : s.pressed;
  const dir = navRepeat({ ...s, pressed, ...(sticks ? {} : { lx: 0, ly: 0 }) }, now);
  if (dir) menuNavigate(dir, scope);
  if (sticks) menuScroll(scope, s.rx, s.ry, dt, now);
}

// ---- play -------------------------------------------------------------------
// The browser takes its time to answer, and may refuse: one question at a time, and a moment before the next.
let lockAsked = false, lockAgain = 0;
function ensureLock() {
  const canvas = gameCanvas();
  if (!canvas || document.pointerLockElement || lockAsked || performance.now() < lockAgain) return;
  lockAsked = true;
  Promise.resolve(canvas.requestPointerLock())
    .catch(() => { lockAgain = performance.now() + 300; })
    .finally(() => { lockAsked = false; });
}

// A key held on behalf of an analog axis past a threshold (flight W and S,
// for takeoff and the hangar push), marked so thrust reads the axis.
function axisKey(id, value, code) {
  const was = pad.stickKeys.has(code);
  const on = value > (was ? 0.3 : 0.5);
  if (on === was) return;
  if (on) { pad.stickKeys.add(code); press('axis-' + id, code); }
  else { pad.stickKeys.delete(code); release('axis-' + id); }
}

function lookPixels(x, y, dt, scale, invert) {
  const m = Math.hypot(x, y);
  if (!m) { lookBoost = Math.max(0, lookBoost - dt * 5); return [0, 0]; }
  // Exponential response on the magnitude keeps fine aim near the centre.
  const shaped = m ** 1.9;
  if (m > 0.93 && Math.abs(x) > 0.55) lookBoost = Math.min(1, lookBoost + dt / 0.45);
  else lookBoost = Math.max(0, lookBoost - dt * 5);
  const nx = (x / m) * shaped, ny = (y / m) * shaped;
  const yaw = LOOK_YAW * (1 + LOOK_EDGE_BOOST * lookBoost * lookBoost);
  return [nx * yaw * scale * dt * PX_PER_RAD, ny * LOOK_PITCH * scale * dt * PX_PER_RAD * (invert ? -1 : 1)];
}

function endMapHold() {
  mapHold = { down: false, at: 0, mode: false };
  document.body.classList.remove('pad-view-hold');
}

function interactAvailable() {
  const el = document.getElementById('interact-prompt');
  return !!el && !el.classList.contains('hidden') && !!el.textContent.trim();
}

// Every button down now stays dead until it is let go (a closing wheel
// must not fire what its button or page flip shares).
function suppressHeld(s) {
  s.pressed.forEach((p, i) => { if (p) { suppressed.add(i); s.pressed[i] = false; } });
}

let wristTouch = false;
function playFrame(s, dt, now, ctx) {
  ensureLock();
  const prefs = gamePrefs.get().controls;
  const layout = padLayout(prefs.padBindings, ctx);
  const btn = (action) => I[layout[action]];

  // The menu button always pauses; it is not an action a player can move.
  if (s.edge(I.MENU)) {
    if (wheelIsOpen()) closeWheel();
    tap('Escape');
    return;
  }

  // The map on the wrist: the left stick turns the globe and the triggers bring it
  // nearer and farther. The right stick is the finger, A touches, the cross goes from
  // one button to the next, the shoulders from place to place, X sets the course and
  // clears it. The traveller stands still for as long.
  const { wrist } = pad.surfaces;
  if ((ctx === 'foot' || ctx === 'flight') && wrist?.up()) {
    if (s.edge(I.B) || s.edge(btn('map'))) { wrist.close(); suppressHeld(s); return; }
    const touch = s.pressed[I.A];
    if (touch !== wristTouch) { wristTouch = touch; wrist.press(touch); }
    if (s.edge(I.X)) wrist.course();
    const next = (s.edge(I.RB) ? 1 : 0) - (s.edge(I.LB) ? 1 : 0);
    if (next) wrist.browse(next);
    const right = (s.edge(I.RIGHT) ? 1 : 0) - (s.edge(I.LEFT) ? 1 : 0), up = (s.edge(I.UP) ? 1 : 0) - (s.edge(I.DOWN) ? 1 : 0);
    if (right || up) wrist.hop(right, right ? 0 : up);
    const nearer = s.rt - s.lt;
    if (Math.abs(nearer) > .05) wrist.nearer(nearer * Math.abs(nearer) * dt * 8);
    const push = Math.hypot(s.lx, s.ly);
    if (push > .05) wrist.turn(s.lx * push * dt * .24, -s.ly * push * dt * .24);
    pad.move.x = pad.move.y = 0;
    pad.steer.at = pad.axes.at = -1;
    const [dx, dy] = lookPixels(s.rx, s.ry, dt, .55, false);
    if (dx || dy) injectLook(dx, dy);
    return;
  }
  wristTouch = false;

  // Quick wheel: while its button is held the right stick points at a slot,
  // RB turns the page and play buttons rest; letting go picks the slot.
  const wi = btn('wheel');
  if (s.edge(wi) && !wheelIsOpen()) openWheel(ctx, wheelPages(ctx));
  let wheeling = wheelIsOpen();
  if (wheeling) {
    if (!s.pressed[wi]) {
      const item = closeWheel();
      suppressHeld(s);
      wheeling = false;
      item?.run?.();
    } else {
      wheelPoint(s.rx, s.ry);
      if (s.edge(I.RB) && wi !== I.RB) wheelTurnPage(1);
      if (s.edge(I.LB) && wi !== I.LB) wheelTurnPage(-1);
    }
  }

  // The map button: a tap opens the map; held, it is a modifier. Right
  // stick up/down zooms the view and a right-stick click resets the zoom.
  const mi = btn('map');
  if (s.edge(mi) && !wheeling) mapHold = { down: true, at: now, mode: false };
  if (mapHold.down && s.pressed[mi] && !mapHold.mode && now - mapHold.at > HOLD_MS) {
    mapHold.mode = true;
    document.body.classList.add('pad-view-hold');
    uiSound('ui_hover');
  }
  if (mapHold.down && !s.pressed[mi]) {
    if (!mapHold.mode) tap('KeyM');
    endMapHold();
  }
  if (mapHold.mode) {
    if (Math.abs(s.ry) > 0.05) {
      gameCanvas()?.dispatchEvent(new WheelEvent('wheel', { deltaY: s.ry * Math.abs(s.ry) * dt * 1400, bubbles: true, cancelable: true }));
    }
    if (s.edge(I.RS)) tap('Backspace');
  }

  let aiming = false;
  for (const [action, code] of padTable(ctx)) {
    if (action === 'map' || code === WHEEL || ANALOG_ACTIONS.has(ctx + '.' + action)) continue;
    const i = btn(action);
    let down = s.pressed[i] && !wheeling;
    if (mapHold.mode && i === I.RS) down = false;
    if (code === SWAP) {
      if (down && s.edge(i)) pad.surfaces.weapons?.swap?.();
      continue;
    }
    // Land: a tap lands or docks; held, the ship hovers and you drop out.
    if (ctx === 'flight' && action === 'land') {
      if (down && s.edge(i)) landHold = { down: true, at: now, fired: false };
      if (landHold.down && down && !landHold.fired) {
        const progress = (now - landHold.at) / HOVER_HOLD_MS;
        if (progress > 0.25) holdRing(t('wheel.hoverDrop'), Math.min(1, progress));
        if (progress >= 1) {
          landHold.fired = true;
          holdRing(null);
          tap('KeyL', { shift: true });
        }
      }
      if (landHold.down && !down) {
        if (!landHold.fired) tap('KeyL');
        landHold = { down: false, at: 0, fired: false };
        holdRing(null);
      }
      continue;
    }
    // Classic preset: with nothing to interact with, interact reloads.
    if (action === 'interact' && ctx === 'foot' && prefs.padInteractReload) {
      if (down && s.edge(i)) interactCode = interactAvailable() ? 'KeyF' : 'KeyR';
      hold('a:interact', interactCode || 'KeyF', down);
      continue;
    }
    if (action === 'sprint' && prefs.padSprint === 'toggle') {
      if (down && s.edge(i)) sprintLatch = !sprintLatch;
      // Coming to a stop, or crouching into a slide, ends the sprint.
      if (Math.hypot(s.lx, s.ly) < 0.25 && Math.abs(pad.pedal) < 0.25) sprintLatch = false;
      down = sprintLatch;
    }
    if (action === 'aim' && down) aiming = true;
    hold('a:' + action, code, down);
  }

  const rx = wheeling || mapHold.mode ? 0 : s.rx, ry = wheeling || mapHold.mode ? 0 : s.ry;
  pad.move.x = s.lx;
  pad.move.y = s.ly;
  pad.look.x = rx;
  pad.look.y = ry;
  // Trigger throttle: analog on a trigger, full on any other button.
  const analog = (action) => {
    const i = btn(action);
    return i === I.LT ? s.lt : i === I.RT ? s.rt : s.pressed[i] ? 1 : 0;
  };
  pad.pedal = ctx === 'rover' && !wheeling ? analog('throttle') - analog('reverse') : 0;
  if (ctx === 'flight') {
    const throttle = analog('throttle'), reverse = analog('reverse');
    axisKey('throttle', throttle, 'KeyW');
    axisKey('reverse', reverse, 'KeyS');
    // The end of the throttle's travel is the boost, entered through a
    // detent felt as a short rumble (boost costs nothing in this ship, so
    // it needs no button of its own).
    const zone = reverse < 0.2 && throttle > (boostDetent ? BOOST_OFF : BOOST_ON);
    if (zone && !boostDetent) rumble(0.12, 45, 0.45);
    boostDetent = zone;
    hold('trigger-boost', 'ShiftLeft', zone);
    const strafe = prefs.padFlightStickX === 'strafe';
    pad.axes.throttle = throttle - reverse;
    pad.axes.lift = -s.ly;
    pad.axes.roll = strafe ? 0 : -s.lx;
    pad.axes.strafe = strafe ? s.lx : 0;
    pad.axes.at = now;
  } else {
    if (pad.stickKeys.size) { axisKey('throttle', 0, 'KeyW'); axisKey('reverse', 0, 'KeyS'); }
    if (boostDetent) { boostDetent = false; hold('trigger-boost', 'ShiftLeft', false); }
    pad.axes.at = -1;
  }

  const flight = pad.flight;
  if (ctx === 'flight' && flight?.enabled && flight.canSteer?.()) {
    // Rate command: the ship turns as fast as the stick is deflected.
    const k = prefs.padSteer / 100;
    const m = Math.hypot(rx, ry);
    const shaped = m ? (m ** 1.35) / m : 0;
    const invert = prefs.invertFlightY ? -1 : 1;
    pad.steer.x = Math.max(-1, Math.min(1, rx * shaped * k));
    pad.steer.y = Math.max(-1, Math.min(1, ry * shaped * k * invert));
    pad.steer.at = now;
    lookBoost = 0;
  } else {
    pad.steer.at = -1;
    const walk = ctx !== 'flight';
    let scale = prefs.gamepadLook / 100;
    if (aiming) scale *= prefs.padAimScale / 100;
    scale *= aimAssistScale(walk, aiming);
    const [dx, dy] = lookPixels(rx, ry, dt, scale, walk ? prefs.invertWalkY : prefs.invertFlightY);
    const [ax, ay] = walk ? aimAssistPull(s, dt, aiming) : [0, 0];
    if (dx || dy || ax || ay) injectLook(dx + ax, dy + ay);
  }
}

// ---- photo ------------------------------------------------------------------
function photoFrame(s, dt, now) {
  const photo = pad.surfaces.photo;
  const consumed = new Set([I.LB, I.RB, I.LS, I.RS, I.VIEW, I.Y, I.X]);
  photo.padCamera?.({
    forward: -s.ly, right: s.lx, up: s.rt - s.lt,
    boost: s.pressed[I.LS], lookX: s.rx, lookY: s.ry,
  }, dt);
  if (s.edge(I.LB)) photo.padTab?.(-1);
  if (s.edge(I.RB)) photo.padTab?.(1);
  if (s.edge(I.X)) tap('KeyF');       // shutter
  if (s.edge(I.Y)) tap('KeyH');       // hide the interface
  if (s.edge(I.RS)) tap('KeyR');      // reset the camera
  if (s.edge(I.VIEW)) tap('KeyG');    // composition grid
  menuFrame(s, dt, now, { scope: photo.padScope?.() || null, consumed, sticks: false });
}

// ---- poll -------------------------------------------------------------------
function choosePad(pads) {
  // The pad that last changed is the one in the player's hands.
  let best = null;
  for (const p of pads) {
    if (!p?.connected) continue;
    const prev = lastStamp.get(p.index);
    const moved = prev != null && prev !== p.timestamp
      && (p.buttons.some((b, i) => i !== I.LT && i !== I.RT && (b.pressed || b.value > 0.5)) || p.axes.some((v) => Math.abs(v) > 0.45));
    lastStamp.set(p.index, p.timestamp);
    if (moved) activeIndex = p.index;
    if (p.index === activeIndex) best = p;
  }
  if (!best) for (const p of pads) if (p?.connected) { best = p; activeIndex = p.index; break; }
  return best;
}

function readState(raw) {
  const value = (i) => {
    const b = raw.buttons[i];
    if (b == null) return 0;
    return typeof b === 'object' ? (b.pressed && !b.value ? 1 : b.value) : b;
  };
  const values = Array.from({ length: 17 }, (_, i) => value(i));
  const key = raw.index + '|' + raw.id;
  readout.id = raw.id;
  readout.mapping = raw.mapping;
  readout.rawLt = values[I.LT];
  readout.rawRt = values[I.RT];
  values[I.LT] = calibrated(key, 0, values[I.LT]);
  values[I.RT] = calibrated(key, 1, values[I.RT]);
  readout.lt = values[I.LT];
  readout.rt = values[I.RT];
  const pressed = values.map((v, i) => (i === I.LT || i === I.RT ? false : v > 0.5 || !!raw.buttons[i]?.pressed));
  for (const [slot, i] of [[0, I.LT], [1, I.RT]]) {
    triggers[slot] = values[i] > (triggers[slot] ? TRIGGER_OFF : TRIGGER_ON);
    pressed[i] = triggers[slot];
  }
  // A button held across a context change stays dead until it is let go.
  for (const i of suppressed) {
    if (pressed[i]) pressed[i] = false; else suppressed.delete(i);
  }
  const inner = deadzone();
  const [lx, ly] = shapeStick(raw.axes[0] || 0, raw.axes[1] || 0, inner);
  const [rx, ry] = shapeStick(raw.axes[2] || 0, raw.axes[3] || 0, inner);
  const lt = Math.max(0, (values[I.LT] - 0.06) / 0.94);
  const rt = Math.max(0, (values[I.RT] - 0.06) / 0.94);
  const prev = prevPressed;
  return { pressed, lx, ly, rx, ry, lt, rt, edge: (i) => pressed[i] && !prev[i] };
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - (last || now)) / 1000);
  last = now;
  const raw = choosePad([...(navigator.getGamepads?.() || [])]);
  if (!raw) {
    if (held.size || pad.stickKeys.size || wheelIsOpen()) releaseAll();
    prevPressed = [];
    return;
  }
  if (lostPad) { lostPad = false; padToast(null); }
  const s = readState(raw);
  const activity = s.pressed.some(Boolean) || Math.hypot(s.lx, s.ly) > 0.3 || Math.hypot(s.rx, s.ry) > 0.3
    || s.lt > 0.3 || s.rt > 0.3;
  const waking = activity && inputDevice() !== 'pad';
  if (activity && (waking || pad.family !== familyOf(raw.id))) setInputDevice('pad', familyOf(raw.id));
  if (inputDevice() !== 'pad') {
    if (held.size) releaseAll();
    prevPressed = s.pressed;
    return;
  }
  // Capturing a new binding: the next button press belongs to the settings.
  if (capture) {
    if (held.size) releaseAll();
    const i = s.pressed.findIndex((p, k) => p && !prevPressed[k]);
    if (i >= 0) capture(i);
    prevPressed = s.pressed;
    return;
  }

  const ctx = resolveContext();
  if (ctx !== context) {
    releaseAll();
    nav = { dir: '', next: 0, count: 0 };
    // What closed a menu must not also act in the game behind it (B backs
    // out of the pause menu; it must not crouch). The press that wakes the
    // controller does act.
    if (context && !waking) {
      s.pressed.forEach((p, i) => { if (p) { suppressed.add(i); s.pressed[i] = false; } });
    }
    context = ctx;
    pad.context = ctx;
    if (padTable(ctx)) setPromptContext(ctx);
    document.body.classList.toggle('pad-menu', ctx === 'menu' || ctx === 'map' || ctx === 'photo' || ctx === 'panel');
  }

  if (ctx === 'menu') menuFrame(s, dt, now);
  else if (ctx === 'panel') {
    const scope = menuScope();
    const surface = panelSurface(scope);
    const consumed = surface?.padFrame(s, dt, now) || new Set();
    menuFrame(s, dt, now, { scope, consumed, sticks: false });
  } else if (ctx === 'map') {
    const map = pad.surfaces.starmap;
    const consumed = map.padFrame?.(s, dt, now) || new Set();
    menuFrame(s, dt, now, { scope: menuScope(), consumed, sticks: false });
  } else if (ctx === 'photo') photoFrame(s, dt, now);
  else playFrame(s, dt, now, ctx);
  prevPressed = s.pressed;
}

// ---- device switching -------------------------------------------------------
let mouseTravel = 0;
let mouseTravelAt = 0;
function realMouse(e) {
  if (!e.isTrusted || inputDevice() !== 'pad') return;
  if (e.type === 'wheel' || e.type === 'pointerdown') { setInputDevice('kbm'); return; }
  if (e.type !== 'mousemove') return;
  const now = performance.now();
  if (now - mouseTravelAt > 300) mouseTravel = 0;
  mouseTravelAt = now;
  mouseTravel += Math.abs(e.movementX) + Math.abs(e.movementY);
  if (mouseTravel > 18) setInputDevice('kbm');
}
function installDeviceSwitching() {
  window.addEventListener('keydown', (e) => { if (e.isTrusted) setInputDevice('kbm'); }, true);
  window.addEventListener('mousemove', realMouse, true);
  window.addEventListener('wheel', realMouse, true);
  // With the cursor hidden, the element it rests on must not light up when
  // the layout moves under it.
  for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter']) {
    window.addEventListener(type, (e) => {
      if (e.isTrusted && inputDevice() === 'pad') e.stopImmediatePropagation();
    }, true);
  }
  // Focus moved by the controller is drawn; focus from a click is not.
  document.addEventListener('focusin', (e) => {
    if (inputDevice() === 'pad') e.target.classList?.add('pad-focus');
  });
  document.addEventListener('focusout', (e) => e.target.classList?.remove('pad-focus'));
  window.addEventListener('gamepadconnected', (e) => {
    lastStamp.set(e.gamepad.index, e.gamepad.timestamp);
    window.dispatchEvent(new CustomEvent('pad-connection', { detail: { connected: true, family: familyOf(e.gamepad.id) } }));
  });
  window.addEventListener('gamepaddisconnected', (e) => {
    lastStamp.delete(e.gamepad.index);
    triggerCal.delete(e.gamepad.index + '|' + e.gamepad.id);
    if (e.gamepad.index === activeIndex) activeIndex = -1;
    releaseAll();
    // Unplugged mid-play: pause, so the ship does not fly on unattended.
    if (!activePad() && inputDevice() === 'pad' && padTable(context)) {
      tap('Escape');
      padToast(t('pad.disconnected'), 9000);
      context = '';
      lostPad = true;
    }
    if (!activePad()) setInputDevice('kbm');
    window.dispatchEvent(new CustomEvent('pad-connection', { detail: { connected: false } }));
  });
  window.addEventListener('blur', releaseAll);
}

function loadStyles() {
  if (document.getElementById('gamepad-css')) return;
  for (const [id, file] of [['gamepad-css', './gamepad.css'], ['pad-ui-css', './pad-ui.css']]) {
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = new URL(file, import.meta.url).href + (new URL(import.meta.url).search || '');
    document.head.append(link);
  }
}

let installed = false;
export function installGamepad({ canvas } = {}) {
  if (installed || typeof window === 'undefined' || !navigator.getGamepads) return;
  installed = true;
  if (canvas) gameCanvas = canvas;
  loadStyles();
  installVirtualLock();
  installDeviceSwitching();
  pad.haptic = hapticCue;
  requestAnimationFrame(frame);
}
