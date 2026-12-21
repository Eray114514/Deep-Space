// Exact cell producer, shared by the module worker and synchronous fallback.
import { Vector3, Quaternion } from '../vendor/three.core.js';
import { regolithCover, rockPatch } from './rock-geology.js';
import { blowdown } from './vegetation/woodland-pattern.js';
import { direction, mixBits } from './vegetation/cell-grid.js';

const _v = new Vector3(), _east = new Vector3(), _north = new Vector3();
const _normal = new Vector3(), _up = new Vector3(), _centre = new Vector3();
const _yaw = new Quaternion();
const Y = new Vector3(0, 1, 0);
const _strike = new Vector3(), _contour = new Vector3(), _parent = new Vector3();
const bedDip = new Vector3(.2, -.41, .32);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;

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
const DEADWOOD = { forest: 0.1, grass: 0.003 };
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
const SIZE = { stone: [0.45, 1.7], woodStone: [0.45, 1.7], shoreStone: [0.4, 1.3], boulder: [1.4, 4.8], shore: [1.6, 4.4],
  ledge: [2.4, 7], outcrop: [7, 26], snow: [3, 9], cobble: [0.14, 0.42], pebbles: [0.7, 1.5], rubble: [1.3, 2.9],
  log: [1.5, 6.5], stump: [1.1, 2.2], snag: [1.8, 3.8], stick: [0.8, 2.4] };
const BLOCK_SIZE = [2.4, 7.5];
const STRETCH = [0.4, 3.2];   // no scan is laid smaller or larger than this many times its own size
const TALLEST = 0.88 + 0.26;   // the most a rock is stretched upwards
const sole = [[0, .5], [-.36, .41], [.36, .41], [-.5, 0], [.5, 0]];
// how far a rock leans into the slope it lies on
const SETTLE = { stone: 0.85, woodStone: 0.85, shoreStone: 0.85, boulder: 0.6, shore: 0.6, ledge: 0.9, outcrop: 0.3, snow: 0.9, cobble: 0.85, pebbles: 1, rubble: 1,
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

// Every rock of one cell. Heights come from the same field the walker stands on.
export function buildRockCell(p, roles, tier, cell, exclusions) {
  const full = p.fullMaxFreq, rocks = [];
  const far = tier.cell > 100, litter = !!tier.litter;
  direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _centre);
  const impact = p.type === 'barren' ? { lowland: 0, ejecta: 0, floor: 0 } : null;
  const h0 = p.height(_centre, full, impact);
  if (p.hasLiquid && h0 < p.seaLevel - 2) return rocks;
  const biome = p.biomeAt(_centre, h0);
  const base = (litter ? LITTER : far ? FAR : NEAR)[biome];
  if (!base) return rocks;
  tangents(_centre, _east, _north);
  const span = tier.cell * 0.3;
  const hx = p.height(_v.copy(_centre).addScaledVector(_east, span / p.R).normalize(), full);
  const hz = p.height(_v.copy(_centre).addScaledVector(_north, span / p.R).normalize(), full);
  const slope = Math.hypot(hx - h0, hz - h0) / span;
  const steep = smooth((p.pal?.slopeLo ?? 0.08) * 0.8, (p.pal?.slopeHi ?? 0.24) * 1.6, slope);
  const seed = mixBits((Math.imul(cell.face + 1, 0x9e3779b1) ^ Math.imul(cell.x, 0x85ebca77) ^ Math.imul(cell.y, 0xc2b2ae3d) ^ p.intSeed ^ tier.salt) >>> 0);
  const patch = impact ? regolithCover(p, _centre, impact.ejecta, Infinity, tier) : rockPatch(p, _centre, far, 0);
  const chance = tier.blocks ? .035 + .23 * patch + .11 * steep
    : litter ? Math.min(0.6, base * (0.25 + 2.2 * patch + 1.5 * steep))
    : Math.min(far ? 0.3 : 0.42, base * (far ? 0.04 + 0.55 * patch + 2.2 * steep : 0.07 + 2.6 * patch + 1.7 * steep));
  // camps, pads and buildings keep their ground clear
  const blocked = exclusions?.(_centre, h0, tier.cell);
  // The local prototypes also identify the source of the scans mixed into
  // their set. This selection is already frozen in the worker snapshot.
  const bedded = p.crust && !litter && roles.outcrop?.some(a => a.id.startsWith('strata-'));
  const orient = bedded || (p.crust && !litter && roles.outcrop?.some(a => a.id.startsWith('joint-')));

  // `within` narrows the part's range of sizes to a share of it, from the small end
  const place = (role, s, t, lane, within = 1, at = null, parent = null) => {
    const list = roles[role];
    if (!list?.length) return null;
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x27d4eb2f)) >>> 0);
    if (at) _up.copy(at);
    else direction(cell.face, cell.x + s, cell.y + t, cell.n, _up);
    const asset = list[Math.floor(unit(laneSeed, 3) * list.length) % list.length];
    const u = unit(laneSeed, 4);
    const [sizeLo, sizeHi] = tier.blocks ? BLOCK_SIZE : SIZE[role];
    const scale = Math.min(STRETCH[1], Math.max(role === 'cobble' ? 0.14 : STRETCH[0], sizeLo * (sizeHi / sizeLo) ** (u * u * within) / asset.longest));
    // The wide ring keeps only boulders. Drop the rest before their ground is measured.
    if (tier.least && (asset.flat || asset.wood || asset.reach * scale * TALLEST <= tier.least)) return null;
    const h = p.height(_up, full, impact);
    if (p.hasLiquid && h < p.seaLevel - (role === 'log' ? 1.4 : 0.4)) return null;
    const footprint = asset.footprint * scale;
    const root = new Vector3().copy(_up).multiplyScalar(p.R + h);
    if (blocked?.(root, footprint + 1.5)) return null;
    // the ground under it, over its own width
    tangents(_up, _east, _north);
    const reach = Math.max(0.5, footprint * 0.7);
    const ex = p.height(_v.copy(_up).addScaledVector(_east, reach / p.R).normalize(), full) - h;
    const ez = p.height(_v.copy(_up).addScaledVector(_north, reach / p.R).normalize(), full) - h;
    _normal.copy(_up).multiplyScalar(reach).addScaledVector(_east, -ex).addScaledVector(_north, -ez).normalize();
    const lean = SETTLE[role];
    const axis = new Vector3().copy(_up).lerp(_normal, lean).normalize();
    const tilt = Math.hypot(ex, ez) / reach;
    let sink = (1 - lean) * tilt * footprint + (asset.flat ? 0.02 + 0.12 : 0.05) * asset.about.size[1] * scale;
    // on level ground only the head of a crag stands out of the turf, a tor
    if (role === 'outcrop') sink += (0.18 + 0.3 * unit(laneSeed, 10)) * (1 - smooth(0.1, 0.4, tilt)) * asset.about.size[1] * scale;
    root.addScaledVector(axis, -sink);
    const quaternion = new Quaternion().setFromUnitVectors(Y, axis);
    const angle = orient && (role === 'outcrop' || role === 'ledge' || role === 'boulder')
      ? rockYaw(p, bedded, role, asset.about.size, quaternion, parent, laneSeed)
      : unit(laneSeed, 5) * Math.PI * 2;
    quaternion.multiply(_yaw.setFromAxisAngle(Y, angle));
    if (role === 'log') {
      const alongX = asset.about.size[0] >= asset.about.size[2];
      const storm = blowdown(_up.x*p.R,_up.y*p.R,_up.z*p.R,p.intSeed);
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
    const tall = scale * (asset.flat ? 1 : 0.88 + 0.26 * unit(laneSeed, 6));
    const rock = { asset, root, quaternion, inverse: quaternion.clone().invert(), scale, tall,
      up: _up.clone(), ground: p.R + h, lift: null, turn: laneSeed & 7, footprint,
      reach: asset.reach * Math.max(scale, tall), shade: 0.84 + 0.24 * unit(laneSeed, 7) };
    if (impact) rock.shade *= 1 + .52 * impact.ejecta - .32 * impact.floor;
    rocks.push(rock);
    return rock;
  };
  // What a rock has shed lies about its foot: pebbles and rubble, half under its edge.
  // Water-worn pebbles lie by water, rubble on open ground, and single small stones anywhere.
  const loose = (laneSeed) => biome === 'shore' && roles.pebbles?.length && unit(laneSeed, 30) < 0.6 ? 'pebbles'
    : BARE.has(biome) && roles.rubble?.length && unit(laneSeed, 30) < 0.4 ? 'rubble' : 'cobble';
  const shed = (rock, s, t, lane, most) => {
    if (tier.least || !rock || rock.asset.flat || rock.asset.wood) return;
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x7feb352d)) >>> 0);
    const count = Math.floor(unit(laneSeed, 0) * (most + 1));
    const fall = _normal.clone().addScaledVector(rock.up,-_normal.dot(rock.up));
    const rake = smooth(.04,.31,fall.length());
    fall.normalize();
    const side = new Vector3().crossVectors(fall,rock.up);
    for (let k = 0; k < count; k++) {
      const angle = unit(laneSeed, 1 + k) * Math.PI * 2, out = rock.footprint * (0.75 + 0.4 * unit(laneSeed, 9 + k)) / tier.cell;
      if (unit(laneSeed,20+k) < rake) {
        const at = _v.copy(rock.up).addScaledVector(fall,out*tier.cell*(1.1 + unit(laneSeed,27+k)*1.3)/p.R)
          .addScaledVector(side,Math.cos(angle)*rock.footprint*.92/p.R).normalize();
        place(loose(laneSeed+k),0,0,1000+lane*8+k,1,at);
        continue;
      }
      place(loose(laneSeed + k), s + Math.cos(angle) * out, t + Math.sin(angle) * out, 1000 + lane * 8 + k);
    }
  };

  // A resistant bed crops out along a contour, with lower detached
  // blocks below it. Work in a tangent frame, never in cube-face axes.
  // This is a separate seed lane, so small stones keep their positions.
  const cliffs = roles.cliff;
  if (far && cliffs?.length && slope > .38 && h0 > (p.landDatum ?? 0) + 180
    && unit(seed, 600) < smooth(.38, .94, slope) * (.046 + .21 * patch)) {
    const asset = cliffs[Math.floor(unit(seed, 601) * cliffs.length)];
    const down = _east.clone().multiplyScalar(h0 - hx).addScaledVector(_north, h0 - hz).normalize();
    const strike = new Vector3().crossVectors(_centre, down);
    const anchor = _centre.clone().addScaledVector(strike, (unit(seed, 602) - .5) * 86 / p.R).normalize();
    const size = .93 + 1.24 * unit(seed, 603);
    const [sx, sy, sz] = asset.about.size;
    // Continue the bed into the slope on both ends. The central faces
    // keep their seed lanes, the two returns follow the local contour.
    const pieces = 2 + Math.floor(unit(seed, 604) * 2);
    const step = size * sx * .44;
    const rake = (unit(seed, 605) - .5) * .68;
    const origin = new Vector3();
    for (let k = 0; k < pieces + 2; k++) {
      const end = k >= pieces;
      const t = end ? (k === pieces ? -1 : 1) * (pieces + .6) * .5 : k - (pieces - 1) * .5;
      const lane = 630 + k * 8;
      const core = k === (pieces >> 1);
      const scale = size * (core ? 1 : (end ? .36 : .66) + .31 * unit(seed, lane));
      const tall = scale * (core ? 1.07 : (end ? .66 : .83) + .20 * unit(seed, lane + 1));
      const reach = Math.hypot(sx * scale * .5, sy * tall, sz * scale * .5);
      const footprint = asset.footprint * scale;
      const stagger = t*step*rake + (unit(seed, lane + 2) - .5) * sz * scale * .52;
      const up = anchor.clone().addScaledVector(strike, t * step / p.R)
        .addScaledVector(down, stagger / p.R).normalize();
      // Project the ends onto a dipping bed instead of stamping an
      // identical cliff at each sample of the hillside.
      let h = p.height(up, full);
      if (end) {
        const dip = .16*strike.x - .13*strike.z + rake;
        const slide = Math.max(-step, Math.min(step, (h - h0 + dip*t*step) / slope));
        up.addScaledVector(down, slide / p.R).normalize();
        h = p.height(up, full);
      }
      if (p.hasLiquid && h < p.seaLevel + reach) continue;
      // A cliff scanned from the front is open at its back. Face +Z
      // downhill and require a wall of actual terrain behind the crown.
      const rise = p.height(_v.copy(up).addScaledVector(down, -sz * scale * .65 / p.R).normalize(), full) - h;
      if (rise < sy * tall * .26) continue;
      const quaternion = new Quaternion().setFromUnitVectors(Y, up);
      // Follow the local bend in the contour, not just the slope
      // measured at the cell centre. Keep the exposed face downhill.
      const half = sx * scale * .40;
      const east = p.height(_v.copy(up).addScaledVector(strike, half / p.R).normalize(), full);
      const west = p.height(_v.copy(up).addScaledVector(strike, -half / p.R).normalize(), full);
      const twist = (west-east) / (2 * half * slope);
      origin.copy(down).addScaledVector(strike, Math.max(-.55, Math.min(.55, twist)))
        .applyQuaternion(quaternion.clone().invert());
      quaternion.multiply(_yaw.setFromAxisAngle(Y, Math.atan2(origin.x, origin.z) + (end ? 1.24 : core ? .38 : .87) * (unit(seed, lane + 3) - .5) + .08*t));
      // Check the toe and both returns AFTER yaw. A centre-only probe
      // leaves a horizontal lip in the air where the slope falls away.
      let sink = Math.max((end ? .52 : .23) * sy * tall, .92 * sy * tall - rise * .7);
      for (const [x, z] of sole) {
        _v.set(x * sx, 0, z * sz).applyQuaternion(quaternion).multiplyScalar(scale / p.R).add(up).normalize();
        sink = Math.max(sink, h - p.height(_v, full) + 1.4);
      }
      if (sink > sy * tall * .99) continue;
      const root = up.clone().multiplyScalar(p.R + h - sink);
      if (blocked?.(root, footprint + 3)) continue;
      rocks.push({ asset, root, quaternion, inverse: quaternion.clone().invert(), scale, tall, up,
        ground: p.R + h, lift: null, turn: seed & 7, footprint, reach, shade: .91 + .1 * unit(seed, lane + 4) });
      // Break up the foot across the strike and down the runout. Place
      // each fragment on its own ground, even across a cell boundary.
      const face = new Vector3(0,0,1).applyQuaternion(quaternion);
      const side = new Vector3(1,0,0).applyQuaternion(quaternion);
      const skew = ((seed & 7) - 3.5)*.057;
      // Step the returns back into the hill with independent lanes
      // so the debris fan keeps the same positions and size distribution.
      for (let j = 0; j < 2; j++) {
        const sideSign = end ? Math.sign(t) : (j ? -1 : 1);
        const along = sideSign*(end ? .29 + j*.24 : .43);
        const at = _v.copy(up).addScaledVector(side, along*sx*scale/p.R)
          .addScaledVector(face, (end ? .17 - j*.24 : -.08)*sz*scale/p.R).normalize();
        place('outcrop', 0, 0, 1310+4*k+j, end ? .58 : .82, at, side);
      }
      if (end) continue;
      for (let j = 0; j < 11; j++) {
        const id = 710 + 32*k + j;
        // A broken return on each side connects the exposed bed to
        // smaller, more widely dispersed fragments on the debris fan.
        const apron = j >= 3;
        const length = apron ? .38 + .93*unit(seed,id) : .22 + .24*unit(seed,id);
        const width = apron ? (unit(seed,id+12)-.5)*(.56+length*.39) + length*skew
          : j === 2 ? .11 : (j ? -1 : 1)*(.32+.12*unit(seed,id+12));
        const at = _v.copy(up).addScaledVector(side, width*sx*scale/p.R)
          .addScaledVector(face, length*sz*scale/p.R).normalize();
        // Keep the large detached blocks close to the scarp. Small
        // pieces extend the footprint downhill instead of forming a ring.
        const block = !apron || (j === 3 && length < .87);
        place(block ? 'outcrop' : 'boulder', 0, 0, id, block ? 1 : .94, at, side);
      }
    }
  }

  const n = tier.lanes;
  const deadwood = !far && !litter && !tier.least && roles.log?.length ? DEADWOOD[biome] ?? 0 : 0;
  for (let lane = 0; lane < n * n; lane++) {
    const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
    if (deadwood && unit(laneSeed,13) < deadwood*4.8) {
      const a = (lane % n + unit(laneSeed,15))/n, b = (Math.floor(lane/n) + unit(laneSeed,16))/n;
      direction(cell.face,cell.x+a,cell.y+b,cell.n,_v);
      const storm = blowdown(_v.x*p.R,_v.y*p.R,_v.z*p.R,p.intSeed);
      if (unit(laneSeed,13) < deadwood*(1+3.8*storm)) {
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
    if (unit(laneSeed, 0) >= chance) continue;
    const s = (lane % n + unit(laneSeed, 1)) / n, t = (Math.floor(lane / n) + unit(laneSeed, 2)) / n;
    const pick = unit(laneSeed, 8);
    const snowy = biome === 'snow' && roles.snow?.length > 0;
    if (tier.blocks) {
      place(pick < .29 ? 'ledge' : 'boulder', s, t, lane);
    } else if (litter) {
      place(loose(laneSeed), s, t, lane);
    } else if (far) {
      const crag = place('outcrop', s, t, lane);
      // a crag sheds: boulders lie about its foot
      const fallen = 2 + Math.floor(unit(laneSeed, 9) * 5);
      const around = ((crag?.footprint ?? 6) + 8) * 2 / tier.cell;
      const alongX = crag && crag.asset.about.size[0] >= crag.asset.about.size[2];
      const parent = crag && orient ? _parent.set(alongX ? 1 : 0, 0, alongX ? 0 : 1).applyQuaternion(crag.quaternion) : null;
      for (let k = 0; k < fallen; k++) {
        place(snowy ? 'snow' : 'boulder', s + (unit(laneSeed, 20 + k) - 0.5) * around,
          t + (unit(laneSeed, 40 + k) - 0.5) * around, 100 + lane * 8 + k, 0.8, null, parent);
      }
    } else if (biome === 'shore') {
      if (pick < 0.4) shed(place('shore', s, t, lane), s, t, lane, 2);
      else shed(place('shoreStone', s, t, lane), s, t, lane, 0.6);
    } else {
      const big = 0.14 + 0.2 * patch + 0.1 * steep, shelf = big + 0.03 + 0.1 * steep * patch;
      if (pick < big) shed(place(snowy ? 'snow' : 'boulder', s, t, lane), s, t, lane, snowy ? 0 : 3.6);
      else if (pick < shelf) shed(place(snowy ? 'snow' : 'ledge', s, t, lane), s, t, lane, snowy ? 0 : 3);
      else shed(place(biome === 'forest' ? 'woodStone' : 'stone', s, t, lane), s, t, lane, snowy ? 0 : 0.8);
    }
  }
  // The same cell serves two tiers: its stones near by, its boulders, which
  // can be made out much further, over a wider ring (rock-field.js rockTiers).
  if (tier.least) return rocks.filter(({ asset, reach }) => reach > tier.least && !asset.flat && !asset.wood);
  if (tier.most) return rocks.filter(({ asset, reach }) => reach <= tier.most || asset.flat || asset.wood);
  return rocks;
}
