// Flow in HALCYON body coordinates, metres. The compression layer wraps
// the bow, separates over the shoulders and streams past the swept wings.
// Both renderers use the same deformation and radiance functions.
import * as THREE from 'three';
import { toGLSL } from './exhaust-shader.js';
import { webgpuPort } from '../../webgpu/registry.js';

export const flowSource = /* wgsl */`
fn hashFlow(x: f32) -> f32 {
  return fract(sin(x * 13.716) * 157.387);
}
fn flowPoint(p: vec3f) -> vec3f {
  let time: f32 = U.uFlow.x;
  let t: f32 = p.y;
  let a: f32 = p.x * 6.2831853;
  if (p.z < 1.0) {
    let ripple: f32 = .18 * sin(13.0*a + t*8.0) + .13 * sin(5.0*a - t*34.0 + time*8.0);
    let r: f32 = sqrt(t) * (1.0 + ripple * t * .24);
    return vec3f(cos(a) * r * (15.0 + t*9.0), 1.0 + sin(a) * r * (5.6 + t*5.0), -22.4 + t * 57.0);
  }
  if (p.z < 3.0) {
    // Pivot and outboard chord from the authored moving panel.
    let side: f32 = p.z * 2.0 - 3.0;
    let c: f32 = cos(U.uState.x);
    let s: f32 = sin(U.uState.x);
    let span: f32 = 10.02*c - 7.0*s;
    let start: f32 = 3.1 + 10.02*s + 7.0*c;
    let angle: f32 = a + t * 5.0;
    let width: f32 = .13 + t * (1.4 + U.uFlow.y * 1.8);
    let flutter: f32 = t * sin(t*26.0 - time*9.0 + side);
    return vec3f(side * (8.15 + span + t*2.7 + cos(angle)*width),
      .77 + sin(angle)*width*.59 + flutter*.36, start + t*32.0);
  }
  // Nearby entrained ice and dust only. Distant stars stay point-like.
  let phase: f32 = fract(hashFlow(p.z) + time * (.52 + hashFlow(p.z+71.0)*.62));
  let theta: f32 = p.z * 2.399963;
  let radius: f32 = 18.0 + 51.0 * hashFlow(p.z+33.0);
  let lengthZ: f32 = 2.0 + 6.0 * hashFlow(p.z+45.0);
  let offset: f32 = (p.x-.5)*.11;
  return vec3f(radius*cos(theta) - offset*sin(theta), radius*sin(theta) + offset*cos(theta),
    -168.0 + phase*225.0 + t*lengthZ);
}
fn flowLight(p: vec3f, view: vec3f) -> vec4f {
  let time: f32 = U.uFlow.x;
  let heat: f32 = U.uFlow.y;
  let t: f32 = p.y;
  let a: f32 = p.x * 6.2831853;
  if (p.z > 2.5) {
    let phase: f32 = fract(hashFlow(p.z) + time * (.52 + hashFlow(p.z+71.0)*.62));
    let line: f32 = sin(t*3.14159) * smoothstep(.0,.13,phase) * (1.0-smoothstep(.72,.96,phase));
    return vec4f(.54,.77,1.0, .56 * line * U.uFlow.w);
  }
  let wave: f32 = sin(a*9.0 + t*12.0 - time*2.0) + sin(a*3.0 + t*23.0 - time*5.0);
  let thread: f32 = sin(a*57.0 + wave*1.6 + t*5.0) * sin(a*41.0 - t*12.0 + wave);
  let eddy: f32 = sin(t*38.0 - time*9.0 + sin(a*11.0 + t*31.0))*.5 + .5;
  let bands: f32 = .64 + .2*wave + .24*thread + .23*eddy;
  let hot: vec3f = mix(vec3f(.21,.56,1.0), vec3f(1.0,.22,.038), smoothstep(.03,.78,heat));
  if (p.z > .5) {
    // Fade the tangent of the tube like a thinning column of vapour.
    let azimuth: f32 = a + t * 5.0;
    let n: vec2f = vec2f((p.z*2.0-3.0)*cos(azimuth), sin(azimuth)/.59);
    let path: f32 = abs(dot(normalize(n), view.xy / max(.001, length(view.xy))));
    let shear: f32 = smoothstep(.02, .87, path) * (.78 + .22 * sin(7.0*a + t*31.0 - time*7.0));
    let trail: f32 = shear * smoothstep(.0,.05,t) * (1.0-smoothstep(.06,.89,t + .08*wave));
    return vec4f(mix(vec3f(.56,.73,.87),hot,heat),
      trail * bands * (.17 * U.uFlow.z + .34 * heat));
  }
  let shoulder: f32 = pow(abs(cos(a)), 5.0);
  let fade: f32 = 1.0 - smoothstep(.08, .68 + .29*shoulder, t + wave*.054);
  let core: f32 = exp(-t*9.5) + .33*shoulder*eddy;
  // Suppress polar aliasing at the stagnation point. From inside the
  // canopy keep a clear sight line with incandescent flow at its edges.
  let detail: f32 = smoothstep(.015, .27, t);
  let fringe: f32 = smoothstep(2.1, 8.7, length(view.xy));
  let transmission: f32 = mix(.018 + .33*fringe, 1.0, smoothstep(10.0, 20.0, view.z));
  let intensity: f32 = transmission * heat * fade * mix(.68, bands, detail)
    * (.33 + .74*shoulder*detail + core);
  return vec4f(hot + vec3f(.5,.52,.36)*core, intensity);
}
`;

export function createFlightFlow() {
  const pos = [], indices = [];
  function surface(kind, columns, rows) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      pos.push(i / columns, j / rows, kind);
      if (!i || !j) continue;
      const b = base + j * (columns + 1) + i;
      indices.push(b - columns - 2, b - 1, b, b, b - columns - 1, b - columns - 2);
    }
  }
  surface(0, 96, 56);
  for (let i = 1; i <= 2; i++) surface(i, 14, 36);
  for (let i = 3; i < 111; i++) surface(i, 1, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(indices);
  const flow = new THREE.Vector4(), state = new THREE.Vector4();
  const common = 'uniform vec4 uFlow, uState; varying vec3 vParam; varying vec3 vView;\n' + toGLSL(flowSource);
  const material = new THREE.ShaderMaterial({
    uniforms: { uFlow: { value: flow }, uState: { value: state } },
    vertexShader: common + `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vParam = position;
        vec3 local = flowPoint(position);
        vec3 delta = cameraPosition - (modelMatrix * vec4(local, 1.)).xyz;
        vView = vec3(dot(delta, modelMatrix[0].xyz), dot(delta, modelMatrix[1].xyz),
          distance(cameraPosition, modelMatrix[3].xyz));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: common + `
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = flowLight(vParam, vView);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('flight-flow')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'HALCYON bow shock and slipstream';
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 8;
  return {
    mesh,
    update(dt, input, sweep) {
      const { heat = 0, vapour = 0, field = 0 } = input || {};
      mesh.visible = Math.max(heat, vapour, field) > .005;
      flow.set(flow.x + dt, heat, vapour, field * (1 - heat));
      state.x = THREE.MathUtils.degToRad(sweep);
    },
  };
}
