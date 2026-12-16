// Exact, renderer-independent terrain authority. Snapshot copies own their
// parameters and permutations; reconstruction consumes no RNG or renderer state.
import { clamp, frequencyBlend, lerp, smoothstep } from './noise.js';
import { hash3i, hashFloat } from './rng.js';
import { TerrainSimplex } from './terrain-noise.js';
import { TerrainCraterField } from './terrain-crater-field.js';
import { carveCoastalDrainage } from './coastal-drainage.js';
import { regionalHeight } from './regional-relief.js';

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
const _ridge = { missing: 0, dx: 0, dy: 0, dz: 0 };
const ORIG_RIDGE_NORM = 0.5 * (1 - Math.pow(0.56, 11)) / 0.44;

const PARAMETERS = [
  'R', 'seaRadius', 'seaLevel', 'fullMaxFreq', 'intSeed', 'hasLiquid', 'hAmp',
  'regFreq', 'beltBias', 'warpFreq', 'warpAmp', 'contFreq', 'contAmp',
  'mountMaskLo', 'mountMaskHi', 'mountFreq', 'mountAmp', 'detailFreq',
  'detailAmp', 'plainsCalm', 'plateauAmt', 'plateauH', 'canyonAmp',
  'canyonFreq', 'canyonWidth', 'craterAmp', 'craterFreq', 'blobAmp',
  'blobFreq', 'duneAmp', 'duneFreq', 'spikeAmp', 'spikeFreq',
  // generator v2: physical-wavelength relief (see height())
  'landDatum', 'landRise', 'rangeFreq', 'rangeBias', 'ridgeFreq', 'ridgeAmp', 'alpineStrength',
  'hillFreq', 'hillAmp', 'lowlandAmp', 'roughFreq', 'roughAmp', 'microFreq', 'microAmp', 'tidalCoast',
];
const NOISE_FIELDS = ['nA', 'nB', 'nC', 'nD', 'nOceanBasin'];

export class TerrainHeightField {
  constructor() { this._craterField = new TerrainCraterField(); }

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
    const lat = Math.abs(dir.y) + this.nD.noise(dir.x * 2, dir.y * 2, dir.z * 2) * 0.06;
    const sl = this.pal.snowLine * (1 - 0.65 * smoothstep(0.45, 0.95, lat));
    const band = this.hAmp * 0.1, r = this.R + h;
    const x = dir.x * r, y = dir.y * r, z = dir.z * r;
    const snowH = h + (shaderField(x * 0.00075 + 2.9, y * 0.00075 + 2.9, z * 0.00075 + 2.9) - 0.5) * band * 2.6
      + (shaderField(z * 0.0052, x * 0.0052, y * 0.0052) - 0.5) * band * 1.1;
    return Math.max(smoothstep(sl, sl + band * 0.55, snowH),
      smoothstep(this.pal.capLat, this.pal.capLat + 0.07, lat));
  }

  landMoisture(dir, maxFreq = 64) {
    return this.nC.fbm(dir.x + 11.3, dir.y - 4.1, dir.z + 7.7, 2.4, 3, 0.5, 2.15, maxFreq);
  }

  // Match the canopy channel painted by Planet.extrasAt without sampling
  // unrelated grass and rock fields in the understory placement worker.
  treeCoverAt(dir, h, tl, moist, snow, maxFreq) {
    if (!this.pal.forest || tl >= 0.6 || snow > 0.28 || (this.hasLiquid && h < this.seaLevel + 1.5)) return 0;
    return this.woodlandCover(dir, tl, moist, maxFreq);
  }

  woodlandCover(dir, landT, moisture, maxFreq) {
    const margin = Math.min((landT - 0.05) / 0.03, (0.45 - landT) / 0.045, (moisture - 0.14) / 0.075);
    const broad = this.R / 1300, fine = this.R / 240;
    const broadWeight = frequencyBlend(broad, maxFreq), fineWeight = frequencyBlend(fine, maxFreq);
    // One octave of blobs makes groves of one size at one spacing. A slower
    // field both bends the blobs out of round and joins them into woods in
    // one place and thins them to nothing in another.
    const large = this.R / 3600;
    const largeWeight = frequencyBlend(large, maxFreq);
    const drift = largeWeight ? this.nC.noise(dir.y * large + 3, dir.z * large - 11, dir.x * large + 47) * largeWeight : 0;
    const patch = (broadWeight ? this.nD.noise(dir.x * broad + 17 + drift * 1.4, dir.y * broad - drift * 1.1,
      dir.z * broad + drift * 0.9) * broadWeight * 0.56 : 0)
      + drift * 0.34
      + (fineWeight ? this.nC.noise(dir.z * fine, dir.x * fine - 29, dir.y * fine) * fineWeight * 0.18 : 0);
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
    const forest = smoothstep(-0.30, 0.22, margin + district * 2.4 + patch * 0.8);
    const pocket = smoothstep(-0.16, 0.40, patch);
    // Outside the belt trees stand in groves with open grass between, never
    // as an even sprinkle: a thin scatter of single crowns over a plain reads
    // as dots from any height. Dry country has fewer groves, not thinner ones.
    const gather = smoothstep(-0.18, 0.30, district) * (0.45 + 0.55 * smoothstep(-0.60, 0.0, moisture));
    const edge = lerp(0.66, 0.02, gather);
    const grove = smoothstep(edge, edge + 0.16, patch);
    const outliers = 0.05 * smoothstep(edge - 0.10, edge, patch);
    // A level of detail too coarse to carry the groves carries their share of
    // the ground instead, so the country keeps its tone as it recedes.
    const share = 1 / (1 + Math.exp((edge + 0.08) / 0.16));
    const stands = lerp(share, Math.max(grove, outliers), broadWeight);
    const meadow = (0.004 + 0.76 * stands) * smoothstep(-0.85, -0.45, moisture);
    let cover = lerp(meadow, 0.77 + 0.23 * pocket, forest);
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
    if (Math.abs(dir.y) > 0.38) return 0;
    const lat = Math.abs(dir.y) + this.nD.noise(dir.x * 3.1 + 40, dir.y * 3.1 - 8, dir.z * 3.1 + 17) * 0.07;
    const warm = 1 - smoothstep(0.2, 0.3, lat);
    if (warm <= 0) return 0;
    const moist = sampledMoisture ?? this.landMoisture(dir);
    return warm * smoothstep(0.2, 0.3, moist) * (1 - smoothstep(0.24, 0.34, this.landT(h)));
  }

  biomeAt(dir, h, sampledMoisture) {
    if ((this.type === 'lush' || this.type === 'ocean') && this.snowWeightAt(dir, h) > 0.28) return 'snow';
    if (this.hasLiquid && h < this.seaLevel + 1.5) return 'shore';
    switch (this.type) {
      case 'lush': case 'ocean': {
        const tl = this.landT(h);
        if (tl > 0.6) return 'rock';                 // olive-brown high country: bare
        const moist = sampledMoisture ?? this.landMoisture(dir);
        if (tl > 0.45) return moist > 0.25 ? 'grass' : 'rock';
        // forests only where the palette actually darkens green
        if (moist > 0.14 && tl > 0.05) return 'forest';
        return moist > -0.12 ? 'grass' : 'dryland';  // tan zones get dry tufts
      }
      case 'desert': {
        const tl = h + this.contAmp * 0.85;
        return tl > this.hAmp * 1.1 ? 'rock' : 'sand';
      }
      case 'ice': return 'ice';
      case 'lava': return h < this.seaLevel + this.hAmp * 0.2 ? 'ember' : 'ash';
      case 'barren': return 'regolith';
      case 'toxic': return 'slime';
      case 'exotic': return 'weird';
    }
    return 'rock';
  }

  // Low-frequency tint masks baked per-vertex (they're smooth, so vertex
  // resolution is fine): x=forest tint, y=blotch, z=stripe phase (sward depth
  // on temperate worlds), w=woodland
  // occupancy on living worlds or ember/crevasse/strata on other worlds.
  extrasAt(dir, h, maxFreq, out) {
    out.set(0, 0, 0, 0);
    const p = this.pal;
    if (this.hasLiquid && h < this.seaLevel && this.liquid !== 'lava') return out;
    const x = dir.x, y = dir.y, z = dir.z;
    const tl = this.landT(h);

    if (p.forest && tl < 0.6) {
      const moist = this.landMoisture(dir, maxFreq);
      out.x = smoothstep(0.05, 0.3, moist) * smoothstep(0.04, 0.1, tl)
        * (1 - smoothstep(0.4, 0.55, tl)) * 0.85;
      const snow = this.snowWeightAt(dir, h);
      if (snow > 0.28) out.x = 0;
      out.w = this.treeCoverAt(dir, h, tl, moist, snow, maxFreq);
    }
    if (p.blotch) {
      const b = this.nD.billow(x - 17, y + 5, z, 5.5, 3, 0.5, 2.1, maxFreq);
      out.y = smoothstep(0.18, 0.5, b) * 0.7;
    } else if (this.type === 'lush' || this.type === 'ocean') {
      // a temperate world has no blotches: the slot says how far the ground
      // is rainforest floor, for the ground shader
      out.y = this.rainforestAt(dir, h);
    }
    if (p.stripes) {
      const d = x * this.stripeAxis.x + y * this.stripeAxis.y + z * this.stripeAxis.z;
      out.z = Math.sin(d * this.stripeFreq + this.nA.noise(x * 4, y * 4, z * 4) * 1.9) * 0.5 + 0.5;
    } else if (this.type === 'lush' || this.type === 'ocean') {
      // a temperate world has no stripes: the slot carries the depth of its grass
      out.z = this.rainSward(this.swardDepth(dir, maxFreq), out.y);
    }
    if (this.liquid === 'lava') {
      const f = 1 - smoothstep(this.seaLevel + 2, this.seaLevel + this.hAmp * 0.22, h);
      out.w = f * f;
    } else if (p.crevasse) {
      out.w = smoothstep(0.52, 0.8, this.nB.ridged(x, y, z, 11, 3, 0.55, 2.1, maxFreq)) * 0.6;
    } else if (p.strata) {
      const moist = this.nC.fbm(x + 11.3, y - 4.1, z + 7.7, 2.4, 3, 0.5, 2.15, maxFreq);
      out.w = Math.sin(h * 0.55 + moist * 2.0) * 0.5 + 0.5;
    }
    return out;
  }

  // How deep the grass stands: 0 is cropped turf, 0.5 an ordinary meadow, 1 a
  // prairie to the waist. Tall-grass country and short are districts a few
  // kilometres across; inside one the sward still rises and falls every few
  // tens of metres. The grass field plants by it and the ground is toned by it.
  swardDepth(dir, maxFreq = this.fullMaxFreq) {
    const region = this.R / 2600, patch = this.R / 170, fine = this.R / 41;
    const d = this.nD.noise(dir.x * region + 71, dir.y * region - 19, dir.z * region + 5) * 0.42 * frequencyBlend(region, maxFreq)
      + this.nC.noise(dir.z * patch - 33, dir.x * patch + 8, dir.y * patch + 61) * 0.3 * frequencyBlend(patch, maxFreq)
      + this.nD.noise(dir.y * fine + 3, dir.z * fine + 90, dir.x * fine - 47) * 0.13 * frequencyBlend(fine, maxFreq);
    return clamp(0.5 + d, 0, 1);
  }

  // Nothing goes to seed and pales in a rainforest: its grass stays short and green.
  rainSward(depth, rain) {
    return depth - rain * Math.max(0, depth - 0.42);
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
      coastalDrainage: this.coastalDrainage ? structuredClone(this.coastalDrainage) : null,
      reliefChart: this.reliefChart ? structuredClone(this.reliefChart) : null,
      parameters: Object.fromEntries(PARAMETERS.map(key => [key, this[key]])),
      duneAxis: this.duneAxis ? { x: this.duneAxis.x, y: this.duneAxis.y, z: this.duneAxis.z } : null,
      tuning: { bathymetryScale: this.tuning?.bathymetryScale },
      noise: Object.fromEntries(NOISE_FIELDS.map(key => [key, this[key] ? {
        perm: this[key].perm.slice(), permMod12: this[key].permMod12.slice(),
      } : null])),
    };
  }

  static fromSnapshot(snapshot) {
    if (snapshot.version !== 1) throw new Error('Unsupported terrain snapshot');
    const field = new TerrainHeightField();
    if (snapshot.material) Object.assign(field, structuredClone(snapshot.material));
    if (snapshot.coastalDrainage) field.coastalDrainage = structuredClone(snapshot.coastalDrainage);
    if (snapshot.reliefChart) field.reliefChart = structuredClone(snapshot.reliefChart);
    for (const key of PARAMETERS) field[key] = snapshot.parameters[key];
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
    const range = this.nD.ridged(x - 23.7, y + 8.1, z + 41.9, this.rangeFreq, 3, 0.5, 2.1, maxFreq, 0.1);
    const mMask = foothills * smoothstep(this.rangeBias, this.rangeBias + 0.34, range * 0.62 + belt * 0.38);

    let ridge = 0, missing = 0;
    if (mMask > 0.002) {
      ridge = this.ridgedEroded(x, y, z, maxFreq, _ridge);
      missing = _ridge.missing;
      h += (ridge * 0.86 + 0.14 * mMask) * this.ridgeAmp * mMask;
    }

    // hills: slope-damped fBm. Strong in the foothills and rugged provinces,
    // a low swell on the calm plains
    const hilliness = (0.36 + 0.64 * Math.max(mMask, belt * 0.55))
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

    if (this.canyonAmp > 0) {
      if (this.hasLiquid) {
        // Keep the channel centre fixed. Only the width of the valley
        // should be filtered, otherwise river mouths slide along the coast.
        const channelFreq = Math.max(maxFreq, Math.min(this.fullMaxFreq, this.canyonFreq * 32));
        const cv = this.nD.fbm(x, y, z, this.canyonFreq, 4, 0.5, 2.3, channelFreq);
        const band = smoothstep(this.seaLevel - this.hAmp * 0.45, this.seaLevel + 4, h)
          * (1 - smoothstep(this.seaLevel + this.hAmp * 0.035,
            this.seaLevel + this.hAmp * 0.09, h));
        // A river is a broad alluvial valley with a much narrower wet
        // channel. The old single profile drove the entire strip directly to
        // sea level; from orbit its steep banks became dotted black ink lines.
        // Both widths expand at coarse LOD so the carved volume remains
        // resolvable and converges continuously during approach.
        const valleyWidth = Math.max(this.canyonWidth * 2.5, 4 / maxFreq);
        const valleyT = 1 - Math.abs(cv) / valleyWidth;
        if (valleyT > 0) {
          const valleyShape = valleyT * valleyT * (3 - 2 * valleyT);
          const valleyDepth = Math.min(this.hAmp * 0.012,
            Math.max(0, h - this.seaLevel) * 0.55 + this.hAmp * 0.002);
          h -= valleyShape * valleyDepth * band;
        }
        // In a drowned valley the tidal mouth is wider than the upstream
        // channel. Use the natural datum so moving the water level does not
        // move the valley. A tributary can open into the same floodplain.
        const mouth = this.tidalCoast ? 1 - smoothstep(5, 95, h - this.landDatum) : 0;
        const channelWidth = Math.max(this.canyonWidth * (0.72 + mouth * 0.86), 2.5 / maxFreq);
        const channelT = 1 - Math.abs(cv) / channelWidth;
        if (channelT > 0) {
          const channelShape = channelT * channelT * (3 - 2 * channelT);
          const channelTarget = this.seaLevel - this.hAmp * 0.018;
          h = lerp(h, Math.min(h, channelTarget), channelShape * band * 0.9);
        }

        // tributaries: a finer branching carve feeding the main channels,
        // so valleys form dendritic drainage networks like real watersheds
        const cv2 = this.nD.fbm(x + 7.7, y - 3.3, z + 1.1, this.canyonFreq * 3.1, 3, 0.5, 2.25, channelFreq);
        const cw2 = Math.max(this.canyonWidth * 0.82, 2.5 / maxFreq);
        const t2 = 1 - Math.abs(cv2) / cw2;
        if (t2 > 0) {
          const tt2 = t2 * t2 * (3 - 2 * t2) * (this.canyonWidth * 0.55 / cw2);
          const band2 = smoothstep(this.seaLevel - this.hAmp * 0.35, this.seaLevel + 3, h) *
                        (1 - smoothstep(this.seaLevel + this.hAmp * 0.02, this.seaLevel + this.hAmp * 0.05, h));
          const tributaryTarget = this.seaLevel - this.hAmp * 0.008;
          const floodplain = Math.min(this.hAmp * 0.006, Math.max(0, h - this.seaLevel) * 0.4 + this.hAmp * 0.001);
          h -= tt2 * floodplain * band2;
          h = lerp(h, Math.min(h, tributaryTarget), tt2 * band2 * 0.68);
        }
      } else {
        // Dry canyons keep their width resolved by scaling the LOD guard with
        // canyonFreq so coarse meshes carve broad valleys instead of sawtooth walls.
        const canyonCap = maxFreq * 0.35;
        const cv = this.nD.fbm(x, y, z, this.canyonFreq, 3, 0.48, 2.0, canyonCap);
        const baseCw = Math.max(this.canyonWidth * 1.5, 0.12);
        const cw = Math.max(baseCw, (6.0 * this.canyonFreq) / Math.max(maxFreq, 1));
        const depthScale = baseCw / cw;
        const t = 1 - Math.abs(cv) / cw;
        if (t > 0) {
          const tt = t * t * (3 - 2 * t) * depthScale;
          const band = smoothstep(-this.hAmp * 0.3, 0, h)
            * (1 - smoothstep(this.hAmp * 0.45, this.hAmp * 0.8, h));
          h -= tt * this.canyonAmp * 0.55 * band;
        }
        const cv2 = this.nD.fbm(x + 7.7, y - 3.3, z + 1.1, this.canyonFreq * 3.1, 2, 0.48, 2.0, canyonCap);
        const baseCw2 = Math.max(this.canyonWidth * 1.1, 0.09);
        const cw2 = Math.max(baseCw2, (6.0 * this.canyonFreq * 3.1) / Math.max(maxFreq, 1));
        const t2 = 1 - Math.abs(cv2) / cw2;
        if (t2 > 0) {
          const tt2 = t2 * t2 * (3 - 2 * t2) * (baseCw2 / cw2);
          const band2 = smoothstep(-this.hAmp * 0.25, 0, h) * (1 - smoothstep(this.hAmp * 0.4, this.hAmp * 0.7, h));
          h -= tt2 * this.canyonAmp * 0.24 * band2;
        }
      }
    }

    if (this.craterAmp > 0) {
      const craterBlend = frequencyBlend(this.craterFreq * 6, maxFreq);
      if (craterBlend > 0) {
        h += this.craters(x, y, z, this.craterFreq, this.craterAmp, 0) * craterBlend;
      }
      const craterDetailBlend = frequencyBlend(this.craterFreq * 28, maxFreq);
      if (craterDetailBlend > 0) {
        h += this.craters(x, y, z, this.craterFreq * 4.7, this.craterAmp * 0.22, 1)
          * craterDetailBlend;
      }
    }

    const blobBlend = this.blobAmp > 0 ? frequencyBlend(this.blobFreq, maxFreq) : 0;
    if (blobBlend > 0) {
      const b = this.nD.billow(x + 31, y, z, this.blobFreq, 4, 0.5, 2.1, maxFreq);
      h += Math.max(0, b) * this.blobAmp * blobBlend;
    }

    const duneBlend = this.duneAmp > 0 ? frequencyBlend(this.duneFreq / 1.5, maxFreq) : 0;
    if (duneBlend > 0) {
      const wob = this.nC.noise(x * 9, y * 9, z * 9) * 2.5;
      const tdt = (x * this.duneAxis.x + y * this.duneAxis.y + z * this.duneAxis.z) * this.duneFreq + wob;
      const flat = 1 - smoothstep(this.hAmp * 0.25, this.hAmp * 0.6, Math.abs(h));
      h += (1 - Math.abs(Math.sin(tdt))) * this.duneAmp * flat * duneBlend;
    }

    const spikeBlend = this.spikeAmp > 0 ? frequencyBlend(this.spikeFreq * 6, maxFreq) : 0;
    if (spikeBlend > 0) {
      h += this.spikes(x, y, z, this.spikeFreq, this.spikeAmp) * spikeBlend;
    }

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

    // Apply uplift only after drainage, cratering and shore shaping. A
    // river carved through the belt must keep its original bed, as must
    // the entire tidal shelf. Use the same height for collision and render.
    // Flooded worlds can put their actual coast above the natural datum.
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
      const spurs = this.alpineSpurs(x, y, z, maxFreq, _ridge);
      // Limit incision in lower saddles, including on smaller planets.
      // Missing mass belongs to both the original ridge and its uplift.
      const rise = relief * (0.50 * ridge + (0.42 + ridge) * spurs + (0.86 + 0.50) * missing);
      h += rise >= 0 ? rise : rise / (1 - 2 * rise / elevation);
    }
    if (this.reliefChart) h = regionalHeight(this.reliefChart, dir, h, maxFreq, this.nC);
    // Builders also need the signed field for shading. Reuse both noise
    // samples, including when a worker computes this vertex ahead of time.
    if (material) material.lowland = this.lowlandTint(dir, maxFreq, h, shape);
    return h;
  }

  lowlandTint(dir, maxFreq, height, shape) {
    const bank = height - Math.max(this.landDatum, this.seaLevel);
    return bank > 0 && bank < 1800 ? shape ?? this.lowlandShape(dir, maxFreq) : 0;
  }

  // Broad interfluves separated by winding hollows. The main fold and
  // its smaller cross-cutting ravines share the planet's continuous 3D
  // domain. Negative values mark sheltered ground in the terrain shader.
  lowlandShape(dir, maxFreq) {
    const f = this.hillFreq * 0.79;
    const coarse = frequencyBlend(f * 3, maxFreq);
    if (coarse <= 0) return 0;
    const x = dir.x * f, y = dir.y * f, z = dir.z * f;
    const fold = this.nA.noise(x + 27.1, y - 11.3, z + 6.7);
    const detail = frequencyBlend(f * 9, maxFreq);
    const cut = detail > 0 ? this.nD.noise(x * 3.13, y * 3.13 + 19.7, z * 3.13) : 0;
    const cross = cut * detail;
    const bank = Math.abs(fold + 0.14 * cross);
    const valley = 1 - smoothstep(0.025, 0.32, bank);
    const shelf = smoothstep(0.18, 0.68, bank);
    // Side valleys widen at the foot of the bank and die out on the
    // divide. Offset their axes with the signed fold so the opposing
    // slopes don't meet in a grid of straight, four-way crossings.
    const flank = smoothstep(0.015, 0.16, bank) * (1 - smoothstep(0.37, 0.78, bank));
    const offset = cut + fold * (0.48 + 0.32 * fold);
    const fine = frequencyBlend(f * 22, maxFreq);
    // Restrict bank erosion to the catchment. Its influence reaches zero
    // before either sampling boundary so refinement cannot open a seam.
    let bend = 0;
    if (fine > 0 && flank > 0 && Math.abs(offset) < 0.72) {
      bend = this.nB.noise(x * 9.3 - 13.1, y * 9.3, z * 9.3 + 41.7) * fine;
    }
    const width = 0.29 + 0.16 * valley + 0.065 * bend;
    const tributary = detail * flank * (1 - smoothstep(0.0, width, Math.abs(offset + 0.085 * bend)));
    // Meandering wet bottom inside a broader floodplain. Move the bed
    // within the parent valley without shifting its enclosing shoulders.
    const bottom = Math.abs(fold + cross * (0.17 + 0.07 * cut));
    const floor = 1 - smoothstep(0.008, 0.115, bottom);
    // Branching gullies merge as the bank narrows downhill. The secondary
    // cut only develops where we can resolve it, away from the divide.
    const fork = Math.abs(offset - 0.12 * bend) - 0.38 * smoothstep(0.12, 0.65, bank);
    const branch = fine * flank * (1 - smoothstep(0.0, 0.19, Math.abs(fork)));
    return coarse * (0.84 * shelf - 0.48 * valley - 0.54 * floor
      + 0.23 * cross - (0.49 - 0.14 * bend) * tributary - 0.32 * branch);
  }

  // A second divide cuts across the principal range. Only the middle
  // scales follow the primary crest. Each finer divide inherits the
  // shoulders of its parent. Centre the signal to limit LOD height drift.
  alpineSpurs(x, y, z, maxFreq, divide) {
    let f = this.ridgeFreq * 2.45, amp = 0.30, sum = 0, parent = 1;
    let dx = 0, dy = 0, dz = 0;
    for (let o = 0; o < 7; o++) {
      const tributary = o % 2 === 1;
      const blend = frequencyBlend(f * (tributary ? 2.5 : 1.65), maxFreq);
      if (blend <= 0) break;
      // Stretch the middle pair down the main mountain flank. Leave the
      // broad divides independent and preserve the fine surface frequency.
      const offset = o === 2 || o === 3 ? f : 0;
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
      const distance = Math.sqrt(n * n + 0.003);
      // Organise the first two pairs into broad rock buttresses cut by
      // tributaries. Round the talus at their feet, keeping fine erosion
      // strongest on the shoulders rather than corrugating the valley.
      const shoulder = smoothstep(0.0, 0.58, 0.78 - distance);
      const rib = 0.385 - distance;
      const profile = o < 4 ? rib + (shoulder - 0.64) * (tributary ? 0.23 : 0.15) : rib;
      const weight = o === 2 ? 1.65 : o === 3 ? 1.34 : 1;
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
      const v = ridge * ridge * weight;
      // Damp octave o using only prior (lower-frequency) amp-weighted gradients
      // so an octave's own sign-flipping crest never cancels prior slope into a needle spike.
      const dk = 2 * ridge * slopeK * sign * weight * blend * (amp * 2);
      const radial = _g.x * x + _g.y * y + _g.z * z;
      if (o === 0 && residual && this.alpineStrength) {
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
    let sum = 0, amp = 1, norm = 0, f = this.hillFreq;
    let gx = 0, gy = 0, gz = 0;
    for (let o = 0; o < 7; o++) {
      const blend = frequencyBlend(f, maxFreq);
      if (blend <= 0) {
        norm += amp * 2 * (1 - Math.pow(0.5, 7 - o));
        break;
      }
      const n = this.nC.noiseD(x * f, y * f + o * 19.19, z * f, _g);
      const radial = _g.x * x + _g.y * y + _g.z * z;
      gx += (_g.x - radial * x) * blend;
      gy += (_g.y - radial * y) * blend;
      gz += (_g.z - radial * z) * blend;
      sum += amp * blend * n / (1 + 0.55 * (gx * gx + gy * gy + gz * gz));
      norm += amp;
      amp *= 0.5;
      f *= 2.13;
    }
    return sum / norm;
  }

  craters(x, y, z, freq, amp, lane) {
    x *= freq; y *= freq; z *= freq;
    const cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
    const seed = this.intSeed + lane * 7919;
    const sites = this._craterField.neighbourhood(cx, cy, cz, seed, lane);
    let site = 0;
    let sum = 0;
    // Sum compact features instead of selecting the nearest center. Switching
    // nearest owners also switched radius/amplitude and cut cliffs across the
    // Voronoi bisectors. The largest support is < 0.67, so 27 cells suffice.
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ix = cx + dx, iy = cy + dy, iz = cz + dz;
          const px = x - ix - sites[site++];
          const py = y - iy - sites[site++];
          const pz = z - iz - sites[site++];
          const radius = sites[site++];
          const weight = sites[site++];
          const distanceSquared = px * px + py * py + pz * pz;
          if (distanceSquared >= radius * radius * 2.56) continue;
          const t = Math.sqrt(distanceSquared) / radius;
          const amplitude = amp * weight;
          // Zero slope at the bowl center, raised rim, and outer support keeps
          // lighting normals continuous as well as the sampled height.
          sum += amplitude * (t < 1
            ? -1 + 1.35 * smoothstep(0, 1, t)
            : 0.35 * (1 - smoothstep(1, 1.6, t)));
        }
      }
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
