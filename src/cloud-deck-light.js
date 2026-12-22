import * as THREE from 'three';
import { ownAirShader } from './own-air-shader.js';
import { COVERAGE_RAMP } from './cloud/weather-atlas.js';

// Light of the analytic cloud decks, the clouds of every world the volume pass
// is not drawing. They have no lamps of their own: both stars, the air above
// the deck and one eclipsing body are worked out here for each vertex, in the
// deck's rotating frame. One source for WGSL and the WebGL fallback.
export function cloudDeckLightUniforms() {
  return {
    // What the volume pass reads its forecast with.
    uShellBase: { value: 1 },
    uEvolve: { value: 0 },
    uClimate: { value: new THREE.Vector3() },
    uDeckStar1: { value: new THREE.Vector3(0, 1, 0) },
    uDeckFlux0: { value: new THREE.Color(0, 0, 0) },
    uDeckFlux1: { value: new THREE.Color(0, 0, 0) },
    uDeckNight: { value: 0 },
    uDeckVeiled: { value: 1 },
    uDeckEye: { value: new THREE.Vector3(0, 1e9, 0) },
    uDeckShade: { value: new THREE.Vector4() },
    uDeckShadeStar: { value: 0 },
    uAirGas: { value: new THREE.Vector3() },
    uAirDust: { value: new THREE.Vector3() },
    uAirDustLoss: { value: new THREE.Vector3() },
    uAirOzone: { value: new THREE.Vector3() },
    uAirGround: { value: new THREE.Color(0, 0, 0) },
    uAirShape: { value: new THREE.Vector4(1, 1, 1, 1) },
    uAirForward: { value: 0 },
    uAirLevel: { value: 1 },
  };
}

// The forecast is a smooth field, a real cover is ragged banks of cells. Cut it
// into clumps that fill as much of the sky. The decks of a synoptic world on
// WebGPU have no need of it: they grow the volume clouds themselves.
export function deckCloudShader(wgsl) {
  const f = wgsl ? 'let' : 'float', v = wgsl ? 'let' : 'vec3', u = wgsl ? 'U.' : '';
  const v3 = wgsl ? 'vec3f' : 'vec3', v4 = wgsl ? 'vec4f' : 'vec4';
  const taps = (at, channel, o, turn = '') => `${v3}(${['yz', 'zx', 'xy'].map((plane, i) => (wgsl
    ? `textureSample(uCloudNoise, uCloudNoiseSampler, ${at}.${plane}${turn} + U.uCOff.${o[i]}).${channel}`
    : `texture2D(uCloudNoise, ${at}.${plane}${turn} + uCOff.${o[i]}).${channel}`)).join(', ')})`;
  return `
    // Share of the sky under cloud, by the forecast on the atlas.
    ${wgsl ? 'fn deckShare(forecast: f32) -> f32' : 'float deckShare(float forecast)'} {
      return synopticCoverage(forecast, ${COVERAGE_RAMP});
    }
    // xyz: how far the edge of the cover wanders here. w: how this spot ranks
    // among its neighbours, evenly spread from 0 to 1; the cloud stands where
    // rank and cover add up to more than 1.
    ${wgsl ? 'fn deckGrain(d: vec3f) -> vec4f' : 'vec4 deckGrain(vec3 d)'} {
      ${v} bank = d * (${u}uAirShape.x / 4.2e6);
      ${v} tuft = d * (${u}uAirShape.x / 1.5e6);
      ${v} side = pow(abs(d), ${v3}(5.0));
      ${v} banks = ${taps('bank', 'r', ['xy', 'yz', 'zx'])};
      // The texture has a grain of its own: mirrored, the two cancel out.
      ${v} tufts = ${taps('tuft', 'g', ['zx', 'xy', 'yz'], ` * ${wgsl ? 'vec2f' : 'vec2'}(1.0, -1.0)`)};
      ${f} grain = dot(banks * 0.6 + tufts * 0.4, side) / (side.x + side.y + side.z);
      return ${v4}((banks - 0.5) * (4.5e5 / ${u}uAirShape.x), 1.0 / (1.0 + exp((0.5 - grain) * 22.0)));
    }
    ${wgsl ? 'fn deckCover(body: f32, cover: f32) -> f32' : 'float deckCover(float body, float cover)'} {
      ${f} soft = mix(0.2, 0.45, ${u}uLayerHigh);
      return smoothstep(-soft, soft, body) * smoothstep(0.0, 0.12, cover);
    }
    // Clumps finer than a pixel would only shimmer.
    ${wgsl ? 'fn deckResolved(d: vec3f) -> f32' : 'float deckResolved(vec3 d)'} {
      return 1.0 - smoothstep(2.4e4, 8.0e4, length(fwidth(d)) * ${u}uAirShape.x);
    }
    // \`rise\` is how much thicker the cloud gets one step sunward. A low sun picks
    // out the bumps of its top, from straight above they are nearly flat.
    ${wgsl ? 'fn deckRelief(rise: f32, sunMu: f32) -> f32' : 'float deckRelief(float rise, float sunMu)'} {
      ${f} low = 1.0 - smoothstep(0.05, 0.6, sunMu);
      return clamp(1.0 - rise * (0.7 + 1.6 * low), 0.5 - 0.25 * low, 1.12 + 0.3 * low);
    }`;
}

export function cloudDeckLightShader(wgsl) {
  const f = wgsl ? 'let' : 'float', v = wgsl ? 'let' : 'vec3', u = wgsl ? 'U.' : '';
  const v3 = wgsl ? 'vec3f' : 'vec3', a = wgsl ? 'let' : 'Air';
  return `
    ${wgsl ? '' : `uniform vec3 uDeckStar1, uDeckFlux0, uDeckFlux1, uDeckEye, uAirGas, uAirDust, uAirDustLoss, uAirOzone, uAirGround;
    uniform vec4 uDeckShade, uAirShape;
    uniform float uDeckNight, uDeckVeiled, uDeckShadeStar, uAirForward, uAirLevel;`}
    ${ownAirShader(wgsl)}
    struct DeckLight {
      ${wgsl ? 'light: vec3f, seen: vec3f, veil: vec3f,' : 'vec3 light; vec3 seen; vec3 veil;'}
    }${wgsl ? '' : ';'}
    // Share of a star that the one eclipsing body leaves at a point.
    ${wgsl ? 'fn deckEclipse(point: vec3f, star: vec3f) -> f32' : 'float deckEclipse(vec3 point, vec3 star)'} {
      ${v} away = ${u}uDeckShade.xyz - point;
      ${f} along = dot(away, star);
      if (${u}uDeckShade.w <= 0.0 || along <= 0.0) { return 1.0; }
      ${f} soft = max(along * ${u}uDeckShadeStar, 1000.0);
      return smoothstep(${u}uDeckShade.w - soft, ${u}uDeckShade.w + soft, length(away - star * along));
    }
    // A thick cloud gives back most of the light. It is no flat plate: its walls
    // keep it bright toward the limb and well down from noon, and near the
    // terminator it stands in its own shade. Fitted to the volume clouds. High
    // up it sees the sun a little longer than the ground, reddened by the way in.
    ${wgsl ? 'fn deckStarlight(air: Air, altitude: f32, sunMu: f32, mu: f32) -> vec3f' : 'vec3 deckStarlight(Air air, float altitude, float sunMu, float mu)'} {
      ${f} dip = sqrt(2.0 * altitude / (air.shape.x + altitude));
      ${f} height = clamp((sunMu + dip) / (1.0 + dip), 0.0, 1.0);
      ${f} direct = height * (0.465 + 0.8 / (height + mu + 0.05)) * smoothstep(-dip, 0.6, sunMu);
      ${v} sky = (air.gas / max(max(air.gas.x, air.gas.y), max(air.gas.z, 1e-12)) + ${v3}(0.35))
        * (0.059 * smoothstep(-0.2, 0.0, sunMu));
      return exp(-airDepth(air, altitude, sunMu)) * direct + sky;
    }
    ${wgsl ? 'fn deckLight(point: vec3f) -> DeckLight' : 'DeckLight deckLight(vec3 point)'} {
      ${a} air = Air(${u}uAirGas, ${u}uAirDust, ${u}uAirDustLoss, ${u}uAirOzone, ${u}uAirGround, ${u}uAirShape, ${u}uAirForward, ${u}uAirLevel);
      ${f} altitude = max(length(point) - air.shape.x, 0.0);
      ${v} up = normalize(point);
      ${v} view = normalize(${u}uDeckEye - point);
      ${f} mu = max(dot(up, view), 0.0);
      ${f} mu0 = dot(up, ${u}uCSun);
      ${f} mu1 = dot(up, ${u}uDeckStar1);
      ${v} flux0 = ${u}uDeckFlux0 * deckEclipse(point, ${u}uCSun);
      ${v} flux1 = ${u}uDeckFlux1 * deckEclipse(point, ${u}uDeckStar1);
      // The atmosphere pass puts this air in front of the world it draws.
      ${v} depth = airDepth(air, altitude, mu) * ${u}uDeckVeiled;
      ${wgsl ? 'var lit: DeckLight;' : 'DeckLight lit;'}
      lit.light = 0.2387 * (flux0 * deckStarlight(air, altitude, mu0, mu) + flux1 * deckStarlight(air, altitude, mu1, mu)
        + ${v3}(${u}uDeckNight));
      lit.seen = exp(-depth);
      lit.veil = (flux0 * airVeil(air, altitude, mu, mu0, -dot(view, ${u}uCSun))
        + flux1 * airVeil(air, altitude, mu, mu1, -dot(view, ${u}uDeckStar1))) * ${u}uDeckVeiled;
      return lit;
    }
  `;
}
