// The broad-leaved plants of the ground: rosettes of weeds, a creeper with
// hearts for leaves, a philodendron. A plant is grown twice from the same
// numbers, once with every leaf bent and stalked, once with few faces.
import { mix, Sheet, smooth } from './sheet.js';
import { blade, paintLeaf } from './leaves.js';
import { paintBark, rectOf } from './ferns.js';
import { add, arc, madd, norm, rotate, scale, Shape } from './shape.js';

const flatOut = (a) => [Math.cos(a), 0, Math.sin(a)];
const range = (rng) => (a, b) => a + rng() * (b - a);

// The leaves of an atlas, painted a cell each. list: [name, form, individual, look].
export function leafSheet(size, cell, list, stems, rng) {
  const sheet = new Sheet(...size), art = {}, columns = Math.floor(size[0] / cell[0]);
  list.forEach(([name, form, individual, look], i) => {
    const box = { x: (i % columns) * cell[0] + 3, y: Math.floor(i / columns) * cell[1] + 3, w: cell[0] - 6, h: cell[1] - 6 };
    (art[name] ||= []).push(paintLeaf(sheet, box, form, individual, rng, look));
  });
  stems.forEach(([name, from, to, scales], i) => {
    const box = { x: 4, y: size[1] - 22 * (i + 1), w: Math.min(504, size[0] - 8), h: 18 };
    paintBark(sheet, box, from, to, rng, scales); art[name] = rectOf(sheet, box);
  });
  sheet.finish(true);
  return { sheet, art };
}

// Leaves about a crown, the young ones upright within, the old ones on the ground.
function rosette(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283), at = G.at || [0, 0], leaves = G.leaves;
  for (let i = 0; i < leaves; i++) {
    const rank = i / Math.max(1, leaves - 1), azimuth = turned + i * 2.399963 + between(-0.25, 0.25), out = flatOut(azimuth);
    const length = mix(G.blade[0], G.blade[1], Math.sin(Math.PI * (0.12 + 0.68 * rank))) * between(0.86, 1.14), stalk = length * mix(G.stalk[0], G.stalk[1], rank) * between(0.85, 1.2);
    const rise = mix(G.rise[0], G.rise[1], rank ** 0.75) + between(-0.1, 0.1), foot = [at[0] + out[0] * G.crown, 0.004, at[1] + out[2] * G.crown];
    const along = (e) => norm([out[0] * Math.cos(e), Math.sin(e), out[2] * Math.cos(e)]), upper = (e) => norm([-out[0] * Math.sin(e), Math.cos(e), -out[2] * Math.sin(e)]);
    const bend = G.bend ?? 0.25, mid = madd(foot, along(Math.min(1.5, rise + bend)), stalk * 0.55), end = madd(mid, along(rise), stalk * 0.45), droop = G.nod ?? 0.1;
    end[1] = Math.max(0.006, end[1]);
    const name = rank > 1 - (G.dead ?? 0) ? 'dead' : rank > 1 - (G.dead ?? 0) - (G.old ?? 0) ? 'old' : rank < 0.12 && art.young ? 'young' : 'leaf', list = art[name] || art.leaf, wear = list[Math.floor(rng() * list.length)];
    const roll = between(-0.22, 0.22), e = Math.max(rise - droop, -end[1] / length * 0.8), dir = along(e), v = between(0.74, 1.16), warm = between(0.94, 1.12), phase = between(0, 6), arch = G.arch * between(0.7, 1.35), wave = G.wave * between(0.6, 1.4), fold = G.fold * between(0.6, 1.3), twist = between(-1, 1) * G.twist;
    const lying = Math.max(0, 1 - end[1] / (length * 0.5)), limit = lying > 0 ? Math.min(arch, Math.max(0.06, e + 0.12 + end[1] / length)) : arch;
    const tint = [v * warm, v, v];
    blade(shape, wear, end, dir, rotate(upper(e), dir, roll), length, fine ? { arch: limit, fold, wave, waves: G.waves ?? 2.2, phase, twist, rows: G.rows ?? 5, columns: G.columns ?? 2, tint } : { arch: limit, fold, twist, rows: 2, columns: G.columns > 2 ? 2 : 1, tint });
    const thick = length * G.thick;
    if (fine) shape.stem([foot, mid, end, madd(end, dir, length * 0.05)], thick, thick * 0.62, art.stalk, [1, 1, 1], 3);
    else if (stalk > 0.06) shape.stem([foot, end], thick * 1.1, thick * 0.8, art.stalk, [1, 1, 1], 2);
  }
  // none of it under the ground
  for (let k = 1; k < shape.p.length; k += 3) if (shape.p[k] < 0.004) shape.p[k] = 0.004 + 0.003 * Math.sin(k);
  return shape;
}

// Stems along the ground, a leaf on its own stalk at every joint, first to one side and then the other.
function creeper(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283);
  for (let r = 0; r < G.runners; r++) {
    let heading = turned + r / G.runners * 6.283 + between(-0.4, 0.4), at = [Math.cos(heading) * 0.01, 0.012, Math.sin(heading) * 0.01];
    const points = [at], joints = G.joints + Math.floor(between(-1, 2));
    for (let j = 0; j < joints; j++) {
      heading += between(-0.42, 0.42); at = madd(at, flatOut(heading), G.step * between(0.8, 1.2)); at = [at[0], 0.008 + 0.012 * rng() + (G.climb ?? 0) * (j + 1), at[2]]; points.push(at);
      const hand = j % 2 ? 1 : -1, rank = j / joints, out = flatOut(heading + hand * between(0.7, 1.35)), length = mix(G.blade[1], G.blade[0], rank ** 1.4) * between(0.82, 1.15), stalk = length * between(...G.stalk);
      const e = between(0.75, 1.25), top = madd(madd(at, out, stalk * Math.cos(e)), [0, 1, 0], stalk * Math.sin(e)), mid = madd(madd(at, out, stalk * 0.3), [0, 1, 0], stalk * Math.sin(e) * 0.62);
      // the blade is held out from the stalk's end and hangs a little, its face to the light
      const slope = between(-0.55, 0.12), dir = norm([out[0] * Math.cos(slope), Math.sin(slope), out[2] * Math.cos(slope)]), up = rotate(norm([-out[0] * Math.sin(slope), Math.cos(slope), -out[2] * Math.sin(slope)]), dir, between(-0.4, 0.4));
      const name = rng() < G.worn ? (rng() < 0.6 ? 'old' : 'dead') : rank > 0.8 ? 'young' : 'leaf', list = art[name], wear = list[Math.floor(rng() * list.length)], v = between(0.74, 1.2), warm = between(0.94, 1.12), arch = between(0.35, 0.85), fold = -between(0.12, 0.34), wave = between(0.02, 0.1), phase = between(0, 6);
      blade(shape, wear, top, dir, up, length, fine ? { arch, fold, wave, waves: 1.4, phase, rows: 5, columns: 2, tint: [v * warm, v, v] } : { arch, fold, rows: length > 0.085 ? 2 : 1, columns: 1, tint: [v * warm, v, v] });
      if (fine) shape.stem([at, mid, top], 0.0021, 0.0014, art.stalk, [1, 1, 1], 3); else if (stalk > 0.085) shape.stem([at, top], 0.0026, 0.0018, art.stalk, [1, 1, 1], 2);
    }
    if (fine) shape.stem(points, 0.0036, 0.0018, art.runner, [1, 1, 1], 4); else shape.stem(points.filter((_, i) => i % 3 === 0 || i === points.length - 1), 0.0038, 0.002, art.runner, [1, 1, 1], 2);
  }
  for (let k = 1; k < shape.p.length; k += 3) if (shape.p[k] < 0.004) shape.p[k] = 0.004 + 0.003 * Math.sin(k);
  return shape;
}

const WEED = [0.037, 0.0725, 0.0066], WEED2 = [0.043, 0.079, 0.0072], HEART = [0.0225, 0.0585, 0.0052], PHILO = [0.0185, 0.0365, 0.0042];
const FAWN = [0.054, 0.0345, 0.012];

export const LEAFY = {
  leafy_weeds: {
    name: 'leafy weeds', grow: rosette, lean: 0.18,
    sheet: (rng) => leafSheet([1024, 1024], [340, 158], [
      ['dock', 'dock', 0, { leaf: WEED }], ['dock', 'dock', 2, { leaf: WEED }], ['dock', 'dock', 4, { leaf: WEED, yellow: 0.22 }], ['dock', 'dock', 5, { leaf: WEED2, yellow: 0.12, brown: 0.12 }],
      ['plantain', 'plantain', 0, { leaf: WEED2 }], ['plantain', 'plantain', 3, { leaf: WEED2, yellow: 0.12 }],
      ['violet', 'violet', 0, { leaf: WEED }], ['violet', 'violet', 1, { leaf: WEED2 }], ['violet', 'violet', 3, { leaf: WEED, yellow: 0.18 }],
      ['thistle', 'thistle', 0, { leaf: WEED2 }], ['thistle', 'thistle', 2, { leaf: WEED2, yellow: 0.14 }], ['thistle', 'thistle', 4, { leaf: WEED, yellow: 0.24, brown: 0.1 }],
      ['old', 'dock', 3, { leaf: WEED2, yellow: 0.75, brown: 0.3 }], ['old', 'plantain', 4, { leaf: WEED2, yellow: 0.62, brown: 0.25 }], ['dead', 'dock', 1, { leaf: WEED2, brown: 1.2, dead: FAWN }], ['dead', 'thistle', 1, { leaf: WEED2, brown: 1.2, dead: FAWN }],
    ], [['stalk', [0.07, 0.05, 0.026], [0.07, 0.092, 0.024]]], rng),
    grown: [
      { wears: 'dock', leaves: 11, blade: [0.1, 0.19], stalk: [0.35, 0.22], rise: [1.15, 0.08], crown: 0.006, arch: 0.75, fold: -0.22, wave: 0.2, waves: 3, twist: 0.35, thick: 0.013, old: 0.12, dead: 0.08, rows: 6 },
      { wears: 'plantain', leaves: 10, blade: [0.07, 0.125], stalk: [0.5, 0.55], rise: [1.05, 0.06], crown: 0.005, arch: 0.6, fold: -0.2, wave: 0.08, twist: 0.2, thick: 0.018, old: 0.1, dead: 0.08 },
      { wears: 'violet', leaves: 17, blade: [0.028, 0.055], stalk: [1.5, 2.1], rise: [1.2, 0.42], crown: 0.012, arch: 0.35, fold: -0.24, wave: 0.07, twist: 0.2, thick: 0.02, nod: 0.75, old: 0.06, rows: 3 },
      { wears: 'thistle', leaves: 13, blade: [0.1, 0.18], stalk: [0.12, 0.1], rise: [1.0, 0.03], crown: 0.005, arch: 0.65, fold: -0.16, wave: 0.12, waves: 3, twist: 0.3, thick: 0.012, old: 0.08, dead: 0.1, rows: 6 },
      { wears: 'dock', leaves: 6, blade: [0.07, 0.13], stalk: [0.4, 0.3], rise: [1.2, 0.3], crown: 0.004, arch: 0.9, fold: -0.26, wave: 0.24, waves: 3, twist: 0.4, thick: 0.014, old: 0.2, rows: 6 },
    ],
  },
  money_plant: {
    name: 'creeping pothos', grow: creeper, lean: 0.14,
    sheet: (rng) => leafSheet([1024, 1024], [340, 262], [
      ['leaf', 'pothos', 0, { leaf: HEART }], ['leaf', 'pothos', 2, { leaf: HEART, pale: [0.085, 0.125, 0.02], paleness: 0.6 }], ['leaf', 'pothos', 4, { leaf: HEART, yellow: 0.08 }], ['leaf', 'pothos', 1, { leaf: HEART.map((v) => v * 1.12) }], ['leaf', 'pothos', 5, { leaf: HEART, brown: 0.1 }],
      ['young', 'pothos', 0, { leaf: [0.05, 0.1, 0.0095] }],
      ['old', 'pothos', 3, { leaf: HEART, yellow: 0.72, brown: 0.16 }], ['dead', 'pothos', 5, { leaf: HEART, brown: 1.2, dead: FAWN }],
    ], [['stalk', [0.05, 0.078, 0.018], [0.05, 0.085, 0.018]], ['runner', [0.055, 0.056, 0.02], [0.046, 0.08, 0.017], [0.06, 0.045, 0.022]]], rng),
    grown: [
      { green: [0.78, 0.85, 0.85], runners: 4, joints: 7, step: 0.032, blade: [0.055, 0.105], stalk: [0.55, 1.15], worn: 0.12 },
      { green: [1, 1, 1], runners: 3, joints: 9, step: 0.034, blade: [0.05, 0.12], stalk: [0.6, 1.25], worn: 0.1 },
      { green: [1.24, 1.16, 0.9], runners: 5, joints: 4, step: 0.03, blade: [0.05, 0.09], stalk: [0.6, 1.3], worn: 0.06 },
      { green: [1.05, 0.98, 0.88], runners: 4, joints: 6, step: 0.032, blade: [0.07, 0.13], stalk: [0.8, 1.7], worn: 0.18, climb: 0.01 },
    ],
  },
  xanadu: {
    name: 'fingered philodendron', grow: rosette, lean: 0.1,
    sheet: (rng) => leafSheet([3072, 2112], [1020, 682], [
      ['leaf', 'fingered', 0, { leaf: PHILO, relief: 0.6, drawn: 1024 }], ['leaf', 'fingered', 1, { leaf: PHILO.map((v) => v * 0.78), relief: 0.6, drawn: 1024 }], ['leaf', 'fingered', 2, { leaf: PHILO.map((v) => v * 1.25), relief: 0.6, drawn: 1024 }], ['leaf', 'fingered', 4, { leaf: PHILO.map((v, q) => v * [1.06, 0.93, 0.9][q]), relief: 0.6, drawn: 1024 }],
      ['young', 'fingered', 0, { leaf: [0.052, 0.09, 0.0095], relief: 0.7, drawn: 1024 }], ['young', 'fingered', 1, { leaf: [0.036, 0.067, 0.0068], relief: 0.7, drawn: 1024 }],
      ['old', 'fingered', 3, { leaf: [0.044, 0.058, 0.008], yellow: 0.8, brown: 0.05, relief: 0.8, drawn: 1024 }], ['old', 'fingered', 5, { leaf: PHILO, yellow: 0.3, brown: 0.09, relief: 0.8, drawn: 1024 }], ['dead', 'fingered', 5, { leaf: PHILO, brown: 1.3, dead: [0.085, 0.043, 0.0145], relief: 1.3, drawn: 1024 }],
    ], [['stalk', [0.05, 0.05, 0.02], [0.052, 0.086, 0.02], [0.05, 0.036, 0.018]]], rng),
    farSize: [512, 512],
    grown: [
      { green: [0.88, 0.91, 0.9], leaves: 17, blade: [0.17, 0.27], stalk: [1.25, 1.45], rise: [1.4, 0.34], bend: 0.3, crown: 0.022, arch: 0.75, fold: -0.2, wave: 0.2, waves: 3.5, twist: 0.4, thick: 0.015, nod: 0.62, old: 0.07, dead: 0.05, rows: 10, columns: 6 },
      { green: [1, 1, 1], leaves: 13, blade: [0.18, 0.29], stalk: [1.2, 1.6], rise: [1.45, 0.5], bend: 0.35, crown: 0.02, arch: 0.85, fold: -0.24, wave: 0.2, waves: 3.5, twist: 0.45, thick: 0.015, nod: 0.75, old: 0.1, dead: 0.05, rows: 10, columns: 6 },
      { green: [1.22, 1.16, 0.9], leaves: 10, blade: [0.13, 0.21], stalk: [1.1, 1.3], rise: [1.35, 0.28], bend: 0.25, crown: 0.015, arch: 0.6, fold: -0.2, wave: 0.1, waves: 3, twist: 0.2, thick: 0.018, nod: 0.55, old: 0.12, dead: 0.05, rows: 10, columns: 6 },
      { green: [0.76, 0.82, 0.8], leaves: 20, blade: [0.15, 0.25], stalk: [1.2, 1.35], rise: [1.45, 0.22], bend: 0.28, crown: 0.03, arch: 0.8, fold: -0.18, wave: 0.14, waves: 3, twist: 0.3, thick: 0.017, nod: 0.6, old: 0.06, dead: 0.05, rows: 10, columns: 6 },
      { green: [1.1, 1.04, 0.85], leaves: 12, blade: [0.16, 0.26], stalk: [1.4, 1.7], rise: [1.3, 0.6], bend: 0.4, crown: 0.018, arch: 0.7, fold: -0.22, wave: 0.12, waves: 3, twist: 0.35, thick: 0.016, nod: 0.8, old: 0.08, rows: 10, columns: 6 },
    ],
  },
};
export { add, arc, flatOut, norm, range, scale, smooth };
