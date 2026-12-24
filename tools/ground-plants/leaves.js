// Broad leaves for the plants of the ground. Each kind is described as the
// trees' leaves are (src/vegetation/procgen/leaf-form.js): its outline or lobes,
// where its veins run, how the blade swells between them. Its maps are painted
// into the plant's atlas with their relief as a little light and shade.
import { drawLeafForm, LEAF_FORMS, LEAF_PX } from '../../src/vegetation/procgen/leaf-form.js';
import { clamp, mix, mix3, noise2, smooth } from './sheet.js';
import { add, cross, madd, norm, rotate, scale } from './shape.js';

const soft = { ladder: { step: 0.05, bow: 0.012, even: 0.2, wave: 0.003 }, net: 0.017, width: { rib: 0.017, side: 0.006, rung: 0.0021 },
  swell: { side: 0.0082, sideOver: 0.032, rung: 0.0013, rungOver: 0.01, net: 0.0003, groove: 0.0018 }, rough: 0.55, lit: 0.3 };
Object.assign(LEAF_FORMS, {
  // long and blunt, its edge waved: dock and its like
  dock: { ...soft, frame: [-0.25, -0.03, 0.5, 1.07], wander: 0.075, lit: 0.36,
    outline: [[0, 0.004], [0.05, 0.004], [0.115, 0.05], [0.158, 0.18], [0.182, 0.38], [0.176, 0.58], [0.14, 0.77], [0.08, 0.9], [0.03, 0.975], [0, 1.02]],
    teeth: { depth: 0.012, minor: 2, lean: 0.1, share: 0.6 }, veins: { pairs: 10, first: 0.05, last: 0.87, rise: 0.12, arc: 0.05, forks: 0 } },
  // broad, its few ribs running up beside the midrib: plantain
  plantain: { ...soft, frame: [-0.38, -0.05, 0.76, 1.1], wander: 0.05, lit: 0.26, width: { rib: 0.013, side: 0.0095, rung: 0.0016 },
    outline: [[0, 0.004], [0.05, -0.006], [0.17, 0.045], [0.28, 0.2], [0.325, 0.4], [0.295, 0.61], [0.2, 0.81], [0.095, 0.935], [0.032, 0.99], [0, 1.025]],
    teeth: { depth: 0.008, minor: 1, lean: 0.1, share: 0.5 }, veins: { pairs: 4, first: 0.012, last: 0.3, rise: 1.15, arc: 0.16, forks: 0 } },
  // small, round and scalloped, on a thin stalk: violet, ground ivy
  violet: { ...soft, frame: [-0.52, -0.14, 1.04, 1.2], wander: 0.04, lit: 0.3,
    outline: [[0, 0.03], [0.07, -0.05], [0.21, -0.1], [0.36, -0.02], [0.45, 0.17], [0.44, 0.4], [0.355, 0.63], [0.22, 0.82], [0.09, 0.945], [0.03, 0.99], [0, 1.02]],
    teeth: { depth: 0.022, minor: 1, lean: 0.3, share: 0.8 }, veins: { pairs: 5, first: 0.02, last: 0.72, rise: 0.36, arc: 0.05, forks: 2 } },
  // cut nearly to the rib, its lobes pointing back: dandelion, sow-thistle
  thistle: { ...soft, frame: [-0.23, -0.05, 0.46, 1.1], wander: 0.05, lit: 0.42,
    lobes: { pairs: 7, first: 0.2, last: 0.84, reach: [0.07, 0.1, 0.13, 0.15, 0.155, 0.145, 0.12], rise: [-0.035, -0.035, -0.03, -0.025, -0.015, 0, 0.015], round: [0.014, 0.017, 0.02, 0.022, 0.024, 0.026, 0.028], neck: 0.026, blend: 0.026, body: [0.012, 0.018, 0.026, 0.036, 0.05, 0.062], ear: 0.012 },
    veins: { pairs: 7, minor: false, arc: 0.01 } },
  // a heart with a drawn-out tip, thick and smooth: pothos
  pothos: { ...soft, frame: [-0.45, -0.13, 0.9, 1.21], wander: 0.05, lit: 0.13, rough: 0.3, width: { rib: 0.014, side: 0.005, rung: 0.0014 },
    outline: [[0, 0.05], [0.045, -0.02], [0.15, -0.088], [0.275, -0.07], [0.365, 0.05], [0.385, 0.22], [0.345, 0.42], [0.258, 0.62], [0.15, 0.8], [0.062, 0.935], [0.022, 0.995], [0, 1.05]],
    teeth: { depth: 0.003, minor: 1, lean: 0.1, share: 0.5 }, veins: { pairs: 8, first: 0.006, last: 0.76, rise: 0.36, arc: 0.09, forks: 0 },
    swell: { side: 0.0105, sideOver: 0.05, rung: 0.0006, rungOver: 0.012, net: 0.0001, groove: 0.003 } },
  // cut into broad lobes, a narrow slit between each two, on a broad rib: philodendron
  fingered: { ...soft, frame: [-0.47, -0.19, 0.94, 1.25], wander: 0.08, lit: 0.3, rough: 0.34, width: { rib: 0.019, side: 0.0072, rung: 0.0012 },
    lobes: { pairs: 8, first: 0.03, last: 0.87, reach: [0.19, 0.27, 0.315, 0.325, 0.31, 0.27, 0.215, 0.14], rise: [-0.12, -0.05, 0.015, 0.065, 0.1, 0.125, 0.135, 0.125], round: [0.04, 0.047, 0.051, 0.052, 0.051, 0.047, 0.04, 0.031], point: 1.5, neck: 0.064, blend: 0.018, body: [0.05, 0.125, 0.165, 0.175, 0.155, 0.11, 0.06], ear: 0.03 },
    veins: { pairs: 8, minor: true, arc: 0.024 }, swell: { side: 0.0085, sideOver: 0.045, rung: 0.0008, rungOver: 0.012, net: 0.0002, groove: 0.003 } },
  // a poppy's: narrow lobes, each toothed again
  poppy: { ...soft, frame: [-0.26, -0.05, 0.52, 1.1], wander: 0.06, lit: 0.3,
    lobes: { pairs: 7, first: 0.17, last: 0.84, reach: [0.1, 0.15, 0.185, 0.19, 0.17, 0.135, 0.095], rise: [0.03, 0.045, 0.06, 0.07, 0.075, 0.075, 0.07], round: [0.011, 0.014, 0.016, 0.017, 0.017, 0.016, 0.014], neck: 0.021, blend: 0.018, body: [0.01, 0.018, 0.024, 0.028, 0.03, 0.026], ear: 0.008 },
    veins: { pairs: 7, minor: false, arc: 0.01 } },
  // one of the five parts of an anemone's leaf, a wedge cleft at its end
  wedge: { ...soft, frame: [-0.32, -0.04, 0.64, 1.1], wander: 0.05, lit: 0.24,
    lobes: { pairs: 4, first: 0.34, last: 0.72, reach: [0.12, 0.2, 0.24, 0.19], rise: [0.13, 0.17, 0.19, 0.2], round: [0.02, 0.026, 0.028, 0.026], neck: 0.04, blend: 0.03, body: [0.012, 0.028, 0.06, 0.09, 0.09, 0.055], ear: 0.006 },
    veins: { pairs: 4, minor: false, arc: 0.01 } },
});

/**
 * Paint one leaf into `box`, its stalk at the left. look: { leaf, yellow (0..1
 * how far it has turned), brown (0..1), dead, shine }.
 * Returns what `blade` needs to wear it.
 */
export function paintLeaf(sheet, box, kind, individual, rng, look) {
  const n = look.drawn ?? LEAF_PX, { relief, tint } = drawLeafForm(kind, individual, n), form = LEAF_FORMS[kind], [fx, fy, fw, fh] = form.frame, noise = noise2(rng);
  const at = (map, u, v, c) => {
    const x = clamp(u * n - 0.5, 0, n - 1.001), y = clamp(v * n - 0.5, 0, n - 1.001), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, o = (j * n + i) * 4 + c;
    return mix(mix(map[o], map[o + 4], a), mix(map[o + n * 4], map[o + n * 4 + 4], a), b) / 255;
  };
  const N = 24, width = new Float32Array(N + 1), turned = look.yellow ?? 0, burnt = look.brown ?? 0;
  sheet.paint(box.x, box.y, box.x + box.w, box.y + box.h, (x, y, out) => {
    const v = (x - box.x) / box.w, u = (y - box.y) / box.h, edge = at(relief, u, v, 3) - 0.5;
    const lx = fx + u * fw, ly = fy + v * fh, stalk = ly < 0.03 && Math.abs(lx) < 0.009;
    if (edge <= 0 && !stalk) return false;
    const k = Math.min(N, Math.max(0, Math.round(v * N)));
    width[k] = Math.max(width[k], Math.abs(u - 0.5) * 2);
    const sx = at(relief, u, v, 0) - 0.5, sy = at(relief, u, v, 1) - 0.5, light = 1 + (look.relief ?? 1) * (clamp(1 + 0.95 * sy - 0.75 * Math.abs(sx) + 0.3 * sx, 0.5, 1.5) - 1);
    const spot = noise(lx * 7, ly * 7) * 0.6 + noise(lx * 23 + 5, ly * 23) * 0.3 + noise(lx * 70, ly * 70 + 3) * 0.1;
    let c = [0, 1, 2].map((q) => { const t = at(tint, u, v, q); const r = t * t * 2.4; return look.leaf[q] * (r > 1 ? 1 + (r - 1) * 1.25 : r ** 1.5); });
    if (look.pale) c = mix3(c, look.pale.map((q) => q), look.paleness * smooth(0.12, 0.4, noise(lx * 4 + 9, ly * 14) * 0.7 + noise(lx * 13, ly * 30) * 0.45));
    if (turned) { const g = 0.6 + 0.8 * (c[1] / look.leaf[1] - 0.5), k2 = smooth(1 - turned * 1.25, 1.3 - turned * 1.05, 0.5 + 0.55 * spot + 0.5 * smooth(0.06, 0, edge * 0.1)); c = mix3(c, [0.125 * g, 0.108 * g, 0.014 * g], k2); }
    if (burnt) { const k3 = smooth(1 - burnt * 1.2, 1.12 - burnt, 0.45 + 0.6 * spot + 0.5 * smooth(0.5, 0.02, edge) + 0.25 * smooth(0.5, 1, v)); c = mix3(c, (look.dead ?? [0.056, 0.036, 0.0125]).map((q) => q * (0.75 + 0.5 * (0.5 + 0.5 * noise(lx * 40, ly * 12)))), k3); }
    for (let q = 0; q < 3; q++) out[q] = c[q] * light;
    return true;
  });
  const open = (s) => { const x = clamp(s) * N, k = Math.min(N - 1, Math.floor(x)); return clamp(Math.max(mix(width[k], width[k + 1], x - k), width[Math.min(N, k + 1)] * 0.9, width[k] * 0.9) + 0.05, 0.06, 1); };
  return { rect: { x: box.x / sheet.width, y: box.y / sheet.height, w: box.w / sheet.width, h: box.h / sheet.height }, half: fw / 2, from: fy, span: fh, open };
}

/** A leaf in space: the picture's sheet arched along its rib, folded, waved and twisted. */
export function blade(shape, art, foot, dir, up, length, { arch = 0.5, fold = 0.2, wave = 0, waves = 2.5, phase = 0, twist = 0, rows = 4, columns = 2, tint = [1, 1, 1], tip = 1.06 } = {}) {
  const side = norm(cross(up, dir)), list = [];
  let at = madd(foot, dir, art.from * length);
  for (let k = 0; k <= rows; k++) {
    const v = k / rows, s = art.from + art.span * v, a = arch * Math.max(0, s) ** 1.25, w = twist * v;
    const d = add(scale(dir, Math.cos(a)), scale(up, -Math.sin(a))), n = add(scale(up, Math.cos(a)), scale(dir, Math.sin(a)));
    if (k) at = madd(at, d, art.span * length / rows);
    const open = art.open(v);
    list.push({ at, side: rotate(side, d, w), up: rotate(n, d, w), half: art.half * length * open, along: v, open, tint: tint.map((c) => c * mix(0.94, tip, v)),
      edge: wave ? [wave * Math.sin(phase + v * waves * 6.283), wave * Math.sin(phase * 1.7 + 2 + v * waves * 5.6)] : null });
  }
  shape.sheet(list, art.rect, columns, fold);
  return at;
}
