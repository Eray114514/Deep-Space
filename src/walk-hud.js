// On foot. The country is said once, in the lower left, when it is news. Below
// it stands one small line that never goes: the keys that bring the rover and
// the ship, each beside its own shape. Where the two of them are is marked in
// the picture, and what the gun has left stands in the lower right while one
// is out. The sights and the suit's shield are src/surface/combat-hud.js.
import { formatPrompt } from './key-glyphs.js';
import { HudCaptions } from './hud-captions.js';
import { distanceFigure } from './hud-readings.js';
import { t } from './i18n/index.js';

// Taken from the game's own models by tools/hud-shapes.mjs. The guns share one
// scale, 480 px a metre.
const SHAPES = 'assets/ui/shapes/';
const SIZE = { ship: [361, 75], rover: [286, 131],
  guns: [[424, 164], [383, 150], [443, 161], [338, 179], [488, 118], [118, 95]] };
const GUN_SCALE = 148 / 480, CHOSEN = 1.32;

const f = (v, n = 2) => v.toFixed(n);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---- when the country is news --------------------------------------------------

const SAY = 7, FIRST = 1.4, GAP = 50, STAY = 5, WEATHER_STAY = 9, FORGET = 300, DAWN = .7;

/**
 * Decides when to say where the walker is: on stepping out, in a new country,
 * when it starts or stops to rain, when the sun comes up or goes down. In
 * between it says nothing at all.
 */
export class PlaceTeller {
  constructor() {
    this.time = 0;
    this.met = new Map();       // country → when it was last underfoot
    this.told = null;           // what the walker has been told
    this.from = Infinity;       // speaking since
    this.last = -Infinity;
    this.trial = { key: '', since: 0 };
    this.dawn = null;
  }

  /** Just stepped out. */
  begin() { this.told = null; this.from = Infinity; this.start = this.time; this.dawn = null; }

  /** `place` from groundPlace; `hold` while there is something more pressing to look at. */
  update(dt, place, hold = false) {
    const now = this.time += dt;
    if (!place) return null;
    const { hour, rise, set } = place.mid.line, day = hour > rise && hour < set;
    const state = { land: place.key + place.name, name: place.name, air: place.air, day };
    this.start ??= now;
    let news = false;
    if (!this.told) news = now - this.start >= FIRST;
    else {
      const key = `${state.land}|${state.air}|${day}`, { told } = this;
      if (this.trial.key !== key) this.trial = { key, since: now };
      const kept = now - this.trial.since;
      if (told.land !== state.land && kept >= STAY) {
        if (now - (this.met.get(state.land) ?? -Infinity) < FORGET) told.land = state.land, told.name = state.name;
        else news = true;
      }
      if (told.air !== state.air && kept >= WEATHER_STAY) news = true;
      if (told.day !== day) {
        // Hours that were jumped over are not a sunrise.
        if (Math.abs(hour - (day ? rise : set)) < DAWN) news = true;
        else told.day = day;
      }
    }
    if (news && !hold && now - this.last >= (this.told ? GAP : 0)) {
      this.dawn = this.told && this.told.day !== day ? (day ? 'sunrise' : 'sunset') : null;
      this.told = state;
      this.from = this.last = now;
    }
    // Ground only crossed on the way has not been met.
    if (this.told?.land === state.land) this.met.set(state.land, now);
    if (hold) this.from = Math.min(this.from, now - SAY);
    if (now - this.from >= SAY || now < this.from) return null;
    // It keeps the name it began with; the figures stay live.
    const { mid } = place, sky = this.dawn ? t('sky.' + this.dawn) : mid.eyebrow[1];
    return { ...mid, name: this.told.name, eyebrow: [mid.eyebrow[0], sky].filter(Boolean), size: 'mid', key: 'walk:' + this.from };
  }
}

// ---- how loudly the two calls are shown ------------------------------------------

const WORDS = 9, AFAR = 300, DEEP = 70;

/**
 * The line of calls: `states` is { wrist, rover, lift, ship, lamp, gun }, each null or { say, key,
 * far }. A key and a shape are always there; the words beside them come when
 * the call first becomes useful, again each time the ship has been left twice as
 * far behind, and stay until it has been used once.
 */
export class CallTeller {
  constructor(used = new Set(), keep = () => {}) {
    this.time = 0;
    this.used = used;
    this.keep = keep;
    this.until = {};
    this.last = {};
    this.afar = AFAR;
    this.deep = DEEP;
  }

  begin() { this.last = {}; this.until = {}; this.afar = AFAR; }

  use(id) {
    if (this.used.has(id)) return;
    this.used.add(id);
    this.keep(this.used);
  }

  update(dt, states) {
    const now = this.time += dt, out = {};
    const far = states.ship?.far ?? 0;
    if (far > this.afar) {
      this.afar = far * 2;
      for (const id of ['ship', 'rover']) if (states[id]) this.until[id] = now + WORDS;
    }
    // The way up again is worth a word once there is a hill to go up.
    const deep = states.lift?.far ?? 0;
    if (!states.lift || deep < DEEP / 2) this.deep = DEEP;
    else if (deep > this.deep) { this.deep = deep * 2; this.until.lift = now + WORDS; }
    for (const [id, state] of Object.entries(states)) {
      if (state?.say !== this.last[id]) {
        this.last[id] = state?.say;
        this.until[id] = now + WORDS;
      }
      if (!state) continue;
      if (state.coming) this.use(id);
      const fresh = now < this.until[id];
      // Without a key the words are all there is to say.
      if (!state.key && !state.coming && !fresh) continue;
      out[id] = { ...state, loud: fresh || !!state.coming || !this.used.has(id) };
    }
    return out;
  }
}

// ---- drawing -------------------------------------------------------------------

const arrow = (turn, k) => `<path transform="rotate(${turn}) scale(${k})" d="M-5 -4.8L6 0L-5 4.8L-2.4 0Z" fill="#fff8e6" stroke="rgba(0,8,12,.5)" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke"/>`;
const shape = (name, [w, h], width, cls = '') => `<img class="${cls}" src="${SHAPES}${name}.webp" width="${f(width, 1)}" height="${f(width * h / w, 1)}" alt="" draggable="false">`;
const figure = d => { const { value, unit } = distanceFigure(d); return `${value}<i>${unit}</i>`; };

// A magazine from the side, one leaf a round, the last one in at the top: what
// is spent goes dark. Shells stand in a straight tube.
const WIDE = 23;
function magazine(size) {
  const pitch = Math.min(150 / size, 8.6), tall = pitch * size, thick = Math.min(pitch * .62, 4.6);
  const lean = size <= 10 ? 0 : 13 * tall / 150, h = thick / 2;
  const body = k => `M${f(.4 - k)} 0C${f(2 - k)} ${f(-h * .8 - k)} 4.2 ${f(-h - k)} 6.4 ${f(-h - k)}H${f(WIDE + k)}V${f(h + k)}H6.4C4.2 ${f(h + k)} ${f(2 - k)} ${f(h * .8 + k)} ${f(.4 - k)} 0Z`;
  let rounds = '';
  for (let i = 0; i < size; i++) {
    const u = 1 - (i + .5) / size;
    rounds += `<g transform="translate(${f(-lean * u * u)} ${f(u * tall)}) rotate(${f(Math.atan(2 * lean * u / tall) * 180 / Math.PI)})"><path class="u" d="${body(.8)}"/><path d="${body(0)}"/></g>`;
  }
  return `<svg width="${WIDE}" height="${f(tall)}" viewBox="0 0 ${WIDE} ${f(tall)}">${rounds}</svg>`;
}
const FRAG = `<svg width="17" height="23" viewBox="0 0 17 23"><g fill="none" stroke="rgba(0,8,12,.42)" stroke-width="3.4" stroke-linejoin="round"><ellipse cx="7.4" cy="15" rx="5" ry="6.4"/><path d="M5.2 6.6h4.4M4.8 3.2h6.4c2.4.6 3.4 2.6 3.7 6.6"/></g>
  <ellipse cx="7.4" cy="15" rx="5.2" ry="6.6" fill="currentColor"/><path d="M5.3 5.2h4.2v2.6H5.3z" fill="currentColor"/><path d="M4.6 3.1h6.3c2.5.5 3.7 2.8 4 7.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M2.6 13h9.6M2.6 17h9.6" stroke="rgba(6,14,18,.55)"/></svg>`;

// A silhouette, as its neighbours are: a band for the wrist, and the mark of a map on it.
const WRIST = '<svg class="wh-wrist" width="28" height="34" viewBox="0 0 30 36"><g fill="currentColor"><path d="M9.4 1h11.2l1.3 5.8H8.1zM8.1 29.2h13.8L20.6 35H9.4z"/><path fill-rule="evenodd" d="M6.2 8.4h17.6l3.2 3.2v12.8l-3.2 3.2H6.2L3 24.4V11.6zM15 11a5 5 0 0 0-5 5c0 3.3 3 5.6 5 9 2-3.4 5-5.7 5-9a5 5 0 0 0-5-5z"/><circle cx="15" cy="16" r="1.9"/></g></svg>';
// The hoist, and somebody on a board at the end of its line.
const LIFT = '<svg class="wh-wrist" width="40" height="34" viewBox="0 0 44 37"><g fill="currentColor"><path d="M1.6 5.4L3.4 2.4h8.2l2 1.7h16.8l2-1.7h8.2l1.8 3-1 3.4-1.6 1.4h-9.2L29.8 8.300H14.200L13.400 10.200H4.200L2.600 8.800z"/><path d="M21.400 8h1.200v7.400h-1.200z"/><circle cx="22" cy="17.300" r="2.300"/><path d="M19.300 20.300h5.400l1.500 5.600-1.900 6.300h-2l.2-5.200h-1l.2 5.200h-2l-1.900-6.300z"/><path d="M10.300 32.100l1.300.9h20.800l1.300-.9 1.300.9-1.900 2.500H10.900L9 33z"/></g></svg>';
// A helmet seen from the side, its lamp, and what that throws.
const LAMP = '<svg class="wh-wrist" width="34" height="25" viewBox="0 0 34 25"><g fill="currentColor"><path fill-rule="evenodd" d="M9.6 4.600C5 4.600 2 7.800 2 12.200V18.800C2 21.400 3.600 23 6 23H12.200C15.400 23 17.400 21.200 17.400 18.200V12.200C17.400 7.600 14.400 4.600 9.600 4.600zM10.200 11.400H17.400V17H12C10.900 17 10.200 16.300 10.200 15.200z"/><path d="M12.400 3.600L17.800 1.200L19.300 4.600L14.800 6.700z"/><path d="M20.200 .800L32.600 0V11.600L21.800 4.700z" opacity=".5"/></g></svg>';
const GOAL = '<svg class="wm-goal" width="15" height="15" viewBox="0 0 15 15"><path d="M7.5 1.4l6.1 6.1-6.1 6.1-6.1-6.1z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7.5" cy="7.5" r="1.7" fill="currentColor"/></svg>';
// The two blades of a gate, and who goes through.
const RACE = '<svg class="wh-wrist" width="36" height="32" viewBox="0 0 36 32"><g fill="currentColor"><path d="M10.600 1C4.600 6.200 1.600 12.600 1.800 19.400c.1 4 1.500 7.800 4 11.200h4.600C7.600 26.600 6.400 22.600 6.400 18.400 6.400 12.400 7.900 6.600 10.600 1zM25.400 1c6 5.200 9 11.600 8.800 18.400-.1 4-1.500 7.800-4 11.200h-4.600c2.800-4 4-8 4-12.200 0-6-1.500-11.800-4.200-17.400z"/><circle cx="19.200" cy="9.400" r="2.500"/><path d="M15.600 12.600l4.600.2 2.400 4.200 2.800 1.200-.7 1.500-3.700-1.200-1.200-1.800-1.100 3 2.700 3-.7 4.700h-1.900l.3-3.900-3.700-3.300 1.300-4.700-2.700 1.900-.9 2.900-1.600-.5.9-3.700z"/><path d="M10.600 27.200l14.600 2.600-.3 1.500-14.600-2.600z"/></g></svg>';
const CALL = { race: RACE, wrist: WRIST, rover: shape('rover', SIZE.rover, 42), lift: LIFT, ship: shape('ship', SIZE.ship, 74), lamp: LAMP, gun: shape('gun-1', SIZE.guns[0], 66) };
const PICK_TIME = 1.7;
const USED = 'deepspace.called.v1';

function remembered() {
  try { return new Set(JSON.parse(localStorage.getItem(USED)) || []); } catch { return new Set(); }
}
function remember(used) {
  try { localStorage.setItem(USED, JSON.stringify([...used])); } catch { /* private mode */ }
}

const html = markup => { const box = document.createElement('div'); box.innerHTML = markup; return box.firstElementChild; };
/** Write only what changed: the browser lays out again for every write. */
function put(node, slot, value) {
  if (node[slot] === value) return false;
  node[slot] = value;
  return true;
}

export class WalkHud {
  constructor(host = document.getElementById('walk-hud'), { used = remembered(), keep = remember } = {}) {
    this.host = host;
    this.teller = new PlaceTeller();
    this.calls = new CallTeller(used, keep);
    this.captions = new HudCaptions(host);
    this.up = false;
    this.marks = {};
    this.gun = { index: -1, size: 0, picked: 0 };
    host.insertAdjacentHTML('beforeend', '<div class="wh-fall wh-fall-l"></div><div class="wh-fall wh-fall-r"></div><div class="wh-pick-fall"></div><div class="wh-marks"></div><div class="wh-calls wh-l"></div><div class="wh-calls wh-r"></div>');
    this.field = host.querySelector('.wh-marks');
    this.falls = { l: host.querySelector('.wh-fall-l'), r: host.querySelector('.wh-fall-r') };
    this.items = {};
    for (const [id, side] of [['wrist', 'l'], ['rover', 'l'], ['lift', 'l'], ['race', 'l'], ['ship', 'l'], ['lamp', 'l'], ['gun', 'r']]) {
      const node = html(`<div class="wh-call is-off" data-call="${id}"><span class="wh-key"></span>${CALL[id]}<span class="wh-word"><span></span></span></div>`);
      host.querySelector('.wh-' + side).append(node);
      this.items[id] = { node, key: node.querySelector('.wh-key'), word: node.querySelector('.wh-word > span') };
    }
    for (const [id, width] of [['ship', 52], ['rover', 30], ['goal', 0]]) {
      const icon = width ? shape(id, SIZE[id], width) : GOAL;
      const pin = html(`<div class="wm wm-pin"><svg width="1" height="1"><defs><linearGradient id="wm-${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="-28" y2="0"><stop stop-color="#fff8e6" stop-opacity=".95"/><stop offset="1" stop-color="#fff8e6" stop-opacity="0"/></linearGradient></defs><rect x="-1.4" y="-28" width="2.8" height="24" fill="rgba(0,8,12,.2)"/><rect x="-.6" y="-28" width="1.2" height="28" fill="url(#wm-${id})"/><g transform="translate(0 -37)">${arrow(90, 1.12)}</g></svg><div class="wm-text">${icon}<span></span></div><div class="wm-act"></div></div>`);
      const side = html(`<div class="wm wm-side"><div class="wm-fall"></div><div class="wm-row"><svg width="46" height="14" viewBox="0 -7 46 14"><defs><linearGradient id="ws-${id}" gradientUnits="userSpaceOnUse" x1="0" x2="30"><stop stop-color="#fff8e6" stop-opacity="0"/><stop offset="1" stop-color="#fff8e6" stop-opacity=".95"/></linearGradient></defs><rect y="-.6" width="30" height="1.2" fill="url(#ws-${id})"/><g transform="translate(38 0)">${arrow(0, 1.2)}</g></svg><div class="wm-text">${icon}<span></span></div></div></div>`);
      this.field.append(pin, side);
      this.marks[id] = { pin, side, at: '', texts: [...pin.querySelectorAll('.wm-text span'), ...side.querySelectorAll('.wm-text span')], act: pin.querySelector('.wm-act') };
    }
    this.weapon = html('<section class="wg"><div class="wg-text"><div class="wg-count"></div><div class="wg-frags"></div></div><div class="wg-magazine"></div></section>');
    this.pick = html(`<section class="ws">${SIZE.guns.map((size, i) => `<div><span></span>${shape('gun-' + (i + 1), size, size[0] * GUN_SCALE)}<b>${i + 1}</b></div>`).join('')}</section>`);
    host.append(this.weapon, this.pick);
    this.pickFall = host.querySelector('.wh-pick-fall');
  }

  /** The key glyphs or the language changed. */
  redraw() {
    this.captions.redraw();
    for (const { key, word } of Object.values(this.items)) key.html = word.html = null;
    for (const { act } of Object.values(this.marks)) act.html = null;
    this.weapon.frags = null;
  }

  /**
   * Every frame; null when nobody is on foot.
   *   place   groundPlace of the ground underfoot
   *   light   0..1, how bright it is behind the corners
   *   hold    nothing about the country now
   *   calls   { wrist, rover, lift, ship, lamp, gun }, see CallTeller
   *   marks   { ship, rover, goal }: null or { eye: camera space, distance, act }
   *   lens    the two scales of the projection
   *   gun     null or { index, names, ammo, size, load, frags, maxFrags, key }
   */
  update(dt, view) {
    if (!view) {
      if (this.up) {
        this.up = false;
        this.captions.put('l', null);
        this.captions.put('r', null);
        this.host.classList.remove('is-up');
      }
      return;
    }
    if (!this.up) {
      this.up = true;
      this.host.classList.add('is-up');
      this.teller.begin();
      this.calls.begin();
      this.gun.index = -1;
    }
    this.host.style.setProperty('--hc-fall', (.32 + .36 * view.light).toFixed(2));
    this.wait = (this.wait ?? 0) - dt;
    this.elapsed = (this.elapsed ?? 0) + dt;
    if (this.wait <= 0) {
      this.captions.put('l', this.teller.update(this.elapsed, view.place, view.hold));
      this.drawCalls(this.calls.update(this.elapsed, view.calls));
      this.wait = .2;
      this.elapsed = 0;
    }
    this.drawMarks(view);
    this.drawGun(dt, view.gun);
  }

  drawCalls(calls) {
    for (const [id, { node, key, word }] of Object.entries(this.items)) {
      const call = calls[id];
      node.classList.toggle('is-off', !call);
      if (!call) continue;
      node.classList.toggle('is-loud', call.loud);
      node.classList.toggle('is-coming', !!call.coming);
      node.classList.toggle('is-keyless', !call.key);
      // The key goes on standing while the item fades.
      if (call.key && put(key, 'html', call.key)) key.innerHTML = formatPrompt(`[${call.key}]`);
      if (put(word, 'html', call.say)) word.textContent = call.say;
    }
    // Under a caption the corner is dark already.
    this.falls.l.classList.toggle('is-on', !!(calls.wrist || calls.rover || calls.lift || calls.race || calls.ship) && !this.captions.sides.l);
    this.falls.r.classList.toggle('is-on', !!calls.gun);
  }

  drawMarks({ marks, lens }) {
    const w = innerWidth, h = innerHeight, taken = { l: 0, r: 0 };
    let first = null;
    for (const id of ['ship', 'rover', 'goal']) {
      const mark = this.marks[id], now = marks[id];
      let at = '';
      if (now) {
        const { x, y, z } = now.eye, flat = Math.hypot(x, z) || 1;
        const nx = -x * lens[0] / z, limit = mark.at === 'pin' ? .94 : .86;
        if (z < 0 && Math.abs(nx) < limit) {
          at = 'pin';
          const px = (nx * .5 + .5) * w;
          let py = clamp((.5 + y * lens[1] / z * .5) * h, h * .16, h * .78);
          // Two of them in one place: the second one stands above the first.
          if (first && Math.abs(first[0] - px) < 150 && Math.abs(first[1] - py) < 62) py = first[1] - 62;
          first ??= [px, py];
          mark.pin.style.transform = `translate3d(${f(px, 1)}px, ${f(py, 1)}px, 0)`;
          const near = mark.looked ? .2 : .11, looked = Math.abs(nx) < near && Math.abs(py / h - .5) < near * 1.6;
          mark.looked = looked;
          const act = looked && now.act || '';
          mark.pin.classList.toggle('is-looked', !!act);
          if (act && put(mark.act, 'html', act)) mark.act.innerHTML = formatPrompt(act);
        } else {
          // Straight behind, left and right are the same: stay on the side it was.
          at = Math.abs(x) / flat < .12 && (mark.at === 'l' || mark.at === 'r') ? mark.at : x < 0 ? 'l' : 'r';
          mark.side.classList.toggle('is-left', at === 'l');
          mark.side.style.top = `calc(46% + ${taken[at]++ * 44}px * var(--hc-scale))`;
        }
        // A figure that ticks with every step is only noise.
        const d = now.distance, step = d < 100 ? 1 : d < 1000 ? 5 : 100, text = figure(Math.round(d / step) * step);
        if (put(mark, 'figure', text)) for (const node of mark.texts) node.innerHTML = text;
      }
      if (mark.at !== at) {
        mark.at = at;
        mark.pin.classList.toggle('is-on', at === 'pin');
        mark.side.classList.toggle('is-on', at === 'l' || at === 'r');
      }
    }
  }

  drawGun(dt, gun) {
    const { weapon, pick } = this, now = this.gun;
    weapon.classList.toggle('is-on', !!gun);
    this.host.querySelector('.hc-fall-r').classList.toggle('is-on', !!gun);
    if (gun) {
      if (gun.index !== now.index) {
        if (now.index >= 0) now.picked = PICK_TIME;
        now.index = gun.index;
        [...pick.children].forEach((row, i) => {
          const on = i === gun.index, k = on ? GUN_SCALE * CHOSEN : GUN_SCALE, [w, h] = SIZE.guns[i], image = row.querySelector('img');
          row.classList.toggle('on', on);
          row.firstElementChild.textContent = on ? gun.names[i] : '';
          image.width = w * k;
          image.height = h * k;
        });
      }
      if (gun.size !== now.size) {
        now.size = gun.size;
        now.lit = null;
        weapon.querySelector('.wg-magazine').innerHTML = magazine(gun.size);
      }
      const low = gun.ammo <= gun.size * .25, full = Math.max(gun.ammo, Math.round((gun.load ?? 0) * gun.size));
      const lit = `${gun.ammo}/${full}/${low}`;
      if (now.lit !== lit) {
        now.lit = lit;
        weapon.classList.toggle('is-low', low);
        weapon.querySelector('.wg-count').textContent = gun.ammo;
        weapon.querySelectorAll('.wg-magazine g').forEach((round, i) => { round.setAttribute('class', i < gun.ammo ? 'in' : i < full ? 'new' : ''); });
      }
      if (put(weapon, 'frags', `${gun.frags}/${gun.maxFrags}/${gun.key}`)) {
        weapon.querySelector('.wg-frags').innerHTML = (gun.key ? formatPrompt(`[${gun.key}]`) : '')
          + Array.from({ length: gun.maxFrags }, (_, i) => FRAG.replace('<svg', `<svg class="${i < gun.frags ? '' : 'spent'}"`)).join('');
      }
    } else now.picked = 0;
    now.picked = Math.max(0, now.picked - dt);
    pick.classList.toggle('is-on', now.picked > 0);
    this.pickFall.classList.toggle('is-on', now.picked > 0);
  }
}
