// Mountains that stand alone. A world has a few great ones, each with a cause: a volcano over a hot spot,
// with others along the same line, a block tipped up on a fault, a mass of harder rock laid bare. Beside
// them stand some half as high, and many more that are small. Each is worked out by mount.js the first
// time somebody comes near enough to tell its ridges.
import { grain } from './grain.js';
import { Nearby, turned } from './bed.js';
import { Crags } from './crags.js';
import { hash3 } from './lattice.js';
import { FOOT, buildMount } from './mount.js';
import { FAR, recipe } from './mount-kinds.js';
import { HIGH as TOP, STRIDE as RANGE } from './ranges.js';
import { admit, clamp, mix, smooth } from './shape.js';
import { Combs, Spurs, span } from './spurs.js';
import { ALONG as ALONG_, BEND, HALF as HALF_, LONG } from './strip.js';
import { makeRng } from '../rng.js';

const ALONG = 3, ACROSS = 6, HALF = 9, HIGH = 10, KEY = 11, CELLS = 12, SMOOTH = 13, STRIDE = 14, KEEP = [40, 700];
export const UNDER = FOOT;
const made = [new Map(), new Map()]; let clock = 0; // worked out already on this thread, whoever asked: whole ones, and drafts
let fresh = [];                                   // and since `news` was last called
/** What this thread has worked out lately, for another one to `learn`: it takes a while, and a ship may be waiting. */
export function news() { const told = fresh; fresh = []; return told; }
export function learn(told = []) { for (const [id, m] of told) if (!made[m.draft].has(id)) keep(id, m); }
// (one that nobody has looked at for the longest time makes room)
function keep(id, m) { const all = made[m.draft]; if (all.size >= KEEP[m.draft]) { let old = null, least = Infinity; for (const [k, v] of all) if (v.used < least) { least = v.used; old = k; } all.get(old).gone = true; all.delete(old); } m.gone = false; m.used = clock; all.set(id, m); return m; }

// The recipe with its heights at every scale, each half as fine as the one before.
// (`draft`: only what is seen of it from very far)
function solve(spec, draft) {
  const id = JSON.stringify(spec) + draft, known = made[+draft].get(id); if (known) return known;
  const { n, h, over } = buildMount({ ...recipe(spec), levels: draft ? 1 : 3 }), m = { draft: +draft, used: 0, gone: false, sizes: [n], h: [h], over: [over] };
  while (m.sizes.length < (draft ? 2 : 3)) { const k = m.sizes.at(-1) >> 1; m.sizes.push(k); for (const a of [m.h, m.over]) a.push(halved(a.at(-1), k)); } fresh.push([id, m]); if (fresh.length > 16) fresh.shift(); return keep(id, m);
}
function halved(a, k) { const o = new Float32Array(k * k), n = 2 * k; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = 2 * j * n + 2 * i; o[j * k + i] = 0.25 * (a[q] + a[q + 1] + a[q + n] + a[q + n + 1]); } return o; }

// Height, how it climbs along both axes and the ice, u and v from -1 to 1: smooth through every node.
const _w = new Float64Array(8), _d = new Float64Array(8), _o = new Float64Array(4);
function weights(t, o) {
  const s = t * t; _w[o] = 0.5 * t * (2 * t - 1 - s); _w[o + 1] = 0.5 * (s * (3 * t - 5) + 2); _w[o + 2] = 0.5 * t * (1 + 4 * t - 3 * s); _w[o + 3] = 0.5 * s * (t - 1);
  _d[o] = 0.5 * (4 * t - 1 - 3 * s); _d[o + 1] = 0.5 * t * (9 * t - 10); _d[o + 2] = 0.5 * (1 + 8 * t - 9 * s); _d[o + 3] = 0.5 * t * (3 * t - 2);
}
function read(m, k, u, v, share) {
  const n = m.sizes[k], a = m.h[k], b = m.over[k], x = clamp((u + 1) * 0.5 * n - 0.5, 1, n - 2.001), y = clamp((v + 1) * 0.5 * n - 0.5, 1, n - 2.001), i = x | 0, j = y | 0; weights(x - i, 0); weights(y - j, 4); let h = 0, gu = 0, gv = 0, ice = 0;
  for (let q = 0, w = (j - 1) * n + i - 1; q < 4; q++, w += n) {
    const c = _w[4 + q], r = _w[0] * a[w] + _w[1] * a[w + 1] + _w[2] * a[w + 2] + _w[3] * a[w + 3]; h += c * r; gv += _d[4 + q] * r; gu += c * (_d[0] * a[w] + _d[1] * a[w + 1] + _d[2] * a[w + 2] + _d[3] * a[w + 3]); ice += c * (_w[0] * b[w] + _w[1] * b[w + 1] + _w[2] * b[w + 2] + _w[3] * b[w + 3]);
  }
  _o[0] += share * h; _o[1] += share * gu * n / 2; _o[2] += share * gv * n / 2; _o[3] += share * ice;
}

export class Giants {
  // `count` great ones up to `high` metres; `kinds` how often each kind of them; `free(p, reach)` whether a
  // place has room for one; `holds` how steep snow or stones still lie, `rough` how deep its flanks are cut,
  // `broad` how far it spreads, `dome` whether one of the great ones is sure to have long even flanks, `ranges` where whole chains of them run (ranges.js); `ice` how thick their glaciers are, `fans` how steep the ground is before them.
  constructor({ seed, R, count, high, kinds, ice = 0, fans = 0, free = () => true, nA, nB, salt, lead, holds = 1.0, firm = 1, rough = 1, broad = 1, ranges = null, dome = false }) {
    const rng = makeRng(seed + ':giants:1'), list = this.list = []; this.R = R; this.seed = seed; this.ice = ice; this.fans = fans; this.nA = nA; this.nB = nB; this.holds = holds; this.firm = firm;
    const all = Object.entries(kinds).reduce((s, [, v]) => s + v, 0), kindOf = () => { let t = rng() * all; for (const [k, v] of Object.entries(kinds)) if ((t -= v) <= 0) return k; return Object.keys(kinds)[0]; };
    const place = () => { const y = (2 * rng() - 1) * 0.8, t = rng() * Math.PI * 2, r = Math.sqrt(1 - y * y); return { x: r * Math.cos(t), y, z: r * Math.sin(t) }; };
    const room = (p, half) => !list.some((q) => Math.hypot(p.x - q.p.x, p.y - q.p.y, p.z - q.p.z) < 0.74 * (half + q.half)) && free(p, half);
    const add = (p, kind, tall, turn, great, wide = 0) => {
      const span = wide || clamp(kind === 'teeth' ? 9 * tall + 14000 : (kind === 'cone' || kind === 'worn' ? 9.6 : kind === 'horn' ? 9.4 : 10.4) * tall * broad + 8000, 14000, 72000), half = span / 2 / R; if (!wide && !room(p, half)) return null;
      const m = { p, kind, high: tall, span, half, turn, n: span > 40000 ? 192 : span > 22000 ? 128 : 96, key: Math.floor(rng() * 0x7fffffff), great }; list.push(m); return m;
    };
    if (ranges) this.line(ranges, add, makeRng(seed + ':giants:2'));
    for (let i = 0; i < count; i++) {
      const kind = i === 1 && dome ? (rng() < 0.5 ? 'cone' : 'worn') : kindOf(), tall = kind === 'teeth' ? high * (0.40 + 0.16 * rng()) : high * (i ? 0.62 + 0.30 * rng() : 0.94 + 0.06 * rng()); let m = null; for (let k = 0; k < 24 && !m; k++) m = add(place(), kind, tall, rng(), true); if (!m) continue;
      // what stands beside it is of its own kind, much smaller, on the same line
      const f = turnedFrame(m.p, m.turn), some = Math.floor(rng() * 4.4); for (let k = 0; k < some; k++) {
        const less = tall * mix(0.16, 0.62, rng() ** 1.7), d = (rng() < 0.5 ? -1 : 1) * m.half * (1.25 + 1.9 * rng() * (k + 1)), e = m.half * 0.7 * (rng() - 0.5); const x = m.p.x + d * f[0] + e * f[3], y = m.p.y + d * f[1] + e * f[4], z = m.p.z + d * f[2] + e * f[5], q = 1 / Math.hypot(x, y, z);
        add({ x: x * q, y: y * q, z: z * q }, kind === 'cone' || kind === 'worn' ? (rng() < 0.5 ? 'cone' : 'worn') : rng() < 0.7 ? kind : kindOf(), less, m.turn + 0.08 * (rng() - 0.5), false);
      }
    }
    for (let k = Math.round(count * (1.5 + 2.5 * rng())); k > 0; k--) add(place(), kindOf(), high * mix(0.14, 0.55, rng() ** 2.2), rng(), false);
    const a = this.data = new Float64Array(list.length * STRIDE); list.forEach((m, i) => { const w = i * STRIDE; a[w] = m.p.x; a[w + 1] = m.p.y; a[w + 2] = m.p.z; if (m.way) aimed(a, w + ALONG, m.p, m.way); else turned(a, w + ALONG, m.p, m.turn); a[w + HALF] = m.half; a[w + HIGH] = m.high; a[w + KEY] = m.key; a[w + CELLS] = m.n; a[w + SMOOTH] = m.kind === 'cone' ? 0.35 : m.kind === 'worn' ? 0.75 : 1; });
    this.near = new Nearby({ n: 48, count: list.length, touches: (i, c, far) => { const w = i * STRIDE; return (a[w] - c.x) ** 2 + (a[w + 1] - c.y) ** 2 + (a[w + 2] - c.z) ** 2 < (1.415 * a[w + HALF] + far) ** 2; } });
    this.spurs = new Spurs({ R, salt: salt + 52711, first: 1150, sizes: 5, strength: 0.075 * rough, keen: ice > 0 ? 0.40 : 0.62 }); this.crags = new Crags({ nA, nB, R, salt, lead }); this.gash = new Combs(R, 105, salt + 811); this.blocks = new Combs(R, 46, salt + 821); this.flutes = [[390, 0.13], [131, 0.08], [44, 0.05]].map(([l, much], i) => Object.assign(new Combs(R, l, salt + 831 + i), { much }));
    { const w = makeRng(seed + ':giants:wind'), y = 1.2 * w() - 0.6, t = w() * Math.PI * 2, r = Math.sqrt(1 - y * y); this.snowy = ice > 0 ? 1 : 0; this.wind = [r * Math.cos(t), y, r * Math.sin(t)]; }
    this.solved = new Array(list.length); this.drafts = new Array(list.length); this.rise = -UNDER; this.bare = this.glacier = this.split = this.moraine = this.fan = this.gx = this.gy = this.gz = 0;
  }

  // Along each range one length of it after another, each lying over the end of the last: highest somewhere on
  // its way, lower to both ends and parted there by wide passes. Where it is widest other crests run beside the
  // first, and here and there one peak stands over all of them.
  line({ data: a, count, R }, add, rng) {
    for (let i = 0; i < count; i++) {
      const w = i * RANGE, great = clamp(a[w + HALF_] / 0.05), long = a[w + LONG] * mix(1, 0.62, great), bend = a[w + BEND], peak = (2 * rng() - 1) * 0.5, swing = rng() * 6.28, base = a[w + TOP] * mix(1, 1.4, great), size = Math.min(mix(34000, 72000, great) / R, 2 * long); let u = -long + 0.4 * size;
      const at = (e, off) => { const v = bend * e * e + 0.030 * great * Math.sin(4.5 * e / long + swing) + 0.14 * size * Math.sin(2.1 * e / size + 2 * swing) + off, o = [0, 1, 2].map((n) => a[w + n] + e * a[w + ALONG_ + n] + v * a[w + ALONG_ + 3 + n]), q = 1 / Math.hypot(...o); return { x: o[0] * q, y: o[1] * q, z: o[2] * q }; };
      const put = (e, off, kind, tall, span) => { const p = at(e, off), o = at(e + 0.004, off), m = add(p, kind, tall, 0, false, Math.min(span * R, 21 * tall)); m.way = { x: o.x - p.x, y: o.y - p.y, z: o.z - p.z }; };
      do {
        const mid = 1 - Math.abs(u / long - peak) / (1 + Math.abs(peak)), tall = Math.max(700, base * (0.42 + 0.58 * smooth(0, 0.7, mid)) * (0.72 + 0.46 * rng())), span = size * mix(0.62, 1, smooth(0, 0.6, mid)) * (0.80 + 0.20 * rng()); put(u, 0, rng() < 0.80 ? 'chain' : 'tilted', tall, span);
        if (great > 0.5 && rng() < 0.45 * mid) put(u + 0.3 * span * (rng() - 0.5), 0.2 * span * (rng() - 0.5), rng() < 0.6 ? 'massif' : 'horn', 1.35 * tall, 0.9 * span);
        for (const side of [-1, 1]) if (great > 0.5 && rng() < 1.25 * mid - 0.25) { const off = side * span * (0.24 + 0.20 * rng()), less = tall * (0.42 + 0.42 * rng()); put(u + 0.3 * span * rng(), off, rng() < 0.7 ? 'chain' : 'massif', less, 0.85 * span); if (rng() < 0.6 * mid) put(u + 0.4 * span * rng(), off * (1.8 + 0.3 * rng()), 'chain', less * (0.5 + 0.3 * rng()), 0.7 * span); }
        u += span * (0.62 + 0.14 * rng() + (rng() < 0.45 * (1 - mid) ? 0.5 * rng() : 0));
      } while (u < long - 0.3 * size);
    }
  }

  // Places high on the evenest of them, to look for a way down from: `n` in all, as directions.
  *flanks(n) {
    const even = this.list.filter((m) => m.high > 1800).sort((a, b) => (b.kind === 'cone' || b.kind === 'worn') - (a.kind === 'cone' || a.kind === 'worn') || b.high - a.high).slice(0, 4);
    for (let i = 0; i < n && even.length; i++) { const m = even[i % even.length], f = turnedFrame(m.p, m.turn), a = i * 2.399963, r = m.half * (0.10 + 0.34 * ((i * 0.618034) % 1)), c = r * Math.cos(a), s = r * Math.sin(a), x = m.p.x + c * f[0] + s * f[3], y = m.p.y + c * f[1] + s * f[4], z = m.p.z + c * f[2] + s * f[5], q = 1 / Math.hypot(x, y, z); yield { x: x * q, y: y * q, z: z * q }; }
  }

  mount(i, draft) { const all = draft ? this.drafts : this.solved, known = all[i]; if (known && !known.gone) { known.used = ++clock; return known; } const m = this.list[i]; return all[i] = solve({ kind: m.kind, seed: `${this.seed}:giant:${m.key}`, high: m.high, span: m.span, n: m.n, ice: this.ice * clamp(m.high / 2600, 0.25, 1), fans: this.fans, firm: this.firm }, draft); }

  look(i, l, u, v, share) {
    if (l > 3) { // (too small to be worked out: a dome will do)
      const m = this.list[i], [top, a, b, p, off] = FAR[m.kind], s = u / a, t = (v - off) / b, q = s * s + t * t, d = p === 1 ? Math.sqrt(q + 0.01) : q, e = m.high * top * Math.exp(-d), k = -e * (p === 1 ? 1 / d : 2) * share; _o[0] += share * (e - 0.12 * m.high); _o[1] += k * s / a; _o[2] += k * t / b; _o[3] -= share * FOOT; return;
    }
    const m = this.mount(i, l > 1); read(m, l > 1 ? l - 2 : l, u, v, share);
  }

  // Metres over the plain round it, -UNDER where there is none. Leaves in `bare` how much of the place is too
  // steep for snow, in `glacier` whether it is ice that flows, in `split` how deep it has cracked, and in
  // `moraine` the stones that it carries; in `fan` whether it is what the valleys have shed, and in gx, gy, gz
  // how the mountain climbs.
  sample(x, y, z, at, see) {
    const { near, data: a, R } = this; this.bare = this.glacier = this.split = this.moraine = this.fan = this.gx = this.gy = this.gz = 0; near.find(at); if (!near.count) return this.rise = -UNDER;
    let best = -UNDER, gx = 0, gy = 0, gz = 0, ice = -UNDER, own = 1, key = 0, lost = 0, next = -UNDER, top = 0, tu = 0, tv = 0;
    for (let k = 0; k < near.count; k++) {
      const i = near.list[near.from + k], w = i * STRIDE, half = a[w + HALF], dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2]; let u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / half, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / half;
      if (u <= -1 || u >= 1 || v <= -1 || v >= 1 || dx * dx + dy * dy + dz * dz > 1) continue; const n = a[w + CELLS], id = a[w + KEY] & 0xffff;
      // (valleys of a grid run a little by the grid, until the ground itself is bent)
      const f = n / 11, g = n / 4.3, e = 1.5 / n; u += e * grain(u * f + 40, v * f + 40, id + 1) + 0.3 * e * grain(u * g + 90, v * g + 90, id + 2); v += e * grain(u * f + 40, v * f + 40, id + 3) + 0.3 * e * grain(u * g + 90, v * g + 90, id + 4);
      const cell = 2 * half / n, fine = clamp(-Math.log2(see * cell * 1.7), 0, 4), l = fine | 0, t = fine - l; _o.fill(0); this.look(i, l, u, v, 1 - t); if (t > 0) this.look(i, l + 1, u, v, t);
      const edge = 1 - Math.max(Math.abs(u), Math.abs(v)), h = _o[0] - UNDER * (1 - smooth(0, 0.03, edge)); if (h <= best) { if (h > next) next = h; continue; } next = best; const k2 = 1 / (half * R), p = _o[1] * k2, q = _o[2] * k2;
      best = h; ice = _o[3]; own = a[w + SMOOTH]; key = id; lost = fine; top = i; tu = u; tv = v; gx = a[w + ALONG] * p + a[w + ACROSS] * q; gy = a[w + ALONG + 1] * p + a[w + ACROSS + 1] * q; gz = a[w + ALONG + 2] * p + a[w + ACROSS + 2] * q;
    }
    this.rise = best; if (best <= -UNDER) return -UNDER; const slope = Math.sqrt(gx * gx + gy * gy + gz * gz), fan = this.fans > 0 ? smooth(-260, -40, ice) : 0, firm = this.fans > 0 ? 1 - fan : 1 - smooth(-35, 12, ice), { nA, nB } = this, f = R / 9000; let h = best; this.gx = gx; this.gy = gy; this.gz = gz; this.fan = fan;
    // (a flank that falls away evenly has no spurs, and few of them are cut alike)
    const calm = smooth(0, 110, best - next);    // (where two of them meet, what is laid on them must give out, or it would break off there)
    const much = own * firm * calm * smooth(-60, 160, best) * smooth(0.12, 0.62, slope) * (0.85 + 0.6 * nB.noise(x * f, y * f + 21, z * f)); let steep = slope, blur = 0, fluted = 0;    // (a coarse grid has lost some of it)
    if (much > 0) {
      // (they run down the slope of the country, not of every cell of the grid)
      let ax = gx, ay = gy, az = gz; if (lost < 2) { const w = top * STRIDE, m = this.mount(top, false), k2 = 1 / (a[w + HALF] * R); _o.fill(0); read(m, 2 * a[w + HALF] * R / a[w + CELLS] < 200 ? 2 : 1, tu, tv, 1); const p = _o[1] * k2, q = _o[2] * k2; ax = a[w + ALONG] * p + a[w + ACROSS] * q; ay = a[w + ALONG + 1] * p + a[w + ACROSS + 1] * q; az = a[w + ALONG + 2] * p + a[w + ACROSS + 2] * q; }
      const S = this.spurs, { wind } = this, l = Math.sqrt(ax * ax + ay * ay + az * az), q = 1 / (l + 1e-9), k = Math.min(0.40, 0.55 * l) * q, lee = -(ax * wind[0] + ay * wind[1] + az * wind[2]) * q * smooth(0.06, 0.75, l);    // (on a crest it is neither side, or the two would meet there in a step)
      // (behind the ridges the snow lies deep, and where the ground is not too steep for it fills all that is cut there:
      // whole fields of it without a rib, that one can come down on)
      const g = R / 5200, deep = this.snowy * smooth(-0.55, 0.20, lee + 0.5 * nB.noise(x * g + 5, y * g, z * g)) * (1 - smooth(0.62, 0.95, l)); h += S.carve(x, y, z, at, gx, gy, gz, ax * q, ay * q, az * q, k * ax, k * ay, k * az, see, much * smooth(0.05, 0.3, l) * (1 - 0.94 * deep) * (1 - 0.55 * this.snowy * smooth(0.45, 1.15, l)) * (1 - 0.78 * this.snowy * (1 - smooth(300, 1900, best)))); 
      blur = Math.sqrt(S.rough) * much; steep = S.clear + 0.12 * S.crest * much + 0.35 * blur;
      if (this.snowy) {
        // Snow is kept by the whole face, not by each dent in it: off the ribs, in the gullies between them, and
        // more on the side that the wind does not reach.
        const rib = 0.34 * S.crest * Math.min(1, much), held = smooth(0.25, 0.6, l), all = 0.70 * l + 0.30 * S.clear, over = Math.max(0, all - 1.02 * this.holds); steep = all - 0.62 * over - 0.13 * lee - 0.10 * deep + rib * held;
        if (held > 0) { const wide = span(x, y, z), tx = (y * az - z * ay) * q, ty = (z * ax - x * az) * q, tz = (x * ay - y * ax) * q; for (const f of this.flutes) { const on = admit(f.f, 0.6 * see); if (on > 0) { f.find(x, y, z, at, tx, ty, tz, wide); fluted += held * on * f.much * f.c; } } }
      }
    }
    if (firm > 0) {
      const g = R / 5200, t = this.holds, { snowy } = this; if (!snowy) steep *= 1 + 0.2 * lost ** 1.5; h += this.crags.break(x, y, z, h, firm * calm * (snowy ? smooth(0.90 * t, 1.12 * t, steep) : smooth(0.62 * t, 1.15 * t, steep)) * smooth(-40, 60, best), see); const n = nA.noise(x * g, y * g + 7, z * g) * admit(g, see);
      this.bare = firm * smooth(-60, 30, best) * (snowy ? smooth((0.99 - 0.2 * blur) * t, (1.20 + 0.3 * blur) * t, steep + fluted + 0.35 * this.crags.steep + 0.10 * n) : smooth((1.00 - 0.7 * blur) * t, (1.46 + 0.7 * blur) * t, steep + this.crags.steep + 0.14 * n));
    }
    if (fan > 0) { // water has run over it now here, now there
      const g = R / 1500, c = R / 260, q = 1 / (slope + 1e-6), a = (x * gx + y * gy + z * gz) * q; const n = nA.noise(x * g + 0.6 * gx * q * a, y * g, z * g), m = nB.noise(x * c, y * c + 4, z * c); h -= fan * calm * smooth(0, 60, best) * (7 * admit(g, see) * (1 - smooth(0, 0.22, Math.abs(n))) + 2.2 * admit(c, see) * (1 - smooth(0, 0.3, Math.abs(m)))); return h;
    }
    if (firm < 1) h += this.flow(x, y, z, at, gx, gy, gz, slope, ice, own, see) * smooth(0, 60, best) * calm;
    return h;
  }

  // What a glacier's face adds: gashes across the way it runs, thicker the steeper that is, until where it
  // falls over a step it is all broken to blocks; and stones along its sides.
  flow(x, y, z, at, gx, gy, gz, slope, ice, own, see) {
    const { R, nA, nB } = this, deep = smooth(0, 70, ice); this.glacier = smooth(-8, 20, ice); let h = 0;
    const bank = Math.exp(-(((ice - 16) / 20) ** 2)) * smooth(-0.3, 0.5, nB.noise(x * R / 3100, y * R / 3100 + 5, z * R / 3100)); this.moraine = own * bank * admit(R / 260, see) * (1 - smooth(0.35, 0.6, slope)); h += 9 * this.moraine;
    const f = R / 1700, torn = deep * smooth(0.05, 0.42, slope + 0.13 * nA.noise(x * f, y * f, z * f + 8) - 0.05), l = Math.sqrt(gx * gx + gy * gy + gz * gz); if (torn < 0.02 || see < R / 105 || l < 1e-4) return h;
    const q = 1 / l, on = admit(R / 105, see), reach = span(x, y, z); this.gash.find(x, y, z, at, gx * q, gy * q, gz * q, reach); const wide = mix(0.93, 0.35, torn), open = smooth(wide, wide + 0.10, this.gash.c) * smooth(0, 0.25, torn) * on, serac = smooth(0.42, 0.85, torn) * admit(R / 46, see);
    if (serac > 0) { this.blocks.find(x, y, z, at, (y * gz - z * gy) * q, (z * gx - x * gz) * q, (x * gy - y * gx) * q, reach); h -= serac * 9 * (0.5 - 0.5 * this.blocks.c) ** 2; }
    h -= open * mix(10, 24, torn); this.split = open; return h;
  }
}
// A frame at p that lies along `way`.
function aimed(o, w, p, way) { const d = way.x * p.x + way.y * p.y + way.z * p.z, x = way.x - d * p.x, y = way.y - d * p.y, z = way.z - d * p.z, q = 1 / Math.sqrt(x * x + y * y + z * z); o[w] = x * q; o[w + 1] = y * q; o[w + 2] = z * q; o[w + 3] = (p.y * z - p.z * y) * q; o[w + 4] = (p.z * x - p.x * z) * q; o[w + 5] = (p.x * y - p.y * x) * q; }
const turnedFrame = (p, turn) => { const o = new Float64Array(6); turned(o, 0, p, turn); return o; };
