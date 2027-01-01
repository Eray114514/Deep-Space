// How the panels of the game come and go. Each visual language (docs/ui-design-language.md)
// has its own order of things, and they share one rule: what carries a panel comes first,
// then its title, then what is on it, a little apart; it leaves the other way round, in half
// the time.
//
//   openPanel(root, { kind })            shows it: takes `hidden` off, or showModal() of a dialog
//   closePanel(root, { kind, done })     closes it: puts `hidden` on, or close() of a dialog
//   turnPage(box, { by })                what was just put into part of an open panel
//
// A panel that is closed is closed at once. It carries `hidden`, nothing in it can be reached
// and the keys belong to the game again; only its picture stays until it has folded up
// (`is-leaving`, inert), and then `done` is called: that is the time to empty it, not before.
// Opened again meanwhile, it turns round where it is and `done` is not called.
//
// Only opacity, translate and scale move, and nothing is left behind in the style of an
// element. A panel with glass in it may not fade as a whole: a backdrop-filter sees no further
// than the nearest ancestor with an opacity below 1, a filter, a mask or a clip, and would go
// empty. So every layer fades by itself, and what holds them only moves.
import { onLanguageChange } from './i18n/index.js';

const IN = 'cubic-bezier(.16, .84, .24, 1)', AWAY = 'cubic-bezier(.45, .05, .8, .55)', EVEN = 'linear', UNROLL = 'cubic-bezier(.22, .72, .2, 1)';
const PROPERTIES = ['opacity', 'translate', 'scale'], NATURAL = { opacity: '1', translate: 'none', scale: 'none' };

// ---- where things are when they are not there yet ------------------------------------------
const GONE = { opacity: 0 }, from = (x, y = 0) => ({ opacity: 0, translate: `${x}px ${y}px` });
const LINE = { scale: '0 1' }, GROUND = { scale: '1 0' };

// The slab of a device is held by its lower edge and opens upward from there. The strips of its
// rim (src/liquid-glass.js) keep their shape, so the bend in them does too: the upper one
// travels, the sides grow after it, and every flat layer keeps pace with them.
const slabOf = (el) => { const shell = el.closest('.device-shell'); return { high: shell.offsetHeight, deep: Number(shell.querySelector('.device-edge')?.dataset.deep) || 64, whole: !shell.querySelector('.device-edge')?.dataset.deep }; };
const rim = (el, i) => { const { high, deep, whole } = slabOf(el); return whole ? (i ? null : { scale: `1 ${2 * deep / high}` }) : i === 0 ? { translate: `0px ${high - 2 * deep}px` } : i === 1 ? null : { scale: '1 0' }; };
const layer = (el) => { const { high, deep } = slabOf(el); return { scale: `1 ${Math.min(1, 2 * deep / high)}` }; };
const plate = (el) => { const { high, deep } = slabOf(el), gap = el.offsetTop; return { scale: `1 ${Math.max(0, Math.min(1, (2 * deep - 2 * gap) / (high - 2 * gap)))}` }; };

// An element with a place of its own (`translate` in the stylesheet) is moved from there.
const moved = (el, pseudo, there) => { const own = there.translate && getComputedStyle(el, pseudo || null).translate; if (!own || own === 'none') return there; const [x, y = '0px'] = own.split(' '), [dx, dy] = there.translate.split(' '); return { ...there, translate: `calc(${x} + ${dx}) calc(${y} + ${dy})` }; };

// ---- the order of things --------------------------------------------------------------------
// [what, after ms, for ms, where from or to, { each: ms between one and the next, most, ease, veil }]
// `&` is the panel itself. `veil`: what darkens the world behind it. `content`: when there is
// something to put things on.
const SHELL = ':is(.gfx-shell, .menu-page-shell)', NOTE = ':is(.perf-tutorial-panel, .graphics-notice-panel)';
const KINDS = {
  // A whole page of the menus: settings, what is new, the cloud save.
  page: {
    whole: true, content: 120,
    in: [
      ['&::before', 0, 170, GONE, { ease: EVEN, veil: true }], [`${SHELL}::before`, 20, 300, LINE],
      [`${SHELL} > header`, 60, 210, from(-18)], [':is(.gfx-tabs, .graphics-gpu-alert, .gfx-over)', 95, 200, from(-12)],
      ['.news-part > header, .news-part article, .news-part > div > ul, .cloud-do > *, .cloud-what > *', 120, 200, from(0, 12), { each: 20, most: 9 }], ['.gfx-guide', 150, 220, from(20)], [`${SHELL} > footer`, 190, 170, GONE],
    ],
    out: [
      [`${SHELL} > header`, 0, 90, from(-12)], [':is(.gfx-tabs, .graphics-gpu-alert, .gfx-over)', 0, 80, GONE], [':is(.gfx-body, .menu-page-body)', 0, 80, from(0, 8)], [`${SHELL} > footer`, 0, 70, GONE],
      [`${SHELL}::before`, 30, 130, LINE], ['&::before', 60, 110, GONE, { ease: EVEN, veil: true }],
    ],
  },
  pause: {
    content: 100,
    in: [
      ['&::before', 0, 160, GONE, { ease: EVEN, veil: true }], ['.pause-panel::before', 0, 210, LINE], ['.pause-panel::after', 30, 200, GROUND],
      ['.pause-header', 80, 180, from(-14)], ['.pause-actions', 90, 220, { translate: '-14px 0px' }], ['.pause-actions :is(.menu-cursor, .is-current)', 95, 140, GONE],
      ['.pause-actions :is(.menu-item:not(.is-current), .pause-wrist-note, .pause-time > header)', 105, 150, GONE, { each: 16, most: 11 }], ['.pause-panel > :is(footer, .pause-repo)', 190, 150, GONE],
    ],
    out: [
      ['.pause-panel > :is(header, .pause-actions, footer, .pause-repo)', 0, 70, from(-8)], ['.pause-panel::after', 40, 110, GROUND], ['.pause-panel::before', 70, 90, LINE], ['&::before', 40, 120, GONE, { ease: EVEN, veil: true }],
    ],
  },
  // The title menu is never opened by this: it only makes way for a page and comes back.
  title: {
    content: 60,
    in: [['.hero-content', 60, 200, from(-14)], ['.hero-dossier', 90, 200, from(14)], [':is(.hero-topline, .hero-bottomline)', 90, 170, GONE], ['&::before', 0, 160, GONE, { ease: EVEN, veil: true }]],
    out: [['.hero-content', 0, 110, from(-10)], ['.hero-dossier', 0, 110, from(10)], [':is(.hero-topline, .hero-bottomline)', 0, 90, GONE], ['&::before', 0, 110, GONE, { ease: EVEN, veil: true }]],
  },
  // A question or a word of advice, over whatever is open.
  notice: {
    content: 90,
    in: [['&::before', 0, 140, GONE, { ease: EVEN, veil: true }], [`${NOTE}::before`, 0, 200, LINE], [`${NOTE}::after`, 30, 190, GROUND], [`${NOTE} > .plate-roll > *`, 90, 180, from(-10), { each: 26, most: 6 }]],
    out: [[`${NOTE} > .plate-roll`, 0, 70, from(-6)], [`${NOTE}::after`, 35, 105, GROUND], [`${NOTE}::before`, 60, 90, LINE], ['&::before', 50, 100, GONE, { ease: EVEN, veil: true }]],
  },
  route: {
    content: 90,
    in: [['&::before', 0, 150, GONE, { ease: EVEN, veil: true }], ['.route-choice-header::before', 0, 200, LINE], ['&::after', 30, 190, GROUND], ['.route-choice-header > *', 80, 180, from(-10), { each: 30 }], ['.route-card', 110, 200, from(0, 12), { each: 45 }], ['& > :not(.route-choice-header, .route-choice-actions)', 200, 140, GONE]],
    out: [['.route-choice-header > *, & > :not(.route-choice-header)', 0, 70, GONE], ['&::after', 35, 105, GROUND], ['.route-choice-header::before', 60, 90, LINE], ['&::before', 50, 110, GONE, { ease: EVEN, veil: true }]],
  },
  compare: {
    in: [['&::before', 0, 140, GONE, { ease: EVEN, veil: true }], ['.gfx-compare > header::before', 0, 220, LINE], ['&::after', 30, 220, GROUND], ['.gfx-compare > header > *', 90, 180, from(-12), { each: 20 }], ['.gfx-split', 120, 200, GONE], ['.gfx-compare-controls > *', 180, 170, from(0, 8), { each: 20 }], ['.gfx-compare > p', 220, 140, GONE]],
    out: [['.gfx-compare > header > *, .gfx-split, .gfx-compare-controls, .gfx-compare > p', 0, 75, GONE, { ease: EVEN }], ['&::after', 40, 110, GROUND], ['.gfx-compare > header::before', 65, 95, LINE], ['&::before', 50, 110, GONE, { ease: EVEN, veil: true }]],
  },
  // The desk of a station, and the radio of the ship: plates as well, with what stands on them from both sides.
  terminal: {
    content: 150,
    in: [
      ['&::before', 0, 150, GONE, { ease: EVEN, veil: true }], ['.fleet > header::before', 0, 260, LINE], ['&::after', 40, 240, GROUND], ['.fleet > header > *', 90, 190, from(-12), { each: 20 }], ['.fleet-stage', 130, 230, GONE],
      ['.fleet-title > *', 190, 210, from(-18), { each: 26 }], ['.fleet dl > div', 240, 190, from(-12), { each: 22 }], [':is(.fleet-index, .fleet-zoom)', 210, 200, from(18)], ['.fleet-paint :is(p, button)', 200, 190, from(18), { each: 12 }], ['.fleet > footer > *', 220, 170, GONE],
    ],
    out: [['.fleet > :is(header, footer) > *, .fleet-stage', 0, 80, GONE, { ease: EVEN }], ['&::after', 45, 110, GROUND], ['.fleet > header::before', 70, 95, LINE], ['&::before', 55, 115, GONE, { ease: EVEN, veil: true }]],
  },
  radio: {
    content: 120,
    in: [['&::before', 0, 210, LINE], ['&::after', 25, 210, GROUND], ['.radio-header', 75, 180, from(-12)], ['.radio-deck', 100, 190, from(-12)], ['.radio-body', 135, 190, from(0, 10)], ['.radio-footer', 190, 150, GONE]],
    out: [[':is(.radio-header, .radio-deck, .radio-footer)', 0, 75, from(-8)], ['.radio-body', 0, 75, GONE], ['&::after', 40, 110, GROUND], ['&::before', 65, 90, LINE]],
  },
  veil: { in: [['&', 0, 150, GONE, { ease: EVEN }]], out: [['&', 40, 120, GONE, { ease: EVEN }]] },
  // The charts fill the picture themselves; the instruments come in from the edges they belong to.
  map: {
    whole: true, content: 110,
    in: [['&', 0, 150, GONE, { ease: EVEN }], ['#sm-modeBar', 90, 190, from(-14)], [':is(#sm-sysPanel, #sm-planetLeft)', 110, 210, from(-20)], ['#sm-galaxyTools', 140, 210, from(-20)], [':is(#sm-faction, #sm-planetRight)', 110, 210, from(20)], ['#sm-ports', 140, 210, from(20)], ['#sm-controls', 190, 160, GONE]],
    out: [[':is(#sm-modeBar, #sm-sysPanel, #sm-galaxyTools, #sm-planetLeft)', 0, 90, from(-14)], [':is(#sm-faction, #sm-planetRight, #sm-ports)', 0, 90, from(14)], ['#sm-controls', 0, 70, GONE], ['&', 40, 140, GONE, { ease: EVEN }]],
  },
  // The viewfinder closes in on the picture from outside, and lets go of it the same way.
  photo: {
    content: 120,
    in: [
      ['.pm-masks', 0, 160, GONE, { ease: EVEN }], ['.pm-panel::before', 0, 210, LINE], ['.pm-panel::after', 30, 210, GROUND], ['.pm-header', 80, 180, from(-12)], ['.pm-tabs', 105, 180, from(-12)], ['.pm-body', 130, 190, from(0, 10)], ['.pm-footer', 180, 160, GONE],
      ['.pm-corner-tl', 60, 260, from(-16, -16)], ['.pm-corner-tr', 60, 260, from(16, -16)], ['.pm-corner-bl', 60, 260, from(-16, 16)], ['.pm-corner-br', 60, 260, from(16, 16)], [':is(.pm-grid-svg, .pm-center-cross)', 120, 200, GONE], ['.pm-readout', 150, 190, from(12)], [':is(.pm-hints, .pm-strip)', 190, 160, GONE],
    ],
    out: [
      ['.pm-panel > *', 0, 75, GONE, { ease: EVEN }], ['.pm-panel::after', 40, 110, GROUND], ['.pm-panel::before', 65, 90, LINE], [':is(.pm-grid-svg, .pm-center-cross, .pm-readout, .pm-hints, .pm-strip)', 0, 70, GONE, { ease: EVEN }],
      ['.pm-corner-tl', 0, 120, from(-12, -12)], ['.pm-corner-tr', 0, 120, from(12, -12)], ['.pm-corner-bl', 0, 120, from(-12, 12)], ['.pm-corner-br', 0, 120, from(12, 12)], ['.pm-masks', 20, 130, GONE, { ease: EVEN }],
    ],
  },
  print: {
    in: [['&::before', 0, 140, GONE, { ease: EVEN }], ['.pm-lightbox > img', 50, 200, from(0, 14)], ['.pm-lightbox-bar > *', 130, 160, from(0, 8), { each: 18 }]],
    out: [['.pm-lightbox-bar', 0, 70, GONE], ['.pm-lightbox > img', 0, 100, from(0, 10)], ['&::before', 30, 110, GONE, { ease: EVEN }]],
  },
  // What the main character carries: a pane that opens upward from the hand that holds it.
  device: {
    whole: true, content: 130,
    in: [
      ['&::before', 0, 180, GONE, { ease: EVEN, veil: true }], ['.device-shell', 0, 280, { translate: '0px 22px' }],
      [['.device-edge b', '.device-plate', '.device-shell::before', '.device-shell::after'], 0, 70, GONE, { ease: EVEN }],
      ['.device-edge b', 0, 290, rim, { ease: UNROLL }], ['.device-plate', 0, 290, plate, { ease: UNROLL }], [['.device-shell::before', '.device-shell::after'], 0, 290, layer, { ease: UNROLL }],
      ['.device-shell > :not(.device-edge, .device-plate, .device-head, .device-foot)', 105, 185, from(0, 14)], ['.device-foot', 50, 170, GONE], ['.device-head', 145, 145, from(0, 10)],
      // (glass on what fades would stay empty until that is done, and then be there with a jump: it waits for it)
      ['.device-shell > :not(.device-edge, .device-plate) .device-glass', 290, 130, GONE],
    ],
    out: [
      ['.device-shell > :not(.device-edge, .device-plate)', 0, 65, GONE, { ease: EVEN }],
      ['.device-edge b', 15, 150, rim], ['.device-plate', 15, 150, plate], [['.device-shell::before', '.device-shell::after'], 15, 150, layer], ['.device-shell', 15, 155, { translate: '0px 18px' }],
      [['.device-edge b', '.device-plate', '.device-shell::before', '.device-shell::after'], 100, 70, GONE, { ease: EVEN }], ['&::before', 40, 130, GONE, { ease: EVEN, veil: true }],
    ],
  },
};
// (what lies under a whole page, and is put out of sight by the stylesheet while there is one)
const UNDER = { 'hero-overlay': 'title', 'pause-overlay': 'pause' };

// ---- the moving ------------------------------------------------------------------------------
const moving = new Map(), calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const list = (of) => (Array.isArray(of) ? of : [of]);
const parts = (root, of) => list(of).flatMap((one) => {
  const [where, pseudo] = one.split('::'), found = where === '&' ? [root] : [...root.querySelectorAll(where.replaceAll('&', ':scope'))];
  return found.map((el, i) => ({ el, i, pseudo: pseudo ? '::' + pseudo : '' }));
});
// Is it in the picture? What lies further down a list needs no motion.
const inSight = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.bottom > 0 && box.top < innerHeight; };
const place = (el, pseudo) => { const look = getComputedStyle(el, pseudo || null); return Object.fromEntries(PROPERTIES.map((name) => [name, look[name]])); };

/** Sets the steps of one way going. `was`: where each thing is at the moment, if it is on its way already.
 *  `only`, `gone`: for what was put there later, and how long after the start that was. */
function play(root, way, steps, was, only = null, gone = 0) {
  const runs = [], held = new Map(was ?? []), still = calm(), out = way === 'out'; let end = 0;
  const run = (el, pseudo, frames, timing) => { const animation = el.animate(frames, { ...timing, ...(pseudo && { pseudoElement: pseudo }) }); runs.push({ el, pseudo, animation }); end = Math.max(end, timing.delay + timing.duration); };
  const at = (el, pseudo) => { for (const key of held.keys()) if (key.el === el && key.pseudo === pseudo) return key; return null; };
  // Turned round while opening again: everything goes home from where it is, together.
  if (was?.size && !out) {
    for (const [{ el, pseudo }, now] of was) if (el.isConnected) run(el, pseudo, [now, {}], { duration: still ? 80 : 170, delay: 0, easing: IN, fill: 'backwards' });
    return { runs, end };
  }
  for (const [of, after, lasts, where, { each = 0, most = 99, ease = null } = {}] of steps) {
    const all = only ? parts(root, of).filter(({ el, pseudo }) => !pseudo && only(el)) : parts(root, of), some = each ? all.filter(({ el }) => inSight(el)) : all;
    some.forEach(({ el, pseudo, i }, n) => {
      let there = typeof where === 'function' ? where(el, i) : where; if (!there || !Object.keys(there).length) return;
      if (still) there = 'opacity' in there || pseudo ? GONE : null; if (!there) return; there = moved(el, pseudo, there);
      const key = at(el, pseudo), now = key && held.get(key), names = Object.keys(there), here = now ? Object.fromEntries(names.map((name) => [name, now[name]])) : {};
      if (now) { const left = { ...now }; for (const name of names) delete left[name]; held.set(key, left); }
      const timing = still ? { duration: out ? 60 : 80, delay: 0, easing: EVEN } : { duration: lasts, delay: after + Math.min(n, most) * each - gone, easing: ease ?? (out ? AWAY : IN) };
      if (timing.delay + timing.duration <= 0) return;
      run(el, pseudo, out ? [here, there] : [there, {}], { ...timing, fill: out ? 'both' : 'backwards' });
    });
  }
  // What was under way and has no step of its own now stays where it was caught.
  if (out) for (const [{ el, pseudo }, left] of held) if (el.isConnected && Object.keys(left).length) run(el, pseudo, [left, left], { duration: end, delay: 0, fill: 'both' });
  return { runs, end };
}

/** Stops what is moving in it and says where everything was; whatever kept a closed one in sight is taken away. */
function stop(root) {
  const motion = moving.get(root); if (!motion) return null;
  const was = new Map(), known = new Map(); clearTimeout(motion.timer); motion.watch?.disconnect(); moving.delete(root);
  for (const { el, pseudo, animation } of motion.runs) {
    if (animation.playState === 'idle' || (motion.way === 'in' && animation.playState === 'finished')) continue;
    const seen = known.get(el) ?? known.set(el, new Set()).get(el); if (!seen.has(pseudo)) { seen.add(pseudo); was.set({ el, pseudo }, place(el, pseudo)); }
  }
  for (const { animation } of motion.runs) animation.cancel(); motion.shade?.cancel();
  if (motion.ghost) { root.classList.remove('is-leaving'); root.inert = false; root.style.removeProperty('display'); if (!root.getAttribute('style')) root.removeAttribute('style'); }
  return was;
}

function begin(root, way, kind, { was = null, ghost = false, shade = null, steps = KINDS[kind][way], done = null } = {}) {
  const { runs, end } = play(root, way, steps, was), motion = { way, kind, runs, ghost, shade, done, since: performance.now() }; moving.set(root, motion);
  const over = () => { if (moving.get(root) !== motion) return; stop(root); motion.done?.(); };
  Promise.all(runs.map(({ animation }) => animation.finished)).then(over, () => {});
  // What is put on it while it is opening (an answer from a server, a list that had to be fetched) keeps to the order too.
  if (way === 'in' && !was?.size && !calm()) {
    motion.watch = new MutationObserver((list) => {
      const fresh = list.flatMap(({ addedNodes }) => [...addedNodes]).filter((node) => node.nodeType === 1 && node.isConnected); if (!fresh.length) return;
      runs.push(...play(root, way, steps, null, (el) => fresh.some((node) => node.contains(el)) && !el.getAnimations().length, performance.now() - motion.since).runs);
    });
    motion.watch.observe(root, { childList: true, subtree: true });
  }
  // (a tab out of sight finishes no animation; one held still on purpose, for a picture of it, is left alone)
  const late = () => { if (moving.get(root) !== motion) return; if (runs.some(({ animation }) => animation.playState === 'paused')) motion.timer = setTimeout(late, 500); else over(); };
  motion.timer = setTimeout(late, end + 250); return motion;
}

const unders = (kind) => (KINDS[kind].whole ? Object.keys(UNDER).map((id) => document.getElementById(id)).filter((el) => el && !el.classList.contains('hidden')) : []);
// What makes way for a page: its words go at once, and what darkens the world behind it only
// when the page has its own up, so that it does not grow light in between.
function yieldTo(root, el) {
  const kind = UNDER[el.id], was = stop(el); if (getComputedStyle(el).visibility !== 'hidden') return;
  const steps = KINDS[kind].out.map(([of, after, lasts, where, more]) => (more?.veil ? [of, 150, 100, where, more] : [of, after, lasts, where, more]));
  begin(el, 'out', kind, { was, steps, shade: el.animate({ visibility: ['visible', 'visible'] }, { duration: 1000, fill: 'both' }) });
}
function comeBack(el) {
  const kind = UNDER[el.id], was = stop(el); if (getComputedStyle(el).visibility === 'hidden') return;
  begin(el, 'in', kind, { was, steps: KINDS[kind].in.map(([of, after, lasts, where, more]) => (more?.veil ? [of, 0, 40, where, more] : [of, after + 30, lasts, where, more])) });
}

const shown = (root) => (root.tagName === 'DIALOG' ? root.open : !root.classList.contains('hidden'));

/** Opens it, and returns whether it was closed before. What is to be on it from the start is put there first. */
export function openPanel(root, { kind = 'page' } = {}) {
  if (!root || shown(root)) return false;
  const dialog = root.tagName === 'DIALOG', show = () => (dialog ? root.showModal() : root.classList.remove('hidden')); if (!root.animate || !KINDS[kind]) { show(); return true; }
  const was = stop(root); show(); begin(root, 'in', kind, { was });
  for (const el of unders(kind)) if (el !== root) yieldTo(root, el);
  return true;
}

/** Closes it at once; `done` when the last of it has gone from the picture. */
export function closePanel(root, { kind = 'page', done = null } = {}) {
  if (!root) return false;
  if (!shown(root)) { const motion = moving.get(root); if (motion?.ghost) motion.done = done ?? motion.done; else done?.(); return false; }
  const dialog = root.tagName === 'DIALOG', hide = () => (dialog ? root.close() : root.classList.add('hidden')), display = root.animate && KINDS[kind] ? getComputedStyle(root).display : 'none';
  if (display === 'none') { hide(); done?.(); return true; }
  const was = stop(root); if (root.contains(document.activeElement)) document.activeElement.blur();
  root.style.setProperty('display', display, 'important'); root.classList.add('is-leaving'); root.inert = true; hide();
  begin(root, 'out', kind, { was, ghost: true, done });
  // (after whoever closed it has put the focus back: the row it is on comes first)
  const below = unders(kind).filter((el) => el !== root); if (below.length) queueMicrotask(() => { for (const el of below) if (!el.classList.contains('hidden')) comeBack(el); });
  return true;
}

/** The last of everything that is closing, now: before a page is built anew in another language, say. */
export function settlePanels() { for (const [root, motion] of [...moving]) if (motion.ghost || UNDER[root.id]) { stop(root); motion.done?.(); } }
onLanguageChange(settlePanels);

/** Something else has been put on a page that is open: it comes in where it stands, from the side one went to
 *  (`by` -1 or 1), or from below. `of`: which parts of the box, one after the other; '&' for the box as a whole.
 *  `soft`: words beside a list, which change as often as another row of it is lit. `old`: what was there before, if
 *  the caller has left it in its place: it goes as the new one comes, and is taken out. */
export function turnPage(box, { of = '& > *', by = 0, soft = false, each = soft ? 0 : 14, most = 9, old = null } = {}) {
  if (!box?.animate || !box.isConnected) { old?.remove(); return; }
  if (old) { const away = () => old.remove(); old.animate([{}, by && !calm() ? from(-10 * by) : GONE], { duration: 120, easing: EVEN, fill: 'both' }).finished.then(away, away); }
  let wait = 0; for (const [root, { way, kind, since }] of moving) if (way === 'in' && root.contains(box)) wait = Math.max(wait, (KINDS[kind].content ?? 0) - (performance.now() - since));
  const still = calm(), there = soft ? { opacity: .3, ...(!still && { translate: '0px 3px' }) } : still ? GONE : by ? from(18 * by) : from(0, 8);
  parts(box, of).filter(({ el }) => inSight(el)).forEach(({ el }, n) => { for (const a of el.getAnimations()) if (a.id === 'turn') a.cancel(); el.animate([moved(el, '', there), {}], { id: 'turn', duration: still ? 80 : soft ? 130 : 170, delay: still ? 0 : wait + Math.min(n, most) * each, easing: IN, fill: 'backwards' }); });
}
