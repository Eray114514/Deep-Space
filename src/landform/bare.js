// The ground of a world without rivers: which landform it is built of, and
// what it is made of. Every landform answers in its own words; here they
// become the same five numbers for the mesh, the pages and the shader.
import { createCraters } from './craters.js';
import { createDesert } from './desert.js';
import { createIce } from './ice.js';
import { createLava } from './lava.js';
import { made } from './makes.js';
import { LAVA, createStrata } from './strata.js';
import { admit, clamp, mix, smooth } from './shape.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const MAKE = { craters: createCraters, desert: createDesert, ice: createIce, lava: createLava, strata: createStrata };

const shed = (m, o) => { o.salt = m.salt ?? 0; o.wet = m.wet ?? 0; o.shore = m.shore ?? 0; o.near = m.near; o.fell = m.fell; o.low = m.low; o.heap = m.heap; };
// What a landform reports, turned into `light` (brightness over the plain
// ground, 0 to 2), `rock`, and the shares of the world's two other materials.
const READ = {
  // `first` is old lava, `second` ground broken lately and not yet darkened
  craters(m, o, k) { o.light = m.albedo; o.rock = m.rock; o.first = m.mare; o.second = clamp((m.albedo - 1) / (k.bright - 1)) * (1 - m.mare); },
  // `first` is what wells up along cracks, or the dust of ages, `second` clear ice, or on a world
  // whose level ground is brown the snow of its mountains
  ice(m, o, k) {
    const bare = clamp(m.fresh), dust = k.dust * m.old * (1 - bare);
    o.light = clamp(mix(1, k.fallow, m.old * (1 - bare)) * m.shade, 0, 2); o.rock = m.rock;
    o.first = clamp(Math.max(m.stain * (1 - bare), dust)); o.second = clamp(m.blue * (1 - 0.7 * o.first) + k.slab * m.level + (k.snow ?? 0) * m.snow);
  },
  // `first` is sand, `second` the palest beds and dust; the rest as in `strata`
  desert(m, o) { o.light = m.light; o.rock = m.rock; o.first = m.sand; o.second = m.pale; shed(m, o); },
  // `light` goes from new glass to what weather has browned, `rock` is how far the crust
  // is torn to clinker, `first` what the vents have made of it, from rust through ochre
  // to sulphur (burnt), `second` how hot the ground still is; `rock` past 0.6 is a wall
  lava(m, o) { o.light = mix(0.55, 1.5, m.age); o.rock = mix(0.6 * m.rough, 1, m.wall); o.first = m.sulfur; o.second = m.glow; shed(m, o); },
  // `first` and `second` are the paler and the greener of the beds; `rock` says what lies
  // here (strata.js), `fell`, `low` and `heap` what a cliff has shed
  strata(m, o) { o.light = m.light; o.rock = m.rock; o.first = m.pale; o.second = m.green; shed(m, o); },
};

// Ice comes in few kinds, and one glance should tell them apart.
const ICES = {
  // a sheet of ice over a rocky world: ranges cross it in long chains, with glaciers coming down from them
  ranges: { form: { activity: 0.35, cover: 0.4, age: 0.12, plains: 0, craters: 0, chains: 7, rifts: 2, caps: 0.42, drifts: 2.2, stain: 0.12, peaks: 2900 }, dust: 0.5, fallow: 0.95, slab: 0.5,
    look: { ground: '#b4bcc2', rock: '#494642', first: '#7d6748', second: '#4f86a6' } },
  // a shell worked by tides: cream, crossed by rust-coloured lines
  lines: { form: { activity: 1, cover: 1, age: 0.08, arcs: 380, dusk: 0.75, craters: 0, drifts: 0.9 }, dust: 0.3, fallow: 0.9, slab: 0.4,
    look: { ground: '#b0bac1', rock: '#5f6366', first: '#743614', second: '#6f97ab' } },
  // old dark country cut into blocks by lanes of bright grooves, and frost at the poles
  grooves: { form: { activity: 0.7, cover: 1, age: 0.6, order: 0.85, chaos: 0, plains: 0, lanes: true, renewed: 0.6, frost: 1, rifts: 1, riftDeep: 2200, drifts: 0.7 }, dust: 0.85, fallow: 0.8, slab: 0.3, snow: 0.7,
    look: { ground: '#a3a09a', rock: '#57534f', first: '#46392d', second: '#c0cbd1' } },
  // shell broken into rafts that froze in again
  chaos: { form: { activity: 0.6, cover: 1, age: 0.25, chaos: 0.45, stain: 1.2, plains: 0, arcs: 150, dusk: 0.4, craters: 0.08, drifts: 0.8 }, dust: 0.5, fallow: 0.85, slab: 0.5,
    look: { ground: '#a2a49f', rock: '#5c5f61', first: '#4d2a20', second: '#83a5ae' } },
  // white as new snow, for it is: cracks at one pole breathe it out, and the other is old and full of craters
  stripes: { form: { activity: 0.5, cover: 1, age: 0.45, order: 0.5, chaos: 0, plains: 0, stain: 0.05, dirt: 0.35, stripes: 5, renewed: 0.55, arcs: 40, drifts: 1.2, cracks: 0.5 }, dust: 0.55, fallow: 0.86, slab: 0.4,
    look: { ground: '#bfc8cc', rock: '#62686d', first: '#7c8890', second: '#3f8a9c' } },
  // nothing has happened here since the bombardment but dust, and that on one side; each new crater shows white
  dusty: { form: { activity: 0.3, cover: 1, age: 0.9, order: 0.8, plains: 0, renewed: 0, rayed: 5, laid: 0.26, sided: 0.85 }, dust: 0.94, fallow: 0.85, slab: 0.4, snow: 0.7,
    look: { ground: '#b9bab7', rock: '#40372f', first: '#4a3428', second: '#d6dcde' } },
  // one great plain of soft pale ice under mountains, a girdle of dark red ground, and yellowish frost over the rest
  plains: { form: { activity: 0.15, cover: 0.7, age: 0.55, plains: 0.075, basin: 0.44, belt: 1, renewed: 0.72, peaks: 3200, rifts: 1, caps: 0.3, drifts: 0.5 }, dust: 0.92, fallow: 0.8, slab: 0.45, snow: 0.85,
    look: { ground: '#ab9474', rock: '#56524e', first: '#4b1d12', second: '#c3cbcc' } },
};
// No two of a kind are quite of one colour: salts and tars tint one, another is clean.
const blend = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t)).toString(16).padStart(2, '0')).join('');
const tinted = (look, u, v) => ({ ...look, ground: blend(look.ground, u < 0.5 ? '#c09a78' : '#a3b6c0', 0.55 * Math.abs(2 * u - 1)), first: blend(look.first, v < 0.5 ? '#6e4c26' : '#39363d', 0.8 * Math.abs(2 * v - 1)) });
const AT_HOME = { ':p:0,0,0:2': 'ranges', ':p:0,0,0:3': 'lines', ':m:0,0,0:3:0': 'grooves', ':p:0,0,0:4': 'stripes', ':p:0,0,0:5': 'dusty', ':p:0,0,0:6': 'plains' };

// Regolith darkens and reddens with iron; charcoal comes from carbon.
const DUSTS = [
  { ground: '#8d8276', rock: '#a39b90', first: '#7d736a', second: '#b9b2a6' },
  { ground: '#94775d', rock: '#a98f78', first: '#7f6856', second: '#c4b098' },
  { ground: '#6d6763', rock: '#8a8580', first: '#686461', second: '#a9a49c' },
];

// Where there is no air either, no more is left than the Moon has: dust that
// gives back an eighth of the light, and what is broken fresh hardly another hue.
// Its brightness is all in `light`.
const AIRLESS = [
  { ground: '#666461', rock: '#7a7875', first: '#615f5d', second: '#6a6968' },
  { ground: '#6d645b', rock: '#81776d', first: '#635e58', second: '#726a63' },
  { ground: '#606161', rock: '#767777', first: '#5b5d5f', second: '#656768' },
];

// Beds of ash and mud: iron makes them red or, short of air, green.
const PAINTED = [
  { ground: '#7f523a', rock: '#3a312d', first: '#bba07b', second: '#6c7463' },
  { ground: '#b08a5c', rock: '#37332f', first: '#d6c9b0', second: '#59483d' },
  { ground: '#878b80', rock: '#3a3531', first: '#c4b9a2', second: '#90604d' },
];

// Red with rust under old thin air, or buff and grey; the sand is often ground from dark lava.
const DRY = [
  { ground: '#a0664a', rock: '#54403a', first: '#b5805a', second: '#cdb59b' },
  { ground: '#95664a', rock: '#4a3a35', first: '#5f4840', second: '#c8b49c' },
  { ground: '#a98a66', rock: '#5b4b40', first: '#c7a878', second: '#d3c7b0' },
];
// Gypsum blown from dry lakes over brown rock, and black sand over ground as red as brick.
const DRIER = [
  { ground: '#977866', rock: '#4d4340', first: '#dbd1c1', second: '#e2d8c8' },
  { ground: '#8d4c37', rock: '#3b2a27', first: '#493a36', second: '#cf9c78' },
];
// Basalt, what is broken from it, sulphur, the heat of what still flows; basalt that has
// lain for ages, and cinders rusted by steam.
const BURNT = [
  { ground: '#232327', rock: '#1a191b', first: '#c9b05a', second: '#ff5a1c', old: '#38363a', rust: '#4e2c20' },
  { ground: '#262424', rock: '#1b1919', first: '#c4a566', second: '#ff6a24', old: '#3e393a', rust: '#543224' },
];
// The ground of such a world by how old it is and how the vents have changed it, as the
// shader has it (burntGround in bare-ground-wgsl.js).
function burnt([ground, , sulphur, , old, rust], light, vent, i) {
  let c = mix(ground[i] * Math.min(light, 1), old[i] * light / 1.5, smooth(0.8, 1.5, light)); const age = mix(0.6, 1.1, smooth(0.55, 1.4, light));
  c = mix(c, rust[i] * age, 0.88 * smooth(0.04, 0.40, vent)); c = mix(c, (0.62 * rust[i] + 0.38 * sulphur[i]) * age, smooth(0.40, 0.66, vent)); return mix(c, sulphur[i], smooth(0.66, 0.98, vent));
}

/** The recipe of a world, in numbers a thread can be handed, or null when it is not one of these. */
export function bareSpec(world) { const spec = typical(world); return spec && !AT_HOME_ANY.test(world.seed) ? made(spec) : spec; }
const AT_HOME_ANY = /:[pm]:0,0,0:/;               // (the worlds of the home system are as they were chosen)

function typical({ seed, R, type, isMoon = false, gravity = 0.3, formation = null, airless = false }) {
  const rng = makeRng(seed + ':bare:1'), pick = rng(), f = formation || {}, hot = f.equilibriumK ?? 200;
  if (type === 'barren') {
    const options = { mare: isMoon ? 0.17 + 0.1 * rng() : 0.3, density: clamp(0.72 + 0.3 * (f.impactRate ?? 0.7), 0.6, 1), heroes: 5 + 5 * rng() };
    const kind = pick < 0.6 ? 0 : pick < 0.85 ? 1 : 2;
    if (airless) return { form: 'craters', seed, R, options: { gravity, ...options, lunar: true, dark: 0.50, bright: 1.8 }, read: { bright: 1.8 }, look: AIRLESS[kind] };
    return { form: 'craters', seed, R, options: { gravity, ...options, lunar: true, dark: 0.58, bright: 1.75 }, read: { bright: 1.75 }, look: DUSTS[kind] };
  }
  if (type === 'ice') {
    const own = Object.keys(AT_HOME).find((tail) => seed.endsWith(tail)), alive = (f.recycling ?? 0.2) + 0.5 * (f.extension ?? 0.3), rocky = (f.rock ?? 0.4) > 0.6;
    const kind = own ? AT_HOME[own] : rocky && hot > 110 ? (pick < 0.55 ? 'ranges' : pick < 0.8 ? 'grooves' : 'stripes') : hot < 95 ? (pick < 0.5 ? 'dusty' : 'plains')
      : alive > 0.55 ? (pick < 0.5 ? 'lines' : pick < 0.75 ? 'stripes' : 'chaos') : pick < 0.35 ? 'chaos' : pick < 0.65 ? 'grooves' : pick < 0.8 ? 'stripes' : 'dusty';
    const { form, look, ...read } = ICES[kind]; return { form: 'ice', kind, seed, R, options: { gravity, ...form }, read, look: own ? look : tinted(look, rng(), rng()) };
  }
  // most dry worlds had water once, and have the pans it left; on some there is brine in them still
  const own_ = makeRng(seed + ':bare:salt'), salts = { pans: own_() < 0.8 ? 0.22 + 0.36 * own_() : 0, brine: 0.2 + 0.7 * own_() };
  if (type === 'desert') return { form: 'desert', seed, R, options: { gravity, sand: 0.25 + 0.35 * rng(), floods: 0.6 + 0.6 * rng(), ...salts }, read: {}, look: rng() < 0.36 ? DRIER[Math.floor(6 * pick) % 2] : DRY[Math.floor(3 * pick)] };
  if (type === 'lava') return { form: 'lava', seed, R, options: { gravity, activity: clamp(0.45 + 0.6 * (f.volcanicActivity ?? 0.6), 0.5, 1) }, read: {}, look: BURNT[Math.floor(2 * pick)] };
  // the moon of the home world: ochre and cream, rust in the walls of its rifts
  if (type === 'exotic') return { form: 'strata', seed, R, options: { gravity, ...salts }, grass: seed.endsWith(':m:0,0,0:0:0') ? 0.12 : makeRng(seed + ':bare:grass')() * 0.44 - 0.18, read: {}, look: PAINTED[seed.endsWith(':m:0,0,0:0:0') ? 1 : Math.floor(3 * pick)] };
  return null;
}

export const SALT = [0.62, 0.60, 0.56];
// Salt with the dust of the country on it, by how clean it is (0.5 to 1; so too in bare-ground-wgsl.js)
const dustOver = (salt, soil, clean) => { const dusty = 0.85 * soil + 0.22 * salt; return dusty + (salt - dusty) * Math.min(1, Math.max(0, 2 * clean - 1)); };
// What a sward of these worlds gives back beside the leaves it is made of, one lying in another's shade.
export const SWARD = [0.692, 0.587, 0.594];

// Where grass grows on a world that has it but no rivers: in countries, in those in meadows a few
// kilometres long, broken up along their edges. The leaves go by it, the trees, and the colour of the
// ground from as far as one can see it.
class Turf {
  constructor(seed, R, most) { const rng = makeRng(seed + ':bare:turf'); this.a = new TerrainSimplex(rng); this.b = new TerrainSimplex(rng); this.R = R; this.most = most; }

  // How much there is, 0 to 1, `h` metres up. What is too fine to be seen at `see` widens the change
  // from bare to grown: from space the countries run into each other, and only close by have an edge.
  at(x, y, z, see, h) {
    const { a, b, R } = this; let soft = 0, v = this.most + 0.40 * a.noise(2.6 * x + 7, 2.6 * y, 2.6 * z) + 0.24 * b.noise(8.3 * x, 8.3 * y + 3, 8.3 * z) - 0.16 * Math.tanh(h / 900);
    for (const [metres, much, n] of [[21000, 0.17, b], [9000, 0.20, a], [3100, 0.26, b], [1050, 0.26, a], [360, 0.17, b], [120, 0.10, a], [42, 0.07, b]]) { const f = R / metres, k = admit(f, see); if (k) v += k * much * n.noise(x * f, y * f + metres, z * f); soft += (1 - k) * much * much; }
    soft = 1.15 * Math.sqrt(soft); return smooth(-0.10 - soft, 0.30 + soft, v);
  }
}
// The slot for bare rock says on such a world how much grass there is as well: there is never both.
export const packed = ({ rock, grass }) => grass === undefined ? rock : 0.5 + 0.5 * (clamp(rock) - grass);
const linear = (byte) => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const colourOf = (hex) => [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)));

export const COLOURS = ['ground', 'rock', 'first', 'second', 'old', 'rust'];
export class Bare {
  // `keen`: how small a crater still shows, see craters.js
  constructor(spec, keen = 1) {
    this.spec = spec; this.R = spec.R; this.form = MAKE[spec.form]({ seed: spec.seed, R: spec.R, keen, ...spec.options });
    if (spec.form === 'craters') spec.options.tide ??= this.form.tide;    // found once, for the threads as well
    this.beds = spec.form === 'strata' || spec.form === 'desert';     // built of beds of rock, by strata.js
    this.sheds = this.beds || spec.form === 'lava';                   // and says where broken stone lies under an edge
    this.turf = spec.grass === undefined ? null : new Turf(spec.seed, spec.R, spec.grass);
    this.read = READ[spec.form]; this.mark = {}; this.look = spec.look;
    this.colours = COLOURS.map((name) => colourOf(spec.look[name] ?? spec.look.ground));
  }

  // The colour of such ground, as the shader mixes it.
  colour({ light, rock, first, second, salt = 0, wet = 0 }, out) {
    if (this.beds) rock = smooth(LAVA - 0.12, LAVA + 0.04, rock);    // the other beds have the colours of the ground
    if (this.spec.form === 'lava') { const c = this.colours; out.r = burnt(c, light, first, 0); out.g = burnt(c, light, first, 1); out.b = burnt(c, light, first, 2); return out; }
    const [g, r, a, b] = this.colours, mixed = (i) => mix(mix(mix(g[i], a[i], first), b[i], second) * light, r[i] * mix(light, 1, 0.6), rock);
    out.r = mixed(0); out.g = mixed(1); out.b = mixed(2);
    if (salt > 0) { const c = 1 - 0.55 * wet; out.r = mix(out.r, dustOver(SALT[0], g[0], light) * c, salt); out.g = mix(out.g, dustOver(SALT[1], g[1], light) * c, salt); out.b = mix(out.b, dustOver(SALT[2], g[2], light) * c, salt); } return out;
  }

  // By how many stops the land is darker than most, and is to stay so in a picture of it
  // (exposure-meter.js): what is as black as fresh lava has to look it.
  get deep() { if (this.spec.form !== 'lava') return 0; const { r, g, b } = this.mean ??= this.meanColour(200); return clamp(0.7 * Math.log2(0.13 / (0.2126 * r + 0.7152 * g + 0.0722 * b)), 0, 1.9); }

  // And that of the whole world, from places spread evenly over it.
  meanColour(count = 400) {
    const sum = { r: 0, g: 0, b: 0 }, at = {}, c = {};
    for (let i = 0; i < count; i++) {
      const y = 1 - 2 * (i + 0.5) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      this.sample(Math.cos(a) * r, y, Math.sin(a) * r, 40, at); this.colour(at, c); sum.r += c.r / count; sum.g += c.g / count; sum.b += c.b / count;
    }
    return sum;
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see, out = null) {
    if (!out) return this.form.sample(x, y, z, see, null);
    const h = this.form.sample(x, y, z, see, this.mark); this.read(this.mark, out, this.spec.read);
    if (this.turf) out.grass = Math.max(this.turf.at(x, y, z, see, h), 0.9 * out.shore) * (1 - smooth(0.12, 0.5, out.rock)) * (1 - smooth(0, 0.35, out.salt));
    return h;
  }
}
