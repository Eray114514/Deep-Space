// Exact, renderer-independent terrain authority. Snapshot copies own their
// parameters and permutations; reconstruction consumes no RNG or renderer state.
import { treesBeside, WADES } from './vegetation/river-bank.js';
import { beltAt, woodCap } from './climate-belts.js';
import { gladesAt, lastTrees, slidesAt, treeBand } from './vegetation/tree-line.js';
import { OPENED, OPENINGS, forestRelief, underTrees } from './vegetation/woodland-pattern.js';
import { clamp, frequencyBlend, lerp, smoothstep } from './noise.js';
import { hash3i, hashFloat } from './rng.js';
import { regolithCover } from './rock-geology.js';
import { TerrainSimplex } from './terrain-noise.js';
import { TerrainCraterField } from './terrain-crater-field.js';
import { ImpactTerrain } from './impact-terrain.js';
import { deform } from './crust.js';
import { carveCoastalDrainage } from './coastal-drainage.js';
import { erodedFlank, regionalHeight } from './regional-relief.js';
import { carveDrainage, channelAt } from './terrain-drainage.js';
import { Bare, packed } from './landform/bare.js';
import { floodLine } from './landform/channel.js';
import { Landform } from './landform/landform.js';

// terrainField of the terrain shader (terrain-wgsl.js), in single precision as
// the GPU works it, for the few things the CPU must place where the shader
// draws them. A lattice value now and then lands on the other side of a
// `fract` from the GPU's; the field between is the same.
const f32 = Math.fround;
function shaderHash(x, y, z) {
  let px = f32(x * f32(0.1031)), py = f32(y * f32(0.1031)), pz = f32(z * f32(0.1031));
  px = f32(px - Math.floor(px)); py = f32(py - Math.floor(py)); pz = f32(pz - Math.floor(pz));
  const d = f32(f32(px * f32(py + f32(33.33))) + f32(py * f32(pz + f32(33.33))) + f32(pz * f32(px + f32(33.33))));
  px = f32(px + d); py = f32(py + d); pz = f32(pz + d);
  const v = f32(f32(px + py) * pz);
  return v - Math.floor(v);
}
function shaderField(x, y, z) {
  x = f32(x); y = f32(y); z = f32(z);
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const wx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), wy = fy * fy * fy * (fy * (fy * 6 - 15) + 10), wz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const at = (a, b, c) => shaderHash(ix + a, iy + b, iz + c);
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), wx), mix(at(0, 1, 0), at(1, 1, 0), wx), wy),
    mix(mix(at(0, 0, 1), at(1, 0, 1), wx), mix(at(0, 1, 1), at(1, 1, 1), wx), wy), wz);
}

const _g = { x: 0, y: 0, z: 0 };
const _ridge = { crest: 0, missing: 0, dx: 0, dy: 0, dz: 0 };
const _impact = { ejecta: 0, floor: 0, fill: 0 };
const ORIG_RIDGE_NORM = 0.5 * (1 - Math.pow(0.56, 11)) / 0.44;

const PARAMETERS = [
  'iceFraction', 'fracturing', 'crust', 'liquid',
  'R', 'seaRadius', 'seaLevel', 'fullMaxFreq', 'intSeed', 'hasLiquid', 'hAmp',
  'regFreq', 'beltBias', 'warpFreq', 'warpAmp', 'contFreq', 'contAmp',
  'mountMaskLo', 'mountMaskHi', 'mountFreq', 'mountAmp', 'detailFreq',
  'detailAmp', 'plainsCalm', 'plateauAmt', 'plateauH', 'canyonAmp',
  'belts', 'type', 'craterAmp', 'craterFreq', 'blobAmp',
  'blobFreq', 'duneAmp', 'duneFreq', 'spikeAmp', 'spikeFreq',
  // generator v2: physical-wavelength relief (see height())
  'landDatum', 'landRise', 'rangeFreq', 'rangeBias', 'ridgeFreq', 'ridgeAmp', 'alpineStrength',
  'hillFreq', 'hillAmp', 'lowlandAmp', 'roughFreq', 'roughAmp', 'microFreq', 'microAmp', 'tidalCoast',
];
const NOISE_FIELDS = ['nA', 'nB', 'nC', 'nD', 'nOceanBasin'];

export class TerrainHeightField {
  constructor() {
    this.belts = [1, 0, 1, 0];
    this._craterField = new TerrainCraterField();
    this._channel = {};
    this._deformation = {};
    this._ground = { x: 9, y: 9, z: 9, see: 0 };
  }

  // Stand this world on a landform map: its rivers and divides decide every
  // height from here on, measured from the level of its sea.
  attachLandform(map) {
    this.landform = new Landform(map);
    this._ground.x = 9;
  }

  // Or on one of the landforms of worlds that have no rivers.
  attachBare(spec) {
    this.bare = new Bare(spec);
    this._soil = { x: 9, y: 9, z: 9, see: 0, h: 0, light: 1, rock: 0, first: 0, second: 0 };
  }

  // Its ground at a direction; the last answer is kept, as below.
  soilAt(dir, maxFreq) {
    const g = this._soil;
    if (g.x !== dir.x || g.y !== dir.y || g.z !== dir.z || g.see !== maxFreq) {
      g.x = dir.x; g.y = dir.y; g.z = dir.z; g.see = maxFreq;
      g.h = this.bare.sample(dir.x, dir.y, dir.z, maxFreq, g);
    }
    return g;
  }

  // The ground at a direction. The last answer is kept, because height,
  // moisture and cover are asked for in turn at one place.
  groundAt(dir, maxFreq = this.fullMaxFreq) {
    const g = this._ground;
    if (g.x !== dir.x || g.y !== dir.y || g.z !== dir.z || g.see !== maxFreq) {
      g.x = dir.x; g.y = dir.y; g.z = dir.z; g.see = maxFreq;
      this.landform.sample(dir.x, dir.y, dir.z, maxFreq, g);
    }
    return g;
  }

  // How fine the sea bed is read under a water mesh with cells of this size.
  // From far off the great valleys are enough to draw a shore by.
  depthFrequency(cell) {
    if (!this.landform) return this.fullMaxFreq;
    return cell > 2600 ? 1.2 * this.landform.n : Math.min(this.fullMaxFreq, this.R / 240);
  }

  // The bed under a water mesh. The great valleys alone tell what is land for sure, for a
  // twentieth of the cost: over sixty seas nothing that stood more than 125 m above the
  // water in them was water in full detail. There the exact height is of no use to the sea.
  bedHeight(dir, frequency) {
    const broad = this.landform ? 1.2 * this.landform.n : Infinity;
    if (frequency <= broad) return this.height(dir, frequency);
    // (out at sea the full detail is the cheaper of the two. The answer is the same either way)
    let bed = NaN;
    if (this._afloat) {
      bed = this.height(dir, frequency);
      if (bed < this.seaLevel) return bed;
    }
    const land = this.height(dir, broad);
    if (land > this.seaLevel + 250) { this._afloat = false; return land; }
    if (!(bed >= this.seaLevel)) bed = this.height(dir, frequency);
    this._afloat = bed < this.seaLevel;
    return bed;
  }

  // Valley floors, and the fans of rubble where steep ground runs out on
  // them, each from 0 to 1.
  valleyAt(dir, maxFreq = this.fullMaxFreq) {
    const g = this.groundAt(dir, maxFreq), v = this._valley ??= {};
    v.valley = (1 - smoothstep(15, 190, g.floor)) * (1 - g.wet);
    v.fan = smoothstep(30, 90, g.floor) * (1 - smoothstep(120, 210, g.floor)) * smoothstep(0.10, 0.30, g.steep) * (1 - g.rock) * (1 - g.wet);
    return v;
  }

  // Signed lie of open ground: damp hollows and river flats below zero,
  // ribs and spurs above.
  static lie(g) {
    return clamp(0.55 * g.crease, -0.8, 0.8) - 0.7 * (1 - smoothstep(15, 190, g.floor)) * (1 - g.wet);
  }

  // Where a land elevation falls on the palette, 0..1. Land is compressed
  // toward the datum (plains a few hundred metres up, peaks a few kilometres),
  // so a straight ramp would paint every lowland with the beach stop. The
  // shader evaluates the same curve through uT0 / uTSpan / uTCurve.
  landT(h) {
    const t0 = this.palU ? this.palU.t0 : (this.hasLiquid ? this.seaLevel : -this.contAmp * 0.85);
    const lin = clamp((h - t0) / (this.hAmp * 1.15 - t0), 0, 1);
    return Math.pow(lin, this.landTCurve);
  }

  // Biome classification for the prop scatter system. CRITICAL: this must
  // mirror the same elevation/moisture bands that colorAt paints, or the
  // ground you see from orbit lies about what grows on it up close.
  snowWeightAt(dir, h) {
    if (!this.pal.snow || this.pal.snowLine >= 1e8) return 0;
    // The ground shader's own arithmetic for where snow lies ("per-pixel
    // snowline" in terrain-wgsl.js), ragged edge and all, so that what grows
    // stops where the snow is drawn. A plain band of height here used to put
    // tall grass through unbroken snow and bare ground under the grass line.
    // Not carried: the shader thins snow on steep faces, and frays the polar
    // cap with a texture where this uses the planet's own noise.
    const lat = this.beltAt(dir) + this.nD.noise(dir.x * 2, dir.y * 2, dir.z * 2) * 0.06;
    const sl = this.snowLineAt(lat);
    const band = this.hAmp * 0.1, r = this.R + h;
    // Both fields interpolate unit hashes, so snowH differs from h by at
    // most (2.6 + 1.1) / 2 bands. Allow .55 for the ramp and .001 for
    // roundoff. Below the ramp the polar cap still contributes.
    const polar = smoothstep(this.pal.capLat, this.pal.capLat + 0.07, lat);
    if (polar === 1 || h > sl + 2.401 * band) return 1;
    if (h < sl - 1.851 * band) return polar;
    const x = dir.x * r, y = dir.y * r, z = dir.z * r;
    const snowH = h + (shaderField(x * 0.00075 + 2.9, y * 0.00075 + 2.9, z * 0.00075 + 2.9) - 0.5) * band * 2.6
      + (shaderField(z * 0.0052, x * 0.0052, y * 0.0052) - 0.5) * band * 1.1;
    return Math.max(smoothstep(sl, sl + band * 0.55, snowH), polar);
  }

  // The smooth field that the ground shaders colour by (terrainField there).
  fieldAt(x, y, z) { return shaderField(x, y, z); }

  landMoisture(dir, maxFreq = this.landform ? this.fullMaxFreq : 64) {
    if (this.landform) return this.solvedMoisture(dir, maxFreq);
    let climate = this.nC.fbm(dir.x + 11.3, dir.y - 4.1, dir.z + 7.7, 2.4, 3, 0.5, 2.15, maxFreq);
    const g = this.crust;
    if (g?.living) {
      // Sample upwind across the province. Trade winds reverse poleward
      // of the dry subtropical belt. This must not call height() recursively.
      const lat = Math.abs(dir.y), f = g.domain;
      const w = (.17 + .085*g.wind) * (2*smoothstep(.35, .57, lat) - 1);
      const front = this.nC.noise(dir.x*f - 5.3, dir.y*f + 10, dir.z*f + 29);
      const lee = this.nC.noise(dir.x*f - 5.3 - dir.z*w, dir.y*f + 10, dir.z*f + 29 + dir.x*w);
      climate += .23*(g.rain - .45) + .21*(front - lee)
        + .09*(1 - smoothstep(.04, .28, lat)) - .098*(1 - smoothstep(.04, .22, Math.abs(lat - .46)));
    }
    if (!this.drainage || !this.hasLiquid) return climate;
    const flow = channelAt(this, dir);
    return climate + (0.28*flow.valley + 0.09*flow.fan) * (1-climate);
  }

  broadMoisture({ x, y, z }, maxFreq) {
    return this.landform.moisture(x, y, z) + 0.46 * this.nC.fbm(x + 11.3, y - 4.1, z + 7.7, this.R / 150000, 7, 0.72, 2.15, maxFreq);
  }

  // The rain the winds bring, frayed below the size the climate was solved
  // at. Valley floors hold water, and slopes that face the pole keep theirs.
  // (`climate` is the first of the two, for places too close together to differ in it)
  solvedMoisture(dir, maxFreq, climate = this.broadMoisture(dir, maxFreq)) {
    const { y } = dir, g = this.groundAt(dir, maxFreq);
    const shade = clamp(-g.gy * Math.sign(y) * Math.sqrt(Math.max(0, 1 - y * y)) * smoothstep(0.1, 0.5, Math.abs(y)), -0.6, 0.6);
    // a quarter of any country lies low enough to be damp: from too far off to tell which, all of it is a little
    const told = frequencyBlend(this.R / 6000, maxFreq);
    const low = (0.34 * lerp(0.25, 1 - smoothstep(20, 200, g.floor), told) - 0.05 * told * clamp(g.crease, -1, 1)) * (1 - g.wet);
    return climate + 0.22 * shade + low * (1 - climate);
  }

  // Match the canopy channel painted by Planet.extrasAt without sampling
  // unrelated grass and rock fields in the understory placement worker.
  treeCoverAt(dir, h, tl, moist, snow, maxFreq) {
    // (on a solved landform the woods go on into the snow, as far as lastTreesAt)
    if (!this.pal.forest || tl >= 0.6 || (snow > 0.28 && !this.landform) || (this.hasLiquid && h < this.seaLevel + (this.landform ? 0 : 1.5))) return 0;
    return this.woodlandCover(dir, tl, moist, maxFreq);
  }

  // The latitude that the warmth of a place goes by (climate-belts.js).
  beltAt(dir) { return beltAt(this.belts, dir); }

  // Height of the snow line here, and of the last trees below it. On a solved
  // landform it comes down to the sea around the poles.
  snowLineAt(y) { return this.pal.snowLine * (1 - 0.65 * smoothstep(0.45, 0.95, y) - (this.landform ? 0.33 * smoothstep(0.88, 0.99, y) : 0)); }

  // Height over the sea of the last trees here, on a solved landform.
  lastTreesAt(dir, moisture) { const lat = this.beltAt(dir); return lastTrees(this.snowLineAt(lat), woodCap(this.belts, this.pal.capLat || 9), lat, moisture); }

  woodlandCover(dir, landT, moisture, maxFreq) {
    if (this.type === 'toxic') return 0;   // ground of bare minerals
    // On a solved landform trees keep off bare rock, crags and tide flats,
    // and climb to a line set by the cold rather than by the palette.
    const g = this.landform ? this.groundAt(dir, maxFreq) : null;
    // whether a valley, a bank or a beach can be told from the land beside it
    const told = g ? frequencyBlend(this.R / 6000, maxFreq) : 1;
    const last = g ? this.lastTreesAt(dir, moisture) : 0;
    const margin = g ? Math.min(lerp(1, (g.shore - 6) / 9, told), (last - g.h) / treeBand(this.pal.snowLine) - 0.5, (moisture - 0.09) / 0.24)
      : Math.min((landT - 0.05) / 0.03, (0.45 - landT) / 0.045, (moisture - 0.14) / 0.075);
    const broad = this.R / 1300, fine = this.R / 240;
    const broadWeight = frequencyBlend(broad, maxFreq), fineWeight = frequencyBlend(fine, maxFreq);
    // One octave of blobs makes groves of one size at one spacing. A slower
    // field both bends the blobs out of round and joins them into woods in
    // one place and thins them to nothing in another.
    const large = this.R / 3600;
    const largeWeight = frequencyBlend(large, maxFreq);
    const drift = largeWeight ? this.nC.noise(dir.y * large + 3, dir.z * large - 11, dir.x * large + 47) * largeWeight : 0;
    const small = fineWeight ? this.nC.noise(dir.z * fine, dir.x * fine - 29, dir.y * fine) * fineWeight : 0;
    const patch = (broadWeight ? this.nD.noise(dir.x * broad + 17 + drift * 1.4, dir.y * broad - drift * 1.1,
      dir.z * broad + drift * 0.9) * broadWeight * 0.56 : 0)
      + drift * 0.34
      + small * 0.18;
    // Whole districts are wooded or open. A field tens of kilometres across
    // and one a few across decide which, so that from high up the country
    // shows woods of every size instead of one blot repeated to the horizon.
    const region = this.R / 24000, wide = this.R / 7200, mid = this.R / 2100;
    const district = this.nC.noise(dir.z * region + 13, dir.x * region - 7, dir.y * region + 29) * 0.45
      + this.nD.noise(dir.y * wide - 5, dir.z * wide + 34.4, dir.x * wide) * 0.45
      + this.nC.noise(dir.x * mid + 9, dir.y * mid, dir.z * mid - 23) * frequencyBlend(mid, maxFreq) * 0.2;
    // The forest belt ends at a line the districts and groves bend, not in a
    // wide belt of half-stocked ground: trees thinning evenly over kilometres
    // are an orchard.
    // its very edge is frayed, tree by tree and clump by clump
    const clumps = this.R / 85, trees = this.R / 36, clumpsWeight = g ? frequencyBlend(clumps, maxFreq) : 0, treesWeight = g ? frequencyBlend(trees, maxFreq) : 0;
    const clump = clumpsWeight ? clumpsWeight * this.nD.noise(dir.y * clumps + 7, dir.z * clumps, dir.x * clumps - 3) : 0;
    const tuft = treesWeight ? treesWeight * this.nC.noise(dir.x * trees, dir.y * trees + 15, dir.z * trees) : 0;
    const fray = 0.36 * clump + 0.20 * tuft;
    const forest = smoothstep(-0.30, 0.22, margin + district * 2.4 + patch * 0.8 + fray);
    const pocket = smoothstep(-0.16, 0.40, patch);
    // Outside the belt trees stand in groves with open grass between, never
    // as an even sprinkle. Dry country has fewer groves, not thinner ones, and
    // single trees strewn over some of its grass and not over the rest.
    const gather = smoothstep(-0.18, 0.30, district) * (0.45 + 0.55 * smoothstep(-0.60, 0.0, moisture));
    const edge = lerp(0.66, 0.02, gather);
    const grove = smoothstep(edge, edge + 0.16, patch + 0.45 * fray);
    const outliers = 0.05 * smoothstep(edge - 0.10, edge, patch);
    const strewn = g ? 0.085 * smoothstep(-0.70, -0.42, moisture) * (1 - smoothstep(0.0, 0.26, moisture)) * smoothstep(-0.30, 0.45, patch + district * 0.6) : 0;
    // A level of detail too coarse to carry the groves carries their share of
    // the ground instead, so the country keeps its tone as it recedes.
    const share = 1 / (1 + Math.exp((edge + 0.08) / 0.16));
    const stands = lerp(share, Math.max(grove, outliers), broadWeight);
    const meadow = (0.004 + Math.max(strewn, 0.76 * stands)) * smoothstep(-0.85, -0.45, moisture);
    let cover = lerp(meadow, 0.77 + 0.23 * pocket, forest);
    // Old trees fall, and take others down with them: a closed wood has openings of one crown and
    // of thirty, no two alike, ragged all round, more of them in one part of it than in the next.
    this.opening = g ? forest * smoothstep(OPENINGS[0], OPENINGS[1], 0.56 * clump + 0.24 * tuft + 0.52 * small) : 0;
    cover *= 1 - OPENED * this.opening;
    if (g) {
      // broken belts of trees along the rivers of dry country
      const belt = smoothstep(18, 60, g.floor) * (1 - smoothstep(90, 200, g.floor + 90 * fray)) * smoothstep(-0.02, 0.29, patch + district * 0.22 + 0.45 * fray);
      // (they cover a twentieth of the land, which is all of them a coarse level can carry)
      cover = lerp(cover, Math.max(cover, 0.76 * lerp(1, belt, told) * smoothstep(-0.62, -0.2, moisture)), lerp(0.055, 1, told));
      // In a marsh they stand in the water: a wood of them where it is one, here and
      // there one elsewhere, and none where it is too deep.
      const swamp = g.marsh > 0 ? told * smoothstep(0.3, 0.7, g.marsh) : 0; if (swamp) cover = lerp(cover, lerp(0.18, 0.96, smoothstep(0.35, 0.65, g.carr)), swamp);
      // Roots hold wet ground to half a right angle. Towards the last trees
      // frost and slides take the steep and the rocky from them sooner.
      const pitch = Math.sqrt(g.gx * g.gx + g.gy * g.gy + g.gz * g.gz), upper = smoothstep(0.34, 0.62, g.h / this.snowLineAt(this.beltAt(dir)));
      const holds = lerp(0.98, 0.72, upper), over = (g.h - last) / treeBand(this.pal.snowLine) - district;
      // (the last of them stand in clumps with open ground between)
      cover *= gladesAt(over, 0.50 * clump + 0.30 * tuft + 0.45 * small, clumpsWeight) * (1 - told * slidesAt(over, g.crease, pitch));
      const dry = swamp < 1 ? smoothstep(3, 14, g.shore) * smoothstep(0.1, 0.9, g.h) * treesBeside(g.river, g.rel, told * smoothstep(0.1, 0.6, g.carr)) : 0;
      if (g.fell > 0) cover *= 1 - smoothstep(0.42, 0.7, g.fell);   // nothing roots on the wall of a fall
      return cover * lerp(smoothstep(-20, 14, g.h), swamp ? lerp(dry, smoothstep(-WADES[0], -WADES[1], g.rel), swamp) : dry, told) * (1 - upper * smoothstep(0.45, 0.95, g.rock)) * (1 - smoothstep(holds - 0.10, holds + 0.34, pitch))
        * (1 - smoothstep(-0.4, 0.4, over));
    }
    // Broken belts of trees follow the banks in otherwise open country.
    // Use the same signed relief as the meadow tint and the same patch
    // field as upland groves, leaving gaps along the wettest channel.
    if (this.lowlandAmp && cover < 0.76 && landT < 0.36 && moisture > -0.53) {
      const clump = smoothstep(-0.02, 0.29, patch + district * 0.22);
      if (clump > 0) {
        const bank = this.shelteredBank(dir, landT, maxFreq);
        cover = Math.max(cover, 0.76 * bank * clump * smoothstep(-0.53, -0.16, moisture));
      }
    }
    return cover * (1 - smoothstep(0.46, 0.60, landT));
  }

  shelteredBank(dir, landT, maxFreq) {
    if (!this.lowlandAmp || landT <= 0.055 || landT >= 0.36) return 0;
    const hollow = -this.lowlandShape(dir, maxFreq);
    return smoothstep(0.055, 0.12, landT) * (1 - smoothstep(0.24, 0.36, landT))
      * smoothstep(0.20, 0.63, hollow) * (1 - smoothstep(0.82, 1.10, hollow));
  }

  // How far a wood is rainforest: 0 in the temperate woods, 1 in the hot, wet
  // lowlands of the low latitudes. It says nothing of whether trees stand
  // there: that is woodlandCover's. The belt's edge wanders with the planet's
  // own noise, and the forest thins out of it upslope and into drier country.
  rainforestAt(dir, h, sampledMoisture) {
    if (this.type !== 'lush' && this.type !== 'ocean') return 0;
    // the belt's wandering edge never reaches this far: spare the noise
    if (this.beltAt(dir) > 0.38 || this.landT(h) >= 0.34) return 0;
    const lat = this.beltAt(dir) + this.nD.noise(dir.x * 3.1 + 40, dir.y * 3.1 - 8, dir.z * 3.1 + 17) * 0.07;
    const warm = 1 - smoothstep(0.2, 0.3, lat);
    if (warm <= 0) return 0;
    const moist = sampledMoisture ?? this.landMoisture(dir);
    return warm * smoothstep(0.2, 0.3, moist) * (1 - smoothstep(0.24, 0.34, this.landT(h)));
  }

  biomeAt(dir, h, sampledMoisture) {
    if (this.liquid === 'lava') return this.activeMelt(dir, h) ? 'ember' : 'ash';
    if ((this.type === 'lush' || this.type === 'ocean') && this.snowWeightAt(dir, h) > 0.28) return 'snow';
    if (this.hasLiquid && h < this.seaLevel + 1.5) return 'shore';
    if (this.landform && this.hasLiquid) {
      // running water, and the gravel a river of some size leaves beside it
      const g = this.groundAt(dir);
      if (g.river < -1) return 'stream';
      if (g.river < 60 && g.rel < floodLine(g.river)) return 'shore';
    }
    switch (this.type) {
      case 'lush': case 'ocean': {
        const tl = this.landT(h);
        if (tl > 0.6) return 'rock';                 // olive-brown high country: bare
        const moist = sampledMoisture ?? this.landMoisture(dir);
        if (tl > 0.45) return moist > 0.25 ? 'grass' : 'rock';
        // forests only where the palette actually darkens green
        if (moist > 0.14 && tl > 0.05) return 'forest';
        if (this.landform && moist < -0.52) return 'sand';   // where the soil lies bare
        return moist > -0.12 ? 'grass' : 'dryland';  // tan zones get dry tufts
      }
      case 'desert': {
        const tl = h + this.contAmp * 0.85;
        return tl > this.hAmp * 1.1 ? 'rock' : 'sand';
      }
      case 'ice': return this.soilAt(dir, this.fullMaxFreq).rock > 0.4 ? 'rock' : 'ice';
      case 'barren': return 'regolith';
      case 'toxic': return this.groundAt(dir).steep > 0.12 ? 'rock' : 'regolith';
      case 'exotic': return 'weird';
    }
    return 'rock';
  }

  activeMelt(dir, h) {
    return this.liquid === 'lava' && this.meltAt(dir, h) > .27;
  }

  meltAt(dir, h) {
    if (this.bare) return this.soilAt(dir, this.fullMaxFreq).second;
    const coast = 1 - smoothstep(this.seaLevel + 2, this.seaLevel + this.hAmp*.19, h);
    if (!this.crust) return coast*coast;
    const { x, y, z } = dir;
    let active = 0;
    for (const vent of this.crust.vents) {
      const q = 1 - (x*vent.x+y*vent.y+z*vent.z);
      if (q >= vent.extent) continue;
      const r = Math.sqrt(Math.max(0, q)/vent.extent);
      const f = 1/Math.sqrt(vent.extent);
      // Sample primarily along the azimuth. Branches spread downslope
      // from the active rim instead of drawing loops across the apron.
      const a = f * 2.45 / (.145 + r);
      const warp = this.nB.noise(x*f*8, y*f*8, z*f*8);
      const joint = this.nA.noise((x-vent.x)*a, (y-vent.y)*a, (z-vent.z)*a) + .17*warp;
      const fissure = 1 - smoothstep(.012, .123, Math.abs(joint));
      const rim = 1 - smoothstep(.012, .056, Math.abs(r - .109 + .018*warp));
      const pool = .48*(1-smoothstep(.06, .14, r));
      active = Math.max(active, (1-vent.age)**2 * Math.max(pool, rim,
        fissure*smoothstep(.05, .13, r)*(1-smoothstep(.18, .93, r))));
    }
    return Math.max(coast*coast, active);
  }

  mineralBeds(dir, h, moist, maxFreq) {
    const f = this.R/16000;
    const dip = this.nC.noise(dir.x*f, dir.y*f + 18, dir.z*f) * frequencyBlend(f, maxFreq);
    const slope = h - .019*this.R*(.2*dir.x - .41*dir.y + .32*dir.z) + 52*dip;
    const angle = slope*.038 + 2*moist;
    const small = frequencyBlend(this.R/360, maxFreq);
    return .5 + .32*Math.sin(angle) + .18*small*Math.sin(3.21*angle + .84*dip);
  }

  sandSupply(dir, h) {
    const f = this.R/48000;
    const drift = this.nA.noise(dir.x*f + 9.1, dir.y*f, dir.z*f);
    const source = this.nC.noise(dir.x * 9, dir.y * 9, dir.z * 9);
    const sheltered = 1 - smoothstep(.19, .56, h/this.hAmp);
    return sheltered*smoothstep(-.64, .29, drift - .58*source - .66*this.crust.rain);
  }

  mineralBloom(dir, h, maxFreq) {
    const { x, y, z } = dir;
    const b = this.nD.billow(x - 17, y + 5, z, 5.5, 3, 0.5, 2.1, maxFreq);
    const growth = smoothstep(.18, .5, b)*.7;
    // (on a world without rivers, by the shores of its salt pans)
    if (this.bare) return Math.min(.9, growth + .55*(this.soilAt(dir, maxFreq).shore ?? 0));
    if (!this.crust || !this.hasLiquid) return growth;
    const fringe = 1 - smoothstep(25, .043*this.hAmp, Math.abs(h - this.seaLevel));
    const brine = this.drainage ? channelAt(this, dir).valley : 0;
    return Math.min(.9, .74*growth + .45*fringe + .47*brine);
  }

  // Low-frequency tint masks baked per-vertex (they're smooth, so vertex
  // resolution is fine): x=forest tint, y=blotch, z=stripe phase (sward depth
  // on temperate worlds), w=woodland
  // occupancy on living worlds or ember/crevasse/strata on other worlds.
  extrasAt(dir, h, maxFreq, out, material = null) {
    out.set(0, 0, 0, 0);
    if (this.bare) {
      const g = this.soilAt(dir, maxFreq);
      return out.set(g.first, g.second, 0.5 * g.light, packed(g));
    }
    if (this.type === 'barren') {
      // Only borders recovered from a height-only cache need a second visit.
      if (!material) {
        material = _impact;
        this.impactRelief(dir.x, dir.y, dir.z, maxFreq, 0, material);
      }
      out.x = material.fill;
      out.y = regolithCover(this, dir, material.ejecta, maxFreq);
      out.z = material.ejecta;
      out.w = material.floor;
      return out;
    }
    const p = this.pal;
    if (this.hasLiquid && h < this.seaLevel && this.liquid !== 'lava') return out;
    const x = dir.x, y = dir.y, z = dir.z;
    const tl = this.landT(h);

    let moist;
    if (p.forest && tl < 0.6) {
      moist = this.landMoisture(dir, maxFreq);
      out.x = smoothstep(0.05, 0.3, moist) * smoothstep(0.04, 0.1, tl)
        * (1 - smoothstep(0.4, 0.55, tl)) * 0.85;
      const snow = this.snowWeightAt(dir, h);
      if (snow > 0.28) out.x = 0;
      out.w = this.treeCoverAt(dir, h, tl, moist, snow, maxFreq);
    }
    if (p.blotch) {
      out.y = this.mineralBloom(dir, h, maxFreq);
    } else if (this.type === 'lush' || this.type === 'ocean') {
      // a temperate world has no blotches: the slot says how far the ground
      // is rainforest floor, for the ground shader
      // The three climate octaves are fully admitted above 2 * 2.4 * 2.15².
      // Keep rainforestAt's fixed cutoff when sampling a coarser orbital mesh.
      out.y = this.rainforestAt(dir, h, maxFreq >= 23 ? moist : undefined);
    }
    if (p.stripes) {
      const d = x * this.stripeAxis.x + y * this.stripeAxis.y + z * this.stripeAxis.z;
      out.z = Math.sin(d * this.stripeFreq + this.nA.noise(x * 4, y * 4, z * 4) * 1.9) * 0.5 + 0.5;
    } else if (this.type === 'lush' || this.type === 'ocean') {
      // a temperate world has no stripes: the slot carries the depth of its grass
      out.z = this.rainSward(this.swardDepth(dir, maxFreq), out.y, underTrees(out.w));
    }
    if (this.liquid === 'lava') {
      out.w = this.meltAt(dir, h);
    } else if (p.crevasse) {
      out.w = this.iceFraction ? this.iceSeam(dir, maxFreq) * (.33 + .33*this.fracturing) :
        smoothstep(0.52, 0.8, this.nB.ridged(x, y, z, 11, 3, 0.55, 2.1, maxFreq)) * 0.6;
    } else if (p.strata) {
      moist ??= this.landMoisture(dir, maxFreq);
      out.z = this.crust ? this.sandSupply(dir, h) : .5;
      out.w = this.mineralBeds(dir, h, moist, maxFreq);
    }
    return out;
  }

  // How deep the grass stands: 0 is cropped turf, 0.5 an ordinary meadow, 1 a
  // prairie to the waist. Tall-grass country and short are districts a few
  // kilometres across; inside one the sward still rises and falls every few
  // tens of metres. The grass field plants by it and the ground is toned by it.
  swardDepth(dir, maxFreq = this.fullMaxFreq) {
    const region = this.R / 2600, patch = this.R / 170, fine = this.R / 41;
    // Skip detail outside the vertex Nyquist band. Octaves are ordered,
    // so the remaining terms have zero weight as soon as one drops out.
    if (maxFreq <= region) return 0.5;
    let d = this.nD.noise(dir.x * region + 71, dir.y * region - 19, dir.z * region + 5) * 0.42 * frequencyBlend(region, maxFreq);
    if (maxFreq > patch) d += this.nC.noise(dir.z * patch - 33, dir.x * patch + 8, dir.y * patch + 61) * 0.3 * frequencyBlend(patch, maxFreq);
    if (maxFreq > fine) d += this.nD.noise(dir.y * fine + 3, dir.z * fine + 90, dir.x * fine - 47) * 0.13 * frequencyBlend(fine, maxFreq);
    return clamp(0.5 + d, 0, 1);
  }

  // Nothing goes to seed and pales in a rainforest: its grass stays green, and short
  // under its trees (underTrees: 1 there, 0 in a clearing, where it stands to the waist).
  rainSward(depth, rain, beneath = 1) {
    return depth - rain * (0.9 + 0.1 * beneath) * Math.max(0, depth - 0.56 + 0.14 * beneath);
  }

  // Only terrain tiles need the material palette. Water, plant and rock
  // workers keep their existing height-only snapshot and climate inputs.
  createGridSnapshot() {
    const snapshot = this.createTerrainSnapshot();
    if (!this.pal) return snapshot;
    const { snowLine, capLat, snow, forest, blotch, stripes, crevasse, strata } = this.pal;
    const axis = this.stripeAxis;
    snapshot.material = {
      type: this.type, liquid: this.liquid, landTCurve: this.landTCurve,
      palU: { t0: this.palU.t0 },
      pal: { snowLine, capLat, snow: !!snow, forest: !!forest, blotch: !!blotch,
        stripes: !!stripes, crevasse: !!crevasse, strata: !!strata },
      stripeFreq: this.stripeFreq,
      stripeAxis: axis ? { x: axis.x, y: axis.y, z: axis.z } : null,
    };
    return snapshot;
  }

  createTerrainSnapshot() {
    return { version: 1,
      landform: this.landform?.map ?? null,
      bare: this.bare?.spec ?? null,
      drainage: this.drainage ? structuredClone(this.drainage) : null,
      coastalDrainage: this.coastalDrainage ? structuredClone(this.coastalDrainage) : null,
      reliefChart: this.reliefChart ? structuredClone(this.reliefChart) : null,
      parameters: Object.fromEntries(PARAMETERS.map(key => [key, key === 'crust' ? structuredClone(this[key]) : this[key]])),
      duneAxis: this.duneAxis ? { x: this.duneAxis.x, y: this.duneAxis.y, z: this.duneAxis.z } : null,
      tuning: { bathymetryScale: this.tuning?.bathymetryScale },
      noise: Object.fromEntries(NOISE_FIELDS.map(key => [key, this[key] ? {
        perm: this[key].perm.slice(), permMod12: this[key].permMod12.slice(),
      } : null])),
    };
  }

  // The erosion solve belongs to a physical patch, including the ridge it
  // was cut into. Express the source field in its original tangent plane.
  // Only the blending apron outside the chart evaluates both terrains.
  attachSurveyFrame(radius) {
    const ratio = this.R / radius;
    const chart = this.reliefChart;
    chart.sourceRadius = radius;
    chart.scale *= ratio;
    chart.minDot = 1 - (1 - chart.minDot) / (ratio * ratio);
    this.restoreSurveyFrame();
  }

  restoreSurveyFrame() {
    const chart = this.reliefChart;
    const radius = chart.sourceRadius;
    const ratio = this.R / radius;
    const field = new TerrainHeightField();
    for (const key of PARAMETERS) field[key] = this[key];
    for (const key of NOISE_FIELDS) field[key] = this[key];
    field.tuning = this.tuning;
    field.R = radius;
    // Keep the measured alpine and tidal beds in their original frame.
    field.crust = null;
    if (this.crust?.living) field.lowlandAmp /= 1.36;
    field.seaRadius = radius + this.seaLevel;
    field.fullMaxFreq /= ratio;
    // At the survey radius the three short wavelength limits in Planet
    // have already saturated. The mountain range limit saturates later.
    for (const key of ['ridgeFreq', 'hillFreq', 'roughFreq', 'microFreq']) field[key] /= ratio;
    field.rangeFreq *= Math.min(this.R * .2, 260000) / (Math.min(radius * .2, 260000) * ratio);
    field.reliefChart = { ...chart, scale: chart.scale / ratio,
      minDot: 1 - (1 - chart.minDot) * ratio * ratio };
    const cornerKm = chart.size * this.R / (Math.SQRT2 * chart.scale * 1000);
    const apron = Math.ceil(cornerKm) * 1000 / this.R;
    this.surveyFrame = { field, ratio, inner: 1 / Math.hypot(1, apron), outer: 1 / Math.hypot(1, 2 * apron),
      dir: { x: 0, y: 0, z: 0 }, material: {}, localBed: {}, globalBed: {} };
    if (this.coastalDrainage) this.attachCoastalFrame();
  }

  attachCoastalFrame() {
    const source = this.surveyFrame.field;
    const basin = this.coastalDrainage;
    const span = 42000;
    source.coastalDrainage = { ...basin, minDot: 1 / Math.hypot(1, span / source.R) };
    basin.minDot = 1 / Math.hypot(1, span / this.R);
    this.coastalFrame = { ...this.surveyFrame, inner: basin.minDot, outer: 1 / Math.hypot(1, 2 * span / this.R) };
  }

  static fromSnapshot(snapshot) {
    if (snapshot.version !== 1) throw new Error('Unsupported terrain snapshot');
    const field = new TerrainHeightField();
    if (snapshot.material) Object.assign(field, structuredClone(snapshot.material));
    if (snapshot.landform) field.attachLandform(snapshot.landform);
    if (snapshot.bare) field.attachBare(snapshot.bare);
    if (snapshot.drainage) field.drainage = structuredClone(snapshot.drainage);
    if (snapshot.coastalDrainage) field.coastalDrainage = structuredClone(snapshot.coastalDrainage);
    if (snapshot.reliefChart) field.reliefChart = structuredClone(snapshot.reliefChart);
    for (const key of PARAMETERS) {
      if (key in snapshot.parameters) field[key] = snapshot.parameters[key];
    }
    if (field.crust) field.crust = structuredClone(field.crust);
    field.duneAxis = snapshot.duneAxis ? { ...snapshot.duneAxis } : null;
    field.tuning = { ...snapshot.tuning };
    for (const key of NOISE_FIELDS) {
      const noise = snapshot.noise[key];
      if (!noise) { field[key] = null; continue; }
      if (!(noise.perm instanceof Uint8Array) || noise.perm.length !== 512
        || !(noise.permMod12 instanceof Uint8Array) || noise.permMod12.length !== 512)
        throw new Error('Invalid terrain permutation snapshot');
      field[key] = Object.assign(Object.create(TerrainSimplex.prototype), {
        perm: noise.perm.slice(), permMod12: noise.permMod12.slice(),
      });
    }
    if (field.reliefChart?.sourceRadius) field.restoreSurveyFrame();
    return field;
  }

  // Terrain v2 (2026-11). The world is described in physical wavelengths so a
  // 1,200 km planet and a 60 km moon both get mountains a few tens of
  // kilometres across, hills a few kilometres across and ground relief down
  // to metres. v1 placed every feature on unit-sphere frequencies whose finest
  // octave was about a kilometre long: the land was one uniformly lumpy sheet
  // with nothing below that scale and no contrast between plains and ranges.
  //
  //   continents  warped fBm, unchanged, so coastlines keep their layout
  //   hypsometry  land above the datum rises gently (coastal plains, interior
  //               lowlands); basins and ocean floors keep their depth
  //   ranges      ridged multifractal with slope-damped octaves, confined to
  //               belts: sharp crests, smooth carved flanks
  //   hills       slope-damped fBm everywhere, calmer on the plains
  //   roughness   outcrops, knolls and gullies; micro relief underfoot
  //
  // Every octave fades in through frequencyBlend, so a coarse LOD is the same
  // world with the short wavelengths missing.
  height(dir, maxFreq = 1e9, material = null) {
    if (this.bare) {
      const g = this.soilAt(dir, maxFreq);
      // stones lie about where the ground was broken lately
      if (material) { material.lowland = material.floor = 0; material.ejecta = g.second; }
      return g.h;
    }
    if (this.landform) {
      const g = this.groundAt(dir, maxFreq);
      if (material) material.lowland = TerrainHeightField.lie(g);
      return g.h;
    }
    let frame = this.surveyFrame;
    if (frame) {
      let up = this.reliefChart.up;
      let pole = dir.x * up[0] + dir.y * up[1] + dir.z * up[2];
      if (pole <= frame.outer && this.coastalFrame) {
        frame = this.coastalFrame;
        up = this.coastalDrainage.up;
        pole = dir.x * up[0] + dir.y * up[1] + dir.z * up[2];
      }
      if (pole > frame.outer) {
        const q = frame.dir, ratio = frame.ratio, shift = pole * (1 - ratio);
        q.x = dir.x * ratio + shift * up[0];
        q.y = dir.y * ratio + shift * up[1];
        q.z = dir.z * ratio + shift * up[2];
        const inv = 1 / Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z);
        q.x *= inv; q.y *= inv; q.z *= inv;
        if (pole >= frame.inner) return frame.field.baseHeight(q, maxFreq / ratio, material);
        const local = frame.field.baseHeight(q, maxFreq / ratio, material, frame.localBed);
        const blend = smoothstep(frame.outer, frame.inner, pole);
        const global = this.baseHeight(dir, maxFreq, material && frame.material, frame.globalBed);
        // A dry hill on one side of the blend can be underwater in the
        // combined field. Respect the final shore before adding land detail.
        const bed = lerp(frame.globalBed.height, frame.localBed.height, blend);
        const bank = bed - Math.max(this.landDatum, this.seaLevel);
        const dry = smoothstep(100, 100.001 + 400 * blend * (1 - blend), bank);
        if (material) material.lowland = dry * lerp(frame.material.lowland, material.lowland, blend);
        return lerp(bed, lerp(global, local, blend), dry);
      }
    }
    return this.baseHeight(dir, maxFreq, material);
  }

  baseHeight(dir, maxFreq, material, bed = null) {
    const x = dir.x, y = dir.y, z = dir.z;

    // provinces: a very low-frequency field that decides the character of
    // each region (rugged belt vs calm plains). Constant across LODs.
    const reg = this.nD.fbm(x + 53.1, y - 17.7, z + 29.3, this.regFreq, 2, 0.5, 2.1, maxFreq);
    const belt = smoothstep(-0.32 + this.beltBias, 0.34 + this.beltBias, reg);

    // continents are sampled through a warped domain — kills the uniform
    // "simplex blob" look and gives coastlines real character
    const wf = this.warpFreq, wa = this.warpAmp;
    const ax = x + this.nB.noise(x * wf + 31.4, y * wf, z * wf) * wa;
    const ay = y + this.nB.noise(x * wf, y * wf + 47.2, z * wf) * wa;
    const az = z + this.nB.noise(x * wf, y * wf, z * wf + 71.7) * wa;
    // The sea/land decision is amplified by the steep shelf below the
    // datum. Keep the same continental outline at shared orbital vertices
    // before applying the LOD filter to hills, crags and local erosion.
    const coastFreq = this.hasLiquid ? Math.max(maxFreq, Math.min(this.fullMaxFreq, this.contFreq * 32)) : maxFreq;
    let c = this.nA.fbm(ax, ay, az, this.contFreq, 4, 0.52, 2.05, coastFreq);
    if (this.hasLiquid) {
      // The four continental octaves stop near 70 km. Carry the same spectrum
      // down to a few hundred metres so shores are bays, headlands and islets
      // rather than the smooth outline of the last octave.
      c += this.bandFbm(this.nA, ax + 5.3, ay - 2.1, az + 8.7,
        this.contFreq * 17.6, 9, 0.5, 2.03, coastFreq) * 0.075;
    } else {
      // Dry worlds have no marine shoreline; keep mid-scale basin undulation
      // smooth and band-limited so dry basins never form jagged sawtooth shelves.
      c += this.bandFbm(this.nA, ax + 5.3, ay - 2.1, az + 8.7,
        this.contFreq * 12.0, 5, 0.45, 2.0, maxFreq * 0.5) * 0.03;
    }

    // hypsometry: real continents sit low. Above the datum the continental
    // swell is compressed into plains; below it wet worlds drop off into a
    // marine shoreface shelf, while dry worlds use a smooth C1 basin curve.
    const raw = c * this.contAmp;
    const above = raw - this.landDatum;
    let h;
    if (this.hasLiquid) {
      h = above > 0
        ? this.landDatum + above * (this.landRise + 0.10 * smoothstep(0, this.contAmp * 0.7, above))
        // the shoreface drops off about twice as fast for the first few hundred
        // metres: a shelf, not a turquoise apron kilometres wide around every coast
        : raw - this.contAmp * 0.07 * (1 - Math.exp(above / (this.contAmp * 0.06)));
    } else {
      const basinBlend = smoothstep(-this.contAmp * 0.35, this.contAmp * 0.35, above);
      h = this.landDatum + above * lerp(0.32, this.landRise + 0.12, basinBlend);
    }
    // detail thins out under deep water: sea floors are smooth sediment
    const dry = this.hasLiquid
      ? smoothstep(-0.05 * this.contAmp, 0.012 * this.contAmp, above)
      : 1;

    // mountain belts: ranges are long ridged bands inside the rugged
    // provinces, not a mask that covers every interior
    const foothills = smoothstep(this.mountMaskLo - 0.1, this.mountMaskHi, c);
    const shapeField = this._deformation;
    if (this.crust) {
      deform(this, x, y, z, above, maxFreq, shapeField);
      h += shapeField.rise;
    }
    // Both consumers of the provincial ridge are exactly zero in basins.
    let mMask = 0, apron = 0;
    if (foothills > 0) {
      const range = this.nD.ridged(x - 23.7, y + 8.1, z + 41.9, this.rangeFreq, 3, 0.5, 2.1, maxFreq, 0.1);
      const province = range * 0.62 + belt * 0.38;
      mMask = foothills * smoothstep(this.rangeBias, this.rangeBias + 0.34, province);
      apron = foothills * smoothstep(this.rangeBias-0.18, this.rangeBias+0.15, province);
    }

    if (this.crust) {
      // The old gate multiplied three masks. It left most interiors without
      // any range and concentrated spires in a few extremely steep pockets.
      const joint = (.67 * shapeField.fold + .34 * shapeField.scarp) * this.crust.compress;
      mMask = Math.min(.86, .65 * mMask + joint * (1 - .52 * mMask));
      apron = Math.max(apron, shapeField.fold, shapeField.scarp);
    }
    let ridge = 0, missing = 0;
    if (mMask > 0.002) {
      ridge = this.ridgedEroded(x, y, z, maxFreq, _ridge);
      missing = _ridge.missing;
      h += (ridge * 0.86 + 0.14 * mMask) * this.ridgeAmp * mMask;
    }

    // hills: slope-damped fBm. Strong in the foothills and rugged provinces,
    // a low swell on the calm plains
    const hilliness = (0.36 + 0.64 * Math.max(mMask, belt * 0.55, apron * 0.85))
      * (1 - this.plainsCalm * 0.5 * (1 - belt)) * (0.25 + 0.75 * dry);
    h += this.hillsEroded(x, y, z, maxFreq) * this.hillAmp * hilliness;

    if (!this.hasLiquid && this.plateauAmt > 0) {
      h = this.applyPlateau(x, y, z, h, mMask, maxFreq);
    }

    // ground roughness: outcrops and gullies on steep country, soft
    // undulation elsewhere; then the relief you feel on foot
    if (maxFreq > this.roughFreq) {
      const rugged = 0.3 + 0.7 * mMask;
      h += this.bandFbm(this.nB, x + 3.1, y + 7.7, z - 1.3, this.roughFreq, 6, 0.52, 2.17, maxFreq)
        * this.roughAmp * rugged * (0.2 + 0.8 * dry);
      if (maxFreq > this.microFreq) {
        h += this.bandFbm(this.nC, x - 9.2, y + 0.6, z + 4.4, this.microFreq, 4, 0.5, 2.2, maxFreq)
          * this.microAmp * (0.7 + 0.3 * rugged) * (0.3 + 0.7 * dry);
      }
    }

    if (this.hasLiquid && this.plateauAmt > 0) {
      h = this.applyPlateau(x, y, z, h, mMask, maxFreq);
    }

    if (mMask > 0.002) h = erodedFlank(this, dir, h, maxFreq, mMask-0.002, _ridge);

    const sand = this.duneAmp > 0 && this.crust ? this.sandSupply(dir, h) : 0;
    if (this.craterAmp > 0 || (material && this.type === 'barren')) {
      const scar = this.impactRelief(x, y, z, maxFreq, h, this.type === 'barren' ? material : null,
        this.crust ? shapeField.flow : 0);
      // Small craters are buried by a migrating sand sheet. Preserve
      // escarpments and deep basins that still stand above its thickness.
      const depth = this.duneAmp * sand * 3.2;
      h = sand > 0 ? scar - (scar - h) * sand * depth / (depth + Math.abs(scar - h)) : scar;
    }
    if (this.iceFraction) {
      const pack = this.nA.noise(x * 3.2 + 23, y * 3.2, z * 3.2);
      const burial = this.iceFraction * smoothstep(-.64, .48, pack);
      const floor = this.landDatum + this.hAmp * (.045 * pack - .028);
      h += burial * .79 * (floor - h) * (1 - smoothstep(floor, floor + this.hAmp * .24, h));
      const seam = this.iceSeam(dir, maxFreq);
      h += this.hAmp * (.028 + this.fracturing * .13) * seam * (1.3 - 1.96 * seam);
    }

    const blobBlend = this.blobAmp > 0 ? frequencyBlend(this.blobFreq, maxFreq) : 0;
    if (blobBlend > 0) {
      const b = this.nD.billow(x + 31, y, z, this.blobFreq, 4, 0.5, 2.1, maxFreq);
      h += Math.max(0, b) * this.blobAmp * blobBlend;
    }

    const duneBlend = this.duneAmp > 0 ? frequencyBlend(this.duneFreq / (this.crust ? 5 : 1.5), maxFreq) : 0;
    if (duneBlend > 0) {
      const wob = this.nC.noise(x * 9, y * 9, z * 9) * 2.5;
      const tdt = (x * this.duneAxis.x + y * this.duneAxis.y + z * this.duneAxis.z) * this.duneFreq + wob;
      const flat = 1 - smoothstep(this.hAmp * 0.25, this.hAmp * 0.6, Math.abs(h));
      if (this.crust) {
        const f = this.duneFreq * .037;
        const drift = this.nA.noise(x*f + 9.1, y*f, z*f);
        // A broad windward ramp and steep lee, split where crosswind
        // bends the crest. Larger fossil dunes carry younger ripples.
        const phase = tdt + 5.7*drift;
        const wave = Math.sin(phase - .68*Math.cos(phase));
        const train = Math.sin(.18*tdt + 2.4*drift);
        const aeolian = .5*wave*(1+.45*train) + .84*train;
        h += aeolian * this.duneAmp * duneBlend * sand;
      } else h += (1 - Math.abs(Math.sin(tdt))) * this.duneAmp * flat * duneBlend;
    }

    const spikeBlend = this.spikeAmp > 0 ? frequencyBlend(this.spikeFreq * 6, maxFreq) : 0;
    if (spikeBlend > 0) {
      const tower = this.spikes(x, y, z, this.spikeFreq, this.spikeAmp);
      if (this.crust) {
        const f = this.spikeFreq * .4;
        const reef = smoothstep(-.49, .43, this.nB.noise(x*f + 18, y*f, z*f));
        h += spikeBlend * (.8*tower + .13*this.spikeAmp*smoothstep(0, .11, tower/this.spikeAmp))
          * (.23 + .95*reef);
        // Resistant crystal fins follow the strike through the foot of
        // the spires. Break at cross joints rather than identical cones.
        const j = this.R / 4200;
        const ribs = frequencyBlend(j*3, maxFreq);
        if (ribs && reef) {
          const wall = Math.abs(this.nA.noise(x*j, y*j + 4, z*j));
          const cut = this.nC.noise(x*j*.39, y*j*.39, z*j*.39);
          const spine = 1 - smoothstep(.036, .38, wall);
          h += Math.min(570, this.spikeAmp*.061)*reef*ribs*spine*smoothstep(-.2,.62,cut);
        }
      } else h += tower * spikeBlend;
    }

    // Runoff routes over the cratered surface, including low impact rims.
    if (this.drainage && this.canyonAmp > 0) h = carveDrainage(this, dir, h, maxFreq);
    if (this.tidalCoast && Math.abs(h - this.landDatum) < 180) {
      // Resistant headlands rise behind a wave-cut bench; intervening soft
      // coast stays open to beaches. Both follow the actual terrain, so the
      // shelf seen offshore, collision surface and dry landing pads agree.
      const elevation = h - this.landDatum;
      const coastBand = 1 - smoothstep(46, 180, Math.abs(elevation));
      const strata = this.bandFbm(this.nC, x + 19, y - 6, z + 14,
        this.R / 7400, 3, 0.48, 2.09, maxFreq);
      const headland = smoothstep(-0.18, 0.34, strata)
        * frequencyBlend(this.R / 7400, maxFreq);
      const bluff = smoothstep(3, 18, elevation) * (21 + 16 * belt);
      const ledge = 0.55 * Math.min(0, -elevation - 2) * smoothstep(-2, 4, elevation);
      h += coastBand * headland * (bluff + Math.max(-7, ledge));
    }

    if (this.coastalDrainage) h = carveCoastalDrainage(this, dir, h, maxFreq);
    if (this.nOceanBasin && this.hasLiquid && h < this.seaLevel) {
      // The curated pelagic world is water-dominated but deliberately not a
      // kilometres-deep featureless bowl. An independent namespace lifts broad
      // continental shelves while leaving rarer basins/trenches, preserving
      // the exact shoreline and the small island fraction selected above.
      const basin = this.nOceanBasin.fbm(
        x + 18.7, y - 41.2, z + 7.9, 1.35, 4, 0.52, 2.08, maxFreq);
      const basinWeight = smoothstep(-0.28, 0.48, basin);
      const baseScale = Number.isFinite(this.tuning.bathymetryScale)
        ? clamp(this.tuning.bathymetryScale, 0.08, 0.7)
        : 0.24;
      const depthScale = lerp(baseScale * 0.55, baseScale * 1.55, basinWeight);
      h = this.seaLevel - (this.seaLevel - h) * depthScale;
    }

    // Keep fine earth relief in the collision field as well as mesh vertices.
    // Resolve only the last few centimetres, clear of the shoreline.
    if ((this.type === 'lush' || this.type === 'ocean') && h > this.seaLevel+1 && maxFreq > this.fullMaxFreq*0.18) {
      h += smoothstep(this.fullMaxFreq*.18, this.fullMaxFreq*.72, maxFreq)
        * smoothstep(1, 4, h-this.seaLevel) * forestRelief(dir.x*this.R, dir.y*this.R, dir.z*this.R, this.intSeed);
    }

    // Apply uplift only after drainage, cratering and shore shaping. A
    // river carved through the belt must keep its original bed, as must
    // the entire tidal shelf. Use the same height for collision and render.
    // Flooded worlds can put their actual coast above the natural datum.
    if (bed) bed.height = h;
    const lowlandBase = Math.max(this.landDatum, this.seaLevel);
    const bank = h - lowlandBase;
    let shape;
    if (this.lowlandAmp && bank > 100 && bank < 1550) {
      // Do not move the shoreline or deepen the existing river bed. Limit
      // downward displacement to part of the available bank height.
      shape = this.lowlandShape(dir, maxFreq);
      const relief = shape * this.lowlandAmp
        * smoothstep(100, 235, bank) * (1 - smoothstep(780, 1550, bank));
      h += relief < 0 ? relief / (1 - relief / (bank - 100)) : relief;
    }
    const elevation = h - this.landDatum;
    if (this.alpineStrength && elevation > this.hAmp * 0.038 && ridge > 0) {
      const relief = this.ridgeAmp * this.alpineStrength * mMask
        * smoothstep(0.038, 0.20, elevation / this.hAmp);
      const crag = smoothstep(.10, .32, elevation / this.ridgeAmp);
      const spurs = this.alpineSpurs(x, y, z, maxFreq, _ridge, crag);
      // Limit incision in lower saddles, including on smaller planets.
      // Missing mass belongs to both the original ridge and its uplift.
      // Below the second harmonic's sampling footprint, the smooth
      // shoulder also carries the unresolved alpine spur silhouette.
      const shoulder = 1 - smoothstep(3, 11, maxFreq / this.ridgeFreq);
      const rise = relief * (0.50 * ridge + _ridge.crest + (0.42 + ridge) * spurs
        + (1.36 + .68 * shoulder) * missing);
      h += rise >= 0 ? rise : rise / (1 - 2 * rise / elevation);
      // Cross-cut exposed divides with a second joint set. Use the same
      // geological coordinates at all resolutions. The wider shoulders
      // stay visible while the narrower gullies resolve between them.
      const high = smoothstep(.31, .62, (h - this.landDatum) / this.ridgeAmp);
      if (high > 0) h += high * relief * this.summitJoints(x, y, z, maxFreq);
    }
    if (this.reliefChart) h = regionalHeight(this.reliefChart, dir, h, maxFreq, this.nC);
    // Builders also need the signed field for shading. Reuse both noise
    // samples, including when a worker computes this vertex ahead of time.
    if (material && this.lowlandAmp) material.lowland = this.lowlandTint(dir, maxFreq, h, shape);
    return h;
  }

  iceSeam(dir, maxFreq) {
    const f = clamp(this.R / 177000, 3, 12);
    const x = dir.x * f, y = dir.y * f, z = dir.z * f;
    const shear = this.nC.noise(x * .64, y * .64 + 14, z * .64);
    const fracture = this.nD.noise(x + .18 * shear, y, z - .12 * shear);
    const joints = this.nB.noise(x * 3, y * 3, z * 3);
    const split = joints * .097 * frequencyBlend(f * 9, maxFreq);
    const gap = Math.abs(fracture + split), width = .052 + .094 * this.fracturing;
    const zone = smoothstep(.015, .57, shear + .63 * joints);
    const splinter = (1 - smoothstep(.05, .26, gap)) * (1 - smoothstep(.01, .12, Math.abs(joints)));
    return zone * Math.max(.75 * splinter * frequencyBlend(f * 17, maxFreq),
      (1 - smoothstep(.001, width, gap)) * frequencyBlend(f * 6, maxFreq));
  }

  lowlandTint(dir, maxFreq, height, shape) {
    const bank = height - Math.max(this.landDatum, this.seaLevel);
    return bank > 0 && bank < 1800 ? shape ?? this.lowlandShape(dir, maxFreq) : 0;
  }

  // Signed weathering on rolling interfluves. An absolute-value contour
  // would turn every zero crossing into a closed ditch seen from orbit.
  // Reserve the deep, damp troughs for actual converging flow paths.
  lowlandShape(dir, maxFreq) {
    if (this.landform) return TerrainHeightField.lie(this.groundAt(dir, maxFreq));
    const f = this.hillFreq * 0.79;
    const coarse = frequencyBlend(f * 1.65, maxFreq);
    if (!coarse) return 0;
    const x = dir.x * f, y = dir.y * f, z = dir.z * f;
    const fold = this.nA.noise(x + 27.1, y - 11.3, z + 6.7);
    const detail = frequencyBlend(f * 5, maxFreq);
    const cut = detail ? this.nD.noise(x * 2.71, y * 2.71 + 19.7, z * 2.71) * detail : 0;
    const fine = frequencyBlend(f * 15, maxFreq);
    const bend = fine ? this.nB.noise(x * 6.8 - 13.1, y * 6.8, z * 6.8 + 41.7) * fine : 0;
    const bank = fold + 0.32*cut;
    const gully = smoothstep(0.13, 0.72, -bank) * smoothstep(-0.2, 0.58, cut + bend*0.25);
    let shape = 0.79*bank + 0.085*bend - 0.41*gully;
    if (this.crust?.living) {
      // Dissect the margins of broad alluvial plains. The shallow old bed
      // and the raised levee beside it follow the same meanders as the
      // riparian cover, even after individual trees become subpixel.
      const distal = this.nC.noise(x*.29 + 7, y*.29, z*.29);
      const neck = bank + .13*bend + .28*distal;
      const sand = smoothstep(-.35, .29, distal + .32*cut);
      const hollow = 1 - smoothstep(.04, .34, Math.abs(neck));
      const lip = smoothstep(.08, .28, neck) * (1 - smoothstep(.28, .54, neck));
      const shelf = smoothstep(-.039, .138, neck + .18);
      shape += sand * (.42*lip - .6*hollow + .74*(shelf-.5));
    }
    if (this.drainage) {
      const flow = channelAt(this, dir);
      shape = shape * (1 - 0.78*flow.valley) - 0.65*flow.valley - 0.38*flow.bed + 0.32*flow.fan;
    }
    return coarse * shape;
  }

  summitJoints(x, y, z, cap) {
    const f = this.ridgeFreq * 14;
    const coarse = frequencyBlend(f * 3, cap);
    if (!coarse) return 0;
    const u = x*f, v = y*f, w = z*f;
    const joint = this.nD.noise(u+40.8, v, w-15.5);
    const fault = this.nB.noise(u*1.83, v*1.83+joint*.28, w*1.83);
    const crest = .36 - Math.sqrt(.0009 + joint*joint);
    const shoulder = smoothstep(.17, .67, .68 - Math.abs(joint));
    const fine = frequencyBlend(f*6, cap);
    const splinter = fine ? this.nC.noise(u*4.3+fault*.3, v*4.3, w*4.3+13.8) : 0;
    // One side drops abruptly into a cirque. Fracture the resistant
    // side down to the last resolvable octave instead of rounding its lip.
    const scarp = smoothstep(-.30,.17,fault) - .5;
    const broken = .35 - Math.abs(splinter);
    return coarse * (.112*crest + .052*scarp*(.4+shoulder))
      + fine * .046*broken*(.52+shoulder);
  }

  // A second divide cuts across the principal range. Only the middle
  // scales follow the primary crest. Each finer divide inherits the
  // shoulders of its parent. Centre the signal to limit LOD height drift.
  alpineSpurs(x, y, z, maxFreq, divide, crag) {
    let f = this.ridgeFreq * 2.45, amp = 0.30, sum = 0, parent = 1, block = 0;
    let dx = 0, dy = 0, dz = 0;
    for (let o = 0; o < 7; o++) {
      const tributary = o % 2 === 1;
      const blend = frequencyBlend(f * (tributary ? 2.5 : 1.65), maxFreq);
      if (blend <= 0) break;
      // Project resistant rock towards the divide. In adjacent weaker
      // beds the same noise forms a stepped scarp crossing the slope.
      const offset = o === 2 ? f * (.14 + (.16 + .24*block)*crag)
        : o === 3 ? f * (.07 + .13*block) : 0;
      const u = x * f + 17.7 - divide.dx * offset;
      const v = y * f + o * 23.1 - divide.dy * offset;
      const w = z * f - 19.5 - divide.dz * offset;
      let n;
      if (tributary) {
        n = this.nA.noise(u - dx, v - dy, w - dz);
      } else {
        n = this.nA.noiseD(u, v, w, _g);
        // Project partway back toward the divide along its tangent-plane
        // gradient. This stretches the next octave down the slope. Regularise
        // flat saddles and reset each pair so the warp never compounds.
        const radial = _g.x * x + _g.y * y + _g.z * z;
        const gx = _g.x - radial * x, gy = _g.y - radial * y, gz = _g.z - radial * z;
        const step = 1.76 * n / (3.4 + gx * gx + gy * gy + gz * gz + 12 * n * n);
        dx = gx * step; dy = gy * step; dz = gz * step;
      }
      // Only a resolved divide should have a narrow crest. Broad folds
      // retain their mass on the approach mesh.
      const distance = Math.sqrt(n * n + (o < 4 ? 0.0014 : 0.003));
      // Organise the first two pairs into broad rock buttresses cut by
      // tributaries. Round the talus at their feet, keeping fine erosion
      // strongest on the shoulders rather than corrugating the valley.
      const shoulder = smoothstep(0.0, 0.58, 0.78 - distance);
      const rib = 0.385 - distance;
      if (o === 0) block = smoothstep(-.50, .50, n);
      let profile = o < 4 ? rib + (shoulder - 0.64) * (tributary ? 0.23 : 0.15) : rib;
      if (o === 2 || o === 3) {
        const scarp = .78 * (smoothstep(-.28, .34, n) - .5);
        profile += (scarp - profile) * (.78 - .58*block);
      }
      // Projected tributaries have a shared head with the primary
      // divide. At their intersections leave a resistant rock horn,
      // with a saddle either side. Keep the low foothill tail subdued.
      if (o === 1 || o === 3) {
        const horn = 1 - smoothstep(.015, .52, distance);
        const ridge = smoothstep(.5, 1.12, parent);
        // Keep the unresolved shoulder on the approach mesh until
        // there are enough samples to separate the saddle from the horn.
        const crest = .18 + (horn - .63) * frequencyBlend(f * 3.8, maxFreq);
        sum += crest * ridge * (o === 1 ? .105 : .039*crag) * blend;
      }
      // Only bare headwalls sustain long projected ribs. Below them
      // retain the two independent divides and the fine broken ground.
      const weight = o === 2 ? .24 + (.56 + .68*block)*crag
        : o === 3 ? .18 + (.37 + .53*block)*crag : 1;
      sum += profile * parent * amp * blend * weight;
      parent = 0.35 + 0.82 * shoulder;
      f *= 2.09;
      amp *= 0.505;
    }
    return sum;
  }

  /**
   * Apply LOD-guarded mesa terracing over continental lowlands while keeping
   * escarpments gentle enough to avoid mesh sawtooth clipping.
   */
  applyPlateau(x, y, z, h, mMask, maxFreq) {
    const pz = smoothstep(0.12, 0.5,
      this.nC.fbm(x - 91.7, y + 33.3, z - 57.9, this.regFreq * 1.4, 2, 0.5, 2.1, maxFreq));
    if (pz <= 0.01) return h;
    const base = this.hasLiquid ? this.seaLevel + 2 : -this.contAmp * 0.4;
    const land = smoothstep(base, base + this.hAmp * 0.12, h);
    if (land <= 0.01) return h;
    const t = h / this.plateauH;
    const f = Math.floor(t);
    // Keep coarse LOD terrace slopes smooth without shifting fine ground meshes
    // vertically relative to fullMaxFreq (where players, grass, and trees sit).
    const rawLodGuard = (1.8 * this.R) / (Math.max(this.plateauH, 1) * Math.max(maxFreq, 1));
    const lodGuard = Math.max(0, rawLodGuard - 0.02);
    const w = Math.min(0.5, (this.hasLiquid ? 0.30 : 0.34) + lodGuard);
    const terraced = (f + smoothstep(0.5 - w, 0.5 + w, t - f)) * this.plateauH;
    const amt = this.hasLiquid
      ? this.plateauAmt
      : Math.min(0.78, this.plateauAmt) * (1 - 0.55 * mMask);
    return lerp(h, terraced, amt * pz * land);
  }

  // fBm whose every octave (the first included) waits for the sampling grid
  // to resolve it. Simplex.fbm always admits its first octave, which is right
  // for continental shapes and wrong for a detail band that starts at 300 m.
  bandFbm(noise, x, y, z, baseFreq, octaves, gain, lacunarity, maxFreq) {
    let sum = 0, amp = 1, norm = 0, f = baseFreq;
    for (let o = 0; o < octaves; o++) {
      if (maxFreq > f) {
        sum += amp * frequencyBlend(f, maxFreq) * noise.noise(x * f, y * f + o * 17.3, z * f);
      }
      norm += amp;
      amp *= gain;
      f *= lacunarity;
    }
    return sum / norm;
  }

  // Ridged multifractal with erosion-style damping (the derivative-noise idea
  // described by Inigo Quilez): each octave is attenuated where the terrain
  // built so far is already steep, so detail collects on crests and spurs
  // while the flanks run smooth into the valleys. Only the tangential part of
  // the gradient counts: the radial part is not a slope on a sphere. Returns
  // roughly [0, 1].
  ridgedEroded(x, y, z, maxFreq, residual) {
    let sum = 0, amp = 0.5, f = this.ridgeFreq, weight = 1;
    let unresolved = 0, remaining = 1;
    // Unwarped ridged noise closes into cell-like loops. Bending the domain
    // with a field a little longer than the ridges pulls them into ranges.
    const wf = f * 0.43, wa = 0.55 / f;
    const wx = this.nC.noise(x * wf + 11.1, y * wf, z * wf) * wa;
    const wy = this.nC.noise(x * wf, y * wf + 27.4, z * wf) * wa;
    const wz = this.nC.noise(x * wf, y * wf, z * wf + 43.9) * wa;
    x += wx; y += wy; z += wz;
    let gx = 0, gy = 0, gz = 0;
    const gain = this.hasLiquid ? 0.48 : 0.44;
    for (let o = 0; o < 11; o++) {
      // (1 - |n|)^2 ridge harmonics carry ~2.8x higher spatial bandwidth than
      // raw simplex octaves; require headroom so coarse meshes never sample sawtooths.
      const blend = o === 0 ? 1 : frequencyBlend(f * 2.8, maxFreq);
      const g2 = gx * gx + gy * gy + gz * gz;
      // Unlike signed noise, every squared ridge adds height. Estimate
      // the missing tail from its parent's weight and slope, fading to
      // the next estimate as the current octave resolves. The mean of a
      // rounded ridge is ~0.43 and each child retains ~70% of its weight.
      if (blend < 1 && this.alpineStrength) {
        unresolved += remaining * (1 - blend) * amp * weight * 0.43
          / ((1 - gain * 0.7) * (1 + 0.15 * g2));
        remaining *= blend;
      }
      if (blend <= 0) break;
      const n = this.nB.noiseD(x * f, y * f - o * 13.7, z * f, _g);
      const an = Math.abs(n), sign = n < 0 ? 1 : -1;
      // Smooth C1 crest rounding over a wide enough band to prevent knife-edge cusps.
      let ridge, slopeK;
      if (an < 0.24) { ridge = 1 - (0.12 + an * an / 0.48); slopeK = an / 0.24; }
      else { ridge = 1 - an; slopeK = 1; }
      // Resolve the narrower main arête only in the alpine uplift term.
      // The unmodified base ridge owns drainage and the coastal contour.
      if (o === 0 && residual) {
        const sharp = an < .15 ? 1 - (.075 + an * an / .30) : 1 - an;
        // Before the narrow cap resolves, conserve its mass with a
        // wider shoulder. Avoid an apparent uplift on final approach.
        const broad = .032 * (1 - smoothstep(.02, .26, an));
        const blend = frequencyBlend(f * 7, maxFreq);
        residual.crest = frequencyBlend(f * 3, maxFreq) * (broad + blend * (sharp - ridge - broad));
      }
      const v = ridge * ridge * weight;
      // Damp octave o using only prior (lower-frequency) amp-weighted gradients
      // so an octave's own sign-flipping crest never cancels prior slope into a needle spike.
      const dk = 2 * ridge * slopeK * sign * weight * blend * (amp * 2);
      const radial = _g.x * x + _g.y * y + _g.z * z;
      if (o === 0 && residual) {
        // A damped step towards the principal crest, in planet units.
        // Regularise near saddles and attenuate it on the valley floor.
        const tx = _g.x - radial * x, ty = _g.y - radial * y, tz = _g.z - radial * z;
        const step = 0.94 * n / (f * (2.5 + tx * tx + ty * ty + tz * tz + 9 * n * n));
        residual.dx = tx * step;
        residual.dy = ty * step;
        residual.dz = tz * step;
      }
      gx += (_g.x - radial * x) * dk;
      gy += (_g.y - radial * y) * dk;
      gz += (_g.z - radial * z) * dk;
      weight = Math.min(1, Math.max(0, v * 2));
      sum += v * amp * blend * (o === 0 ? 1 : 1 / (1 + 0.15 * g2));
      amp *= gain;
      f *= 2.07;
    }
    if (residual) residual.missing = unresolved / ORIG_RIDGE_NORM
      * (1 - smoothstep(this.fullMaxFreq * 0.5, this.fullMaxFreq, maxFreq));
    return sum / ORIG_RIDGE_NORM;
  }

  // Slope-damped fBm for hill country, roughly [-1, 1].
  hillsEroded(x, y, z, maxFreq) {
    let sum = 0, amp = 1, f = this.hillFreq;
    let gx = 0, gy = 0, gz = 0;
    for (let o = 0; o < 7; o++) {
      const blend = frequencyBlend(f, maxFreq);
      if (blend <= 0) break;
      const n = this.nC.noiseD(x * f, y * f + o * 19.19, z * f, _g);
      const radial = _g.x * x + _g.y * y + _g.z * z;
      gx += (_g.x - radial * x) * blend;
      gy += (_g.y - radial * y) * blend;
      gz += (_g.z - radial * z) * blend;
      sum += amp * blend * n / (1 + 0.55 * (gx * gx + gy * gy + gz * gz));
      amp *= 0.5;
      f *= 2.13;
    }
    // Keep the full seven-octave normalisation even on filtered grids.
    return sum / (127 / 64);
  }

  // Evaluate the material at exactly the same band limits as the geometry.
  // Keep the addition to h in lane order, even when only collision is requested.
  impactRelief(x, y, z, maxFreq, h, material, flow = 0) {
    if (material) material.fill = material.ejecta = material.floor = 0;
    if (!(this.craterAmp > 0)) return h;
    if (this.type === 'barren' || this.iceFraction || this.crust && !this.crust.living) {
      this.impacts ??= new ImpactTerrain();
      return this.impacts.sample(this, x, y, z, maxFreq, h, material, flow);
    }
    const f = this.craterFreq, amp = this.craterAmp;
    const main = frequencyBlend(f * 6, maxFreq);
    if (main > 0) h += this.craters(x, y, z, f, amp, 0) * main;
    const detail = frequencyBlend(f * 28, maxFreq);
    if (detail > 0) h += this.craters(x, y, z, f * 4.7, amp * 0.22, 1) * detail;
    return h;
  }

  craters(x, y, z, freq, amp, lane) {
    x *= freq; y *= freq; z *= freq;
    const cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
    const seed = this.intSeed + lane * 7919;
    const { sites, end } = this._craterField.neighbourhood(cx, cy, cz, seed, lane);
    let sum = 0;
    // Add all intersecting supports. Nearest-site selection cuts cliffs at
    // bisectors. The largest support is < 0.67, so one neighbour per axis suffices.
    for (let i = 0; i < end; i += 8) {
      const px = x - sites[i] - sites[i+1];
      const py = y - sites[i+2] - sites[i+3];
      const pz = z - sites[i+4] - sites[i+5];
      const radius = sites[i+6], weight = sites[i+7];
      const distanceSquared = px * px + py * py + pz * pz;
      if (distanceSquared >= radius * radius * 2.56) continue;
      const t = Math.sqrt(distanceSquared) / radius;
      sum += amp * weight * (t < 1
        ? -1 + 1.35 * smoothstep(0, 1, t)
        : 0.35 * (1 - smoothstep(1, 1.6, t)));
    }
    return sum;
  }

  /**
   * Evaluate compact radial spires over a 3x3x3 hash lattice so adjacent sites
   * sum smoothly without Voronoi bisector cliffs.
   */
  spikes(x, y, z, freq, amp) {
    const sx = x * freq, sy = y * freq, sz = z * freq;
    const cx = Math.floor(sx), cy = Math.floor(sy), cz = Math.floor(sz);
    const seed = (this.intSeed ^ 0x51ce) | 0;
    let sum = 0;
    // Sum compact radial spires over the 27-cell neighbourhood instead of
    // switching on the nearest Voronoi cell (which cut vertical cliffs along
    // straight Voronoi bisectors wherever two sites had different hashes).
    // Max support radius is 1 / 1.45 ≈ 0.69 < 1, so 3x3x3 visits every active site.
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ix = cx + dx, iy = cy + dy, iz = cz + dz;
          const hash = hash3i(ix, iy, iz, seed);
          if ((hash & 7) >= 3) continue;
          const px = sx - (ix + hashFloat(hash, 0));
          const py = sy - (iy + hashFloat(hash, 1));
          const pz = sz - (iz + hashFloat(hash, 2));
          const d2 = px * px + py * py + pz * pz;
          if (d2 >= 0.4756) continue;
          const sp = 1 - Math.sqrt(d2) * 1.45;
          if (sp > 0) sum += sp * sp * sp * (0.4 + (hash % 97) / 97 * 0.6);
        }
      }
    }
    return sum * amp;
  }

}
