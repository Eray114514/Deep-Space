import { thermalBudget } from './thermal-budget.js';
import { gamePrefs } from '../../../game-prefs.js';
import { weatherFilm } from '../../../weather/precipitation.js';
// The WebGPU presets share temporal ownership, atmospheric transport and
// composition. All presets draw from the same world-space weather field.
import * as THREE from 'three';
import { ringShadowUniforms, bindRingShadow } from '../../../rings.js';
import { decodeSynopticCoverage, sampleWeatherAtlas } from '../../../cloud/weather-atlas.js';
import { unwindPacked } from '../../../cloud/weather-system.js';
import { liteCloudNoiseTexture } from '../../../cloud/lite-cloud-noise.js';
import { WgslPass } from '../wgsl-pass.js';
import { BREAKUP, FOLDS, setLows } from './cloud-field-wgsl.js';
import { ThermalVolume, forecastVersions } from './thermal-volume.js';
import { ThermalMarchPass } from './thermal-march-pass.js';
import { thermalLayout, thermalShadow, thermalFieldTextures, thermalShadowTextures } from './thermal-field-wgsl.js';
import { thermalNoise } from './thermal-noise.js';
import { thermalTexture } from './thermal-forms.js';
import { CloudShade } from './cloud-shade.js';
import { HillShade } from './hill-shade.js';
import { OcclusionDepth } from '../../world/occlusion-depth.js';
import {
  cloudShadowUniformLayout,
  cloudResolveWGSL,
  cloudResolveUniformLayout,
  cloudResolveTextures,
  cloudCompositeWGSL,
  cloudCompositeUniformLayout,
  cloudCompositeTextures,
  cloudListenerUniformLayout,
} from './lite-cloud-wgsl.js';

// Reject the entire rain march in dry regions. Bound the 34 km ray
// segment on the forecast sphere, including bilinear taps and pole wraps.
export function rainInRange(atlas, eye, spin) {
  const { width, height, data } = atlas;
  const radius = eye.length();
  const arc = radius > 34000 ? Math.asin(34000 / radius) : Math.PI;
  const lat = Math.atan2(eye.y, Math.hypot(eye.x, eye.z));
  const lon = Math.atan2(eye.z, eye.x) + spin;
  const half = Math.abs(lat) + arc >= Math.PI / 2 ? Math.PI : Math.asin(Math.sin(arc) / Math.cos(lat));
  const left = Math.floor((lon - half) * width / (2 * Math.PI) - 0.5);
  const right = Math.ceil((lon + half) * width / (2 * Math.PI) - 0.5);
  const bottom = Math.max(0, Math.floor(((lat - arc) / Math.PI + 0.5) * height - 0.5));
  const top = Math.min(height - 1, Math.ceil(((lat + arc) / Math.PI + 0.5) * height - 0.5));
  for (let y = bottom; y <= top; y++) {
    for (let x = left; x <= right; x++) {
      const col = ((x % width) + width) % width;
      if (data[(y * width + col) * 4 + 3] > 0.018) return true;
    }
  }
  return false;
}

function fract(value) { return value - Math.floor(value); }
function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function sampleLiteNoise(noiseTex, channel, u, v, w) {
  const data = noiseTex?.image?.data;
  const N = noiseTex?.image?.width || 0;
  if (!data || !N) return 0.5;
  const x = u * N - 0.5, y = v * N - 0.5, z = w * N - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const x0 = ((ix % N) + N) % N, x1 = (x0 + 1) % N;
  const y0 = ((iy % N) + N) % N, y1 = (y0 + 1) % N;
  const z0 = ((iz % N) + N) % N, z1 = (z0 + 1) % N;
  const at = (i, j, k) => data[((k * N + j) * N + i) * 4 + channel] / 255;
  const c00 = at(x0, y0, z0) * (1 - fx) + at(x1, y0, z0) * fx;
  const c10 = at(x0, y1, z0) * (1 - fx) + at(x1, y1, z0) * fx;
  const c01 = at(x0, y0, z1) * (1 - fx) + at(x1, y0, z1) * fx;
  const c11 = at(x0, y1, z1) * (1 - fx) + at(x1, y1, z1) * fx;
  const c0 = c00 * (1 - fy) + c10 * fy;
  const c1 = c01 * (1 - fy) + c11 * fy;
  return c0 * (1 - fz) + c1 * fz;
}

// The noise at its second mip, as the shaders read the largest eddies.
const coarseNoise = new WeakMap();
function coarse(noiseTex) {
  const image = noiseTex?.image;
  if (!image?.data || !(image.width >= 4)) return noiseTex;
  let small = coarseNoise.get(image.data);
  if (!small) {
    let { data, width: n } = image;
    for (let level = 0; level < 2; level++) {
      const half = n >> 1, next = new Float32Array(half ** 3 * 4);
      for (let k = 0, o = 0; k < half; k++) for (let j = 0; j < half; j++) for (let i = 0; i < half; i++, o += 4) {
        for (let c = 0; c < 8; c++) {
          const from = (((2 * k + (c >> 2)) * n + 2 * j + (c >> 1 & 1)) * n + 2 * i + (c & 1)) * 4;
          for (let e = 0; e < 4; e++) next[o + e] += data[from + e] / 8;
        }
      }
      data = next; n = half;
    }
    coarseNoise.set(image.data, small = { image: { data, width: n } });
  }
  return small;
}

const LAYER_DEPTH = 11000;
const EVOLVE_HOURS = 14;
const _matrix = new THREE.Matrix4();
const _quaternion = new THREE.Quaternion();
const _sun = new THREE.Vector3();
const _sun1 = new THREE.Vector3();
const _stormUp = new THREE.Vector3();
const _rotation = new THREE.Matrix3();
const _ground = new THREE.Vector3();
const _shadowView = new THREE.Matrix4();
const _shadowFrustum = new THREE.Frustum();

// All readers of the shadow atlas lie inside the cloud shell or the terrain
// shadow fade below it. Use only the four lateral planes: the ray marcher
// ignores camera near/far. Its quarter-pixel jitter stays inside the viewport.
export function cloudShadowInView(u, camera) {
  if (!camera?.isPerspectiveCamera) return true;
  const eye = u.uCameraLocal.value;
  const radius = Math.max(u.uShellTop.value + 0.41 * u.uShellDepth.value,
    u.uShellBase.value + u.uLiftMax.value + 2600);
  const distance = eye.length();
  if (distance <= radius) return true;
  _shadowView.multiplyMatrices(u.uWorldToLocal.value, u.uCameraWorld.value).setPosition(eye).invert();
  _matrix.copy(u.uInvProjection.value).invert().multiply(_shadowView);
  _shadowFrustum.setFromProjectionMatrix(_matrix, THREE.WebGPUCoordinateSystem, true);
  // The fragment shader reconstructs ray positions in single precision.
  const margin = 32 + distance * 1e-4;
  for (let i = 0; i < 4; i++) {
    if (_shadowFrustum.planes[i].constant < -radius - margin) return false;
  }
  return true;
}

const SUBPIXEL_CYCLE = [[-0.25, -0.25], [0.25, 0.25], [0.25, -0.25], [-0.25, 0.25]];

export class LiteCloudPassWebGPU {
  constructor(renderer, camera, atmospherePass, {
    scale = 0.5,
    steps = 96,
    maxPixels = 520000,
    useLogDepth = false,
    format = null,
  } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.atmospherePass = atmospherePass;
    this.scale = scale;
    this.baseScale = scale;
    this.steps = steps;
    this.maxPixels = maxPixels;
    this.useLogDepth = Boolean(useLogDepth);
    this.format = format;

    this.activePlanet = null;
    this.sampleListener = false;
    this.listenerDensity = 0;
    this.listenerProbe = null;
    this.visualEnabled = true;
    this.shadowsEnabled = true;
    this.terrainLift = true;
    this.enabled = false;
    this.frame = 0;
    this.animateJitter = false;

    // 3-attachment MRT: radiance (HalfFloat = 8B) + depth-range (Float = 16B)
    // + shaft-loss (HalfFloat = 8B) = 32B total, fitting WebGPU's default
    // maxColorAttachmentBytesPerSample (32B) with full float32 depth-range precision.
    this.target = new THREE.RenderTarget(1, 1, {
      count: 3,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.target.textures[0].name = 'lite-cloud.radiance';
    this.target.textures[1].name = 'lite-cloud.depth-range';
    this.target.textures[2].name = 'lite-cloud.shaft-loss';
    this.target.textures[1].type = THREE.FloatType;
    this.target.textures[1].minFilter = THREE.NearestFilter;
    this.target.textures[1].magFilter = THREE.NearestFilter;

    const shadowSize = thermalBudget(steps).shade;
    this.shadowTarget = new THREE.RenderTarget(shadowSize, shadowSize, {
      depthBuffer: false,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
    });
    this.shadowTarget.texture.name = 'lite-cloud.shadow';
    this.shadowAnchor = new THREE.Vector3();
    this.shadowCache = {
      age: Infinity, eye: new THREE.Vector3(), sun: new THREE.Vector3(),
      deck: new THREE.Vector3(), sample: new THREE.Vector3(),
    };
    this.shadowRight = new THREE.Vector3(1, 0, 0);
    this.previousShadowPlanet = null;
    this.previousShadowExtent = 0;

    this.history = [0, 1].map((index) => {
      const target = new THREE.RenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      target.texture.name = 'lite-cloud.history-' + index;
      return target;
    });
    this.historyIndex = 0;
    this.historyValid = false;
    this.temporalEnabled = true;
    this.sparseEnabled = true;
    this.sparseFrame = 0;
    this.previousCamera = new THREE.Vector3();
    this.previousPlanet = null;
    this.previousSun = new THREE.Vector3();
    this.previousLocalToView = new THREE.Matrix3();
    this.previousDeck = new THREE.Matrix3();
    this.settleFrames = 0;
    this.deckMovingEma = 0;

    const air = atmospherePass?.uniforms || atmospherePass?.material?.uniforms || {};
    const field = {
      uNoise: { value: null },
      uDetailNoise: { value: null },
      uCells: { value: null },
      tForecast: { value: null },
      uForecastWindow: { value: new THREE.Vector4() },
      uParcelShift: { value: new THREE.Vector3() },
      uStudyAxis: { value: new THREE.Vector3() },
      uIsolated: { value: 0 },
      uReference: { value: 0 },
      uInspect: { value: 0 },
      uCloudTex: { value: null },
      uCloudMat: { value: new THREE.Matrix3() },
      uSynoptic: { value: 0 },
      uClimate: { value: new THREE.Vector3() },
      uHasHiAtlas: { value: 0 },
      uLowsA: { value: new THREE.Matrix4() },
      uLowsB: { value: new THREE.Matrix4() },
      uEvolve: { value: 0 },
      uWarp: { value: 11000 },
      uLightLod: { value: 1 },
      uShellBase: { value: 1 },
      uShellTop: { value: 2 },
      uShellDepth: { value: LAYER_DEPTH },
      uSurfaceTex: { value: null },
      uSurfaceRange: { value: 1 },
      uLiftBase: { value: 0 },
      uLiftOn: { value: 0 },
      uLiftMax: { value: 0 },
    };
    const shadow = {
      tShadow: { value: this.shadowTarget.texture },
      uShadowX: { value: new THREE.Vector3(1, 0, 0) },
      uShadowY: { value: new THREE.Vector3(0, 0, 1) },
      uShadowCenter: { value: new THREE.Vector2() },
      uShadowExtent: { value: 1 },
      uShadowOn: { value: 0 },
    };
    const extinction = { value: 0.005 };
    const subpixel = { value: new THREE.Vector2() };
    const marchTexel = { value: new THREE.Vector2(1, 1) };
    const cloudInverseProjection = { value: new THREE.Matrix4() };
    const sceneJitterUv = { value: new THREE.Vector2() };
    this.subpixelIndex = 0;
    this.historyRatio = 1;

    const flightGrid = { value: 0 };
    this.marchUniforms = {
      uFlightGrid: flightGrid,
      ...air,
      ...field,
      ...shadow,
      ...ringShadowUniforms(),
      uInvProjection: cloudInverseProjection,
      uSceneJitterUv: sceneJitterUv,
      tSceneDepth: air.tSceneDepth || { value: null },
      tOcclusionDepth: { value: null },
      uOcclusionDepth: { value: 0 },
      uFrame: { value: 0 },
      uExtinction: extinction,
      uScatterGain: { value: 3.6 },
      uPixelAngle: { value: 0.002 },
      uCloudCast: { value: 1 },
      uLightOrigin: { value: new THREE.Vector4(0, 0, 0, 0) },
      tCloudLight: { value: null },
      tCloudField: { value: null },
      tThermalFar: { value: null },
      tThermalBounds: { value: null },
      tHillShade: { value: null },
      tThermalFill: { value: null },
      tAirFrustumBuf: { value: null },
      uAirFrustumMax: air.uAirFrustumMax || { value: 0 },
      uAirClearTo: air.uAirClearTo || { value: 0 },
      uShaftStrength: { value: 1 },
      uPrecipitation: { value: null },
      uFilm: weatherFilm.uFilm,
      uSquall: weatherFilm.uSquall,
      uRainClimate: { value: new THREE.Vector3() },
      uStrikeR: { value: 0 },
      uFlash: { value: new THREE.Vector4(0, 0, 0, 0) },
      uCloudTint: { value: new THREE.Color(1, 1, 1) },
      uSubpixel: subpixel,
      uMarchTexel: marchTexel,
    };
    this.shadowUniforms = {
      ...field,
      uCameraLocal: air.uCameraLocal || { value: new THREE.Vector3() },
      uSunDirection0: air.uSunDirection0 || { value: new THREE.Vector3(0, 1, 0) },
      uShadowX: shadow.uShadowX,
      uShadowY: shadow.uShadowY,
      uShadowCenter: shadow.uShadowCenter,
      uShadowExtent: shadow.uShadowExtent,
      uExtinction: extinction,
    };
    this.resolveUniforms = {
      uFlightGrid: flightGrid,
      tCurrent: { value: this.target.textures[0] },
      tCurrentAux: { value: this.target.textures[1] },
      tHistory: { value: null },
      tSceneDepth: { value: null },
      uCameraLocal: air.uCameraLocal || { value: new THREE.Vector3() },
      uCameraFar: air.uCameraFar || { value: 1e7 },
      uShellTop: field.uShellTop,
      uShellBase: field.uShellBase,
      uGroundR: air.uGroundR || { value: 1 },
      uInvProjection: cloudInverseProjection,
      uSceneJitterUv: sceneJitterUv,
      uCameraWorld: air.uCameraWorld || { value: new THREE.Matrix4() },
      uWorldToLocal: air.uWorldToLocal || { value: new THREE.Matrix4() },
      uPrevProjection: { value: new THREE.Matrix4() },
      uPrevLocalToView: { value: new THREE.Matrix3() },
      uCameraDelta: { value: new THREE.Vector3() },
      uDeckDelta: { value: new THREE.Matrix3() },
      uDeckCameraDelta: { value: new THREE.Vector3() },
      uCloudTexel: marchTexel,
      uHistTexel: { value: new THREE.Vector2(1, 1) },
      uHistSize: { value: new THREE.Vector2(1, 1) },
      uSubpixel: subpixel,
      uHistoryWeight: { value: 0 },
      uSettling: { value: 1 },
      uDeckMoving: { value: 0 },
      uCurrentWeight: { value: 0.18 },
    };
    this.compositeUniforms = {
      uFlightGrid: flightGrid,
      ...field,
      ...shadow,
      uShadowOn: { value: 0 },
      tBase: { value: null },
      tSceneDepth: { value: null },
      tCloud: { value: this.target.textures[0] },
      tCloudAux: { value: this.target.textures[1] },
      tShaft: { value: this.target.textures[2] },
      uInvProjection: air.uInvProjection || { value: new THREE.Matrix4() },
      uSceneJitterUv: sceneJitterUv,
      uCameraWorld: air.uCameraWorld || { value: new THREE.Matrix4() },
      uWorldToLocal: air.uWorldToLocal || { value: new THREE.Matrix4() },
      uCameraLocal: air.uCameraLocal || { value: new THREE.Vector3() },
      uSunDirection0: air.uSunDirection0 || { value: new THREE.Vector3(0, 1, 0) },
      uSunDirection1: air.uSunDirection1 || { value: new THREE.Vector3(0, 1, 0) },
      uSunEnergy0: air.uSunEnergy0 || { value: 1 },
      uSunEnergy1: air.uSunEnergy1 || { value: 0 },
      uCameraFar: air.uCameraFar || { value: 1e7 },
      uGroundR: air.uGroundR || { value: 1 },
      uPlume: air.uPlume || { value: 0 },
      tPlume: air.tPlume || { value: null },
      tPlumeDepth: air.tPlumeDepth || { value: null },
      uFullPixelAngle: { value: 0.001 },
      uCloudTexel: marchTexel,
      uHistTexel: { value: new THREE.Vector2(1, 1) },
      uSubpixel: subpixel,
    };

    // The clouds' shadows on what lies below them, for the passes and materials there.
    this.shade = new CloudShade(renderer, thermalBudget(steps).shade);
    this.surfaceUniforms = { ...this.compositeUniforms, ...this.shade.uniforms, uShadowOn: shadow.uShadowOn, shade: this.shade.lent };

    // Material-like aliases for callers/diagnostics inspecting `.marchMaterial.uniforms` etc.
    this.marchMaterial = { uniforms: this.marchUniforms, defines: { MARCH_STEPS: steps } };
    this.shadowMaterial = { uniforms: this.shadowUniforms };
    this.resolveMaterial = { uniforms: this.resolveUniforms };
    this.compositeMaterial = { uniforms: this.compositeUniforms };

    const depthConsts = { USE_LOG_DEPTH: this.useLogDepth ? 1 : 0 };
    this._createVolume(steps);
    this.marchPass = this._createMarchPass(steps);
    this.resolvePass = new WgslPass(renderer, {
      label: 'LiteCloudResolveWebGPU',
      code: cloudResolveWGSL,
      uniforms: this.resolveUniforms,
      layout: cloudResolveUniformLayout,
      textures: cloudResolveTextures,
      constants: depthConsts,
    });
    this.compositePass = new WgslPass(renderer, {
      label: 'LiteCloudCompositeWebGPU',
      code: cloudCompositeWGSL,
      uniforms: this.compositeUniforms,
      layout: cloudCompositeUniformLayout,
      textures: cloudCompositeTextures,
      format,
      constants: depthConsts,
    });
    // (now, before the hundreds of programs of the first scene ask for the processor)
    this.prewarm().catch(() => {});
  }

  _createVolume(steps) {
    this.volume = new ThermalVolume(this.renderer, this.marchUniforms, thermalBudget(steps));
    const layout = [...cloudShadowUniformLayout, ...thermalLayout];
    for (const { uniform } of Object.values(thermalShadowTextures)) this.shadowUniforms[uniform] = this.marchUniforms[uniform];
    this.shadowPass = new WgslPass(this.renderer, {
      label: 'LiteCloudShadowWebGPU',
      code: thermalShadow(layout),
      uniforms: this.shadowUniforms,
      layout,
      textures: thermalShadowTextures,
    });
  }

  _createMarchPass(steps) {
    const options = {
      label: `LiteCloudMarchWebGPU(${steps})`,
      uniforms: this.marchUniforms,
      useLogDepth: this.useLogDepth,
      constants: () => ({
        USE_LOG_DEPTH: this.useLogDepth ? 1 : 0,
        TRACE_CLOUD_SHADOW: this.marchUniforms.uReference.value,
        STELLAR_UNION_OCCLUSION: this.marchUniforms.uLocalOccluderCount?.value > 1 ? 1 : 0,
      }),
    };
    return new ThermalMarchPass(this.renderer, options, steps, this.volume);
  }

  async checkCompilation() {
    await Promise.all([
      this.shadowPass.checkCompilation(),
      this.shade.checkCompilation(),
      ...this.volume.passes.map(pass => pass.checkCompilation()),
      this.marchPass.checkCompilation(),
      this.resolvePass.checkCompilation(),
      this.compositePass.checkCompilation(),
    ]);
  }

  // They are long, and take seconds where the browser meets them for the first time.
  prewarm() {
    return Promise.all([this.marchPass.prewarmFor(this.target), this.shadowPass.prewarmFor(this.shadowTarget),
      this.resolvePass.prewarmFor(this.history[0]), this.compositePass.prewarmAsync('rgba16float'),
      ...[...this.volume.passes, ...Object.values(this.shade.passes)].map(pass => pass.ready)]);
  }

  static supports(planet) {
    return Boolean(planet?.cloudShadowTex && planet.cloudMesh && planet.atmoMesh);
  }

  setVisualEnabled(enabled) {
    this.visualEnabled = Boolean(enabled);
    this.#refresh();
  }

  setQuality({ scale, baseScale, steps } = {}) {
    if (Number.isFinite(scale)) {
      this.scale = THREE.MathUtils.clamp(scale, 0.16, 1);
      if (this.scale > this.baseScale) this.baseScale = this.scale;
    }
    if (Number.isFinite(baseScale)) this.baseScale = THREE.MathUtils.clamp(baseScale, 0.2, 1);
    if (Number.isInteger(steps) && steps !== this.steps) {
      this.resetHistory();
      if (thermalBudget(this.steps) !== thermalBudget(steps)) {
        this.shade.dispose();
        this.shade = new CloudShade(this.renderer, thermalBudget(steps).shade);
        this.shadowTarget.setSize(this.shade.side, this.shade.side);
        Object.assign(this.surfaceUniforms, this.shade.uniforms, { shade: this.shade.lent });
        this.historyValid = false;
        this._disposeListener();
        this.volume.dispose();
        this.marchUniforms.uIsolated.value = 0;
        this.marchUniforms.uReference.value = 0;
        this.marchUniforms.uInspect.value = 0;
        this.shadowPass.dispose();
        this.shadowCache.age = Infinity;
        this._createVolume(steps);
        const planet = this.activePlanet;
        this.activePlanet = null;
        this.setActivePlanet(planet);
      }
      this.steps = steps;
      this.marchMaterial.defines.MARCH_STEPS = steps;
      this.marchPass.dispose();
      this.marchPass = this._createMarchPass(steps);
    }
  }

  exchangeTemporalState(other) {
    if (!other || other === this) return;
    for (const key of ['history', 'historyIndex', 'historyValid', 'frame', 'previousCamera',
      'previousPlanet', 'previousSun', 'previousLocalToView', 'previousDeck', 'settleFrames',
      'deckMovingEma', 'subpixelIndex', 'historyRatio', 'baseScale', 'target']) {
      const value = this[key];
      this[key] = other[key];
      other[key] = value;
    }
    this.resolveUniforms.tCurrent.value = this.target.textures[0];
    this.resolveUniforms.tCurrentAux.value = this.target.textures[1];
    this.compositeUniforms.tShaft.value = this.target.textures[2];
    other.resolveUniforms.tCurrent.value = other.target.textures[0];
    other.resolveUniforms.tCurrentAux.value = other.target.textures[1];
    other.compositeUniforms.tShaft.value = other.target.textures[2];

    this.marchPass?.sparse?.invalidate();
    other.marchPass?.sparse?.invalidate();
    for (const name of ['uPrevLocalToView', 'uPrevProjection']) {
      const a = this.resolveUniforms[name]?.value;
      const b = other.resolveUniforms[name]?.value;
      if (a?.clone && b?.copy) { const t = a.clone(); a.copy(b); b.copy(t); }
    }
    const mine = this.activePlanet;
    const theirs = other.activePlanet;
    this.activePlanet = null;
    other.activePlanet = null;
    this.setActivePlanet(theirs);
    other.setActivePlanet(mine);
    if (mine) mine.liteCloudActive = true;
    if (theirs) theirs.liteCloudActive = true;
  }

  setActivePlanet(planet) {
    const next = LiteCloudPassWebGPU.supports(planet) ? planet : null;
    if (next !== this.activePlanet) {
      this.volume.detachWater();
      if (this.activePlanet) this.activePlanet.liteCloudActive = false;
      this.activePlanet = next;
      this.listenerDensity = 0;
      this.rainTexture?.dispose();
      this.rainTexture = null;
      this.marchUniforms.uPrecipitation.value = null;
      if (next) {
        const u = this.marchUniforms;
        u.uNoise.value = liteCloudNoiseTexture();
        u.uDetailNoise.value = thermalNoise();
        u.uCells.value = thermalTexture();
        const seed = next.intSeed || 0;
        u.uParcelShift.value.set(seed & 1023, (seed >>> 10) & 1023, (seed >>> 20) & 1023).multiplyScalar(1 / 1024);
        u.uSynoptic.value = next.weatherField?.synoptic ? 1 : 0;
        // Marine inversion, freezing air and aridity. A diagnostic weather
        // fixture keeps its prescribed appearance on every planet.
        u.uClimate.value.set(
          next.type === 'ocean' ? 1 : 0,
          next.type === 'ice' ? 1 : 0,
          next.type === 'desert' ? 1 : 0,
        ).multiplyScalar(u.uSynoptic.value);
        u.uHasHiAtlas.value = next.cloudWeatherHiTex ? 1 : 0;
        const floor = next.hasLiquid && Number.isFinite(next.seaLevel) ? Math.max(next.seaLevel, 0) : 0;
        const atmoTop = Math.max(1000, Number(this.atmospherePass?.profileState?.profile?.topAltitudeMeters) || next.R * 0.09);
        const tropoScale = THREE.MathUtils.clamp(atmoTop / 65000, 0.14, 1.0);
        const shellDepth = LAYER_DEPTH * tropoScale;
        const base = floor + THREE.MathUtils.clamp((next.hAmp || 0) * 0.25, 1500 * tropoScale, 3500 * tropoScale);
        const synoptic = this.terrainLift && Boolean(next.weatherField?.synoptic && next.cloudWeatherHiTex);
        const highest = synoptic ? Number(next.weatherField.surfaceBoundsMeters?.[1]) || 0 : 0;
        const maxLift = synoptic ? THREE.MathUtils.clamp((highest + 500 - base) * 0.85, 0, 9000 * tropoScale) : 0;
        const lclHeadroom = next.cloudWeatherHiTex ? 1800 * tropoScale : 0;
        u.uLiftOn.value = synoptic ? 1 : 0;
        u.uLiftMax.value = maxLift;
        u.uLiftBase.value = base;
        u.uSurfaceRange.value = synoptic ? next.weatherField.surfaceRangeMeters || 1 : 1;
        u.uShellDepth.value = shellDepth;
        u.uShellBase.value = next.R + base;
        u.uShellTop.value = next.R + base + shellDepth + maxLift + lclHeadroom;
        u.uExtinction.value = 0.063 / Math.pow(tropoScale, 0.55);
        u.uCloudTint.value.set(
          next.type === 'toxic' ? 0xf0e7cf
            : next.type === 'desert' ? 0xfff0dc
              : next.type === 'lava' ? 0xffd5be
                : 0xffffff,
        );
        if (next.type === 'exotic' && next.atmoColor) {
          u.uCloudTint.value.lerp(next.atmoColor, 0.16);
        }
        bindRingShadow(u, next);
        this.layerMeters = { base, top: base + shellDepth };
      }
    }
    this.#refresh();
  }

  #refresh() {
    const planet = this.activePlanet;
    const enabled = Boolean(planet && this.visualEnabled && planet.cloudVisualEnabled !== false);
    if (enabled && !this.enabled) this.historyValid = false;
    this.enabled = enabled;
    if (planet) planet.liteCloudActive = this.enabled;
  }

  // The forecast already interpolated wind and precipitation for gameplay.
  // Share its float array and account for south-first rows in the shader.
  #updatePrecipitation(planet, u) {
    const field = planet.weatherField;
    const atlas = field?.precipitationAtlas;
    u.uPrecipitation.value = planet.cloudShadowTex;
    u.uRainClimate.value.set(0, 0, 0);
    u.uFlash.value.set(0, 0, 0, 0);
    if (!atlas || Math.abs(atlas.hours - planet.weatherHours) > 1 / 300 + 1e-9) return;
    const eye = u.uCameraLocal.value;
    const flash = field.stormLightAt(_stormUp.copy(eye).normalize(), planet.weatherHours);
    if (flash) {
      const r = u.uShellBase.value + 0.19 * u.uShellDepth.value;
      const dim = gamePrefs.get().game.dimLightning;
      u.uFlash.value.set(flash.x * r, flash.y * r, flash.z * r, flash.power * (dim ? 0.13 : 1));
      _stormUp.set(flash.x, flash.y, flash.z);
      u.uStrikeR.value = Math.max(planet.seaRadius || 0, planet.surfaceRadius?.(_stormUp) || planet.R);
    }
    if (eye.length() > u.uShellTop.value || !rainInRange(atlas, eye, planet.weatherHours * field.windRadiansPerHour)) return;
    if (this.rainTexture?.image.data !== atlas.data) {
      this.rainTexture?.dispose();
      const tex = new THREE.DataTexture(atlas.data, atlas.width, atlas.height, THREE.RGBAFormat, THREE.FloatType);
      tex.name = 'cloud.wind-precipitation';
      this.rainTexture = tex;
    }
    if (this.rainTexture.userData.atlas !== atlas) {
      this.rainTexture.userData.atlas = atlas;
      this.rainTexture.needsUpdate = true;
    }
    u.uPrecipitation.value = this.rainTexture;
    u.uRainClimate.value.set(field.profile.temperatureK, field.profile.polarCoolingK, 1);
  }

  weatherSampleAt(localPos) {
    const planet = this.activePlanet;
    if (!planet || !localPos) return null;
    const len = localPos.length();
    if (!(len > 0)) return null;
    const u = this.marchUniforms;
    const dir = { x: localPos.x / len, y: localPos.y / len, z: localPos.z / len };
    const base = u.uLiftBase.value;
    const isSynoptic = Boolean(planet.weatherField?.synoptic);
    let lift = 0;
    if (isSynoptic && this.terrainLift && planet.cloudWeatherHiTex) {
      const surfaceAtlas = planet.cloudWeatherHiTex?.userData?.weatherAtlas;
      const surface = surfaceAtlas
        ? (sampleWeatherAtlas(surfaceAtlas, dir)[1] * 2 - 1) * u.uSurfaceRange.value
        : (planet.weatherField.surfaceAt?.(dir) ?? 0);
      lift = THREE.MathUtils.clamp(Math.max(surface + 500 - base, 0) * 0.85, 0, u.uLiftMax.value);
    }
    const cloudBaseAlt = base + lift;
    const rBase = planet.R + cloudBaseAlt;
    const px = dir.x * rBase, py = dir.y * rBase, pz = dir.z * rBase;
    const spin = planet.cloudSpin || 0;
    const cs = Math.cos(spin), sn = Math.sin(spin);
    const qx = cs * px - sn * pz, qy = py, qz = sn * px + cs * pz;
    // Sample the weather at the local cloud base. Advect both forecasts
    // with the same tangential displacement as the volume. Terrain stays put.
    const noiseTex = u.uDetailNoise.value || thermalNoise();
    const sx = 0.60 * qx + 0.48 * qy - 0.64 * qz;
    const sy = 0.80 * qy + 0.60 * qz;
    const sz = 0.80 * qx - 0.36 * qy + 0.48 * qz;
    const warp = channel => sampleLiteNoise(noiseTex, channel,
      sx / 371000 + 0.17, sy / 371000 + 0.17, sz / 371000 + 0.17) - 0.5;
    const wx = warp(0), wy = warp(1), wz = warp(2);
    const along = (wx * qx + wy * qy + wz * qz) / (rBase * rBase);
    const stretch = (planet.R + base) * 0.014;
    const weatherDir = {
      x: qx + (wx - qx * along) * stretch,
      y: qy + (wy - qy * along) * stretch,
      z: qz + (wz - qz * along) * stretch,
    };
    const hiAtlas = planet.cloudWeatherHiTex?.userData?.weatherAtlas;
    const [, , rainband, lcl01] = hiAtlas ? sampleWeatherAtlas(hiAtlas, weatherDir) : [0, 0, 0, 0];
    const lclShift = Math.max(0, Math.min(1, lcl01)) * 1600 * (u.uShellDepth.value / 11000);
    const cycles = ((planet.weatherHours || 0) / EVOLVE_HOURS) % 1024;
    const fa = Math.floor(cycles), fb = Math.floor(cycles + 0.5);
    const waRaw = 1 - Math.abs(2 * fract(cycles) - 1);
    const wa = waRaw * waRaw * (3 - 2 * waRaw);
    const flow = unwindPacked(hiAtlas?.lows, { x: qx, y: qy, z: qz });
    const rx = 0.80 * flow.x - 0.48 * flow.y + 0.36 * flow.z;
    const ry = 0.60 * flow.x + 0.64 * flow.y - 0.48 * flow.z;
    const rz = 0.60 * flow.y + 0.80 * flow.z;
    const vx = 0.60 * flow.x + 0.48 * flow.y - 0.64 * flow.z;
    const vy = 0.80 * flow.y + 0.60 * flow.z;
    const vz = 0.80 * flow.x - 0.36 * flow.y + 0.48 * flow.z;
    // Match weatherSampleAt in cloud-field-wgsl.
    const oa = [0.731, 0.317, 0.547].map(k => fract(k * fa));
    const ob = [0.413, 0.871, 0.229].map(k => fract(k * fb) + 0.5);
    const calm = coarse(noiseTex), [carry, sweep] = FOLDS.carry;
    const stir = [0, 1, 2].map(k => sampleLiteNoise(calm, k,
      vx / FOLDS.stir + 0.61, vy / FOLDS.stir + 0.61, vz / FOLDS.stir + 0.61) - 0.496);
    const eddies = [0, 1, 2].map(k => sampleLiteNoise(calm, k, (rx + FOLDS.bend * stir[0]) / FOLDS.eddies + 0.37,
      (ry + FOLDS.bend * stir[1]) / FOLDS.eddies + 0.37, (rz + FOLDS.bend * stir[2]) / FOLDS.eddies + 0.37) - 0.496);
    const fx = rx + carry * stir[0] + sweep * eddies[1];
    const fy = ry + carry * stir[1] + sweep * eddies[2];
    const fz = rz + carry * stir[2] + sweep * eddies[0];
    const wide = (channel, o) => sampleLiteNoise(noiseTex, channel,
      fx / 617000 + o[0], fy / 617000 + o[1], fz / 617000 + o[2]) - 0.496;
    const banks = [0, 1, 2].map(k => wide(k, oa) * wa + wide(k, ob) * (1 - wa));
    let breakup = 0;
    BREAKUP.wide.forEach((share, k) => { breakup += share * banks[k]; });
    breakup /= Math.hypot(wa, 1 - wa);
    BREAKUP.eddies.forEach((share, k) => { breakup += share * eddies[k]; });
    BREAKUP.close.forEach((share, k) => {
      breakup += share * (sampleLiteNoise(noiseTex, k, (vx + FOLDS.drawn * banks[1]) / 143000 + 0.27,
        (vy + FOLDS.drawn * banks[2]) / 143000 + 0.27, (vz + FOLDS.drawn * banks[0]) / 143000 + 0.27) - 0.496);
    });
    const cloudAtlas = planet.cloudShadowTex?.userData?.weatherAtlas;
    const [potential, , strat] = cloudAtlas ? sampleWeatherAtlas(cloudAtlas, weatherDir) : [0, 0, 0, 0];
    const hold = Math.max(smoothstep(0.12, 0.62, rainband), 0.55 * smoothstep(0.42, 0.85, strat));
    const cover = isSynoptic ? decodeSynopticCoverage(potential + breakup * (0.62 - 0.36 * hold)) : potential;
    return { cloudBaseAlt: cloudBaseAlt + lclShift, cover };
  }

  #renderShadowMap(planet, encoder) {
    const u = this.marchUniforms;
    _sun.copy(u.uSunDirection0.value).normalize();
    const camera = u.uCameraLocal.value;
    const radius = camera.length();
    const altitude = Math.max(0, radius - planet.R);
    const wanted = Math.max(25000, altitude * 3 + 25000);
    let extent = Math.min(planet.R * 1.15, 25000 * 2 ** (Math.ceil(Math.log2(wanted / 25000) * 2) / 2));
    if (planet === this.previousShadowPlanet && this.previousShadowExtent > extent
      && wanted > this.previousShadowExtent / Math.SQRT2 * 0.92) {
      extent = this.previousShadowExtent;
    }
    const texel = 2 * extent / this.shadowTarget.width;
    _ground.copy(camera).setLength(planet.R);
    if (planet !== this.previousShadowPlanet || extent !== this.previousShadowExtent
      || _ground.distanceToSquared(this.shadowAnchor) > (extent * 0.35) ** 2) {
      this.shadowAnchor.copy(_ground);
      this.previousShadowPlanet = planet;
      this.previousShadowExtent = extent;
    }
    const cache = this.shadowCache;
    // The full sun map is independent of the camera frustum. Keep its
    // transform intact across turns and refresh before advection drifts
    // by a third of a texel. The projected map fades at its margins.
    const reuseDistance = extent * 0.045;
    const weather = u.uCloudTex.value;
    const surface = u.uSurfaceTex.value;
    if (this.historyValid && cache.age < Infinity
      && cache.planet === planet && extent === u.uShadowExtent.value && cache.edition === this.volume.relief.edition
      && weather === cache.weather && weather.version === cache.version
      && surface === cache.surface && surface.version === cache.surfaceVersion
      && camera.distanceToSquared(cache.eye) < reuseDistance ** 2
      && _sun.distanceToSquared(cache.sun) < 1e-7
      && Math.abs(u.uEvolve.value - cache.evolve) < 0.0005
      && cache.sample.copy(cache.eye).applyMatrix3(u.uCloudMat.value)
        .distanceToSquared(cache.deck) < (0.33 * texel) ** 2) {
      cache.age++;
      return;
    }
    cache.age = Infinity;
    const x = u.uShadowX.value;
    const y = u.uShadowY.value;
    x.copy(this.shadowRight).addScaledVector(_sun, -this.shadowRight.dot(_sun));
    if (x.lengthSq() < 1e-6) {
      x.set(0, 1, 0);
      if (Math.abs(_sun.y) > 0.92) x.set(1, 0, 0);
      x.cross(_sun);
    }
    x.normalize();
    this.shadowRight.copy(x);
    y.crossVectors(_sun, x).normalize();
    const ax = this.shadowAnchor.dot(x);
    const ay = this.shadowAnchor.dot(y);
    u.uShadowCenter.value.set(
      ax + Math.round((_ground.dot(x) - ax) / texel) * texel,
      ay + Math.round((_ground.dot(y) - ay) / texel) * texel,
    );
    u.uShadowExtent.value = extent;
    // Keep the snapping anchor and basis continuous when the body re-enters
    // the frame. Temporal cloud resolve still runs over its previous history.
    if (!cloudShadowInView(u, this.camera)) return;
    cache.planet = planet;
    cache.edition = this.volume.relief.edition;
    cache.eye.copy(camera);
    cache.sun.copy(_sun);
    cache.deck.copy(camera).applyMatrix3(u.uCloudMat.value);
    cache.evolve = u.uEvolve.value;
    cache.weather = weather;
    cache.version = weather.version;
    cache.surface = surface;
    cache.surfaceVersion = surface.version;
    cache.age = 0;
    this.shadowPass.render(this.shadowTarget, { encoder });
    this.shade.keep(encoder, this.renderer.backend.get(this.shadowTarget.texture).texture, u);
  }

  #sampleListener(planet, u) {
    const r = u.uCameraLocal.value.length();
    const listening = this.sampleListener && r >= u.uShellBase.value && r <= u.uShellTop.value;
    if (!listening) this.listenerDensity = 0;
    // The first density sample is only for audio. Compile on the way in
    // and let it miss a sample rather than block the cloud entry frame.
    if (!listening && (r < u.uShellBase.value || r > u.uShellTop.value + 60000)) return;
    if (!this.listenerProbe) {
      const target = new THREE.RenderTarget(1, 1, { depthBuffer: false });
      const layout = [...cloudListenerUniformLayout, ...thermalLayout];
      const pass = new WgslPass(this.renderer, {
        label: 'LiteCloudListenerProbeWebGPU',
        code: thermalShadow(layout, true),
        uniforms: u,
        layout,
        textures: thermalFieldTextures,
      });
      const device = this.renderer.backend.device;
      const readBuffer = device.createBuffer({
        size: 256,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const probe = { target, pass, readBuffer, at: -Infinity, busy: false, compiling: true };
      this.listenerProbe = probe;
      pass.prewarmAsync('rgba8unorm').catch(() => {
        // The normal render path can still build a pipeline synchronously.
      }).finally(() => { probe.compiling = false; });
    }
    const probe = this.listenerProbe;
    const now = performance.now();
    if (!listening || probe.compiling || probe.busy || now - probe.at < 160) return;
    probe.at = now;
    probe.busy = true;
    probe.pass.render(probe.target);
    const device = this.renderer.backend.device;
    const gpuTex = this.renderer.backend.get(probe.target.texture).texture;
    const enc = device.createCommandEncoder({ label: 'LiteCloudListenerReadback' });
    enc.copyTextureToBuffer({ texture: gpuTex }, { buffer: probe.readBuffer, bytesPerRow: 256 }, [1, 1]);
    device.queue.submit([enc.finish()]);
    probe.readBuffer.mapAsync(GPUMapMode.READ).then(() => {
      const px = new Uint8Array(probe.readBuffer.getMappedRange());
      if (this.listenerProbe === probe && this.activePlanet === planet && this.sampleListener) this.listenerDensity = px[0] / 255;
      probe.readBuffer.unmap();
    }).catch(() => {
      if (this.listenerProbe === probe) this.listenerDensity = 0;
    }).finally(() => {
      probe.busy = false;
    });
  }

  #prepareField(planet) {
    const u = this.marchUniforms;
    const isSynoptic = Boolean(planet.weatherField?.synoptic);
    u.uCloudTex.value = planet.cloudShadowTex;
    this.#updatePrecipitation(planet, u);
    u.uSurfaceTex.value = planet.cloudWeatherHiTex || planet.cloudShadowTex;
    u.uSynoptic.value = isSynoptic ? 1 : 0;
    u.uHasHiAtlas.value = planet.cloudWeatherHiTex ? 1 : 0;
    setLows(u.uLowsA.value, u.uLowsB.value, planet.cloudWeatherHiTex?.userData.weatherAtlas?.lows);
    u.uLiftOn.value = isSynoptic && this.terrainLift && Boolean(planet.cloudWeatherHiTex) ? 1 : 0;
    _matrix.makeRotationFromQuaternion(_quaternion.copy(planet.cloudMesh.quaternion).invert());
    u.uCloudMat.value.setFromMatrix4(_matrix);
    u.uFrame.value = this.temporalEnabled || this.animateJitter ? (this.frame = (this.frame + 1) % 1024) : 0;

    u.uEvolve.value = ((planet.weatherHours || 0) / EVOLVE_HOURS) % 1024;
    this.volume.prepare(planet);
    if (!this.listenerProbe || this.sampleListener || this.listenerDensity) this.#sampleListener(planet, u);
    u.uShadowOn.value = this.shadowsEnabled ? 1 : 0;
  }

  // The sky and cloud draws share a command encoder. Give the air pass
  // a complete sun projection before it integrates the view ray.
  prepareSurfaceShadow(encoder, view, height) {
    if (!this.shadowsEnabled || !this.atmospherePass.uniforms.uEnabled.value) return null;
    const planet = this.activePlanet;
    // The atmosphere normally refreshes these matrices later, during
    // its draw. The shadow frustum must already see this frame's turn.
    this.camera.updateWorldMatrix(false, false, true);
    this.marchUniforms.uCameraWorld.value.copy(this.camera.matrixWorld);
    this.marchUniforms.uInvProjection.value.copy(view?.inverseProjection || this.camera.projectionMatrixInverse);
    this.#prepareField(planet);
    this.#renderShadowMap(planet, encoder);
    const u = this.marchUniforms;
    this.shade.update(encoder, { eye: u.uCameraLocal.value, ground: planet.R, star: u.uSunDirection0.value, deck: u.uCloudMat.value,
      key: this.volume.forecastKey, inputs: this.volume.inputs, uniforms: u });
    // the sea of the same world is shaded by them
    const water = planet.liquidMat?.userData;
    if (water !== this.shadedWater) {
      if (this.shadedWater) this.shadedWater.cloudShade = null;
      if (water) water.cloudShade = this.surfaceUniforms;
      this.shadedWater = water;
    }
    const c = this.compositeUniforms;
    c.uFullPixelAngle.value = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov || 60) / 2) / Math.max(1, height);
    return this.surfaceUniforms;
  }

  // Accepts the native post chain's view, as well as the renderer-pass signature.
  render(arg0, arg1 = null, arg2 = null, sharedEncoder = null, surface = null) {
    let readBuffer;
    let writeBuffer;
    let view = null;
    if (arg0 === this.renderer) {
      writeBuffer = arg1;
      readBuffer = arg2;
    } else {
      readBuffer = arg0;
      writeBuffer = arg1;
      view = arg2;
    }
    const planet = this.activePlanet;
    if (!planet || !this.enabled) return;

    const u = this.marchUniforms;
    // Clouds already distribute samples over their own history grid. Keep
    // that grid steady while FSR jitters the scene depth and output pixels.
    u.uInvProjection.value.copy(view?.inverseProjection || this.compositeUniforms.uInvProjection.value);
    u.uSceneJitterUv.value.set(
      (view?.jitterPixels.x ?? 0) / readBuffer.width,
      (view?.jitterPixels.y ?? 0) / readBuffer.height,
    );
    if (!surface) this.#prepareField(planet);
    // Composite shading is the fallback for a standalone pass with no
    // participating atmosphere.
    this.compositeUniforms.uShadowOn.value = surface ? 0 : u.uShadowOn.value;
    // These passes have distinct uniforms and consume the previous pass's
    // textures. Submit them in dependency order in one command buffer.
    const device = this.renderer.backend.device;
    const encoder = sharedEncoder ?? device.createCommandEncoder({ label: 'LiteCloud' });
    const viewSpan = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov || 60) / 2);
    this.compositeUniforms.uFullPixelAngle.value = viewSpan / Math.max(1, readBuffer.height);
    if (!surface && this.shadowsEnabled) this.#renderShadowMap(planet, encoder);
    this.volume.render(encoder);
    const reliefEdition = this.volume?.relief?.edition ?? 0;
    const forecastKey = this.volume?.forecastKey ?? null;
    // The weather goes on by a hair several times a second, and the sheets of the far clouds
    // are drawn again some rows at a time. The rays that wait their turn take that up within
    // four frames. Only for other sheets, or another map of the weather, are all of them traced.
    const past = this._lastForecastKey;
    const elsewhere = forecastKey !== past
      && !(past && forecastKey && forecastKey.every((v, i) => v === past[i] || forecastVersions.includes(i)));
    if (reliefEdition !== this._lastReliefEdition || elsewhere) this.marchPass?.sparse?.invalidate();
    this._lastReliefEdition = reliefEdition;
    this._lastForecastKey = forecastKey;
    // Keep stochastic reconstruction in orbit and unlit scenes.
    // Match the near-field transition used by the march.
    const radius = u.uCameraLocal.value.length();
    u.uFlightGrid.value = u.uLightOrigin.value.w > 0 && radius > 0
      ? smoothstep(-1600, -250, radius - u.uShellBase.value)
        * (1 - smoothstep(1500, 9000, radius - u.uShellTop.value))
        * smoothstep(-0.14, -0.07, u.uCameraLocal.value.dot(_sun.copy(u.uSunDirection0.value).normalize()) / radius)
      : 0;

    const pixels = readBuffer.width * readBuffer.height;
    const pixelCapScale = Math.sqrt(this.maxPixels / Math.max(1, pixels));
    const baseScale = Math.min(Math.max(this.baseScale || this.scale, this.scale), pixelCapScale);
    // At low FSR input resolutions the final adaptive cut was stretching
    // one ray over more than 2.6 history texels. Limit that stretch to
    // 2.4 below 320 rows. Never exceed the preset or its pixel budget.
    const floor = this.temporalEnabled && this.captureMotion && baseScale <= 0.55
      ? Math.min(baseScale / 1.2, 320 / readBuffer.height) : 0;
    // Keep the full history grid. On the spatial path trace fewer new rays
    // and let the existing subpixel cycle fill the grid over four frames.
    const traceScale = this.steps <= 56 && this.temporalEnabled && !this.captureMotion
      ? Math.min(this.scale, 0.16) : this.scale;
    const scale = Math.min(Math.max(traceScale, floor), pixelCapScale);
    const width = Math.max(1, Math.round(readBuffer.width * scale));
    const height = Math.max(1, Math.round(readBuffer.height * scale));
    const ratio = this.temporalEnabled && baseScale <= 0.55 ? 2 : 1;
    const histScale = this.temporalEnabled ? Math.min(1, baseScale * ratio) : baseScale;
    const histW = Math.max(1, Math.round(readBuffer.width * histScale));
    const histH = Math.max(1, Math.round(readBuffer.height * histScale));
    if (this.target.width !== width || this.target.height !== height) {
      this.target.setSize(width, height);
    }
    const read = this.history[this.historyIndex];
    const write = this.history[1 - this.historyIndex];
    if (write.width !== histW || write.height !== histH) {
      write.setSize(histW, histH);
    }
    if (read.width <= 1 || read.height <= 1) {
      read.setSize(histW, histH);
      this.historyValid = false;
    }
    this.historyRatio = ratio;
    const sub = u.uSubpixel.value;
    const useSparse = this.sparseEnabled && this.temporalEnabled
      && width * height <= 64 * device.limits.maxComputeWorkgroupsPerDimension
      && width * height * 16 <= device.limits.maxStorageBufferBindingSize
      && u.uReference.value === 0 && u.uInspect.value === 0;
    if (ratio === 2) {
      if (useSparse) {
        // Decouple subpixel phase from the 2x2 sparse tile cadence so every tile
        // visits all four subpixel quadrants evenly over 16 frames.
        this.sparseFrame = (this.sparseFrame + 1) & 1023;
        this.subpixelIndex = ((this.sparseFrame & 3) + ((this.sparseFrame >> 2) & 3)) & 3;
      } else {
        this.subpixelIndex = (this.subpixelIndex + 1) & 3;
      }
      sub.set(SUBPIXEL_CYCLE[this.subpixelIndex][0], SUBPIXEL_CYCLE[this.subpixelIndex][1]);
    } else {
      if (useSparse) this.sparseFrame = (this.sparseFrame + 1) & 1023;
      sub.set(0, 0);
    }
    u.uMarchTexel.value.set(1 / width, 1 / height);
    u.uPixelAngle.value = viewSpan / Math.max(1, histH) * (ratio === 2 ? 1.15 : 1);

    const sceneDepth = this.atmospherePass?.sceneDepthTexture || readBuffer.depthTexture || null;
    u.tSceneDepth.value = sceneDepth;
    // The nearest point on the cloud shell is a lower bound in every
    // direction. Convert that distance to a conservative reversed Z using
    // the most oblique corner ray, including off-axis projections.
    u.uOcclusionDepth.value = 0;
    u.tOcclusionDepth.value = null;
    let coarseOccTex = null;
    const gap = u.uShellBase.value - u.uCameraLocal.value.length();
    if (!this.useLogDepth && this.camera.reversedDepth && this.camera.isPerspectiveCamera && sceneDepth
      && (gap > 1 || radius <= u.uShellTop.value + 15000)) {
      const depth = this.renderer.backend.get(sceneDepth)?.texture;
      if (depth) {
        this.occlusion ??= new OcclusionDepth(device, 'cloud', 1);
        if (this.occlusion.build(encoder, depth)) {
          coarseOccTex = this.occlusion.texture;
          if (gap > 1) {
            const m = u.uInvProjection.value.elements;
            const z = gap * 0.98 / Math.hypot(1, Math.abs(m[0]) + Math.abs(m[8]), Math.abs(m[5]) + Math.abs(m[9]));
            const limit = -(z * m[15] + m[14]) / (z * m[11] + m[10]);
            if (limit > 0 && limit < 1) {
              u.tOcclusionDepth.value = this.occlusion.texture;
              u.uOcclusionDepth.value = limit;
            }
          }
        }
      }
    }
    {
      this.hills ??= new HillShade(device);
      u.tHillShade.value = this.hills.buffer;
      const airBuf = this.atmospherePass?.lut?.frustumBuffer || null;
      if (airBuf) {
        u.tAirFrustumBuf.value = airBuf;
      } else {
        this._dummyAirBuf ??= device.createBuffer({ label: 'cloud.dummy-air-lut', size: 24, usage: GPUBufferUsage.STORAGE });
        u.tAirFrustumBuf.value = this._dummyAirBuf;
        u.uAirFrustumMax.value = 0;
      }
      this.hills.update(encoder, { shadow: this.sunMaps, planet: this.activePlanet, camera: this.camera,
        turn: _matrix.multiplyMatrices(u.uWorldToLocal.value, u.uCameraWorld.value),
        stars: [{ toward: _sun.copy(u.uSunDirection0.value).normalize(), power: 1 }, { toward: _sun1.copy(u.uSunDirection1.value).normalize(), power: u.uSunEnergy1.value }] });
    }

    const c = this.compositeUniforms;
    c.uHistTexel.value.set(1 / histW, 1 / histH);

    const r = this.resolveUniforms;
    r.uHistTexel.value.set(1 / read.width, 1 / read.height);
    r.uHistSize.value.set(read.width, read.height);
    const cameraLocal = u.uCameraLocal.value;
    r.uCameraDelta.value.subVectors(cameraLocal, this.previousCamera);
    const deck = u.uCloudMat.value;
    r.uDeckDelta.value.copy(this.previousDeck).transpose().multiply(deck);
    r.uDeckCameraDelta.value.copy(cameraLocal).applyMatrix3(r.uDeckDelta.value).sub(this.previousCamera);
    const spin = Math.acos(THREE.MathUtils.clamp((r.uDeckDelta.value.elements[0] + r.uDeckDelta.value.elements[4]
      + r.uDeckDelta.value.elements[8] - 1) / 2, -1, 1));
    const rawDeckMoving = THREE.MathUtils.clamp(spin * planet.R / 10, 0, 1);
    this.deckMovingEma = this.historyValid ? THREE.MathUtils.lerp(this.deckMovingEma, rawDeckMoving, 0.12) : rawDeckMoving;
    r.uDeckMoving.value = this.deckMovingEma;
    this.previousDeck.copy(deck);

    _matrix.multiplyMatrices(u.uWorldToLocal.value, u.uCameraWorld.value);
    _rotation.setFromMatrix4(_matrix).transpose();
    let turned = 0;
    for (let i = 0; i < 9; i++) turned = Math.max(turned, Math.abs(_rotation.elements[i] - this.previousLocalToView.elements[i]));
    // A cut must discard all three histories together: resolve, sparse rays and sight.
    // Use deck-relative motion, too: advancing time can move the clouds under a fixed eye.
    const maxContinuousDelta = Math.max(250, Math.max(0, radius - u.uShellTop.value) * 0.035);
    const projection = view?.projection || this.camera.projectionMatrix;
    const prev = r.uPrevProjection.value.elements;
    const sameLens = Math.abs(projection.elements[0] - prev[0]) < 0.08 * Math.abs(prev[0])
      && Math.abs(projection.elements[5] - prev[5]) < 0.08 * Math.abs(prev[5]);
    const continuous = this.temporalEnabled && this.historyValid && planet === this.previousPlanet
      && read.width === histW && read.height === histH && sameLens && turned < 0.16 && spin < 0.01
      && this.lastSceneWidth === readBuffer.width && this.lastSceneHeight === readBuffer.height
      && this.lastSparse === useSparse && this.lastInspect === u.uInspect.value
      && this.lastReference === u.uReference.value
      && r.uCameraDelta.value.length() < maxContinuousDelta && r.uDeckCameraDelta.value.length() < maxContinuousDelta
      && _sun.copy(u.uSunDirection0.value).normalize().dot(this.previousSun) > 0.99985;
    this.lastSceneWidth = readBuffer.width;
    this.lastSceneHeight = readBuffer.height;
    this.lastSparse = useSparse;
    this.lastInspect = u.uInspect.value;
    this.lastReference = u.uReference.value;
    if (!continuous) this.volume.last.key = null;
    r.uHistoryWeight.value = continuous ? 1 : 0;

    const sparseOut = this.marchPass.render(this.target, {
      encoder,
      sparse: useSparse ? {
        historyTex: read.texture,
        resolveUniforms: r,
        continuous,
        arriving: Boolean(planet.weatherStream?.held),
        phase: this.sparseFrame,
        sceneW: readBuffer.width,
        sceneH: readBuffer.height,
        coarseOccTex,
      } : null,
    });
    if (sparseOut) {
      r.tCurrent.value = sparseOut.rad;
      r.tCurrentAux.value = sparseOut.aux;
      c.tCloudAux.value = sparseOut.aux;
      c.tShaft.value = sparseOut.shaft;
    } else {
      r.tCurrent.value = this.target.textures[0];
      r.tCurrentAux.value = this.target.textures[1];
      c.tCloudAux.value = this.target.textures[1];
      c.tShaft.value = this.target.textures[2];
    }

    const texelsPerRadian = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov || 60) / 2));
    const moved = !continuous || turned * texelsPerRadian > 0.25;
    this.settleFrames = moved ? 6 : Math.max(0, this.settleFrames - 1);
    const settleFraction = this.settleFrames / 6;
    r.uSettling.value = settleFraction;
    r.uCurrentWeight.value = ratio === 2
      ? THREE.MathUtils.lerp(0.10, 0.26, Math.max(settleFraction, r.uDeckMoving.value * 0.45))
      : 0.10;
    this.previousLocalToView.copy(_rotation);
    r.tHistory.value = read.texture;
    r.tSceneDepth.value = sceneDepth;
    if (this.captureMotion && continuous) {
      this.motionProjection ??= new THREE.Matrix4();
      const transform = _matrix.setFromMatrix3(r.uDeckDelta.value).setPosition(r.uDeckCameraDelta.value);
      this.motionRotation ??= new THREE.Matrix4();
      // Map a current view-space point on the moving cloud deck to its previous clip.
      this.motionRotation.setFromMatrix3(r.uPrevLocalToView.value);
      this.motionProjection.copy(r.uPrevProjection.value).multiply(this.motionRotation).multiply(transform);
      this.motionRotation.setFromMatrix3(_rotation).transpose();
      this.motionProjection.multiply(this.motionRotation);
    } else this.motionProjection = null;
    this.resolvePass.render(write, { encoder });

    this.historyIndex = 1 - this.historyIndex;
    this.historyValid = true;
    c.tCloud.value = write.texture;
    _matrix.multiplyMatrices(u.uWorldToLocal.value, u.uCameraWorld.value);
    r.uPrevLocalToView.value.setFromMatrix4(_matrix).transpose();
    r.uPrevProjection.value.copy(projection);
    this.previousCamera.copy(cameraLocal);
    this.previousPlanet = planet;
    this.previousSun.copy(u.uSunDirection0.value).normalize();

    c.tBase.value = readBuffer.texture;
    c.tSceneDepth.value = sceneDepth;
    this.compositePass.render(writeBuffer, { encoder });
    if (!sharedEncoder) device.queue.submit([encoder.finish()]);
  }

  resetHistory() {
    this.historyValid = false;
    this.marchPass?.sparse?.invalidate();
  }

  releaseTargets() {
    this.occlusion?.dispose();
    this.marchUniforms.tOcclusionDepth.value = null;
    this.target.dispose();
    this.shadowCache.age = Infinity;
    this.shadowTarget.dispose();
    this.shade.releaseTargets();
    this.volume.releaseTargets();
    this.marchPass.releaseTargets?.();
    for (const target of this.history) target.dispose();
    this.historyValid = false;
  }

  _disposeListener() {
    this.listenerDensity = 0;
    if (this.listenerProbe) {
      this.listenerProbe.target.dispose();
      this.listenerProbe.pass.dispose();
      this.listenerProbe.readBuffer.destroy();
      this.listenerProbe = null;
    }
  }

  dispose() {
    this._disposeListener();
    if (this.activePlanet) this.activePlanet.liteCloudActive = false;
    this.activePlanet = null;
    this.releaseTargets();
    this.rainTexture?.dispose();
    this.shade.dispose();
    this.shadowPass.dispose();
    this.volume.dispose();
    this.marchPass.dispose();
    this.hills?.dispose();
    this._dummyAirBuf?.destroy();
    this._dummyAirBuf = null;
    this.resolvePass.dispose();
    this.compositePass.dispose();
  }
}
