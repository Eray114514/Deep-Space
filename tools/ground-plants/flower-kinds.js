// The flowers of the meadow and the wood's edge, petal by petal, and the
// tussocks they stand among, blade by blade.
import { clamp, mix, mix3, noise2, Sheet, smooth } from './sheet.js';
import { blade, paintLeaf } from './leaves.js';
import { paintBark, paintComb, rectOf, table } from './ferns.js';
import { add, along, arc, madd, norm, rotate, scale, Shape } from './shape.js';

const range = (rng) => (a, b) => a + rng() * (b - a);
const ring = (a) => [Math.cos(a), 0, Math.sin(a)];

// A petal: a fan with fine ribs, its rim uneven. look: { colour, foot, blotch, rim }.
function paintPetal(sheet, box, rng, look) {
  const noise = noise2(rng), width = table(look.width);
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const v = (x - box.x) / box.w, u = ((y - box.y) / box.h) * 2 - 1, end = 0.955 + 0.03 * noise(u * 4 + 3, 1) + 0.012 * noise(u * 14, 7) - look.round * u * u;
    if (v > end || Math.abs(u) > width(v / end) * 0.96 + 0.02 * noise(v * 9, u > 0 ? 3 : 11)) return false;
    const ribs = noise(u / (0.25 + 0.75 * v) * 17, v * 1.6) * 0.6 + noise(u / (0.25 + 0.75 * v) * 41 + 9, v * 3) * 0.4, crease = noise(u * 3 + 20, v * 4) * 0.5 + noise(u * 8, v * 9 + 4) * 0.3;
    let c = mix3(look.foot, look.colour, smooth(look.blotch - 0.07, look.blotch + 0.05, v + 0.05 * ribs)).map((q) => q * (1 + 0.16 * ribs + 0.2 * crease));
    if (look.rim) c = mix3(c, look.rim, 0.55 * smooth(0.72, 1, v / end));
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return true;
  });
  const half = look.span / 2;
  return { rect: rectOf(sheet, box), half, from: 0, span: 1, open: (v) => clamp(width(clamp(v)) + 0.06, 0.08, 1) };
}
// The stamens from above: a ring of dots on threads about the middle.
function paintEye(sheet, box, rng, { dots, thread, dot, button, size }) {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, r = box.w / 2, list = Array.from({ length: dots }, (_, i) => { const a = i * 2.399963 + rng() * 0.3, d = 0.45 + 0.5 * Math.sqrt(rng()); return [Math.cos(a) * d, Math.sin(a) * d, 0.6 + 0.7 * rng()]; });
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const u = (x - cx) / r, v = (y - cy) / r, d = Math.hypot(u, v); let c = d < 0.3 ? button.map((q) => q * (1.15 - d * 1.6 + 0.2 * Math.sin(Math.atan2(v, u) * 9))) : null;
    for (const p of list) {
      const e = Math.hypot(u - p[0], v - p[1]);
      if (e < size * p[2]) { c = dot.map((q) => q * (1.25 - e / size * 0.5) * (0.7 + 0.4 * p[2])); break; }
      const l = Math.hypot(p[0], p[1]), t = clamp((u * p[0] + v * p[1]) / (l * l));
      if (!c && Math.hypot(u - p[0] * t, v - p[1] * t) < 0.022) c = thread;
    }
    if (!c) return false;
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return true;
  });
  return rectOf(sheet, box);
}
// A flat picture that faces along `face`, `r` to its edge.
function disc(shape, rect, at, face, r, tint = [1, 1, 1]) {
  const side = norm(Math.abs(face[1]) > 0.9 ? [1, 0, 0] : [face[2], 0, -face[0]]), other = norm([face[1] * side[2] - face[2] * side[1], face[2] * side[0] - face[0] * side[2], face[0] * side[1] - face[1] * side[0]]);
  shape.sheet([-1, 1].map((k) => ({ at: madd(at, other, k * r), side, up: face, half: r, along: (k + 1) / 2, tint })), rect, 1);
}

function flowerHead(shape, art, at, face, F, rng, fine) {
  const between = range(rng), side = norm(Math.abs(face[1]) > 0.98 ? [1, 0, 0] : [face[2], 0, -face[0]]), turn0 = between(0, 6.28);
  for (let i = 0; i < F.petals; i++) {
    const a = turn0 + i / F.petals * 6.283 + between(-0.12, 0.12), inner = i % 2, out = rotate(side, face, a), rise = F.cup + between(-0.14, 0.14) + 0.14 * inner;
    const dir = norm(add(scale(out, Math.cos(rise)), scale(face, Math.sin(rise)))), up = norm(add(scale(face, Math.cos(rise)), scale(out, -Math.sin(rise)))), v = between(0.86, 1.12);
    blade(shape, art.petal[Math.floor(rng() * art.petal.length)], madd(madd(at, out, F.size * 0.03), face, 0.0006 * inner), dir, up, F.size * between(0.9, 1.08),
      fine ? { arch: F.open, fold: -F.dish, wave: F.crumple, waves: 1.3, phase: between(0, 6), twist: between(-0.12, 0.12), rows: 4, columns: F.columns ?? 4, tint: [v, v, v], tip: 1.02 } : { arch: F.open, fold: -F.dish, rows: 2, columns: 1, tint: [v, v, v] });
  }
  disc(shape, art.eye, madd(at, face, F.size * F.eyeRise), face, F.size * F.eye);
}

const stalkTo = (shape, art, points, r, fine) => { shape.stem(fine ? points : [points[0], points[Math.floor(points.length / 2)], points.at(-1)], r, r * 0.7, art.stalk, [1, 1, 1], fine ? 4 : 2); };

function poppy(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283);
  for (let i = 0; i < G.leaves; i++) {
    const rank = i / G.leaves, a = turned + i * 2.399963 + between(-0.3, 0.3), out = ring(a), rise = mix(1.05, 0.2, rank) + between(-0.12, 0.12), dir = norm([out[0] * Math.cos(rise), Math.sin(rise), out[2] * Math.cos(rise)]), up = norm([-out[0] * Math.sin(rise), Math.cos(rise), -out[2] * Math.sin(rise)]);
    const length = G.leaf * between(0.7, 1.15), list = rank > 0.85 ? art.old : art.leaf, v = between(0.78, 1.15);
    blade(shape, list[Math.floor(rng() * list.length)], madd([0, 0.006, 0], out, 0.006), dir, rotate(up, dir, between(-0.4, 0.4)), length, fine ? { arch: between(0.6, 1.2), fold: -0.2, wave: 0.12, waves: 2, phase: between(0, 6), twist: between(-0.4, 0.4), rows: 5, columns: 2, tint: [v, v, v] } : { arch: 0.9, rows: 2, columns: 1, tint: [v, v, v] });
  }
  G.heads.forEach(([what, tall], i) => {
    const a = turned + i * 2.1 + between(-0.4, 0.4), lean = between(0.05, 0.22) + (G.lodged ?? 0), bow = between(-0.2, 0.25), height = tall * between(0.92, 1.08), bud = what === 'bud';
    const rows = arc([Math.cos(a) * 0.008, 0.004, Math.sin(a) * 0.008], a, height, 9, (s) => lean + bow * Math.sin(s * 3.1) + (bud ? 2.6 * smooth(0.82, 1, s) : 0.12 * s), (s) => 0.4 * s), top = rows.at(-1), points = rows.map((r) => r.at);
    stalkTo(shape, art, bud && !fine ? [points[0], points[5], points[8]] : points, 0.00135, fine);
    if (what === 'flower') flowerHead(shape, art, top.at, norm(add(scale(top.along, 1), [between(-0.35, 0.35), 0.25, between(-0.35, 0.35)])), { petals: 4, size: between(0.04, 0.05), cup: between(0.5, 1.0), open: between(0.35, 0.8), dish: 0.34, crumple: 0.2, eye: 0.33, eyeRise: 0.2 }, rng, fine);
    else {
      const pod = what === 'pod', long = pod ? 0.015 : 0.019, dir = bud ? top.along : top.along, end = madd(top.at, dir, long), thick = pod ? (t) => 0.0062 * Math.sin(Math.PI * (0.12 + 0.62 * t)) + (t > 0.95 ? 0.0012 : 0) : (t) => 0.0058 * Math.sin(Math.PI * (0.08 + 0.86 * t));
      shape.stem(Array.from({ length: fine ? 6 : 3 }, (_, k, n = fine ? 5 : 2) => madd(top.at, dir, long * k / n)), thick, 0, pod ? art.pod : art.bud, [1, 1, 1], fine ? 6 : 3);
      if (pod) disc(shape, art.cap, end, dir, 0.0062);
    }
    // a small leaf or two up the stalk
    for (const s of fine ? [0.16, 0.3, 0.44, 0.6] : [0.24, 0.48]) { const q = along(rows, s * between(0.8, 1.2)), out = ring(a + between(1, 5)); blade(shape, art.leaf[0], q.at, norm([out[0], 0.9, out[2]]), norm([-out[0], 1, -out[2]]), G.leaf * between(0.3, 0.5), { arch: 0.9, fold: -0.2, rows: fine ? 3 : 1, columns: 1 }); }
  });
  return shape;
}

// Many thin stems from one creeping root: a patch of a carpet, not a tuft.
function anemone(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283), K = 1.5;
  const spot = (i, n) => { const r = G.patch * K * Math.sqrt((i + 0.5) / n) * between(0.75, 1.15), a = turned + i * 2.399963 + between(-0.4, 0.4); return [Math.cos(a) * r, 0.003, Math.sin(a) * r]; };
  const hand = (at, out, rise, length, parts, tint) => {
    const face = norm([-out[0] * Math.sin(rise), Math.cos(rise), -out[2] * Math.sin(rise)]), ahead = norm([out[0] * Math.cos(rise), Math.sin(rise), out[2] * Math.cos(rise)]);
    for (let k = 0; k < parts; k++) {
      const a = (k - (parts - 1) / 2) * (parts > 3 ? 0.98 : 0.8), dir = rotate(ahead, face, a), v = between(0.86, 1.1), list = art.leaf;
      blade(shape, list[Math.floor(rng() * list.length)], at, dir, rotate(face, dir, between(-0.25, 0.25)), length * (1 - 0.13 * Math.abs(k - (parts - 1) / 2)), fine ? { arch: between(0.35, 0.8), fold: -0.18, wave: 0.08, waves: 1.5, phase: between(0, 6), rows: 2, columns: 2, tint: tint.map((c) => c * v) } : { arch: 0.5, rows: 1, columns: 1, tint: tint.map((c) => c * v) });
    }
  };
  for (let i = 0; i < G.leaves; i++) {
    const a = turned + i * 2.399963 + between(-0.3, 0.3), out = ring(a), tall = G.leafTall * between(0.65, 1.15) * K, lean = between(0.25, 0.75), rows = arc(spot(i + 0.5, G.leaves), a, tall, 4, (s) => lean + 0.35 * s), v = between(0.76, 1.12);
    stalkTo(shape, art, [rows[0].at, rows[2].at, rows[4].at], 0.0011 * K, fine); hand(rows.at(-1).at, out, between(-0.25, 0.3), G.leaf * between(0.8, 1.2) * K, 5, [v * between(0.95, 1.12), v, v]);
  }
  G.heads.forEach(([what, height], i) => {
    const a = turned + i * 2.3 + between(-0.4, 0.4), lean = between(0.04, 0.2), tall = height * K * between(0.93, 1.07), bud = what === 'bud';
    const rows = arc(spot(i, G.heads.length), a, tall, 8, (s) => lean + 0.12 * Math.sin(s * 3) + (bud ? 1.9 * smooth(0.8, 1, s) : 0.5 * smooth(0.85, 1, s)), (s) => 0.3 * s), top = rows.at(-1), knot = along(rows, 0.56);
    stalkTo(shape, art, rows.filter((_, k) => k % 2 === 0).map((r) => r.at), 0.0012 * K, fine);
    for (let k = 0; k < 3; k++) hand(knot.at, ring(a + k * 2.094 + between(-0.2, 0.2)), between(0.25, 0.6), G.leaf * 0.62 * K, 3, [1, 1, 1]);
    if (what === 'flower') flowerHead(shape, art, top.at, norm(add(top.along, [between(-0.3, 0.3), 0.3, between(-0.3, 0.3)])), { petals: rng() < 0.6 ? 5 : 6, size: between(0.028, 0.036) * K, cup: between(0.12, 0.5), open: between(-0.1, 0.35), dish: 0.24, crumple: 0.06, eye: 0.36, eyeRise: 0.07, columns: 2 }, rng, fine);
    else shape.stem(Array.from({ length: fine ? 6 : 3 }, (_, k, n = fine ? 5 : 2) => madd(top.at, top.along, 0.017 * K * k / n)), (t) => 0.0066 * K * Math.sin(Math.PI * (0.1 + 0.85 * t)), 0, art.bud, [1, 1, 1], fine ? 6 : 3);
  });
  return shape;
}

// ---- tussocks ----
function paintBlade(sheet, box, rng, { foot, middle, tip, turn, streak = 0.3 }) {
  const noise = noise2(rng);
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const s = (x - box.x) / box.w, v = (y - box.y) / box.h, wander = 0.06 * noise(s * 7, v * 2);
    let c = mix3(foot, middle, smooth(0.02, 0.26, s + wander)); c = mix3(c, tip, smooth(turn - 0.16, turn + 0.14, s + wander + 0.05 * noise(s * 30, v * 5)));
    const light = 1 + streak * noise(s * 5, v * 7 + 3) + 0.16 * noise(s * 60, v * 3) - 0.34 * (1 - smooth(0, 0.16, Math.abs(v - 0.5))) + 0.1 * (v - 0.5);
    for (let k = 0; k < 3; k++) out[k] = c[k] * Math.max(0.2, light);
    return true;
  });
  return rectOf(sheet, box);
}
function tussock(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), lop = between(0, 6.283), blades = fine ? G.blades : Math.round(G.blades * 0.42), wide = fine ? 1 : 2.1, every = fine ? 1 : 1 / 0.42;
  const shoots = Array.from({ length: G.shoots ?? 1 }, (_, i, all) => { const a = between(0, 6.283), r = i ? G.root * between(0.7, 1.6) : 0; return { at: [Math.cos(a) * r, 0, Math.sin(a) * r], way: a + between(-0.9, 0.9), lean: i ? between(0.1, 0.55) : 0, tall: i ? between(0.6, 1.05) : 1 }; });
  const one = (seed, i) => {
    const shoot = shoots[Math.floor(seed() * shoots.length)];
    const own = seed(), pick = seed(), a = own * 6.283, rank = Math.sqrt((i * every + 0.5) / G.blades), out = ring(a), root = G.root * rank * mix(0.5, 1, seed());
    const age = pick, list = age < G.dry ? art.dry : age < G.dry + G.half ? art.half : art.live, rect = list[Math.floor(seed() * list.length)], length = G.length * mix(0.55, 1.12, seed() ** 0.8) * (age < G.dry ? 0.85 : 1);
    const fate = seed(), flat = fate > 0.93, broken = fate < 0.1 + 0.12 * (age < G.dry), t0 = flat ? 1.3 : mix(0.04, G.splay, rank) + mix(-0.28, 0.34, seed()) + G.lean * Math.cos(a - lop) * -0.25 + shoot.lean * Math.cos(a - shoot.way), t1 = flat ? 1.6 : t0 + G.droop * mix(0.3, 1.45, seed()) * (length / G.length), p = mix(1.2, 2.6, seed()), snap = mix(0.3, 0.75, seed()), fold = broken ? mix(0.9, 1.7, seed()) : 0, swing = mix(-0.5, 0.5, seed()), half = G.wide * 0.5 * mix(0.7, 1.2, seed()) * wide, v = mix(0.72, 1.16, seed()), warm = mix(0.93, 1.12, seed()), roll = mix(-0.7, 0.7, seed());
    const steps = fine ? 4 : 2, rows = arc([shoot.at[0] + out[0] * root * (shoots.length > 1 ? 0.55 : 1), 0.002, shoot.at[2] + out[2] * root * (shoots.length > 1 ? 0.55 : 1)], a + mix(-0.5, 0.5, seed()), length * shoot.tall, steps * 2, (s) => t0 + (t1 - t0) * s ** p + (s > snap ? fold : 0), (s) => swing * s);
    for (const r of rows) if (r.at[1] < 0.006) r.at[1] = 0.006 + 0.01 * seed();
    shape.sheet(rows.filter((_, k) => k % 2 === 0).map((r) => ({ at: r.at, side: rotate(r.side, r.along, roll * (0.3 + r.s)), up: rotate(r.up, r.along, roll * (0.3 + r.s)), half: Math.max(half * 0.05, half * (0.75 + 0.6 * r.s) * (1 - r.s ** 2.4)), along: r.s, open: 0.94, tint: [v * warm * (0.8 + 0.25 * r.s), v * (0.8 + 0.25 * r.s), v * (0.8 + 0.25 * r.s)] })), rect, 1);
  };
  for (let i = 0; i < blades; i++) one(rng, i);
  for (let i = 0; i < (G.stalks ?? 0); i++) {
    const a = between(0, 6.283), lean = between(0.03, 0.32), rows = arc([Math.cos(a) * G.root * 0.5, 0.002, Math.sin(a) * G.root * 0.5], a, G.length * between(...G.tall), 6, (s) => lean + 0.35 * s ** 3), head = art[G.head][Math.floor(rng() * art[G.head].length)], from = along(rows, 0.82), long = G.headLong * between(0.8, 1.2);
    shape.stem(fine ? rows.map((r) => r.at) : [rows[0].at, rows[3].at, rows[6].at], 0.0011 * (fine ? 1 : 1.5), 0.0006, art.stalk, [1, 1, 1], fine ? 3 : 2);
    for (const q of [0, 1.57]) { const side = rotate(from.side, from.along, q), up = rotate(from.up, from.along, q); shape.sheet([0, 0.5, 1].map((s) => ({ at: madd(madd(from.at, from.along, long * s), from.up, -long * 0.12 * s * s), side, up, half: long * head.aspect, along: s, open: 1, tint: [1, 1, 1] })), head.rect, 1); }
  }
  return shape;
}
const strip = (sheet, box, rng, spec, look) => { paintComb(sheet, box, spec, rng, look); return { rect: rectOf(sheet, box), aspect: box.h / box.w / 2 }; };
const PLUME = { pairs: 15, first: 0.03, offset: 0.5, lean: [52, 72], fill: 0.62, bent: 0.05, blunt: 2, taper: 0.4, foot: 0.3, rib: 0.004, reach: table([[0, 0.13], [0.3, 0.18], [0.7, 0.12], [1, 0.02]]) };
const SPIKE = { ...PLUME, pairs: 12, fill: 1.5, lean: [58, 70], reach: table([[0, 0.12], [0.2, 0.2], [0.8, 0.19], [1, 0.08]]) };

const STRAW = [0.155, 0.118, 0.05], GREEN = [0.05, 0.079, 0.0105], OLIVE = [0.068, 0.076, 0.0135], RUST = [0.105, 0.056, 0.018];
function grassSheet(rng, { live, half, dry }) {
  const sheet = new Sheet(1024, 256), art = { live: [], half: [], dry: [], plume: [], spike: [], cotton: [] }; let row = 0;
  const next = (h) => { const y = row; row += h + 3; return { x: 3, y: y + 2, w: 700, h }; };
  for (const [name, looks] of Object.entries({ live, half, dry })) for (const look of looks) art[name].push(paintBlade(sheet, next(14), rng, look));
  const bark = next(10); paintBark(sheet, bark, STRAW, GREEN, rng); art.stalk = rectOf(sheet, bark);
  const plain = { leaf: [0.13, 0.092, 0.04], rib: [0.12, 0.09, 0.036], dead: RUST, bitten: 0, singed: 0, ruffle: 9 };
  for (let i = 0; i < 2; i++) { art.plume.push(strip(sheet, { x: 712, y: 4 + i * 84, w: 200, h: 76 }, rng, PLUME, plain)); }
  art.spike.push(strip(sheet, { x: 712, y: 172, w: 150, h: 62 }, rng, SPIKE, { ...plain, leaf: [0.06, 0.036, 0.017], rib: [0.05, 0.034, 0.016] }));
  // cotton: a ball of hair
  const box = { x: 920, y: 8, w: 96, h: 96 }, noise = noise2(rng);
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => { const u = (x - box.x) / box.w * 2 - 1, v = (y - box.y) / box.h * 2 - 1, d = Math.hypot(u * 0.95, v * 1.1), a = Math.atan2(v, u); if (d > 0.72 + 0.2 * noise(a * 9 + 30, 2) + 0.08 * noise(a * 30 + 60, 5)) return false; const l = 0.8 + 0.25 * noise(a * 12, d * 3) - 0.2 * v; out[0] = 0.62 * l; out[1] = 0.6 * l; out[2] = 0.53 * l; return true; });
  art.cotton.push({ rect: rectOf(sheet, box), aspect: 0.5 });
  sheet.finish(true);
  return { sheet, art };
}

const POPPY = [0.041, 0.076, 0.0088], WIND = [0.036, 0.072, 0.0088];
export const FLOWERS = {
  field_poppy: { name: 'field poppy', grow: poppy,
    sheet: (rng) => {
      const sheet = new Sheet(1024, 512), art = { petal: [], leaf: [], old: [] };
      for (let i = 0; i < 3; i++) art.petal.push(paintPetal(sheet, { x: 4 + i * 170, y: 4, w: 162, h: 214 }, rng, { colour: [[0.27, 0.0095, 0.0052], [0.235, 0.0075, 0.0048], [0.3, 0.0145, 0.0062]][i], foot: [[0.02, 0.008, 0.012], [0.3, 0.02, 0.012], [0.022, 0.009, 0.013]][i], blotch: i === 1 ? 0.12 : 0.24, rim: [0.52, 0.06, 0.02], round: 0.16, span: 1.32, width: [[0, 0.1], [0.12, 0.34], [0.35, 0.72], [0.65, 0.97], [0.85, 1], [1, 0.86]] }));
      for (let i = 0; i < 3; i++) art.leaf.push(paintLeaf(sheet, { x: 4 + i * 338, y: 226, w: 330, h: 156 }, 'poppy', i * 2, rng, { leaf: POPPY, yellow: i === 2 ? 0.2 : 0 }));
      art.old.push(paintLeaf(sheet, { x: 520, y: 4, w: 330, h: 156 }, 'poppy', 3, rng, { leaf: POPPY, yellow: 0.7, brown: 0.3 }));
      art.eye = paintEye(sheet, { x: 862, y: 8, w: 150, h: 150 }, rng, { dots: 85, thread: [0.02, 0.008, 0.018], dot: [0.017, 0.012, 0.02], button: [0.075, 0.1, 0.036], size: 0.05 });
      art.cap = paintEye(sheet, { x: 862, y: 166, w: 54, h: 54 }, rng, { dots: 60, thread: [0.08, 0.07, 0.03], dot: [0.085, 0.075, 0.036], button: [0.11, 0.1, 0.05], size: 0.26 });
      [['stalk', [0.05, 0.05, 0.02], [0.056, 0.082, 0.018]], ['bud', [0.048, 0.075, 0.017], [0.06, 0.086, 0.021]], ['pod', [0.07, 0.092, 0.036], [0.095, 0.098, 0.042]]].forEach(([name, a, b], i) => { const box = { x: 4, y: 394 + i * 36, w: 500, h: 30 }; paintBark(sheet, box, a, b, rng); art[name] = rectOf(sheet, box); });
      sheet.finish(true); return { sheet, art };
    },
    grown: [
      { leaves: 20, leaf: 0.17, heads: [['flower', 0.56], ['flower', 0.46], ['flower', 0.38], ['bud', 0.42]] },
      { leaves: 22, leaf: 0.16, heads: [['flower', 0.62], ['flower', 0.52], ['flower', 0.43], ['flower', 0.34], ['pod', 0.52], ['bud', 0.36]] },
      { leaves: 16, leaf: 0.14, heads: [['flower', 0.44], ['flower', 0.33], ['bud', 0.36], ['bud', 0.3]] },
      { leaves: 17, leaf: 0.15, heads: [['flower', 0.58], ['flower', 0.42], ['pod', 0.62], ['pod', 0.5]], lodged: 0.18 },
      { leaves: 24, leaf: 0.16, heads: [['flower', 0.5], ['flower', 0.42], ['flower', 0.36], ['flower', 0.29], ['bud', 0.46], ['bud', 0.33]], lodged: 0.08 },
    ] },
  white_windflower: { name: 'wood anemone', grow: anemone,
    sheet: (rng) => {
      const sheet = new Sheet(1024, 512), art = { petal: [], leaf: [] };
      for (let i = 0; i < 3; i++) art.petal.push(paintPetal(sheet, { x: 4 + i * 216, y: 4, w: 208, h: 170 }, rng, { colour: [0.66, 0.665, 0.6], foot: [0.42, 0.47, 0.25], blotch: 0.1, round: 0.2, span: 0.82, width: [[0, 0.16], [0.15, 0.4], [0.4, 0.82], [0.65, 1], [0.85, 0.86], [1, 0.45]] }));
      for (let i = 0; i < 3; i++) art.leaf.push(paintLeaf(sheet, { x: 4 + i * 338, y: 184, w: 330, h: 192 }, 'wedge', [0, 1, 4][i], rng, { leaf: WIND, yellow: i === 2 ? 0.22 : 0 }));
      art.eye = paintEye(sheet, { x: 662, y: 8, w: 164, h: 164 }, rng, { dots: 80, thread: [0.35, 0.36, 0.2], dot: [0.46, 0.31, 0.03], button: [0.13, 0.17, 0.035], size: 0.062 });
      [['stalk', [0.06, 0.05, 0.024], [0.054, 0.082, 0.018]], ['bud', [0.2, 0.23, 0.13], [0.5, 0.5, 0.42]]].forEach(([name, a, b], i) => { const box = { x: 4, y: 394 + i * 36, w: 500, h: 30 }; paintBark(sheet, box, a, b, rng); art[name] = rectOf(sheet, box); });
      sheet.finish(true); return { sheet, art };
    },
    grown: [
      { patch: 0.13, leaves: 9, leafTall: 0.1, leaf: 0.046, heads: [0.25, 0.23, 0.21, 0.24, 0.19, 0.22, 0.17, 0.2].map((h) => ['flower', h]).concat([['bud', 0.17]]) },
      { patch: 0.15, leaves: 12, leafTall: 0.11, leaf: 0.05, heads: [0.27, 0.22, 0.25, 0.2, 0.23, 0.18].map((h) => ['flower', h]).concat([['bud', 0.2], ['bud', 0.16]]) },
      { patch: 0.09, leaves: 7, leafTall: 0.09, leaf: 0.044, heads: [0.22, 0.2, 0.18].map((h) => ['flower', h]).concat([['bud', 0.16]]) },
      { patch: 0.17, leaves: 10, leafTall: 0.1, leaf: 0.047, heads: [0.24, 0.26, 0.21, 0.19, 0.23, 0.2, 0.25, 0.18, 0.22].map((h) => ['flower', h]) },
    ] },
  grass_clumps: { name: 'tussock grass', grow: tussock, floor: 0.2, lean: 0.5,
    sheet: (rng) => grassSheet(rng, {
      live: [{ foot: [0.1, 0.09, 0.034], middle: GREEN, tip: [0.062, 0.082, 0.0125], turn: 0.9 }, { foot: [0.085, 0.085, 0.028], middle: [0.044, 0.073, 0.009], tip: STRAW, turn: 1.02 }, { foot: [0.11, 0.1, 0.04], middle: [0.058, 0.086, 0.0115], tip: STRAW, turn: 0.97 }],
      half: [{ foot: STRAW, middle: OLIVE, tip: STRAW, turn: 0.55 }, { foot: STRAW, middle: GREEN, tip: RUST, turn: 0.72 }],
      dry: [{ foot: [0.12, 0.085, 0.036], middle: STRAW, tip: [0.185, 0.148, 0.07], turn: 0.7 }, { foot: RUST, middle: [0.13, 0.095, 0.04], tip: STRAW, turn: 0.5 }] }),
    grown: [
      { shoots: 3, blades: 115, root: 0.04, length: 0.36, wide: 0.0034, splay: 0.75, droop: 1.35, dry: 0.12, half: 0.16, lean: 0.5 },
      { shoots: 3, blades: 85, root: 0.032, length: 0.29, wide: 0.0032, splay: 0.6, droop: 1.15, dry: 0.16, half: 0.2, lean: 0.8 },
      { shoots: 4, blades: 125, root: 0.048, length: 0.33, wide: 0.0032, splay: 0.95, droop: 1.45, dry: 0.2, half: 0.18, lean: 0.3, stalks: 3, tall: [1.0, 1.35], head: 'plume', headLong: 0.09 },
      { blades: 70, root: 0.025, length: 0.42, wide: 0.004, splay: 0.6, droop: 1.6, dry: 0.08, half: 0.14, lean: 0.6, stalks: 1, tall: [0.9, 1.2], head: 'plume', headLong: 0.1 },
    ] },
  tundra_grass: { name: 'sedge and fell grass', grow: tussock, floor: 0.2, lean: 0.5,
    sheet: (rng) => grassSheet(rng, {
      live: [{ foot: [0.125, 0.085, 0.036], middle: OLIVE, tip: STRAW, turn: 0.82 }, { foot: [0.11, 0.075, 0.032], middle: [0.056, 0.071, 0.012], tip: RUST, turn: 0.9 }],
      half: [{ foot: RUST, middle: [0.095, 0.088, 0.02], tip: STRAW, turn: 0.45 }, { foot: STRAW, middle: OLIVE, tip: STRAW, turn: 0.4 }],
      dry: [{ foot: [0.13, 0.09, 0.038], middle: [0.17, 0.133, 0.06], tip: [0.2, 0.163, 0.082], turn: 0.7 }, { foot: RUST, middle: STRAW, tip: [0.165, 0.128, 0.06], turn: 0.5 }, { foot: RUST, middle: [0.12, 0.074, 0.028], tip: STRAW, turn: 0.75 }] }),
    grown: [
      { shoots: 5, blades: 115, root: 0.05, length: 0.25, wide: 0.0026, splay: 0.8, droop: 0.9, dry: 0.34, half: 0.28, lean: 0.8 },
      { shoots: 4, blades: 105, root: 0.055, length: 0.3, wide: 0.0025, splay: 0.7, droop: 1.0, dry: 0.4, half: 0.25, lean: 1.0, stalks: 5, tall: [1.1, 1.7], head: 'plume', headLong: 0.075 },
      { shoots: 6, blades: 100, root: 0.05, length: 0.21, wide: 0.0032, splay: 0.95, droop: 0.8, dry: 0.28, half: 0.3, lean: 0.4, stalks: 4, tall: [0.9, 1.4], head: 'spike', headLong: 0.03 },
      { shoots: 3, blades: 80, root: 0.04, length: 0.3, wide: 0.0024, splay: 0.45, droop: 0.7, dry: 0.3, half: 0.3, lean: 0.7, stalks: 5, tall: [1.0, 1.35], head: 'cotton', headLong: 0.03 },
    ] },
};
