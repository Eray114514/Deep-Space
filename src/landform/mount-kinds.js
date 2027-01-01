// What great mountains there are, and what each was before it was worn: where the ground was raised, or what
// a volcano heaped up. Every one of them is drawn anew from its own seed.
import { grain } from './grain.js';
import { clamp, mix, smooth } from './shape.js';
import { makeRng } from '../rng.js';

const near = (u, v, f, key) => grain(u * f + 40, v * f + 40, key);
// Ground raised within an outline `rx` by `ry`, ragged by `rag`: 1 well inside, 0 from its foot on.
const block = (key, rx, ry, soft, rag) => (u, v) => { const bent = 0.16 * near(u, 0, 1.6, key + 1); const d = Math.hypot(u / rx, (v + bent * ry) / ry) + rag * (0.55 * near(u, v, 2.6, key + 2) + 0.3 * near(u, v, 6.1, key + 3)); return d >= 1 ? 0 : 1 - smooth(1 - soft, 1, d) * 0.985; };
const rock = (key, steep, loose = 0.3) => (u, v) => steep * (1 + loose * near(u, v, 8, key + 7) + 0.5 * loose * near(u, v, 21, key + 8));

export const KINDS = {
  // a country of its own round one summit, its ridges and great valleys running off to every side
  massif(rng, key) { const rx = 0.80 + 0.14 * rng(), lift = block(key, rx, rx * (0.52 + 0.25 * rng()), 0.55, 0.42), x = 0.3 * (rng() - 0.5), y = 0.2 * (rng() - 0.5), much = 0.7 + 0.9 * rng(); return { lift: (u, v) => { const l = lift(u, v); return l && l * (0.42 + much * Math.exp(-6.5 * ((u - x) ** 2 + 1.6 * (v - y) ** 2))); }, hold: rock(key, 0.86 + 0.15 * rng()) }; },
  // one peak over all, three or four crests meeting in it
  horn(rng, key) { const r = 0.68 + 0.16 * rng(), lift = block(key, r, r * (0.8 + 0.2 * rng()), 0.8, 0.62), x = 0.1 * (rng() - 0.5), y = 0.1 * (rng() - 0.5); return { lift: (u, v) => { const l = lift(u, v); return l && l * (0.16 + 1.5 * Math.exp(-15 * ((u - x) ** 2 + (v - y) ** 2))); }, hold: rock(key, 1.02 + 0.22 * rng(), 0.22) }; },
  // a block of the crust tipped up along a fault: a wall many kilometres long on one side, long valleys down the other
  tilted(rng, key) { const rx = 0.80 + 0.1 * rng(), ry = 0.34 + 0.12 * rng(), lift = block(key, rx, ry, 0.26, 0.30), down = 0.15 + 0.5 * rng(), f = 1.4 + rng(); return { lift: (u, v) => { const l = lift(u, v); return l && l * (1 - 0.86 * smooth(-0.55 * ry, 0.95 * ry, v)) * (1 + down * near(u, 0.1, f, key + 11)); }, hold: rock(key, 0.90 + 0.15 * rng()) }; },
  // country pulled apart until it broke into strips, each tipped the same way, with flat ground between them
  strips(rng, key) { const count = 2 + Math.floor(2 * rng()), all = Array.from({ length: count }, (_, i) => ({ y: mix(-0.56, 0.56, (i + 0.5) / count) + 0.08 * (rng() - 0.5), x: 0.3 * (rng() - 0.5), rx: 0.42 + 0.34 * rng(), ry: (0.40 + 0.10 * rng()) / count, high: i === 0 ? 1 : 0.45 + 0.5 * rng(), key: key + 100 * i })).map((t) => ({ ...t, lift: block(t.key, t.rx, t.ry, 0.4, 0.34) })); return { lift: (u, v) => { let l = 0; for (const t of all) { const w = v - t.y - 0.10 * near(u, 0.3, 1.2, key + 41), h = t.lift(u - t.x, w); if (h) l = Math.max(l, t.high * h * (1 - 0.72 * smooth(-0.6 * t.ry, 0.9 * t.ry, w)) * (1 + 0.4 * near(u, t.y, 2.1, key + 11))); } return l; }, hold: rock(key, 0.88 + 0.12 * rng()) }; },
  // a length of a long range: summit after summit along a crest that wanders, great spurs down both sides; it
  // tapers to both ends, where the next one lies over it
  chain(rng, key) { const ry = 0.40 + 0.14 * rng(), lift = block(key, 0.98, ry, 0.5, 0.36), f = 2.2 + 1.6 * rng(), way = 0.30 * (rng() - 0.5), steep = 0.25 * (rng() - 0.5); return { lift: (u, v) => { const l = lift(u, v); if (!l) return 0; const w = v - way * u * u - 0.10 * near(u, 0.7, 2.7, key + 13) - steep * ry; return l * (0.42 + (0.62 + 0.55 * near(u, 0.4, f, key + 11)) * Math.exp(-((w / (0.55 * ry)) ** 2)) * (1 - 0.35 * u * u)); }, hold: rock(key, 0.90 + 0.18 * rng()) }; },
  // what is left of a wall of granite: teeth in a row, all but sheer
  teeth(rng, key) { const count = 5 + Math.floor(5 * rng()), all = Array.from({ length: count }, (_, i) => ({ x: mix(-0.72, 0.72, (i + 0.5 + 0.7 * (rng() - 0.5)) / count), y: 0.24 * (rng() - 0.5) + 0.16 * Math.sin(3 * i), r: 0.07 + 0.10 * rng() ** 1.6, high: 0.35 + 0.65 * rng() })); return { lift: (u, v) => { let l = 0; for (const t of all) { const d = Math.hypot(u - t.x, (v - t.y) * 0.75) / t.r + 0.4 * near(u, v, 11, key + 2); if (d < 1) l = Math.max(l, t.high * (1 - 0.9 * smooth(0.35, 1, d))); } return l; }, hold: rock(key, 1.9 + 0.5 * rng(), 0.2) }; },
  // one that still smokes: a cone as it was heaped up, steepest under the crater, with lesser cones on its flanks
  cone(rng, key, high, span) { return volcano(rng, key, high, span, 0.05 + 0.16 * rng()); },
  // and one long cold, cut by valleys to its core
  worn(rng, key, high, span) { return volcano(rng, key, high * 1.10, span, 0.36 + 0.44 * rng()); },
};

function volcano(rng, key, high, span, wear) {
  const half = span / 2, long = high * (1.10 + 0.35 * rng()), mouth = 240 + 480 * rng() * rng(), vents = [{ x: 0, y: 0, high, long, mouth, deep: 0.10 + 0.3 * rng() }], way = 6.283 * rng();
  // more than one of them may have grown together, along one crack
  if (rng() < 0.42) for (const side of rng() < 0.4 ? [-1, 1] : [1]) { const k = 0.45 + 0.42 * rng(), d = side * half * (0.24 + 0.16 * rng()); vents.push({ x: d * Math.cos(way), y: d * Math.sin(way), high: high * k, long: long * (0.6 + 0.3 * k), mouth: mouth * (0.5 + 1.2 * rng()), deep: 0.1 + 0.4 * rng() }); }
  const small = Array.from({ length: Math.floor(4 + 16 * rng() * rng()) }, () => { const a = way + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 1.5, d = half * (0.18 + 0.55 * rng()), r = 350 + 650 * rng(); return { x: d * Math.cos(a), y: d * Math.sin(a), r, high: r * (0.28 + 0.2 * rng()) }; });
  // now and then one side of it has slid away and left a bowl open to the plain
  const slid = rng() < 0.3 ? { a: 6.283 * rng(), r: 0.13 * half * (0.8 + 0.7 * rng()) } : null, fall = (q, l) => 0.72 * Math.exp(-q / l) + 0.28 * Math.exp(-q / (3 * l)), end = fall(half * 0.93, long);
  return { wear, form: (u, v) => {
    const X = u * half, Y = v * half, ragged = 1 + 0.10 * near(u, v, 2.3, key + 1) + 0.05 * near(u, v, 7, key + 2); let h = -1e9;
    for (const t of vents) { const d = Math.hypot(X - t.x, Y - t.y), r = d * ragged, q = r - t.mouth * (1 + 0.25 * near(u, v, 26, key + 3)); let z = t.high * (fall(Math.max(0, q), t.long) - end) / (1 - end); if (q < 0) z -= t.mouth * t.deep * 2 * (1 - (r / t.mouth) ** 2); if (z > h) h = z; }
    if (h <= 0) return 0; for (const t of small) { const d = Math.hypot(X - t.x, Y - t.y) / t.r; if (d < 1) h += t.high * Math.min(1, 1.35 * (1 - d)) - (d < 0.22 ? t.high * 0.5 * (1 - d / 0.22) : 0); }
    if (slid) { const cx = Math.cos(slid.a), cy = Math.sin(slid.a), p = X * cx + Y * cy, q = Math.abs(X * -cy + Y * cx), d = p < slid.r ? Math.hypot(p - slid.r * 0.9, q) : q, w = slid.r * (1 + 0.25 * Math.max(0, p) / slid.r); if (p > -slid.r) { const floor = 0.62 * high * Math.exp(-Math.max(0, p + 0.3 * slid.r) / (0.9 * long)); h = Math.min(h, floor + Math.max(0, d - 0.75 * w) * 0.95); } }
    return Math.max(h, 1);
  }, hold: rock(key, 0.76 + 0.1 * rng(), 0.2) };
}

// What is left of each where no more than two or three points of a picture fall on it: how high the middle is,
// how far it reaches along and across, whether it falls away as a dome or as a point, and how far off the middle it lies.
export const FAR = { massif: [1.05, 0.40, 0.24, 1, 0], horn: [1, 0.25, 0.24, 1, 0], tilted: [0.85, 0.75, 0.22, 2, -0.10], strips: [0.4, 0.5, 0.76, 2, 0], chain: [0.8, 0.75, 0.28, 2, 0], teeth: [0.25, 1.15, 0.24, 2, 0], cone: [0.9, 0.4, 0.4, 1, 0], worn: [0.95, 0.4, 0.4, 1, 0] };

// (`firm` how much steeper than usual the rock stands: where there is no ice to hold it up it crumbles)
export function recipe({ kind, seed, high, span, n, ice, fans, firm = 1 }) { const rng = makeRng(seed + ':kind'), key = Math.floor(rng() * 0xffff), make = KINDS[kind](rng, key, high, span), { hold } = make; return { n, span, high, ice, fans, seed, ...make, hold: firm === 1 ? hold : (u, v) => firm * hold(u, v) }; }
