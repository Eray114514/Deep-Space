// The ground of a world without rivers: which landform it is built of, and
// what it is made of. Every landform answers in its own words; here they
// become the same five numbers for the mesh, the pages and the shader.
import { createCraters } from './craters.js';
import { createDesert } from './desert.js';
import { createIce } from './ice.js';
import { createLava } from './lava.js';
import { LAVA, createStrata } from './strata.js';
import { clamp, mix, smooth } from './shape.js';
import { makeRng } from '../rng.js';

const MAKE = { craters: createCraters, desert: createDesert, ice: createIce, lava: createLava, strata: createStrata };

const shed = (m, o) => { o.near = m.near; o.fell = m.fell; o.low = m.low; o.heap = m.heap; };
// What a landform reports, turned into `light` (brightness over the plain
// ground, 0 to 2), `rock`, and the shares of the world's two other materials.
const READ = {
  // `first` is old lava, `second` ground broken lately and not yet darkened
  craters(m, o, k) { o.light = m.albedo; o.rock = m.rock; o.first = m.mare; o.second = clamp((m.albedo - 1) / (k.bright - 1)) * (1 - m.mare); },
  // `first` is what wells up along cracks, or the dust of ages, `second` clear ice
  ice(m, o, k) {
    const bare = clamp(m.fresh), dust = k.dust * m.old * (1 - bare);
    o.light = clamp(mix(1, k.fallow, m.old * (1 - bare)) * m.shade, 0, 2); o.rock = m.rock;
    o.first = clamp(Math.max(m.stain * (1 - bare), dust)); o.second = clamp(m.blue * (1 - 0.7 * o.first) + k.slab * m.level);
  },
  // `first` is sand, `second` the palest beds and dust; the rest as in `strata`
  desert(m, o) { o.light = m.light; o.rock = m.rock; o.first = m.sand; o.second = m.pale; shed(m, o); },
  // `rock` is how far the crust is torn to clinker, `first` what the vents
  // breathed out, `second` how hot the ground still is
  lava(m, o) { o.light = mix(0.62, 1.14, m.age); o.rock = 0.6 * m.rough; o.first = m.sulfur; o.second = m.glow; shed(m, o); },
  // `first` and `second` are the paler and the greener of the beds; `rock` says what lies
  // here (strata.js), `fell`, `low` and `heap` what a cliff has shed
  strata(m, o) { o.light = m.light; o.rock = m.rock; o.first = m.pale; o.second = m.green; shed(m, o); },
};

// Ice comes in few kinds, and one glance should tell them apart.
const ICES = {
  // thin ice over a rocky world: ranges stand through it
  ranges: { form: { activity: 0.35, cover: 0.4, age: 0.12, plains: 0.1 }, dust: 0.5, fallow: 0.95, slab: 0.5,
    look: { ground: '#a7b0b6', rock: '#5b5149', first: '#7d6748', second: '#5a8ba6' } },
  // a shell worked by tides: cream, crossed by rust-coloured lines
  lines: { form: { activity: 1, cover: 1, age: 0.08, arcs: 420, dusk: 0.5 }, dust: 0.3, fallow: 0.9, slab: 0.4,
    look: { ground: '#a89d8b', rock: '#54433a', first: '#5c2814', second: '#7d9aa6' } },
  // old dark country cut into blocks by lanes of bright grooves
  grooves: { form: { activity: 0.7, cover: 1, age: 0.6, order: 0.85, chaos: 0, plains: 0, lanes: true, renewed: 0.6 }, dust: 0.85, fallow: 0.8, slab: 0.3,
    look: { ground: '#a39d93', rock: '#4a423a', first: '#4f4439', second: '#c0cbd1' } },
  // shell broken into rafts that froze in again
  chaos: { form: { activity: 0.6, cover: 1, age: 0.25, chaos: 0.9, stain: 1.5, plains: 0, arcs: 150 }, dust: 0.5, fallow: 0.85, slab: 0.5,
    look: { ground: '#a2a49f', rock: '#4c3a33', first: '#4d2a20', second: '#83a5ae' } },
  // nothing has happened here since the bombardment but dust; each new crater shows white
  dusty: { form: { activity: 0.3, cover: 1, age: 0.9, order: 0.8, plains: 0, renewed: 0, rayed: 5, laid: 0.26 }, dust: 0.94, fallow: 0.85, slab: 0.4,
    look: { ground: '#b9bab7', rock: '#40372f', first: '#4a3e34', second: '#d6dcde' } },
  // wide plains of soft blue ice between dark, reddened highlands
  plains: { form: { activity: 0.15, cover: 0.7, age: 0.55, plains: 0.3 }, dust: 0.9, fallow: 0.8, slab: 1,
    look: { ground: '#9c8a78', rock: '#75665b', first: '#54301f', second: '#adb9ba' } },
};
const AT_HOME = { ':p:0,0,0:2': 'ranges', ':p:0,0,0:3': 'lines', ':m:0,0,0:3:0': 'grooves', ':p:0,0,0:4': 'chaos', ':p:0,0,0:5': 'dusty', ':p:0,0,0:6': 'plains' };

// Regolith darkens and reddens with iron; charcoal comes from carbon.
const DUSTS = [
  { ground: '#8d857b', rock: '#a39b90', first: '#7f7a75', second: '#b6b1a8' },
  { ground: '#94785f', rock: '#a98f78', first: '#75706c', second: '#c2ac93' },
  { ground: '#6b6764', rock: '#8a8580', first: '#6a6663', second: '#a7a39c' },
];

// Where there is no air either, no more is left than the Moon has: dust that
// gives back an eighth of the light, and what is broken fresh hardly another hue.
// Its brightness is all in `light`.
const AIRLESS = [
  { ground: '#6d6862', rock: '#837e77', first: '#66635f', second: '#716e6a' },
  { ground: '#75675a', rock: '#8a7c6e', first: '#686159', second: '#7a6e63' },
  { ground: '#666360', rock: '#7d7a76', first: '#605f5d', second: '#6c6b69' },
];

// Beds of ash and mud: iron makes them red or, short of air, green.
const PAINTED = [
  { ground: '#7f523a', rock: '#3a312d', first: '#bba07b', second: '#6c7463' },
  { ground: '#b08a5c', rock: '#37332f', first: '#d6c9b0', second: '#59483d' },
  { ground: '#878b80', rock: '#3a3531', first: '#c4b9a2', second: '#90604d' },
];

// Red with rust under old thin air, or buff and grey; the sand is often ground from dark lava.
const DRY = [
  { ground: '#a0664a', rock: '#54403a', first: '#b5805a', second: '#c9a17c' },
  { ground: '#95664a', rock: '#4a3a35', first: '#5c4a42', second: '#c2a184' },
  { ground: '#a98a66', rock: '#5b4b40', first: '#c7a878', second: '#d3c3a4' },
];
// Basalt, sulphur, and the heat of what still flows.
const BURNT = [
  { ground: '#2a292a', rock: '#151517', first: '#a8925c', second: '#ff5a1c' },
  { ground: '#302b29', rock: '#181617', first: '#9b6f4a', second: '#ff6a24' },
];

/** The recipe of a world, in numbers a thread can be handed, or null when it is not one of these. */
export function bareSpec({ seed, R, type, isMoon = false, gravity = 0.3, formation = null, airless = false }) {
  const rng = makeRng(seed + ':bare:1'), pick = rng(), f = formation || {}, hot = f.equilibriumK ?? 200;
  if (type === 'barren') {
    const options = { mare: isMoon ? 0.17 + 0.1 * rng() : 0.3, density: clamp(0.72 + 0.3 * (f.impactRate ?? 0.7), 0.6, 1), heroes: 5 + 5 * rng() };
    const kind = pick < 0.6 ? 0 : pick < 0.85 ? 1 : 2;
    if (airless) return { form: 'craters', seed, R, options: { gravity, ...options, lunar: true, dark: 0.50, bright: 1.95 }, read: { bright: 1.95 }, look: AIRLESS[kind] };
    return { form: 'craters', seed, R, options: { gravity, ...options }, read: { bright: 1.75 }, look: DUSTS[kind] };
  }
  if (type === 'ice') {
    const own = Object.keys(AT_HOME).find((tail) => seed.endsWith(tail)), alive = (f.recycling ?? 0.2) + 0.5 * (f.extension ?? 0.3), rocky = (f.rock ?? 0.4) > 0.6;
    const kind = own ? AT_HOME[own] : rocky && hot > 110 ? (pick < 0.6 ? 'ranges' : 'grooves') : hot < 95 ? (pick < 0.5 ? 'dusty' : 'plains')
      : alive > 0.55 ? (pick < 0.6 ? 'lines' : 'chaos') : pick < 0.4 ? 'chaos' : pick < 0.75 ? 'grooves' : 'dusty';
    const { form, look, ...read } = ICES[kind]; return { form: 'ice', kind, seed, R, options: { gravity, ...form }, read, look };
  }
  if (type === 'desert') return { form: 'desert', seed, R, options: { gravity, sand: 0.25 + 0.35 * rng(), floods: 0.6 + 0.6 * rng() }, read: {}, look: DRY[Math.floor(3 * pick)] };
  if (type === 'lava') return { form: 'lava', seed, R, options: { gravity, activity: clamp(0.45 + 0.6 * (f.volcanicActivity ?? 0.6), 0.5, 1) }, read: {}, look: BURNT[Math.floor(2 * pick)] };
  // the moon of the home world: ochre and cream, rust in the walls of its rifts
  if (type === 'exotic') return { form: 'strata', seed, R, options: { gravity }, read: {}, look: PAINTED[seed.endsWith(':m:0,0,0:0:0') ? 1 : Math.floor(3 * pick)] };
  return null;
}

const linear = (byte) => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const colourOf = (hex) => [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)));

export class Bare {
  // `keen`: how small a crater still shows, see craters.js
  constructor(spec, keen = 1) {
    this.spec = spec; this.R = spec.R; this.form = MAKE[spec.form]({ seed: spec.seed, R: spec.R, keen, ...spec.options });
    if (spec.form === 'craters') spec.options.tide ??= this.form.tide;    // found once, for the threads as well
    this.beds = spec.form === 'strata' || spec.form === 'desert';     // built of beds of rock, by strata.js
    this.sheds = this.beds || spec.form === 'lava';                   // and says where broken stone lies under an edge
    this.read = READ[spec.form]; this.mark = {}; this.look = spec.look;
    this.colours = ['ground', 'rock', 'first', 'second'].map((name) => colourOf(spec.look[name]));
  }

  // The colour of such ground, as the shader mixes it.
  colour({ light, rock, first, second }, out) {
    if (this.beds) rock = smooth(LAVA - 0.12, LAVA + 0.04, rock);    // the other beds have the colours of the ground
    const [g, r, a, b] = this.colours, hot = this.spec.form === 'lava' ? 0 : second, mixed = (i) => mix(mix(mix(g[i], a[i], first), b[i], hot) * light, r[i] * mix(light, 1, 0.6), rock);
    out.r = mixed(0); out.g = mixed(1); out.b = mixed(2); return out;
  }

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
    const h = this.form.sample(x, y, z, see, this.mark); this.read(this.mark, out, this.spec.read); return h;
  }
}
