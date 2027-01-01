// What stands in the picture during a race: the place and the time at the top, who is where at
// the side, the next gate where it is, how much gas is left; and at the end how it went.
// It lives inside the walker's HUD, and goes when that goes.
import * as THREE from 'three';
import { onInputDevice, formatPrompt } from '../../key-glyphs.js';
import { t } from '../../i18n/index.js';
import { trickWords } from '../board/run.js';

const { abs, floor, hypot, max, min, round } = Math, clamp = (x, a, b) => min(b, max(a, x));
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _back = new THREE.Quaternion();
/** 1:02.34 */
export function clockOf(s, fine = 2) { const c = round(max(0, s) * 10 ** fine) / 10 ** fine, m = floor(c / 60), rest = (c - m * 60).toFixed(fine); return `${m}:${rest.padStart(fine ? fine + 3 : 2, '0')}`; }
const than = (s, fine = 2) => { const much = abs(s).toFixed(fine); return `${!Number(much) ? '' : s < 0 ? '−' : '+'}${much}`; }, css = (c) => `rgb(${c.map((v) => round(255 * clamp(v, 0, 1) ** (1 / 2.2))).join(' ')})`;
const html = (markup) => { const box = document.createElement('div'); box.innerHTML = markup; return box.firstElementChild; };
const put = (node, value, how = 'textContent') => { if (node.was !== value) { node.was = value; node[how] = value; } };

const METAL = { gold: ['#fff1b8', '#f0b429', '#8a5a0c'], silver: ['#ffffff', '#b9c6d3', '#5c6b7a'], bronze: ['#ffd9b5', '#c9793f', '#6b3413'] };
/** A medal: a rim, a face, and a hill cut into it. */
const medalMark = (kind) => { const [a, b, c] = METAL[kind], id = `rm-${kind}`; return `<svg width="74" height="74" viewBox="0 0 74 74"><defs><linearGradient id="${id}" x1=".15" y1="0" x2=".85" y2="1"><stop stop-color="${a}"/><stop offset=".45" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient><linearGradient id="${id}-f" x1=".9" y1="1" x2=".1" y2="0"><stop stop-color="${a}"/><stop offset=".5" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs>
  <circle cx="37" cy="37" r="35" fill="url(#${id})"/><circle cx="37" cy="37" r="29.5" fill="url(#${id}-f)"/><circle cx="37" cy="37" r="28" fill="url(#${id})"/><path d="M15.500 48.500L30 25l6.500 9.500L42 28l16.500 20.500a28 28 0 0 1-43 0z" fill="${c}" opacity=".62"/><path d="M30 25l6.500 9.500-3 2.200-3.300-2.700-4.700 3.600zM42 28l5.600 7-3.200 1.600-2.700-2.300-2.600 2z" fill="${a}"/></svg>`; };

export class RaceHud {
  constructor(race, host = document.getElementById('walk-hud')) {
    this.race = race; this.root = html(`<section class="rh"><div class="rh-dim"></div>
      <div class="rh-top"><div class="rh-place"><b></b><i></i></div><div class="rh-time"></div><div class="rh-gates"><b></b><i></i></div></div><div class="rh-split"><b></b><span></span></div>
      <div class="rh-list"></div><div class="rh-count"></div><div class="rh-trick"><b></b><span></span></div>
      <div class="rh-gas"><span class="rh-key"></span><div><i></i></div></div>
      <div class="rh-marks"><div class="rh-next"><span></span><svg width="26" height="16" viewBox="0 0 26 16"><path d="M2 2.500L13 13 24 2.500" fill="none" stroke="rgba(0,8,12,.5)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 2.500L13 13 24 2.500" fill="none" stroke="currentColor" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>
      <div class="rh-end"></div></section>`); host.append(this.root);
    const $ = (s) => this.root.querySelector(s); Object.assign(this, { place: $('.rh-place'), time: $('.rh-time'), gates: $('.rh-gates'), split: $('.rh-split'), list: $('.rh-list'), count: $('.rh-count'), trick: $('.rh-trick'), gas: $('.rh-gas'), key: $('.rh-key'), bar: $('.rh-gas i'), marks: $('.rh-marks'), next: $('.rh-next'), end: $('.rh-end') });
    this.until = { split: 0, trick: 0, count: 0 }; this.wait = 0; this.rows = []; this.tags = []; this.seen = 0; this.clock = 0; onInputDevice(() => { this.key.was = null; this.endOf = null; });
  }

  /** The names on the list and over their heads: once for each start. */
  #begins() {
    const { race } = this; this.cast = race.rivals; for (const { node } of this.tags) node.remove(); this.list.replaceChildren();
    const row = (who, colour) => { const node = html('<div class="rh-row"><b></b><i></i><span></span><em></em></div>'); node.querySelector('i').style.background = colour; put(node.querySelector('span'), who); this.list.append(node); return { node, place: node.querySelector('b'), gap: node.querySelector('em') }; };
    this.rows = race.rivals.map((r) => Object.assign(row(r.name, css(r.light ?? [.8, .8, .8])), { r })); this.rows.push(Object.assign(row(t('race.you'), '#fff8e6'), { r: null })); this.rows.at(-1).node.classList.add('is-me');
    this.tags = race.rivals.map((r) => { const node = html(`<div class="rh-tag"><i style="background:${css(r.light ?? [.8, .8, .8])}"></i><span></span></div>`); node.querySelector('span').textContent = r.name; this.marks.append(node); return { node, r }; });
    this.seen = 0; this.endOf = null; this.split.classList.remove('is-on'); this.trick.classList.remove('is-on');
  }

  /** Something that just happened, said for a while. */
  #says(name, first, second = '', how = '', seconds = 2.4) { const node = this[name]; put(node.children[0], first); put(node.children[1], second); node.dataset.how = how; node.classList.remove('is-on'); void node.offsetWidth; node.classList.add('is-on'); this.until[name] = this.clock + seconds; }
  #hears(e) {
    const { race } = this;
    if (e.kind === 'count' || e.kind === 'go') { const { count } = this; count.textContent = e.kind === 'go' ? t('race.go') : e.n; count.classList.remove('is-on', 'is-go'); void count.offsetWidth; count.classList.add('is-on'); count.classList.toggle('is-go', e.kind === 'go'); this.until.count = this.clock + (e.kind === 'go' ? .9 : 1.1); }
    else if (e.kind === 'gate') { if (e.than !== null) this.#says('split', than(e.than), t(`race.split.${race.against.by}`), e.than <= 0 ? 'good' : 'bad'); }
    else if (e.kind === 'missed') this.#says('split', t('race.missed', { s: race.kit.MISSED }), '', 'warn', 3);
    else if (e.kind === 'trick') this.#says('trick', (race.kit.trickWords ?? trickWords)(t, e.e), `+${e.sum}`);
    else if (e.kind === 'fall') this.#says('trick', t('race.fall'), '', 'warn', 1.6); else if (e.kind === 'kick') this.#says('trick', t('race.kick'), '', '', 1.4); else if (e.kind === 'early') this.#says('trick', t('race.early'), '', '', 1.4);
  }

  /** Once a frame. camera: at the origin of what is drawn; nav: where that is. */
  update(dt, camera, nav) {
    const { race, root } = this, { state, me } = race, up = race.on && state !== 'lift'; root.classList.toggle('is-up', up); if (!up) { this.cast = null; return; }
    this.clock += dt; if (this.cast !== race.rivals) this.#begins(); while (this.seen < race.told.length) this.#hears(race.told[this.seen++]);
    for (const name of ['split', 'trick', 'count']) if (this.clock > this.until[name]) this[name].classList.remove('is-on');
    const runs = state === 'run', done = state === 'done'; root.dataset.state = state;
    put(this.time, clockOf(done ? me.finished : runs ? race.t + me.missed * race.kit.MISSED : 0, 2)); this.bar.style.transform = `scaleX(${clamp(race.run.ride.charge, 0, 1).toFixed(3)})`; this.gas.classList.toggle('is-low', race.run.ride.charge < .08);
    if ((this.wait -= dt) <= 0) { this.wait = .1; this.#tells(); }
    this.#points(camera, nav);
  }

  #tells() {
    const { race } = this, { me, state } = race, gone = state === 'run' && race.t > 1 || state === 'done';      // (nobody leads while they still stand side by side)
    if (this.key.was === null || this.key.was === undefined) put(this.key, formatPrompt('[Shift]'), 'innerHTML');
    put(this.place.children[0], gone ? me.place : '–'); put(this.place.children[1], `/${race.rivals.length + 1}`); put(this.gates.children[0], min(me.gate, race.course.gates.length)); put(this.gates.children[1], `/${race.course.gates.length}`);
    // whoever is ahead stands above
    const order = gone ? race.order ?? race.rivals : race.rivals, spot = (r) => { const k = order.indexOf(r); return gone && k >= me.place - 1 ? k + 1 : k; };
    for (const { r, node, place, gap } of this.rows) { const k = r ? spot(r) : gone ? me.place - 1 : race.rivals.length; put(place, gone ? k + 1 : ''); node.style.transform = `translateY(${k * 30}px)`; put(gap, !r || !gone || !Number.isFinite(r.ahead) || abs(r.ahead) > 99 ? '' : than(-r.ahead, 1)); }
    if (state === 'done') this.#ends(); const shown = state === 'done' && race.since > .7 && (race.holds || race.since < 3); this.end.classList.toggle('is-on', shown); this.root.classList.toggle('is-told', shown);
  }

  // ---- in the picture --------------------------------------------------------------------------------

  /** Where a place of the course is on the glass: { x, y } in pixels, z ahead in metres, side when it is not to be seen. */
  #seen(camera, nav, at) {
    const { planet, course } = this.race; planet.localPositionToWorld(course.chart.toLocal(at, _p), _q).sub(nav.pos).sub(camera.position).applyQuaternion(_back.copy(camera.quaternion).invert()); const { x, y, z } = _q, e = camera.projectionMatrix.elements;
    if (z > -.5) return { hid: true, side: x < 0 ? -1 : 1, far: hypot(x, y, z) }; const nx = -x * e[0] / z, ny = -y * e[5] / z; return { x: (nx * .5 + .5) * innerWidth, y: (.5 - ny * .5) * innerHeight, far: hypot(x, y, z), hid: abs(nx) > .93, side: nx < 0 ? -1 : 1 };
  }
  #points(camera, nav) {
    const { race, next } = this, { course, me, state } = race, g = state === 'done' ? null : course.gates[me.gate], live = state !== 'done'; let on = false;
    if (g) {
      const s = this.#seen(camera, nav, { x: g.x, y: course.chart.snow(g.x, g.z) + 5.2, z: g.z }); on = s.far > 26 || s.hid; const w = innerWidth, h = innerHeight; if (on) {
        const x = s.hid ? s.side < 0 ? 74 : w - 74 : s.x, y = s.hid ? h * .46 : clamp(s.y - 14, h * .17, h * .74); next.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`; next.dataset.side = s.hid ? s.side < 0 ? 'l' : 'r' : ''; put(next.children[0], `${s.far < 100 ? round(s.far) : round(s.far / 5) * 5} m`);
      }
    } next.classList.toggle('is-on', on);
    for (const { node, r } of this.tags) {
      const s = r.rests > 2 ? { hid: true } : this.#seen(camera, nav, { x: r.ride.at.x, y: r.ride.at.y + 2.15, z: r.ride.at.z }), much = s.hid ? 0 : live && state !== 'run' ? 1 : clamp((75 - s.far) / 30, 0, 1) * clamp((s.far - 2) / 2, 0, 1) * (s.x < innerWidth * .19 && s.y > innerHeight * .22 && s.y < innerHeight * .46 ? 0 : 1);
      node.style.opacity = much.toFixed(2); if (much > 0) node.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) scale(${clamp(1.1 - s.far / 160, .72, 1).toFixed(2)})`;
    }
  }

  // ---- how it went ------------------------------------------------------------------------------------

  #ends() {
    const { race, end } = this, { result, me, rivals, course } = race, { asked } = race, sign = `${me.place}|${asked?.place ?? ''}|${rivals.map((r) => r.finished ?? '').join()}|${result.settled}`; if (this.endOf === sign) return; const fresh = this.endOf === null; this.endOf = sign;
    const all = [...rivals.map((r) => ({ name: r.name, time: r.finished, colour: css(r.light ?? [.8, .8, .8]) })), { me: true, name: t('race.you'), time: result.time, colour: '#fff8e6' }].sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9)), goal = result.next && course.medals[result.next];
    const record = result.first ? '' : result.best ? `<p class="is-good">${t('race.new', { s: (result.was - result.time).toFixed(2) })}</p>` : `<p>${t('race.best', { time: clockOf(result.was) })}</p>`;
    // (behind one they may still come in better, if one was fined)
    const order = !asked ? '' : me.place > asked.place ? `<p class="is-warn">${t('race.orderNot', { n: asked.place })}</p>` : result.settled || !result.missed ? `<p class="is-good">${t('race.orderDone')}</p>` : '';
    const notes = [order, record, result.missed ? `<p class="is-warn">${t('race.fined', { n: result.missed, s: result.missed * race.kit.MISSED })}</p>` : '', goal ? `<p>${t(`race.next.${result.next}`, { s: (result.time - goal).toFixed(2) })}</p>` : '', result.tricks ? `<p>${t('race.tricks', { n: result.tricks })}</p>` : ''].join('');
    // the way down, gate by gate, against one's own best or the line for bronze
    const against = result.against?.splits ?? [], gaps = result.splits.map((s, i) => against[i] === undefined ? null : s - against[i]), most = max(1, ...gaps.map((d) => abs(d ?? 0))), W = 392, step = W / gaps.length, bars = gaps.map((d, i) => { if (d === null) return ''; const h = max(1.5, abs(d) / most * 24); return `<rect x="${(i * step + step * .16).toFixed(1)}" y="${(d < 0 ? 27 - h : 29).toFixed(1)}" width="${(step * .68).toFixed(1)}" height="${h.toFixed(1)}" fill="${d < 0 ? '#9fe6ff' : '#ffb45c'}"/>`; }).join('');
    end.innerHTML = `<header>${result.medal ? medalMark(result.medal) : ''}<div><h2>${t('race.place', { n: me.place, of: rivals.length + 1 })}</h2><div class="rh-final">${clockOf(result.time)}</div></div></header><div class="rh-notes">${notes}</div>
      <div class="rh-all">${all.map((one, i) => `<div class="${one.me ? 'is-me' : ''}"><b>${one.time === null ? '' : i + 1}</b><i style="background:${one.colour}"></i><span></span><em>${one.time === null ? t('race.coming') : clockOf(one.time)}</em></div>`).join('')}</div>
      ${gaps.some((d) => d !== null) ? `<figure><figcaption>${t(`race.splits.${result.against.by}`)}</figcaption><svg width="${W}" height="56" viewBox="0 0 ${W} 56"><path d="M0 28H${W}" stroke="currentColor" stroke-opacity=".5"/>${bars}</svg></figure>` : ''}<footer>${formatPrompt(t('race.promptDone'))}</footer>`;
    end.querySelectorAll('.rh-all span').forEach((node, i) => { node.textContent = all[i].name; }); end.classList.toggle('is-fresh', fresh);
  }
}
