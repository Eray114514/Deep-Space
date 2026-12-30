import { weatherFunctions, deckLayout, weatherMembersWGSL } from '../../../giant-cloud-belts.js';
import { ringShadowWGSL, ringShadowUniformLayout } from '../../post/common/ring-shadow-wgsl.js';
import { giantPreview } from './giant-preview.js';
import { atlasTextures, atlasWGSL } from './giant-deck-wgsl.js';

const layout = [...deckLayout, ...ringShadowUniformLayout];
const pendingCode = giantPreview(layout, false);

export const gasGiantWGSL = /* wgsl */`
struct GasGiantUniforms {
${weatherMembersWGSL(layout)}
}
@group(2) @binding(0) var<uniform> U: GasGiantUniforms;
@group(2) @binding(1) var uPattern: texture_3d<f32>;
@group(2) @binding(2) var uPatternSampler: sampler;
${atlasWGSL(3)}${ringShadowWGSL}
${weatherFunctions()}

struct Out {
  @builtin(position) position: vec4f,
  @location(0) local: vec3f,
  @location(1) sight: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> Out {
  var out: Out;
  let m = object.modelViewMatrix;
  let mv = m * vec4f(position, 1.0);
  out.local = position;
  out.sight = mv.xyz * mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  out.position = frame.projectionMatrix * mv;
  return out;
}
@fragment fn fs(in: Out) -> @location(0) vec4f {
  let d = normalize(in.local);
  let ray = normalize(in.sight);
  let footprint = max(length(dpdx(d)), length(dpdy(d)));
  let deck = weatherDeck(d, footprint);
  let color = remoteCloud(d, ray, deck.color);
  return vec4f(color * (giantSun(d * (1.0 + deck.height), ray, footprint) + vec3f(0.008))
    + deckOval(d, ray, footprint), U.uAppear);
}
`;

export function portGasGiantMaterial(material) {
  material.userData.wgslWorld = {
    code: gasGiantWGSL, pendingCode, layout, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uPattern', kind: '3d', sampler: { binding: 2 } }, ...atlasTextures(3)],
    phase: material.transparent ? 'transparent' : 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: material.transparent ? 'alpha' : 'none' },
  };
}
