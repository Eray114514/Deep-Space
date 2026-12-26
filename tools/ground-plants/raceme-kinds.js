// The flowers that turn a whole hillside: tall spikes of many small flowers,
// the lower ones open and the upper ones still in bud. Lupins in whorls over
// their fingered leaves, willowherb on red stems among the edges of the woods.
import { clamp, mix, mix3, noise2, picture, Sheet, smooth } from './sheet.js';
import { blade, paintLeaf } from './leaves.js';
import { paintBark, rectOf } from './ferns.js';
import { add, along, arc, cross, madd, norm, rotate, scale, Shape } from './shape.js';
import { LEAF_FORMS } from '../../src/vegetation/procgen/leaf-form.js';

const range = (rng) => (a, b) => a + rng() * (b - a);
const ring = (a) => [Math.cos(a), 0, Math.sin(a)];
const GOLD = 2.399963;

Object.assign(LEAF_FORMS, {
  // one finger of a lupin's leaf: widest past its middle, blunt with a small point, hardly any veins to see
  finger: { ...LEAF_FORMS.dock, frame: [-0.16, -0.03, 0.32, 1.07], wander: 0.03, lit: 0.42,
    outline: [[0, 0.004], [0.03, 0.01], [0.058, 0.14], [0.092, 0.34], [0.118, 0.56], [0.12, 0.72], [0.098, 0.86], [0.05, 0.96], [0.016, 1], [0, 1.02]],
    teeth: { depth: 0.002, minor: 1, lean: 0.1, share: 0.3 }, veins: { pairs: 7, first: 0.08, last: 0.86, rise: 0.16, arc: 0.03, forks: 0 } },
  // long and narrow, pale along the rib: a willow's, and the herb's that is named for it
  willow: { ...LEAF_FORMS.dock, frame: [-0.15, -0.03, 0.3, 1.07], wander: 0.05, lit: 0.44,
    outline: [[0, 0.004], [0.03, 0.006], [0.07, 0.08], [0.098, 0.24], [0.102, 0.42], [0.088, 0.62], [0.06, 0.8], [0.028, 0.93], [0.009, 0.99], [0, 1.03]],
    teeth: { depth: 0.004, minor: 1, lean: 0.1, share: 0.4 }, veins: { pairs: 12, first: 0.04, last: 0.9, rise: 0.07, arc: 0.03, forks: 0 } },
});

// ---- the parts of the flowers, square on, foot at the left ----
// A petal of a lupin's flower. shape(v): half its width there; shade(v, u): its colour
function paintPart(sheet, box, outline, colour) {
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const v = (x - box.x) / box.w, u = (y - box.y) / box.h * 2 - 1, half = outline(v);
    if (half <= 0 || Math.abs(u) > half) return false;
    const c = colour(v, u / half); out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return true;
  });
  return rectOf(sheet, box);
}
const quad = (shape, rect, at, dir, side, face, length, half, tint, { fold = 0, columns = 1, rows = 1, arch = 0, taper = [1, 1] } = {}) => {
  const list = []; let p = at, d = dir, n = face;
  for (let k = 0; k <= rows; k++) {
    const v = k / rows; list.push({ at: p, side, up: n, half: half * mix(taper[0], taper[1], v), along: v, open: 1, tint });
    d = rotate(dir, side, -arch * v); n = rotate(face, side, -arch * v); p = madd(p, d, length / rows);
  }
  shape.sheet(list, rect, columns, fold);
};

// ---- lupin ----
// A spike: whorl over whorl about its stem, from `from` to the tip of `rows`. look: { hue } the picture of its petals
function spikeOf(shape, art, rows, from, rng, fine, { hue, wide, open, each = 6, gap = 0.0128 }) {
  const between = range(rng), long = rows.at(-1).s - from, metres = rows.metres * long, whorls = Math.round(metres / gap);
  for (let w = 0; w < whorls; w++) {
    const s = w / whorls, q = along(rows, from + long * (s < open ? s : open + (s - open) * (1 - 0.28 * (s - open) / (1 - open)))), turned = w * 0.52 + between(-0.12, 0.12), out = s > open;      // (still in bud)
    const ripe = smooth(open + 0.05, open - 0.32, s), faded = smooth(0.16, 0, s), grown = out ? mix(0.8, 0.34, (s - open) / (1 - open)) : mix(0.74, 1, ripe), many = out ? each - 1 : each;
    for (let k = 0; k < many; k++) {
      const a = turned + k / many * 6.283 + between(-0.13, 0.13), side0 = rotate(q.side, q.along, a), away = norm(cross(side0, q.along)), v = between(0.84, 1.12);
      const lift = out ? mix(0.75, 1.3, (s - open) / (1 - open)) : mix(0.5, 0.05, ripe) + between(-0.12, 0.12), dir = norm(add(scale(away, Math.cos(lift)), scale(q.along, Math.sin(lift)))), face = norm(cross(dir, side0)).map((c, i, n) => c * (n[0] * q.along[0] + n[1] * q.along[1] + n[2] * q.along[2] < 0 ? -1 : 1));
      const at = madd(q.at, away, 0.0014), size = wide * grown * between(0.92, 1.08);
      if (out) { quad(shape, art.bud, at, dir, side0, face, size * 0.95, size * 0.3, [v, v, v], { fold: 0.6, columns: 2 }); continue; }
      const tint = [v * mix(1, 1.12, faded), v * mix(1, 0.92, faded), v * mix(1, 0.8, faded)], foot = madd(at, dir, size * 0.22);
      // the keel and its two wings: a small boat, deepest at the middle
      quad(shape, hue.wing, foot, dir, side0, face, size, size * 0.34, tint, { fold: 1.15, columns: 2 });
      // the banner stands up behind them, its sides thrown back
      const up = norm(add(scale(face, 0.92), scale(dir, between(0.12, 0.34)))), look = norm(cross(side0, up)).map((c, i, n) => c * (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < 0 ? -1 : 1));
      quad(shape, hue.banner, madd(foot, dir, size * 0.1), up, side0, look, size * 0.74, size * 0.44, tint);
    }
  }
}
// Its leaf: ten to fourteen fingers from the end of a long stalk, each a little folded, a shallow funnel together
function palm(shape, art, at, face, r, rng, fine, tint) {
  const between = range(rng), n = 10 + Math.floor(rng() * 4), side = norm(Math.abs(face[1]) > 0.96 ? [1, 0, 0] : [face[2], 0, -face[0]]), turned = between(0, 6.283);
  for (let k = 0; k < n; k++) {
    const a = turned + k / n * 6.0 + between(-0.05, 0.05), flat = rotate(side, face, a), rise = 0.32 + between(-0.12, 0.12), dir = norm(add(scale(flat, Math.cos(rise)), scale(face, Math.sin(rise)))), up = norm(add(scale(face, Math.cos(rise)), scale(flat, -Math.sin(rise)))), v = between(0.88, 1.12);
    blade(shape, art.leaf[Math.floor(rng() * art.leaf.length)], at, dir, up, r * between(0.84, 1.06) * (1 - 0.16 * Math.abs(k / n - 0.5)), { arch: between(0.3, 0.7), fold: -0.34, rows: fine ? 2 : 1, columns: fine ? 2 : 1, tint: tint.map((c) => c * v) });
  }
}
function lupin(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283), hue = art.hues[G.hue];
  G.spikes.forEach(([tall, long], i) => {
    const a = turned + i * GOLD + between(-0.4, 0.4), r = G.spread * Math.sqrt((i + 0.4) / G.spikes.length), lean = between(0.03, 0.16) + 0.5 * r, bow = between(-0.1, 0.14), metres = tall * between(0.94, 1.06), n = 12;
    const rows = arc([Math.cos(a) * r, 0, Math.sin(a) * r], a + between(-0.5, 0.5), metres, n, (s) => lean * (1 - 0.5 * s) + bow * Math.sin(s * 3.1), (s) => 0.4 * s); rows.metres = metres;
    const from = 1 - long / metres;
    shape.stem((fine ? rows.filter((_, k) => k % 2 === 0) : [rows[0], rows[6], rows[n]]).map((q) => q.at), 0.0034, 0.0012, art.stalk, [1, 1, 1], fine ? 4 : 2);
    if (fine) spikeOf(shape, art, rows, from, rng, true, { hue, wide: G.flower, open: G.open + between(-0.08, 0.08) });
    else {
      const foot = along(rows, from), tip = rows.at(-1), dir = norm(tip.at.map((v, k) => v - foot.at[k])), span = Math.hypot(...tip.at.map((v, k) => v - foot.at[k])) * hue.spike.over;
      for (const q of [0, 1.047, 2.094]) { const side = rotate(foot.side, dir, q + a), face = norm(cross(dir, side)); shape.sheet([0, 1].map((s) => ({ at: madd(foot.at, dir, span * s), side, up: norm(add(scale(dir, 1), scale(face, 0.12))), half: Math.max(span * hue.spike.aspect, G.flower * 1.62), along: s, open: 1, tint: [0.92, 0.92, 0.92] })), hue.spike.rect, 1); }
    }
    // the leaves up its stem
    for (const s of [0.3, 0.44, 0.57]) {
      const q = along(rows, Math.min(from - 0.05, s * between(0.85, 1.1))), out = ring(a + s * 17 + between(-0.6, 0.6)), reach = G.leaf * between(1.0, 1.7), end = madd(madd(q.at, out, reach * 0.8), [0, 1, 0], reach * 0.55), v = between(0.86, 1.12);
      shape.stem([q.at, madd(madd(q.at, out, reach * 0.42), [0, 1, 0], reach * 0.36), end], 0.0013, 0.0009, art.stalk, [1, 1, 1], fine ? 3 : 2);
      leafAt(shape, art, end, norm(add(scale(out, 0.45), [0, 1, 0])), G.leaf * between(0.7, 0.95), rng, fine, [v, v, v]);
    }
  });
  for (let i = 0; i < G.leaves; i++) {
    const a = turned + i * GOLD + between(-0.35, 0.35), rank = (i + 0.5) / G.leaves, out = ring(a), high = G.high * mix(1, 0.42, rank) * between(0.82, 1.14), lean = mix(0.3, 1.05, rank) + between(-0.1, 0.1);
    const rows = arc([out[0] * 0.02, 0, out[2] * 0.02], a, high / Math.max(0.55, Math.cos(lean * 0.8)), 4, (s) => lean * (0.7 + 0.4 * s)), end = rows.at(-1), v = between(0.8, 1.12);
    shape.stem([rows[0].at, rows[2].at, end.at], 0.0017, 0.001, art.stalk, [1, 1, 1], fine ? 3 : 2);
    leafAt(shape, art, end.at, norm(add(scale(out, mix(0.2, 0.75, rank)), [between(-0.15, 0.15), 1, between(-0.15, 0.15)])), G.leaf * between(0.85, 1.2), rng, fine, [v * between(0.96, 1.08), v, v]);
  }
  return shape;
}
function leafAt(shape, art, at, face, r, rng, fine, tint) {
  if (fine) { palm(shape, art, at, face, r, rng, true, tint); return; }
  const side = norm(Math.abs(face[1]) > 0.96 ? [1, 0, 0] : [face[2], 0, -face[0]]), other = norm(cross(face, side));
  shape.sheet([-1, 1].map((k) => ({ at: madd(madd(at, other, k * r), face, r * 0.22), side, up: face, half: r, along: (k + 1) / 2, tint })), art.palm, 1); rng(); rng();
}

// ---- willowherb ----
function herb(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283);
  G.stems.forEach(([tall, state], i) => {
    const a = turned + i * GOLD + between(-0.4, 0.4), r = i ? G.spread * Math.sqrt(i / G.stems.length) : 0.02, metres = tall * between(0.95, 1.05), lean = between(0.02, 0.1), bow = between(-0.08, 0.1), n = 14;
    const rows = arc([Math.cos(a) * r, 0, Math.sin(a) * r], a + between(-1, 1), metres, n, (s) => lean + bow * Math.sin(s * 3.1) + 0.16 * smooth(0.86, 1, s), (s) => 0.5 * s), foot = state.from;
    shape.stem((fine ? rows.filter((_, k) => k % 2 === 0) : [rows[0], rows[7], rows[n]]).map((q) => q.at), 0.0038, 0.0011, art.stalk, [1, 1, 1], fine ? 4 : 2);
    // leaves all the way up to the flowers, a spiral, the lowest gone yellow
    const many = Math.round((foot - 0.06) * metres / G.step);
    for (let k = 0; k < many; k++) {
      const s = 0.06 + (foot - 0.06) * (k + 0.5) / many, q = along(rows, s), b = turned + k * GOLD * 0.985 + between(-0.2, 0.2), out = ring(b), rise = mix(-0.1, 0.62, s / foot) + between(-0.16, 0.16), v = between(0.84, 1.12), old = s < 0.16 && rng() < 0.6;
      const long = G.leaf * (s < 0.2 ? mix(0.55, 1, s / 0.2) : mix(1, 0.62, smooth(0.6, 1, s / foot))) * between(0.86, 1.1), dir = norm(add(scale(out, Math.cos(rise)), [0, Math.sin(rise), 0])), up = norm(add(scale(out, -Math.sin(rise)), [0, Math.cos(rise), 0]));
      if (!fine && k % 2) continue;
      blade(shape, old ? art.old : art.leaf[k % art.leaf.length], q.at, dir, rotate(up, dir, between(-0.4, 0.4)), long, fine ? { arch: between(0.5, 1.0), fold: -0.22, rows: 3, columns: 2, twist: between(-0.3, 0.3), tint: [v, v, v] } : { arch: 0.7, rows: 1, columns: 1, tint: [v, v, v], fold: 0 });
    }
    if (fine) { plume(shape, art, rows, metres, state, rng, G); return; }
    const from = along(rows, foot), tip = rows.at(-1), dir = norm(tip.at.map((v, k) => v - from.at[k])), pic = art.plumes[state.look], span = Math.hypot(...tip.at.map((v, k) => v - from.at[k])) * pic.over;
    for (const q of [0, 1.047, 2.094]) { const side = rotate(from.side, dir, q + a), face = norm(cross(dir, side)); shape.sheet([0, 1].map((s) => ({ at: madd(from.at, dir, span * s - pic.back * span), side, up: norm(add(scale(dir, 1), scale(face, 0.12))), half: span * pic.aspect, along: s, open: 1, tint: [1, 1, 1] })), pic.rect, 1); }
  });
  return shape;
}
// Its flowers: long pods below, a loose cone of open ones over them, drooping buds to the tip
function plume(shape, art, rows, metres, { from, open }, rng, G) {
  const between = range(rng), long = (1 - from) * metres, many = Math.round(long / 0.0042);
  for (let k = 0; k < many; k++) {
    const s = (k + between(0, 0.6)) / many, q = along(rows, from + (1 - from) * s), a = k * GOLD + between(-0.25, 0.25), away = rotate(q.side, q.along, a), v = between(0.82, 1.14);
    if (s < open[0]) {                                   // gone over: a pod, slim and red, standing out and up
      if (k % 2) continue; const dir = norm(add(scale(away, 0.72), scale(q.along, 0.7))), pod = mix(0.055, 0.03, s / open[0]) * between(0.85, 1.1);
      shape.stem([q.at, madd(madd(q.at, dir, pod * 0.5), q.along, pod * 0.08), madd(madd(q.at, dir, pod), q.along, pod * 0.22)], 0.0011, 0.0006, art.pod, [v, v, v], 3); continue;
    }
    if (s < open[1]) {                                   // open: four petals that face outward on a red stalk
      const t = (s - open[0]) / (open[1] - open[0]), rise = mix(0.02, 0.5, t) + between(-0.16, 0.16), dir = norm(add(scale(away, Math.cos(rise)), scale(q.along, Math.sin(rise)))), reach = mix(0.03, 0.017, t) * between(0.88, 1.12), at = madd(q.at, dir, reach), size = G.flower * mix(1, 0.8, t) * between(0.9, 1.1);
      const face = norm(add(dir, [between(-0.25, 0.25), between(-0.12, 0.3), between(-0.25, 0.25)])), side0 = norm(Math.abs(face[1]) > 0.95 ? [1, 0, 0] : [face[2], 0, -face[0]]), side = rotate(side0, face, between(-0.5, 0.5)), up = norm(cross(face, side));
      shape.stem([q.at, at], 0.0008, 0.0009, art.pod, [v, v, v], 2);
      shape.sheet([-1, 0, 1].map((c) => ({ at: madd(madd(at, up, c * size), face, Math.abs(c) * size * 0.26), side, up: face, half: size, along: (c + 1) / 2, tint: [v, v, v] })), art.flowers[k % art.flowers.length], 2, -0.26); continue;
    }
    const t = (s - open[1]) / (1 - open[1]), droop = mix(-0.5, 0.95, smooth(0.15, 0.95, t)) + between(-0.2, 0.2), dir = norm(add(scale(away, Math.cos(droop)), scale(q.along, Math.sin(droop)))), stalk = mix(0.012, 0.002, t), bud = mix(0.015, 0.005, t), at = madd(q.at, away, stalk), side = norm(cross(q.along, dir));
    if (t < 0.7) shape.stem([q.at, at], 0.0007, 0.0007, art.pod, [v, v, v], 2);
    quad(shape, art.bud, at, dir, side, norm(cross(dir, side)), bud, bud * 0.2, [v, v, v], { fold: 0.5, columns: 2 });
  }
}

// ---- their sheets ----
// The picture of one spike, drawn from the spike itself, for the lighter mesh
function portrait(sheet, box, shape, long, half) {
  const scaled = box.w / long, shot = picture(shape, sheet, { right: [0, 1, 0], up: [1, 0, 0], forward: [0, 0, -1], centre: [0, long / 2, 0], scale: scaled }, box.w, box.h, 3, 0.38);
  sheet.place(shot, box.x, box.y);
  return { rect: rectOf(sheet, box), aspect: box.h / box.w / 2, over: 1, half };
}
const HUES = {
  violet: { petal: [0.15, 0.1, 0.238], deep: [0.076, 0.045, 0.138], pale: [0.4, 0.35, 0.53] },
  blue: { petal: [0.127, 0.104, 0.246], deep: [0.06, 0.047, 0.145], pale: [0.42, 0.41, 0.58] },
  plum: { petal: [0.186, 0.108, 0.232], deep: [0.1, 0.05, 0.134], pale: [0.45, 0.37, 0.52] },
};
const LUPIN = [0.042, 0.078, 0.0155], ROSEBAY = [0.043, 0.074, 0.0125];
export const RACEMES = {
  hill_lupin: { name: 'lupin', grow: lupin, floor: 0.5,
    sheet: (rng) => {
      const sheet = new Sheet(1024, 1024), art = { leaf: [], hues: {} }, noise = noise2(rng);
      for (let i = 0; i < 3; i++) art.leaf.push(paintLeaf(sheet, { x: 4, y: 4 + i * 104, w: 330, h: 98 }, 'finger', i * 2, rng, { leaf: i === 2 ? [0.05, 0.081, 0.018] : LUPIN, yellow: 0 }));
      [['stalk', [0.07, 0.078, 0.03], [0.062, 0.088, 0.028]]].forEach(([name, a, b], i) => { const box = { x: 344, y: 4 + i * 36, w: 330, h: 30 }; paintBark(sheet, box, a, b, rng); art[name] = rectOf(sheet, box); });
      // a bud: green at its foot, the colour just showing at its tip
      const bud = { x: 344, y: 44, w: 120, h: 60 }; art.bud = paintPart(sheet, bud, (v) => Math.sin(Math.PI * (0.1 + 0.84 * v)) ** 0.8, (v, u) => mix3([0.1, 0.125, 0.05], [0.15, 0.13, 0.26], smooth(0.35, 0.95, v + 0.1 * u * u)).map((c) => c * (1.1 - 0.35 * u * u)));
      Object.entries(HUES).forEach(([name, { petal, deep, pale }], i) => {
        const y = 330 + i * 172, wing = { x: 4, y, w: 200, h: 100 }, banner = { x: 212, y, w: 150, h: 150 };
        const hue = art.hues[name] = {
          wing: paintPart(sheet, wing, (v) => Math.min(1, 0.5 + 2.4 * v) * Math.sqrt(clamp(1 - ((v - 0.36) / 0.64) ** 2)) ** (v > 0.36 ? 1 : 0), (v, u) => { const line = noise(v * 5 + i * 9, u * 9), c = mix3(mix3(pale, petal, smooth(0.0, 0.3, v)), deep, 0.35 * smooth(0.7, 1, v) + 0.2 * Math.max(0, line)); return c.map((q) => q * (1.18 - 0.4 * Math.abs(u)) * (1 + 0.16 * line)); }),
          banner: paintPart(sheet, banner, (v) => Math.sqrt(clamp(1 - ((v - 0.52) / 0.5) ** 2)), (v, u) => { const line = noise(v * 3 + 20, u * 12 + i * 7), c = mix3(mix3(petal, pale, 0.75 * smooth(0.3, 0.05, Math.hypot(u * 0.9, (v - 0.42) * 1.6))), deep, 0.5 * smooth(0.6, 1, Math.abs(u)) + 0.25 * smooth(0.2, 0, v)); return c.map((q) => q * (1 + 0.2 * line)); }) };
        hue.box = { x: 372, y, w: 640, h: 112 };
      });
      sheet.finish(true);
      for (const [name, hue] of Object.entries(art.hues)) {
        const own = new Shape(), rows = arc([0, 0, 0], 0, 0.22, 12, () => 0); rows.metres = 0.22;
        own.stem(rows.map((q) => q.at), 0.0028, 0.0012, art.stalk, [1, 1, 1], 4); spikeOf(own, art, rows, 0, rng, true, { hue, wide: 0.0155, open: 0.62 });
        own.lean(0.35); for (let k = 0; k < own.c.length; k += 3) { const x = own.p[k], light = 0.74 + 0.26 * clamp(own.n[k + 1]) + 0.12 * clamp(Math.abs(x) / 0.014); for (let c = 0; c < 3; c++) own.c[k + c] *= light; }
        hue.spike = portrait(sheet, hue.box, own, 0.235, 0.02); hue.spike.over = 0.235 / 0.22; void name;
      }
      const one = new Shape(); palm(one, art, [0, 0, 0], [0, 0, -1], 0.5, rng, true, [1, 1, 1]);
      const box = { x: 700, y: 4, w: 300, h: 300 }; sheet.place(picture(one, sheet, { right: [0, 1, 0], up: [1, 0, 0], forward: [0, 0, -1], centre: [0, 0, 0], scale: 300 / 1.02 }, 300, 300, 3, 0.38), box.x, box.y); art.palm = rectOf(sheet, box);
      sheet.finish(true); return { sheet, art };
    },
    grown: [
      { hue: 'violet', spread: 0.21, flower: 0.0205, open: 0.78, leaves: 14, leaf: 0.066, high: 0.36, spikes: [[0.72, 0.25], [0.66, 0.23], [0.7, 0.24], [0.58, 0.2], [0.63, 0.21], [0.54, 0.17], [0.67, 0.22], [0.6, 0.19]] },
      { hue: 'blue', spread: 0.23, flower: 0.0205, open: 0.74, leaves: 15, leaf: 0.063, high: 0.34, spikes: [[0.68, 0.24], [0.71, 0.25], [0.61, 0.21], [0.64, 0.23], [0.55, 0.18], [0.59, 0.2], [0.5, 0.15], [0.66, 0.22], [0.57, 0.18]] },
      { hue: 'violet', spread: 0.19, flower: 0.02, open: 0.85, leaves: 12, leaf: 0.064, high: 0.33, spikes: [[0.78, 0.29], [0.64, 0.22], [0.58, 0.19], [0.69, 0.24], [0.73, 0.25], [0.61, 0.2]] },
      { hue: 'plum', spread: 0.21, flower: 0.0205, open: 0.78, leaves: 14, leaf: 0.065, high: 0.35, spikes: [[0.7, 0.25], [0.65, 0.23], [0.59, 0.19], [0.67, 0.24], [0.55, 0.17], [0.63, 0.21], [0.72, 0.25]] },
      { hue: 'blue', spread: 0.21, flower: 0.02, open: 0.7, leaves: 15, leaf: 0.067, high: 0.37, spikes: [[0.66, 0.23], [0.54, 0.18], [0.6, 0.21], [0.48, 0.15], [0.57, 0.19], [0.63, 0.22], [0.69, 0.23]] },
    ] },
  rosebay: { name: 'rosebay willowherb', grow: herb, floor: 0.5,
    sheet: (rng) => {
      const sheet = new Sheet(1024, 1024), art = { leaf: [], flowers: [], plumes: {} }, noise = noise2(rng), RED = [0.12, 0.03, 0.036];
      for (let i = 0; i < 3; i++) art.leaf.push(paintLeaf(sheet, { x: 4, y: 4 + i * 96, w: 420, h: 90 }, 'willow', i * 2, rng, { leaf: i === 2 ? [0.05, 0.075, 0.014] : ROSEBAY, yellow: 0 }));
      art.old = paintLeaf(sheet, { x: 432, y: 4, w: 420, h: 90 }, 'willow', 5, rng, { leaf: ROSEBAY, yellow: 0.8, brown: 0.3 });
      [['stalk', [0.1, 0.05, 0.035], [0.088, 0.074, 0.03]], ['pod', [0.13, 0.036, 0.05], [0.115, 0.045, 0.06]]].forEach(([name, a, b], i) => { const box = { x: 432, y: 104 + i * 36, w: 420, h: 30 }; paintBark(sheet, box, a, b, rng); art[name] = rectOf(sheet, box); });
      art.bud = paintPart(sheet, { x: 860, y: 4, w: 150, h: 60 }, (v) => Math.sin(Math.PI * (0.06 + 0.9 * v)) ** 0.7, (v, u) => mix3(RED, [0.22, 0.035, 0.1], v).map((c) => c * (1.15 - 0.4 * u * u)));
      // an open flower: four broad petals that narrow to a claw, the dark sepals between them, pale stamens over the middle
      for (let i = 0; i < 3; i++) {
        const box = { x: 432 + i * 190, y: 178, w: 184, h: 184 }, cx = box.x + 92, cy = box.y + 92, spin = rng() * 0.3, petals = [0.62, 2.2, 3.86, 5.4].map((a) => [a + (rng() - 0.5) * 0.2, 0.86 + 0.12 * rng(), 0.9 + 0.2 * rng()]), hairs = Array.from({ length: 8 }, () => [rng() * 6.283, 0.24 + 0.24 * rng()]);
        const pink = [[0.39, 0.083, 0.3], [0.35, 0.068, 0.28], [0.425, 0.112, 0.335]][i];
        sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
          const u = (x - cx) / 90, v = (y - cy) / 90, d = Math.hypot(u, v), a = Math.atan2(v, u) + spin; let c = null;
          for (let k = 0; k < 4; k++) { const e = Math.atan2(Math.sin(a - k * 1.571 - 0.785), Math.cos(a - k * 1.571 - 0.785)); if (d < 0.8 && Math.abs(e) * d < 0.045 * Math.sin(Math.PI * clamp(d / 0.8))) c = [0.17, 0.032, 0.075]; }
          for (const [at, long, wide] of petals) {
            const e = Math.atan2(Math.sin(a - at), Math.cos(a - at)), along_ = d * Math.cos(e) / long, across = d * Math.sin(e); if (along_ <= 0.02 || Math.cos(e) < 0) continue;
            const half = 0.36 * wide * smooth(0, 0.62, along_) * Math.sqrt(clamp(1 - ((along_ - 0.62) / 0.38) ** 2)) ** (along_ > 0.62 ? 1 : 0) + 0.02, notch = 0.06 * Math.exp(-((across / 0.07) ** 2));
            if (Math.abs(across) < half && along_ < 1 - notch) { const vein = noise(across * 26 + k0(at), along_ * 3); c = mix3(pink, [0.68, 0.34, 0.52], 0.3 * smooth(0.45, 0, along_)).map((q) => q * (1 + 0.2 * vein - 0.22 * Math.abs(across) / half)); }
          }
          for (const [at, long] of hairs) { const e = Math.atan2(Math.sin(a - at), Math.cos(a - at)); if (d < long && Math.abs(e) * d < 0.013) c = [0.6, 0.42, 0.5]; if (Math.hypot(u - Math.cos(at - spin) * long, v - Math.sin(at - spin) * long) < 0.05) c = [0.2, 0.1, 0.1]; }
          if (!c) return false; out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return true;
        });
        art.flowers.push(rectOf(sheet, box));
      }
      sheet.finish(true);
      Object.entries(STATES).forEach(([name, state], i) => {
        const metres = 1.1, own = new Shape(), rows = arc([0, -state.from * metres, 0], 0, metres, 14, () => 0), long = (1 - state.from) * metres, box = { x: 4, y: 376 + i * 212, w: 1010, h: 206 };
        own.stem([[0, 0, 0], [0, long, 0]], 0.0022, 0.0011, art.stalk, [1, 1, 1], 4); plume(own, art, rows, metres, state, rng, { flower: 0.0135 });
        own.lean(0.35); for (let k = 0; k < own.c.length; k += 3) { const light = 0.72 + 0.3 * clamp(own.n[k + 1]) + 0.1 * clamp(Math.hypot(own.p[k], own.p[k + 2]) / 0.04); for (let c = 0; c < 3; c++) own.c[k + c] *= light; }
        const span = long * 1.1, shot = picture(own, sheet, { right: [0, 1, 0], up: [1, 0, 0], forward: [0, 0, -1], centre: [0, long / 2, 0], scale: box.w / span }, box.w, box.h, 3, 0.38); sheet.place(shot, box.x, box.y);
        art.plumes[name] = { rect: rectOf(sheet, box), aspect: box.h / box.w / 2, over: 1.1, back: 0.05 / 1.1 };
      });
      sheet.finish(true); return { sheet, art };
    },
    grown: null },
};
const k0 = (a) => a * 7.3;
const STATES = {
  young: { look: 'young', from: 0.68, open: [0.0, 0.5] },
  full: { look: 'full', from: 0.62, open: [0.12, 0.66] },
  late: { look: 'late', from: 0.56, open: [0.4, 0.82] },
};
const { young, full, late } = STATES;
RACEMES.rosebay.grown = [
  { spread: 0.2, step: 0.019, leaf: 0.118, flower: 0.0148, stems: [[1.12, full], [0.98, full], [0.86, young], [1.05, late]] },
  { spread: 0.17, step: 0.02, leaf: 0.112, flower: 0.0142, stems: [[1.2, late], [1.04, full], [0.92, full]] },
  { spread: 0.22, step: 0.019, leaf: 0.122, flower: 0.0148, stems: [[1.02, young], [1.14, full], [0.92, young], [0.8, young], [1.06, full]] },
  { spread: 0.13, step: 0.02, leaf: 0.108, flower: 0.0142, stems: [[1.26, full], [1.0, late], [1.1, full]] },
  { spread: 0.2, step: 0.02, leaf: 0.115, flower: 0.0145, stems: [[1.08, full], [1.16, full], [0.95, late], [0.88, full]] },
];
