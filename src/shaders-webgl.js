import { terrainDetailDomains, bindTerrainDetailFrame } from './terrain-detail-frame.js';
import { installSurfaceAtmosphere, prepareSurfaceAtmosphere } from './surface-atmosphere.js';
import { cloudDeckLightUniforms } from './cloud-deck-light.js';
import { webgpuPort } from './webgpu/registry.js';
// Shader-level beauty: a shared procedural detail texture, triplanar
// micro-detail on terrain (so close-up ground has grain, not flat vertex
// color), animated water normals, and wind sway for vegetation.
// All injected via onBeforeCompile — no custom materials, three.js keeps
// doing lights/shadows/morphs/fog for us.

import * as THREE from 'three';
import { disturbanceUniforms } from './vegetation/disturbance.js';
import { Simplex } from './noise.js';
import { makeRng } from './rng.js';
import { WATER_IMPULSE_CAP, waterInteraction } from './water-interaction.js';
import { surfaceInteraction } from './surface-interaction.js';
import { surfaceMaterialSlots } from './surface-materials.js';
import { terrainScans } from './terrain-scan-layers.js';
import { windSeaTexture, windSeaBands, updateWindSea } from './ocean-spectrum.js';
import { createShoreReflection } from './ocean-shore.js';
import { createOceanWaveField, oceanWavePhases } from './ocean-wave-field.js';
import { OCEAN_ARCHETYPES } from './ocean-climate.js';
import { oceanSeconds } from './ocean-clock.js';
import { createOceanDetailFrame, oceanDetailOffsets } from './ocean-detail-frame.js';
import { OceanRenderFrame } from './ocean-render-frame.js';
import { createOceanTidalEvent, oceanTidalEventUniforms } from './ocean-tidal-event.js';

// one global clock drives water and wind everywhere
export const TIME = { value: 0 };
export function tickShaders(dt) { TIME.value += dt; }
export const WIND = new THREE.Vector4(1, 0, 0.25, 0);
export const WIND_AXIS = new THREE.Vector3(1, 0, 0);
export function setWeatherWind(direction = null, strength = 0, gust = 0) {
  const x = Number(direction?.x) || 0;
  const z = Number(direction?.z) || 0;
  WIND_AXIS.set(x, Number(direction?.y) || 0, z).normalize();
  const inverse = 1 / Math.max(1e-6, Math.hypot(x, z));
  WIND.x = x * inverse;
  WIND.y = z * inverse;
  WIND.z = THREE.MathUtils.clamp(strength, 0, 2);
  WIND.w = THREE.MathUtils.clamp(gust, 0, 1);
}

let _detailTex = null;
let _detailData = null;   // kept for CPU-side sampling (cloud transit fog)
const DETAIL_SIZE = 512;

// bilinear, wrapping sample of the detail texture on the CPU — must agree
// with what the GPU sees so fog can thicken exactly where a cloud is
export function sampleDetailCPU(u, v, ch) {
  if (!_detailData) return 0.5;
  const S = DETAIL_SIZE;
  let x = (u - Math.floor(u)) * S, y = (v - Math.floor(v)) * S;
  const x0 = x | 0, y0 = y | 0;
  const x1 = (x0 + 1) % S, y1 = (y0 + 1) % S;
  const fx = x - x0, fy = y - y0;
  const c = ch === 0 ? 0 : 1;
  const a = _detailData[(y0 * S + x0) * 4 + c], b = _detailData[(y0 * S + x1) * 4 + c];
  const d = _detailData[(y1 * S + x0) * 4 + c], e = _detailData[(y1 * S + x1) * 4 + c];
  return ((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy) / 255;
}

// White water that has lost its air is a net: the last of it stands between holes
// that have grown into each other. Four sizes of hole, bent by the larger ones.
function foamLace(S) {
  const rng = makeRng('detail:lace'), out = new Uint8ClampedArray(S * S), sum = new Float32Array(S * S);
  for (const [cells, weight] of [[9, 0.42], [21, 0.32], [47, 0.17], [97, 0.09]]) {
    const at = new Float32Array(cells * cells * 2).map(() => rng());
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const a = x / S * Math.PI * 2, b = y / S * Math.PI * 2;
      const u = x / S * cells + 0.42 * Math.sin(3 * b + 1.7 * Math.sin(2 * a)) + 0.2 * Math.sin(7 * a + 5 * b), v = y / S * cells + 0.42 * Math.sin(2 * a + 1.3 * Math.sin(3 * b)) + 0.2 * Math.sin(8 * b - 4 * a);
      const i = Math.floor(u), j = Math.floor(v); let near = 9, next = 9;
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
        const n = ((j + q + cells) % cells * cells + (i + p + cells) % cells) * 2, d = Math.hypot(i + p + at[n] - u, j + q + at[n + 1] - v);
        if (d < near) { next = near; near = d; } else if (d < next) next = d;
      }
      sum[y * S + x] += weight * (1 - Math.min(1, (next - near) * 1.9)) ** 1.6;
    }
  }
  // as shares of the whole: so much of the lace is over half as has half its foam
  const order = Float32Array.from(sum).sort();
  const rank = (z) => { let lo = 0, hi = order.length; while (lo < hi) { const m = lo + hi >> 1; if (order[m] < z) lo = m + 1; else hi = m; } return lo / order.length; };
  for (let i = 0; i < sum.length; i++) out[i] = 255 * rank(sum[i]);
  return out;
}

export function detailTexture() {
  if (_detailTex || typeof document === 'undefined') return _detailTex;
  const S = DETAIL_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(S, S);
  const n1 = new Simplex(makeRng('detail:1'));
  const n2 = new Simplex(makeRng('detail:2'));
  const lace = foamLace(S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // tileable via toroidal mapping
      const a = (x / S) * Math.PI * 2, b = (y / S) * Math.PI * 2;
      const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b);
      const v1 = n1.fbm(cx + 3, sx + cy, sy - cx, 1.5, 4, 0.55, 2.2, 1e9);
      const v2 = n2.fbm(cy - 1, sy + sx, cx + 2, 3.1, 4, 0.55, 2.2, 1e9);
      const k = (y * S + x) * 4;
      img.data[k] = (v1 * 0.5 + 0.5) * 255;
      img.data[k + 1] = (v2 * 0.5 + 0.5) * 255;
      img.data[k + 2] = lace[y * S + x];
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  _detailData = img.data;
  _detailTex = new THREE.CanvasTexture(canvas);
  _detailTex.wrapS = _detailTex.wrapT = THREE.RepeatWrapping;
  _detailTex.colorSpace = THREE.NoColorSpace;
  return _detailTex;
}

// Release the module-level GPU/CPU caches backing the procedural detail
// texture. Intended for full-session teardown (context-loss recovery,
// hot-reload) where every consumer of this texture is being rebuilt — the
// next call to detailTexture() will regenerate both buffers from scratch.
export function disposeDetailTexture() {
  if (_detailTex) { _detailTex.dispose(); _detailTex = null; }
  _detailData = null;
}

function smooth01(lo, hi, value) {
  const t = Math.min(1, Math.max(0, (value - lo) / Math.max(hi - lo, 1e-6)));
  return t * t * (3 - 2 * t);
}

function normalized(x, y, z) {
  const k = 1 / Math.max(Math.hypot(x, y, z), 1e-6);
  return { x: x * k, y: y * k, z: z * k };
}

function stormAtCPU(d, center, phase, radius) {
  const ref = Math.abs(center.y) < 0.88 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const tangentA = normalized(
    ref.y * center.z - ref.z * center.y,
    ref.z * center.x - ref.x * center.z,
    ref.x * center.y - ref.y * center.x,
  );
  const tangentB = normalized(
    center.y * tangentA.z - center.z * tangentA.y,
    center.z * tangentA.x - center.x * tangentA.z,
    center.x * tangentA.y - center.y * tangentA.x,
  );
  const dot = Math.min(1, Math.max(-1, d.x * center.x + d.y * center.y + d.z * center.z));
  const x = d.x * tangentA.x + d.y * tangentA.y + d.z * tangentA.z;
  const y = d.x * tangentB.x + d.y * tangentB.y + d.z * tangentB.z;
  const inv = 1 / Math.max(x * x + y * y, 1e-5);
  const sin2 = 2 * x * y * inv, cos2 = (x * x - y * y) * inv;
  const r = Math.sqrt(Math.max(0, 2 * (1 - dot))) / radius;
  const shield = (1 - smooth01(0.08, 0.5, r)) * 0.58;
  const turn = phase - r * 13;
  const armWave = smooth01(0.66, 0.94,
    0.5 + 0.5 * (sin2 * Math.cos(turn) + cos2 * Math.sin(turn)));
  const arms = armWave * smooth01(0.1, 0.24, r) * (1 - smooth01(0.62, 1, r));
  return Math.max(shield, arms);
}

function cloudSystemCPU(d, ox, oy, oz) {
  const c1 = normalized(Math.sin(ox * 1.31 + 0.4), Math.sin(oy * 1.17 - 1.2) * 0.72,
    Math.cos(oz * 1.43 + 0.7));
  const ref = Math.abs(c1.y) < 0.8 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const cross = normalized(
    c1.y * ref.z - c1.z * ref.y,
    c1.z * ref.x - c1.x * ref.z,
    c1.x * ref.y - c1.y * ref.x,
  );
  const c2 = normalized(cross.x + c1.x * 0.16, cross.y + c1.y * 0.16, cross.z + c1.z * 0.16);
  return Math.max(stormAtCPU(d, c1, oz, 0.92), stormAtCPU(d, c2, ox + oy, 0.68) * 0.72);
}

function cloudSystemTexture(ox, oy, oz) {
  const width = 192, height = 192;
  const data = new Uint8Array(width * height);
  const d = { x: 0, y: 0, z: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let px = ((x + 0.5) / width) * 2 - 1;
      let pz = ((y + 0.5) / height) * 2 - 1;
      let py = 1 - Math.abs(px) - Math.abs(pz);
      if (py < 0) {
        const oldX = px;
        px = (1 - Math.abs(pz)) * Math.sign(oldX || 1);
        pz = (1 - Math.abs(oldX)) * Math.sign(pz || 1);
      }
      const inv = 1 / Math.max(Math.hypot(px, py, pz), 1e-6);
      d.x = px * inv; d.y = py * inv; d.z = pz * inv;
      data[y * width + x] = Math.round(cloudSystemCPU(d, ox, oy, oz) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// CPU twin of the GLSL cloud field below: ordinary distributed weather stays
// unchanged, while one or two independently shaped large systems are unioned
// on top instead of suppressing clear-side clouds.
export function cloudDensityCPU(d, cov0, cov1, ox, oy, oz) {
  let f = sampleDetailCPU(d.x * 0.55 + ox, d.y * 0.55 + oy, 1) * 0.5;
  f += sampleDetailCPU(d.y * 1.15 + oy, d.z * 1.15 + oz, 0) * 0.25;
  f += sampleDetailCPU(d.z * 2.35 + oz, d.x * 2.35 + ox, 1) * 0.125;
  f += sampleDetailCPU(d.x * 4.8 - ox, d.y * 4.8 - oz, 0) * 0.0625;
  f /= 0.9375;
  const base = Math.pow(smooth01(cov0, cov1, f), 1.3);
  const system = cloudSystemCPU(d, ox, oy, oz) * smooth01(0.24, 0.68, f) * 0.86;
  return Math.max(base, system);
}

export function cloudBaseDensityCPU(d, cov0, cov1, ox, oy, oz) {
  let f = sampleDetailCPU(d.x * 0.55 + ox, d.y * 0.55 + oy, 1) * 0.5;
  f += sampleDetailCPU(d.y * 1.15 + oy, d.z * 1.15 + oz, 0) * 0.25;
  f += sampleDetailCPU(d.z * 2.35 + oz, d.x * 2.35 + ox, 1) * 0.125;
  f += sampleDetailCPU(d.x * 4.8 - ox, d.y * 4.8 - oz, 0) * 0.0625;
  return Math.pow(smooth01(cov0, cov1, f / 0.9375), 1.3);
}

let _blankTex = null;
function blankTexture() {
  if (!_blankTex) {
    _blankTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    _blankTex.needsUpdate = true;
  }
  return _blankTex;
}

// Triplanar detail uses camera-relative metres plus CPU-reduced planet-local
// phases. aLocal is retained only for radial and regional-scale fields.
// Per-vertex fields (aMat, aExtra) drive strata, lowland tint and organic mottle,
// micro-normals give relief, and the planet's own cloud layer casts moving
// shadows via one extra texture sample.
export function applyTerrainDetail(material, planet, strength = 0.2, macroK = 0.4, scale1 = 1 / 26, scale2 = 1 / 3.2) {
  const tex = detailTexture();
  if (!tex) return material;
  const detailDomains = terrainDetailDomains(scale1, scale2);
  const detailUniforms = bindTerrainDetailFrame(material, planet, detailDomains);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, detailUniforms);
    // compiled at first render — by then the planet knows if it has clouds
    const cloudTex = planet.cloudShadowTex || blankTexture();
    shader.uniforms.uDetailTex = { value: tex };
    shader.uniforms.uGrassColor = surfaceMaterialSlots.grassColor;
    shader.uniforms.uGrassNormal = surfaceMaterialSlots.grassNormal;
    shader.uniforms.uGrassOrm = surfaceMaterialSlots.grassOrm;
    shader.uniforms.uRockColor = surfaceMaterialSlots.rockColor;
    shader.uniforms.uRockNormal = surfaceMaterialSlots.rockNormal;
    shader.uniforms.uRockRoughness = surfaceMaterialSlots.rockRoughness;
    // Scanned ground: read by the WGSL terrain program only.
    shader.uniforms.uNearColor = terrainScans.nearColor;
    shader.uniforms.uNearDetail = terrainScans.nearDetail;
    shader.uniforms.uAerialColor = terrainScans.aerialColor;
    shader.uniforms.uAerialDetail = terrainScans.aerialDetail;
    shader.uniforms.uNearMean = terrainScans.nearMean;
    shader.uniforms.uNearLay = terrainScans.nearLay;
    shader.uniforms.uAerialMean = terrainScans.aerialMean;
    shader.uniforms.uNearReady = terrainScans.nearReady;
    shader.uniforms.uAerialReady = terrainScans.aerialReady;
    shader.uniforms.uEarthLike = { value: planet.type === 'lush' || planet.type === 'ocean' ? 1 : 0 };
    shader.uniforms.uDetailK = { value: strength };
    shader.uniforms.uMacroK = { value: macroK };
    shader.uniforms.uCloudTex = { value: cloudTex };
    material.userData.cloudShadowTextureNode = shader.uniforms.uCloudTex;
    shader.uniforms.uCloudSynoptic = { value: planet.weatherField?.synoptic ? 1 : 0 };
    shader.uniforms.uCloudK = { value: planet.cloudMesh ? 0.42 : 0 };
    shader.uniforms.uCloudMat = { value: new THREE.Matrix3() };
    shader.uniforms.uEclipseEnabled = { value: 0 };
    shader.uniforms.uEclipseCenter = { value: new THREE.Vector3() };
    shader.uniforms.uEclipseRadius = { value: 1 };
    shader.uniforms.uEclipseStarAngle = { value: 0 };
    shader.uniforms.uEclipseSunDir = { value: new THREE.Vector3(0, 1, 0) };
    const pal = planet.pal;
    shader.uniforms.uSnowK = { value: pal && pal.snow ? 1 : 0 };
    shader.uniforms.uSnowColor = { value: pal && pal.snow ? pal.snow : new THREE.Color(1, 1, 1) };
    shader.uniforms.uSnowLine = { value: pal ? pal.snowLine : 1e9 };
    shader.uniforms.uSnowBand = { value: planet.hAmp * 0.1 };
    shader.uniforms.uBelts = { value: new THREE.Vector4(...planet.belts) };
    shader.uniforms.uSnowCap = { value: pal && pal.capLat ? pal.capLat : 9.0 };
    shader.uniforms.uPlanetR = { value: planet.R };
    // the whole palette, evaluated per-pixel
    const U = planet.palU;
    shader.uniforms.uLandT = { value: U.landT };
    shader.uniforms.uLandC = { value: U.landC };
    shader.uniforms.uLandN = { value: U.landN };
    shader.uniforms.uSeaT = { value: U.seaT };
    shader.uniforms.uSeaC = { value: U.seaC };
    shader.uniforms.uSeaN = { value: U.seaN };
    shader.uniforms.uHasSea = { value: U.hasSea };
    shader.uniforms.uT0 = { value: U.t0 };
    shader.uniforms.uTSpan = { value: U.tSpan };
    shader.uniforms.uTCurve = { value: U.tCurve };
    // the meadow's base colour, matching the planted grass (scatter.js)
    shader.uniforms.uMeadowC = { value: planet.floraPal
      ? planet.floraPal.canopy.clone().offsetHSL(0, 0.12, 0.02) : new THREE.Color(0.1, 0.2, 0.05) };
    shader.uniforms.uSeaDepthSpan = { value: U.seaDepthSpan };
    shader.uniforms.uRockC = { value: U.rock };
    shader.uniforms.uSlopeLo = { value: U.slopeLo };
    shader.uniforms.uSlopeHi = { value: U.slopeHi };
    shader.uniforms.uCanopySun = { value: planet.sunDirLocal };
    shader.uniforms.uMeadowWind = { value: WIND };
    shader.uniforms.uCanopyC = { value: planet.floraPal?.crown || U.forest };
    // (a world without a rainforest never reads it: there the ground's rainforest share is nought)
    shader.uniforms.uCanopyRainC = { value: planet.floraPal?.crownRain || planet.floraPal?.crown || U.forest };
    shader.uniforms.uForestC = { value: U.forest };
    shader.uniforms.uBlotchC = { value: U.blotch };
    shader.uniforms.uStripeA = { value: U.stripeA };
    shader.uniforms.uStripeB = { value: U.stripeB };
    shader.uniforms.uStripeK = { value: U.stripeK };
    shader.uniforms.uExtraC = { value: U.extraC };
    shader.uniforms.uExtraMode = { value: U.extraMode };
    // mist pools over WATER worlds; magma seas get a whisper of heat haze,
    // not lake fog (basins on lava planets drowned in red soup otherwise)
    const mistBase = planet.liquid === 'lava' ? 0.05 : (planet.hasLiquid ? 0.26 : 0.1);
    shader.uniforms.uMistK = {
      value: mistBase * Math.min(planet.atmoDensity || 0.4, 1),
    };
    // land sits within a few hundred metres of the datum now; a 12% band
    // would hang valley mist over every plain
    shader.uniforms.uTime = TIME;
    shader.uniforms.uMistH = { value: planet.hAmp * 0.015 };
    shader.uniforms.uMistColor = { value: planet.skyColor.clone().convertSRGBToLinear() };
    const seaState = planet.oceanClimate?.seaState || null;
    const isWaterSea = planet.hasLiquid && (planet.liquid === 'water' || planet.liquid === 'toxic');
    shader.uniforms.uSeaCausticK = { value: isWaterSea ? (seaState?.causticIntensity ?? 1.0) : 0 };
    shader.uniforms.uSeaAbsorption = {
      value: new THREE.Vector3(...(planet.oceanClimate?.absorption || [0.16, 0.034, 0.016])),
    };
    shader.uniforms.uSeaScatter = {
      value: new THREE.Vector3(...(seaState?.underwaterScatter || [0.025, 0.24, 0.42])),
    };
    material.userData.shader = shader;
    installSurfaceAtmosphere(material, planet, shader);
  };
  material.customProgramCacheKey = () => 'terrain-layered-pbr-v31-pasture-false';
  return prepareSurfaceAtmosphere(material, planet);
}

// Living water combines a deterministic gravity-wave cascade, a camera-local
// geometry patch, spectral water-column transport and live sky/cloud light.
// The closed globe remains deliberately coarse; only the optical near field
// spends vertices on displaced waves.
export function applyWaterWaves(material, planet, waveScale = 1 / 14) {
  const tex = detailTexture();
  if (!tex) return material;
  const clarity = Math.max(0.25, planet?.waterStyle?.clarity || 1);
  const depthScale = Math.max(60,
    ((planet?.seaLevel ?? 0) + (planet?.hAmp ?? 1200) * 0.6) * clarity);
  const extinctionValues = planet?.oceanClimate?.absorption
    || [1.8, 1.2, 0.6].map((value) => value * 2.3 / (0.9 * depthScale));
  const oceanField = planet.oceanSurface?.waveField || createOceanWaveField(planet.seed, {
    gravity: planet.gravity,
    period: planet.oceanClimate?.swellPeriod || 10,
  });
  const tidalField = planet.oceanSurface?.tidalField || (planet.oceanClimate?.event
    ? createOceanTidalEvent(planet.oceanClimate.event, { radius: planet.seaRadius, gravity: planet.gravity }) : null);
  const wavelengths = oceanField.modes.map((mode) => Math.PI * 2 / mode.k);
  const amplitudes = oceanField.modes.map((mode) => mode.weight * oceanField.normalization * 2);

  material.depthWrite = true;
  // The water shader owns its optical surface. Shallows reveal the real
  // terrain through controlled alpha below; the unreliable engine-level
  // transmission variant remains disabled by the material contract.
  material.transparent = true;
  // The custom optical pass below owns solar glints and the reflected sky.
  // Leaving MeshPhysicalMaterial's white direct lobe at its default strength
  // reintroduced a clipped pillar and revealed every long-wave crest as a
  // parallel rail at sunset, independently of the authored chromatic path.
  material.specularIntensity = 0.0;
  material.polygonOffset = false;
  material.forceSinglePass = true;
  material.opacity = 1;
  material.userData.waterProfile = {
    model: 'regional-ocean-wave-field-webgl-v2',
    depthScale,
    extinction: extinctionValues,
    extinctionUnits: 'inverse-metres',
    depthHaze: { distance: depthScale * 0.4, strength: 0.9 },
    spectrum: {
      wavelengths,
      amplitudes,
      nearPatchCellMetres: 4,
    },
    dryShellDiscard: true,
    directionalWake: true,
  };
  const resolveOceanOptics = () => {
    const absorption = planet?.oceanClimate?.absorption || extinctionValues;
    const tx = absorption.map((a) => Math.exp(-a * 16));
    const txMax = Math.max(tx[0], tx[1], tx[2], 1e-4);
    const txNorm = tx.map((v) => v / txMax);
    const deep = planet?.pal?.sea
      ? planet.pal.sea[0].c.clone().lerp(planet.liquidColor, 0.34)
      : new THREE.Color(0.02, 0.08, 0.15);
    let shelf = planet?.pal?.sea
      ? planet.pal.sea[planet.pal.sea.length - 1].c.clone().lerp(planet.liquidColor, 0.28)
      : new THREE.Color(0.06, 0.25, 0.30);
    let shallow = planet
      ? planet.liquidColor.clone().lerp(new THREE.Color(0.16, 0.72, 0.62), 0.38)
      : new THREE.Color(0.12, 0.56, 0.62);
    if (planet?.oceanClimate) {
      deep.setRGB(...planet.oceanClimate.scatter);
      shelf = deep.clone().multiplyScalar(1.05).add(
        new THREE.Color(txNorm[0] * 0.13, txNorm[1] * 0.13, txNorm[2] * 0.13));
      const sand = planet?.pal?.land?.[0]?.c;
      if (sand) {
        const sandTx = new THREE.Color(
          sand.r * Math.exp(-absorption[0] * 4.5),
          sand.g * Math.exp(-absorption[1] * 4.5),
          sand.b * Math.exp(-absorption[2] * 4.5),
        );
        shallow = shelf.clone().multiplyScalar(1.45).lerp(sandTx, 0.36);
      } else {
        shallow = shelf.clone().multiplyScalar(1.55);
      }
    }
    return { absorption, deep, shelf, shallow };
  };
  const initialOptics = resolveOceanOptics();
  const shelfSpan = THREE.MathUtils.clamp(
    (planet?.palU?.seaDepthSpan || (planet?.hAmp || 8000) * 0.04) * clarity,
    140, 560,
  );

  const seaState = planet?.oceanClimate?.seaState
    || OCEAN_ARCHETYPES[planet?.oceanClimate?.archetype]
    || OCEAN_ARCHETYPES['temperate-swell'];
  const oceanFrame = new OceanRenderFrame(planet);
  const windBands = windSeaBands(planet.seed, planet.gravity || 9.81, seaState);
  const shore = createShoreReflection(material, planet);
  const region = new THREE.Vector3();
  const drawUniforms = {
    ...oceanFrame.uniforms,
    uNearPatchCenter: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
    uNearPatchRadius: { value: 0 },
    uRippleCount: { value: 0 },
    uRippleLow: { value: new THREE.Vector3() },
    uRippleHigh: { value: new THREE.Vector3() },
    uDeepC: { value: initialOptics.deep.clone() },
    uShelfC: { value: initialOptics.shelf.clone() },
    uShallowC: { value: initialOptics.shallow.clone() },
    uAbsorption: { value: new THREE.Vector3(...initialOptics.absorption) },
    uShelfSpan: { value: shelfSpan },
    uBiologicalActivity: { value: (planet?.oceanClimate?.composition === 'bioluminescent'
      || planet?.oceanClimate?.archetype === 'abyssal-biolum')
      ? (planet.oceanClimate.biologicalActivity || 0.8) : 0 },
    uWindRows: { value: windBands.flatMap(band => [band.rowU, band.rowV]) },
    uWaterSssColor: { value: new THREE.Vector3(...seaState.sssColor) },
    uWaterSssStrength: { value: seaState.sssStrength },
    uWaterLangmuir: { value: seaState.langmuirStrength },
    uWaterWhitecap: { value: new THREE.Vector2(seaState.whitecapStrength, seaState.whitecapThreshold) },
    uWaterOpticsParams: {
      value: new THREE.Vector4(
        seaState.glitterSharpness,
        seaState.fresnelContrast,
        seaState.capillaryAmp,
        seaState.swellSteepness,
      ),
    },
    uWaterBiolumColor: { value: new THREE.Vector3(...seaState.biolumColor) },
    uWaterUnderScatter: { value: new THREE.Vector3(...seaState.underwaterScatter) },
  };
  drawUniforms.uOceanModes = { value: oceanField.modes.map((mode) =>
    new THREE.Vector4(...mode.axis, mode.k)) };
  drawUniforms.uOceanPhases = { value: oceanField.modes.map(() => new THREE.Vector2()) };
  drawUniforms.uOceanNormalization = { value: oceanField.normalization };
  drawUniforms.uOceanHeight = { value: 2 };
  drawUniforms.uOceanTime = { value: 0 };
  // The shared tile contains broad noise features; its extra UV multiplier
  // previously stretched "short" facets across tens of metres. Resolve the
  // missing metre-scale band, with CPU phases and mip filtering unchanged.
  const detailFrame = createOceanDetailFrame(THREE.MathUtils.clamp(waveScale * 0.92, 0.028, 0.066) * 8);
  drawUniforms.uOceanDetailOffsets = { value: detailFrame.channels.map(() => new THREE.Vector4()) };
  if (tidalField) {
    for (const name of ['Axis', 'Side', 'Up', 'Offset']) drawUniforms[`uTidal${name}`] = { value: new THREE.Vector3() };
    drawUniforms.uTidalShape = { value: new THREE.Vector4() };
    drawUniforms.uTidalDepthRatio = { value: tidalField.depthRatio };
  }
  material.userData.oceanWaveField = oceanField;
  material.userData.oceanTidalField = tidalField;
  material.userData.oceanSamplingAnchor = oceanFrame.anchor;
  material.userData.oceanEye = oceanFrame.view.origin;
  material.userData.syncOceanField = () => {
    // Incident waves are independent of asynchronous patch publication.
    const center = oceanFrame.view.origin;
    const seconds = oceanSeconds(planet.weatherHours || 0);
    drawUniforms.uOceanTime.value = seconds;
    oceanDetailOffsets(detailFrame, oceanFrame.anchor).forEach((offset, i) =>
      drawUniforms.uOceanDetailOffsets.value[i].set(...offset));
    updateWindSea(windBands, oceanFrame.anchor, seconds);
    const phases = oceanWavePhases(oceanField, oceanFrame.anchor, seconds);
    for (let i = 0; i < phases.length; i++) drawUniforms.uOceanPhases.value[i].set(...phases[i]);
    if (tidalField) {
      const state = oceanTidalEventUniforms(tidalField, oceanFrame.anchor, seconds);
      for (const name of ['Axis', 'Side', 'Up', 'Offset']) {
        drawUniforms[`uTidal${name}`].value.set(...state[name.toLowerCase()]);
      }
      drawUniforms.uTidalShape.value.set(...state.shape);
    }
    if (center.lengthSq() > 1) {
      const state = planet.oceanAt?.(region.copy(center).normalize());
      if (state) {
        drawUniforms.uOceanHeight.value = state.offshoreSignificantHeight;
        // Short wind ripples respond immediately. Long swells persist through lulls.
        drawUniforms.uWaterOpticsParams.value.z = seaState.capillaryAmp
          * (0.62 + 0.84 * THREE.MathUtils.smoothstep(state.surfaceWindSpeed, 0, 15));
        if (drawUniforms.uBiologicalActivity) {
          drawUniforms.uBiologicalActivity.value = state.bioluminescence;
        }
        material.userData.oceanState = state;
        material.userData.waterProfile.spectrum.significantHeight = state.offshoreSignificantHeight;
        material.userData.waterProfile.spectrum.amplitudes = oceanField.modes.map((mode) =>
          mode.weight * oceanField.normalization * state.offshoreSignificantHeight);
      }
    }
  };
  material.userData.syncOceanField();
  const interactionPixels = new Float32Array(WATER_IMPULSE_CAP * 3 * 4);
  const interactionTexture = new THREE.DataTexture(
    interactionPixels, WATER_IMPULSE_CAP, 3, THREE.RGBAFormat, THREE.FloatType,
  );
  interactionTexture.name = `water-interactions:${planet?.name || planet?.seed || 'water'}`;
  interactionTexture.minFilter = THREE.NearestFilter;
  interactionTexture.magFilter = THREE.NearestFilter;
  interactionTexture.generateMipmaps = false;
  interactionTexture.colorSpace = THREE.NoColorSpace;
  let uploadedRippleCount = -1;
  const rippleCorner = new THREE.Vector3();
  const syncWaterInteractionTexture = () => {
    // Pack only live impulses at the start of the texture. Most frames have no
    // contact at all; bounding the shader loops avoids dozens of dependent
    // texture reads per ocean pixel while retaining the complete 12-event
    // wake/impact budget when the ship actually touches water.
    const low = drawUniforms.uRippleLow.value.setScalar(1e9);
    const high = drawUniforms.uRippleHigh.value.setScalar(-1e9);
    let packedIndex = 0;
    for (let sourceIndex = 0; sourceIndex < WATER_IMPULSE_CAP; sourceIndex++) {
      const data = waterInteraction.data[sourceIndex];
      if (data.z <= 0.001 || waterInteraction.planetId !== planet.seed) continue;
      const direction = waterInteraction.directions[sourceIndex];
      const position = waterInteraction.positions[sourceIndex];
      let offset = packedIndex * 4;
      const anchor = oceanFrame.anchor;
      interactionPixels[offset] = position.x - anchor.x;
      interactionPixels[offset + 1] = position.y - anchor.y;
      interactionPixels[offset + 2] = position.z - anchor.z;
      interactionPixels[offset + 3] = waterInteraction.spans[sourceIndex];
      // Conservative support of the oldest cross-section, including the
      // soft end cap. Cull before fetching any texels in either stage.
      const age = data.x + Math.max(0, direction.w - 1);
      const reach = direction.w > 0.5
        ? 26 + 11 * age + data.y * age / (1 + 0.52 * age)
        : 45 + data.y * age;
      rippleCorner.subVectors(position, anchor).addScalar(-reach);
      low.min(rippleCorner);
      low.min(rippleCorner.addScaledVector(direction, -waterInteraction.spans[sourceIndex]));
      rippleCorner.subVectors(position, anchor).addScalar(reach);
      high.max(rippleCorner);
      high.max(rippleCorner.addScaledVector(direction, -waterInteraction.spans[sourceIndex]));
      offset = (WATER_IMPULSE_CAP + packedIndex) * 4;
      interactionPixels[offset] = data.x;
      interactionPixels[offset + 1] = data.y;
      interactionPixels[offset + 2] = data.z;
      interactionPixels[offset + 3] = data.w;
      offset = (WATER_IMPULSE_CAP * 2 + packedIndex) * 4;
      interactionPixels[offset] = direction.x;
      interactionPixels[offset + 1] = direction.y;
      interactionPixels[offset + 2] = direction.z;
      interactionPixels[offset + 3] = direction.w;
      packedIndex++;
    }
    drawUniforms.uRippleCount.value = packedIndex;
    if (packedIndex === 0 && uploadedRippleCount === 0) return;
    uploadedRippleCount = packedIndex;
    interactionTexture.needsUpdate = true;
  };
  syncWaterInteractionTexture();
  // onBeforeCompile can run more than once for light/render variants. Every
  // variant must retain the same mutable draw controls; pointing debug/runtime
  // code at whichever Shader happened to compile last made A/B gates and the
  // near-patch selector update a non-rendered uniform set.
  material.userData.waterUniforms = drawUniforms;
  material.defaultAttributeValues ||= {};
  material.defaultAttributeValues.aWaterCell = [144];
  material.userData.waterInteractionTexture = interactionTexture;
  material.userData.syncWaterInteractionTexture = syncWaterInteractionTexture;
  const previousWaterDraw = material.onBeforeRender;
  material.onBeforeRender = function (renderer, scene, camera, ...args) {
    previousWaterDraw?.call(this, renderer, scene, camera, ...args);
    const rebased = oceanFrame.sync(camera, drawUniforms.uNearPatchRadius.value > 0
      ? drawUniforms.uNearPatchCenter.value : null);
    if (rebased || drawUniforms.uOceanTime.value !== oceanSeconds(planet.weatherHours || 0)) {
      material.userData.syncOceanField();
      syncWaterInteractionTexture();
    }
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, oceanFrame.uniforms, shore);
    const cloudTex = planet.cloudShadowTex || blankTexture();
    const sky = planet?.skyColor || new THREE.Color(0.25, 0.4, 0.55);
    shader.uniforms.uDetailTex = { value: tex };
    shader.uniforms.uTime = drawUniforms.uOceanTime;
    shader.uniforms.uWaveS = { value: waveScale };
    shader.uniforms.uSwell = { value: planet?.waterStyle?.swell || 1 };
    shader.uniforms.uFoamK = { value: planet?.waterStyle?.foam || 1 };
    shader.uniforms.uDeepC = drawUniforms.uDeepC;
    shader.uniforms.uShelfC = drawUniforms.uShelfC;
    shader.uniforms.uShallowC = drawUniforms.uShallowC;
    shader.uniforms.uAbsorption = drawUniforms.uAbsorption;
    shader.uniforms.uShelfSpan = drawUniforms.uShelfSpan;
    shader.uniforms.uBiologicalActivity = drawUniforms.uBiologicalActivity;
    shader.uniforms.uWindRows = drawUniforms.uWindRows;
    shader.uniforms.uWindSea = { value: windSeaTexture() };
    shader.uniforms.uWaterSssColor = drawUniforms.uWaterSssColor;
    shader.uniforms.uWaterSssStrength = drawUniforms.uWaterSssStrength;
    shader.uniforms.uWaterLangmuir = drawUniforms.uWaterLangmuir;
    shader.uniforms.uWaterWhitecap = drawUniforms.uWaterWhitecap;
    shader.uniforms.uWaterOpticsParams = drawUniforms.uWaterOpticsParams;
    shader.uniforms.uWaterBiolumColor = drawUniforms.uWaterBiolumColor;
    shader.uniforms.uWaterUnderScatter = drawUniforms.uWaterUnderScatter;
    shader.uniforms.uWaterCloudR = {
      value: Math.max(planet.seaRadius + 1200,
        (planet.R || planet.seaRadius) + (planet.cloudRenderLayer?.minAltitudeMeters ?? 1800) + 900),
    };
    shader.uniforms.uNearPatchCenter = drawUniforms.uNearPatchCenter;
    shader.uniforms.uNearPatchRadius = drawUniforms.uNearPatchRadius;
    for (const name of ['uOceanModes', 'uOceanPhases', 'uOceanNormalization', 'uOceanHeight', 'uOceanDetailOffsets']) {
      shader.uniforms[name] = drawUniforms[name];
    }
    for (const [name, uniform] of Object.entries(drawUniforms)) {
      if (name.startsWith('uTidal')) shader.uniforms[name] = uniform;
    }
    shader.uniforms.uSkyZenith = {
      value: sky.clone().multiply(new THREE.Color(0.3, 0.42, 0.78)),
    };
    shader.uniforms.uSkyHorizon = { value: sky.clone() };
    shader.uniforms.uDay = { value: 1 };
    shader.uniforms.uSunset = { value: 0 };
    shader.uniforms.uSunDir = {
      value: planet?.sunDirLocal?.clone() || new THREE.Vector3(0, 1, 0),
    };
    shader.uniforms.uSunColor = { value: new THREE.Color(1, 0.94, 0.82) };
    shader.uniforms.uSunEnergy = { value: 1 };
    shader.uniforms.uSecondarySunDir = { value: new THREE.Vector3(0, 1, 0) };
    shader.uniforms.uSecondarySunColor = { value: new THREE.Color(1, 1, 1) };
    shader.uniforms.uSecondarySunEnergy = { value: 0 };
    shader.uniforms.uCloudTex = { value: cloudTex };
    shader.uniforms.uCloudK = { value: planet.cloudMesh ? 0.72 : 0 };
    shader.uniforms.uCloudMat = { value: new THREE.Matrix3() };
    shader.uniforms.uEclipseEnabled = { value: planet.eclipseOccluder ? 1 : 0 };
    shader.uniforms.uEclipseCenter = {
      value: planet.eclipseOccluder?.centerLocal?.clone() || new THREE.Vector3(),
    };
    shader.uniforms.uEclipseRadius = { value: planet.eclipseOccluder?.radius || 1 };
    shader.uniforms.uEclipseStarAngle = {
      value: planet.eclipseOccluder?.starAngularRadius || 0,
    };
    shader.uniforms.uRippleTex = { value: interactionTexture };
    shader.uniforms.uRippleCount = drawUniforms.uRippleCount;
    shader.uniforms.uRippleLow = drawUniforms.uRippleLow;
    shader.uniforms.uRippleHigh = drawUniforms.uRippleHigh;
    // A material can have several live programs (shadow/light/fog variants).
    // Environment updates must reach every one, not only the last compilation.
    for (const [name, uniform] of Object.entries(shader.uniforms)) {
      if (!name.startsWith('u')) continue;
      drawUniforms[name] ||= uniform;
      shader.uniforms[name] = drawUniforms[name];
    }
    material.userData.waterCloudTexture = shader.uniforms.uCloudTex;
    shader.uniforms.uCloudSynoptic = { value: planet.weatherField?.synoptic ? 1 : 0 };
    material.userData.shader = shader;
    installSurfaceAtmosphere(material, planet, shader);
  };
  material.customProgramCacheKey = () => `water-regional-wave-field-v39-storm-wash:false:${tidalField ? 'tidal' : 'ordinary'}`;
  return prepareSurfaceAtmosphere(material, planet);
}

// Procedural cloud coverage evaluated per-FRAGMENT: a texture-based fBm
// with an analytic threshold. A baked cloud texture shows its texels as
// hard squares from orbit; this is smooth at every distance.
export function applyCloudField(material, coverage, offX, offY, offZ, relief = 0,
  weatherMap = null, localLayer = null) {
  const tex = detailTexture();
  if (!tex) return material;
  const weatherTex = weatherMap || cloudSystemTexture(offX, offY, offZ);
  material.userData.weatherSystemTexture = weatherTex;
  material.userData.weatherSystemTextureOwned = !weatherMap;
  const weatherUniform = { value: weatherTex };
  material.userData.weatherSystemTextureNode = weatherUniform;
  const surfaceUniform = { value: localLayer?.surfaceAtlas || weatherTex };
  material.userData.surfaceSystemTextureNode = surfaceUniform;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCloudNoise = { value: tex };
    shader.uniforms.uWeatherSystem = weatherUniform;
    shader.uniforms.uWeatherReady = { value: weatherMap ? 1 : 0 };
    shader.uniforms.uSurfaceAtlas = surfaceUniform;
    shader.uniforms.uLocalLayer = { value: localLayer ? 1 : 0 };
    shader.uniforms.uLayerHigh = { value: localLayer?.high ? 1 : 0 };
    shader.uniforms.uSurfaceRange = { value: localLayer?.surfaceRange || 1 };
    shader.uniforms.uDeckBaseAltitude = { value: localLayer?.baseAltitude || 0 };
    shader.uniforms.uSurfaceSpin = { value: new THREE.Matrix3() };
    shader.uniforms.uCov0 = { value: 0.55 - coverage * 0.24 };
    shader.uniforms.uCov1 = { value: 0.86 - coverage * 0.14 };
    shader.uniforms.uCOff = { value: new THREE.Vector3(offX, offY, offZ) };
    shader.uniforms.uCloudRelief = { value: relief };
    // the shell fades away as the camera nears its own altitude — the
    // transit white-out fog takes over, so you fly THROUGH, never POP through
    shader.uniforms.uCamProx = { value: 1 };
    // The same angular pattern that reads as weather systems from orbit would
    // become continent-wide streaks when viewed from inside the shell. Blend
    // toward a denser inexpensive field for the low-tier surface sky.
    shader.uniforms.uSurfaceView = { value: 0 };
    // sun direction in the deck's own (rotating) frame, for self-shadowing
    shader.uniforms.uCSun = { value: new THREE.Vector3(0, 1, 0) };
    Object.assign(shader.uniforms, cloudDeckLightUniforms());
    material.userData.shader = shader;
    material.userData.light?.(shader.uniforms);
  };
  material.customProgramCacheKey = () => `cloud-field-v8-local:${localLayer ? (localLayer.high ? 'high' : 'low') : 'legacy'}`;
  webgpuPort('cloud-field')?.(material);
  return material;
}

// Wind: vegetation bends with a per-instance phase, stronger toward the tip.
// all scatter props share this scale: 1 on the ground, easing to 0 as the
// camera climbs out — thousands of props must never blink out in one frame
export const GROW = { value: 1 };
export const FOLIAGE_DAY = { value: 1 };
export const FOLIAGE_SUN_DIR = { value: new THREE.Vector3(0, 1, 0) };
export const FOLIAGE_SUN_RADIANCE = { value: new THREE.Color(1.0, 0.94, 0.82) };
export const FOLIAGE_SKY_FILL = { value: new THREE.Color(0.22, 0.36, 0.62) };

export function applyWindSway(material, amount, foliageLighting = false, frame = null) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = TIME;
    shader.uniforms.uGrow = GROW;
    shader.uniforms.uFoliageDay = FOLIAGE_DAY;
    shader.uniforms.uFoliageSunDir = FOLIAGE_SUN_DIR;
    shader.uniforms.uFoliageSunRadiance = FOLIAGE_SUN_RADIANCE;
    shader.uniforms.uFoliageSkyFill = FOLIAGE_SKY_FILL;
    shader.uniforms.uSway = { value: amount };
    shader.uniforms.uWind = { value: WIND };
    shader.uniforms.uWindAxis = { value: WIND_AXIS };
    shader.uniforms.uBendPos = { value: surfaceInteraction.positions };
    shader.uniforms.uBendData = { value: surfaceInteraction.data };
    shader.uniforms.uWindPhase = { value: new THREE.Vector4() };
    shader.uniforms.uWindFlutterPhase = { value: 0 };
    shader.uniforms.uScatterCam = { value: new THREE.Vector3() };
    shader.uniforms.uScatterFade = { value: new THREE.Vector2(0, 0) };
    shader.uniforms.uScatterBlend = { value: new THREE.Vector2(0, 0) };
    Object.assign(shader.uniforms, disturbanceUniforms());
    if (frame) Object.assign(shader.uniforms, frame.uniforms);
    if (foliageLighting) {
    } else if (material.vertexColors) {
    }
  };
  // uSway carries the exact sway amplitude as a uniform; GLSL only branches on
  // amount > 0, so keying by boolean avoids compiling separate identical
  // programs for grassNear / grassMid / grassFar.
  material.customProgramCacheKey = () => 'wind-sway-v9-physical-sss-' + (amount > 0 ? 'sway' : 'rigid') + '-' + (foliageLighting ? (material.map ? 'card' : 'leaf') : 'solid');
  return material;
}

let _terrainDepthMat = null;

/**
 * Shared morph-aware depth material for shadow-casting terrain chunks so
 * directional shadows follow aLodMorph displacements without perimeter seams.
 */
export function terrainDepthMaterial() {
  if (_terrainDepthMat) return _terrainDepthMat;
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.customProgramCacheKey = () => 'terrain-lod-depth-v1';
  mat.onBeforeCompile = (shader) => {
  };
  _terrainDepthMat = mat;
  return mat;
}
