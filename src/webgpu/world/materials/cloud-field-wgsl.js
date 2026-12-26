// WGSL version of the planet's cloud deck: the MeshBasicMaterial patched by
// applyCloudField (src/shaders-webgl.js), used by planet.js for cloudMesh
// (lower deck) and cloudMesh2 (upper deck). The parts both languages share
// (light, cells, relief) come from src/cloud-deck-light.js. The lower deck
// differs from WebGL: it evaluates the forecast of the volume clouds, so a
// world has the same clouds whether the pass draws them or not. Every variant
// runs this one program: localLayer (synoptic weather), the upper deck and an
// external weatherMap only change uniform values (uLocalLayer, uLayerHigh,
// uWeatherReady). A deck is lit by its own planet's stars, so the scene's fog
// never applies to it.
// Gate: tools/webgpu-world/cloud-field-paritytest.js.
//
// Translation notes:
// - The vertex and fragment programs each declare a weatherSystem(); WGSL
//   has one module, so the vertex copy is weatherSystem_vs. GLSL vertex
//   texture() has an implicit LOD of 0: textureSampleLevel(..., 0.0).
// - weatherAtlasSample (texelFetch) reads uCloudTex / uSurfaceTex
//   with textureLoad. When the deck receives the planet's weather atlas
//   (every in-game deck: planet.js always passes cloudShadowTex /
//   cloudWeatherHiTex), the renderer's texelData table refreshes the GPU bytes
//   when a new forecast is published. The binding also carries the sampler for
//   weatherSystem(), which only runs when uWeatherReady < 0.5.
import * as THREE from 'three/webgpu';
import { SEA_LIFT } from '../../post/common/depth-wgsl.js';
import { worldMaterialPort } from '../../registry.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { cloudDeckLightShader, deckCloudShader } from '../../../cloud-deck-light.js';
import { COVERAGE_RAMP } from '../../../cloud/weather-atlas.js';
import { liteCloudNoiseTexture } from '../../../cloud/lite-cloud-noise.js';
import { thermalForecastWGSL } from '../../post/cloud/thermal-field-wgsl.js';
import { makeFarDeckWGSL } from '../../post/cloud/far-deck-wgsl.js';
import { setLows } from '../../post/cloud/cloud-field-wgsl.js';
import { thermalNoise } from '../../post/cloud/thermal-noise.js';
import { resolveGpuTexture } from '../../post/wgsl-pass.js';

export const CLOUD_FIELD_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['uCOff', 'vec3f'],
  ['uCSun', 'vec3f'],
  ['uWeatherReady', 'f32'],
  ['uSurfaceSpin', 'mat3x3f'],
  ['uLocalLayer', 'f32'],
  ['uLayerHigh', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uDeckBaseAltitude', 'f32'],
  ['uCov0', 'f32'],
  ['uCov1', 'f32'],
  ['uCloudRelief', 'f32'],
  ['uCamProx', 'f32'],
  ['uSurfaceView', 'f32'],
  ['uDeckStar1', 'vec3f'],
  ['uDeckNight', 'f32'],
  ['uDeckFlux0', 'vec3f'],
  ['uAirForward', 'f32'],
  ['uDeckFlux1', 'vec3f'],
  ['uDeckVeiled', 'f32'],
  ['uDeckEye', 'vec3f'],
  ['uDeckShade', 'vec4f'],
  ['uAirGas', 'vec3f'],
  ['uDeckShadeStar', 'f32'],
  ['uAirLevel', 'f32'],
  ['uAirDust', 'vec3f'],
  ['uAirDustLoss', 'vec3f'],
  ['uAirOzone', 'vec3f'],
  ['uAirGround', 'vec3f'],
  ['uAirShape', 'vec4f'],
  // Read by the shared forecast.
  ['uCloudMat', 'mat3x3f'],
  ['uClimate', 'vec3f'],
  ['uSynoptic', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellDepth', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uEvolve', 'f32'],
  ['uHasHiAtlas', 'f32'],
  ['uLowsA', 'mat4x4f'],
  ['uLowsB', 'mat4x4f'],
];

// The deck lies in the frame the forecast is made in, at one height.
const FORECAST_CONSTANTS = {
  uCloudMat: { value: new THREE.Matrix3() }, uSynoptic: { value: 1 }, uShellDepth: { value: 11000 },
  uLiftBase: { value: 0 }, uLiftOn: { value: 0 }, uLiftMax: { value: 0 }, uHasHiAtlas: { value: 1 },
};

const struct = `struct CloudFieldUniforms {\n${CLOUD_FIELD_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const cloudFieldWGSL = /* wgsl */`
${struct}
@group(2) @binding(0) var<uniform> U: CloudFieldUniforms;
@group(2) @binding(1) var uCloudNoise: texture_2d<f32>;
@group(2) @binding(2) var uCloudNoiseSampler: sampler;
@group(2) @binding(3) var uCloudTex: texture_2d<f32>;
@group(2) @binding(4) var sCloudTex: sampler;
@group(2) @binding(5) var uSurfaceTex: texture_2d<f32>;
@group(2) @binding(6) var uNoise: texture_3d<f32>;
@group(2) @binding(7) var sNoise: sampler;
@group(2) @binding(8) var uDetailNoise: texture_3d<f32>;
@group(2) @binding(9) var sDetailNoise: sampler;
${thermalForecastWGSL}
${cloudDeckLightShader(true)}
${deckCloudShader(true)}

${makeFarDeckWGSL([16000, 60000])}
fn deckWeather(q: vec3f) -> Column { return forecastAt(q); }
fn deckStorm(q: vec3f, w: Column) -> Column { return stormed(w, q, gStorms); }
// The closed deck round a place as the cloud pass takes it from orbit (deckLid there): the
// mean of some twenty miles. Spot by spot its border is so ragged that from a moon every
// notch in it stood out as a hard round chip.
fn deckLids(q: vec3f, w: Column, round: f32) -> vec4f {
  let up = normalize(q);
  let east = safeZonal(up);
  let north = cross(up, east);
  let country = select(vec3f(0.5, 0.35, 0.75), weatherAtlasSampleUV(uCloudTex, weatherAtlasUV(q)).rgb, U.uSynoptic > 0.5);
  let open = 1.0 - smoothstep(-0.35, 0.05, w.storm) * min(1.0, 2.5 * w.core.w);
  return open * vec4f(pavedBed(q + round * east, country), pavedBed(q - round * east, country),
    pavedBed(q + round * north, country), pavedBed(q - round * north, country));
}

// Starlight at a cloud top, reddened by the air it came through.
fn deckStar(point: vec3f, star: vec3f, flux: vec3f) -> vec3f {
  let air = Air(U.uAirGas, U.uAirDust, U.uAirDustLoss, U.uAirOzone, U.uAirGround, U.uAirShape, U.uAirForward, U.uAirLevel);
  let altitude = max(length(point) - air.shape.x, 0.0);
  let sunMu = dot(normalize(point), star);
  let dip = sqrt(2.0 * altitude / (air.shape.x + altitude));
  return flux * (deckEclipse(point, star) * smoothstep(-dip - 0.01, 0.03 - dip, sunMu) / 3.14159265)
    * exp(-airDepth(air, altitude, sunMu));
}
fn deckSky(point: vec3f) -> vec3f {
  let up = normalize(point);
  let gas = U.uAirGas / max(max(U.uAirGas.x, U.uAirGas.y), max(U.uAirGas.z, 1e-12)) + vec3f(0.35);
  return gas * (0.0141 * (U.uDeckFlux0 * smoothstep(-0.2, 0.0, dot(up, U.uCSun))
    + U.uDeckFlux1 * smoothstep(-0.2, 0.0, dot(up, U.uDeckStar1)))) + vec3f(0.2387 * U.uDeckNight);
}

// ---- vertex patch
fn cloudVertexFbm(d: vec3f) -> f32 {
  var f = textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.xy * 0.55 + U.uCOff.xy, 0.0).g * 0.5;
  f += textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.yz * 1.15 + U.uCOff.yz, 0.0).r * 0.25;
  f += textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.zx * 2.35 + U.uCOff.zx, 0.0).g * 0.125;
  return f / 0.875;
}
fn weatherSystem_vs(d_in: vec3f) -> f32 {
  var d = d_in;
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  var oct = d.xz;
  if (d.y < 0.0) { oct = (1.0 - abs(oct.yx)) * sign(oct.xy); }
  return textureSampleLevel(uCloudTex, sCloudTex, oct * 0.5 + 0.5, 0.0).r;
}
fn cloudVertexAmount(d: vec3f) -> f32 {
  if (U.uWeatherReady > 0.5) {
    let amount = weatherAtlasSample(uCloudTex, d).r;
    return select(amount, synopticCoverage(amount, ${COVERAGE_RAMP}), U.uLocalLayer > 0.5);
  }
  let fine = cloudVertexFbm(d);
  let base = smoothstep(U.uCov0, U.uCov1, fine);
  let system = weatherSystem_vs(d) * smoothstep(0.24, 0.68, fine) * 0.86;
  return max(base, system);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vCDir: vec3f,
  @location(1) vDeckSun: f32,
  @location(2) vDeckLight: vec3f,
  @location(3) vDeckSeen: vec3f,
  @location(4) vDeckVeil: vec3f,
  @location(5) vDeckStar0: vec3f,
  @location(6) vDeckStar1: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  var transformed = vec3f(position);
  out.vCDir = normalize(position);
  let vertexCloud = cloudVertexAmount(out.vCDir);
  var altitudeShift = U.uCloudRelief * pow(vertexCloud, 1.15);
  if (U.uLocalLayer > 0.5) {
    let layer = weatherAtlasSample(uSurfaceTex, out.vCDir);
    let surface = (weatherAtlasSample(uSurfaceTex,
      U.uSurfaceSpin * out.vCDir).g * 2.0 - 1.0) * U.uSurfaceRange;
    let targetAltitude = select(max(250.0, surface + 350.0 + layer.a * 3850.0 + 1100.0),
      11200.0, U.uLayerHigh > 0.5);
    altitudeShift += targetAltitude - U.uDeckBaseAltitude;
  }
  transformed += out.vCDir * altitudeShift;
  let lit = deckLight(transformed);
  out.vDeckSun = dot(out.vCDir, U.uCSun);
  out.vDeckLight = lit.light;
  if (U.uLocalLayer > 0.5) {
    out.vDeckLight = deckSky(transformed);
    out.vDeckStar0 = deckStar(transformed, U.uCSun, U.uDeckFlux0);
    out.vDeckStar1 = deckStar(transformed, U.uDeckStar1, U.uDeckFlux1);
  }
  out.vDeckSeen = lit.seen;
  out.vDeckVeil = lit.veil;
  let seen = object.modelViewMatrix * vec4f(transformed, 1.0);
  out.position = frame.projectionMatrix * seen;
  // Far off the sea passes before whatever stands less than SEA_LIFT of its
  // distance over it (ocean-wgsl.js). From a moon that is higher than any cloud.
  let lift = ${2 * SEA_LIFT} * (length(seen.xyz) - 700.0);
  if (U.uLocalLayer > 0.5 && lift > 0.0) {
    let raised = frame.projectionMatrix * object.modelViewMatrix * vec4f(transformed + out.vCDir * lift, 1.0);
    if (raised.w > 1.0) { out.position.z = raised.z / raised.w * out.position.w; }
  }
  return out;
}

// ---- fragment patch
fn cloudFbm(d: vec3f) -> f32 {
  let s = mix(1.0, 5.4, U.uSurfaceView);
  var f = textureSample(uCloudNoise, uCloudNoiseSampler, d.xy * (0.55 * s) + U.uCOff.xy).g * 0.5;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.yz * (1.15 * s) + U.uCOff.yz).r * 0.25;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.zx * (2.35 * s) + U.uCOff.zx).g * 0.125;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.xy * (4.8 * s) - U.uCOff.xz).r * 0.0625;
  return f / 0.9375;
}
fn weatherSystem(d_in: vec3f) -> f32 {
  var d = d_in;
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  var oct = d.xz;
  if (d.y < 0.0) { oct = (1.0 - abs(oct.yx)) * sign(oct.xy); }
  return textureSample(uCloudTex, sCloudTex, oct * 0.5 + 0.5).r;
}
fn cloudAmount(d: vec3f) -> f32 {
  if (U.uWeatherReady > 0.5) { return weatherAtlasSample(uCloudTex, d).r; }
  let fine = cloudFbm(d);
  let base = smoothstep(
    U.uCov0 - 0.02 * U.uSurfaceView,
    U.uCov1 - 0.10 * U.uSurfaceView,
    fine);
  let system = weatherSystem(d) * smoothstep(0.24, 0.68, fine) * 0.86;
  return max(base, system);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let nd = normalize(in.vCDir);
  let across = dpdx(nd);
  let along = dpdy(nd);
  let width = sqrt(length(across) * length(along)) * U.uShellBase;
  if (U.uLocalLayer > 0.5) {
    // The lower deck draws whole columns, the ice above them included.
    if (U.uLayerHigh > 0.5) { discard; }
    // The smaller a world looks, the more of its clouds share a pixel, and
    // the fewer pixels there are to work out.
    let count = i32(clamp(ceil(width * width / 9.0e6), 1.0, 8.0));
    // As soft as the cloud pass, which shows several frames of a coarser grid.
    let spread = 1.0 + 1.6 * f32(count - 1) / 7.0;
    let second = dot(in.vDeckStar1, vec3f(1.0)) > dot(in.vDeckStar0, vec3f(1.0));
    let star = select(U.uCSun, U.uDeckStar1, second);
    let slant = max(dot(nd, normalize(U.uDeckEye - nd * U.uShellBase)), 0.1);
    var light = vec3f(0.0);
    var cover = 0.0;
    var mu = 0.0;
    var lids = 0.0;
    for (var i = 0; i < count; i++) {
      let spot = spread * (fract(0.5 + f32(i) * vec2f(0.7549, 0.5698)) - 0.5);
      let at = normalize(nd + across * spot.x + along * spot.y) * U.uShellBase;
      var weather = forecastAt(at);
      // (as good as the same for all spots of a pixel)
      let here = pavedShare(weather);
      if (i == 0) { lids = 0.2 * dot(deckLids(at, weather, 30000.0 * smoothstep(110.0, 420.0, 0.55 * width)), vec4f(1.0)); }
      let lid = max(0.2 * here + lids, 0.55 * here);
      weather.drift.w = mix(min(weather.drift.w, 1.0), 1.0, smoothstep(0.0, 0.1, lid)) + lid;
      let air = deckAir(at, weather, 0.55 * width);
      let deck = deckWhole(at, weather, air, 0.55 * width);
      let share = deckHides(deck, slant);
      // How a cloud lies to the light changes less from spot to spot, and costs
      // more to find out.
      if (i % 4 == 0) {
        let face = deckFace(deck);
        mu = deckFacing(at, star, weather, deckLie(at, star, weather, air, face, width, DECK_WHOLE), face, width, 1.6, 0.25);
      }
      let relief = mu / max(0.1, deckOpen(dot(nd, star)));
      let mu0 = select(mu, relief * deckOpen(dot(nd, U.uCSun)), second);
      let mu1 = select(relief * deckOpen(dot(nd, U.uDeckStar1)), mu, second);
      light += share * (in.vDeckStar0 * (mu0 * deckAlbedo(deck.tau, mu0)) + in.vDeckStar1 * (mu1 * deckAlbedo(deck.tau, mu1))
        + in.vDeckLight * deckAlbedo(deck.tau, 0.6));
      cover += share;
    }
    light /= max(cover, 0.0001);
    cover /= f32(count);
    return vec4f(U.diffuse * light * in.vDeckSeen + in.vDeckVeil, cover * min(1.0, U.opacity / 0.88) * U.uCamProx);
  }
  let fine = deckResolved(nd);
  var a = cloudAmount(nd);
  var rise = 0.0;
  if (U.uWeatherReady > 0.5) {
    let sunward = normalize(nd + U.uCSun * (3.0e4 / U.uAirShape.x));
    let here = deckGrain(nd);
    let ahead = deckGrain(sunward);
    let cover = cloudAmount(normalize(nd + here.xyz * fine));
    let body = here.w + cover - 1.0;
    a = mix(cover, deckCover(body, cover), fine);
    rise = (ahead.w + cloudAmount(normalize(sunward + ahead.xyz * fine)) - 1.0 - body) * fine;
  } else {
    rise = (cloudAmount(normalize(nd + U.uCSun * 0.05)) - a) * 2.0;
  }
  // Dense orbital cores must read as kilometres of suspended water,
  // not translucent paint on the planet. A sub-linear response keeps
  // broad opaque bodies while retaining soft procedural edges.
  let alpha = U.opacity * pow(a, mix(0.95, 0.72, U.uSurfaceView)) * U.uCamProx;
  let lit = in.vDeckLight * deckRelief(rise, in.vDeckSun);
  return vec4f(U.diffuse * lit * in.vDeckSeen + in.vDeckVeil, alpha);
}
`;

// One GPU copy with the cloud pass, its mip chain included: three would build
// the smaller levels of a 3D image as if it were a stack of 2D layers.
const volumes = new WeakMap();
function volumeNoise(renderer, texture) {
  if (!volumes.has(texture)) {
    const { wrapS, wrapT, wrapR, minFilter, magFilter, anisotropy } = texture;
    volumes.set(texture, { isCloudVolume: true, texture: resolveGpuTexture(renderer, renderer.backend.device, texture, '3d'),
      wrapS, wrapT, wrapR, minFilter, magFilter, anisotropy });
  }
  return { value: volumes.get(texture) };
}

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

/**
 * Route an applyCloudField deck through the WGSL world renderer. The patch's
 * uniforms are created by its own onBeforeCompile (run on a stand-in shader
 * at the first draw) and stored on material.userData.shader, where planet.js
 * updates them; the weather texture uniforms are the closure objects
 * planet.js retargets through userData.weatherSystemTextureNode /
 * surfaceSystemTextureNode.
 */
export const portCloudField = worldMaterialPort(function (material) {
  // Only applyCloudField's own procedural fallback (weatherMap null, a
  // RedFormat octahedral texture) is not an RGBA weather atlas.
  const atlas = !material.userData.weatherSystemTextureOwned;
  material.userData.wgslWorld = {
    code: cloudFieldWGSL,
    layout: CLOUD_FIELD_LAYOUT,
    uniforms: {},
    attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uCloudNoise', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uWeatherSystem', texelData: atlas, sampler: { binding: 4 } },
      { binding: 5, uniform: 'uSurfaceAtlas', texelData: atlas },
      { binding: 6, uniform: 'uNoise', kind: '3d', sampler: { binding: 7 } },
      { binding: 8, uniform: 'uDetailNoise', kind: '3d', sampler: { binding: 9 } },
    ],
    phase: 'transparent',
    castShadow: false,
    // transparent, NormalBlending, premultipliedAlpha false on WebGL:
    // blendFuncSeparate(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA).
    // DoubleSide with forceSinglePass: one draw, no culling (the renderer
    // splits transparent DoubleSide only when forceSinglePass is false).
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: material.transparent ? 'alpha' : 'none',
      };
    },
    onCompile(mat, renderer) {
      // dfgLUT is in three's basic uniform set but the program never reads it.
      const { dfgLUT, ...uniforms } = runOnBeforeCompile(mat, renderer).uniforms;
      const lowsA = new THREE.Matrix4(), lowsB = new THREE.Matrix4();
      mat.userData.wgslWorld.uniforms = {
        ...uniforms,
        ...FORECAST_CONSTANTS,
        uLowsA: { get value() {
          setLows(lowsA, lowsB, uniforms.uSurfaceAtlas.value?.userData.weatherAtlas?.lows);
          return lowsA;
        } },
        uLowsB: { value: lowsB },
        uNoise: volumeNoise(renderer, liteCloudNoiseTexture()),
        uDetailNoise: volumeNoise(renderer, thermalNoise()),
        diffuse: { get value() { return mat.color; } },
        opacity: { get value() { return mat.opacity; } },
      };
    },
  };
  return material;
}, { userData: ['weatherSystemTexture', 'weatherSystemTextureOwned', 'weatherSystemTextureNode', 'surfaceSystemTextureNode'] });
