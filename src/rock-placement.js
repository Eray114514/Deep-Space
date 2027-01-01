// Exact cell producer, shared by the module worker and synchronous fallback.
import { Vector3, Quaternion } from '../vendor/three.core.js';
import { layered, regolithCover, rockPatch } from './rock-geology.js';
import { OPENED, blowdown } from './vegetation/woodland-pattern.js';
import { standAt } from './vegetation/mineral-stands.js';
import { direction, mixBits } from './vegetation/cell-grid.js';
import { packCover, packGround } from './rock-lanes.js';
import { stonyBeach } from './shingle-bed.js';
import { fallNear, fallenAt } from './landform/fall-stones.js';
import { springAt } from './landform/springs.js';

const _spring = {};

const _v = new Vector3(), _east = new Vector3(), _north = new Vector3();
const _normal = new Vector3(), _up = new Vector3(), _centre = new Vector3();
const _yaw = new Quaternion();
const Y = new Vector3(0, 1, 0);
const _strike = new Vector3(), _contour = new Vector3();
const _run = new Vector3(), _across = new Vector3(), _at = new Vector3(), _probe = new Vector3();
const bedDip = new Vector3(.2, -.41, .32);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;
// Rock breaks into a few large pieces and very many small ones: the number of
// pieces longer than d falls as d to the minus `fall`. `u` picks one.
const broken = (u, lo, hi, fall) => lo * (1 - u * (1 - (lo / hi) ** fall)) ** (-1 / fall);

function tangents(up, east, north) {
  east.set(-up.y, up.x, 0);
  if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
  east.addScaledVector(up, -east.dot(up)).normalize();
  north.crossVectors(up, east);
}

// Rotate only in the existing support plane. The anchor, burial, upright
// axis and footprint stay fixed. All inputs are in the rotating body frame.
function rockYaw(p, bedded, role, size, support, parent, seed) {
  const { x, y, z } = _up, g = p.crust;
  if (bedded) {
    // Trace where the dipping bed in TerrainHeightField.mineralBeds cuts
    // this slope. Projecting -normal / dot(up, normal) gives the height gradient.
    const f = p.R / 16000;
    p.nC.noiseD(x*f, y*f + 18, z*f, _strike);
    _strike.multiplyScalar(52 / 16000).addScaledVector(bedDip, -.019)
      .addScaledVector(_normal, -1 / _up.dot(_normal)).cross(_up);
  } else {
    // Follow the lateral fault field of crust.deform. On a scarp, favour
    // fractures running along the contour without flipping at a right angle.
    const f = g.strike;
    p.nD.noiseD(x*f, y*f - 15.8, z*f + 8.3, _strike);
    _strike.cross(_up);
    _contour.crossVectors(_normal, _up);
    _strike.addScaledVector(_contour, (2 - g.extension) * _strike.dot(_contour) / (.04 + _contour.lengthSq()));
  }
  if (parent) {
    // A block shed by a known bed keeps some of its parent's orientation
    // even when a smaller bump at the foot points in another direction.
    _strike.normalize();
    if (_strike.dot(parent) < 0) _strike.negate();
    _strike.addScaledVector(parent, role === 'boulder' ? 1.4 : 2);
  }
  if (_strike.lengthSq() < 1e-12) return unit(seed, 5) * Math.PI * 2;
  _strike.applyQuaternion(_yaw.copy(support).invert());
  const azimuth = size[0] >= size[2] ? Math.atan2(-_strike.z, _strike.x) : Math.atan2(_strike.x, _strike.z);
  const spread = (role === 'boulder' ? 1.1 : .35) + .32 * (1 - (bedded ? g.sediment : g.resistant));
  const crossJoint = !bedded && unit(seed, 12) < .17 + .2*g.extension;
  return azimuth + (unit(seed, 13) < .5 ? 0 : Math.PI)
    + (crossJoint ? (unit(seed, 14) < .5 ? -1 : 1) * Math.PI / 3 : 0)
    + (unit(seed, 5) + unit(seed, 11) - 1) * spread;
}

// Chance that one place of a near cell holds dead wood.
const DEADWOOD = { forest: 0.1, grass: 0.003, weird: 0.05, slime: 0.05 };
// ... and the share of that which lies at a place, by how much of the ground there
// is under crowns: a clearing or a meadow in wooded country has next to none.
function underTrees(p, dir) {
  if (p.type === 'exotic' || p.type === 'toxic') return .03 + .97 * standAt(p, dir, p.mineralBloom(dir, 0, p.fullMaxFreq));
  const h = p.height(dir, p.fullMaxFreq);
  p.opening = 0;
  const cover = p.treeCoverAt(dir, h, p.landT(h), p.landMoisture(dir), p.snowWeightAt(dir, h), p.fullMaxFreq);
  // (one is only where trees would stand without it)
  if (p.opening) p.opening *= smooth(.05, .35, cover / (1 - OPENED * p.opening));
  return .06 + .94 * smooth(.05, .35, cover);
}
// How far a place lies in an opening that fallen trees have left, where most of them still lie.
function windthrow(p, dir) {
  if (!p.landform) return blowdown(dir.x*p.R, dir.y*p.R, dir.z*p.R, p.intSeed);
  underTrees(p, dir); return p.opening ?? 0;
}
// ground with no turf over it, where broken stone lies in the open
const BARE = new Set(['dryland', 'rock', 'sand', 'ice', 'ember', 'ash', 'regolith']);
// Chance that one place of a cell holds a rock on plain, level ground of
// each biome, before boulder fields and slopes raise it.
const NEAR = {
  grass: 0.045, forest: 0.07, dryland: 0.11, rock: 0.2, shore: 0.16, snow: 0.035, sand: 0.05,
  ice: 0.09, ember: 0.16, ash: 0.26, regolith: 0.24, slime: 0.08, weird: 0.08,
};
const FAR = {
  grass: 0.07, forest: 0.05, dryland: 0.14, rock: 0.24, shore: 0.1, snow: 0.12, sand: 0.14,
  ice: 0.16, ember: 0.2, ash: 0.34, regolith: 0.26, slime: 0.1, weird: 0.1,
};
// Pebbles and rubble lying loose, where no rock stands over them.
const LITTER = {
  grass: 0, forest: 0.012, dryland: 0.1, rock: 0.2, shore: 0.3, snow: 0, sand: 0.05,
  ice: 0.03, ember: 0.14, ash: 0.2, regolith: 0.22, slime: 0.05, weird: 0.05,
};
// how long a rock laid in each part is, along its longest side, in metres
const SIZE = { stone: [0.45, 1.7], woodStone: [0.45, 1.7], shoreStone: [0.4, 1.3], barStone: [0.5, 1.7], drift: [0.8, 2.6], boulder: [1.4, 6.2], shore: [1.6, 4.4],
  ledge: [2.4, 8], outcrop: [6.5, 30], snow: [2.6, 9], cobble: [0.14, 0.42], pebbles: [0.7, 1.5], rubble: [1.3, 2.9],
  log: [1.5, 6.5], stump: [1.1, 2.2], snag: [1.8, 3.8], stick: [0.8, 2.4] };
const BLOCK_SIZE = [2, 9];
// How deep a stone sits in the ground, as a share of its height: what lies
// there has been sinking, and been silted up, since it fell. Of a patch of
// broken stone the soil has filled all but the heads.
const BED = { stone: [.2, .26], woodStone: [.22, .28], shoreStone: [.2, .3], barStone: [.30, .22], drift: [.10, .08], boulder: [.17, .24], shore: [.17, .24], ledge: [.14, .2],
  outcrop: [.08, 0], snow: [.1, .12], cobble: [.24, .3], pebbles: [.4, .2], rubble: [.42, .22], log: [.05, 0], stump: [.05, 0], snag: [.05, 0], stick: [.14, 0] };
// For a stone that was scanned, the depths at which most of its edge is steep where
// the ground cuts it. Any shallower and its sides draw in below, so that it hangs
// over a gap; any deeper and they lean in above, and what is left is a flat cap
// with a thin edge. tools/rock-seats.mjs works them out from the shapes.
export const SEAT = { granite_rock: [.09, .13], beach_rock: [.11, .17], volcanic_slab: [.05, .11], forest_cluster_rock: [.06, .18], dolerite_rock_a: [.33, .40],
  sandstone_boulder_a: [.10, .17], sandstone_boulder_b: [.12, .18], sandstone_boulder_c: [.34, .46], canyon_sandstone_boulder: [.10, .18], nordic_beach_boulder: [.17, .26], porous_lava_rock: [.29, .35], mossy_forest_boulder: [.18, .40],
  icelandic_boulder: [.22, .36], lichened_forest_boulder: [.27, .37], tundra_boulder: [.32, .40], sharp_granite: [.28, .46], dolerite_rock_b: [.42, .55] };
// and how far, in radians, it has come to rest off the way it was scanned
const TIP = { stone: .3, woodStone: .3, shoreStone: .26, barStone: .22, cobble: .34, boulder: .17, shore: .15 };
// Blown sand, dust, ash and firn, or in a wood the duff, on what stands in it.
const DUST = { grass: .1, forest: .17, dryland: .34, rock: .24, shore: .3, snow: 0, sand: .42,
  ice: .8, ember: .5, ash: .5, regolith: .56, slime: .35, weird: .3 };
const STRETCH = [0.4, 3.2];   // no scan is laid smaller or larger than this many times its own size
const TALLEST = 0.88 + 0.26;   // the most a rock is stretched upwards
const PROBED = 0.45;          // the reach from which the ground is asked for all round a stone
// how far a rock leans into the slope it lies on
const SETTLE = { stone: 0.85, woodStone: 0.85, shoreStone: 0.85, barStone: 0.85, drift: 1, boulder: 0.6, shore: 0.6, ledge: 0.9, outcrop: 0.3, snow: 0.9, cobble: 0.85, pebbles: 1, rubble: 1,
  log: 1, stump: 0.35, snag: 0.12, stick: 1 };
// A rigid bole settles on a pair of supports straddling its centre of
// mass. Among all such chords, the highest one at the centre clears every
// other sample. Include the centre on either side for a balanced teeter.
export function logSupport(heights, step, water = -Infinity) {
  const end = heights.length - 1, m = end/2;
  let height = -Infinity, grade = 0, left = 0, right = 0;
  for (let i = 0; i <= m; i++) for (let j = m; j <= end; j++) {
    if (i === j) continue;
    const rise = (heights[j]-heights[i]) / (j-i);
    const h = heights[i] + (m-i)*rise;
    if (h > height || (h === height && j-i > right-left)) {
      height = h;
      grade = rise/step;
      left = i;
      right = j;
    }
  }
  if (left === m || right === m) {
    // One high midpoint. Clamp the natural slope to the supporting cone.
    let lo = -Infinity, hi = Infinity;
    for (let j = 1; j <= m; j++) {
      lo = Math.max(lo, (heights[m+j]-height)/(step*j));
      hi = Math.min(hi, (height-heights[m-j])/(step*j));
    }
    grade = (lo+hi)*.5;
  }
  if (Math.abs(grade) > .58) return null;
  const bridge = Math.min(...heights) < water && left <= 2 && right >= end-2 &&
    heights[left] > water && heights[right] > water;
  if (height < water && !bridge) return null;
  for (let i = 0; i <= end; i++) {
    const gap = height + grade*(i-m)*step - heights[i];
    if (gap > (bridge && i > 0 && i < end ? 2 : .19 + step*.54)) return null;
  }
  return { height, grade, bridge };
}

// The most one place of a cell can count on, on ground as steep as it gets.
const likely = (tier, base, patch, steep) => tier.blocks ? .035 + .23 * patch + .11 * steep
  : tier.litter ? Math.min(0.6, base * (0.25 + 2.2 * patch + 1.5 * steep))
  : tier.cell > 100 ? Math.min(0.3, base * (0.04 + 0.55 * patch + 2.2 * steep))
  : Math.min(0.42, base * (0.07 + 2.6 * patch + 1.7 * steep));
const cellSeed = (p, tier, cell) =>
  mixBits((Math.imul(cell.face + 1, 0x9e3779b1) ^ Math.imul(cell.x, 0x85ebca77) ^ Math.imul(cell.y, 0xc2b2ae3d) ^ p.intSeed ^ tier.salt) >>> 0);
// The few great stones that a river has rolled onto its bars in flood and since
// buried to the shoulders in its shingle: up to so many to a cell, and how likely each is.
const BAR_STONES = 5, BAR_CHANCE = .5, BAR_WOOD = 10;
// What does not lie on ground that the floods go over: stones with moss on them, and what stood where it grew
const UNWASHED = new Set(['stone', 'woodStone', 'shoreStone', 'stump', 'snag']);
const barLot = (seed, k) => { const own = mixBits((seed ^ Math.imul(k + 1, 0x3c6ef35f)) >>> 0); return unit(own, 0) < BAR_CHANCE ? { own, metres: broken(unit(own, 3), ...SIZE.barStone, 1.3) } : null; };
// Under a cliff of beds or the edge of a flow lies what fell from it (landform/strata.js, lava.js):
// up to so many to a cell, the largest at the foot of the heap, where they rolled.
const FALLEN = 34, HIGH_UP = .32;
const fallenLot = (seed, k) => { const own = mixBits((seed ^ Math.imul(k + 1, 0x2545f491)) >>> 0); return { own, metres: broken(unit(own, 3), .5, 8.5, 1.5) }; };
const sheds = (p, tier) => p.bare?.sheds && tier.cell < 40 && !tier.litter && !tier.blocks;
const LEAD = { shelf: [2.4, 8, 1.7], rock: [.5, 4.2, 1.45], drift: [.5, 7, 1.45] };
const sizeOf = (asset, role, longest) => Math.min(STRETCH[1], Math.max(role === 'cobble' || role === 'barStone' ? 0.14 : STRETCH[0], longest / asset.longest));
// which scans play a part
const cast = (roles, role) => role === 'drift' ? roles.stick : role === 'barStone' && !roles.barStone?.length ? roles.shoreStone : roles[role];

// Whether a cell can hold a stone over `tier.least` at all. Most cannot, and
// the lots drawn for its places say so before any ground has been measured.
// `most` is the largest share of them that this ground could fill, `loose`
// the largest share of loose stuff that is not single small stones.
function sieve(roles, { blocks, cell, lanes, litter, least }, seed, most, loose, shed) {
  if (blocks || cell > 100) return true;
  const over = (role, longest) => (cast(roles, role) ?? []).some((asset) =>
    asset.reach * (asset.sight ?? 1) * sizeOf(asset, role, longest) * TALLEST > least);
  const stony = (longest) => {
    const small = Math.min(longest, 1.45);
    return over('stone', small) || over('woodStone', small) || over('shoreStone', small)
      || longest >= 1.45 && (over('boulder', longest) || over('shore', longest));
  };
  if (shed) for (let k = 0; k < FALLEN; k++) if (stony(fallenLot(seed, k).metres)) return true;
  if (!litter) for (let k = 0; k < BAR_STONES; k++) { const lot = barLot(seed, k); if (lot && over('barStone', lot.metres)) return true; }
  for (let lane = 0; lane < lanes * lanes; lane++) {
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
    if (litter) {
      if (unit(laneSeed, 0) < most && unit(laneSeed, 30) < loose) return true;
      continue;
    }
    if (unit(laneSeed, 0) >= most * .2) {
      // a stray is one small stone by itself
      if (unit(laneSeed, 9) < .01 && stony(1.44)) return true;
      continue;
    }
    // what came off a stone is never larger than the stone could be
    const u = unit(laneSeed, 5), pick = unit(laneSeed, 8);
    if (stony(broken(u, .5, LEAD.rock[1] + 2, LEAD.rock[2])) || pick < .3 && over('snow', broken(u, ...LEAD.drift))
      || pick > .69 && (over('ledge', broken(u, ...LEAD.shelf)) || stony(.52 * broken(u, ...LEAD.shelf)))) return true;
  }
  return false;
}

// Every rock of one cell. Heights come from the same field the walker stands on.
// `ground` is told what kind of country the cell is. A `tier.ring` holds the
// stones of one size alone, for the far field: the very ones the walker's tiers hold.
export function buildRockCell(p, roles, tier, cell, exclusions, ground) {
  const full = p.fullMaxFreq, rocks = [];
  const far = tier.cell > 100, litter = !!tier.litter;
  const seed = cellSeed(p, tier, cell);
  const shed = sheds(p, tier);
  direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _centre);
  // (and under a waterfall what has come off its wall, whatever else there is)
  const fall = p.landform?.flow && !far && !litter && !tier.blocks ? fallNear(p, _centre) : null;
  if (tier.least && !fall && !sieve(roles, tier, seed, litter ? .6 : .42, .6, shed)) return rocks;
  const impact = p.type === 'barren' ? { lowland: 0, ejecta: 0, floor: 0 } : null;
  const h0 = p.height(_centre, full, impact);
  if (p.hasLiquid && h0 < p.seaLevel - 2) return rocks;
  const about = shed && p.soilAt(_centre, full).near;
  if (tier.least && shed && !about && !sieve(roles, tier, seed, litter ? .6 : .42, .6)) return rocks;
  const biome = p.biomeAt(_centre, h0);
  const base = (litter ? LITTER : far ? FAR : NEAR)[biome];
  if (!base) return rocks;
  const patch = impact ? regolithCover(p, _centre, impact.ejecta, Infinity, tier) : rockPatch(p, _centre, far, 0);
  if (tier.least && !sieve(roles, tier, seed, likely(tier, base, patch, 1), biome === 'shore' ? .6 : BARE.has(biome) ? .12 : 0, about) && !fall) return rocks;
  rocks.biome = biome;
  // (the stones of a small cell share its colours: rock-paint.js)
  if (tier.cell < 40) rocks.middle = { up: _centre.clone(), height: h0 };
  ground?.(biome);
  // The weather of the cell, for what lies on its stones. (The field still has this place at hand.)
  const living = p.type === 'lush' || p.type === 'ocean';
  const damp = living ? smooth(-.08, .42, p.landMoisture(_centre)) * (biome === 'forest' ? .85 : biome === 'grass' ? .44 : .2) : 0;
  const dust = DUST[biome] ?? .2;
  tangents(_centre, _east, _north);
  const span = tier.cell * 0.3;
  const hx = p.height(_v.copy(_centre).addScaledVector(_east, span / p.R).normalize(), full);
  const hz = p.height(_v.copy(_centre).addScaledVector(_north, span / p.R).normalize(), full);
  const slope = Math.hypot(hx - h0, hz - h0) / span;
  const steep = smooth((p.pal?.slopeLo ?? 0.08) * 0.8, (p.pal?.slopeHi ?? 0.24) * 1.6, slope);
  // Nothing rests where the hillside is a wall (src/cliff-placement.js): it has gone to the foot.
  const rests = 1 - smooth(.78, 1.08, slope);
  if (!rests && !about && !fall) return rocks;
  const chance = rests * likely(tier, base, patch, steep);
  // camps, pads and buildings keep their ground clear
  const blocked = exclusions?.(_centre, h0, tier.cell);
  const orient = p.crust && !litter, bedded = orient && layered(p);

  // `metres` is how long it is; without one it takes its size from its part's
  // own range, the largest being rarest. `parent` tells which way the stone it
  // came off lies, and is asked only for the few that care. A `ghost` is worked
  // out for the sake of its children, and is not one of the cell's.
  const place = (role, s, t, lane, { metres = 0, at = null, parent = null, ghost = false, fell = false } = {}) => {
    const list = cast(roles, role);
    if (!list?.length) return null;
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x27d4eb2f)) >>> 0);
    if (at) _up.copy(at);
    else direction(cell.face, cell.x + s, cell.y + t, cell.n, _up);
    const asset = list[Math.floor(unit(laneSeed, 3) * list.length) % list.length];
    const u = unit(laneSeed, 4);
    const [sizeLo, sizeHi] = tier.blocks ? BLOCK_SIZE : SIZE[role];
    const longest = metres || (asset.flat || asset.wood ? sizeLo * (sizeHi / sizeLo) ** (u * u) : broken(u, sizeLo, sizeHi, 1.7));
    const scale = sizeOf(asset, role, longest);
    const tall = scale * (asset.flat ? 1 : 0.88 + 0.26 * unit(laneSeed, 6));
    const reach_ = asset.reach * Math.max(scale, tall), sight = reach_ * (asset.sight ?? 1);
    // A ring keeps only the stones of its own size. Drop the rest before their ground is measured.
    if (!ghost && (tier.ring ? sight <= tier.least || sight > tier.most : tier.least && (asset.flat || asset.wood || reach_ <= tier.least))) return null;
    const h = p.height(_up, full, impact);
    if (p.hasLiquid && h < p.seaLevel - (role === 'log' ? 1.4 : 0.4)) return null;
    // (what fell on a salt pan has sunk into the mud under it)
    if (p.bare && p.soilAt(_up, full).salt > 0.25) return null;
    // A river goes round its stones. What is light, or small, it has taken along.
    // (And there are none in a swamp, which is mud all the way down.)
    // Nor does any lie in a hot spring or in what runs off it, and few on the sinter round about.
    if (p.type === 'toxic' && p.landform && springAt(p, _up, _spring).floor > 0.3 && (_spring.clear < 1.2 * _spring.radius + reach_ || unit(seed, 41) < 0.8 * _spring.floor)) return null;
    if (p.landform) { const { river, marsh, rel } = p.groundAt(_up); if (river < (asset.wood ? 1.2 : asset.flat || role === 'cobble' ? 0.2 : -1e9) || (marsh > 0.2 && (!asset.wood || rel < 0.05))) return null; }
    let washed = false;
    if (living && p.landform) {
      const { river, rel, gx, gy, gz } = p.groundAt(_up), tilt = Math.hypot(gx, gy, gz), over = h - p.seaLevel; washed = river < 45 && rel < .24 + .018 * Math.max(0, river);
      if (washed && (role === 'barStone' || role === 'drift') && p.snowWeightAt(_up, h) > .28) return null;
      if (washed && UNWASHED.has(role) && !fell) return null;
      if (role === 'barStone' && (!washed || river < .5 || rel < .04 || tilt > .16)) return null;
      // (the branches that a flood has left lie along the line where it stood)
      if (role === 'drift' && (river > 45 || river < 1.2 || rel < .20 || rel > .60 || tilt > .2)) return null;
      // a bar, or a beach of stones, has small stones of its own (webgpu/world/shingle-stones.js)
      if ((role === 'cobble' || role === 'pebbles' || role === 'rubble') && (washed || river > 62 && over < 7 && stonyBeach(p, _up.x * p.R, _up.y * p.R, _up.z * p.R, over, tilt) > .5)) return null;
    }
    const footprint = asset.footprint * scale;
    const root = new Vector3().copy(_up).multiplyScalar(p.R + h);
    if (blocked?.(root, footprint + 1.5)) return null;
    // the ground under it, over its own width
    tangents(_up, _east, _north);
    const reach = Math.max(0.5, footprint * 0.7);
    // (a cobble lies as the hillside does: three samples each would be most of the work)
    const small = role === 'cobble';
    const ex = small ? (hx - h0) / span * reach : p.height(_v.copy(_up).addScaledVector(_east, reach / p.R).normalize(), full) - h;
    const ez = small ? (hz - h0) / span * reach : p.height(_v.copy(_up).addScaledVector(_north, reach / p.R).normalize(), full) - h;
    _normal.copy(_up).multiplyScalar(reach).addScaledVector(_east, -ex).addScaledVector(_north, -ez).normalize();
    const lean = SETTLE[role];
    const axis = new Vector3().copy(_up).lerp(_normal, lean).normalize();
    const tilt = Math.hypot(ex, ez) / reach;
    // (loose stone does not stay on a slope steeper than it can lie on, though the cell about it be gentler)
    if (TIP[role] && tilt > .72 + .18 * unit(laneSeed, 41)) return null;
    const [bed, deeper] = BED[role];
    const [least, most] = TIP[role] && role !== 'cobble' && SEAT[asset.id] || [bed, bed + deeper];
    let sink = (1 - lean) * tilt * footprint + (least + (most - least) * unit(laneSeed, 16)) * asset.about.size[1] * scale;
    // (a crust broken to slabs is drawn a hand off its height here and there, and a stone may not hang over it)
    if (p.bare?.spec.form === 'lava') sink += Math.min(0.13, 0.28 * asset.about.size[1] * scale);
    // on level ground only the head of a crag stands out of the turf, a tor
    if (role === 'outcrop') sink += (0.18 + 0.3 * unit(laneSeed, 10)) * (1 - smooth(0.1, 0.4, tilt)) * asset.about.size[1] * scale;
    const tip = TIP[role];
    if (tip) {
      const heading = unit(laneSeed, 17) * Math.PI * 2, by = tip * (unit(laneSeed, 18) ** 1.5);
      axis.addScaledVector(_east, Math.cos(heading) * by).addScaledVector(_north, Math.sin(heading) * by).normalize();
      sink += footprint * by * .35;
    }
    const quaternion = new Quaternion().setFromUnitVectors(Y, axis);
    const angle = orient && (role === 'outcrop' || role === 'ledge' || role === 'boulder')
      ? rockYaw(p, bedded, role, asset.about.size, quaternion, parent?.() ?? null, laneSeed)
      : unit(laneSeed, 5) * Math.PI * 2;
    quaternion.multiply(_yaw.setFromAxisAngle(Y, angle));
    root.addScaledVector(axis, -sink);
    if (role === 'log') {
      const alongX = asset.about.size[0] >= asset.about.size[2];
      const storm = windthrow(p,_up);
      const yaw = 1.42*Math.sin(_up.x*p.R*.012 - _up.z*p.R*.008 + p.intSeed%77)
        + (unit(laneSeed,5)-.5)*(3.14 - storm*2.52) + Math.PI*(laneSeed&1);
      const run = _east.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(_north, Math.sin(yaw));
      const step = asset.longest * scale * .11;
      const heights = [];
      for (let j = -4; j <= 4; j++) heights.push(j === 0 ? h :
        p.height(_v.copy(_up).addScaledVector(run,j*step/p.R).normalize(), full));
      const seat = logSupport(heights,step,p.hasLiquid ? p.seaLevel : -Infinity);
      if (!seat) return null;
      const across = new Vector3().crossVectors(_up,run).normalize();
      const long = run.clone().addScaledVector(_up,seat.grade).normalize();
      const top = new Vector3().crossVectors(long,across);
      root.copy(_up).multiplyScalar(p.R + seat.height - sink);
      quaternion.setFromUnitVectors(Y,top);
      const ref = new Vector3(alongX ? 1 : 0,0,alongX ? 0 : 1).applyQuaternion(quaternion);
      quaternion.premultiply(_yaw.setFromAxisAngle(top,
        Math.atan2(_v.crossVectors(ref,long).dot(top),ref.dot(long))));
      for (const other of rocks) {
        if (other.asset.flat) continue;
        _v.copy(other.root).sub(root);
        _v.addScaledVector(run, -Math.max(-4*step,Math.min(4*step,_v.dot(run))));
        if (_v.length() < other.footprint + .23) return null;
      }
    }
    // It goes down until none of its rim stands over nothing. Said here and not when somebody is near
    // (rock-seat.js), or what was a boulder from afar would be a pebble or nothing to who walks up to it.
    if (!asset.flat && !asset.wood && reach_ > PROBED) {
      const [wide, high, deep] = asset.about.size, a = 0.36 * wide * scale, b = 0.36 * deep * scale; let hangs = 0;
      for (let k = 0; k < 4; k++) {
        _probe.set(k === 0 ? a : k === 1 ? -a : 0, 0.05 * high * tall, k === 2 ? b : k === 3 ? -b : 0).applyQuaternion(quaternion).add(root);
        const r = _probe.length(); hangs = Math.max(hangs, r - p.R - p.height(_probe.divideScalar(r), full));
      }
      if (hangs > 0.42 * high * tall) return null;
      root.addScaledVector(_up, -hangs);
    }
    const inverse = quaternion.clone().invert();
    const rock = { asset, root, quaternion, inverse, scale, tall,
      up: _up.clone(), ground: p.R + h, lift: null, turn: laneSeed & 7, footprint,
      reach: reach_, sight, shade: 0.86 + 0.2 * unit(laneSeed, 7) };
    // The ground where it lies, in its own frame, and what the weather lays on it there.
    _run.copy(_up).multiplyScalar(p.R + h).sub(root).applyQuaternion(inverse);
    _across.copy(_normal).applyQuaternion(inverse);
    const slopeX = -_across.x / _across.y, slopeZ = -_across.z / _across.y;
    rock.bed = packGround((_run.y - slopeX * _run.x - slopeZ * _run.z) / (asset.about.size[1] * tall), slopeX, slopeZ);
    const snow = living ? p.snowWeightAt(_up, h) : 0;
    // (neither moss nor dust stays on what the floods go over; and rotten wood holds water: it is overgrown first)
    rock.cover = packCover(snow, washed ? 0 : damp * (.55 + .9 * unit(laneSeed, 19)) * (asset.wood ? 1.6 : 1), washed ? 0 : dust * (asset.flat && !asset.wood && biome !== 'sand' ? 1.7 : 1) * (.6 + .8 * unit(laneSeed, 21)) * (1 - snow));
    if (impact) rock.shade *= 1 + .52 * impact.ejecta - .32 * impact.floor;
    if (!ghost) rocks.push(rock);
    return rock;
  };
  // Which way a stone lies along its longer side. One that this ring has no
  // use for is only looked up when a child of it asks.
  const layOf = (rock, again) => {
    let lay;
    return () => {
      if (lay !== undefined) return lay;
      // (asked from within the placing of a child, whose own ground is in these)
      const keep = [_up, _normal, _east, _north].map((v) => v.clone()), marks = { ...impact };
      const from = rock ?? again();
      [_up, _normal, _east, _north].forEach((v, i) => v.copy(keep[i]));
      if (impact) Object.assign(impact, marks);
      if (!from) return lay = null;
      const alongX = from.asset.about.size[0] >= from.asset.about.size[2];
      return lay = new Vector3(alongX ? 1 : 0, 0, alongX ? 0 : 1).applyQuaternion(from.quaternion);
    };
  };
  // Water-worn pebbles lie by water, rubble on open ground, and single small stones anywhere.
  const loose = (laneSeed) => biome === 'shore' && roles.pebbles?.length && unit(laneSeed, 30) < 0.6 ? 'pebbles'
    : BARE.has(biome) && roles.rubble?.length && unit(laneSeed, 30) < 0.12 ? 'rubble' : 'cobble';
  const sized = (metres) => metres < .43 ? 'cobble'
    : metres < 1.45 ? (biome === 'forest' ? 'woodStone' : biome === 'shore' ? 'shoreStone' : 'stone') : biome === 'shore' ? 'shore' : 'boulder';

  const snowed = biome === 'snow';

  // The way loose stone has gone from a place: down the slope, or on the level
  // along some old joint. Gives the spot some metres along it and to the side.
  const spread = (s, t, laneSeed) => {
    const middle = direction(cell.face, cell.x + s, cell.y + t, cell.n, new Vector3());
    tangents(middle, _east, _north);
    const old = unit(laneSeed, 0) * Math.PI * 2;
    const along = _east.clone().multiplyScalar(h0 - hx).addScaledVector(_north, h0 - hz).multiplyScalar(4 / span)
      .addScaledVector(_east, Math.cos(old) * .35).addScaledVector(_north, Math.sin(old) * .35).normalize();
    const side = new Vector3().crossVectors(middle, along);
    return (a, b) => _at.copy(middle).addScaledVector(along, a / p.R).addScaledVector(side, b / p.R).normalize();
  };

  // Stones lie where something broke: one large piece, or a shelf of the bed
  // itself, and about it what came off it, most of it small, thick at the foot
  // and thinning out down the slope. Between such places the ground is clear.
  const strewn = (parent, s, t, lane, lead, count, run) => {
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x7feb352d)) >>> 0), spot = spread(s, t, laneSeed);
    const long = 1.25 + .9 * unit(laneSeed, 1) + .8 * steep;
    const foot = lead * .42;
    for (let k = 0; k < count; k++) {
      const id = 40 + k * 6, u = unit(laneSeed, id);
      const metres = broken(u, .15, Math.max(.3, lead * .52), 2);
      // the small go furthest, but most of everything stays by the foot
      const out = foot * (.55 + .3 * unit(laneSeed, id + 4)) + run * -Math.log(1 - .95 * unit(laneSeed, id + 1)) * .5 * (1.15 - .6 * Math.min(1, metres / lead));
      const angle = unit(laneSeed, id + 2) * Math.PI * 2;
      place(sized(metres), 0, 0, 1000 + lane * 32 + k,
        { metres, at: spot(out * (Math.cos(angle) * long + .55 * steep), out * Math.sin(angle) / Math.sqrt(long)), parent });
    }
    // chips and grit the foot has caught, half under its edge; turf hides most of it
    if (lead < 1.1 || snowed || (!BARE.has(biome) && biome !== 'shore' && unit(laneSeed, 8) < .7)) return;
    const skirt = 1 + Math.floor(Math.min(3, lead) * unit(laneSeed, 2));
    for (let k = 0; k < skirt; k++) {
      const angle = unit(laneSeed, 10 + k) * Math.PI * 2, out = foot * (.62 + .4 * unit(laneSeed, 20 + k));
      place(biome === 'shore' && roles.pebbles?.length ? 'pebbles' : 'rubble', 0, 0, 3000 + lane * 8 + k,
        { metres: Math.min(2.9, .7 + lead * (.35 + .4 * unit(laneSeed, 30 + k))), at: spot(Math.cos(angle) * out + foot * .3 * steep, Math.sin(angle) * out) });
    }
  };
  // Broken stone with nothing standing over it lies in a streak, not in a heap.
  const streak = (s, t, lane) => {
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x4cf5ad43)) >>> 0), spot = spread(s, t, laneSeed);
    const count = 3 + Math.floor(4 * unit(laneSeed, 1)), wide = 1.3 + 1.2 * unit(laneSeed, 2);
    for (let k = 0; k < count; k++) {
      const a = k - (count - 1) / 2, metres = wide * (1 - .7 * Math.abs(a) / count) * (.8 + .4 * unit(laneSeed, 10 + k));
      place('rubble', 0, 0, 1000 + lane * 8 + k, { metres, at: spot(a * wide * .5, (unit(laneSeed, 20 + k) - .5) * wide * .7) });
    }
    // and thins out to single stones all round
    const stray = 5 + Math.floor(7 * unit(laneSeed, 3));
    for (let k = 0; k < stray; k++) {
      const angle = unit(laneSeed, 30 + k) * Math.PI * 2, out = .5 + .9 * -Math.log(1 - .93 * unit(laneSeed, 50 + k));
      place('cobble', 0, 0, 2000 + lane * 16 + k, { metres: broken(unit(laneSeed, 70 + k), .14, .42, 1.6),
        at: spot(Math.cos(angle) * out * wide * (.3 + .3 * count), Math.sin(angle) * out * wide * .9) });
    }
  };
  const n = tier.lanes;
  // (fallen wood is drawn as far as its own tier goes: it lies under trees)
  const strange = biome === 'weird' || biome === 'slime';
  const deadwood = !far && !litter && !tier.least && !tier.ring && roles.log?.length ? DEADWOOD[biome] ?? 0 : 0;
  for (let lane = 0; lane < n * n; lane++) {
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
    if (deadwood && unit(laneSeed,13) < deadwood*4.8) {
      const a = (lane % n + unit(laneSeed,15))/n, b = (Math.floor(lane/n) + unit(laneSeed,16))/n;
      direction(cell.face,cell.x+a,cell.y+b,cell.n,_v);
      const wooded = p.landform || strange ? underTrees(p,_v) : 1;
      const storm = p.landform ? p.opening ?? 0 : blowdown(_v.x*p.R,_v.y*p.R,_v.z*p.R,p.intSeed);
      const most = deadwood*(1+(p.landform ? 1.9 : 3.8)*storm);
      if (unit(laneSeed,13) < most*Math.max(wooded,storm)) {
        const kind = unit(laneSeed,14);
        const fallen = place(kind < .44-.31*storm ? 'stick' : kind < .76 ? 'log' : kind < .92 ? 'stump' : 'snag',
          a,b,500+lane);
        if (fallen && storm > .43) {
          const dist = (fallen.footprint+1.6)/tier.cell;
          place('stick',a+dist,b-dist*.5,2500+lane);
          if (unit(laneSeed,17) < .44) place('snag',a-dist,b+dist,3100+lane);
        }
      }
    }
    const s = (lane % n + unit(laneSeed, 1)) / n, t = (Math.floor(lane / n) + unit(laneSeed, 2)) / n;
    const pick = unit(laneSeed, 8);
    if (unit(laneSeed, 0) >= chance * (far || litter || tier.blocks ? 1 : .2)) {
      // a stray, a long way from any of its kind
      if (!far && !litter && !tier.blocks && unit(laneSeed, 9) < base * .035) place(sized(broken(pick, .2, 1.3, 1.6)), s, t, lane);
      continue;
    }
    const drifted = snowed && roles.snow?.length > 0 && pick < .3;
    if (tier.blocks) {
      place(pick < .29 ? 'ledge' : 'boulder', s, t, lane);
    } else if (litter) {
      const kind = loose(laneSeed);
      if (kind === 'rubble') streak(s, t, lane);
      else place(kind, s, t, lane);
    } else if (far) {
      // a crag sheds: boulders lie about its foot and down the slope from it
      const crag = place('outcrop', s, t, lane, { ghost: tier.ring });
      if (crag && tier.ring && crag.sight > tier.least && crag.sight <= tier.most) rocks.push(crag);
      const lead = crag ? crag.scale * crag.asset.longest : 9;
      const fallen = 3 + Math.floor(unit(laneSeed, 9) * 8);
      _run.copy(_east).multiplyScalar(h0 - hx).addScaledVector(_north, h0 - hz).multiplyScalar(1 / span);
      const parent = crag && orient ? layOf(crag) : null;
      const down = _run.clone();
      direction(cell.face, cell.x + s, cell.y + t, cell.n, _at);
      const middle = _at.clone();
      for (let k = 0; k < fallen; k++) {
        const metres = broken(unit(laneSeed, 20 + k), 1.2, Math.min(8, lead * .5), 1.6);
        const out = (crag?.footprint ?? 4) * .7 + lead * -Math.log(1 - .93 * unit(laneSeed, 40 + k)) * .8;
        const angle = unit(laneSeed, 60 + k) * Math.PI * 2;
        tangents(middle, _east, _north);
        const spot = _at.copy(middle).addScaledVector(_east, Math.cos(angle) * out / p.R).addScaledVector(_north, Math.sin(angle) * out / p.R)
          .addScaledVector(down, 1.7 * out / p.R).normalize();
        place(drifted ? 'snow' : 'boulder', 0, 0, 100 + lane * 16 + k, { metres, at: spot, parent });
      }
    } else {
      const shelf = pick > 1 - (.05 + .16 * steep + .1 * patch);
      const lead = shelf ? broken(unit(laneSeed, 5), ...LEAD.shelf) : broken(unit(laneSeed, 5), .5, drifted ? LEAD.drift[1] : LEAD.rock[1] + 2 * steep, LEAD.rock[2]);
      const role = drifted && lead > 1.4 ? 'snow' : shelf ? 'ledge' : sized(lead);
      const rock = place(role, s, t, lane, { metres: lead });
      const parent = orient ? layOf(rock, () => place(role, s, t, lane, { metres: lead, ghost: true })) : null;
      strewn(parent, s, t, lane, lead, Math.round((3 + 11 * unit(laneSeed, 6)) * (.55 + .5 * Math.sqrt(lead))),
        1.3 + .7 * lead + 4 * unit(laneSeed, 7));
    }
  }
  if (!far && !litter && !tier.blocks && p.landform && p.groundAt(_centre).river < 40) {
    for (let k = 0; k < BAR_STONES; k++) { const lot = barLot(seed, k); if (lot) place('barStone', unit(lot.own, 1), unit(lot.own, 2), 5000 + k, { metres: lot.metres }); }
    if (!tier.least && !tier.ring) for (let k = 0; k < BAR_WOOD; k++) { const own = mixBits((seed ^ Math.imul(k + 1, 0x510e527f)) >>> 0); place('drift', unit(own, 1), unit(own, 2), 5100 + k); }
  }
  if (fall) for (let k = 0; k < FALLEN; k++) {
    const { own, metres } = fallenLot(seed, k), s = unit(own, 1), t = unit(own, 2), size = 1.8 * metres / (1 + 1.8 * metres / (2 + .16 * fall.high));
    if (size > .6 && unit(own, 0) < fallenAt(p, fall, direction(cell.face, cell.x + s, cell.y + t, cell.n, _at), _probe)) place(sized(size), s, t, 6000 + k, { metres: size, fell: true });
  }
  if (about) {
    // (no stone reaches further than it is long, and none is cut down below so much of its scan)
    const blunt = tier.least ? STRETCH[0] * Math.max(0, ...['stone', 'woodStone', 'shoreStone', 'boulder'].flatMap((role) => (cast(roles, role) ?? []).map((asset) => asset.longest))) : 0;
    for (let k = 0; k < FALLEN; k++) {
      const { own, metres } = fallenLot(seed, k), s = unit(own, 1), t = unit(own, 2); if (tier.least && Math.max(metres, blunt) * TALLEST < tier.least) continue;
      const { fell, low, heap } = p.soilAt(direction(cell.face, cell.x + s, cell.y + t, cell.n, _at), full);
      if (!(unit(own, 0) < fell)) continue;
      const size = Math.min(metres, .42 * heap) * (HIGH_UP + (1 - HIGH_UP) * low * low);
      if (size > .3) place(sized(size), s, t, 6000 + k, { metres: size });
    }
  }
  if (tier.ring) return rocks;
  // The same cell serves two tiers: its stones near by, its boulders, which
  // can be made out much further, over a wider ring (rock-field.js rockTiers).
  const keep = tier.least ? ({ asset, reach }) => reach > tier.least && !asset.flat && !asset.wood
    : tier.most ? ({ asset, reach }) => reach <= tier.most || asset.flat || asset.wood : null;
  return keep ? Object.assign(rocks.filter(keep), { biome, middle: rocks.middle }) : rocks;
}
