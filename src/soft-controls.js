// What a browser does by itself when the mouse works its own controls, done for
// the drawn pointer (soft-pointer.js), whose events it does not act upon:
// sliders, text fields, drop-down lists, scroll bars and the wheel.

const px = (value) => parseFloat(value) || 0;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tell = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true, composed: true }));

// ---- what is held and dragged -------------------------------------------------
// Each gives { move(at), up() }.

const THUMB = 10;              // near enough to every thumb of the game (8 to 11 pixels)
function slider(input, at) {
  const first = input.value;
  const move = ({ x }) => {
    if (!input.isConnected || input.disabled) return;
    const box = input.getBoundingClientRect(), style = getComputedStyle(input), left = box.left + px(style.borderLeftWidth) + px(style.paddingLeft);
    const width = box.right - px(style.borderRightWidth) - px(style.paddingRight) - left - THUMB, min = px(input.min), max = input.max === '' ? 100 : px(input.max), was = input.value;
    input.value = String(min + clamp((x - left - THUMB / 2) / width, 0, 1) * (max - min));
    if (input.value !== was) tell(input, 'input');
  };
  move(at);
  return { move, up() { if (input.isConnected && input.value !== first) tell(input, 'change'); } };
}

function caretAt(field, { x, y }) {
  const box = field.getBoundingClientRect(), one = field.localName === 'input';
  const spot = document.caretPositionFromPoint?.(clamp(x, box.left + 1, box.right - 1), one ? box.top + box.height / 2 : clamp(y, box.top + 1, box.bottom - 1));
  return spot?.offsetNode === field ? spot.offset : null;
}
function select(field, from, to) {
  try { field.setSelectionRange(Math.min(from, to), Math.max(from, to), to < from ? 'backward' : 'forward'); } catch { /* an address or a number */ }
}
const WORD = /[\p{L}\p{N}_]/u;
function text(field, at, { count, shift, fresh }) {
  const from = caretAt(field, at);
  if (field.selectionStart == null) { if (fresh || count > 1) field.select(); return null; }
  if (from == null) return null;
  if (count >= 3) { field.select(); return null; }
  if (count === 2) {
    let a = from, b = from; while (a > 0 && WORD.test(field.value[a - 1])) a--; while (b < field.value.length && WORD.test(field.value[b])) b++;
    select(field, a, b); return null;
  }
  const anchor = !shift || fresh ? from : field.selectionDirection === 'backward' ? field.selectionEnd : field.selectionStart;
  select(field, anchor, from);
  return { move(now) { const to = caretAt(field, now); if (to != null) select(field, anchor, to); }, up() {} };
}

const scrolls = (style) => /auto|scroll/.test(style);
function bar(el, { x, y }) {
  const box = el.getBoundingClientRect(), dx = x - box.left - el.clientLeft, dy = y - box.top - el.clientTop, style = getComputedStyle(el);
  const wide = el.offsetWidth - el.clientWidth - px(style.borderLeftWidth) - px(style.borderRightWidth), high = el.offsetHeight - el.clientHeight - px(style.borderTopWidth) - px(style.borderBottomWidth);
  if (wide > 1 && dx >= el.clientWidth && dy >= 0 && dy <= el.clientHeight && scrolls(style.overflowY)) return { along: 'y', top: 'scrollTop', size: el.clientHeight, all: el.scrollHeight, from: box.top + el.clientTop };
  if (high > 1 && dy >= el.clientHeight && dx >= 0 && dx <= el.clientWidth && scrolls(style.overflowX)) return { along: 'x', top: 'scrollLeft', size: el.clientWidth, all: el.scrollWidth, from: box.left + el.clientLeft };
  return null;
}
function scrollBar(el, at) {
  const b = bar(el, at); if (!b || b.all <= b.size) return null;
  const thumb = Math.max(18, b.size * b.size / b.all), play = b.size - thumb, room = b.all - b.size, start = el[b.top] / room * play, here = at[b.along] - b.from;
  const hold = here >= start && here <= start + thumb ? here - start : thumb / 2;
  glides.delete(el);
  const move = (now) => el.scrollTo({ [b.along === 'y' ? 'top' : 'left']: clamp((now[b.along] - b.from - hold) / play, 0, 1) * room, behavior: 'instant' });
  move(at);
  return { move, up() {}, bar: true };
}

const TEXT = 'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="email"], [type="number"], [type="password"], [type="tel"], [type="url"])';
/** Whether a caret belongs on it. */
export const isText = (el) => el.matches(TEXT) && !el.disabled;

/** What a press of the left button takes hold of, if anything. */
export function grip(target, at, how) {
  if (target.matches('input[type="range"]')) return target.disabled ? null : slider(target, at);
  if (isText(target)) return text(target, at, how);
  return scrollBar(target, at);
}
/** The same, before the press moves the focus: a scroll bar leaves it where it is. */
export const onScrollBar = (target, at) => !target.matches('input, select') && !!bar(target, at);

/** The cross at the end of a search field. */
export function clearSearch(field, { x }) {
  if (!field.matches('input[type="search"]') || !field.value || field.disabled || field.readOnly) return;
  const box = field.getBoundingClientRect(), right = box.right - px(getComputedStyle(field).paddingRight);
  if (x < right - 14) return;
  field.value = ''; tell(field, 'input'); tell(field, 'search');
}

// ---- the wheel ------------------------------------------------------------------
const glides = new Map();      // what is scrolling: where it is going, and where it was put last
let last = { el: null, until: 0 };
const AXES = [['x', 'scrollLeft', 'scrollWidth', 'clientWidth', 'overflowX', 'overscrollBehaviorX'], ['y', 'scrollTop', 'scrollHeight', 'clientHeight', 'overflowY', 'overscrollBehaviorY']];

function scrollerOf(target, by) {
  const now = performance.now();
  if (last.el?.contains(target) && now < last.until) return last.el;
  for (let el = target; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    for (const [k, top, all, size, over, chain] of AXES) {
      if (!by[k] || !scrolls(style[over]) || el[all] <= el[size] + 1) continue;
      const to = glides.get(el)?.to[k] ?? el[top];
      if (by[k] < 0 ? to > 0.5 : to < el[all] - el[size] - 1) return el;
      if (style[chain] !== 'auto') return null;
    }
  }
  return null;
}

/** A turn of the wheel that nobody kept for himself scrolls what is under the pointer. */
export function wheel(target, e) {
  const line = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight * .8 : 1, by = { x: e.deltaX * line, y: e.deltaY * line }, el = scrollerOf(target, by);
  if (!el) return;
  last = { el, until: performance.now() + 250 };
  let g = glides.get(el); if (!g) glides.set(el, g = { to: { x: el.scrollLeft, y: el.scrollTop }, at: { x: el.scrollLeft, y: el.scrollTop } });
  for (const [k, , all, size] of AXES) g.to[k] = clamp(g.to[k] + by[k], 0, el[all] - el[size]);
}

/** A picture later: what the wheel moves eases on. True while something still moves. */
export function glide(dt) {
  const share = 1 - Math.exp(-dt * 17);
  for (const [el, g] of glides) {
    // (somebody else has scrolled it: a list that follows its own choice)
    const taken = Math.abs(el.scrollLeft - g.at.x) > 2 || Math.abs(el.scrollTop - g.at.y) > 2, near = Math.abs(g.to.x - g.at.x) < .5 && Math.abs(g.to.y - g.at.y) < .5;
    if (taken || !el.isConnected) { glides.delete(el); continue; }
    for (const k of ['x', 'y']) g.at[k] = near ? g.to[k] : g.at[k] + (g.to[k] - g.at[k]) * share;
    el.scrollTo({ left: g.at.x, top: g.at.y, behavior: 'instant' });
    if (near) glides.delete(el);
  }
  return glides.size > 0;
}
/** All of it arrives at once. */
export function settle() { glide(Infinity); glides.clear(); last = { el: null, until: 0 }; }

// ---- drop-down lists --------------------------------------------------------------
// The browser's own is a window of the system, which a locked mouse cannot reach.
let list = null;
const CSS = `#soft-list{position:fixed;inset:auto;margin:0;padding:4px 0;max-height:min(46vh,420px);overflow:hidden auto;box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#5b5e62 transparent;
color:var(--menu-ink,#e8eaeb);background:#16181a;border:1px solid var(--menu-line-strong,#555);box-shadow:0 14px 40px rgba(0,0,0,.5);user-select:none}
#soft-list>div{padding:7px 12px;white-space:nowrap;cursor:var(--cursor,default)}#soft-list>div.is-off{opacity:.4}#soft-list>div.is-on{color:var(--menu-select-ink,#0f1113);background:var(--menu-select,#eceeef)}`;

function light(at) {
  const { rows } = list; rows[list.at]?.classList.remove('is-on'); list.at = at; rows[at]?.classList.add('is-on'); rows[at]?.scrollIntoView({ block: 'nearest' });
}
function choose(at) {
  const { menu } = list; closeList();
  if (!menu.isConnected || menu.selectedIndex === at || menu.options[at]?.disabled) return;
  menu.selectedIndex = at; tell(menu, 'input'); tell(menu, 'change');
}
export function closeList() { list?.box.remove(); list = null; }
export const listOf = (target) => !!list && (list.box.contains(target) || list.menu === target);
/** Gone with what it belongs to. */
export function tendList() { if (list && !list.menu.getClientRects().length) closeList(); }

export function toggleList(menu) {
  if (list) { const same = list.menu === menu; closeList(); if (same) return; }
  if (menu.disabled || !menu.options.length) return;
  if (!document.getElementById('soft-list-css')) { const style = document.createElement('style'); style.id = 'soft-list-css'; style.textContent = CSS; document.head.append(style); }
  const box = document.createElement('div'), rows = [...menu.options].map((option) => { const row = document.createElement('div'); row.textContent = option.label; row.classList.toggle('is-off', option.disabled); return row; });
  box.id = 'soft-list'; box.popover = 'manual'; box.append(...rows); box.style.font = getComputedStyle(menu).font;
  // (nobody below is to take a press in it for one beside his own panel)
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'wheel', 'pointermove', 'mousemove']) box.addEventListener(type, (e) => {
    e.stopPropagation(); if (type === 'mousedown') e.preventDefault();
    const at = rows.indexOf(e.target); if (at < 0) return;
    if (type === 'pointermove' && at !== list?.at) light(at); else if (type === 'click' && !menu.options[at].disabled) choose(at);
  });
  (menu.closest('dialog') ?? document.documentElement).append(box); box.showPopover();
  const from = menu.getBoundingClientRect(), high = box.offsetHeight, below = from.bottom + high < innerHeight - 4;
  Object.assign(box.style, { left: `${from.left}px`, minWidth: `${from.width}px`, top: `${below ? from.bottom + 1 : Math.max(4, from.top - high - 1)}px` });
  list = { menu, box, rows, at: -1 }; light(menu.selectedIndex);
}

/** The keys of an open list, and of one that is to open. True if it was theirs. */
export function listKey(e) {
  const { activeElement: focus } = document, { code } = e;
  if (!list) {
    if (focus?.localName !== 'select' || !(code === 'Space' || code === 'Enter' || code === 'F4' || e.altKey && /^Arrow(Up|Down)$/.test(code))) return false;
    toggleList(focus); return true;
  }
  if (code === 'Escape' || code === 'Tab') closeList();
  else if (code === 'Enter' || code === 'Space' || code === 'NumpadEnter') choose(list.at);
  else if (/^Arrow/.test(code)) {
    const by = code === 'ArrowDown' || code === 'ArrowRight' ? 1 : -1, all = [...list.menu.options]; let at = list.at + by; while (all[at]?.disabled) at += by;
    if (all[at]) light(at);
  } else return false;
  return true;
}
