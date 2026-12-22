// What a plant takes from the ground beside it, past the reach of the shadow maps:
// a tree across a valley and a shrub at three hundred metres stand on the land by
// the shade they throw. It is an ellipse on the ground, as the crown throws it, that
// leaves the light of the sky and takes the sun's; it is laid over the ground
// already drawn, and drawn from the list of those shown as pictures (farflora.js).
import { TREE_LOD } from '../../../vegetation/tree-lod.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { FARFLORA_LAYOUT, PICTURE_WGSL } from './farflora-wgsl.js';
import { TREE_STRIKE_WGSL } from './tree-strike-wgsl.js';

const code = (scrub) => THREE_LIGHTING_WGSL + /* wgsl */`
struct FarFloraUniforms {
${FARFLORA_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(1) var uStrikes: texture_2d<f32>;
fn glslMod2(x: vec2f, y: f32) -> vec2f { return x - y * floor(x / y); }
${TREE_STRIKE_WGSL}
const OF_SCRUB = ${scrub};
${PICTURE_WGSL}
struct ShadeOut {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) left: vec4f,   // of the light there; and the plant's own number
}
@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) im0: vec4f,
  @location(2) im1: vec4f,
  @location(3) im2: vec4f,
  @location(4) im3: vec4f,
) -> ShadeOut {
  let m = mat4x4f(im0, im1, im2, im3);
  var out: ShadeOut;
  out.position = vec4f(2.0, 2.0, 2.0, 1.0);
  out.at = position.xy * 1.15;
  out.left = vec4f(1.0, 1.0, 1.0, im0.w);
  let far = distance(im3.xyz, U.uCamL);
  let share = ${scrub ? '1.0' : `smoothstep(${TREE_LOD.shadowReach - TREE_LOD.shadowFade}.0, ${TREE_LOD.shadowReach}.0, far)`} * (1.0 - 0.92 * saturate(im2.w));
  // (a tree that was struck lies in its own shade)
  if (im3.w < 0.0 || lights.numDirectionalLights == 0u || share < 0.02) { return out; }
  let turn = mat3x3f(object.modelViewMatrix[0].xyz, object.modelViewMatrix[1].xyz, object.modelViewMatrix[2].xyz);
  let up = normalize(im1.xyz);
  let sun = lights.directionalLights[0].direction * turn;
  let high = dot(sun, up);
  if (high < 0.04) { return out; }
  let level = sun - up * high; let low = max(length(level), 1e-3);
  let away = select(-level / low, normalize(im0.xyz), low < 0.02);
  let across = cross(up, away);
  let card = treeCard(vec2f(0.0), m, im0.w, im1.w);
  let ball = U.uPictureStand[pictureStand(im3.w) + 1u];
  let wide = max(card.axisX.w * ball.y * ball.z * 0.92, 0.05);
  // the crown as an egg on its stem, and how far the sun lays it out
  let lean = min(low / high, 6.0); let deep = ${scrub ? '0.46' : '0.36'} * card.tall;
  let along = sqrt(wide * wide + deep * deep * lean * lean);
  let place = im3.xyz + away * (${scrub ? '0.46' : '0.60'} * card.tall * lean + out.at.y * along) + across * (out.at.x * wide);
  // Far off, the ground is a mesh of wide triangles: laid toward the eye, it keeps its place on the screen
  out.position = frame.projectionMatrix * (object.modelViewMatrix * vec4f(U.uCamL + (place - U.uCamL) * 0.982, 1.0));
  let above = normalize(object.normalMatrix * up);
  var sky = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { sky += getHemisphereLightIrradiance(lights.hemisphereLights[i], above); }
  let direct = lights.directionalLights[0].color * high;
  // light gets through a crown, and round it
  out.left = vec4f(mix(vec3f(1.0), (sky * 0.86) / max(sky + direct, vec3f(1e-6)), 0.84 * share), im0.w);
  return out;
}
@fragment fn fs(in: ShadeOut) -> @location(0) vec4f {
  let turn = atan2(in.at.y, in.at.x); let own = in.left.w * 40.0;
  let r = length(in.at) * (1.0 + 0.13 * sin(turn * 3.0 + own) + 0.09 * sin(turn * 5.0 - own * 1.7));
  // (no cover of its own: what lies under it keeps its motion, its depth and its surface)
  return vec4f(mix(in.left.rgb, vec3f(1.0), smoothstep(0.60, 1.0, r)), 0.0);
}
`;

const MULTIPLY = { color: { operation: 'add', srcFactor: 'zero', dstFactor: 'src' }, alpha: { operation: 'add', srcFactor: 'zero', dstFactor: 'one' } };

export const treeShadeWGSL = code(false), scrubShadeWGSL = code(true);

export function portPlantShade(material, cards, scrub) {
  material.name = scrub ? 'scrub shade' : 'tree shade';
  material.userData.wgslWorld = {
    code: scrub ? scrubShadeWGSL : treeShadeWGSL, layout: FARFLORA_LAYOUT, uniforms: cards.userData.wgslWorld.uniforms,
    attributes: [['position', 'vec3f']],
    textures: [{ binding: 1, uniform: 'uStrikes', kind: '2d', sampleType: 'unfilterable-float', texelData: true }],
    phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: MULTIPLY, decal: true },
  };
  return material;
}
