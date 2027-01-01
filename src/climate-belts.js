// Where on a living world it is warm, and on which of its land anything grows.
//
// Warmth is told by a latitude: 0 where the sun stands highest, 1 where the cold is deepest.
// On a world that turns that is the sine of the latitude itself, drawn in towards the equator
// on a cold world and out towards the poles on a hot one. A world held by its sun has no such
// poles. Its noon is one place for ever, and the cold is round the other side: the snow lies
// from a little way past the edge of the light on. Snow lines, tree lines, jungles and ice
// all go by this one number, on the processor and on the card.
//
// What grows goes by the rain. A world may keep it all to a belt round the middle, to its two
// ends, to the rivers, to the high country, to scattered oases or to the ring between a noon of
// sand and a night of ice. That is written into the map of its moisture as the land is solved,
// so everything that reads the map agrees, from orbit down to the grass.
import { clamp, smoothstep } from './noise.js';
import { makeRng } from './rng.js';
import { cellIndex } from './landform/lattice.js';

const mix = (a, b, t) => a + (b - a) * t;
const EVEN = Object.freeze({ kind: 'even', cold: Object.freeze([1, 0, 1, 1]), where: null });
/** The trees of a world without sunrise give out this much nearer to its noon than the snow would have them */
const GLOOM = 0.13;
/** and the middle of the night is colder than a pole, where even a hot one has its snow */
const DEEP = 1.14;

/** cold: [how far the latitude is stretched, how cold it is at the edge of the light or 0 where the sun goes round, how far past that edge it is coldest, spare] */
export function beltAt([stretch, dusk, night], d) {
  if (!(dusk > 0)) return Math.min(1, Math.abs(d.y) * stretch);
  return d.x <= 0 ? dusk * (1 + d.x) : mix(dusk, DEEP, Math.min(1, d.x / night));
}
/** The latitude of the ice as the woods have it */
export const woodCap = (belts, cap) => (belts[1] > 0 ? cap - GLOOM : cap);

export const BELTS_WGSL = /* wgsl */`
// beltAt and woodCap in climate-belts.js
fn beltAt(belts: vec4f, d: vec3f) -> f32 {
  if (belts.y <= 0.0) { return min(1.0, abs(d.y) * belts.x); }
  return select(mix(belts.y, ${DEEP}, min(1.0, d.x / belts.z)), belts.y * (1.0 + d.x), d.x <= 0.0);
}
fn woodCap(belts: vec4f, cap: f32) -> f32 { return select(cap, cap - ${GLOOM}, belts.y > 0.0); }
`;

const pick = (rand, all) => {
  let sum = 0; for (const [, w] of all) sum += Math.max(0, w);
  let at = rand() * sum; for (const [name, w] of all) if ((at -= Math.max(0, w)) < 0) return name;
  return all[0][0];
};

// Of the land that has light and no ice, what share is green, for every kind
const SHARE = { belt: [0.50, 0.75], poles: [0.34, 0.52], high: [0.28, 0.44], rivers: [0.26, 0.42], coasts: [0.32, 0.50], oases: [0.18, 0.32],
  ring: [0.42, 0.62], eye: [0.58, 0.82], threads: [0.27, 0.42], shores: [0.34, 0.54] };

/** What a world has of the two. The same for the same world, whoever asks. */
export function beltsFor({ seed, type, formation, tuning }) {
  const climate = formation?.climate;
  if ((type !== 'lush' && type !== 'ocean') || !climate) return EVEN;
  const { meanK, rain, pressureBar } = climate, summer = climate.pole.summer, held = formation.climateBands === 'day-night', sea = climate.sea?.coverage ?? 0.9;
  const rand = makeRng(seed + ':belts'), hot = smoothstep(300, 322, meanK), cold = 1 - smoothstep(260, 281, meanK), mild = Math.max(0, 1 - hot - cold);
  const wet = smoothstep(0.48, 0.80, rain), dry = 1 - smoothstep(0.24, 0.50, rain), land = type === 'ocean' ? 0 : 1, roll = rand(), side = rand();
  const share = (kind) => { const [a, b] = SHARE[kind]; return mix(a, b, clamp(0.55 * roll + 0.45 * rain, 0, 1)); };
  if (held) {
    const cap = clamp(0.83 + 0.006 * (summer - 274), 0.62, 0.97), into = mix(0.07, 0.17, smoothstep(0.3, 1.5, pressureBar) * (0.5 + 0.5 * sea));
    // on a cold one the ice comes round into the light, and leaves a round of open land under the sun
    const ice = clamp((280 - meanK) * 0.0125, 0, 0.42), dusk = ice > 0 ? cap / (1 - ice) : Math.min(cap - 0.10, clamp(0.70 - (meanK - 280) * 0.0058, 0.34, 0.76));
    const night = ice > 0 ? 0.3 : into * (DEEP - dusk) / (cap - dusk);
    const kind = tuning?.belts ?? pick(rand, [['ring', 1.2 * hot + 0.55 * mild], ['eye', 1.8 * cold + 0.25 * mild], ['threads', land * (0.20 + 1.1 * dry)], ['shores', 0.35 + 0.35 * wet], ['soaked', wet * (1.1 - 0.6 * cold)]]);
    return { kind, cold: [1, Math.min(0.98, dusk), night, 0], where: { kind, share: SHARE[kind] ? share(kind) : 1, side, cap } };
  }
  const stretch = summer > 281 ? Math.max(0.56, 1 - 0.0115 * (summer - 281)) : meanK < 275 ? Math.min(1.36, 1 + 0.012 * (275 - meanK)) : 1;
  const kind = tuning?.belts ?? pick(rand, [['even', 1.1 * mild + 0.1 * cold], ['full', wet * (0.55 * mild + 0.45 * hot + 0.3 * cold) * (formation.lockTarget ? 1.5 : 0.8)], ['belt', 1.5 * cold + 0.12 * mild],
    ['poles', 1.6 * hot], ['high', land * (0.55 * hot + 0.28 * mild)], ['rivers', land * (0.16 + 0.8 * dry)], ['coasts', land * (0.14 + 0.35 * dry)], ['oases', 0.10 + 0.55 * dry]]);
  if (kind === 'even') return stretch === 1 ? EVEN : { kind, cold: [stretch, 0, 1, 0], where: null };
  return { kind, cold: [stretch, 0, 1, 0], where: { kind, share: SHARE[kind] ? share(kind) : 1, side, cap: clamp(0.83 + 0.006 * (summer - 274), 0.62, 0.97) } };
}

/**
 * Writes where things grow into `moist` (the moisture of a solved landform, a byte a node).
 * For every node: `P` its direction, `height` over the sea in metres, `sea` whether it lies in it,
 * `area` what drains through it (km²), `run` metres of river from there to the coast.
 */
export function layGreen({ n, R, P, height, sea, area, run, moist, noise, where, cold }) {
  const { kind, share, side, cap } = where, held = cold[1] > 0, count = moist.length, score = new Float32Array(count), warm = new Float32Array(count), d = { x: 0, y: 0, z: 0 };
  const near = 0.010 * R, far = 0.055 * R, turn = 20 * side; let water = null;
  const watered = kind === 'rivers' || kind === 'threads' || kind === 'coasts' || kind === 'shores';
  if (watered) {
    water = new Float32Array(count); const wide = kind === 'rivers' || kind === 'threads' ? 1 : 0.35, coast = kind === 'rivers' ? 0.55 : kind === 'threads' ? 0.45 : 1.15;
    for (let i = 0; i < count; i++) water[i] = sea[i] ? coast : Math.max(wide * clamp(Math.log(Math.max(1, area[i]) / 900) / 4.6, 0, 1) ** 1.3, coast * (1 - smoothstep(near, far, run[i])));
    // a river greens the country beside it, the further off the greater it is
    for (let pass = wide === 1 ? 2 : 1; pass > 0; pass--) {
      const own = water.slice();
      for (let f = 0, i = 0; f < 6; f++) for (let t = 0; t < n; t++) for (let s = 0; s < n; s++, i++) {
        if (s > 0 && t > 0 && s < n - 1 && t < n - 1) { water[i] = Math.max(own[i], 0.86 * Math.max(own[i - 1], own[i + 1], own[i - n], own[i + n])); continue; }
        for (let q = 0; q < 4; q++) { const j = cellIndex(n, f, s + (q === 0 ? -1 : q === 1 ? 1 : 0), t + (q === 2 ? -1 : q === 3 ? 1 : 0)); if (j >= 0) water[i] = Math.max(water[i], 0.86 * own[j]); }
      }
    }
  }
  const lit = [];
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    d.x = P[k]; d.y = P[k + 1]; d.z = P[k + 2]; const m = moist[i] / 127, lat = warm[i] = beltAt(cold, d), noon = -d.x;
    const broad = noise(d.x * 2.3 + turn, d.y * 2.3, d.z * 2.3), fine = noise(d.x * 7.1, d.y * 7.1 + turn, d.z * 7.1), ragged = 0.20 * noise(d.x * 19 + turn, d.y * 19, d.z * 19) + 0.17 * noise(d.x * 47, d.y * 47, d.z * 47 + turn), torn = 0.30 * broad + 0.20 * fine + ragged;
    // (the rain's own map has the shadow of every range in it: a border follows those)
    let v = 0.95 * m + torn;
    // (and by the edge of the ice, where the summer's melt keeps the ground wet, here and there a last dark wood)
    if (kind === 'belt') { const on = lat + 0.10 * fine + 0.25 * ragged; v += 2.3 * smoothstep(cap - 0.15, cap - 0.02, on) * (1 - smoothstep(cap + 0.10, cap + 0.20, lat)) * smoothstep(-0.3, 0.2, broad + 0.5 * fine + ragged) - 3.2 * lat; }
    else if (kind === 'poles') v += 3.6 * lat;
    else if (kind === 'high') v += 1.7 * smoothstep(100, 2600, height[i]);
    else if (kind === 'oases') v = 0.8 * m + 1.0 * noise(d.x * 4.3, d.y * 4.3, d.z * 4.3 + turn) + 0.45 * fine + ragged;
    else if (kind === 'eye') v += 1.7 * noon;
    else if (kind === 'ring') v -= 2.9 * Math.abs(noon - 0.10 - 0.14 * side);
    if (watered) v += 2.3 * water[i];
    if (kind === 'threads' || kind === 'shores') v -= 1.1 * Math.max(0, noon - 0.55);
    score[i] = v;
    if (!sea[i] && lat < cap && !(held && noon < -0.02) && (i * 7) % 5 === 0) lit.push(v);
  }
  lit.sort((a, b) => a - b);
  const edge = lit.length ? lit[Math.min(lit.length - 1, Math.floor((1 - share) * lit.length))] : 0, soft = kind === 'high' || kind === 'oases' ? 0.22 : 0.30;
  for (let i = 0; i < count; i++) {
    const m = moist[i] / 127, noon = -P[3 * i], all = kind === 'full' || kind === 'soaked';
    // a hot waste is sand, a cold one steppe and tundra
    const waste = Math.min(m, mix(-0.92, -0.46, smoothstep(0.34, 0.66, warm[i])) + 0.34 * m);
    // under a sun that never moves off, the noon of all but the wettest worlds is baked dry
    const live = all ? Math.max(m, mix(0.42, m, 0.35)) : Math.max(m, 0.15 + 0.40 * m), grows = (all ? 1 : smoothstep(edge - soft, edge + soft, score[i])) * (held ? smoothstep(-0.05, 0.05, noon) : 1);
    moist[i] = Math.round(127 * clamp(mix(held ? mix(waste, Math.min(waste, -0.95), smoothstep(0, 0.16, -noon)) : waste, live, grows), -1, 1));
  }
}
