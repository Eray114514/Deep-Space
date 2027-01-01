// What a map shows of the ground: how high it is and what colour, as they are
// told apart from far above. The colours are those of the ground shaders where
// a pixel spans kilometres (land-cover-wgsl.js, coverOf in ground-pages-wgsl.js),
// so that a map and the world seen from orbit are one and the same. No three.js
// here: maps are made on threads of their own.
import { clamp, lerp, smoothstep } from '../noise.js';
import { landPalette, mineralColourAt } from '../landform/palette.js';
import { gladesAt, treeBand } from '../vegetation/tree-line.js';

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const admit = (at, most) => { if (most <= at) return 0; if (most >= 2 * at) return 1; const t = Math.log2(most / at); return t * t * (3 - 2 * t); };
const WOOD = [0.020, 0.034, 0.012], SNOW = [0.80, 0.84, 0.88];
const TURF_LIGHT = [0.48, 0.35, 0.16], SWARD = [0.692, 0.587, 0.594];

// What of a planet's palette a thread needs to know: colours as plain numbers.
export function lookOf(planet) {
  const p = planet.pal, plain = (c) => c ? [c.r, c.g, c.b] : null, sea = p.sea?.map((s) => plain(s.c));
  return {
    land: planet.landform ? landPalette(p) : null, mineral: !!p.mineral, sea: sea ? [sea[0], sea[sea.length - 1]] : null,
    rock: plain(p.rock), ice: plain(p.ice), sward: plain(planet.swardTint), slope: [p.slopeLo, p.slopeHi], snow: plain(p.snow),
    lava: planet.liquid === 'lava', water: planet.liquid === 'water' || planet.liquid === 'toxic',
  };
}

export class LandLook {
  // field: a TerrainHeightField, live or from a snapshot
  constructor(field, look) {
    this.field = field; this.look = look;
    this.out = { h: 0, r: 0, g: 0, b: 0, water: 0, wood: 0, snow: 0, river: 1e9, moist: 0, tilt: 0 };
    this.pen = { r: 0, g: 0, b: 0, setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; } };
  }

  /** The ground in a direction as it looks with `metres` to a pixel. */
  at(dir, metres) {
    const { field: f, look, out } = this, see = 0.4 * f.R / metres;
    out.water = out.wood = out.snow = out.tilt = 0; out.river = 1e9; out.moist = -1;
    const h = out.h = f.height(dir, see);
    if (f.landform) this.living(dir, h, see, metres);
    else if (f.bare) this.bare(dir, see);
    else { out.r = look.rock[0]; out.g = look.rock[1]; out.b = look.rock[2]; }
    return out;
  }

  living(dir, h, see, metres) {
    const { field: f, look, out, pen } = this;
    if (h < f.seaLevel) {
      const deep = 0.6 * Math.exp(h / 55), [low, shoal] = look.sea ?? [[0.004, 0.02, 0.05], [0.05, 0.14, 0.15]];
      out.water = 1; out.r = lerp(low[0] * 0.55, shoal[0] * 0.8, deep); out.g = lerp(low[1] * 0.55, shoal[1] * 0.8, deep); out.b = lerp(low[2] * 0.55, shoal[2] * 0.8, deep);
      return;
    }
    const g = f.groundAt(dir, see), m = out.moist = f.landMoisture(dir, see), tilt = out.tilt = Math.hypot(g.gx, g.gy, g.gz);
    out.river = g.river;
    if (look.mineral) { f.pal.mineral = true; f._land = look.land; mineralColourAt(f, dir, h, 1 - 1 / Math.hypot(1, tilt), pen, metres, g, m); }
    else this.cover(dir, h, g, m, tilt, metres);
    const wood = out.wood = look.mineral ? 0 : 0.92 * this.woods(dir, h, g, m, see), snow = out.snow = look.snow ? this.white(dir, h, tilt * metres) : 0;
    const c = [pen.r, pen.g, pen.b].map((v, i) => { const w = v + (WOOD[i] - v) * wood; return w + (SNOW[i] - w) * snow; });
    out.r = c[0]; out.g = c[1]; out.b = c[2];
  }

  // How much of a pixel is snow, where the ground in it rises by `rise`.
  white(dir, h, rise) {
    const f = this.field, by = Math.min(900, 0.42 * rise) + 40;
    return (f.snowWeightAt(dir, h - by) + 2 * f.snowWeightAt(dir, h) + f.snowWeightAt(dir, h + by)) / 4;
  }

  bare(dir, see) {
    const { field: f, look, out, pen } = this, soil = f.soilAt(dir, see);
    f.bare.colour(soil, pen);
    if (soil.grass > 0 && look.sward) {
      const k = soil.grass * 0.95;
      ['r', 'g', 'b'].forEach((c, i) => { pen[c] += ((pen[c] + (look.sward[i] - pen[c]) * 0.44) * SWARD[i] - pen[c]) * k; });
    }
    out.r = pen.r; out.g = pen.g; out.b = pen.b;
  }

  // landCover with only what is left of it where a pixel spans kilometres
  cover(d, h, g, m, tilt, metres) {
    const { field: f, look: { land: pal }, pen } = this, R = f.R, x = d.x * R, y = d.y * R, z = d.z * R, N = (a, b, c) => f.fieldAt(a, b, c);
    const shield = N(x * 0.0000031 + 2.1, y * 0.0000031 + 2.1, z * 0.0000031 + 2.1), w = shield - 0.5;
    const province = N(y * 0.0000078 + w * 3.4 + 5, z * 0.0000078 - w * 2.6 + 5, x * 0.0000078 + w * 1.9 + 5);
    const high = h / f.snowLineAt(Math.abs(d.y)), moist = m - 0.1 * g.crease, cold = smoothstep(0.74, 1.04, high), bald = smoothstep(0.42, 0.90, high - 0.25 * moist);
    const wet = smoothstep(-0.2, 0.2, moist), hold = (0.84 + 0.22 * wet) * (1 - bald) + 0.56 * bald;
    const steep = smoothstep(hold, hold + 0.36, tilt), rock = Math.max(steep, g.rock * ((0.44 - 0.28 * wet) * (1 - bald) + 1.14 * bald));
    const green = smoothstep(-0.30, 0.34, moist), bare = 1 - smoothstep(-0.74, -0.42, moist);
    let c = mix(pal[1], pal[0], green).map((v, i) => v * (1 + (province - 0.5) * TURF_LIGHT[i]));
    c = mix(c, pal[2].map((v, i) => v * 1.1 * ([1.18, 0.98, 0.82][i] * (1 - green) + [0.94, 1.08, 0.86][i] * green)), 0.85 * smoothstep(0.52, 0.82, high));
    const far = 1 - smoothstep(9000, 26000, metres), tract = province + 0.5 * far * (N(z * 0.000033 + province * 5, x * 0.000033 + province * 5, y * 0.000033 + province * 5) - 0.5);
    let soil = mix(pal[3], pal[4], 1 - smoothstep(-0.74, -0.48, moist));
    soil = mix(soil, soil.map((v, i) => v * [1.20, 1.18, 1.12][i]), smoothstep(0.55, 0.63, tract));
    soil = mix(soil, mix(pal[7], pal[6], 0.35), 0.82 * (1 - smoothstep(0.37, 0.46, tract)));
    const red = smoothstep(0.50, 0.72, shield); soil = soil.map((v, i) => v * (1 + red * [0.10, -0.16, -0.34][i]));
    c = mix(c, soil, bare);
    const stone = mix(pal[6], pal[5], 0.5);
    c = mix(c, mix(stone, pal[5], 0.35), (1 - rock) * cold * 0.55); c = mix(c, stone, rock);
    pen.setRGB(...c);
  }

  // How much of the ground is under trees: coverOf, for a pixel that size
  woods(d, h, g, moist, see) {
    const f = this.field, R = f.R, snow = f.snowLineAt(Math.abs(d.y)), told = admit(R / 6000, see), { nC, nD } = f, last = f.lastTreesAt(d, moist), band = treeBand(f.pal.snowLine);
    const margin = Math.min(lerp(1, (h - 6) / 9, told), (last - h) / band - 0.5, (moist - 0.09) / 0.24);
    const large = R / 3600, wide = R / 1300, wideK = admit(wide, see), largeK = admit(large, see), region = R / 24000, belt = R / 7200, mid = R / 2100;
    const drift = largeK ? largeK * nC.noise(d.y * large + 3, d.z * large - 11, d.x * large + 47) : 0;
    const patch = drift * 0.34 + (wideK ? 0.56 * wideK * nD.noise(d.x * wide + 17, d.y * wide, d.z * wide) : 0), kr = admit(region, 0.25 * see), kb = admit(belt, 0.25 * see);
    const district = 0.45 * kr * nC.noise(d.z * region + 13, d.x * region - 7, d.y * region + 29) + 0.45 * kb * nD.noise(d.y * belt - 5, d.z * belt + 34.4, d.x * belt)
      + 0.2 * admit(mid, see) * nC.noise(d.x * mid + 9, d.y * mid, d.z * mid - 23);
    const unseen = 1 - 0.5 * (kr + kb), forest = smoothstep(-0.30 - 0.8 * unseen, 0.22 + 0.8 * unseen, margin + district * 2.4 + patch * 0.8);
    const gather = smoothstep(-0.18, 0.30, district) * (0.45 + 0.55 * smoothstep(-0.6, 0, moist)), edge = lerp(0.66, 0.02, gather), grove = smoothstep(edge, edge + 0.16, patch);
    const strewn = 0.085 * smoothstep(-0.70, -0.42, moist) * (1 - smoothstep(0, 0.26, moist)) * smoothstep(-0.30, 0.45, patch + district * 0.6);
    const stands = lerp(1 / (1 + Math.exp((edge + 0.08) / 0.16)), grove, wideK), meadow = (0.004 + Math.max(strewn, 0.76 * stands)) * smoothstep(-0.85, -0.45, moist);
    let cover = lerp(meadow, 0.77 + 0.23 * smoothstep(-0.16, 0.40, patch), forest);
    cover = lerp(cover, Math.max(cover, 0.76 * smoothstep(-0.62, -0.2, moist)), 0.055 * (1 - told) + 0.05 * told);
    const upper = smoothstep(0.34, 0.62, h / snow), pitch = Math.hypot(g.gx, g.gy, g.gz), holds = lerp(0.98, 0.72, upper), over = (h - last) / band - district;
    return clamp(cover * gladesAt(over, 0, 0) * smoothstep(-20, 14, h) * (1 - upper * smoothstep(0.45, 0.95, g.rock)) * (1 - smoothstep(holds - 0.10, holds + 0.34, pitch))
      * (1 - smoothstep(-0.4, 0.4, over)), 0, 1);
  }
}
