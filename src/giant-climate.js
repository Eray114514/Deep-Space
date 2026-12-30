// What sort of giant this is: how its winds are laid out in latitude, how unquiet each of
// them is, and what colours its clouds take. The flight model, the picture of the clouds
// (webgpu/world/giant-atlas.js) and the chart all read it from here. No three.js: the
// atmosphere tables are read in workers as well.
import { makeRng } from './rng.js';

export const JET_CELLS = 1024;          // pole to pole, evenly in latitude
export const TONES = 32, HUES = 4;      // of the palette: dark to bright; cool, first, second, storm

// tones: four colours from the darkest belt to the brightest zone, for each hue.
// air: what the limb and the sky take from it (atmosphere-chemistry.js).
// bands: how many; contrast: between belts and zones; unrest: eddies; veil: high haze that
// mutes what is under it; sprays: bright young cloud; reds: how much a storm is stained
const GAS = {
  jovian: { share: 20, bands: 1, contrast: 1, unrest: .85, veil: .16, sprays: .55, reds: 1, hexagon: .1,
    tones: [['2a3947', '5d727d', 'a4b1b1', 'e4e4da'], ['46210f', '8c4d28', 'c59566', 'f1e2c4'], ['654324', 'a87f4c', 'd8c096', 'f8efdb'], ['74220e', 'b44a25', 'd98253', 'f3cfa9']],
    veilTint: 'e2cba6', ember: 'ff6a1c', sky: 'd9a876', rim: 'e6b47e' },
  butter: { share: 15, bands: 1.25, contrast: .7, unrest: .4, veil: .4, sprays: .16, reds: .25, hexagon: .75,
    tones: [['7d7a62', 'aaa27f', 'cfc59f', 'ece3c4'], ['8c6a3a', 'bd985d', 'dcc28c', 'f4e6bf'], ['86714f', 'b59c71', 'd7c49a', 'f0e4c8'], ['9c7447', 'c9a06a', 'e6cc9c', 'fdf2d8']],
    veilTint: 'ead6a4', ember: 'ff8a2a', sky: 'e2c48c', rim: 'edd096' },
  slate: { share: 14, bands: .8, contrast: .8, unrest: 1.3, veil: .08, sprays: .8, reds: .5, hexagon: 0,
    tones: [['0f1c2c', '2b4760', '6d8ca1', 'd6dfe0'], ['1f2c38', '52656f', '9ba7a5', 'efeadc'], ['3a2f27', '7c6753', 'baa489', 'f3e8d2'], ['5c2a1a', '9c5a3c', 'cc977a', 'f0dccb']],
    veilTint: 'a9bcc6', ember: 'ff7a3a', sky: '93aebf', rim: 'a4bfd0' },
  umber: { share: 13, bands: .9, contrast: .75, unrest: .95, veil: .1, sprays: .3, reds: 1.2, hexagon: .2,
    tones: [['211f20', '413f42', '6e6b66', 'a39d8c'], ['2a1710', '54301f', '87512f', 'c4956a'], ['2b1d15', '5e4230', '967253', 'd0b28c'], ['46130b', '862f18', 'bd6238', 'e2a578']],
    veilTint: '8a5c3a', ember: 'ff4a12', sky: 'a8683c', rim: 'c07a46' },
  gilded: { rich: 0.86, share: 10, bands: 1.1, contrast: .8, unrest: .6, veil: .24, sprays: .35, reds: .6, hexagon: .3,
    tones: [['3d3428', '7f6a48', 'c2a26c', 'efdcb4'], ['5a3509', 'a3691c', 'dba34a', 'f8e0a8'], ['55401c', '97773a', 'd0ac66', 'f3e1b6'], ['803a0a', 'c06a1a', 'e6a04a', 'fadf9c']],
    veilTint: 'ecc47c', ember: 'ff9a1e', sky: 'dcb45a', rim: 'e8c36c' },
  rose: { rich: 0.92, share: 10, bands: .85, contrast: .7, unrest: .55, veil: .3, sprays: .4, reds: .8, hexagon: .2,
    tones: [['443d55', '7f748e', 'baadbb', 'ece3e6'], ['592427', '9b544f', 'd19888', 'f6ddcf'], ['6b4844', 'a77c73', 'd3b0a3', 'f5e6de'], ['7a1c20', 'b8463c', 'de8a72', 'f8d2bd']],
    veilTint: 'e6beb2', ember: 'ff5a3a', sky: 'd89aa0', rim: 'e6a49c' },
  pearl: { share: 10, bands: .75, contrast: .85, unrest: .9, veil: .14, sprays: 1, reds: .3, hexagon: 0,
    tones: [['4d6478', '869db0', 'bdccd6', 'f0f5f7'], ['7a7f86', 'adb2b5', 'dbddda', 'fdfcf7'], ['82705c', 'b5a48e', 'dfd3c1', 'fbf6ec'], ['a07a5c', 'c9a688', 'e8d2bc', 'fffaf2']],
    veilTint: 'd6e0e6', ember: 'ffa060', sky: 'b9ccd8', rim: 'cadbe6' },
  ashen: { share: 8, bands: 1.15, contrast: .75, unrest: .7, veil: .2, sprays: .45, reds: .4, hexagon: .4,
    tones: [['14181c', '363e45', '6b757a', 'b3b9b8'], ['1d1b1a', '474340', '827c74', 'cdc6b9'], ['26241c', '545040', '918b74', 'd5cfb6'], ['3c2018', '78483a', 'ab7f6c', 'dcc2b2']],
    veilTint: '8d8f8a', ember: 'ff5c24', sky: '9a9c98', rim: 'aeb1ac' },
};
const ICE = {
  cerulean: { rich: 0.84, share: 28, bands: .6, contrast: .55, unrest: .5, veil: .2, sprays: .8, reds: 1, hexagon: 0,
    tones: [['04173f', '0d3f86', '2f7cc4', '8cc6ea'], ['0a2f6e', '1a5aa8', '4a95d3', 'a6d6f0'], ['0c4a78', '2078ab', '58acd2', 'b5e0ee'], ['020c24', '07204c', '1a4f8c', '5fa3d4']],
    veilTint: '6fb0e0', ember: '4a9cff', sky: '4db4e6', rim: '3ea8e8' },
  aquamarine: { rich: 0.72, share: 24, bands: .5, contrast: .28, unrest: .22, veil: .5, sprays: .22, reds: .5, hexagon: 0,
    tones: [['2c7f92', '55abb8', '8fd2d6', 'd2f0ee'], ['3a94a4', '68bdc6', 'a0dcdd', 'dbf4f1'], ['4aa5a4', '7accc4', 'aee4da', 'e4f8f0'], ['1b5a70', '3a8a9c', '74bcc6', 'c0e6e6']],
    veilTint: 'a5dfe2', ember: '58d8ff', sky: '72d4e2', rim: '5ecde0' },
  indigo: { share: 18, bands: .9, contrast: .8, unrest: .85, veil: .1, sprays: .7, reds: 1, hexagon: 0,
    tones: [['0a1028', '1f2c5c', '4b5c9a', 'a8b4d6'], ['0f1836', '2b3f78', '6076ae', 'bccae4'], ['1c1a3e', '464276', '7e7aaa', 'cac6de'], ['03040f', '10133a', '2f3676', '8088c4']],
    veilTint: '6f7ec4', ember: '6a7cff', sky: '6f86dc', rim: '6a80e0' },
  jade: { rich: 0.74, share: 16, bands: .8, contrast: .6, unrest: .65, veil: .22, sprays: .5, reds: .8, hexagon: 0,
    tones: [['06302f', '136058', '459a88', 'aadcc8'], ['0b4340', '217a6c', '5cb09a', 'bce6d2'], ['2d4a2c', '5f8052', '9ab786', 'dcead0'], ['021a1e', '0a3c40', '2b7672', '86c4b6']],
    veilTint: '86cdb8', ember: '3affc8', sky: '76cfc4', rim: '62d4c2' },
  opal: { share: 14, bands: .7, contrast: .65, unrest: .5, veil: .2, sprays: .45, reds: .5, hexagon: 0,
    tones: [['4a5578', '7c8bb0', 'b3c0da', 'e6ecf6'], ['5c5f86', '9094bc', 'c3c6de', 'eeeef8'], ['6a5f80', '9e92b4', 'cec4da', 'f3eef6'], ['343a5c', '606a94', '9aa6c8', 'd8e0f0']],
    veilTint: 'c4cce6', ember: '9ab0ff', sky: 'b4bfe4', rim: 'aebbea' },
};
export const GIANT_FAMILIES = { ...GAS, ...ICE };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const linear = (c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
export const hexLinear = (hex) => [0, 2, 4].map((i) => linear(parseInt(hex.slice(i, i + 2), 16) / 255));

export function giantFamily(seed, ice, temperature = null) {
  const rng = makeRng(seed + ':giant-kind'), kinds = Object.entries(ice ? ICE : GAS);
  // White water cloud wants warmth, thick yellow haze wants cold.
  const warm = clamp(((temperature || 120) - 60) / 120, 0, 1);
  const share = ([name, k]) => k.share * (name === 'pearl' ? .4 + 1.2 * warm : name === 'butter' ? 1.5 - warm : name === 'aquamarine' ? 1.3 - .6 * warm : 1);
  let at = rng() * kinds.reduce((sum, k) => sum + share(k), 0);
  for (const k of kinds) if ((at -= share(k)) <= 0) return k[0];
  return kinds[0][0];
}

// One hemisphere, from the equator up: where one band ends and the next begins.
function edges(rng, first, scale) {
  const out = [first];
  let width = first;
  while (out.at(-1) < 1.16) {
    // Neighbours differ: a broad quiet zone beside two narrow lanes.
    const taper = 1 - .45 * smooth(.2, 1.2, out.at(-1));
    width = clamp((width > .13 * scale ? .035 + .11 * rng() ** 1.4 : .05 + .22 * rng() ** 1.5) * scale * taper * 1.15, .034, .34);
    out.push(out.at(-1) + width);
  }
  return out;
}

const cache = new Map();
export function giantClimate(seed, ice, temperature = null) {
  const key = [seed, ice, temperature].join('|');
  if (cache.has(key)) return cache.get(key);
  const family = giantFamily(seed, ice, temperature), kind = GIANT_FAMILIES[family];
  const rng = makeRng(seed + ':giant-climate'), near = (x, by) => x * (1 + by * (2 * rng() - 1));
  const scale = 1 / near(kind.bands, .22);
  const contrast = near(kind.contrast, .22), unrest = near(kind.unrest, .3);
  const equator = clamp((.07 + .13 * rng()) * Math.sqrt(scale), .06, .2), offset = .05 * (2 * rng() - 1);
  const bands = [];                      // from south to north: { lo, hi, zone, tone, hue, unrest }
  for (const side of [-1, 1]) {
    const e = edges(rng, equator, scale);
    for (let i = 0; i + 1 < e.length; i++) {
      const zone = i % 2 === 1, polar = smooth(.75, 1.25, e[i]);
      // Now and then a belt is torn along its whole length while its neighbours lie still.
      const torn = rng() < .3 ? .75 + .5 * rng() : 0;
      bands.push({ lo: side * e[i] + offset, hi: side * e[i + 1] + offset, zone,
        tone: zone ? .6 + .28 * rng() : .14 + .38 * rng(), hue: rng() < .3 ? .06 + .14 * rng() : rng() < .55 ? .33 : .33 + .33 * rng(),
        unrest: clamp((zone ? .1 + .22 * rng() : .3 + .4 * rng() + torn) * (1 - polar) + polar * (.75 + .4 * rng()), 0, 1.6) });
    }
  }
  bands.push({ lo: -equator + offset, hi: equator + offset, zone: true, tone: .58 + .3 * rng(), hue: rng() < .5 ? .33 : .62, unrest: .06 + .2 * rng() });
  for (const b of bands) if (b.lo > b.hi) [b.lo, b.hi] = [b.hi, b.lo];
  bands.sort((a, b) => a.lo - b.lo);
  bands[0].lo = -1.7; bands.at(-1).hi = 1.7;

  // A jet runs along every edge, each against the last. The one at the equator is the strongest;
  // on a gas giant it runs with the spin (against +longitude here), on an ice giant against it.
  const ahead = ice ? 1 : -1, jets = [];
  const middle = bands.findIndex((b) => b.lo <= offset && b.hi >= offset), eq = bands[middle];
  jets.push({ at: offset, width: .62 * equator, power: ahead, wild: .1 });
  for (const side of [-1, 1]) {
    let sign = -1;                       // with the spin at the first edge: belts turn as lows do, zones as highs
    for (let i = middle + (side > 0 ? 1 : 0); i > 0 && i < bands.length; i += side) {
      const at = bands[i].lo, w = Math.min(bands[i].hi - Math.max(-1.35, bands[i].lo), Math.min(1.35, bands[i - 1].hi) - Math.max(-1.35, bands[i - 1].lo));
      jets.push({ at, width: clamp(.3 * w, .016, .06), power: sign * (.3 + .42 * rng()) * (1 - .45 * smooth(.6, 1.3, Math.abs(at))), wild: .55 * rng() ** 1.5 });
      sign = -sign;
    }
  }
  const n = JET_CELLS, wind = new Float32Array(n), table = new Float32Array(n * 4), hue = new Float32Array(n);
  const fine = Array.from({ length: 5 }, (_, i) => ({ f: 26 * 1.9 ** i, p: rng() * 6.283, a: .075 * .85 ** i }));
  const mixed = (lat, value) => {                       // softly from band to band
    let sum = 0, weight = 0;
    for (const b of bands) {
      const w = smooth(b.lo - .012, b.lo + .012, lat) * (1 - smooth(b.hi - .012, b.hi + .012, lat));
      sum += w * value(b); weight += w;
    }
    return sum / Math.max(1e-6, weight);
  };
  const mean = bands.reduce((s, b) => s + b.tone, 0) / bands.length;
  for (let i = 0; i < n; i++) {
    const lat = ((i + .5) / n - .5) * Math.PI, cap = Math.cos(lat);
    let u = 0;
    for (const j of jets) u += j.power * Math.exp(-(((lat - j.at) / j.width) ** 2));
    wind[i] = u * smooth(.06, .3, cap);
    const lace = fine.reduce((s, w) => s + w.a * Math.sin(lat * w.f + w.p), 0);
    const tone = .5 + (mixed(lat, (b) => b.tone) - mean) * contrast * 1.25 + (mean - .5) + lace * (.5 + .5 * contrast);
    hue[i] = mixed(lat, (b) => b.hue);
    const dusk = smooth(.95, 1.4, Math.abs(lat));
    table[i * 4] = wind[i];
    table[i * 4 + 1] = clamp(2 * mixed(lat, (b) => b.zone ? 1 : 0) - 1, -1, 1);
    table[i * 4 + 2] = clamp(tone - dusk * .22 * (ice ? -.6 : 1), .02, .98);
    // Waves break along the jets themselves
    const lee = jets.reduce((s, j) => s + (Math.abs(lat - j.at) < .2 ? j.wild * Math.exp(-(((lat - j.at) / (1.6 * j.width)) ** 2)) : 0), 0);
    table[i * 4 + 3] = (.12 + mixed(lat, (b) => b.unrest) + lee) * unrest;
    hue[i] = hue[i] * (1 - dusk * .7) + dusk * .7 * .08;
  }
  const at = (array, lat, channel = 0, stride = 1) => {
    const x = clamp((lat / Math.PI + .5) * n - .5, 0, n - 1.001), i = Math.floor(x), f = x - i;
    return array[i * stride + channel] * (1 - f) + array[(i + 1) * stride + channel] * f;
  };
  const climate = { family, ice, kind, bands, jets, table, hue, contrast, unrest, veil: clamp(near(kind.veil, .3), 0, .75), sprays: near(kind.sprays, .4), reds: clamp(near(kind.reds, .3), 0, 1.3),
    hexagon: rng() < kind.hexagon ? 1 : 0, deform: (ice ? .034 : .025) * near(1, .2), equator,
    wind: (lat) => at(wind, lat), spin: (lat) => (at(wind, lat + .004) - at(wind, lat - .004)) / .008 - at(wind, lat) * Math.tan(clamp(lat, -1.4, 1.4)),
    /** The table as the picture reads it at this height (y of a direction): wind, zone, tone, unrest. */
    read(y, out = []) { const lat = Math.asin(clamp(y, -1, 1)); for (let c = 0; c < 4; c++) out[c] = at(table, lat, c, 4); return out; } };
  climate.palette = palette(kind, rng);
  climate.veilTint = hexLinear(kind.veilTint); climate.ember = hexLinear(kind.ember);
  if (cache.size > 48) cache.delete(cache.keys().next().value);
  cache.set(key, climate);
  return climate;
}

// Linear light, HUES rows of TONES. No two worlds of a family are dyed quite alike.
function palette(kind, rng) {
  const out = new Float32Array(TONES * HUES * 4), warm = -.03 + .11 * rng(), rich = (kind.rich ?? 1) + .16 * (2 * rng() - 1), swap = .55 * rng();
  const rows = kind.tones.map((row) => row.map(hexLinear));
  for (let h = 0; h < HUES; h++) for (let i = 0; i < TONES; i++) {
    const x = i / (TONES - 1) * 3, k = Math.min(2, Math.floor(x)), f = x - k;
    const pick = (row, c) => {
      const p0 = row[Math.max(0, k - 1)][c], p1 = row[k][c], p2 = row[k + 1][c], p3 = row[Math.min(3, k + 2)][c];
      return Math.max(0, p1 + .5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))));
    };
    let rgb = [0, 1, 2].map((c) => h === 1 || h === 2 ? pick(rows[h], c) * (1 - swap) + pick(rows[3 - h], c) * swap : pick(rows[h], c));
    const grey = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
    rgb = rgb.map((v, c) => Math.max(0, grey + (v - grey) * rich) * (1 + warm * (1 - c)));
    out.set([...rgb, 1], (h * TONES + i) * 4);
  }
  return out;
}
