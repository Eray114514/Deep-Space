import { terrainDetailDomains, terrainDetailGLSL, bindTerrainDetailFrame } from './terrain-detail-frame.js';
import { installSurfaceAtmosphere, prepareSurfaceAtmosphere } from './surface-atmosphere.js';
import { cloudDeckLightShader, cloudDeckLightUniforms, deckCloudShader } from './cloud-deck-light.js';
import { COVERAGE_RAMP, weatherAtlasGLSL } from './cloud/weather-atlas.js';
import { hasSurfaceCloudMedium } from './cloud/surface-clouds.js';
import { webgpuPort } from './webgpu/registry.js';
import { regolithShader, terrainFieldShader } from './regolith-shader.js';
// Shader-level beauty: a shared procedural detail texture, triplanar
// micro-detail on terrain (so close-up ground has grain, not flat vertex
// color), animated water normals, and wind sway for vegetation.
// All injected via onBeforeCompile — no custom materials, three.js keeps
// doing lights/shadows/morphs/fog for us.

import * as THREE from 'three';
import { DISTURBANCE_GLSL, disturbanceUniforms } from './vegetation/disturbance.js';
import { Simplex } from './noise.js';
import { makeRng } from './rng.js';
import { WATER_IMPULSE_CAP, waterInteraction, oceanWashGLSL } from './water-interaction.js';
import { SURFACE_INTERACTION_CAP, surfaceInteraction } from './surface-interaction.js';
import { surfaceMaterialSlots } from './surface-materials.js';
import { terrainScans } from './terrain-scan-layers.js';
import { windSeaTexture, windSeaBands, updateWindSea } from './ocean-spectrum.js';
import { createShoreReflection } from './ocean-shore.js';
import { createOceanWaveField, oceanWavePhases, oceanWaveGLSL } from './ocean-wave-field.js';
import { OCEAN_ARCHETYPES } from './ocean-climate.js';
import { oceanSeconds } from './ocean-clock.js';
import { createOceanDetailFrame, oceanDetailOffsets, oceanDetailGLSL } from './ocean-detail-frame.js';
import { OceanRenderFrame, oceanRenderFrameGLSL } from './ocean-render-frame.js';
import { createOceanTidalEvent, oceanTidalEventUniforms, oceanTidalEventGLSL } from './ocean-tidal-event.js';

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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        attribute vec3 aLocal;
        attribute vec3 aMat;
        attribute vec2 aSurfaceHeight;
        attribute vec4 aExtra;
        attribute vec3 aPositionDelta;
        attribute vec3 aNormalDelta;
        attribute vec3 aMatDelta;
        attribute vec4 aExtraDelta;
        attribute float aLodMorph;
        varying float vSurfaceHeight;
        varying vec3 vLocalPos;
        varying vec3 vLocalNrm;
        varying vec3 vRadialView;
        varying vec3 vMat;
        varying vec4 vExtra;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        objectNormal = normalize(objectNormal + aNormalDelta * aLodMorph);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += aPositionDelta * aLodMorph;
        vSurfaceHeight = aSurfaceHeight.x + aSurfaceHeight.y * aLodMorph;
        vLocalPos = aLocal + aPositionDelta * aLodMorph;
        vLocalNrm = normalize(normal + aNormalDelta * aLodMorph);
        vRadialView = normalize(normalMatrix * normalize(vLocalPos));
        vMat = aMat + aMatDelta * aLodMorph;
        vExtra = aExtra + aExtraDelta * aLodMorph;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetailTex;
        uniform float uTime;
        uniform float uSeaCausticK;
        uniform vec3 uSeaAbsorption;
        uniform vec3 uSeaScatter;
        uniform sampler2D uGrassColor;
        ${weatherAtlasGLSL}
        uniform sampler2D uGrassNormal;
        uniform sampler2D uGrassOrm;
        uniform sampler2D uRockColor;
        uniform sampler2D uRockNormal;
        uniform sampler2D uRockRoughness;
        uniform float uEarthLike;
        uniform float uDetailK;
        uniform float uMacroK;
        ${terrainDetailGLSL(detailDomains)}
        uniform sampler2D uCloudTex;
        uniform float uCloudK, uCloudSynoptic;
        uniform mat3 uCloudMat;
        uniform float uEclipseEnabled;
        uniform vec3 uEclipseCenter;
        uniform float uEclipseRadius;
        uniform float uEclipseStarAngle;
        uniform vec3 uEclipseSunDir;
        uniform float uSnowK;
        uniform vec3 uSnowColor;
        uniform float uSnowLine;
        uniform float uSnowBand;
        uniform float uSnowCap;
        uniform float uPlanetR;
        uniform float uLandT[7];
        uniform vec3 uLandC[7];
        uniform float uLandN;
        uniform float uSeaT[7];
        uniform vec3 uSeaC[7];
        uniform float uSeaN;
        uniform float uHasSea;
        uniform float uT0;
        uniform float uTSpan;
        uniform float uTCurve;
        uniform vec3 uMeadowC;
        uniform float uSeaDepthSpan;
        uniform vec3 uRockC;
        uniform float uSlopeLo;
        uniform float uSlopeHi;
        uniform vec3 uCanopySun, uCanopyC;
        uniform vec3 uForestC;
        uniform vec3 uBlotchC;
        uniform vec3 uStripeA;
        uniform vec3 uStripeB;
        uniform float uStripeK;
        uniform float uExtraMode;
        uniform vec3 uExtraC;
        uniform float uMistK;
        uniform float uMistH;
        uniform vec3 uMistColor;
        varying float vSurfaceHeight;
        varying vec3 vLocalPos;
        varying vec3 vLocalNrm;
        varying vec3 vRadialView;
        varying vec3 vMat;
        varying vec4 vExtra;
        float gSnowW = 0.0;
        float gAlpineRelief = 0.0;
        float gRockRelief = 0.0;
        vec3 gRockSlope = vec3(0.0);
        float gRockWeight = 0.0;
        float gMeadow = 0.0;
        float gSlopeBreak = 0.0;
        float gPatch = 0.0;
        vec3 gReliefDrift = vec3(0.0);
        float gShoreWet = 0.0;
        float gSand = 0.0;
        float gSurfaceRoughness = 0.82;
        float eclipseVisibility(vec3 samplePosition) {
          if (uEclipseEnabled < 0.5) return 1.0;
          vec3 toOccluder = uEclipseCenter - samplePosition;
          float distanceToOccluder = length(toOccluder);
          if (distanceToOccluder <= uEclipseRadius) return 0.0;
          float angularRadius = asin(clamp(
            uEclipseRadius / distanceToOccluder, 0.0, 0.9999));
          float separation = acos(clamp(dot(normalize(toOccluder),
            normalize(uEclipseSunDir)), -1.0, 1.0));
          float penumbra = max(uEclipseStarAngle, 0.00002);
          return smoothstep(max(angularRadius - penumbra, 0.0),
            angularRadius + penumbra, separation);
        }
        vec2 surfaceMaterialUv(vec3 p, vec3 n, vec4 domain) {
          vec3 an = abs(n);
          vec3 q = p * domain.w + domain.xyz;
          if (an.x > an.y && an.x > an.z) return q.yz;
          if (an.y > an.z) return q.zx;
          return q.xy;
        }
        vec3 triScanSample(sampler2D tex, vec3 q, vec3 weights, vec2 bend, vec3 meanColor) {
          vec3 sampleColor = texture2D(tex, q.yz + bend).rgb * weights.x
            + texture2D(tex, q.zx + bend).rgb * weights.y
            + texture2D(tex, q.xy + bend).rgb * weights.z;
          return sampleColor / max(meanColor, vec3(0.02));
        }
        float triDetail(vec3 p, vec3 w, vec4 domain, int ch) {
          vec3 q = p * domain.w + domain.xyz;
          vec2 a = texture2D(uDetailTex, q.yz).rg;
          vec2 b = texture2D(uDetailTex, q.zx).rg;
          vec2 c = texture2D(uDetailTex, q.xy).rg;
          vec2 m = a * w.x + b * w.y + c * w.z;
          return ch == 0 ? m.r : m.g;
        }
        // Same planet-anchored deformation as the WebGPU terrain pass.
        vec3 terrainReliefDrift(vec3 p) {
          vec3 q = p * terrainHeath.w + terrainHeath.xyz;
          vec2 a = textureLod(uDetailTex, q.yz, 4.0).rg - 0.5;
          vec2 b = textureLod(uDetailTex, q.zx + vec2(0.35, 0.61), 4.0).rg - 0.5;
          vec2 c = textureLod(uDetailTex, q.xy + vec2(0.74, 0.23), 4.0).rg - 0.5;
          return vec3(a.x + b.y, b.x + c.y, c.x + a.y) * 8.5;
        }
        float terrainHash(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }
        ${terrainFieldShader(false)}
        float terrainRegionalField(vec3 p) {
          // Rotate the second octave and warp its coordinates. Unlike a
          // repeating triplanar tile this field has no kilometre-sized stamp
          // for an orbiting camera to resolve as a woven lattice.
          float broad = terrainField(p * 0.000035);
          vec3 rotated = vec3(dot(p, vec3(0.36, 0.48, -0.8)),
            dot(p, vec3(-0.8, 0.60, 0.0)), dot(p, vec3(0.48, 0.64, 0.60)));
          float regional = terrainField(rotated * 0.00032 + broad * 2.4);
          float drainage = terrainField(rotated.yzx * 0.0011 + regional * 3.1);
          float fine = terrainField(rotated.zxy * 0.0037 + drainage * 1.8);
          return broad * 0.38 + regional * 0.30 + drainage * 0.20 + fine * 0.12;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          // ---- the palette, per-pixel: exact height & slope, so coasts,
          // depth gradients and rock bands stay crisp at every distance
          vec3 nd = normalize(vLocalPos);
          float hgt = vSurfaceHeight;
          float bankBreakup = 0.0;
          float canopyPaint = 0.0;
          vec3 patchDrift = vec3(0.0);
          float slope = 1.0 - clamp(dot(normalize(vLocalNrm), nd), 0.0, 1.0);
          // Keep the authored forest, soil and rock provinces visible from
          // orbit too. The old distance mask removed their identity to hide
          // discontinuous source fields; those fields are continuous now.
          float vertexFieldFade = 1.0;
          float viewDist = length(vViewPosition);
          float driftK = 1.0 - smoothstep(9500.0, 24000.0, viewDist);
          if (driftK > 0.0) gReliefDrift = terrainReliefDrift(terrainDetailPosition()) * driftK;
          // From a full-disk orbit one terrain cell is several kilometres and
          // the mesh cannot carry the coast's bays and islets, so the shore
          // came out as the smooth outline of the coarsest octaves. Roughen
          // the height the palette reads (never the geometry) near the
          // waterline, and hand back to the real surface on approach.
          float coastFar = smoothstep(260000.0, 900000.0, viewDist) * uHasSea;
          if (coastFar > 0.001) {
            vec3 cq = vLocalPos / uPlanetR;
            float cn = (terrainField(cq * 97.0 + 1.3) - 0.5)
              + (terrainField(cq.yzx * 223.0 + 4.1) - 0.5) * 0.62
              + (terrainField(cq.zxy * 541.0 + 8.7) - 0.5) * 0.36;
            float band = 1.0 - smoothstep(0.0, uTSpan * 0.03, abs(hgt - uT0));
            hgt += cn * uTSpan * 0.011 * coastFar * band;
          }
          float pixelMetres = max(length(dFdx(vViewPosition)), length(dFdy(vViewPosition)));
          vec3 base;
          if (uHasSea > 0.5 && hgt < uT0) {
            float t = clamp(1.0 - (uT0 - hgt) / uSeaDepthSpan, 0.0, 1.0);
            base = uSeaC[0];
            for (int i = 1; i < 7; i++) {
              if (float(i) >= uSeaN) break;
              base = mix(base, uSeaC[i],
                clamp((t - uSeaT[i - 1]) / max(uSeaT[i] - uSeaT[i - 1], 1e-5), 0.0, 1.0));
            }
            float seabedDepth = uT0 - hgt;
            float shelf = (1.0 - smoothstep(2.0, 42.0, seabedDepth))
              * (1.0 - smoothstep(3500.0, 7500.0, viewDist));
            if (shelf > 0.001) {
              vec3 seaW = pow(abs(normalize(vLocalNrm)), vec3(4.0));
              seaW /= max(seaW.x + seaW.y + seaW.z, 1e-5);
              float sediment = triDetail(terrainDetailPosition(), seaW, terrainSediment, 0)
                * 0.58 + triDetail(terrainDetailPosition(), seaW, terrainSedimentFine, 1) * 0.42;
              float rippleBars = smoothstep(0.28, 0.72,
                triDetail(terrainDetailPosition(), seaW, terrainRipple, 1));
              vec3 shelfSand = uLandC[0]
                * (0.46 + sediment * 0.48 + rippleBars * 0.18);
              base = mix(base, shelfSand, shelf * 0.88);
            }
          } else {
            float t = pow(clamp((hgt - uT0) / uTSpan, 0.0, 1.0), uTCurve);
            base = uLandC[0];
            for (int i = 1; i < 7; i++) {
              if (float(i) >= uLandN) break;
              base = mix(base, uLandC[i],
                clamp((t - uLandT[i - 1]) / max(uLandT[i] - uLandT[i - 1], 1e-5), 0.0, 1.0));
            }
            // ---- climate mosaic, per pixel. Elevation alone painted every
            // lowland one green. Moisture and a latitude/altitude temperature
            // decide between dry steppe, grassland and woodland, and two
            // finer fields break the woodland edge into stands and clearings
            // so the pattern holds from orbit down to low flight.
            vec3 climateP = vLocalPos / uPlanetR;
            float moistBroad = terrainField(climateP * 2.7 + vec3(7.3, 1.9, 4.1));
            float moistMid = terrainField(vec3(dot(climateP, vec3(0.36, 0.48, -0.8)),
              dot(climateP, vec3(-0.8, 0.60, 0.0)), dot(climateP, vec3(0.48, 0.64, 0.60))) * 11.0 + moistBroad * 2.0);
            float moistFine = terrainField(climateP.yzx * 47.0 + moistMid * 1.7);
            float moisture = moistBroad * 0.5 + moistMid * 0.32 + moistFine * 0.18;
            // circulation: a dry belt either side of the equator, wet tropics
            float sinLat = abs(nd.y);
            float dryBelt = exp(-pow((sinLat - 0.42) / 0.13, 2.0));
            moisture += 0.1 * exp(-pow(sinLat / 0.16, 2.0)) - 0.2 * dryBelt;
            float standField = terrainField(vLocalPos.zxy * 0.00052) * 0.6
              + terrainField(vLocalPos * 0.0031 + 3.7) * 0.4;
            float chill = smoothstep(0.55, 0.92, abs(nd.y) + t * 0.5);
            float forestW = uExtraMode == 2.0 ? 0.0 : clamp(vExtra.x / 0.85, 0.0, 1.0);
            if (uEarthLike > 0.5) {
              // woodland mapped on the CPU (where trees are planted) keeps a
              // forest floor whatever the per-pixel moisture says
              float wooded = smoothstep(0.12, 0.4, forestW);
              float dryW = (1.0 - smoothstep(0.24, 0.42, moisture)) * (1.0 - wooded);
              vec3 steppe = mix(base, uMeadowC * vec3(1.12, 0.98, 0.68), 0.45);
              base = mix(base, steppe, dryW * 0.52);
              // the driest country is bare: pale sand and ochre rock
              float aridW = (1.0 - smoothstep(0.08, 0.22, moisture)) * (1.0 - wooded);
              base = mix(base, mix(uRockC, uLandC[0], 0.45) * vec3(0.98, 0.90, 0.74), aridW * 0.72);
              // Terrestrial ground cover shares the rock and alpine limits
              // used by the planting biomes. Snow and beaches overlay it.
              gMeadow = (1.0 - aridW * 0.85) * (1.0 - dryW * 0.22) * (1.0 - chill)
                * (1.0 - smoothstep(uSlopeLo, uSlopeHi, slope)) * smoothstep(0.012, 0.05, t)
                * (1.0 - smoothstep(0.47, 0.61, t));
              vec3 tundra = mix(uRockC, base, 0.35) * vec3(0.96, 0.94, 0.9);
              base = mix(base, tundra, chill * 0.7);
              forestW = max(smoothstep(0.3, 0.62, forestW * 0.75 + (moisture - 0.5) * 0.9
                + (standField - 0.5) * 0.8) * (1.0 - chill * 0.8)
                * smoothstep(0.02, 0.07, t) * (1.0 - smoothstep(0.42, 0.56, t)),
                wooded * (0.6 + 0.4 * standField));
              // Ground around scattered tree groves shifts toward a fertile
              // mossy under-story instead of bare sand.
              float groveFloor = smoothstep(0.03, 0.40, vExtra.w) * (1.0 - chill);
              base = mix(base, mix(uMeadowC * 0.78, uForestC, 0.52), groveFloor * 0.55);
              base *= 0.9 + 0.2 * terrainField(vLocalPos.yxz * 0.00017 + 9.1);
              // wet country is deeper and bluer-green, dry country warmer
              float wetW = smoothstep(0.46, 0.7, moisture);
              base = mix(base, base * vec3(0.72, 0.9, 0.78), wetW * 0.6);
              // rainforest ground: darker, a deeper green
              base = mix(base, base * vec3(0.60, 0.86, 0.58), vExtra.y * smoothstep(0.10, 0.42, vExtra.w) * 0.7);
            } else {
              base *= 0.86 + 0.28 * moisture;
              forestW *= 0.85;
            }
            base = mix(base, uForestC, forestW * 0.85 * vertexFieldFade);
            // As trees thin with range, resolve crown groups and their sun-facing
            // shoulders on the terrain itself. Filter each scale by pixel footprint.
            float canopyCover = uEarthLike * smoothstep(0.08, 0.88, vExtra.w + (standField - 0.5) * 0.42)
              * smoothstep(35.0, 310.0, viewDist);
            if (canopyCover > 0.001) {
              vec3 sunTangent = uCanopySun - nd * dot(nd, uCanopySun);
              mat3 groveFrame = mat3(0.36, 0.48, -0.8, -0.8, 0.60, 0.0, 0.48, 0.64, 0.60);
              vec3 groveP = groveFrame * vLocalPos * 0.012 + standField * vec3(2.3, -3.1, 1.7);
              float grove = terrainField(groveP);
              float coarse = 1.0 - smoothstep(12.0, 68.0, pixelMetres);
              vec3 q = groveFrame * groveP.yzx * 5.42 + grove * vec3(-1.3, 1.6, 2.1);
              float crown = terrainField(q);
              float lit = crown - terrainField(q + groveFrame * (groveFrame * sunTangent).yzx * 0.58);
              float fine = 1.0 - smoothstep(2.5, 14.0, pixelMetres);
              float gaps = mix(0.84, 0.42 + 0.58 * smoothstep(0.18, 0.58, grove), coarse);
              float shoulders = grove - terrainField(groveP + groveFrame * sunTangent * 0.264);
              float sunlight = smoothstep(-0.01, 0.30, dot(nd, uCanopySun)) * vMat.z;
              vec3 leaves = uCanopyC * max(0.22, 0.88 + (standField - 0.5) * 0.85
                + coarse * ((grove - 0.5) * 1.1 + shoulders * 1.2 * sunlight)
                + fine * ((crown - 0.5) * 0.86 + lit * 1.6 * sunlight));
              canopyPaint = canopyCover * gaps;
              float sheltered = smoothstep(0.08, 0.61, -vMat.y) * smoothstep(700.0, 1600.0, viewDist);
              base = mix(base, leaves * mix(vec3(1.0), vec3(0.44, 0.57, 0.73), sheltered), canopyPaint);
            }
            // (on a temperate world the slot is the rainforest, not a blotch)
            if (uExtraMode != 2.0) base = mix(base, uBlotchC, vExtra.y * vertexFieldFade * (1.0 - uEarthLike));
            if (uStripeK > 0.001) base = mix(base,
              mix(uStripeA, uStripeB, vExtra.z), uStripeK * vertexFieldFade);
            if (uExtraMode > 2.5) {
              float sand = smoothstep(.05,.94,vExtra.z) * (1.0-smoothstep(.04,.18,slope));
              base *= mix(vec3(.43,.34,.31),vec3(1.13,1.14,1.07),sand)
                * (1.0 + (vExtra.w - 0.5) * mix(.36,.09,sand));
            }
            else if (uExtraMode == 1.0) base = mix(base, uExtraC,
              vExtra.w * vertexFieldFade);
            base = mix(base, uRockC, smoothstep(uSlopeLo, uSlopeHi, slope)
              * mix(0.18, 1.0, vertexFieldFade));
          }
          if (!(uHasSea > 0.5 && hgt < uT0)) {
            // ---- ground mottle from 30 m to 3 km: soil showing through
            // thin cover, greener hollows, paler rises. Each octave fades
            // out before it would alias, so nothing sparkles at altitude.
            vec4 fieldA = terrainFieldGradient(vLocalPos.zxy * 0.00041 + 5.3);
            vec4 fieldB = terrainFieldGradient(vLocalPos * 0.0019 + fieldA.w * 2.0);
            vec4 fieldC = terrainFieldGradient(vLocalPos.yzx * 0.0083 + fieldB.w * 1.5);
            vec4 fieldD = terrainFieldGradient(vLocalPos * 0.034 + 1.7);
            float mA = fieldA.w;
            float mB = fieldB.w;
            float mC = fieldC.w;
            float mD = fieldD.w;
            float fadeB = 1.0 - smoothstep(60000.0, 160000.0, viewDist);
            float fadeC = 1.0 - smoothstep(14000.0, 40000.0, viewDist);
            float fadeD = 1.0 - smoothstep(3000.0, 9000.0, viewDist);
            float mottle = (mA - 0.5) * 0.9 + (mB - 0.5) * 0.7 * fadeB
              + (mC - 0.5) * 0.5 * fadeC + (mD - 0.5) * 0.35 * fadeD;
            bankBreakup = (mA - 0.5) * 0.72 - mottle * 0.94;
            // Reuse the bedding fields as a height in metres. Apply the mask
            // after differentiation so a changing slope cannot emboss its edge.
            float rib = mB - 0.5 + (mC - 0.5) * 0.14;
            gRockRelief = (0.18 - sqrt(rib * rib + 0.0025)) * 65.0 + (mC - 0.5) * 14.0;
            gRockWeight = uEarthLike * smoothstep(0.055, 0.29, slope) * smoothstep(250.0, 950.0, viewDist)
              * (1.0 - smoothstep(11.0, 44.0, pixelMetres)) * (1.0 - smoothstep(9500.0, 13500.0, viewDist));
            patchDrift = vec3(mA - 0.5, mB - 0.5, mA - mB) * vec3(153.0, 68.0, 57.0);
            vec3 lean = mix(vec3(1.04, 1.0, 0.90), vec3(0.86, 1.0, 0.92), clamp(mottle + 0.5, 0.0, 1.0));
            base *= mix(vec3(1.0), lean, 0.42) * (1.0 + mottle * 0.30);
            ${regolithShader(false)}
            // Grass blades disappear at tens of metres. Keep their living colour
            // and multi-scale structure in the turf across 20..2000 m, with
            // stony soil breaks on rolling slope faces.
            // Cover is a probability at a wood's edge. Once individual crowns
            // resolve, keep the meadow in the gaps and off the crowns themselves.
            float meadow = gMeadow * (1.0 - smoothstep(0.22, 0.82, vExtra.w))
              * (1.0 - canopyPaint * smoothstep(380.0, 1300.0, viewDist))
              * (1.0 - smoothstep(18.0, 110.0, pixelMetres));
            if (meadow > 0.001) {
              vec3 groundN = normalize(vLocalNrm);
              float slopeAng = sqrt(max(0.0, slope * (2.0 - slope)));
              // Long-term exposure depends on slope and latitude, even
              // when the current sun has moved to the other side of the sky.
              vec3 poleward = (vec3(0, 1, 0) - nd * nd.y) * sign(nd.y);
              float exposure = -dot(groundN, poleward);
              float dryBank = smoothstep(0.36, 0.72,
                mB * 0.30 + mC * 0.42 + mD * 0.28 + exposure * 0.32);
              // Sample the ground scans in two independent, phase-stable
              // domains (terrainDetailPosition) so nothing swims or tiles.
              vec3 rel = terrainDetailPosition() + gReliefDrift;
              vec3 weights = pow(abs(groundN), vec3(6.0));
              weights /= max(dot(weights, vec3(1.0)), 1e-5);
              vec3 uv = rel * terrainSward.w + terrainSward.xyz;
              vec3 broadUv = rel * terrainHeath.w + terrainHeath.xyz;
              vec3 grassMean = max(textureLod(uGrassColor, vec2(0.5), 12.0).rgb, vec3(0.02));
              vec3 rockMean = max(textureLod(uRockColor, vec2(0.5), 12.0).rgb, vec3(0.02));
              vec3 swardScan = clamp(triScanSample(uGrassColor, uv, weights,
                vec2(mC, mD) * 0.46, grassMean), vec3(0.32), vec3(1.85));
              vec3 heathScan = clamp(triScanSample(uGrassColor, -broadUv.zyx, weights.zyx,
                vec2(mB, mC) * 0.73, grassMean), vec3(0.36), vec3(1.75));
              float fibre = dot(swardScan, vec3(0.2126, 0.7152, 0.0722));
              float breaks = dot(heathScan, vec3(0.2126, 0.7152, 0.0722));
              // Phase-stable turf hummock relief from terrainGrain (no Float32 vLocalPos).
              float tuft = triDetail(rel, weights, terrainGrain, 0);
              vec3 sunTangent = uCanopySun - nd * dot(nd, uCanopySun);
              float shoulder = tuft - triDetail(rel + sunTangent * 3.2, weights, terrainGrain, 0);
              float resolved = 1.0 - smoothstep(2.5, 28.0, pixelMetres);
              float lit = smoothstep(0.01, 0.3, dot(groundN, uCanopySun)) * vMat.z;
              vec3 lush = mix(base, uMeadowC * vec3(0.78, 0.94, 0.80), 0.76);
              vec3 drySward = mix(lush, uMeadowC * vec3(1.24, 1.08, 0.68), 0.58);
              vec3 swardTex = mix(vec3(1.0), swardScan, 0.55) * mix(vec3(1.0), heathScan, 0.35);
              vec3 sward = mix(lush, drySward, smoothstep(0.12, 0.95,
                dryBank * 0.72 + (breaks - 0.85) * 0.55));
              sward *= swardTex * (0.68 + 0.32 * clamp(fibre, 0.4, 1.7))
                * (0.78 + 0.22 * clamp(breaks, 0.4, 1.6));
              sward *= 1.0 + resolved * (0.24 * (tuft - 0.5) + 0.53 * shoulder * lit);
              // At flight altitude connect the colour of the sward to the same
              // washes as the mesh. Keep a broken fringe of dry seed heads on
              // sunny banks and darker turf where water gathers.
              float bank = vMat.y * 0.72 + (dryBank - 0.5) * 0.39 + (mA - 0.5) * 0.55;
              float fringe = (mC - 0.5) * 0.29 * fadeC + (mD - 0.5) * 0.17 * fadeD;
              float straw = smoothstep(0.05, 0.39, bank + fringe);
              float watercourse = smoothstep(0.09, 0.43, -bank - fringe * 0.72);
              vec3 pasture = mix(mix(vec3(1.0), vec3(1.29, 1.13, 0.77), straw),
                vec3(0.59, 0.82, 0.74), watercourse);
              sward *= mix(vec3(1.0), pasture, smoothstep(80.0, 480.0, viewDist)
                * (1.0 - smoothstep(18.0, 80.0, pixelMetres)));
              // Steeper rolling hillside shoulders expose stony soil breaks.
              float slopeBreak = smoothstep(0.11, 0.30,
                slopeAng + (1.0 - breaks) * 0.12 + (dryBank - 0.5) * 0.08);
              gSlopeBreak = slopeBreak * meadow;
              vec3 rockScan = clamp(triScanSample(uRockColor, -uv.zyx + vec3(0.37, 0.71, 0.19), weights.zyx,
                vec2(mD, mB) * 0.35, rockMean), vec3(0.32), vec3(1.85));
              vec3 slopeSoil = mix(uRockC * vec3(0.95, 0.92, 0.86),
                base * vec3(0.74, 0.68, 0.56), 0.35) * mix(vec3(1.0), rockScan, 0.78);
              sward = mix(sward, slopeSoil, slopeBreak * 0.68);
              base = mix(base, sward, meadow);
            }
            // Exposed terrestrial bedding reads across a valley, beyond the
            // range of the metre-scale rock scan. Warped heights and broken
            // exposures keep the bands local to the outcrop.
            float exposed = uEarthLike * smoothstep(0.095, 0.34, slope);
            if (exposed > 0.001) {
              float bedding = hgt + dot(vLocalPos, vec3(0.13, -0.07, 0.09)) + 220.0 * mA + 93.0 * mB + 26.0 * mC;
              float seam = terrainField(vec3(bedding * 0.011, mA * 4.6 + mC, 11.7 + mB * 3.7));
              float layers = smoothstep(0.29, 0.7, seam) - 0.5;
              layers *= (1.0 - smoothstep(12.0, 70.0, pixelMetres)) * smoothstep(0.26, 0.69, 0.65 * mA + 0.35 * mC);
              float fracture = smoothstep(0.04, 0.23, abs(mC - 0.5 + 0.32 * layers));
              float bench = smoothstep(0.26, 0.76, 0.37 * mA + 0.42 * mB + 0.21 * mC + 0.22 * layers);
              vec3 shale = mix(vec3(0.49, 0.61, 0.73), vec3(1.07, 1.02, 0.92), bench);
              vec3 stone = shale * (0.91 + 0.16 * layers + 0.13 * fracture);
              base *= mix(vec3(1.0), stone * vec3(0.82, 0.91, 1.02), exposed);
            }
          }
          // Sheltered, low-gradient shores collect pale sand. Rock projects
          // through exposed banks and promontories, including underwater;
          // the strand narrows with slope instead of outlining every coast.
          float shoreHeight = hgt - uT0;
          if (uEarthLike > 0.5 && uHasSea > 0.5 && abs(shoreHeight) < 36.0) {
            float exposure = terrainField(vLocalPos * 0.00071 + 13.6);
            float gravel = terrainField(vLocalPos.zxy * 0.0087 + exposure * 2.4);
            float rocky = smoothstep(0.012, 0.085, slope + (exposure - 0.5) * 0.055);
            float upperBeach = mix(3.0, 15.0, 1.0 - exposure);
            float strand = (1.0 - smoothstep(upperBeach * 0.48, upperBeach, shoreHeight))
              * smoothstep(-34.0, -9.0, shoreHeight);
            gSand = strand * (1.0 - rocky);
            vec3 sand = uLandC[0] * vec3(1.05, 1.01, 0.91) * (0.82 + gravel * 0.36);
            vec3 outcrop = uRockC * (0.60 + 0.54 * gravel);
            base = mix(base, mix(sand, outcrop, rocky), strand * 0.86);
          }
          diffuseColor.rgb = base;

          // ---- baked ray-marched sun shadows: mountains shade whole
          // valleys, kilometres beyond the realtime shadow map's reach
          diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.78, 0.82, 0.9),
            diffuseColor.rgb, vMat.z);

          // ---- micro grain, biome-styled (gated by resolved camera distance)
          vec3 w = pow(abs(normalize(vLocalNrm)), vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-5);
          if (uHasSea > 0.5 && hgt >= uT0 && hgt - uT0 < 3.6 && viewDist < 4500.0) {
            float shoreDrift = triDetail(terrainDetailPosition(), w, terrainShore, 1)
              + triDetail(terrainDetailPosition(), w, terrainShoreFine, 0) - 1.0;
            float wetReach = 2.4 + shoreDrift * 1.1;
            gShoreWet = (1.0 - smoothstep(0.2, wetReach, hgt - uT0))
              * (1.0 - smoothstep(2800.0, 4500.0, viewDist));
            diffuseColor.rgb = mix(diffuseColor.rgb,
              diffuseColor.rgb * vec3(0.56, 0.65, 0.69), gShoreWet * 0.80);
          }
          // ---- submerged seabed optics: Beer-Lambert spectral tinting and
          // crisp multi-wave optical caustic webs visible both from above clear
          // shallows and while diving underwater.
          if (uHasSea > 0.5 && uSeaCausticK > 0.001 && hgt < uT0 && viewDist < 6500.0) {
            float subDepth = max(0.0, uT0 - hgt);
            float subFade = 1.0 - smoothstep(3200.0, 6500.0, viewDist);
            vec3 depthAtten = exp(-uSeaAbsorption * min(subDepth, 75.0) * 0.82);
            vec3 scatterFloor = clamp(uSeaScatter * 2.2, vec3(0.03), vec3(0.75));
            diffuseColor.rgb = mix(diffuseColor.rgb,
              diffuseColor.rgb * mix(scatterFloor, depthAtten, 0.78)
                + uSeaScatter * (1.0 - depthAtten) * 0.16,
              smoothstep(0.0, 2.4, subDepth) * subFade * 0.86);
            float sunElev = smoothstep(-0.02, 0.24, dot(nd, uCanopySun));
            float nDotSun = max(0.0, dot(normalize(vLocalNrm), uCanopySun));
            float causticMask = smoothstep(0.0, 0.45, subDepth) * exp(-subDepth * 0.042)
              * sunElev * (0.30 + 0.70 * nDotSun) * vMat.z * subFade;
            if (causticMask > 0.002) {
              // Focus light along two drifting, distorted contours. Both sample
              // anchored sediment domains so moving the eye never drags the net.
              vec3 relP = terrainDetailPosition() + uCanopySun * (subDepth * 0.24);
              vec3 drift = vec3(0.39, -0.23, 0.31) * uTime;
              float broad = triDetail(relP + drift, w, terrainSediment, 0) - 0.5;
              float focus = triDetail(relP - drift * 0.64 + broad * 1.65, w, terrainRipple, 1) - 0.5;
              float lobe = abs(broad + focus * 0.32);
              float fold = abs(focus - broad * 0.54);
              float beam = 0.85 * exp(-lobe * 62.0) + 0.58 * exp(-fold * 75.0);
              float causticWeb = beam * (1.0 - smoothstep(0.08, 0.95, pixelMetres));
              vec3 causticSpectral = depthAtten / max(max(depthAtten.r, max(depthAtten.g, depthAtten.b)), 0.08);
              vec3 causticTint = mix(causticSpectral, vec3(1.0, 0.98, 0.92), exp(-subDepth * 0.22));
              // Darken inter-filament cells slightly and brighten glowing caustic webs for high contrast
              diffuseColor.rgb *= mix(1.0, 0.93 + causticWeb * 0.84 * uSeaCausticK, clamp(causticMask, 0.0, 0.94));
              diffuseColor.rgb += causticTint * causticWeb * causticMask * uSeaCausticK * 0.24;
            }
          }
          float grainNear = 1.0 - smoothstep(2500.0, 9500.0, viewDist);
          if (grainNear > 0.001) {
            float grain = (triDetail(terrainDetailPosition() + gReliefDrift, w, terrainGrain, 0) - 0.5)
                        + (triDetail(terrainDetailPosition(), w, terrainGrainFine, 1) - 0.5) * 0.8;
            float strat = texture2D(uDetailTex, vec2((vSurfaceHeight + patchDrift.z) * 0.055,
              0.31 + patchDrift.y * 0.018)).r - 0.5;
            float d = mix(grain, grain * 0.5 + strat * 1.15,
              vMat.x * vertexFieldFade);
            if (uExtraMode == 2.0) {
              float unresolved = smoothstep(.045, .85, pixelMetres);
              float gravel = (smoothstep(-.26, .12, grain) - .59) * .46 - .19 * unresolved;
              d += gravel * vExtra.y;
              float belt = unresolved * (1.0 - smoothstep(4., 13., pixelMetres)) * grainNear;
              float talus = terrainField(vLocalPos * .062 + patchDrift * .027);
              float broken = smoothstep(.28, .67, talus + grain * .65);
              float relief = (.11 + .29 * vExtra.y) * (1. - .46 * vExtra.w);
              diffuseColor.rgb *= 1. + (broken - .64) * relief * belt;
            }
            float organic = min(1.0, vExtra.x * 1.4);
            if (organic > 0.002 && uExtraMode != 2.0) {
              d += (triDetail(terrainDetailPosition(), w, terrainOrganic, 0) - 0.5)
                * organic * vertexFieldFade * 0.75;
            }
            diffuseColor.rgb *= 1.0 + d * uDetailK * grainNear;
          }

          float pbrNear = 1.0 - smoothstep(70.0, 720.0, viewDist);
          if (pbrNear > 0.001) {
            float pbrRock = max(smoothstep(uSlopeLo, uSlopeHi, slope), gSlopeBreak * 0.7);
            vec2 pbrUv = surfaceMaterialUv(terrainDetailPosition(), normalize(vLocalNrm), terrainGrass);
            vec2 pbrRockUv = surfaceMaterialUv(terrainDetailPosition(), normalize(vLocalNrm), terrainRock);
            // The scans are tints around their own average colour: divide by
            // that average (their last mip) so the near ground keeps the
            // planet palette and gains the scan's full contrast. Scaling the
            // raw texel instead pushed every value under the clamp floor and
            // left one flat darkened olive.
            vec3 grassMean = max(textureLod(uGrassColor, vec2(0.5), 12.0).rgb, vec3(0.02));
            vec3 rockMean = max(textureLod(uRockColor, vec2(0.5), 12.0).rgb, vec3(0.02));
            vec3 pbrGrass = texture2D(uGrassColor, pbrUv).rgb / grassMean;
            vec3 pbrStone = texture2D(uRockColor, pbrRockUv).rgb / rockMean;
            // a second, rotated and larger sampling breaks up the 12 m tile
            vec3 pbrGrass2 = texture2D(uGrassColor, vec2(pbrUv.y, -pbrUv.x) * 0.31 + vec2(0.37, 0.71)).rgb / grassMean;
            vec3 pbrStone2 = texture2D(uRockColor, vec2(-pbrRockUv.y, pbrRockUv.x) * 0.27 + vec2(0.13, 0.52)).rgb / rockMean;
            vec3 pbrSample = mix(pbrGrass * (0.55 + 0.45 * pbrGrass2), pbrStone * (0.6 + 0.4 * pbrStone2), pbrRock);
            float pbrLum = dot(pbrSample, vec3(0.2126, 0.7152, 0.0722));
            // keep the planet's hue on alien worlds, the scan's on earth-like ones
            vec3 pbrStructure = mix(vec3(pbrLum), pbrSample, 0.25 + uEarthLike * 0.45);
            pbrStructure = clamp(pbrStructure, vec3(0.25), vec3(2.2));
            // Inside the 3D grass ring (~20..62 m), keep subtle root shade
            // matching the sward rather than creating a dark ring past 100 m.
            float meadowNear = gMeadow * (1.0 - gSand) * (1.0 - gSlopeBreak * 0.8)
              * (1.0 - smoothstep(18.0, 62.0, viewDist));
            vec3 swardBase = mix(diffuseColor.rgb, uMeadowC * 0.68, 0.42)
              * mix(vec3(1.0), pbrStructure, 0.62);
            // Sand carries fine granular contrast without the green blades
            // and deep crevices photographed in the grassland scan.
            diffuseColor.rgb *= mix(vec3(1.0), mix(pbrStructure, vec3(0.83 + 0.17 * pbrLum), gSand),
              pbrNear * 0.85 * (1.0 - meadowNear * 0.65));
            diffuseColor.rgb = mix(diffuseColor.rgb, swardBase, meadowNear * 0.65);
            vec3 grassOrm = texture2D(uGrassOrm, pbrUv).rgb;
            // Apply baked photogrammetry crevice AO (.r) on near ground & meadow roots
            float scanAo = mix(grassOrm.r, 1.0, pbrRock * 0.55);
            diffuseColor.rgb *= mix(1.0, mix(0.68, 1.04, scanAo), pbrNear * (1.0 - gSand * 0.75) * 0.72);
            gSurfaceRoughness = mix(grassOrm.g,
              texture2D(uRockRoughness, pbrRockUv).r, pbrRock);
          }

          // ---- continental-scale tint drift: dry-brown swathes
          float macro = terrainRegionalField(vLocalPos) * 2.0 - 1.0;
          float mw = clamp(macro * 1.5 + 0.5, 0.0, 1.0) * uMacroK;
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.04, 0.99, 0.90), mw);
          diffuseColor.rgb *= 1.0 + macro * 0.48 * uMacroK;

          // ---- mid-scale patchiness (~100–500 m)
          float patchNear = 1.0 - smoothstep(1800.0, 10000.0, viewDist);
          if (patchNear > 0.001) {
            float pch = (triDetail(terrainDetailPosition() + patchDrift, w, terrainPatch, 1)
                       + triDetail(terrainDetailPosition() - patchDrift.zxy, w, terrainPatchFine, 0) - 1.0) * patchNear;
            gPatch = pch;
            diffuseColor.rgb *= 1.0 + pch * (0.30 + 0.20 * vMat.z) * (0.5 + uMacroK);
            diffuseColor.rgb = mix(diffuseColor.rgb,
              diffuseColor.rgb * vec3(0.88, 0.97, 0.92),
              clamp(-pch * 1.8, 0.0, 0.5) * uMacroK);
          }

          float lowland = uEarthLike * smoothstep(12.0, 100.0, hgt - uT0)
            * (1.0 - smoothstep(780.0, 1550.0, hgt - uT0))
            * (1.0 - smoothstep(0.04, 0.18, slope)) * (1.0 - smoothstep(0.1, 0.6, vExtra.w))
            * smoothstep(40.0, 360.0, viewDist);
          if (lowland > 0.001) {
            float relief = vMat.y + (bankBreakup + gPatch * 0.24) * smoothstep(0.0, 0.36, abs(vMat.y));
            float hollow = smoothstep(0.19, 0.76, -relief);
            float crest = smoothstep(0.12, 0.61, relief);
            float margin = 1.0 - smoothstep(0.03, 0.25, abs(relief + 0.27));
            float grassBank = margin * smoothstep(0.0, 0.36, -vMat.y);
            vec3 tint = mix(mix(vec3(1.0), vec3(0.36, 0.61, 0.55), hollow), vec3(1.63, 1.19, 0.73), crest);
            tint *= mix(vec3(1.0), vec3(0.85, 1.14, 0.81), grassBank);
            float bed = smoothstep(0.72, 1.08, -vMat.y - 0.9 * bankBreakup);
            tint *= mix(vec3(1.0), vec3(0.69, 0.84, 0.82), bed);
            diffuseColor.rgb *= mix(vec3(1.0), tint, lowland);
          }

          // ---- per-pixel snowline
          if (uSnowK > 0.5) {
            float lat = abs(nd.y) + (texture2D(uDetailTex, nd.xz * 2.0 + nd.y).r - 0.5) * 0.12;
            float sl = uSnowLine * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat));
            float cap = smoothstep(uSnowCap, uSnowCap + 0.07, lat);
            float elevation = (hgt - sl) / uSnowBand;
            float aerial = smoothstep(2200.0, 10000.0, viewDist);
            float sw = cap;
            float scarp = slope;
            // The ground drifts match Planet.snowWeightAt. Thresholding their
            // 1.3 km lattice from above breaks even a continuous ridge into squares.
            if (aerial < 1.0 && elevation > -1.85) {
              float drifts = (terrainField(vLocalPos * 0.00075 + 2.9) - 0.5) * 2.6
                + (terrainField(vLocalPos.zxy * 0.0052) - 0.5) * 1.1;
              sw = max(cap, smoothstep(0.0, 0.55, elevation + drifts));
            }
            if (aerial > 0.0 && elevation > -2.0 && cap < 1.0) {
              // Fold a warped contour into narrow spurs on the mountain flanks.
              // Anchor it to the sphere so mesh refinement can't move the pattern.
              vec3 p = nd * uPlanetR;
              vec3 q = vec3(dot(p, vec3(0.36, 0.48, -0.8)), dot(p, vec3(-0.8, 0.60, 0.0)),
                dot(p, vec3(0.48, 0.64, 0.60)));
              float bend = terrainField(p * 0.00038) - 0.5;
              float fold = terrainField(q * 0.00021 + bend * vec3(0.58, -0.46, 0.32)) - 0.5;
              float branch = (terrainField(q.yzx * 0.00073 + fold * 1.15) - 0.5)
                * (1.0 - smoothstep(115.0, 490.0, pixelMetres));
              float fine = (terrainField(p.zxy * 0.0023 + branch * 0.72) - 0.5)
                * (1.0 - smoothstep(36.0, 145.0, pixelMetres));
              // Round the crest and hand the shading back to resolved terrain on descent.
              float coarse = smoothstep(12000.0, 65000.0, viewDist);
              float crest = fold + branch * 0.51 + fine * 0.19;
              float ridge = 0.235 - sqrt(crest * crest + 0.0064 * (1.0 - coarse));
              float relief = ridge * 1.55 * (1.0 - smoothstep(350.0, 1500.0, pixelMetres));
              // Keep snow in gullies and expose the same ribs as the WebGPU terrain.
              float alpineK = uEarthLike * (1.0 - cap) * smoothstep(-1.6, -0.5, elevation)
                * (1.0 - smoothstep(50.0, 190.0, pixelMetres));
              float cuts = 0.0;
              if (alpineK > 0.001) {
                float seams = terrainField(q * 0.0084 + vec3(fine, branch, fine) * 1.65) - 0.5;
                cuts = (branch * 0.46 + fine * 0.86 + seams * 0.55) * alpineK;
                scarp += aerial * (0.052 * alpineK + cuts * 0.29);
              }
              float height = elevation + relief - cuts * 0.78;
              float cover = smoothstep(-0.15, 0.65, height);
              sw = mix(sw, max(cap, cover), aerial);
              // Let the snow thin over exposed rock before the green foothills.
              float alpine = aerial * (1.0 - cap) * smoothstep(-1.45, -0.28, height);
              vec3 rock = uRockC * vec3(0.74, 0.83, 0.96) * (0.74 + relief * 0.52 + cuts * 0.44);
              diffuseColor.rgb = mix(diffuseColor.rgb, rock, alpine * (0.85 - 0.18 * alpineK));
              gAlpineRelief = alpine * (relief * min(uSnowBand, mix(130.0, 480.0, coarse)) + cuts * 29.0);
            }
            // Keep the ground snow mask. At flight scales let snow gather in
            // sheltered runs and break across the steeper ribs of the same mesh.
            float driftK = uEarthLike * smoothstep(480.0, 2200.0, viewDist)
              * (1.0 - smoothstep(38.0, 140.0, pixelMetres));
            if (driftK > 0.001 && sw > 0.001) {
              // Break up the snow margin with the same outcrops as the exposed
              // rock. Keep the high snowfield intact and filter out distant grit.
              float rill = terrainField(nd * (uPlanetR * 0.0067) + bankBreakup * 0.67) - 0.5;
              float grit = (bankBreakup * 0.44 + gPatch * 0.28) * (1.0 - smoothstep(7.0, 32.0, pixelMetres));
              float rim = 4.0 * sw * (1.0 - sw);
              float drift = sw + (rill * 0.53 + grit) * rim - smoothstep(0.06, 0.32, scarp) * 0.27;
              sw = mix(sw, smoothstep(0.27, 0.69, drift), driftK);
            }
            sw *= 1.0 - smoothstep(0.2, 0.42, scarp) * 0.96;
            diffuseColor.rgb = mix(diffuseColor.rgb, uSnowColor, sw);
            gSnowW = sw;
          }
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uExtraMode < -0.5) {
          float hot = clamp(vExtra.w, 0.0, 1.0);
          float footprint = length(fwidth(vLocalPos));
          if (hot > 0.) {
            vec3 q = vLocalPos*.0016;
            float eddy = terrainField(q.yzx*1.38+q*.53);
            float crust = terrainField(q.zxy*.63-q*.31+1.53*eddy);
            float lace = terrainField((q.yzx*2.7-q.zxy*1.9)+crust*2.41);
            float cracks = abs(terrainField(q*7.9+lace*1.67)-.5);
            float vein = mix(1.-smoothstep(.012,.087,cracks),.17,smoothstep(5.,38.,footprint));
            float molten = smoothstep(.23,.77,.48*crust+.30*eddy+.22*lace);
            totalEmissiveRadiance += uExtraC * hot * (.029+1.25*vein+hot*hot*.42) * (.12+1.44*molten);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // snow glints, damp hollows go faintly glossy, dry rises stay matte —
        // low-sun specular variation is a big part of ground reading as real
        roughnessFactor = clamp(roughnessFactor - gSnowW * 0.34
          - gShoreWet * 0.38 + gPatch * 0.12, 0.24, 1.0);
        float pbrNearRough = 1.0 - smoothstep(70.0, 720.0, length(vViewPosition));
        roughnessFactor = mix(roughnessFactor, clamp(gSurfaceRoughness, 0.38, 1.0), pbrNearRough * 0.35);`)
      .replace('#include <fog_fragment>', `
        #ifdef USE_FOG
        {
          // valley mist: haze pools in the low country and thickens with
          // distance — the depth cue that sells scale from altitude
          float mist = (1.0 - uOwnSun) * uMistK
            * smoothstep(uMistH, 0.0, vSurfaceHeight - uT0)
            * (1.0 - exp(-vFogDepth * 3.2e-4));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uMistColor, clamp(mist, 0.0, 0.6));
        }
        #endif
        #include <fog_fragment>`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        {
          normal = normalize(normal);
          // Surface gradient of the sub-grid spurs, in view space. Evaluate the
          // derivatives outside the snow mask so boundary pixels see both sides.
          if (uSnowK > 0.5 || uEarthLike > 0.5 || uExtraMode == 2.0) {
            vec3 dx = dFdx(-vViewPosition);
            vec3 dy = dFdy(-vViewPosition);
            vec3 rx = cross(dy, normal);
            vec3 ry = cross(normal, dx);
            float det = dot(dx, rx);
            vec3 grad = rx * dFdx(gAlpineRelief) + ry * dFdy(gAlpineRelief)
              + (rx * (dFdx(gRockRelief) + dot(dx, gRockSlope))
               + ry * (dFdy(gRockRelief) + dot(dy, gRockSlope))) * gRockWeight * (1.0 - gSnowW);
            normal = normalize(normal - grad * sign(det) / max(max(abs(det), length(grad)), 1e-6));
          }
          float viewDistNrm = length(vViewPosition);
          float pixelMetresNrm = max(length(dFdx(vViewPosition)), length(dFdy(vViewPosition)));
          float normalVertexFieldFade = 1.0 - smoothstep(4500.0, 24000.0, viewDistNrm);
          if (normalVertexFieldFade > 0.001) {
            vec3 locN = normalize(vLocalNrm);
            vec3 refAxis = abs(locN.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 locT = normalize(cross(refAxis, locN));
            vec3 locB = cross(locN, locT);
            vec3 wN = pow(abs(locN), vec3(4.0));
            wN /= max(wN.x + wN.y + wN.z, 1e-5);
            vec3 detailPos = terrainDetailPosition();
            float gx = triDetail(detailPos + locT * 0.35, wN, terrainGrainFine, 1)
                     - triDetail(detailPos - locT * 0.35, wN, terrainGrainFine, 1);
            float gy = triDetail(detailPos + locB * 0.35, wN, terrainGrainFine, 1)
                     - triDetail(detailPos - locB * 0.35, wN, terrainGrainFine, 1);
            // Mid-altitude turf swells & erosion micro-topography (26..110 m).
            float grainMid = 1.0 - smoothstep(14.0, 110.0, pixelMetresNrm);
            if (grainMid > 0.001) {
              vec3 reliefPos = detailPos + gReliefDrift;
              gx += (triDetail(reliefPos + locT * 1.8, wN, terrainGrain, 0)
                   - triDetail(reliefPos - locT * 1.8, wN, terrainGrain, 0)) * 1.35 * grainMid;
              gy += (triDetail(reliefPos + locB * 1.8, wN, terrainGrain, 0)
                   - triDetail(reliefPos - locB * 1.8, wN, terrainGrain, 0)) * 1.35 * grainMid;
            }
            float scanNear = 1.0 - smoothstep(35.0, 420.0, viewDistNrm);
            float swardScanNear = (1.0 - smoothstep(10.0, 65.0, pixelMetresNrm)) * uEarthLike;
            if (scanNear > 0.001 || swardScanNear > 0.001) {
              vec3 ndPbr = normalize(vLocalPos);
              float slopePbr = 1.0 - clamp(dot(locN, ndPbr), 0.0, 1.0);
              float rockPbr = max(smoothstep(uSlopeLo, uSlopeHi, slopePbr), gSlopeBreak * 0.7);
              if (scanNear > 0.001) {
                vec2 uvPbr = surfaceMaterialUv(detailPos, locN, terrainGrass);
                vec2 uvRockPbr = surfaceMaterialUv(detailPos, locN, terrainRock);
                vec2 grassN = texture2D(uGrassNormal, uvPbr).xy * 2.0 - 1.0;
                vec2 rockN = texture2D(uRockNormal, uvRockPbr).xy * 2.0 - 1.0;
                vec2 scanN = mix(grassN, rockN, rockPbr);
                gx += scanN.x * scanNear * 0.36;
                gy += scanN.y * scanNear * 0.36;
              }
              if (swardScanNear > 0.001) {
                vec2 uvSward = surfaceMaterialUv(detailPos, locN, terrainSward);
                vec2 sGrassN = texture2D(uGrassNormal, uvSward).xy * 2.0 - 1.0;
                vec2 sRockN = texture2D(uRockNormal, vec2(-uvSward.y, uvSward.x) + vec2(0.37, 0.71)).xy * 2.0 - 1.0;
                vec2 sScanN = mix(sGrassN, sRockN, rockPbr);
                gx += sScanN.x * swardScanNear * 0.30;
                gy += sScanN.y * swardScanNear * 0.30;
              }
            }
            vec3 localPerturb = (locT * gx + locB * gy) * uDetailK
              * normalVertexFieldFade
              * (1.7 + vMat.x * normalVertexFieldFade * 1.5);
            normal = normalize(normal + localPerturb * uTerrainViewToLocal);
          }
        }`);
    installSurfaceAtmosphere(material, planet, shader);
  };
  material.customProgramCacheKey = () => 'terrain-layered-pbr-v31-pasture-' + hasSurfaceCloudMedium(planet);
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
  const tidalGLSL = tidalField ? oceanTidalEventGLSL
    : 'vec4 oceanTidalEvent(vec3 p, float depth) { return vec4(0.0); }';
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uSwell;
        uniform vec3 uSunDir;
        uniform vec3 uSecondarySunDir;
        ${oceanRenderFrameGLSL}
        uniform float uNearPatchRadius;
        attribute vec3 aLocal;
        attribute float aDepth;
        attribute vec3 aPositionDelta;
        attribute vec3 aNormalDelta;
        attribute float aDepthDelta;
        attribute float aLodMorph;
        attribute float aNearPatchPass;
        attribute float aWaterCell;
        varying vec3 vLocalPos;
        varying vec3 vOceanRelative;
        ${oceanWaveGLSL}
        ${oceanWashGLSL}
        ${tidalGLSL}
        varying vec3 vWaveUp;
        varying vec3 vSunDirView;
        varying vec3 vSecondarySunDirView;
        varying float vWaveHeight;
        varying float vWaveNear;
        varying float vDepth;
        varying float vNearPatchPass;
        varying float vWaterCell;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        objectNormal = normalize(objectNormal + aNormalDelta * aLodMorph);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += aPositionDelta * aLodMorph;
        vLocalPos = aLocal + aPositionDelta * aLodMorph;
        vDepth = aDepth + aDepthDelta * aLodMorph;
        vNearPatchPass = aNearPatchPass;
        vWaterCell = aWaterCell;
        vec3 waveUp = normalize(vLocalPos);
        float macroWave = 0.0;
        // Both meshes use the same pre-displacement rendered position and
        // sampling anchor. Never subtract planet-scale Float32 attributes.
        vOceanRelative = oceanRelativeFromView((modelViewMatrix * vec4(transformed, 1.0)).xyz);
        float cameraDistance = length((modelViewMatrix * vec4(transformed, 1.0)).xyz);
        vWaveNear = 1.0 - smoothstep(18000.0, 220000.0, cameraDistance);
        float patchDistanceVertex = oceanPatchDistance(vOceanRelative);
        float patchGeometry = 1.0 - smoothstep(uNearPatchRadius - 1840.0,
          uNearPatchRadius - 640.0, patchDistanceVertex);
        float geometryNear = step(0.5, aNearPatchPass) * patchGeometry;
        if (geometryNear > 0.0001) {
          float localCell = max(4.0, aWaterCell);
          vec4 waveSample = oceanWaveField(vOceanRelative, localCell);
          macroWave = waveSample.x;
        }
        float shoal = min(1.0, max(0.0, vDepth) * 0.62 / max(uOceanHeight, 0.001));
        vec4 tidalSample = oceanTidalEvent(vOceanRelative, vDepth);
        float displacedWave = macroWave * shoal * geometryNear + tidalSample.x;
        if (uRippleCount > 0 && geometryNear > 0.001 && cameraDistance < 4500.0) {
          displacedWave += oceanWash(vOceanRelative, waveUp).height * geometryNear
            * smoothstep(0.0, 4.0, vDepth) * (1.0 - smoothstep(4.0, 12.0, aWaterCell));
        }
        transformed += waveUp * (displacedWave + 0.18);
        vWaveUp = normalize(normalMatrix * waveUp);
        vSunDirView = normalize(normalMatrix * uSunDir);
        vSecondarySunDirView = normalize(normalMatrix * uSecondarySunDir);
        vWaveHeight = displacedWave;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetailTex;
        uniform sampler2D uCloudTex;
        uniform float uTime, uCloudSynoptic;
        varying vec3 vOceanRelative;
        ${oceanWaveGLSL}
        ${oceanWashGLSL}
        ${tidalGLSL}
        uniform float uSwell;
        ${weatherAtlasGLSL}
        uniform float uWaveS;
        uniform float uFoamK;
        uniform vec3 uDeepC;
        uniform vec3 uShelfC;
        uniform vec3 uShallowC;
        uniform vec3 uAbsorption;
        uniform float uShelfSpan;
        uniform float uBiologicalActivity;
        uniform float uWaterCloudR;
        uniform vec4 uWindRows[36];
        uniform sampler2D uWindSea;
        uniform sampler2D uShoreHeight;
        uniform vec4 uShoreU;
        uniform vec4 uShoreV;
        uniform vec3 uShoreTint;
        uniform vec3 uWaterSssColor;
        uniform float uWaterSssStrength;
        uniform float uWaterLangmuir;
        uniform vec2 uWaterWhitecap;
        uniform vec4 uWaterOpticsParams;
        uniform vec3 uWaterBiolumColor;
        uniform vec3 uWaterUnderScatter;
        ${oceanRenderFrameGLSL}
        uniform float uNearPatchRadius;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform float uDay;
        uniform float uSunset;
        uniform vec3 uSunColor;
        uniform float uSunEnergy;
        uniform vec3 uSecondarySunColor;
        uniform float uSecondarySunEnergy;
        uniform float uCloudK;
        uniform mat3 uCloudMat;
        uniform float uEclipseEnabled;
        uniform vec3 uEclipseCenter;
        uniform float uEclipseRadius;
        uniform float uEclipseStarAngle;
        varying vec3 vLocalPos;
        varying vec3 vWaveUp;
        varying vec3 vSunDirView;
        varying vec3 vSecondarySunDirView;
        varying float vWaveHeight;
        varying float vWaveNear;
        varying float vDepth;
        varying float vNearPatchPass;
        varying float vWaterCell;
        float gWaterFoam = 0.0;
        float gWaterWakeFoam = 0.0;
        float gWaterLangmuir = 0.0;
        float gWaterRoughness = 0.16;
        vec2 gWaterWind = vec2(0.0);
        vec2 gWaterWash = vec2(0.0);
        vec2 gWaterMacroSlope = vec2(0.0);
        float gWaterShallow = 0.0;
        float gWaterFacetLight = 0.5;
        float gWaterCrest = 0.0;
        float gWaterShoalMask = 1.0;
        float waterFbm2(vec2 p) {
          // The shared tile already contains four octaves. Hardware mipmaps
          // integrate unresolved roughness; rotating a second incommensurate
          // sample hides the tile without evaluating hundreds of hash ALU
          // operations for every covered near-water pixel.
          mat2 rotation = mat2(0.8, -0.6, 0.6, 0.8);
          float a = texture2D(uDetailTex, p * 0.04).r;
          float b = texture2D(uDetailTex, rotation * p * 0.067 + vec2(0.37, 0.19)).g;
          return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
        }
        ${oceanDetailGLSL(detailFrame)}
        vec2 waterDetail(vec3 p, float scale, vec2 drift) {
          // Use the same rebased coordinates for the foam grain and swash.
          return vec2(
            oceanDetailA(p, drift * 9.0),
            oceanDetailB(p, drift.yx * vec2(-7.0, 11.0)));
        }
        // Recover the slope in body axes, not in the camera tangent frame. The
        // convergence channel is signed so it vanishes when the band is unresolved.
        vec4 windTrain(int row, vec3 point, vec3 up, float footprint) {
          vec4 a = uWindRows[row];
          vec4 b = uWindRows[row + 1];
          vec2 uv = vec2(dot(point, a.xyz) + a.w, dot(point, b.xyz) + b.w);
          float span = inversesqrt(dot(a.xyz, a.xyz));
          float lod = log2(max(1.0, footprint * 208.0 / span));
          vec3 axis = a.xyz * span;
          vec3 across = b.xyz * span;
          float support = smoothstep(0.16, 0.88, abs(dot(cross(axis, across), up)));
          if (support <= 0.0) return vec4(0.0);
          vec4 wave = textureLod(uWindSea, uv, lod) - 0.5;
          return vec4(axis * wave.x + across * wave.y, wave.z * 0.78 + wave.w * 0.45) * support;
        }

        vec4 windBand(int row, vec3 point, vec3 up, float footprint) {
          return windTrain(row, point, up, footprint)
            + windTrain(row + 2, point, up, footprint)
            + windTrain(row + 4, point, up, footprint);
        }

        // Transport energy from unresolved ripples to the sun lobe continuously.
        // Large bands bend and break up the smaller ones instead of tracing the
        // projection grid. Never phase-warp the contact solver's displaced geometry.
        vec3 gWaterDrift;
        vec4 windSurface(vec3 point, vec3 up, float footprint) {
          vec4 large = windBand(30, point, up, footprint);
          // Two independent long bands let the GPU overlap their reads.
          // Bend each pair of shorter bands together to limit dependent fetches.
          vec4 banks = windBand(24, point, up, footprint);
          gWaterDrift = large.xyz * 126.0 + banks.xyz * 26.0;
          vec4 sea = large * 0.135 + banks * 0.245;
          if (footprint < 34.0) {
            vec3 warped = point + banks.xyz * 18.0 + large.xyz * 24.0;
            vec4 chop = windBand(18, warped, up, footprint);
            sea += chop * (0.39 * (1.0 - smoothstep(17.0, 34.0, footprint)));
            if (footprint < 8.6) {
              warped = point + banks.xyz * 8.5 - large.xyz * 7.0;
              vec4 shortSea = windBand(12, warped, up, footprint);
              sea += shortSea * (0.46 * (1.0 - smoothstep(5.0, 8.6, footprint)));
              if (footprint < 1.9) {
                warped = point + shortSea.xyz * 0.76 + chop.xyz * 0.95;
                vec4 ripple = windBand(6, warped, up, footprint);
                sea += ripple * (0.41 * (1.0 - smoothstep(0.9, 1.9, footprint)));
                if (footprint < 0.42) {
                  warped = point + shortSea.xyz * 0.3 - chop.xyz * 0.37;
                  sea += (windBand(0, warped, up, footprint))
                    * (0.35 * (1.0 - smoothstep(0.25, 0.42, footprint)));
                }
              }
            }
          }
          return sea;
        }

        // Several kilometres of wind shadow and sediment circulation. Coordinates
        // are planet fixed, including when a near-mesh job is published mid-flight.
        // Suppress projections seen edge-on so pigment in the gaps between
        // cloud shadows never stretches into spokes. Normalize the weights by
        // length to keep the variance of independent currents across seams.
        vec2 currentLayer(vec3 p, vec3 w, vec2 shift) {
          vec2 x = texture2D(uDetailTex, p.yz + vec2(0.23, -0.16) * p.x + shift).rg - 0.5;
          vec2 y = texture2D(uDetailTex, p.zx + vec2(-0.15, 0.21) * p.y + shift).rg - 0.5;
          vec2 z = texture2D(uDetailTex, p.xy + vec2(0.19, 0.24) * p.z + shift).rg - 0.5;
          return x * w.x + y * w.y + z * w.z;
        }
        vec2 waterMass(vec3 p) {
          vec3 w = normalize(p * p);
          vec2 eddy = currentLayer(p * 0.0000064, w, vec2(0.0));
          vec2 drift = currentLayer(p * 0.000058, w, eddy * 1.65).gr;
          return clamp(eddy * 1.88 + drift * 1.36, vec2(-1.0), vec2(1.0));
        }
        // Trace low-elevation reflections against the actual signed water survey.
        // Fade individual hits at the map edge so a recenter never paints a box.
        float shoreHorizon(vec3 ray, float elevation, float distanceToEye) {
          if (uShoreU.w < 0.5 || uNearPatchRadius <= 0.0 || elevation > 0.49
              || distanceToEye > 3400.0) { return 0.0; }
          vec3 fromCenter = vOceanRelative + uOceanAnchorToPatch;
          vec2 start = vec2(dot(fromCenter, uShoreU.xyz), dot(fromCenter, uShoreV.xyz));
          vec2 stepUV = vec2(dot(ray, uShoreU.xyz), dot(ray, uShoreV.xyz));
          float reach = 24.0;
          float hit = 0.0;
          for (int j = 0; j < 6; j++) {
            vec2 sampleUV = start + stepUV * reach;
            float extent = max(abs(sampleUV.x), abs(sampleUV.y));
            float edge = 1.0 - smoothstep(0.35, 0.5, extent);
            float encoded = textureLod(uShoreHeight, sampleUV + 0.5, 0.0).r * 31.875;
            float excess = (encoded * encoded - 0.6) / reach - elevation;
            hit = max(hit, smoothstep(-0.006, 0.024, excess) * edge);
            reach *= 2.26;
          }
          return hit * (1.0 - smoothstep(0.25, 0.49, elevation))
            * (1.0 - smoothstep(1600.0, 3400.0, distanceToEye));
        }
        float waterCloud(vec3 localDirection) {
          vec3 cd = uCloudMat * normalize(localDirection);
          float cloudCover = weatherAtlasSample(uCloudTex, cd).r;
          if (uCloudSynoptic > 0.5) cloudCover = synopticCoverage(cloudCover, ${COVERAGE_RAMP});
          return cloudCover * uCloudK;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float patchDistance = oceanPatchDistance(vOceanRelative);
          if (uNearPatchRadius > 0.0) {
            // World-space ownership boundary. Geometric waves have already
            // reached zero before this radius, so both meshes meet on the
            // same sphere and a camera pan cannot reveal a screen-locked
            // checkerboard or rectangular coverage edge.
            // From underwater (!gl_FrontFacing), upward grazing rays cross
            // coarse inscribed waterLod chords before the finer NearWaterPatch
            // sphere, turning the above-water sag overlap into a double-discard
            // slit. Bridge that chord sag with a bounded overlap band.
            float patchHandoff = uNearPatchRadius - 640.0;
            float maxOverlap = max(0.0, min(420.0,
              min(patchHandoff * 0.45, (uNearPatchRadius - patchHandoff) * 0.7)));
            float underwaterOverlap = gl_FrontFacing ? 0.0
              : min(maxOverlap, 18.0 / max(abs(dot(normalize(vWaveUp),
                normalize(vViewPosition))), 0.03));
            if (vNearPatchPass < 0.5 && patchDistance < patchHandoff - underwaterOverlap) discard;
            if (vNearPatchPass > 0.5 && patchDistance >= patchHandoff + underwaterOverlap) discard;
          }
          vec3 localUp = normalize(vLocalPos);
          vec3 localT = normalize(cross(localUp,
            abs(localUp.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
          vec3 localB = cross(localUp, localT);
          // Sample the displaced surface, not its flat sea-sphere footprint.
          // Otherwise a 280 m wave face stretches a few metres of texture
          // into long vertical fabric streaks. The anchor remains unchanged.
          float viewDist = length(vViewPosition);
          vec3 detailPosition = vOceanRelative + localUp * vWaveHeight;
          float detailFade = 1.0 - smoothstep(600.0, 1650.0, viewDist);
          vec2 detailSample = detailFade > 0.001
            ? mix(vec2(0.5), waterDetail(detailPosition, uWaveS, vec2(uTime * 0.095, -uTime * 0.065)), detailFade)
            : vec2(0.5);
          // A real waterline advances and retreats over the authored contour.
          // Modulate depth with a broad stochastic swash field and the actual
          // geometric crest so the coverage, wet band and foam never collapse
          // to a ruler-straight material boundary.
          float swashField = (detailSample.r - 0.5) * 2.6
            + (detailSample.g - 0.5) * 1.2 + vWaveHeight * 0.42;
          float edgeDepth = vDepth + swashField;
          // Kilometre-wide triangles can interpolate a dry cape across a
          // deep inlet. Opaque terrain already occludes inland water. Let it
          // own the silhouette until the bathymetry resolves the shoreline.
          float coarseShell = smoothstep(mix(150.0, 400.0, vNearPatchPass), 720.0, vWaterCell);
          if (gl_FrontFacing && coarseShell < 0.001 && edgeDepth <= -0.85) discard;
          float edgeCoverage = gl_FrontFacing
            ? mix(smoothstep(-0.85, 0.22, edgeDepth), 1.0, coarseShell) : 1.0;
          float dep = max(edgeDepth, coarseShell * 36.0);
          float opticalFootprint = max(length(dFdx(vOceanRelative)), length(dFdy(vOceanRelative)));
          float farBathymetry = smoothstep(2.0, 22.0, opticalFootprint);
          // Orbital footprints cannot resolve metre-scale shelf triangles,
          // but their authored depth still identifies shelf, slope or abyss.
          // Lift only the first metres so unresolved shoals stay continuous
          // while preserving full shelf-to-abyss contrast from high altitude.
          float unresolvedDepth = max(dep, mix(3.0, 0.0, smoothstep(0.0, 12.0, dep)));
          float opticalDepth = mix(dep, unresolvedDepth, farBathymetry);
          gWaterShallow = 1.0 - smoothstep(0.08, 6.0, dep);
          gWaterShoalMask = mix(0.28, 1.0, clamp(dep / max(uOceanHeight * 2.2, 2.0), 0.0, 1.0));
          float viewCos = clamp(abs(dot(normalize(vWaveUp),
            normalize(vViewPosition))), 0.015, 1.0);
          float waterPath = opticalDepth * (1.0 + inversesqrt(0.438 + 0.562 * viewCos * viewCos));
          vec3 transmission = exp(-uAbsorption * waterPath);
          float fragmentShoal = min(1.0, dep * 0.62 / max(uOceanHeight, 0.001));
          vec2 current = waterMass(vLocalPos);
          vec4 wind = windSurface(detailPosition, localUp, opticalFootprint);
          float seaEnergy = smoothstep(0.7, 6.5, uOceanHeight);
          float gust = clamp(0.82 + current.x * 0.48 + 0.28 * seaEnergy, 0.42, 1.42);
          gWaterWind = vec2(dot(wind.xyz, localT), dot(wind.xyz, localB))
            * uWaterOpticsParams.z * gust * gWaterShoalMask;
          float incidentCrest = 0.0;
          if (vWaveNear > 0.001 && opticalFootprint < 400.0) {
            // The fragment owns the optical crest on BOTH meshes. Using the
            // mesh height here painted a bright disc around the near patch.
            float distant = smoothstep(450.0, 2450.0, viewDist);
            // Refract distant wave fronts through broad wind cells. Leave
            // the near-field contact surface and its normal in phase.
            vec4 resolved = oceanWaveField(vOceanRelative + gWaterDrift * distant, opticalFootprint);
            float support = fragmentShoal * vWaveNear * (1.0 - smoothstep(180.0, 400.0, opticalFootprint));
            incidentCrest = resolved.x * support / max(uOceanHeight, 0.25);
            vec3 tidalGradient = oceanTidalEvent(vOceanRelative, dep).yzw;
            vec3 slope = resolved.yzw * support * (1.0 - 0.26 * distant) + tidalGradient * vWaveNear;
            gWaterMacroSlope = vec2(dot(slope, localT), dot(slope, localB));
          }
          float smallDetail = clamp(detailSample.r * 0.58 + detailSample.g * 0.42, 0.0, 1.0);
          float aeration = clamp(0.5 + wind.w * 1.8 + (smallDetail - 0.5) * 0.38, 0.0, 1.0);
          gWaterFacetLight = aeration;

          // Refracted view rays never approach grazing inside the denser medium.
          // The bottom already contributes through alpha. Scattering ramps from
          // optically thin shallows through suspended sediment to clear open water.
          float shelfSpan = max(60.0, uShelfSpan * (0.38 + current.y * 0.14));
          float innerShelf = 1.0 - exp(-opticalDepth * 0.052);
          float outerShelf = 1.0 - exp(-opticalDepth * 1.65 / shelfSpan);
          vec3 shelfColumn = mix(uShallowC * 1.05, uShelfC * 0.74, innerShelf);
          vec3 abyssColumn = uDeepC * (0.54 + current.y * 0.12);
          vec3 body = mix(shelfColumn, abyssColumn, outerShelf);
          vec3 pigment = mix(uDeepC, uWaterSssColor * 0.28, 0.48);
          float plume = smoothstep(-0.15, 0.88, current.y + current.x * 0.27);
          body = mix(body, pigment, plume * (0.05 + 0.12 * innerShelf));
          diffuseColor = vec4(body * (0.74 + 0.26 * viewCos), diffuseColor.a);

          // A shoaling front runs toward decreasing depth. Vary its spacing with
          // slope and break it into connected sheets, bubble patches and backwash.
          float shoreFade = (1.0 - smoothstep(2.0, 14.0, opticalFootprint))
            * (1.0 - smoothstep(3600.0, 14500.0, viewDist));
          float shoreFoam = 0.0;
          float crestHeight = smoothstep(0.06, 0.54, incidentCrest + wind.w * 0.48);
          gWaterCrest = crestHeight;
          float alongShoreBreak = 0.5;
          float breakerDepth = clamp(2.6 + uOceanHeight * 1.25, 3.5, 15.0);
          if (dep < breakerDepth * 1.5 && shoreFade > 0.001) {
            alongShoreBreak = oceanShore(vOceanRelative, vec2(uTime * 0.032, -uTime * 0.024));
            float turbulent = (alongShoreBreak - 0.5) * 2.8 + wind.w * 0.96;
            float line = sqrt(max(vDepth, 0.0) + 0.15) * 4.15 + uTime * 1.37 + turbulent;
            float bore = sin(line) * 0.5 + 0.5;
            float white = smoothstep(0.55, 1.05, bore + turbulent * 0.14 + incidentCrest * 0.64);
            float patches = smoothstep(0.20, 0.76, smallDetail * 0.72 + aeration * 0.28);
            float pores = mix(patches, 0.62, smoothstep(0.3, 3.0, opticalFootprint));
            float surf = (1.0 - smoothstep(0.25, breakerDepth * 1.5, dep))
              * smoothstep(0.28, 0.72, 0.33 + alongShoreBreak * 0.52 + incidentCrest * 0.6);
            float swash = (1.0 - smoothstep(0.04, 1.5, dep)) * (0.32 + 0.68 * bore);
            shoreFoam = (swash + surf * (white + 0.14)) * (0.18 + pores * 0.82) * shoreFade * uFoamK;
          }
          // Cap the windward face in broken groups. Foam density changes with sea
          // state and local fetch, and is filtered away before it becomes speckle.
          float steep = smoothstep(0.035, 0.21, length(gWaterMacroSlope) + length(gWaterWind) * 0.57);
          float group = incidentCrest + wind.w * 1.14 + (smallDetail - 0.5) * 0.30;
          float cap = smoothstep(uWaterWhitecap.y + 0.095, uWaterWhitecap.y + 0.38, group);
          float offshore = smoothstep(1.0, 9.0, dep) * (1.0 - smoothstep(7.0, 42.0, opticalFootprint));
          float openWhitecap = cap * steep * offshore * (0.18 + 0.82 * seaEnergy)
            * uWaterWhitecap.x * (0.14 + 0.62 * aeration);
          float langmuirStreak = smoothstep(0.17, 0.44, wind.w) * (0.18 + crestHeight)
            * uWaterLangmuir * offshore * (0.05 + 0.24 * seaEnergy);
          gWaterLangmuir = langmuirStreak;
          ${tidalField ? `
          vec4 tidalFoamSample = oceanTidalEvent(vOceanRelative, dep);
          float crestFraction = tidalFoamSample.x / max(1.0, uTidalShape.x);
          float tidalCrestFoam = smoothstep(0.62, 0.92, crestFraction)
            * smoothstep(0.38, 0.68, smallDetail * 0.6 + alongShoreBreak * 0.4);
          openWhitecap += tidalCrestFoam * 0.78;
          ` : ''}
          float gale = smoothstep(12.0, 45.0, uOceanHeight) * offshore;
          float froth = clamp(0.5 + (smallDetail - 0.5) * 2.6 + wind.w * 1.65, 0.0, 1.0);
          // White water peels from the moving lip. Shred its lee edge with
          // crossing chop and let the wind comb residual froth down the face.
          vec3 downwind = uOceanModes[0].xyz;
          float face = -dot(gWaterMacroSlope, vec2(dot(downwind, localT), dot(downwind, localB)));
          float breaking = smoothstep(0.27, 0.59, incidentCrest * 0.79 + face * 0.7 + wind.w * 0.85);
          float lip = smoothstep(0.35, 0.66, incidentCrest + face * 0.39);
          float lace = smoothstep(0.29, 0.81, froth + 0.11 * steep);
          float sheets = breaking * (0.006 + 0.48 * lace) * (0.26 + 0.74 * steep);
          float flecks = smoothstep(0.15, 0.39, wind.w + 0.09 * steep) * (0.055 + 0.33 * lace);
          openWhitecap = mix(openWhitecap, sheets + lip * (0.018 + 0.18 * lace) + flecks, gale);
          gWaterCrest += gale * (breaking * (1.0 - lace) + steep * crestHeight * 0.6);

          float wakeFoam = 0.0;
          if (uRippleCount > 0 && viewDist < 4500.0) {
            OceanWash wash = oceanWash(vOceanRelative, localUp);
            gWaterWash = vec2(dot(wash.gradient, localT), dot(wash.gradient, localB));
            gWaterWind *= 1.0 + wash.turbulence * 1.25;
            wakeFoam = wash.foam * mix(1.0, 0.18 + froth * 1.12, smoothstep(0.0, 0.22, wash.turbulence));
          }
          gWaterWakeFoam = clamp(wakeFoam, 0.0, 0.78);
          gWaterFoam = clamp(shoreFoam * 0.92 + openWhitecap + langmuirStreak + wakeFoam, 0.0, 0.96);
          vec3 foamAlbedo = mix(vec3(0.93, 0.97, 0.99),
            normalize(max(uShallowC, vec3(0.02))) * 0.95, 0.16);
          diffuseColor.rgb = mix(diffuseColor.rgb, foamAlbedo, gWaterFoam * 0.92);
          // Preserve a coherent water surface while allowing the actual shelf
          // geometry to read through clear shallows. Deep water is fully
          // opaque; foam locally restores full coverage. Underwater ceiling
          // (!gl_FrontFacing) renders Snell's window + TIR as an opaque boundary.
          float interfaceFresnel = 0.0201 + 0.9799 * pow(1.0 - viewCos, 5.0);
          float transmittedEnergy = dot(transmission, vec3(0.2126, 0.7152, 0.0722));
          float alphaFloor = mix(0.10, 0.18, farBathymetry);
          if (gl_FrontFacing) {
            diffuseColor.a = clamp(1.0 - transmittedEnergy * (1.0 - interfaceFresnel), alphaFloor, 1.0);
            diffuseColor.a = mix(diffuseColor.a, 1.0, gWaterFoam) * edgeCoverage;
          } else {
            diffuseColor.rgb *= 0.12;
            diffuseColor.a = 0.97;
          }
          float unresolved = smoothstep(0.03, 1.4, opticalFootprint) * 0.04
            + smoothstep(1.0, 14.0, opticalFootprint) * 0.08
            + smoothstep(9.0, 115.0, opticalFootprint) * 0.12;
          gWaterRoughness = clamp((0.043 + unresolved) * gust * uWaterOpticsParams.z
            + gWaterFoam * 0.46, 0.035, 0.64);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = gWaterRoughness;`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        {
          vec3 upL = normalize(vLocalPos);
          vec3 tanL = normalize(cross(upL,
            abs(upL.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
          vec3 bitL = cross(upL, tanL);
          vec2 finalSlope = gWaterMacroSlope * (0.72 + uWaterOpticsParams.w * 0.22)
            + gWaterWind + gWaterWash;
          float slopeMag = length(finalSlope);
          if (slopeMag > 0.68) finalSlope *= 0.68 / slopeMag;
          // Project in the fragment. Interpolated polar tangent bases can
          // cancel across the latitude where the reference axis changes.
          vec3 localSlope = tanL * finalSlope.x + bitL * finalSlope.y;
          vec3 eyeX = uOceanViewToLocal[0];
          normal = normalize(normal - (localSlope * uOceanViewToLocal) * inversesqrt(dot(eyeX, eyeX)));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 viewDir = normalize(vViewPosition);
          vec3 sunDirV = normalize(vSunDirView);
          vec3 waveUp = normalize(vWaveUp);
          vec3 sunTrans = surfaceStellarTransmission(normalize(uSurfaceViewToLocal * vSunDirView));
          vec3 underN = normalize(normal);
          vec3 refrSkyDir = normalize(mix(waveUp, -viewDir + underN * 0.36, 0.58));
          vec3 reflectionDir = reflect(-viewDir, normal);
          // Prevent steep wave backs from reflecting below-horizon darkness
          float reflUp = dot(reflectionDir, waveUp);
          if (reflUp < 0.035) {
            reflectionDir = normalize(reflectionDir + waveUp * (0.045 - reflUp));
          }
          // Single shared surfaceWaterReflectedSky call for both above-water
          // reflection and underwater Snell's window (prevents 2x FXC inlining).
          vec3 skySampleDir = gl_FrontFacing ? reflectionDir : refrSkyDir;
          float skySampleRough = gl_FrontFacing ? gWaterRoughness : 0.08;
          float skyHeight = clamp(dot(skySampleDir, waveUp), 0.0, 1.0);
          // Intersect the actual weather shell along the reflected ray. Surface
          // cloud shadows are applied once by the cloud composite after this draw.
          vec3 skyLocal = normalize(uSurfaceViewToLocal * skySampleDir);
          float radialRay = dot(vLocalPos, skyLocal);
          float toDeck = max(0.0, uWaterCloudR * uWaterCloudR - dot(vLocalPos, vLocalPos));
          float rayLength = sqrt(radialRay * radialRay + toDeck) - radialRay;
          float cloud = waterCloud(vLocalPos + skyLocal * rayLength);
          vec3 sampledSky = mix(uSkyHorizon, uSkyZenith, sqrt(skyHeight));
          if (gl_FrontFacing) {
            sampledSky = mix(sampledSky, vec3(0.46, 0.5, 0.56)
              * (0.22 + uDay * 0.62), cloud * 0.62);
          }
          sampledSky = surfaceWaterReflectedSky(
            vLocalPos,
            skyLocal,
            skySampleRough,
            cloud,
            sampledSky
          );
          if (!gl_FrontFacing) {
            // Physical underwater ceiling optics: Snell's window refraction cone
            // (~48.6 deg for water IOR 1.333) surrounded by abyssal Total Internal Reflection.
            float cosUnder = clamp(dot(underN, viewDir), 0.0, 1.0);
            float snellWindow = smoothstep(0.54, 0.72, cosUnder);
            float criticalRing = exp(-pow((cosUnder - 0.645) / 0.062, 2.0));
            float refrSunDot = max(dot(refrSkyDir, sunDirV), 0.0);
            vec3 sunOverhead = uSunColor * (pow(refrSunDot, 38.0) * 1.85 + pow(refrSunDot, 4.5) * 0.38)
              * min(uSunEnergy, 1.6) * sunTrans;
            // Dancing underside wave caustic sparkle inside the window
            float underRipple = smoothstep(0.45, 0.85, gWaterFacetLight) * (0.25 + 0.75 * uDay);
            vec3 windowCol = (sampledSky * (0.72 + 0.45 * uDay) + sunOverhead)
              * (0.84 + 0.36 * underRipple);
            // Total Internal Reflection outside Snell's window reflects the deep column
            vec3 tirCol = mix(uDeepC * 0.52, uWaterUnderScatter * 0.38,
              clamp(gWaterFacetLight * 0.65 + 0.2, 0.0, 1.0)) * (0.18 + 0.82 * uDay);
            // Silvery-cyan dispersion shimmer along the critical-angle ring
            vec3 rimCol = mix(uWaterSssColor, vec3(0.62, 0.92, 1.0), 0.5)
              * criticalRing * (0.16 + 0.40 * uDay) * (0.65 + 0.6 * gWaterFacetLight);
            totalEmissiveRadiance += mix(tirCol, windowCol, snellWindow) + rimCol;
          } else {
            // Smith-style masking softens only the grazing tail. A facet tilted
            // below the horizon sees the next wave face, never a second sun.
            float ndv = clamp(dot(normal, viewDir), 0.0, 1.0);
            float grazing = 1.0 - ndv;
            float fresnel = clamp((0.0204 + 0.9796 * pow(grazing, 5.0))
              * uWaterOpticsParams.y / (1.0 + gWaterRoughness * 1.9 * grazing), 0.0, 0.96);
            float openFace = 1.0 - gWaterFoam * 0.92;
            float galeMask = smoothstep(12.0, 45.0, uOceanHeight) * (1.0 - gWaterShallow);
            float visibleSky = smoothstep(-0.31, 0.05 + 0.29 * galeMask, reflUp);
            float sunElevation = dot(sunDirV, waveUp);
            float waterDay = smoothstep(-0.14, 0.23, sunElevation);
            vec3 upLight = mix(uDeepC, uShelfC, gWaterShallow * 0.78);
            vec3 waveFace = upLight * (0.015 + 0.28 * waterDay);
            float coast = shoreHorizon(skyLocal, max(reflUp, 0.0), length(vViewPosition));
            vec3 landLight = uShoreTint * (0.008 + waterDay * (0.26 + 0.46 * max(0.0, -dot(skySampleDir, sunDirV))));
            vec3 horizon = mix(sampledSky, landLight + sampledSky * 0.13, coast);
            vec3 reflection = mix(waveFace + horizon * 0.13, horizon, visibleSky);
            diffuseColor = vec4(diffuseColor.rgb * (1.0 - fresnel * openFace * 0.92), diffuseColor.a);
            totalEmissiveRadiance += (reflection * (fresnel * (1.14 - galeMask * 0.36) + 0.01)
              + upLight * (0.005 + 0.095 * waterDay) * (1.0 - fresnel)) * openFace;

            // Narrow resolved solar image and the integrated trail of unresolved
            // facets share the same reflection vector and extinction through the air.
            float spread = gWaterRoughness * gWaterRoughness;
            float peak = uWaterOpticsParams.x / (0.00022 + 0.24 * spread);
            float sunDot = clamp(dot(reflectionDir, sunDirV), 0.0, 1.0);
            float disc = pow(sunDot, peak) * min(6.5, peak * 0.0055);
            float halo = pow(sunDot, 28.0 / (1.0 + 34.0 * spread));
            float lit = smoothstep(-0.01, 0.055, sunElevation);
            float path = (disc + 0.11 * halo) * lit * visibleSky * openFace * (1.0 - coast);
            totalEmissiveRadiance += uSunColor * sunTrans * min(uSunEnergy, 1.8) * path;
            if (uSecondarySunEnergy > 0.0001) {
              vec3 second = normalize(vSecondarySunDirView);
              float secondDot = clamp(dot(reflectionDir, second), 0.0, 1.0);
              totalEmissiveRadiance += uSecondarySunColor * min(uSecondarySunEnergy, 1.8)
                * pow(secondDot, peak) * min(5.0, peak * 0.005) * visibleSky * openFace
                * surfaceStellarTransmission(normalize(uSurfaceViewToLocal * second));
            }

            // Transmission is concentrated at thin, backlit crests. Dark troughs
            // remain the local sea colour, even under the grazing sky reflection.
            float backlight = pow(max(0.0, dot(viewDir, -sunDirV)), 3.0);
            // Light scattered by bubbles beneath the white water. Keep its
            // colour visible even under the diffuse sky of a storm.
            totalEmissiveRadiance += uWaterSssColor * galeMask * waterDay * openFace
              * (0.012 + 0.14 * gWaterCrest * (0.5 + 0.5 * gWaterFacetLight));
            float lift = gWaterCrest * (0.18 + gWaterFacetLight * 0.82);
            vec3 tint = mix(uWaterSssColor, uShallowC, 0.24 + gWaterShallow * 0.34);
            totalEmissiveRadiance += tint * uWaterSssStrength * sunTrans * openFace
              * (lift * (1.0 - smoothstep(0.25, 1.6, max(length(dFdx(vViewPosition)), length(dFdy(vViewPosition)))))
                * (0.02 + backlight * 0.23) + gWaterShallow * 0.025) * waterDay;
            totalEmissiveRadiance += vec3(0.38, 0.46, 0.52)
              * gWaterFoam * (0.01 + 0.11 * waterDay);
            // Aerated wake water remains bright even when it interrupts a dark
            // reflection. Keeping this separate from generic shore foam makes
            // the two Kelvin shoulders legible in a normal chase camera.
            totalEmissiveRadiance += vec3(0.62, 0.72, 0.78)
              * gWaterWakeFoam * (0.08 + 0.07 * uDay);
            // Organisms respond to local agitation, not a uniformly emissive
            // planet. Daylight overwhelms the faint glow; breaking crests,
            // plankton lanes and vessel disturbance reveal luminous trails after dusk.
            float biologicalAgitation = clamp(gWaterFoam * 0.72
              + gWaterWakeFoam * 2.4
              + gWaterLangmuir * 1.15
              + smoothstep(0.05, 0.20, length(gWaterMacroSlope)) * 0.42, 0.0, 1.0);
            float biologicalNight = 1.0 - smoothstep(0.0, 0.22, waterDay);
            totalEmissiveRadiance += uWaterBiolumColor
              * uBiologicalActivity * biologicalAgitation * biologicalNight * 2.45;
          }
        }`);
    installSurfaceAtmosphere(material, planet, shader);
  };
  material.customProgramCacheKey = () => `water-regional-wave-field-v39-storm-wash:${hasSurfaceCloudMedium(planet)}:${tidalField ? 'tidal' : 'ordinary'}`;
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uCloudNoise;
        uniform sampler2D uWeatherSystem;
        uniform sampler2D uSurfaceAtlas;
        uniform float uWeatherReady;
        uniform float uLocalLayer, uLayerHigh, uSurfaceRange, uDeckBaseAltitude;
        uniform mat3 uSurfaceSpin;
        ${weatherAtlasGLSL}
        uniform float uCov0;
        uniform float uCov1;
        uniform vec3 uCOff;
        uniform float uCloudRelief;
        varying vec3 vCDir;
        varying float vDeckSun;
        varying vec3 vDeckLight, vDeckSeen, vDeckVeil;
        uniform vec3 uCSun;
        ${cloudDeckLightShader(false)}
        float cloudVertexFbm(vec3 d) {
          float f = texture2D(uCloudNoise, d.xy * 0.55 + uCOff.xy).g * 0.5;
          f += texture2D(uCloudNoise, d.yz * 1.15 + uCOff.yz).r * 0.25;
          f += texture2D(uCloudNoise, d.zx * 2.35 + uCOff.zx).g * 0.125;
          return f / 0.875;
        }
        float weatherSystem(vec3 d) {
          d /= abs(d.x) + abs(d.y) + abs(d.z);
          vec2 oct = d.xz;
          if (d.y < 0.0) oct = (1.0 - abs(oct.yx)) * sign(oct.xy);
          return texture2D(uWeatherSystem, oct * 0.5 + 0.5).r;
        }
        float cloudVertexAmount(vec3 d) {
          if (uWeatherReady > 0.5) {
            float amount = weatherAtlasSample(uWeatherSystem, d).r;
            return uLocalLayer > 0.5 ? synopticCoverage(amount, ${COVERAGE_RAMP}) : amount;
          }
          float fine = cloudVertexFbm(d);
          float base = smoothstep(uCov0, uCov1, fine);
          float system = weatherSystem(d) * smoothstep(0.24, 0.68, fine) * 0.86;
          return max(base, system);
        }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCDir = normalize(position);
        float vertexCloud = cloudVertexAmount(vCDir);
        float altitudeShift = uCloudRelief * pow(vertexCloud, 1.15);
        if (uLocalLayer > 0.5) {
          vec4 layer = weatherAtlasSample(uSurfaceAtlas, vCDir);
          float surface = (weatherAtlasSample(uSurfaceAtlas,
            uSurfaceSpin * vCDir).g * 2.0 - 1.0) * uSurfaceRange;
          float targetAltitude = uLayerHigh > 0.5 ? 11200.0
            : max(250.0, surface + 350.0 + layer.a * 3850.0 + 1100.0);
          altitudeShift += targetAltitude - uDeckBaseAltitude;
        }
        transformed += vCDir * altitudeShift;
        DeckLight lit = deckLight(transformed);
        vDeckSun = dot(vCDir, uCSun);
        vDeckLight = lit.light;
        vDeckSeen = lit.seen;
        vDeckVeil = lit.veil;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uCloudNoise;
        uniform sampler2D uWeatherSystem;
        uniform float uWeatherReady;
        uniform float uLocalLayer, uLayerHigh;
        ${weatherAtlasGLSL}
        uniform float uCov0;
        uniform float uCov1;
        uniform vec3 uCOff;
        uniform float uCamProx;
        uniform float uSurfaceView;
        uniform vec3 uCSun;
        varying vec3 vCDir;
        varying float vDeckSun;
        varying vec3 vDeckLight, vDeckSeen, vDeckVeil;
        uniform vec4 uAirShape;
        ${deckCloudShader(false)}
        float cloudFbm(vec3 d) {
          float s = mix(1.0, 5.4, uSurfaceView);
          float f = texture2D(uCloudNoise, d.xy * (0.55 * s) + uCOff.xy).g * 0.5;
          f += texture2D(uCloudNoise, d.yz * (1.15 * s) + uCOff.yz).r * 0.25;
          f += texture2D(uCloudNoise, d.zx * (2.35 * s) + uCOff.zx).g * 0.125;
          f += texture2D(uCloudNoise, d.xy * (4.8 * s) - uCOff.xz).r * 0.0625;
          return f / 0.9375;
        }
        float weatherSystem(vec3 d) {
          d /= abs(d.x) + abs(d.y) + abs(d.z);
          vec2 oct = d.xz;
          if (d.y < 0.0) oct = (1.0 - abs(oct.yx)) * sign(oct.xy);
          return texture2D(uWeatherSystem, oct * 0.5 + 0.5).r;
        }
        float cloudAmount(vec3 d) {
          if (uWeatherReady > 0.5) {
            float amount = weatherAtlasSample(uWeatherSystem, d).r;
            return uLocalLayer > 0.5 ? deckShare(amount) : amount;
          }
          float fine = cloudFbm(d);
          float base = smoothstep(
            uCov0 - 0.02 * uSurfaceView,
            uCov1 - 0.10 * uSurfaceView,
            fine);
          float system = weatherSystem(d) * smoothstep(0.24, 0.68, fine) * 0.86;
          return max(base, system);
        }`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        {
          vec3 nd = normalize(vCDir);
          float a = cloudAmount(nd), rise = 0.0;
          if (uWeatherReady > 0.5) {
            float fine = deckResolved(nd);
            vec3 sunward = normalize(nd + uCSun * (3.0e4 / uAirShape.x));
            vec4 here = deckGrain(nd), ahead = deckGrain(sunward);
            float cover = cloudAmount(normalize(nd + here.xyz * fine));
            float body = here.w + cover - 1.0;
            a = mix(cover, deckCover(body, cover), fine);
            rise = (ahead.w + cloudAmount(normalize(sunward + ahead.xyz * fine)) - 1.0 - body) * fine;
          } else {
            rise = (cloudAmount(normalize(nd + uCSun * 0.05)) - a) * 2.0;
          }
          // Dense orbital cores must read as kilometres of suspended water,
          // not translucent paint on the planet. A sub-linear response keeps
          // broad opaque bodies while retaining soft procedural edges.
          diffuseColor.a *= pow(a, mix(0.95, 0.72, uSurfaceView)) * uCamProx;
          diffuseColor.rgb = diffuseColor.rgb * vDeckLight * deckRelief(rise, vDeckSun) * vDeckSeen + vDeckVeil;
        }`);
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uGrow;
        uniform float uSway;
        uniform vec4 uWind;
        uniform vec3 uWindAxis;
        uniform vec4 uWindPhase;
        uniform float uWindFlutterPhase;
        uniform vec3 uScatterCam;
        uniform vec2 uScatterFade;
        uniform vec2 uScatterBlend;
          uniform vec4 uBendPos[${SURFACE_INTERACTION_CAP}];
          uniform vec4 uBendData[${SURFACE_INTERACTION_CAP}];
          ${foliageLighting ? 'varying float vFoliageTip; varying vec3 vFoliageViewDir;' : ''}
          ${DISTURBANCE_GLSL}
          // under a landing ship grass and shrubs bend over. Normals stay as authored: grass carries up-facing field
          // normals, and turning them with a flattened blade shades it black.
          mat3 plantBend() {
            #ifdef USE_INSTANCING
              ${amount > 0 ? `vec3 ip = instanceMatrix[3].xyz;
              float r = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47) * 0.137);
              return plantBendMatrix(plantWash(ip, normalize(instanceMatrix[1].xyz), 1.1, uTime),
                mat3(instanceMatrix));` : 'return mat3(1.0);'}
            #else
              return mat3(1.0);
            #endif
          }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${foliageLighting ? 'vFoliageTip = clamp(transformed.y * 2.2, 0.0, 1.0);' : ''}
          #ifdef USE_INSTANCING
          {
            transformed *= uGrow;
            vec3 ip = instanceMatrix[3].xyz;
            float ph = ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47;
            float crush = plantUnderHull(ip, fract(ph * 0.137));
            float k = uSway * max(transformed.y, 0.0) * uWind.z * (1.0 - crush * 0.85);
            float gustEnvelope = 1.0 + uWind.w
              * (0.52 + 0.48 * sin(uTime * 0.23 + ph * 0.11 + uWindPhase.w));
            float along = (0.56 * sin(uTime * 0.82 + ph + uWindPhase.x)
              + 0.29 * sin(uTime * 1.9 + ph * 1.67 + uWindPhase.y)
              ${foliageLighting ? '+ 0.08 * sin(uTime * 7.6 + ph * 2.31 + uWindFlutterPhase)' : ''}) * gustEnvelope
              + 0.34 * uWind.z;
            float across = 0.13 * sin(uTime * 3.4 + ph * 0.73 + uWindPhase.z) * gustEnvelope;
            vec2 flow = vec2(dot(uWindAxis, normalize(instanceMatrix[0].xyz)),
                             dot(uWindAxis, normalize(instanceMatrix[2].xyz)));
            transformed.xz += (flow * along + vec2(-flow.y, flow.x) * across) * k;
            float pressure = 0.0;
            for (int i = 0; i < ${SURFACE_INTERACTION_CAP}; i++) {
              float d = distance(ip, uBendPos[i].xyz);
              float recovery = exp(-uBendData[i].x);
              pressure = max(pressure, (1.0 - smoothstep(0.0, uBendPos[i].w, d))
                * uBendData[i].y * recovery);
            }
            float tip = smoothstep(0.0, 0.65, max(transformed.y, 0.0));
            transformed.x += sin(ph + uWindPhase.x) * pressure * tip * 0.7;
            transformed.z += cos(ph + uWindPhase.x) * pressure * tip * 0.7;
            transformed.y *= 1.0 - pressure * tip * 0.68;
            transformed = plantBend() * transformed;
            // Flatten vertically flush against the ground under hull/ramp without shrinking X/Z to zero
            transformed.y *= mix(1.0, 0.05, crush);
            float scatterScale = 1.0;
            if (uScatterFade.y > 0.0) {
              float sDist = distance(ip, uScatterCam);
              float sJitter = (fract((ph + uWindPhase.x) * 0.271) - 0.5) * (uScatterFade.y - uScatterFade.x) * 0.48;
              scatterScale = 1.0 - smoothstep(uScatterFade.x, uScatterFade.y, sDist + sJitter);
            }
            // A level of a plant gives way to the next halfway across its band. (The
            // WebGPU renderer exchanges the two pixel by pixel: scatter-wgsl.js.)
            if (uScatterBlend.y > 0.0 && distance(ip, uScatterCam) > 0.5 * (uScatterBlend.x + uScatterBlend.y)) scatterScale = 0.0;
            transformed *= scatterScale;
          }
          #endif`);
    if (foliageLighting) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>', `#include <project_vertex>
        vFoliageViewDir = inverseTransformDirection(normalize(-mvPosition.xyz), viewMatrix);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        uniform float uFoliageDay;
        uniform vec3 uFoliageSunDir;
        uniform vec3 uFoliageSunRadiance;
        uniform vec3 uFoliageSkyFill;
        varying float vFoliageTip;
        varying vec3 vFoliageViewDir;`)
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
          nonPerturbedNormal = normal;
        #endif`)
        // Physically-grounded foliage backlit subsurface translucency & sky-dome
        // fill driven strictly by live atmospherically-transmitted sunlight:
        // vertical grass blades intercept low golden-hour rays nearly head-on,
        // creating luminous warm amber-gold backlit tips without white Fresnel
        // blowout or twilight/night self-emission!
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 fView = normalize(vFoliageViewDir);
          float backScatter = pow(clamp(dot(fView, -uFoliageSunDir), 0.0, 1.0), 2.4);
          float tipW = mix(0.32, 1.0, vFoliageTip);
          // Match terrain sky-dome indirect fill smoothly across day, twilight, and night
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uFoliageSkyFill * (0.30 * tipW);
          // Shadow-respecting threshold tuned for grazing 4-deg golden hour sunlight
          float directLuma = dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
          float sunVis = smoothstep(0.0003, 0.010, directLuma);
          vec3 sssTint = max(diffuseColor.rgb, vec3(0.055, 0.085, 0.018)) * vec3(1.55, 1.32, 0.44);
          reflectedLight.directDiffuse += sssTint * uFoliageSunRadiance
            * (0.20 + 1.15 * backScatter) * tipW * mix(0.24, 1.0, sunVis);
        }`);
    } else if (material.vertexColors) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #ifdef USE_COLOR
          totalEmissiveRadiance *= vColor.rgb;
        #endif`);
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aPositionDelta;
        attribute float aLodMorph;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += aPositionDelta * aLodMorph;`);
  };
  _terrainDepthMat = mat;
  return mat;
}
