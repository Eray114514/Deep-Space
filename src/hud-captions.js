// The two lower corners of the flight HUD. Left: where the ship is. Right:
// where it is going, or the ground it is about to stand on. Neither is a
// panel; each speaks up when there is something new, then shrinks to one line.
// What they say is written in hud-readings.js.
import { formatPrompt } from './key-glyphs.js';

// Side elevation of the ship, drawn by tools/ship-lineart.mjs: 24 px a metre,
// `stern` metres behind the ship's origin at its left edge, `top` above it.
const SHIP = { src: 'assets/ui/ship-side.webp', px: 969 / 40.4, w: 969, h: 208, stern: 19.4, top: 6.3 };
/** Metres of ground shown to either side of the ship. */
export const GROUND_SPAN = 34;

const f = (v, n = 1) => v.toFixed(n);
const svg = (w, h, body) => `<svg class="hc-line" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

// The line under a place is the day there: midnight to midnight, the daylight
// drawn in, warm where the sun rises and sets, and the sun where it stands now.
function dayLine({ hour, rise, set }, w, id) {
  const x = h => f(h / 24 * w, 2), s = x(hour), day = hour > rise && hour < set, whole = set - rise > 23.9;
  const warm = !whole && 1 - Math.min(Math.abs(hour - rise), Math.abs(hour - set)) / 1.6 > .3;
  const edge = whole ? '#f3eee0' : '#eeb57c', out = whole ? 1 : 0;
  return svg(w, 22, `<defs>
    <linearGradient id="${id}d" gradientUnits="userSpaceOnUse" x1="${x(rise)}" x2="${x(set)}" y1="0" y2="0">
      <stop offset="0" stop-color="${whole ? edge : '#e8a566'}" stop-opacity="${out}"/><stop offset=".045" stop-color="${edge}" stop-opacity=".95"/>
      <stop offset=".17" stop-color="#f3eee0"/><stop offset=".83" stop-color="#f3eee0"/>
      <stop offset=".955" stop-color="${edge}" stop-opacity=".95"/><stop offset="1" stop-color="${whole ? edge : '#e8a566'}" stop-opacity="${out}"/>
    </linearGradient>
    <radialGradient id="${id}s"><stop offset="0" stop-color="${warm ? '#ffc48a' : '#fff6df'}" stop-opacity="${day ? .55 : 0}"/><stop offset="1" stop-color="#fff6df" stop-opacity="0"/></radialGradient></defs>
    <path class="hc-under" d="M0 11H${w}"/>
    <path d="M0 11H${w}" stroke="#cfe3e8" stroke-opacity=".42"/>
    <path d="M.5 8v6M${w - .5} 8v6" stroke="#cfe3e8" stroke-opacity=".55"/>
    <rect x="${x(rise)}" y="10" width="${x(set - rise)}" height="2" fill="url(#${id}d)"/>
    <circle cx="${s}" cy="11" r="11" fill="url(#${id}s)"/>
    <circle cx="${s}" cy="11" r="6.4" fill="rgba(4,12,16,.62)"/>
    <circle cx="${s}" cy="11" r="${day ? 4.2 : 3.6}" fill="${day ? warm ? '#ffc98f' : '#fff8e6' : 'none'}" stroke="#dfeaec" stroke-width="${day ? 0 : 1.5}"/>`);
}

// Between the worlds: the star at the left end, a tick for the orbit of every
// planet, and the ship among them. Square root, or the inner ones pile up.
function systemLine({ orbits, at, colour }, w) {
  const far = Math.max(at, ...orbits, 1), x = d => 18 + (w - 26) * Math.sqrt(d / far);
  const ticks = orbits.map(d => `M${f(x(d))} 7.5v7`).join('');
  return svg(w, 22, `<path class="hc-under" d="M14 11H${w}"/>
    <path d="M14 11H${w}" stroke="#cfe3e8" stroke-opacity=".42"/>
    <path d="${ticks}" stroke="#cfe3e8" stroke-opacity=".7"/>
    <circle cx="6" cy="11" r="5" fill="${colour}" stroke="rgba(4,12,16,.5)" stroke-width="2" paint-order="stroke"/>
    <circle cx="${f(x(at))}" cy="11" r="6" fill="rgba(4,12,16,.7)"/>
    <circle cx="${f(x(at))}" cy="11" r="3.6" stroke="#fff8e6" stroke-width="1.6"/>`);
}

// Ahead: this ship on the left, the destination's own diamond on the right.
function routeLine({ progress }, w) {
  const end = w - 9, x = 7 + (end - 23) * progress;
  let ticks = '';
  for (let i = 1; i < 10; i++) {
    const t = 7 + (end - 7) * i / 10;
    if (t > x + 14 && t < end - 14) ticks += `M${f(t)} 9.5v3`;
  }
  return svg(w, 22, `<path class="hc-under" d="M${f(x + 9)} 11H${end - 10}"/>
    <path d="M0 11H${f(Math.max(0, x - 5))}" stroke="#f3eee0" stroke-width="2" stroke-opacity="${progress > 0 ? 1 : 0}"/>
    <path d="M${f(x + 11)} 11H${end - 11}" stroke="#cfe3e8" stroke-opacity=".5"/>
    <path d="${ticks}" stroke="#cfe3e8" stroke-opacity=".6"/>
    <path d="M${f(x - 5)} 6.2L${f(x + 6)} 11L${f(x - 5)} 15.8L${f(x - 2.4)} 11Z" fill="#fff8e6" stroke="rgba(4,12,16,.6)" stroke-width="2.4" paint-order="stroke"/>
    <g transform="translate(${end} 11) rotate(45)"><rect x="-5.6" y="-5.6" width="11.2" height="11.2" fill="rgba(6,12,16,.55)" stroke="#ece8d4" stroke-width="1.5"/><rect x="-2.6" y="-2.6" width="5.2" height="5.2" fill="#9fd4df"/></g>`);
}

// The ground ahead and astern of the ship, and the ship as it would stand on
// it, both to one true scale. `profile` is [metres ahead, height] about the
// ship's origin; `steep` marks the stretches no leg may stand on.
function groundLine({ profile, ship, water, steep }, w, id) {
  // With no ship to stand on it, a slope gets the height it needs, about its middle.
  const k = w / (2 * GROUND_SPAN), [h, base] = ship ? [88, 62] : [116, 58];
  const X = m => f((m + GROUND_SPAN) * k), Y = v => f(base - v * k, 2);
  // Midpoint curves: the samples are metres apart, the ground is not a polyline.
  const curve = points => {
    let d = `M${X(points[0][0])} ${Y(points[0][1])}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b] = [points[i], points[i + 1]];
      d += `Q${X(a[0])} ${Y(a[1])} ${X((a[0] + b[0]) / 2)} ${Y((a[1] + b[1]) / 2)}`;
    }
    return d + `L${X(points.at(-1)[0])} ${Y(points.at(-1)[1])}`;
  };
  const line = curve(profile);
  const amber = (steep || []).map(([a, b]) => `M${X(a[0])} ${Y(a[1])}L${X(b[0])} ${Y(b[1])}`).join('');
  const picture = clip => `<image href="${SHIP.src}" x="${f(-SHIP.stern * k, 2)}" y="${f(-SHIP.top * k, 2)}" width="${f(SHIP.w / SHIP.px * k, 2)}" height="${f(SHIP.h / SHIP.px * k, 2)}" ${clip}/>`;
  const hull = ship ? `<g class="hc-ship" style="transform: translate(${X(0)}px, ${Y(ship.height)}px) rotate(${f(-ship.pitch * 180 / Math.PI, 2)}deg)">${picture('')}</g>` : '';
  return svg(w, h, `<defs>
    <linearGradient id="${id}h"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".16" stop-color="#fff"/><stop offset=".84" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="${id}v" x2="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset=".12" stop-color="#000" stop-opacity="0"/><stop offset=".86" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000"/></linearGradient>
    <linearGradient id="${id}f" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${base - 8}" y2="${h}"><stop offset="0" stop-color="${water ? '#8fcfe0' : '#cfe3e8'}" stop-opacity="${water ? .42 : .3}"/><stop offset="1" stop-color="#cfe3e8" stop-opacity="0"/></linearGradient>
    <mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="url(#${id}h)"/><rect width="${w}" height="${h}" fill="url(#${id}v)"/></mask></defs>
    ${water ? hull : ''}
    <g class="hc-ground" mask="url(#${id}m)">
      <path d="${line}V${h + 40}H0Z" fill="url(#${id}f)"/><path class="hc-under" d="${line}"/>
      <path d="${line}" stroke="${water ? '#a9dfe6' : '#e2eef0'}" stroke-width="1.3"/>
      <path d="${amber}" stroke="#ffb677" stroke-width="2.2" stroke-linecap="round"/>
    </g>
    ${water ? '' : hull}`);
}

const LINES = { day: dayLine, system: systemLine, route: routeLine, ground: groundLine };
const ZH = /[\u4e00-\u9fff]/;
const WIDTH = { open: 380, mid: 330, rest: 264 }, TYPE = { open: 48, mid: 31, rest: 22 };
const spaced = text => [...text].reduce((n, c) => n + (ZH.test(c) ? 1.1 : .66), 0);

/** A reading beside the name: { before, value, unit }. */
const figureHtml = ({ before, value, unit } = {}) =>
  (before ? `<u>${before}</u>` : '') + (value ?? '') + (unit ? `<i>${unit}</i>` : '');
/** One fact: { value, unit, label, before }, the label below or the word before it. */
const factHtml = ({ value, unit = '', label, before }) =>
  `<span>${before ? `<small class="pre">${before}</small>` : ''}<b${ZH.test(value) ? ' class="zh"' : ''}>${value}<i>${unit}</i></b>${label ? `<small>${label}</small>` : ''}</span>`;

/** Wide enough for its name and figure; the line runs the whole width. */
export function captionWidth({ size, name, figure }) {
  const face = TYPE[size], text = figure ? `${figure.before || ''}${figure.value}${figure.unit || ''}` : '';
  return Math.min(480, Math.max(WIDTH[size], Math.round(spaced(name) * face + spaced(text) * face * .55 + 34)));
}

export function captionHtml(c, id = 'hc') {
  const w = captionWidth(c);
  return `${c.eyebrow ? `<div class="hc-eyebrow">${c.eyebrow.join('<i>·</i>')}</div>` : ''}
    <div class="hc-head"><strong>${c.name}</strong><em>${figureHtml(c.figure)}</em></div>
    ${LINES[c.line.kind](c.line, w, id)}
    <div class="hc-facts">${c.facts.map(factHtml).join('')}${c.action ? `<span class="hc-action">${formatPrompt(c.action)}</span>` : ''}</div>`;
}

// Bring one tree to look like another without replacing what is the same, so
// that a number changes without a flicker and the ground slides.
function settle(now, next) {
  if (now.nodeType !== next.nodeType || now.nodeName !== next.nodeName || now.childNodes.length !== next.childNodes.length) {
    return void now.replaceWith(next);
  }
  if (now.nodeType === 3) {
    if (now.data !== next.data) now.data = next.data;
    return;
  }
  for (const { name, value } of [...next.attributes || []]) if (now.getAttribute(name) !== value) now.setAttribute(name, value);
  for (const { name } of [...now.attributes || []]) if (!next.hasAttribute(name)) now.removeAttribute(name);
  const pairs = [...now.childNodes].map((node, i) => [node, next.childNodes[i]]);
  for (const [a, b] of pairs) settle(a, b);
}

const OPEN_TIME = 7.5, MID_TIME = 7, FORGET = 600, NAME_HOLD = 2.5;
const GROUND_WAIT = 1.2, GROUND_HOLD = 1.5;

/**
 * Decides what each corner says and how loudly. Time runs only while the HUD
 * is up. Every reading brings its own captions, one per size it can take:
 *   place  { key, name, open?, mid?, rest }
 *   course { key, mid, rest }
 *   voyage { key, flying, mid }
 *   ground { mid }
 */
export class CaptionDirector {
  constructor() {
    this.time = 0;
    this.met = new Map();      // place key → when it was last here
    this.place = null;         // the place being shown
    this.since = 0;            // since it was announced
    this.rival = null;         // another name for the same ground, on trial
    this.course = null;
    this.courseSince = 0;
    this.pad = null;
    this.padFrom = null;
    this.padTo = -Infinity;
    this.spoken = -Infinity;   // until when someone else has already announced the place
  }

  /** The place has been named in large type elsewhere. */
  introduced() { this.spoken = this.time + 1; }

  update(dt, { place = null, course = null, voyage = null, ground = null } = {}) {
    const now = this.time += dt;
    const right = this.right(now, course, voyage, ground);
    return { left: voyage?.flying ? this.pass() : this.left(now, place, right), right, voyage: !!voyage?.flying };
  }

  // Under way there is no "here". The world left behind is not news on return.
  pass() { this.place = null; return null; }

  left(now, next, right) {
    if (!next) return this.pass();
    const { place } = this;
    if (place?.key !== next.key) {
      const last = this.met.get(next.key);
      const news = now > this.spoken && !(now - last < FORGET);
      this.since = news ? now : -Infinity;
      this.place = next;
      this.rival = null;
    } else if (place.name !== next.name) {
      // A strip of forest or a beach flown over in a second is not a new place.
      if (this.rival?.name !== next.name) this.rival = { name: next.name, since: now };
      if (now - this.rival.since < NAME_HOLD) next = { ...next, name: place.name, rename: place.name };
      this.place = next;
    } else {
      this.rival = null;
      this.place = next;
    }
    this.met.set(next.key, now);
    const loud = next.open ? 'open' : next.mid ? 'mid' : 'rest';
    // One voice at a time: a word on the right makes the left one quiet for good.
    if (right) this.since = -Infinity;
    const size = now - this.since < OPEN_TIME ? loud : 'rest';
    const caption = next[size];
    return { ...caption, size, name: next.rename || caption.name, key: `${next.key}/${size}` };
  }

  right(now, course, voyage, ground) {
    if (voyage) {
      this.course = voyage.key;
      this.courseSince = -Infinity;
      return { ...voyage.mid, size: 'mid', key: `voyage:${voyage.key}` };
    }
    if (course?.key !== this.course) {
      this.course = course?.key ?? null;
      this.courseSince = now;
    }
    const fresh = course && now - this.courseSince < MID_TIME;
    if (ground) {
      this.pad = ground;
      this.padFrom ??= now;
      if (now - this.padFrom >= GROUND_WAIT) this.padTo = now + GROUND_HOLD;
    } else if (now > this.padTo) this.padFrom = null;
    if (!fresh && now <= this.padTo) return { ...this.pad.mid, size: 'mid', key: 'ground' };
    if (!course) return null;
    const size = fresh ? 'mid' : 'rest';
    return { ...course[size], size, key: `course:${course.key}/${size}` };
  }
}

const RATE = .2;

export class HudCaptions {
  constructor(host = document.getElementById('hud-captions')) {
    this.host = host;
    this.director = new CaptionDirector();
    this.sides = { l: null, r: null };
    this.visible = false;       // the HUD is up at all
    this.live = false;          // and it is the view from outside
    this.wait = 0;
    this.quiet = 0;
    this.count = 0;
    for (const side of ['l', 'r']) host?.insertAdjacentHTML('beforeend', `<div class="hc-fall hc-fall-${side}"></div>`);
  }

  /** Call every frame; true when it is time to bring new readings. */
  due(dt, live) {
    if (this.live !== live) {
      this.live = live;
      this.wait = 0;
      if (!live) this.show({ left: null, right: null, voyage: false });
    }
    if (!live || !this.visible) return false;
    this.wait -= dt;
    this.elapsed = (this.elapsed || 0) + dt;
    if (this.wait > 0) return false;
    this.wait = RATE;
    return true;
  }

  /** A large title is up: say nothing for that long, and do not repeat it. */
  hush(seconds) {
    this.quiet = performance.now() + seconds * 1000;
    this.director.introduced();
    this.wait = 0;
  }

  /** `light`: 0..1, how bright the picture is behind the corners. */
  update(readings, light = .5) {
    const dt = this.elapsed || 0;
    this.elapsed = 0;
    this.light = light;
    this.host?.style.setProperty('--hc-fall', (.32 + .36 * light).toFixed(2));
    const shown = this.director.update(dt, readings);
    if (performance.now() < this.quiet) shown.left = null;
    this.show(shown);
  }

  show({ left, right, voyage }) {
    document.body.classList.toggle('on-voyage', voyage);
    this.put('l', left);
    this.put('r', right);
  }

  /** The key glyphs changed. */
  redraw() {
    for (const side of ['l', 'r']) {
      const at = this.sides[side];
      if (at) { at.html = ''; this.put(side, at.caption); }
    }
  }

  put(side, caption) {
    const { host } = this, old = this.sides[side];
    if (!host) return;
    if (old && old.key === caption?.key) {
      const html = captionHtml(caption, old.id);
      old.caption = caption;
      if (html === old.html) return;
      old.html = html;
      const next = document.createElement('div');
      next.innerHTML = html;
      old.node.style.width = captionWidth(caption) + 'px';
      const parts = [...next.childNodes];
      if (parts.length === old.node.childNodes.length) [...old.node.childNodes].forEach((node, i) => settle(node, parts[i]));
      else old.node.replaceChildren(...parts);
      return;
    }
    if (old) {
      old.node.classList.add('is-leaving');
      setTimeout(() => old.node.remove(), 320);
    }
    host.querySelector('.hc-fall-' + side)?.classList.toggle('is-on', !!caption);
    this.sides[side] = null;
    if (!caption) return;
    const id = 'hc' + ++this.count, node = document.createElement('section'), html = captionHtml(caption, id);
    node.className = `hc hc-${side} is-${caption.size}${old ? ' is-next' : ''}`;
    node.style.width = captionWidth(caption) + 'px';
    node.innerHTML = html;
    host.append(node);
    this.sides[side] = { key: caption.key, node, html, id, caption };
  }
}
