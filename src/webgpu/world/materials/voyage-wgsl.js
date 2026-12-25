import { CLOUDS_LAYOUT, STARS_LAYOUT, cloudsSource, starsSource } from '../../../voyage-stars.js';
import { VEIL_LAYOUT, veilSource } from '../../../voyage-veil.js';
import { sharedVolume } from './landing-wash-wgsl.js';
import { LINES_LAYOUT, linesSource } from '../../../voyage-lines.js';
import { WAKE_LAYOUT, wakeSource } from '../../../voyage-wake.js';

const bindings = (name, layout) => /* wgsl */`
struct ${name} { ${layout.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: ${name};
@group(2) @binding(1) var uNoise: texture_2d<f32>;
@group(2) @binding(2) var uNoiseSampler: sampler;
fn noiseAt(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleGrad(uNoise, uNoiseSampler, uv, dx, dy);
}`;

const wakeCode = /* wgsl */`
${bindings('WakeUniforms', WAKE_LAYOUT)}
struct WakeVertex {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) tint: vec4f,
  @location(2) kind: f32,
}
${wakeSource}
@vertex fn vs(@location(0) position: vec3f) -> WakeVertex {
  let eye = (vec4f(frame.cameraPosition - object.modelMatrix[3].xyz, 0.0) * object.modelMatrix).xyz;
  let world = object.modelMatrix * vec4f(wakePoint(position, eye), 1.0);
  return WakeVertex(frame.projectionMatrix * frame.viewMatrix * world, position.xy, wakeTint(position, eye), position.z);
}
@fragment fn fs(in: WakeVertex) -> @location(0) vec4f {
  return wakeLight(in.at, in.tint, in.kind, dpdx(in.at), dpdy(in.at));
}
`;

const linesCode = /* wgsl */`
struct LinesUniforms { ${LINES_LAYOUT.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: LinesUniforms;
struct LinesVertex {
  @builtin(position) position: vec4f,
  @location(0) run: vec4f,
  @location(1) tint: vec4f,
}
${linesSource}
@vertex fn vs(@location(0) position: vec3f, @location(1) aAhead: vec3f, @location(2) aRun: vec4f) -> LinesVertex {
  let eye = (vec4f(frame.cameraPosition - object.modelMatrix[3].xyz, 0.0) * object.modelMatrix).xyz;
  let world = object.modelMatrix * vec4f(sparkPoint(position, aAhead, aRun, eye), 1.0);
  return LinesVertex(frame.projectionMatrix * frame.viewMatrix * world, aRun, sparkTint(position, aRun, eye));
}
@fragment fn fs(in: LinesVertex) -> @location(0) vec4f { return sparkLight(in.run, in.tint, fwidth(in.run.x)); }
`;

const veilCode = /* wgsl */`
${bindings('VeilUniforms', VEIL_LAYOUT)}
struct VeilVertex {
  @builtin(position) position: vec4f,
  @location(0) dir: vec3f,
}
${veilSource}
@vertex fn vs(@location(0) position: vec3f) -> VeilVertex {
  return VeilVertex(frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0), position);
}
@fragment fn fs(in: VeilVertex) -> @location(0) vec4f {
  let d = normalize(in.dir);
  let grain = fract(52.9829189 * fract(dot(in.position.xy + U.uGear.y, vec2f(.06711056, .00583715))));
  return veilLight(d, dpdx(d), dpdy(d), grain);
}
`;

const starsCode = /* wgsl */`
struct StarsUniforms { ${STARS_LAYOUT.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: StarsUniforms;
struct StarsVertex {
  @builtin(position) position: vec4f,
  @location(0) seg: vec4f,
  @location(1) tint: vec4f,
}
${starsSource}
@vertex fn vs(@location(0) position: vec3f, @location(1) aStar: vec4f) -> StarsVertex {
  return StarsVertex(frame.projectionMatrix * object.modelViewMatrix * vec4f(starPoint(position, aStar), 1.0),
    starSeg(position, aStar), starTint(aStar));
}
@fragment fn fs(in: StarsVertex) -> @location(0) vec4f { return starLight(in.seg, in.tint); }
`;

const cloudsCode = /* wgsl */`
struct CloudsUniforms { ${CLOUDS_LAYOUT.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: CloudsUniforms;
@group(2) @binding(1) var uVolume: texture_3d<f32>;
@group(2) @binding(2) var uVolumeSampler: sampler;
fn volumeAt(p: vec3f) -> vec4f { return textureSampleLevel(uVolume, uVolumeSampler, p, 0.0); }
struct CloudsVertex {
  @builtin(position) position: vec4f,
  @location(0) dir: vec3f,
}
${cloudsSource}
@vertex fn vs(@location(0) position: vec3f) -> CloudsVertex {
  return CloudsVertex(frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0), position);
}
@fragment fn fs(in: CloudsVertex) -> @location(0) vec4f {
  let grain = fract(52.9829189 * fract(dot(in.position.xy + U.uDrift.w, vec2f(.06711056, .00583715))));
  return gasLight(normalize(in.dir), grain);
}
`;

const port = (code, layout, state, { attributes = [], textures, volume } = {}) => material => {
  material.userData.wgslWorld = {
    code, layout, uniforms: material.uniforms, attributes: [['position'], ...attributes],
    textures: textures || [{ binding: 1, uniform: 'uNoise', kind: '2d', sampler: { binding: 2 } }],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, ...state }, castShadow: false,
    ...(volume && { onCompile(mat, renderer) {
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, [volume]: { value: sharedVolume(renderer, mat.uniforms[volume].value) } };
    } }),
  };
};

const add = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

export const portVoyageWake = port(wakeCode, WAKE_LAYOUT, { cullMode: 'none', blend: add });

/** The sparks that run round the hull. */
export const portVoyageLines = port(linesCode, LINES_LAYOUT, { cullMode: 'none', blend: add }, { attributes: [['aAhead'], ['aRun']], textures: [] });

/** Behind every world, over the stars. */
export const portVoyageVeil = port(veilCode, VEIL_LAYOUT, { cullMode: 'front', blend: 'premultiplied' });

/** The stars going by, and the gas between them: in front of the sky, behind the veil. */
export const portVoyageStars = port(starsCode, STARS_LAYOUT, { cullMode: 'none', blend: add }, { attributes: [['aStar']], textures: [] });
export const portVoyageClouds = port(cloudsCode, CLOUDS_LAYOUT, { cullMode: 'front', blend: 'premultiplied' },
  { volume: 'uVolume', textures: [{ binding: 1, uniform: 'uVolume', kind: '3d', sampler: { binding: 2 } }] });
