// The mouse pointer of the menus while the game is fullscreen.
//
// A page that keeps Esc for itself (the Keyboard Lock of game-shell.js) has Chrome
// say "hold Esc to leave fullscreen" again whenever it takes the mouse or lets go
// of it, which was every time a menu opened or closed. So the mouse is kept: the
// page is told that it is free, and until the page wants it back this module draws
// the cursor, moves it by what the locked mouse reports, and sends the events, the
// hover, the focus and the clicks that the browser would have sent.
//
// In a window, in a browser without Keyboard Lock, and once the browser itself has
// taken the mouse back (another window, Esc held down), nothing of this happens.
//
// gamepad.js asks for it where it stands in for the browser's pointer lock. The
// listeners are added as this module loads, ahead of all others of the window.

import { clearSearch, closeList, glide, grip, isText, listKey, listOf, onScrollBar, settle, tendList, toggleList, wheel } from './soft-controls.js';
import { adoptSheets, markOver, markPress, markUnder } from './soft-hover.js';
import { setMovement } from './look-ease.js';
import { pad } from './pad-state.js';

let lock = null;               // the browser's own, as gamepad.js hands it over
let up = false;                // the page has been told that the mouse is free
let element = null;            // what holds it all the same
let leaving = null;            // the page has asked for it back
let raw = false, asked = false, turn = 0, fresh = false, held = null, way = { x: 0, y: 0 };   // how the mouse is read

const at = { x: NaN, y: NaN };
let buttons = 0, foreign = false, pointerId = 1, keys = {}, quiet = false;
let over = null, line = [], capture = null, released = null, byHand = false;
const downs = new Map();       // button -> what it went down on
let clicks = { at: 0, x: 0, y: 0, button: -1, count: 0 }, drag = null;
let layer = null, arrow = null, looked = 0, swept = 0, then = 0, above = [];

// ---- events ---------------------------------------------------------------------
const POINTER = /^(pointer|click|auxclick|contextmenu|gotpointer|lostpointer)/;
function send(type, target, more = {}) {
  const { dx = 0, dy = 0, ...rest } = more;
  const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: at.x, clientY: at.y, screenX: at.x + window.screenX, screenY: at.y + window.screenY, buttons, ...keys, ...rest };
  if (type === 'wheel') return target.dispatchEvent(new WheelEvent(type, init));
  const event = POINTER.test(type) ? new PointerEvent(type, { pointerId, pointerType: 'mouse', isPrimary: true, pressure: buttons ? .5 : 0, ...init }) : new MouseEvent(type, init);
  return target.dispatchEvent(/move$/.test(type) ? setMovement(event, dx, dy) : event);
}
const hit = () => document.elementFromPoint(at.x, at.y) ?? document.documentElement;
const linesUp = (el) => { const list = []; for (; el; el = el.parentElement) list.push(el); return list; };
// A control that is switched off hears of the pointer, but of no press.
const isOff = (el) => !!el.closest('button:disabled, input:disabled, select:disabled, textarea:disabled');

// The pointer has come to lie on something else.
function pass(to) {
  if (to !== over) {
    const from = over, next = linesUp(to), gone = line.filter((el) => el.isConnected && !next.includes(el)), come = next.filter((el) => !line.includes(el)).reverse();
    over = to; line = next; markOver(next);
    for (const kind of ['pointer', 'mouse']) {
      if (from?.isConnected) send(`${kind}out`, from, { relatedTarget: to });
      for (const el of gone) send(`${kind}leave`, el, { bubbles: false, cancelable: false, relatedTarget: to });
      if (to) send(`${kind}over`, to, { relatedTarget: from });
      for (const el of come) send(`${kind}enter`, el, { bubbles: false, cancelable: false, relatedTarget: from });
    }
  }
  dress();
}

const FOCUS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]:not([contenteditable="false"])';
function focusFrom(target) {
  const el = linesUp(target).find((one) => one.matches(FOCUS) && !one.matches(':disabled'));
  if (!el) { if (document.activeElement !== document.body) document.activeElement?.blur?.(); return; }
  if (el !== document.activeElement) el.focus({ preventScroll: true, focusVisible: isText(el) });
}
// What a page focuses in answer to a press gets no ring of the keyboard about it. The browser has seen no press.
function installFocus() {
  for (const proto of [HTMLElement.prototype, SVGElement.prototype]) {
    const { focus } = proto;
    proto.focus = function (options) { return focus.call(this, up && byHand && options?.focusVisible === undefined && !isText(this) ? { ...options, focusVisible: false } : options); };
  }
}

function press({ button }) {
  const target = capture ?? hit(), now = performance.now(); byHand = true;
  const again = button === clicks.button && now - clicks.at < 500 && Math.hypot(at.x - clicks.x, at.y - clicks.y) < 5;
  clicks = { at: now, x: at.x, y: at.y, button, count: again ? clicks.count + 1 : 1 };
  downs.set(button, target);
  if (!listOf(target)) closeList();
  if (button === 0) markPress(linesUp(target));
  if (quiet || isOff(target) || !send('mousedown', target, { button, detail: clicks.count }) || !target.isConnected) return;
  if (button === 0 && onScrollBar(target, at)) { drag = grip(target, at, {}); downs.delete(0); return; }
  const was = document.activeElement; focusFrom(target);
  if (button !== 0) return;
  if (target.localName === 'select') toggleList(target);
  else drag = grip(target, at, { count: clicks.count, shift: keys.shiftKey, fresh: was !== target });
}

function release({ button }) {
  const target = released ?? capture ?? hit(), down = downs.get(button), count = clicks.count;
  released = null; downs.delete(button);
  if (!quiet && !isOff(target)) send('mouseup', target, { button, detail: count });
  if (button === 0) { drag?.up(); drag = null; markPress([]); }
  const both = down?.isConnected && target.isConnected ? linesUp(down).find((el) => el.contains(target)) : null;
  if (both && !isOff(both)) {
    if (button === 0) {
      send('click', both, { button, detail: count }); clearSearch(both, at);
      if (count % 2 === 0 && both.isConnected) send('dblclick', both, { button, detail: count });
    } else send('auxclick', both, { button, detail: count });
  }
  if (button === 2 && target.isConnected) send('contextmenu', target, { button });
  if (!buttons) quiet = false;
  looked = 0;
}

// ---- what the locked mouse reports -------------------------------------------------
// In the menus the hand is to find the system's own speed again, which a raw mouse
// leaves out. Chrome changes that without letting go of the mouse, and says nothing.
function readAs(toRaw) {
  const mine = ++turn; asked = toRaw;
  Promise.resolve(lock.request(element, toRaw ? { unadjustedMovement: true } : { unadjustedMovement: false })).then(() => { if (mine === turn) { raw = toRaw; fresh = true; } }, () => { if (mine === turn) asked = raw; });
}

// A raw mouse counts in pixels of the screen; otherwise it is in those of the system, which knows nothing of the page's zoom.
function travel(e) {
  let x = e.movementX || 0, y = e.movementY || 0;
  if (raw) return [x / devicePixelRatio, y / devicePixelRatio];
  if (fresh) { fresh = false; if (Math.hypot(x, y) > 60) return [0, 0]; }
  const zoom = screen.width / innerWidth, k = Math.abs(zoom - 1) < .03 || !(zoom > .2 && zoom < 6) ? 1 : 1 / zoom;
  // To read it so, the browser keeps putting the system's cursor back into the middle of the window, and now and then
  // takes that for a move. Such a leap waits for the next move: there and back again is nothing, and so is one against the hand.
  const leap = Math.hypot(x, y) > Math.min(innerWidth, innerHeight) * .32;
  if (leap && !held) { held = { x, y, at: performance.now() }; return [0, 0]; }
  if (held) { const was = held; held = null; if (leap || was.x * way.x + was.y * way.y >= 0) { x += was.x; y += was.y; } }
  way = { x, y };
  return [x * k, y * k];
}

const KEPT = ['pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu', 'wheel', 'pointercancel',
  'pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave'];
let step = [0, 0], under = null;

function onMouse(e) {
  if (!e.isTrusted) return;
  const { type } = e;
  if (type === 'pointerdown' || type === 'pointerup' || type === 'mousedown' || type === 'mouseup') { if (e.pointerType !== 'touch') buttons = e.buttons; }
  if (!up) return;
  // (a finger on the screen wants nothing to do with a locked mouse)
  if (e.pointerType === 'touch' || e.pointerType === 'pen') { if (type === 'pointerdown') lock.exit(); return; }
  // (a click the keyboard makes, or a label, is at its own element, and the browser's own affair)
  if (type !== 'wheel' && e.target !== element || e.sourceCapabilities?.firesTouchEvents) return;
  // The press that opened the menu ends where it began.
  if (foreign) {
    if (type === 'pointerup' || type === 'mouseup') { if (type === 'mouseup' && !e.buttons) foreign = false; return; }
    if (type !== 'pointermove' && type !== 'mousemove') { e.stopImmediatePropagation(); return; }
  }
  e.stopImmediatePropagation();
  if (type === 'wheel' || type === 'mousedown' || type === 'contextmenu') e.preventDefault();
  lock.hand?.(e);
  if (pad.active) return;
  keys = { ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey };
  if (e.pointerId > 0) pointerId = e.pointerId;
  if (type === 'pointermove') {
    step = travel(e); wander(e.button);
  } else if (type === 'mousemove') wandered();
  else if (type === 'pointerdown') {
    const target = capture ?? hit(); pass(target); quiet = !send('pointerdown', target, { button: e.button });
  } else if (type === 'mousedown') press(e);
  else if (type === 'pointerup') {
    released = capture ?? hit(); send('pointerup', released, { button: e.button }); letCapture();
  } else if (type === 'mouseup') release(e);
  else if (type === 'wheel') {
    const target = capture ?? hit(), { deltaX, deltaY, deltaZ, deltaMode } = e;
    if (send('wheel', target, { deltaX, deltaY, deltaZ, deltaMode }) && !e.ctrlKey) wheel(target, e);
  }
}

// The browser tells of every move twice.
function wander(button = -1) { move(); under = capture ?? hit(); pass(under); send('pointermove', under, { button, dx: step[0], dy: step[1] }); }
function wandered() {
  const target = capture ?? (under?.isConnected ? under : hit());
  if (!quiet) send('mousemove', target, { dx: step[0], dy: step[1] });
  drag?.move(at);
}
function move() {
  at.x = Math.max(0, Math.min(innerWidth - 1, at.x + step[0])); at.y = Math.max(0, Math.min(innerHeight - 1, at.y + step[1]));
  const k = devicePixelRatio; layer.style.transform = `translate3d(${Math.round(at.x * k) / k}px, ${Math.round(at.y * k) / k}px, 0)`;
}

// ---- pointer capture, which a browser refuses while the mouse is locked ----------------
function letCapture() {
  const el = capture; capture = null;
  if (el) send('lostpointercapture', el.isConnected ? el : document, { cancelable: false });
}
function installCapture() {
  const proto = Element.prototype, { setPointerCapture: set, releasePointerCapture: free, hasPointerCapture: has } = proto, mine = (id) => up && id === pointerId;
  proto.setPointerCapture = function setPointerCapture(id) {
    if (!mine(id)) return set.call(this, id);
    if (!buttons || capture === this) return;
    letCapture(); capture = this; send('gotpointercapture', this, { cancelable: false });
  };
  proto.releasePointerCapture = function releasePointerCapture(id) { if (!mine(id)) return free.call(this, id); if (capture === this) letCapture(); };
  proto.hasPointerCapture = function hasPointerCapture(id) { return mine(id) ? capture === this : has.call(this, id); };
}

// ---- how it looks: the cursor the page asks for ------------------------------------------
// The browser draws text and sizing cursors of its own, so those two are drawn here.
const DRAWN = {
  text: [8, 12, '<path d="M4.5 3.5h2.2L8 4.8l1.3-1.3h2.2M8 4.8v14.4M4.5 20.5h2.2L8 19.2l1.3 1.3h2.2"/>', 16],
  'ew-resize': [12, 12, '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>', 24],
};
DRAWN['col-resize'] = DRAWN['ew-resize'];
const looks = new Map();
function look(cursor) {
  const url = /url\("?([^")]+)"?\)\s+([\d.]+)\s+([\d.]+)/.exec(cursor), drawn = DRAWN[cursor]; let node;
  if (!url && !drawn) return look(getComputedStyle(document.documentElement).getPropertyValue(/^grab/.test(cursor) ? '--cursor-grab' : '--cursor').trim() || 'url("/assets/ui/cursor.svg") 2 2');
  const [x, y] = url ? [url[2], url[3]] : drawn;
  if (url) { node = new Image(); node.decoding = 'sync'; node.src = url[1]; } else {
    node = document.createElement('span'); const svg = (stroke, width) => `<g fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${drawn[2]}</g>`;
    node.innerHTML = `<svg width="${drawn[3]}" height="24" viewBox="0 0 ${drawn[3]} 24" style="display:block">${svg('#050607b3', 3.2)}${svg('#f3f4f2', 1.3)}</svg>`;
  }
  node.style.cssText = `position:absolute;left:${-x}px;top:${-y}px;max-width:none;display:none`;
  layer.append(node);
  return node;
}
function dress() {
  let cursor = pad.active ? 'none' : getComputedStyle(over ?? document.documentElement).cursor;
  if (cursor === 'auto' && over && isText(over)) cursor = 'text';
  if (!looks.has(cursor)) looks.set(cursor, cursor === 'none' ? null : look(cursor));
  const next = looks.get(cursor);
  if (next === arrow) return;
  if (arrow) arrow.style.display = 'none';
  if (next) next.style.display = 'block';
  arrow = next;
}

function build() {
  layer = document.createElement('div'); layer.id = 'soft-pointer'; layer.popover = 'manual'; layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;margin:0;padding:0;border:0;overflow:visible;background:none;pointer-events:none;will-change:transform;z-index:2147483647';
  document.documentElement.append(layer);
}
// The last to open lies on top of all that opened before, dialogs too.
const rise = () => { if (layer.matches(':popover-open')) layer.hidePopover(); layer.showPopover(); };

// ---- every picture while it is up ----------------------------------------------------------
function frame(now) {
  if (!up) return;
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - then) / 1000), open = [...document.getElementsByTagName('dialog'), document.getElementById('soft-list')].filter((one) => one && (one.open || one.popover)); then = now;
  if (open.some((one) => !above.includes(one))) { rise(); looked = 0; }
  above = open;
  if (held && now - held.at > 45) { const { x, y } = held; held = null; way = { x, y }; step = [x, y]; wander(); wandered(); }
  if (glide(dt)) looked = Math.min(looked, now - 50);
  // What moves or opens under a pointer that lies still comes to be under it, too.
  if (now - looked > 80) {
    looked = now; step = [0, 0]; move(); tendList();
    if (pad.active) pass(null); else if (!capture) pass(hit()); else dress();
  }
  if (now - swept > 400) { swept = now; adoptSheets(); markUnder(true); }
}

// ---- kept, given back, lost -------------------------------------------------------------------
function raise() {
  up = true; foreign = buttons !== 0; quiet = false; fresh = false; held = null;
  if (!(at.x >= 0)) { at.x = innerWidth / 2; at.y = innerHeight / 2; }
  adoptSheets(); markUnder(true);
  if (!layer) build();
  step = [0, 0]; move(); rise(); above = []; looked = 0; swept = then = performance.now();
  if (asked) readAs(false);
  requestAnimationFrame(frame);
}
function lower(lost) {
  if (lost && buttons && !foreign) { send('pointercancel', capture ?? over ?? document.documentElement, { cancelable: false }); }
  letCapture(); closeList(); drag?.up(); drag = null; downs.clear(); released = null; settle();
  pass(null); markPress([]); markUnder(false);
  layer.hidePopover(); up = false; turn++;
}

/** The page lets go of the mouse: 'now' if it is kept and only looks free from here on, 'still' if it did before, or false. */
export function keepMouse() {
  if (leaving) leaving.done();
  if (up) return 'still';
  const now = lock?.held();
  if (!now || !document.fullscreenElement || !lock.keysHeld()) return false;
  element = now; raise();
  return 'now';
}
/** Whether the page believes the mouse to be free while it is not. */
export const mouseIsKept = () => up;
/** The page wants it back: a promise, or null if it was not kept. As with a browser, it has it a moment later. */
export function giveMouse(wanted) {
  if (!up || wanted !== element) return null;
  if (!leaving) {
    let settled; const promise = new Promise((resolve) => { settled = resolve; });
    const timer = setTimeout(() => leaving.done(), 0);
    leaving = { promise, done(lost) {
      clearTimeout(timer); leaving = null; if (!lost) { lower(); if (asked !== lock.wantsRaw()) readAs(!asked); }
      document.dispatchEvent(new Event(lost ? 'pointerlockerror' : 'pointerlockchange')); settled();
    } };
  }
  return leaving.promise;
}
/** How the browser was asked to read the mouse when it was locked. */
export function mouseReadAs(isRaw) { raw = asked = isRaw; turn++; }

function onLockChange(e) {
  if (!e.isTrusted || !up) return;
  // The page knows nothing of what goes on between the browser and this module.
  e.stopImmediatePropagation();
  if (e.type === 'pointerlockerror' || lock.held()) return;
  const asked = leaving; lower(true); asked?.done(true);
}

/** `own`: held(), exit(), request(element, options), keysHeld(), wantsRaw() and hand(event), which hears of every move of the real mouse. */
export function installSoftPointer(own) {
  if (lock) return;
  lock = own; installCapture(); installFocus();
  document.addEventListener('fullscreenchange', () => {
    if (up && !document.fullscreenElement) lock.exit();
    // (looking through the style sheets takes a moment: not when the first menu opens)
    else if (document.fullscreenElement && navigator.keyboard?.lock) setTimeout(adoptSheets, 300);
  });
}

if (typeof window !== 'undefined') {
  for (const type of KEPT) window.addEventListener(type, onMouse, { capture: true, passive: false });
  for (const type of ['pointerlockchange', 'pointerlockerror']) window.addEventListener(type, onLockChange, true);
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    byHand = false; if (up && listKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
