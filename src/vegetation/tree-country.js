// Every kind of tree there is, and which of them stand where.
//
// Each has a country: how cold and how wet it likes it, whether it is a tree of
// the deep wood, of its edge, of river banks or of the coast, and whether it lives
// with its feet in water. A cell of the trees' lattice (96 m) takes the four that do
// best in it and shares its wood out among them, so any one place has a few sorts and
// a journey passes through many.
// A rainforest is made otherwise: every storey of it has several kinds, and which
// of them is the commoner goes by the place.
//
// One rule in two tongues: whoever plants near the eye asks the first
// (cell-sampling.js), the graphics card that sows what lies beyond the second
// (webgpu/world/distant-trees-wgsl.js). No renderer imports.

// A kind's number is its place in KINDS, on every world.
const COUNTRY = {
  //            cold from, to    wet from, to   common  at an edge  by a river  near the sea  in a swamp
  oak:       [-1.00, 0.46,      0.26, 1.05,     1.00,   1.0,        1.0,        1.0,          0.02],
  beech:     [0.16, 0.56,       0.44, 1.10,     0.90,   0.5,        0.7,        0.8,          0.0],
  ash:       [0.08, 0.50,       0.46, 1.10,     0.40,   1.2,        1.8,        1.0,          0.25],
  birch:     [0.36, 0.72,       0.26, 1.10,     0.60,   1.7,        1.0,        1.0,          0.7],
  aspen:     [0.30, 0.70,       0.22, 0.82,     0.35,   1.6,        1.4,        1.0,          0.1],
  willow:    [-1.00, 0.50,      0.10, 1.20,     0.07,   1.4,        9.0,        1.0,          1.0],
  lime:      [0.12, 0.52,       0.36, 0.84,     0.35,   0.8,        1.0,        1.0,          0.0],
  poplar:    [-1.00, 0.50,      0.14, 0.72,     0.08,   2.0,        4.5,        1.0,          0.1],
  spruce:    [0.50, 2.60,       0.34, 1.20,     1.00,   0.8,        0.8,        0.9,          0.5],
  scots:     [0.28, 1.05,       -0.20, 0.54,    0.70,   1.3,        0.7,        1.4,          0.1],
  larch:     [0.58, 2.60,       0.10, 0.74,     0.50,   1.4,        1.0,        0.7,          0.6],
  acacia:    [-1.00, 0.24,      -1.00, 0.34,    1.10,   2.0,        1.0,        0.8,          0.0],
  holm:      [-1.00, 0.36,      0.04, 0.44,     0.90,   1.2,        0.8,        1.2,          0.0],
  cypress:   [-1.00, 0.36,      0.06, 0.46,     0.18,   1.5,        1.0,        1.0,          0.0],
  stonepine: [-1.00, 0.38,      0.08, 0.56,     0.30,   1.3,        0.8,        3.5,          0.0],
  // (any tree that sheds, where the snow lies: for as long as it does, they are all one)
  winter:    [-1.00, 1.90,      0.20, 1.20,     0.20,   1.7,        1.3,        0.8,          0.5],
};
// Which shed their leaves. How much of a winter a cell has: 0 to 1, by how far over the snow line
// it lies, in breadths of its hem, and by its latitude, cap being that of the polar ice
const SHEDS = ['oak', 'beech', 'ash', 'birch', 'aspen', 'willow', 'lime', 'poplar', 'larch'], WINTER = [-1.2, -0.2];
export const winterAt = (over, lat, cap) => Math.max(ramp(...WINTER, over), ramp(cap - 0.04, cap + 0.01, lat));
// The tree that shallow water is the home of, held up out of it on roots of its own:
// it grows nowhere else, and there it is most of the wood but in the cold. Beside it
// so many that the water killed.
export const STILT = 'stilt';
const SWAMP = { stilt: 7, cold: [0.46, 0.585], drowned: 0.55 };      // (by the sea, 0.6 is the edge of the polar snow)
// How far past either end of its country a tree is still found
const STRAY = 0.07;
// ...and how common it is where nothing that does better grows
const LAST = 0.015;
// (but a tree whose country ends below this has no stray in it, nor in the snow)
const HARDY = 1.0, FROST = [0.56, 0.76];
// Stands: a few hundred metres and a few kilometres across, in which one kind crowds
// out the others; how much either counts, as a power of e
export const STANDS = [[420, 1.25], [2700, 1.2]];

// Dead trees that still stand, one here and there among whatever grows
export const SNAG = 'snag', SNAGS = 0.013;

// The rainforest, by storey: what stands over its canopy, the canopy, and what
// lives under it and in its gaps. `share` is of its trees, inside a wood and
// outside one; the kinds of a storey with how common they are.
export const STOREYS = [
  { share: [0.032, 0], kinds: { kapok: 1, hopea: 1 } },
  { share: [0.808, 0.4], kinds: { fig: 1.5, tier: 0.35, lobed: 1.1 } },
  { share: [0.16, 0.6], kinds: { palm: 1, treefern: 0.7, bamboo: 0.35 } },
];
// How far up each the canopy round it stands, as a share of its own height: an
// emergent's crown is clear of it in the sun, a palm is wholly under it.
export const STOREY = { kapok: 0.6, hopea: 0.6, palm: 1.3, treefern: 5, bamboo: 1.5 };

const WOODS = [...Object.keys(COUNTRY), SNAG];
export const WOOD_KINDS = WOODS.length;
// a stranger world's own: tree-species.js has which of them grow together, and how often
const STRANGE = ['veil', 'chalice', 'frond', 'dragon', 'bottle', 'quiver', 'groundsel'];
// from here up they are the rainforest's
export const RAIN_KIND = WOOD_KINDS + STRANGE.length + 1;
export const KINDS = [...WOODS, ...STRANGE, STILT, ...STOREYS.flatMap(({ kinds }) => Object.keys(kinds))];
export const SNAG_KIND = KINDS.indexOf(SNAG), STILT_KIND = KINDS.indexOf(STILT), WINTER_KIND = KINDS.indexOf('winter');
const SHED = KINDS.map((name) => SHEDS.includes(name)), SHED_BITS = SHED.reduce((bits, sheds, kind) => bits + (sheds ? 2 ** kind : 0), 0);
const NEEDLED = new Set(['spruce', 'scots', 'larch', 'cypress', 'stonepine'].map((name) => KINDS.indexOf(name)));
export const isConifer = (kind) => NEEDLED.has(kind);

const NUMBERS = Object.values(COUNTRY);

const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const within = (a, b, x) => ramp(a - STRAY, a + STRAY, x) * (1 - ramp(b - STRAY, b + STRAY, x));

/** How cold a place is, by its height over that of the last snow and by how far it lies from the equator (0 to 1); how wet */
export const coldAt = (high, lat) => high + 0.6 * ramp(0.35, 0.9, lat);
export const wetAt = (moist) => (moist + 0.35) / 1.15;

/** How well a kind of temperate tree does in a place, before it is a matter of luck. `marsh` is how much of a swamp that is. */
export function countryOf(kind, { cold, wet, inside, river, sea, marsh = 0, winter = 0 }) {
  if (kind === STILT_KIND) return SWAMP.stilt * marsh * (1 - ramp(...SWAMP.cold, cold));
  if (kind === SNAG_KIND) return SWAMP.drowned * marsh;
  const [c0, c1, w0, w1, common, edge, bank, coast, wades] = NUMBERS[kind];
  return (kind === WINTER_KIND ? winter : SHED[kind] ? 1 - winter : 1) * common * (LAST * (c1 < HARDY ? 1 - ramp(...FROST, cold) : 1) + within(c0, c1, cold) * within(w0, w1, wet)) * mix(edge, 1, inside)
    * mix(bank, 1, ramp(14, 60, river)) * mix(coast, 1, ramp(8, 34, sea)) * mix(1, wades, marsh);
}
// (each kind has a field of luck of its own, and keeps it when another is put in before it: those that
// came later have the numbers after all the others)
const LATER = [STILT, ...STRANGE.slice(3), 'winter'], FIELD = KINDS.map((name, kind) => (LATER.includes(name) ? KINDS.length - LATER.length + LATER.indexOf(name) : kind - LATER.filter((other) => KINDS.indexOf(other) < kind).length));
function luck(p, at, kind) {
  let sum = 0; const own = FIELD[kind];
  for (const [metres, power] of STANDS) {
    const f = p.R / metres;
    sum += power * p.nC.noise(at.x * f + 17.3 * own + 5, at.y * f - 9.1 * own, at.z * f + 3.7 * own);
  }
  return Math.exp(sum);
}

// Where one kind of a storey ends and the next begins, in so many parts of the
// storey, and the bit that the number starts at
const CUTS = [[7, 7], [10, 15], [14, 15], [18, 7], [21, 7]];
export const STOREY_CUTS = [CUTS.slice(0, 1), CUTS.slice(1, 3), CUTS.slice(3, 5)];
export const STOREY_FIRST = STOREYS.map((_, s) => RAIN_KIND + STOREYS.slice(0, s).reduce((n, { kinds }) => n + Object.keys(kinds).length, 0));

const best = new Float64Array(4), which = new Uint8Array(4);
/**
 * What a cell says of its trees, in three numbers of 24 bits each: where on a
 * roll of 255 each of its kinds gives way to the next; which four they are; then
 * how much of it is rainforest, whether dead trees stand in it (64), and in what
 * shares it has the kinds of every storey. treeKind (tree-lanes.js) reads it.
 * @param kinds  the world's own (tree-species.js), by number
 * @param at     the middle of the cell, a unit vector
 * @param place  as countryOf wants it; on a world whose kinds go by `share` only `inside` and `high`
 * @param steps  how much of the wood is rainforest, of RAIN_STEPS (cell-sampling.js)
 */
export function treeCountry(p, kinds, at, place, steps, out, o) {
  best.fill(0); which.fill(0);
  for (let kind = 0; kind < kinds.length; kind++) {
    const own = kinds[kind]; if (!own || own.rain || (kind === SNAG_KIND || kind === STILT_KIND) && !(place.marsh > 0)) continue;
    const share = luck(p, at, kind) * (place.cold !== undefined ? countryOf(kind, place)
      : mix(mix(own.share[1], own.share[0], place.inside), own.share[2], place.high));
    let k = 4; while (k > 0 && share > best[k - 1]) k--;
    if (k === 4) continue;
    for (let j = 3; j > k; j--) { best[j] = best[j - 1]; which[j] = which[j - 1]; }
    best[k] = share; which[k] = kind;
  }
  const all = best[0] + best[1] + best[2] + best[3] || 1, ends = [0, 0, 0]; let run = 0;
  for (let k = 0; k < 3; k++) { run += best[k]; ends[k] = best[k + 1] > 0 ? Math.floor(255 * run / all + 0.5) : 255; }
  out[o] = ends[0] + 256 * ends[1] + 65536 * ends[2];
  out[o + 1] = which[0] + 64 * which[1] + 4096 * which[2] + 262144 * which[3];
  out[o + 2] = steps + (kinds[SNAG_KIND] ? 64 : 0);
  if (steps > 0) STOREYS.forEach(({ kinds: names }, s) => {
    const shares = Object.values(names).map((common, k) => (kinds[STOREY_FIRST[s] + k] ? common * luck(p, at, STOREY_FIRST[s] + k) : 0));
    const total = shares.reduce((a, b) => a + b, 0) || 1; let sum = 0;
    STOREY_CUTS[s].forEach(([bit, parts], k) => { sum += shares[k]; out[o + 2] += Math.floor(parts * sum / total + 0.5) * 2 ** bit; });
  });
}

/** Which kinds a temperate world has, a bit for each: its woods', its rainforest's, then its swamps'. */
const bitOf = (kind) => (kind === STILT_KIND ? WOOD_KINDS + KINDS.length - RAIN_KIND : kind < RAIN_KIND ? kind : kind - RAIN_KIND + WOOD_KINDS);
/** (what of those bits is the rainforest's) */
export const RAIN_BITS = (2 ** (KINDS.length - RAIN_KIND) - 1) * 2 ** WOOD_KINDS;
export const growsOf = (kinds) => kinds.reduce((bits, own, kind) => (own ? bits + 2 ** bitOf(kind) : bits), 0);

const f = (x) => { const v = String(+x); return /[.e]/.test(v) ? v : v + '.0'; };
// The same for the graphics card, of temperate worlds. (wants `noise`, `ramp` and
// `world` of the ground's passes; `grows` is growsOf)
export const TREE_COUNTRY_WGSL = /* wgsl */`
const COUNTRY = array<vec4f, ${2 * NUMBERS.length}>(${NUMBERS.map((row) => [row.slice(0, 4), row.slice(4, 8)].map((v) => `vec4f(${v.map(f).join(', ')})`).join(', ')).join(',\n  ')});
// (the field of luck of each, the dead and the tree of the swamps last)
const FIELDS = array<u32, ${NUMBERS.length + 2}>(${[...NUMBERS.keys(), SNAG_KIND, STILT_KIND].map((kind) => FIELD[kind] + 'u').join(', ')});
const WADES = array<f32, ${NUMBERS.length}>(${NUMBERS.map((row) => f(row[8])).join(', ')});
fn coldAt(high: f32, lat: f32) -> f32 { return high + 0.6 * ramp(0.35, 0.9, lat); }
fn wetAt(moist: f32) -> f32 { return (moist + 0.35) / 1.15; }
fn within(a: f32, b: f32, x: f32) -> f32 { return ramp(a - ${f(STRAY)}, a + ${f(STRAY)}, x) * (1.0 - ramp(b - ${f(STRAY)}, b + ${f(STRAY)}, x)); }
fn winterAt(over: f32, lat: f32, cap: f32) -> f32 { return max(ramp(${WINTER.map(f).join(', ')}, over), ramp(cap - 0.04, cap + 0.01, lat)); }
fn countryOf(kind: u32, cold: f32, wet: f32, inside: f32, river: f32, sea: f32, marsh: f32, winter: f32) -> f32 {
  if (kind == ${STILT_KIND}u) { return ${f(SWAMP.stilt)} * marsh * (1.0 - ramp(${SWAMP.cold.map(f).join(', ')}, cold)); }
  if (kind == ${SNAG_KIND}u) { return ${f(SWAMP.drowned)} * marsh; }
  let a = COUNTRY[2u * kind]; let b = COUNTRY[2u * kind + 1u];
  return select(select(1.0, 1.0 - winter, ((${SHED_BITS}u >> kind) & 1u) == 1u), winter, kind == ${WINTER_KIND}u) * b.x * (${f(LAST)} * select(1.0, 1.0 - ramp(${FROST.map(f).join(', ')}, cold), a.y < ${f(HARDY)}) + within(a.x, a.y, cold) * within(a.z, a.w, wet)) * mix(b.y, 1.0, inside) * mix(b.z, 1.0, ramp(14.0, 60.0, river)) * mix(b.w, 1.0, ramp(8.0, 34.0, sea)) * mix(1.0, WADES[kind], marsh);
}
fn luck(at: vec3f, kind: u32) -> f32 {
  let k = f32(kind); let aside = vec3f(17.3 * k + 5.0, -9.1 * k, 3.7 * k);
  return exp(${STANDS.map(([metres, power]) => `${f(power)} * noise(1u, at * (world.R / ${f(metres)}) + aside)`).join(' + ')});
}
fn treeCountry(at: vec3f, cold: f32, wet: f32, inside: f32, river: f32, sea: f32, marsh: f32, winter: f32, steps: u32, grows: u32) -> vec3u {
  var best = vec4f(0.0); var which = vec4u(0u);
  for (var n = 0u; n < select(${NUMBERS.length}u, ${NUMBERS.length + 2}u, marsh > 0.0); n++) {
    let kind = select(n, ${STILT_KIND}u, n == ${NUMBERS.length + 1}u);
    if (((grows >> select(n, ${bitOf(STILT_KIND)}u, n == ${NUMBERS.length + 1}u)) & 1u) == 0u) { continue; }
    let share = luck(at, FIELDS[n]) * countryOf(kind, cold, wet, inside, river, sea, marsh, winter);
    var k = 4u; while (k > 0u && share > best[k - 1u]) { k--; }
    if (k == 4u) { continue; }
    for (var j = 3u; j > k; j--) { best[j] = best[j - 1u]; which[j] = which[j - 1u]; }
    best[k] = share; which[k] = kind;
  }
  let all = max(dot(best, vec4f(1.0)), 1e-9); let runs = vec3f(best.x, best.x + best.y, best.x + best.y + best.z) / all;
  let ends = vec3u(floor(255.0 * select(vec3f(1.0), runs, best.yzw > vec3f(0.0)) + 0.5));
  var more = steps + ((grows >> ${SNAG_KIND}u) & 1u) * 64u;
  if (steps > 0u) {
${STOREYS.map(({ kinds }, s) => { const names = Object.values(kinds), first = STOREY_FIRST[s], sum = (n) => names.slice(0, n).map((_, k) => `s${s}[${k}]`).join(' + ');
    return `    let s${s} = array<f32, ${names.length}>(${names.map((common, k) => `select(0.0, ${f(common)} * luck(at, ${FIELD[first + k]}u), ((grows >> ${bitOf(first + k)}u) & 1u) == 1u)`).join(', ')}); let t${s} = max(${sum(names.length)}, 1e-9);
    more += ${STOREY_CUTS[s].map(([bit, parts], k) => `(u32(floor(${f(parts)} * (${sum(k + 1)}) / t${s} + 0.5)) << ${bit}u)`).join(' + ')};`; }).join('\n')}
  }
  return vec3u(ends.x | (ends.y << 8u) | (ends.z << 16u), which.x | (which.y << 6u) | (which.z << 12u) | (which.w << 18u), more);
}`;
