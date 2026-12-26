// What the air draws out behind her, in HALCYON body coordinates, metres: vapour
// off the wing tips, ice and dust going by, and the sparks that come off her
// leading edges when they burn. The burning air itself is src/entry-plasma.js.
// Both renderers use the same deformation and radiance functions.
import * as THREE from 'three';
import { toGLSL } from './exhaust-shader.js';
import { webgpuPort } from '../../webgpu/registry.js';

const SPARKS = 260, SPARK = 200;

export const flowSource = /* wgsl */`
fn hashFlow(x: f32) -> f32 {
  return fract(sin(x * 13.716) * 157.387);
}
// Periodic around the hull, travelling in metres along the flow. Wrapping
// the lattice (not the coordinates before interpolation) keeps the seam shut.
fn flowNoise(uv: vec2f, cells: f32) -> f32 {
  let grid: vec2f = vec2f(uv.x * cells, uv.y);
  let f: vec2f = fract(grid);
  let w: vec2f = f*f*(vec2f(3.0)-2.0*f);
  let j: vec2f = floor(grid);
  let idx: vec2f = vec2f(j.x) + vec2f(0.0,1.0);
  let x: vec2f = idx - floor(idx/cells)*cells;
  let k: vec4f = vec4f(x,x) + vec4f(j.y,j.y,j.y+1.0,j.y+1.0)*97.0;
  let h: vec4f = fract(k*.1031);
  let v: vec4f = h*(h+33.33);
  let n: vec4f = fract(v*(v+v));
  return mix(mix(n.x,n.y,w.x),mix(n.z,n.w,w.x),w.y);
}
// Seconds since a spark came loose, and the share of its life that is gone.
fn sparkAge(id: f32) -> vec3f {
  let life: f32 = .24 + .52*hashFlow(id + 9.0);
  let turn: f32 = hashFlow(id) + U.uFlow.x/life;
  return vec3f(fract(turn)*life, fract(turn), floor(turn) - 61.0*floor(turn/61.0));
}
fn flowPoint(p: vec3f, seed: vec3f, eye: vec3f) -> vec3f {
  let time: f32 = U.uFlow.x;
  let t: f32 = p.y;
  let a: f32 = p.x * 6.2831853;
  if (p.z > ${SPARK - 1}.0) {
    if (U.uFlow.y < .01) { return vec3f(0.0); }
    let born: vec3f = sparkAge(p.z);
    let s: f32 = born.x;
    let one: f32 = hashFlow(p.z + born.z*3.7);
    let two: f32 = hashFlow(p.z + born.z*5.3 + 40.0);
    // Flung clear of the skin, then taken along by the stream.
    let away: vec2f = normalize(seed.xy + vec2f(one - .5, two - .5)*5.0)*((1.5 + 10.0*one*one)*(1.0 - exp(-s*6.0)));
    let gone: f32 = 34.0*s + 210.0*s*s;
    let reach: f32 = (34.0 + 420.0*s)*(.005 + .013*two*two);
    let at: vec3f = seed + vec3f(away.x, away.y + .13*gone, gone - t*reach);
    let side: vec3f = normalize(cross(vec3f(0.0, .13, 1.0), eye - at));
    return at + side*((p.x - .5)*max(.05 + .05*one, .0016*distance(eye, at)));
  }
  if (p.z < 3.0) {
    // Pivot and outboard chord from the authored moving panel.
    let side: f32 = p.z * 2.0 - 3.0;
    let c: f32 = cos(U.uState.x);
    let s: f32 = sin(U.uState.x);
    let span: f32 = 10.02*c - 7.0*s;
    let start: f32 = 3.1 + 10.02*s + 7.0*c;
    let angle: f32 = a + t * 5.0;
    let width: f32 = .13 + t * 1.4;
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
  if (p.z > ${SPARK - 1}.0) {
    let born: vec3f = sparkAge(p.z);
    let on: f32 = step(hashFlow(p.z + born.z*2.3 + 17.0), .03 + .37*heat);
    let cool: f32 = born.y;
    let edge: f32 = max(0.0, 1.0 - abs(2.0*p.x - 1.0));
    let line: f32 = edge*sin(clamp(t*1.25, 0.0, 1.0)*2.2)*(1.0 - cool)*smoothstep(0.0, .06, cool);
    let tint: vec3f = mix(vec3f(1.0, .66, .38), vec3f(1.0, .17, .035), smoothstep(.0, .75, cool));
    return vec4f(tint*(2.0 + 5.0*hashFlow(p.z + 77.0)), on*line*smoothstep(.02, .35, heat)*smoothstep(7.0, 26.0, length(view)));
  }
  if (p.z > 2.5) {
    let phase: f32 = fract(hashFlow(p.z) + time * (.52 + hashFlow(p.z+71.0)*.62));
    let line: f32 = sin(t*3.14159) * smoothstep(.0,.13,phase) * (1.0-smoothstep(.72,.96,phase));
    return vec4f(.54,.77,1.0, .56 * line * U.uFlow.w);
  }
  if (p.z > .5) {
    let azimuth: f32 = a + t * 5.0;
    let n: vec2f = vec2f((p.z*2.0-3.0)*cos(azimuth), sin(azimuth)/.59);
    let path: f32 = abs(dot(normalize(n), view.xy / max(.001, length(view.xy))));
    let whip: f32 = flowNoise(vec2f(p.x,t*6.0-time*4.0+p.z),8.0);
    let haze: f32 = flowNoise(vec2f(p.x+.045*whip,t*15.0-time*7.0),24.0);
    let trail: f32 = smoothstep(.0,.09,t) * (1.0-smoothstep(.05,.94,t + .25*(whip-.5)));
    let alpha: f32 = path*path*trail*(.08 + whip*haze*1.7);
    return vec4f(.56,.73,.87, alpha * .17 * U.uFlow.z);
  }
  return vec4f(0.0);
}
`;

/** seeds: where sparks come loose, three numbers for each. */
export function createFlightFlow(seeds = []) {
  const pos = [], from = [], indices = [];
  function surface(kind, columns, rows, seed = [0, 0, 0]) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      pos.push(i / columns, j / rows, kind);
      from.push(...seed);
      if (!i || !j) continue;
      const b = base + j * (columns + 1) + i;
      indices.push(b - columns - 2, b - 1, b, b, b - columns - 1, b - columns - 2);
    }
  }
  for (let i = 1; i <= 2; i++) surface(i, 14, 36);
  for (let i = 3; i < 111; i++) surface(i, 1, 1);
  for (let i = 0; i < Math.min(SPARKS, seeds.length / 3); i++) surface(SPARK + i, 2, 3, seeds.slice(i * 3, i * 3 + 3));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('seed', new THREE.Float32BufferAttribute(from, 3));
  geometry.setIndex(indices);
  const flow = new THREE.Vector4(), state = new THREE.Vector4();
  const common = 'uniform vec4 uFlow, uState; varying vec3 vParam, vView;\n' + toGLSL(flowSource);
  const material = new THREE.ShaderMaterial({
    uniforms: { uFlow: { value: flow }, uState: { value: state } },
    vertexShader: common + `
      attribute vec3 seed;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
        vec3 local = flowPoint(position, seed, eye);
        vParam = position;
        vView = eye - local;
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
  mesh.name = 'HALCYON slipstream';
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
