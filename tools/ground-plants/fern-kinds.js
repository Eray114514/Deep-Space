// The three ferns of the ground, by measure. Lengths in metres, angles in
// degrees; a frond is told from the crown outward. Colours are the reflectance
// of the living leaf: a fern in the sun turns back about twice as much green as
// red and still a fifth as much blue, for its skin shines whatever is inside.
import { picture, Sheet, skySeen, viewFrom } from './sheet.js';
import { frondSheet, growCrozier, growFrond, paintBark, paintComb, rectOf, table } from './ferns.js';
import { Shape } from './shape.js';

const LADY = {
  id: 'lady_fern', size: [2048, 2624], stalk: 0.0034, typical: 0.85,
  comb: { box: [1024, 300], pairs: 20, first: 0.03, offset: 0.35, lean: [10, 32], fill: 0.98, bent: 0.06, blunt: 4.5, taper: 0.62, foot: 0.45, rib: 0.0035,
    lobes: 6, depth: 0.42, teeth: 0.07, slant: 0.5, reach: table([[0, 0.118], [0.14, 0.14], [0.5, 0.106], [0.82, 0.05], [1, 0.008]]) },
  looks: { leaf: [0.0365, 0.076, 0.0066], rib: [0.066, 0.1, 0.017], dead: [0.068, 0.041, 0.0125] },
  blade: { pairs: 25, foot: 0.19, crowd: 1.35, offset: 0.4, wide: 0.205, profile: table([[0, 0.5], [0.16, 0.8], [0.4, 1], [0.7, 0.68], [0.9, 0.27], [1, 0.07]]),
    angle: [-6, 48], lift: 3, loose: 8, roll: 18, turn: -12, droop: 0.62 },
  detail: { long: 0.085, short: 0.036, columns: true },
  flat: { rows: 5, columns: 2, fold: 0.16, box: [1016, 460], leaves: 3 },
};

const BRACKEN = {
  id: 'bracken_fern', size: [1024, 1024], stalk: 0.0042, typical: 1.15,
  comb: { box: [256, 96], pairs: 11, first: 0.02, offset: 0.12, lean: [4, 24], fill: 0.93, bent: 0.05, blunt: 5, taper: 0.8, foot: 1.12, rib: 0.007,
    reach: table([[0, 0.16], [0.12, 0.176], [0.6, 0.138], [0.88, 0.07], [1, 0.016]]) },
  looks: { leaf: [0.042, 0.0745, 0.007], rib: [0.08, 0.104, 0.021], dead: [0.076, 0.043, 0.0125] },
  blade: { pairs: 9, foot: 0.4, crowd: 1.45, offset: 0.08, wide: 0.56, profile: table([[0, 0.96], [0.12, 1], [0.45, 0.66], [0.8, 0.24], [1, 0.05]]),
    angle: [12, 50], lift: -2, loose: 6, roll: 9, turn: 0, droop: 0.34,
    side: { end: 0.76, gap: 0.0205, offset: 0.1, wide: 0.205, profile: table([[0, 0.92], [0.12, 1], [0.6, 0.74], [1, 0.4]]), angle: [6, 32], lower: 1.12, loose: 7, roll: 12, droop: 0.32 } },
  detail: { long: 0.2, short: 0.055, columns: false },
  flat: { rows: 6, columns: 4, fold: 0.24, box: [508, 508], leaves: 1 },
};

const LEATHER = {
  id: 'leather_fern', size: [1024, 1152], stalk: 0.0046, typical: 0.6,
  comb: { box: [256, 148], pairs: 5, first: 0.05, offset: 0.4, lean: [32, 48], fill: 1.5, bent: 0.05, blunt: 3, taper: 0.74, foot: 0.62, rib: 0.007,
    lobes: 2, depth: 0.16, teeth: 0.1, slant: 0.7, reach: table([[0, 0.23], [0.2, 0.285], [0.6, 0.215], [0.86, 0.12], [1, 0.03]]) },
  looks: { leaf: [0.034, 0.064, 0.0056], rib: [0.058, 0.09, 0.015], dead: [0.07, 0.043, 0.0135] },
  blade: { pairs: 8, foot: 0.32, crowd: 1.25, offset: 0.3, wide: 0.5, profile: table([[0, 0.94], [0.1, 1], [0.45, 0.68], [0.8, 0.28], [1, 0.07]]),
    angle: [16, 48], lift: 4, loose: 7, roll: 12, turn: -4, droop: 0.4,
    side: { end: 0.6, gap: 0.05, offset: 0.4, wide: 0.52, profile: table([[0, 0.8], [0.15, 1], [0.6, 0.74], [1, 0.42]]), angle: [16, 36], lower: 1.1, loose: 8, roll: 14, droop: 0.3 } },
  detail: { long: 0.2, short: 0.05, columns: false },
  flat: { rows: 4, columns: 2, fold: 0.22, box: [508, 508], leaves: 1 },
};

const times = (c, v) => c.map((x, i) => x * (Array.isArray(v) ? v[i] : v));

// Everything a fern wears: its combs, its stalk, and its fronds laid flat.
export function dressFern(kind, rng) {
  const sheet = new Sheet(...kind.size), [w, h] = kind.comb.box, L = kind.looks, art = {}, per = kind.size[0] / 1024, small = w < 400 * per;
  const looks = {
    leaf: [{}, { ruffle: 4 }, { bitten: 0.16, singed: 0.12, gone: 0.03 }, { spots: 0.12, singed: 0.1 }],
    young: [{ leaf: times(L.leaf, [1.28, 1.34, 1.15]), rib: times(L.rib, 1.2), thin: 0.86, bitten: 0, singed: 0 }],
    old: [{ leaf: [0.1, 0.092, 0.0105], rib: times(L.rib, 1.1), spots: 0.42, singed: 0.5, gone: 0.05 }, { leaf: [0.063, 0.079, 0.0085], spots: 0.3, singed: 0.35, bitten: 0.15, gone: 0.06 }],
    dead: [{ leaf: L.dead, rib: times(L.dead, 0.8), thin: 0.62, curl: 0.3, ruffle: 14, gone: 0.16, bitten: 0.3, singed: 0 }],
  };
  let at = 0;
  const slot = (bw, bh) => { const box = small ? { x: (at % 2) * 260 * per + 1, y: Math.floor(at / 2) * (bh + 5 * per) + 2, w: bw, h: bh } : { x: 1, y: at * (bh + 4 * per) + 1, w: bw, h: bh }; at++; return box; };
  for (const [name, list] of Object.entries(looks)) for (const own of small ? [...list, ...list.slice(0, 2)] : list) {
    const box = slot(w, h), open = paintComb(sheet, box, kind.comb, rng, { ...L, ...own }, per);
    (art[name] ||= []).push({ rect: rectOf(sheet, box), aspect: h / w / 2, open });
  }
  const low = small ? 2 + Math.ceil(at / 2) * (h + 5 * per) : at * (h + 4 * per);
  if (low > kind.size[1] - 62 * per) throw new Error(`${kind.id}: the combs run down to ${low}, into the stalks`);
  const bark = { x: 1, y: kind.size[1] - 62 * per, w: 508 * per, h: 26 * per }, wool = { x: 1, y: kind.size[1] - 31 * per, w: 508 * per, h: 28 * per };
  paintBark(sheet, bark, times(L.dead, 0.75), times(L.rib, 0.92), rng, times(L.dead, 0.6), per);
  paintBark(sheet, wool, times(L.rib, 0.9), times(L.rib, 1.2), rng, times(L.dead, 0.9), per);
  art.bark = rectOf(sheet, bark); art.wool = rectOf(sheet, wool);
  kind.art = art;
  sheet.finish();

  // the fronds laid flat, for the plant across a clearing
  const F = kind.flat, [bw, bh] = F.box, from = 0.9, size = kind.typical, foot = kind.blade.foot * from, span = (1 - foot) * size;
  const shots = [];
  for (let i = 0; i <= F.leaves; i++) {
    const frond = new Shape(), old = i === F.leaves;
    growFrond(frond, { ...kind, blade: { ...kind.blade } }, { from: [0, 0, 0], azimuth: 0, length: size, age: old ? 0.93 : 0.45, flat: true }, rng);
    const scale = bw / span / 1.005;
    shots.push({ old, shot: picture(frond, sheet, { right: [1, 0, 0], up: [0, 0, -1], forward: [0, 1, 0], centre: [foot * size + span / 2, 0, 0], scale }, bw, bh, 3, 0.35), scale });
  }
  kind.flat = { ...F, leaf: [] };
  shots.forEach(({ old, shot, scale }, i) => {
    const box = { x: 514 * per, y: 1 + i * (bh + 4 * per), w: bw, h: bh };
    sheet.place(shot, box.x, box.y);
    // how far the picture reaches to its sides, along the frond
    const N = 16, width = Array.from({ length: N + 1 }, (_, k) => {
      let most = 0;
      for (let x = Math.max(0, Math.floor((k - 1) / N * shot.sw)); x < Math.min(shot.sw, Math.ceil((k + 1) / N * shot.sw)); x++) for (let y = 0; y < shot.sh; y++) if (shot.on[y * shot.sw + x]) most = Math.max(most, Math.abs(y + 0.5 - shot.sh / 2));
      return Math.min(1, most / (shot.sh / 2) + 0.03);
    });
    const open = (v) => { const x = v * N, k = Math.min(N - 1, Math.floor(x)); return width[k] + (width[k + 1] - width[k]) * (x - k); };
    const entry = { rect: rectOf(sheet, box), from, half: bh / 2 / scale / size, open };
    if (old) kind.flat.old = entry; else kind.flat.leaf.push(entry);
  });
  sheet.finish(true);
  return sheet;
}

// A plant: how many fronds, how long, how far they have come down, and how its own green
// lies to that of its kind: the pale one has just come up, the deep one stands in the shade.
function crown(kind, rng, { fronds, length, rise = [0.12, 0.62], fall = [0.95, 1.95], power = 1.5, dead = 0, croziers = 0, lopsided = 0, spread = 0.012, ages = [0, 1], green = null }) {
  const near = new Shape(), mid = new Shape(), between = (a, b) => a + rng() * (b - a), turned = rng() * 6.283;
  for (let i = 0; i < fronds + dead; i++) {
    const rank = fronds > 1 ? Math.min(1, i / (fronds - 1)) : 0.5, gone = i >= fronds;
    const azimuth = turned + i * 2.399963 + between(-0.3, 0.3) + lopsided * Math.sin(i * 2.4 + 1);
    const own = length * between(0.82, 1.08) * (0.78 + 0.22 * Math.sin(Math.PI * (0.2 + 0.7 * rank))) * (gone ? 0.8 : 1);
    const F = { from: [Math.cos(azimuth) * spread, 0.004, Math.sin(azimuth) * spread], azimuth, length: own, power: power * between(0.85, 1.25), wave: between(-0.05, 0.05), swing: between(-0.4, 0.4), dead: gone,
      age: gone ? 1 : ages[0] + (ages[1] - ages[0]) * Math.min(1, Math.max(0, rank + between(-0.12, 0.12))),
      tilt: gone ? [1.25, 1.75] : [rise[0] + (rise[1] - rise[0]) * rank + between(-0.08, 0.08), fall[0] + (fall[1] - fall[0]) * rank ** 1.3 + between(-0.18, 0.18)] };
    const rows = growFrond(near, kind, F, rng);
    frondSheet(mid, kind, F, rows, rng, kind.flat.columns);
  }
  for (let i = 0; i < croziers; i++) {
    const a = rng() * 6.283, tall = length * between(0.22, 0.5), from = [Math.cos(a) * spread * 1.6, 0, Math.sin(a) * spread * 1.6];
    const bow = rng(); growCrozier(near, kind, from, a, tall, () => bow, true); growCrozier(mid, kind, from, a, tall, () => bow, false);
  }
  if (green) { near.tinted(green); mid.tinted(green); }
  return { near, mid };
}

export const FERNS = {
  lady_fern: { kind: LADY, grown: [
    { green: [1, 1, 1], fronds: 11, length: 1.12, croziers: 2, dead: 1 },
    { green: [1.14, 1.1, 0.94], fronds: 8, length: 0.82, rise: [0.4, 0.95], fall: [1.35, 2.05], power: 1.1, dead: 1 },
    { green: [0.72, 0.78, 0.78], fronds: 9, length: 0.98, rise: [0.1, 0.7], fall: [1.0, 2.1], croziers: 1, lopsided: 0.5 },
    { green: [1.34, 1.24, 0.94], fronds: 7, length: 0.66, rise: [0.08, 0.5], fall: [0.8, 1.7], croziers: 3, ages: [0, 0.8] },
    { green: [1.04, 0.93, 0.8], fronds: 9, length: 0.74, rise: [0.15, 0.85], fall: [1.1, 2.2], dead: 2, lopsided: 0.9 },
  ] },
  bracken_fern: { kind: BRACKEN, grown: [
    { green: [1, 1, 1], fronds: 3, length: 1.36, rise: [0.03, 0.2], fall: [1.4, 1.75], power: 1.7, spread: 0.08, ages: [0.3, 0.6] },
    { green: [0.78, 0.83, 0.82], fronds: 4, length: 1.16, rise: [0.05, 0.34], fall: [1.35, 1.85], power: 1.6, spread: 0.12, ages: [0.2, 0.8] },
    { green: [1.16, 1.02, 0.8], fronds: 3, length: 0.9, rise: [0.1, 0.42], fall: [1.45, 1.9], power: 1.4, spread: 0.09, ages: [0.4, 0.95], dead: 1 },
    { green: [1.28, 1.22, 0.95], fronds: 2, length: 0.92, rise: [0.05, 0.26], fall: [1.35, 1.7], power: 1.8, spread: 0.07, ages: [0.1, 0.3], croziers: 2 },
    { green: [1.1, 0.92, 0.75], fronds: 3, length: 1.05, rise: [0.12, 0.5], fall: [1.5, 1.95], power: 1.4, spread: 0.1, ages: [0.6, 1], dead: 1 },
  ] },
  leather_fern: { kind: LEATHER, grown: [
    { green: [0.78, 0.83, 0.82], fronds: 10, length: 0.76, rise: [0.2, 0.95], fall: [1.05, 1.8], power: 1.5, spread: 0.04, croziers: 1 },
    { green: [1, 1, 1], fronds: 9, length: 0.68, rise: [0.3, 1.0], fall: [1.1, 1.85], power: 1.4, spread: 0.05, lopsided: 0.7, dead: 1 },
    { green: [1.24, 1.14, 0.9], fronds: 7, length: 0.44, rise: [0.3, 0.95], fall: [1.1, 1.8], power: 1.4, spread: 0.03 },
    { green: [1.4, 1.28, 0.95], fronds: 6, length: 0.32, rise: [0.35, 1], fall: [1.1, 1.75], power: 1.3, spread: 0.02, croziers: 1, ages: [0, 0.7] },
  ] },
};
export { crown, skySeen, viewFrom };
