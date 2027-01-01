// Colours of the ground on a world with a solved landform: reflectances
// measured from the air, each bent a little toward the hues of the world. The
// terrain shader lays them out at every pixel (land-cover-wgsl.js); grass,
// stones and light that must match the ground ask for the plain mixture here.
import { clamp, smoothstep } from '../noise.js';
import { floodLine } from './channel.js';
import { springAt } from './springs.js';

// Linear, with the part of the world's own palette it leans on and how far.
export const LAND = [
  ['turf', [0.068, 0.090, 0.024], 'meadow', 0.45],
  ['straw', [0.197, 0.163, 0.083], 'meadow', 0.10],
  ['heath', [0.092, 0.076, 0.043], 'rock', 0.15],
  ['earth', [0.175, 0.122, 0.076], 'rock', 0.25],
  ['desert', [0.375, 0.262, 0.158], 'sand', 0.25],
  ['pale', [0.222, 0.207, 0.184], 'rock', 0.25],
  ['dark', [0.082, 0.079, 0.076], 'rock', 0.20],
  ['rust', [0.205, 0.128, 0.082], 'rock', 0.15],
  ['beach', [0.430, 0.362, 0.262], 'sand', 0.30],
  ['snow', [0.860, 0.878, 0.892], 'snow', 0.12],
];

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// The same ten places where nothing grows and the ground is what hot springs
// have made of it: rock boiled to clay and iron, and the salts of dead lakes.
const MINERAL = [
  [0.082, 0.077, 0.050],   // turf: mats of algae in the wet
  [0.470, 0.370, 0.115],   // straw: a crust of sulphur
  [0.172, 0.126, 0.108],   // heath: tuff
  [0.262, 0.148, 0.060],   // earth: ochre
  [0.268, 0.205, 0.142],   // desert: salty silt
  [0.330, 0.258, 0.182],   // pale: rhyolite
  [0.046, 0.042, 0.041],   // dark: basalt
  [0.168, 0.062, 0.031],   // rust: iron
  [0.600, 0.570, 0.510],   // beach: a pan of salt
  [0.060, 0.030, 0.010],   // snow: the water of its rivers
];

export function landPalette(pal) {
  if (pal.mineral) return MINERAL.map((c, i) => i === 9 && pal.water ? [pal.water.r, pal.water.g, pal.water.b] : c.map((v, k) => v * pal.mineral[k]));
  const own = { meadow: pal.meadow ?? pal.land?.[2]?.c, rock: pal.rock, sand: pal.land?.[0]?.c, snow: pal.snow };
  return LAND.map(([, c, kin, share]) => {
    const k = own[kin]; if (!k) return [...c];
    // hue and depth of the world's colour, at the brightness measured here
    const gain = luma(...c) / Math.max(1e-3, luma(k.r, k.g, k.b)), to = [k.r * gain, k.g * gain, k.b * gain];
    return c.map((v, i) => v + (to[i] - v) * share);
  });
}

const [TURF, STRAW, HEATH, EARTH, DESERT, PALE, DARK, RUST, BEACH] = LAND.keys();
const a = [0, 0, 0], b = [0, 0, 0], LEAN = [0.48, 0.35, 0.16], SAND = [0.16, 0.12, 0.04], RED = [0.08, -0.14, -0.30], VARNISH = [1.22, 0.92, 0.70], LICHEN = [0.72, 0.78, 0.66];
const mix = (out, p, q, t) => { for (let i = 0; i < 3; i++) out[i] = p[i] + (q[i] - p[i]) * t; return out; };

// How much of the ground is beach: all of a low shore that the waves reach (`shore`
// is the height that counts for that), but up a river, whose plain lies as low a
// long way inland, only the very edge of the water.
function strandAt(field, x, y, z, h, tilt, river, shore) {
  const top = 6 - 4.3 * field.fieldAt(x * 0.00071 + 13.6, y * 0.00071 + 13.6, z * 0.00071 + 13.6);
  return (1 - smoothstep(top * 0.5, top, Math.max(h, shore))) * (1 - smoothstep(0.22, 0.46, tilt)) * Math.max(smoothstep(30, 190, river), 1 - smoothstep(0, 0.9, h));
}

// The ground without its snow and its patches. `slope` is one less the cosine
// of the lie, and may be asked for apart from the slope that is there. As
// `leaves` have it that grow there, no sand is in it and no stones of a river.
export function landColourAt(field, dir, h, slope, out, leaves = false) {
  if (field.pal.mineral) return mineralColourAt(field, dir, h, slope, out);
  const x = dir.x * field.R, y = dir.y * field.R, z = dir.z * field.R, shield = field.fieldAt(x * 0.0000031 + 2.1, y * 0.0000031 + 2.1, z * 0.0000031 + 2.1);
  const w = shield - 0.5, province = field.fieldAt(y * 0.0000078 + w * 3.4 + 5, z * 0.0000078 - w * 2.6 + 5, x * 0.0000078 + w * 1.9 + 5);
  const f = (province - 0.5) * 2.6, weave = field.fieldAt(z * 0.000027 + f, x * 0.000027 + f, y * 0.000027 + f) - 0.5, q = weave * 2.2, twill = field.fieldAt(x * 0.000071 + q, y * 0.000071 + q, z * 0.000071 + q) - 0.5;
  const torn = 0.55 * weave + 0.36 * twill + 0.22 * (field.fieldAt(y * 0.00019 + twill, z * 0.00019 + twill, x * 0.00019 + twill) - 0.5);
  const p = field._land ??= landPalette(field.pal), g = field.groundAt(dir), level = Math.max(0.05, 1 - slope), laid = g.rock, river = g.river;
  const tilt = Math.sqrt(Math.max(0, 1 - level * level)) / level, high = h / field.snowLineAt(field.beltAt(dir)), moist = field.landMoisture(dir) - 0.1 * g.crease;
  const cold = smoothstep(0.74, 1.04, high), bald = smoothstep(0.42, 0.90, high - 0.25 * moist), sod = (1 - bald) * smoothstep(-0.2, 0.2, moist), hold = 0.84 - 0.28 * bald + 0.22 * sod;
  const steep = smoothstep(hold, hold + 0.36, tilt + 0.08 * g.crease), rock = Math.max(steep, tilt > 0.3 ? smoothstep(0.44, 0.78, laid * (0.52 + 0.62 * bald)) : 0);
  const scree = clamp(Math.max(smoothstep(0.40 + 0.28 * sod, 0.62 + 0.36 * sod, tilt) * (1 - steep) * (1 - 0.35 * sod), cold * 0.55), 0, 1);
  const green = smoothstep(-0.26, 0.28, moist); mix(a, p[STRAW], p[TURF], green);
  const dull = luma(...a), grey = 1.1 * green * (1 - green); for (let i = 0; i < 3; i++) a[i] += (dull - a[i]) * grey;
  for (let i = 0; i < 3; i++) a[i] *= 1 + (province - 0.5 + 0.7 * torn) * LEAN[i];
  const heath = 0.85 * smoothstep(0.52, 0.82, high);
  if (moist < 0.05) {
    const tract = province + torn - 0.20 * Math.min(laid, 0.5);
    const sand = smoothstep(0.52, 0.66, tract), stones = 0.72 * smoothstep(0.50, 0.30, tract), red = smoothstep(0.44, 0.74, shield + 0.3 * torn);
    mix(b, p[EARTH], p[DESERT], smoothstep(-0.44, -0.74, moist));
    for (let i = 0; i < 3; i++) { const v = b[i] * (1 + sand * SAND[i]); b[i] = (v + (p[RUST][i] * 0.60 + p[DARK][i] * 0.40 - v) * stones) * (1 + red * RED[i]); }
    mix(a, a, b, 0.55 * smoothstep(0.02, -0.46, moist)); mix(a, a, p[HEATH], heath);
    mix(a, a, b, smoothstep(-0.34, -0.72, moist + 0.12 * torn));
  } else mix(a, a, p[HEATH], heath);
  mix(b, p[DARK], p[PALE], 0.5);
  for (let i = 0; i < 3; i++) a[i] += (b[i] + (p[PALE][i] - b[i]) * 0.12 - a[i]) * scree;
  mix(a, a, b, rock);
  if (h < 6) mix(a, a, p[leaves ? STRAW : BEACH], (leaves ? 0.8 : 1) * strandAt(field, x, y, z, h, tilt, river, g.shore));
  if (river < 60 && !leaves) { const top = floodLine(river); mix(a, a, p[PALE], 0.5 * (1 - smoothstep(top - 0.1, top + 0.16, g.rel))); }
  return out.setRGB(a[0], a[1], a[2]);
}

// The bed of rock that a cliff there is of, as landCover (land-cover-wgsl.js) draws it on the
// ground about it: pale and dark by turns up the wall, varnished in deserts, and dull with
// lichen where it rains.
export function landRockAt(field, dir, h, out) {
  if (field.pal.mineral) return mineralColourAt(field, dir, h, 0.6, out);
  const x = dir.x * field.R, y = dir.y * field.R, z = dir.z * field.R, F = (u, v, w, k, o) => field.fieldAt(u * k + o, v * k + o, w * k + o);
  const p = field._land ??= landPalette(field.pal), country = F(x, y, z, 0.00041, 5.3), slope = F(y, z, x, 0.0027, country * 1.6), hummock = F(z, x, y, 0.017, slope * 1.3);
  const dip = 700 * (F(x, y, z, 0.000043, 2.7) - 0.5) + 170 * (country - 0.5) + 46 * (slope - 0.5), region = F(x, y, z, 0.0000215, 7.7);
  const kind = field.fieldAt((h + dip + 0.031 * x - 0.022 * y + 0.026 * z) * 0.0061, country * 1.7, 4.1);
  mix(b, p[DARK], p[PALE], smoothstep(0.26, 0.70, kind + 0.30 * (region - 0.5))); mix(b, b, p[RUST], smoothstep(0.55, 0.80, region) * smoothstep(0.35, 0.65, kind) * 0.8);
  const moist = field.landMoisture(dir), dry = 0.75 * (1 - smoothstep(-0.72, -0.34, moist)), worn = (1 - smoothstep(0.74, 1.04, h / field.snowLineAt(field.beltAt(dir)))) * smoothstep(-0.05, 0.45, moist) * (0.45 + 0.55 * hummock);
  return out.setRGB(...b.map((v, i) => v * (1 + (VARNISH[i] - 1) * dry) * (1 + (LICHEN[i] - 1) * worn)));
}

const [SULPHUR, TUFF, OCHRE, SILT, RHYOLITE, BASALT, IRON, SALT] = [STRAW, HEATH, EARTH, DESERT, PALE, DARK, RUST, BEACH];
// what is left of rhyolite where steam has boiled the iron out of it
export const CLAY = [0.56, 0.61, 0.60];
const spring = {}, sinter = [0, 0, 0];
export const OWN = [0.000371, 0.000577, 0.000929];
const b1 = [0, 0, 0], b2 = [0, 0, 0], clay = [0, 0, 0], beds = [0, 0, 0], lerp = (p, q, t) => p + (q - p) * t;

// What steam, acid and dried-up lakes make of bare rock, `metres` to a pixel:
// landCover of MINERAL_COVER_WGSL (land-cover-wgsl.js), term by term.
export function mineralColourAt(field, dir, h, slope, out, metres = 4, g = field.groundAt(dir), moist = field.landMoisture(dir)) {
  const p = field._land ??= landPalette(field.pal), R = field.R, x = dir.x * R, y = dir.y * R, z = dir.z * R, N = (u, v, w) => field.fieldAt(u, v, w), fade = (v, lo, hi) => lerp(v, 0.5, smoothstep(lo, hi, metres)) - 0.5;
  const level = Math.max(0.05, 1 - slope), tilt = Math.sqrt(Math.max(0, 1 - level * level)) / level, crease = clamp(g.crease, -1, 1);
  // realms, countries, belts and districts, and patches down to a few paces; the
  // radius tells one world from the next, as no two are to a metre the same
  const [ox, oy, oz] = field._own ??= OWN.map((k) => { const v = Math.fround(Math.fround(R) * Math.fround(k)); return (v - Math.floor(v)) * 40; });
  const sx = x * 0.36 + y * 0.48 - z * 0.8, sy = y * 0.6 - x * 0.8, sz = x * 0.48 + y * 0.64 + z * 0.6, lx = x * 0.6 + z * 0.8, ly = x * 0.48 + y * 0.8 - z * 0.36, lz = y * 0.6 - x * 0.64 + z * 0.48;
  const patchy = (k, o) => 0.5 + 0.66 * (N(sx * k + o, sy * k + o, sz * k + o) + N(lx * 1.31 * k + o + 9, ly * 1.31 * k + o + 9, lz * 1.31 * k + o + 9) - 1);
  const turned = N(sx * 0.0000137 + oz, sy * 0.0000137 + ox, sz * 0.0000137 + oy) - 0.5;
  const shield = N(x * 0.0000031 + oy + 0.24 * turned, y * 0.0000031 + oz - 0.24 * turned, z * 0.0000031 + ox + 0.15 * turned) - 0.5;
  const patch = 0.62 * (N(y * 0.0000078 + shield * 1.6 + oz, z * 0.0000078 - shield * 1.3 + ox, x * 0.0000078 + shield + oy) - 0.5) + 0.5 * turned, q = patch * 1.4;
  const weave = fade(N(z * 0.000019 + q, x * 0.000019 + q, y * 0.000019 + q), 10000, 26000), r = weave * 1.7;
  const realm = N(dir.x * 3.1 + ox + 0.9 * shield, dir.y * 3.1 + oy - 0.7 * shield + 0.13 * patch, dir.z * 3.1 + oz - shield) - 0.5, clime = N(dir.x * 1.27 + oz + 0.5 * shield, dir.y * 1.27 + ox - 0.5 * shield, dir.z * 1.27 + oy + 0.08 * patch) - 0.5;
  // seen from space the great provinces tell, and what lies within one hardly
  const afield = smoothstep(1500, 6000, metres), tall = afield * (clamp(h / 1500, 0, 1.6) - 0.5), province = patch * (1 - 0.84 * afield), belt = weave * (1 - 0.72 * afield);
  const district = fade(N(z * 0.000071 + r, x * 0.000071 + r, y * 0.000071 + r), 2600, 7000), vein = fade(N(y * 0.000063 + q + 17.7, z * 0.000063 + q + 17.7, x * 0.000063 + q + 17.7), 2900, 8000);
  const a = fade(N(sx * 0.00041 + 5.3, sy * 0.00041 + 5.3, sz * 0.00041 + 5.3), 500, 1500), t = a * 1.9 + 11.9, e = fade(N(lx * 0.00057 + t, ly * 0.00057 + t, lz * 0.00057 + t), 360, 1100);
  const b = fade(patchy(0.0027, a * 1.6), 110, 420), c = fade(patchy(0.017, b * 1.3), 12, 45), d = fade(N(sx * 0.094 + c * 1.1, sy * 0.094 + c * 1.1, sz * 0.094 + c * 1.1), 2, 9);
  const broken = b * 0.55 + c * 0.6 + d * 0.45, far = smoothstep(400, 4000, metres), soft = 0.07 * far + 0.05 * afield, cut = (lo, hi, v) => smoothstep(lo - soft, hi + soft, v);
  const worn = 0.48 - 0.22 * tall + 0.5 * clime + 0.8 * realm + 0.8 * province + 0.4 * belt + 0.9 * district + 0.7 * a + 0.45 * broken;
  const high = smoothstep(350, 1300, h), iron = 0.38 + 0.22 * high + 0.20 * tall - 0.6 * clime - 0.6 * realm + 1.0 * shield + 0.4 * belt + 1.0 * vein + 0.9 * e - 0.4 * broken - 0.08 * crease;
  // ---- the hills: sound tuff and rhyolite, clay where steam has been, and iron
  for (let i = 0; i < 3; i++) clay[i] = p[RHYOLITE][i] * CLAY[i];
  mix(b1, p[TUFF], p[RHYOLITE], cut(0.28, 0.60, worn));
  mix(b1, b1, clay, 0.85 * cut(0.58, 0.74, worn) * (1 - cut(0.42, 0.56, iron)));
  mix(b1, b1, p[OCHRE], 0.9 * cut(0.46, 0.60, iron)); mix(b1, b1, p[IRON], 0.85 * cut(0.64, 0.80, iron));
  mix(b1, b1, p[BASALT], 0.85 * (1 - cut(0.14, 0.27, worn)));
  // rain washes the ribs pale and carries the colour down the gullies
  mix(b1, b1, p[RHYOLITE], 0.24 * Math.max(crease, 0)); const wash = (1 - 0.24 * Math.max(-crease, 0)) * (1 + 0.24 * c); for (let i = 0; i < 3; i++) b1[i] *= wash;
  // ---- the plains: silt and the salts of dead lakes, sands and flows of basalt
  const low = 1 - smoothstep(120, 800, h), tract = 0.5 - 0.10 * tall - 0.45 * afield * shield - 0.7 * realm - (0.8 * patch - 0.4 * weave) * (1 - 0.95 * afield) + 0.8 * vein + 0.35 * a + 0.35 * broken;
  const brine = 0.17 - afield * (0.10 + 0.22 * (1 - low)) - 0.5 * shield + 0.4 * province + 0.3 * belt + 0.7 * district + 0.7 * a + 0.5 * broken + 0.50 * low + 0.12 * moist;
  mix(b2, p[SILT], p[OCHRE], 0.60 * cut(0.40, 0.68, iron)); mix(b2, b2, p[TUFF], 0.7 * (1 - cut(0.30, 0.52, worn)));
  const salt = cut(0.60, 0.67, brine), flow = cut(0.56, 0.68, tract);
  mix(b2, b2, p[SULPHUR], (0.8 - 0.4 * far) * cut(0.50, 0.57, brine) * (1 - cut(0.62, 0.68, brine))); mix(b2, b2, p[SALT], 0.9 * salt); mix(b2, b2, p[BASALT], 0.92 * flow);
  // a river spreads dark sand over its valley, and slime keeps to the wet beside it
  const spread = (1 - smoothstep(0.20, 1, Math.min(g.river, 9000) / (95 + 190 * clamp(0.5 + 1.7 * e + 0.9 * b, 0, 1)) + 0.9 * broken)) * (1 - far), slime = 1 - smoothstep(6, 34, Math.min(g.river, 9000) + 40 * broken + metres * 0.5);
  mix(beds, p[BASALT], p[SILT], clamp(0.30 + 0.9 * b + 0.5 * c, 0, 0.8)); mix(b2, b2, beds, 0.8 * spread); mix(b2, b2, p[TURF], 0.8 * slime);
  // (from far off nothing tells hills from plains but how high the country is)
  const hills = lerp(smoothstep(0.05, 0.20, tilt + 0.10 * broken), 0.25 + 0.65 * smoothstep(150, 1500, h), far); mix(b1, b2, b1, hills);
  // ---- rock, in beds that lie tilted and bent
  const afar = smoothstep(110, 420, metres), rock = Math.max(smoothstep(0.66, 1.02, tilt + 0.5 * broken), lerp(smoothstep(0.44, 0.78, g.rock * 0.8 + 0.6 * broken), 0.6 * g.rock, afar));
  const dip = 700 * (N(x * 0.000043 + 2.7, y * 0.000043 + 2.7, z * 0.000043 + 2.7) - 0.5) + 170 * a + 46 * b, bed = (h + dip + x * 0.031 - y * 0.022 + z * 0.026) * 0.0061, kind = fade(N(bed, a * 1.7, 4.1), 45, 170) + 0.5;
  mix(beds, p[BASALT], p[RHYOLITE], smoothstep(0.30, 0.62, kind)); mix(beds, beds, p[IRON], 0.8 * smoothstep(0.55, 0.75, iron)); for (let i = 0; i < 3; i++) beds[i] *= 0.62 + 0.3 * kind;
  mix(b1, b1, beds, 0.8 * rock);
  // ---- dust, in streaks as long as the winds that laid them
  if (afield > 0) {
    const lie = (y + 0.30 * x - 0.22 * z) * 0.0000155 + shield * 1.1 + realm * 1.6, wide = fade(N(dir.x * 6.3 + ox, lie, dir.z * 6.3 + oz), 12000, 32000), thin = fade(N(dir.x * 13 + oy, lie * 2.6 + 7.1, dir.z * 13 + ox), 4500, 12000);
    const streak = wide + 0.6 * thin, blown = afield * smoothstep(-0.10, 0.14, 0.7 * clime - realm - 0.4 * tall); mix(b1, b1, p[SILT], 0.42 * blown * smoothstep(0.06, 0.36, streak));
    const swept = 1 - 0.18 * blown * smoothstep(0.06, 0.36, -streak); for (let i = 0; i < 3; i++) b1[i] *= swept;
  }
  // ---- shores: rings of salt, sulphur and iron where the water has stood
  if (h < 14) {
    const ring = h + broken * 4, flat = (1 - smoothstep(0.25, 0.5, tilt)) * Math.min(1, 160 / metres);
    mix(b1, b1, p[IRON], 0.75 * flat * (1 - smoothstep(6, 11, ring))); mix(b1, b1, p[SULPHUR], flat * (1 - smoothstep(3.2, 5, ring))); mix(b1, b1, p[SALT], flat * (1 - smoothstep(1.6, 2.6, ring)));
  }
  // the floor of a basin of hot springs (springs-wgsl.js)
  if (metres < 90 && tilt < 0.13 && h > 9 && g.river > 40 && springAt(field, dir, spring).floor > 0) {
    for (let i = 0; i < 3; i++) sinter[i] = 0.92 * lerp(p[SALT][i], [0.49, 0.455, 0.41][i], 0.6);
    mix(b1, b1, sinter, 0.88 * spring.floor * (1 - smoothstep(0.05, 0.13, tilt)) * smoothstep(9, 16, h) * smoothstep(40, 110, g.river) * (1 - smoothstep(0.1, 0.5, rock)));
  }
  // what a river lays beside itself: dark sand, and iron along the water
  if (g.river < 30) { const bar = (1 - smoothstep(4, 26, g.river)) * (1 - smoothstep(0.12, 0.45, tilt)) * (1 - smoothstep(12, 55, metres)); mix(b1, b1, p[BASALT], 0.6 * bar); mix(b1, b1, p[IRON], 0.8 * bar * (1 - smoothstep(1, 4, g.river))); }
  return out.setRGB(b1[0], b1[1], b1[2]);
}
