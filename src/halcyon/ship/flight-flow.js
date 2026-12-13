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
fn flowPoint(p: vec3f) -> vec3f {
  let time: f32 = U.uFlow.x;
  let t: f32 = p.y;
  let a: f32 = p.x * 6.2831853;
  if (p.z < .5) {
    if (U.uFlow.y < .003) { return vec3f(0.0); }
    let h: f32 = 108.0*t*t;
    let r: f32 = sqrt(1.82*h*(4.0+.15*h));
    return vec3f(cos(a)*r, -.41+.062*(h-2.0)+sin(a)*.55*r, h-23.76);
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
// The hot gas occupies a band around an elliptic paraboloid, widened
// downstream. In this frame d is distance behind the nose in metres and
// x,y are circularised. The proxy lies outside the last luminous sample.
fn plasmaFrame(p: vec3f) -> vec3f {
  let d: f32 = p.z + 21.76;
  return vec3f(p.x, (p.y+.41-.062*d)/.55, d);
}
fn plasmaLight(origin: vec3f, view: vec4f) -> vec4f {
  let time: f32 = U.uFlow.x;
  let heat: f32 = U.uFlow.y;
  let o: vec3f = plasmaFrame(origin);
  let ray: vec3f = normalize(view.xyz);
  let v: vec3f = vec3f(ray.x,(ray.y-.062*ray.z)/.55,ray.z);
  // Integrate inwards from both intersections. Split at the minimum
  // of the proxy quadratic along the ray, without sampling behind the
  // eye when the chase camera or pilot is inside the open wake.
  let grad: vec3f = vec3f(2.0*o.xy, -1.82*(4.0+.30*(o.z+2.0)));
  let b: f32 = dot(v,grad);
  let a: f32 = dot(v.xy,v.xy)-1.82*.15*v.z*v.z;
  let inward: vec3f = -sign(b)*v;
  let mu: f32 = abs(b)/length(grad);
  let reach: f32 = abs(b)/max(.0001,2.0*a);
  let stepSize: f32 = (.84+.049*o.z)/ (3.45*(.26+mu));
  var end: f32 = min(reach, 20.0*stepSize);
  if (b < 0.0) { end = min(end,length(view.xyz)); }
  let ds: f32 = end*.05;
  // Moments of the emitting path, one for the hotter compressed gas
  // and one for the diffuse red envelope. Evaluate fine advection at
  // their optical centres instead of paying for it in every ray step.
  var core: vec4f = vec4f(0.0);
  var veil: vec4f = vec4f(0.0);
  for (var i: i32 = 0; i < 20; i++) {
    let q: vec3f = o + inward * ((f32(i)+.5)*ds);
    let d: f32 = max(0.0,q.z);
    let edge: f32 = (dot(q.xy,q.xy) - q.z*(4.0+.15*q.z))/(2.65+.30*d+.052*d*d);
    let flux: vec4f = vec4f(q,1.0)*ds/(.92+.046*d);
    let x: f32 = max(0.0,1.0-(.54+.77*(1.0-smoothstep(0.0,17.0,d)))*edge*edge);
    let y: f32 = max(0.0,1.0-.094*edge*edge);
    core += flux*(x*x);
    veil += flux*(y*y);
  }
  if (veil.w < .00001) { return vec4f(0.0); }
  let wide: vec3f = veil.xyz / veil.w;
  let samplePos: vec3f = mix(wide,core.xyz/max(.00001,core.w),smoothstep(.0,.13,core.w));
  let d: f32 = max(0.0,samplePos.z);
  let angle: f32 = atan2(samplePos.y,samplePos.x+.00001)*.15915494;
  let shoulder: f32 = pow(abs(cos(angle*6.2831853)), 5.0);
  let wake: f32 = smoothstep(.0,13.0,d);
  let textureGain: f32 = smoothstep(.1,7.0,d);
  let billow: f32 = flowNoise(vec2f(angle,d*.113-time*2.7),15.0)-.5;
  let swirl: f32 = flowNoise(vec2f(angle+.047*billow,d*.21-time*4.25),37.0)-.5;
  let thread: f32 = flowNoise(vec2f(angle+.022*billow+.011*swirl,d*.26-time*6.1),100.0);
  let grain: f32 = flowNoise(vec2f(angle+.009*swirl,d*.39-time*8.6),211.0);
  let curl: f32 = billow*.82 + swirl*.60 + (thread-.5)*.49 + (grain-.5)*.28;
  let knots: f32 = smoothstep(-.16,.65,curl);
  // Soften the open tail for rays which would leave through the aft plane.
  let tail: f32 = 1.0-smoothstep(54.0,104.0,o.z);
  let decay: f32 = tail*(1.0-smoothstep(9.0,58.0,d+(7.0-15.0*shoulder-24.0*billow)*wake));
  let strand: f32 = flowNoise(vec2f(angle+.011*swirl+.006*thread,d*.41-time*8.6),311.0);
  let density: f32 = mix(1.0, .13+knots*(1.32+thread), wake)
    * (1.0 + textureGain*(.62*(grain-.5)+.88*(strand-.5)));
  let front: f32 = exp(-d*.117);
  let flank: f32 = mix(.42, .20+.80*shoulder, smoothstep(.0,5.0,d));
  let spark: f32 = smoothstep(.29,.79,curl)*wake;
  let ion: f32 = clamp(front*.97 + textureGain*(.33*knots + .34*spark + .25*(grain-.5)), .0,1.0);
  let flame: vec3f = mix(vec3f(1.0,.027,.009),vec3f(1.0,.255,.028),smoothstep(.05,.67,ion));
  let light: vec3f = mix(flame, vec3f(1.0,.81,.56), smoothstep(.62,1.0,ion));
  let fringe: f32 = smoothstep(2.1, 8.7, length(view.xy));
  let transmission: f32 = mix(.016 + .42*fringe, 1.0, smoothstep(10.0,20.0,view.w));
  let glow: f32 = (1.1*front + flank) * decay * heat * transmission;
  let hot: vec3f = light * (1.0+spark*1.5) * (density*.195*core.w*(.52+.47*min(3.0,core.w)));
  let halo: vec3f = vec3f(1.0,.073,.028)*(.063*veil.w*(.59+billow*wake));
  return vec4f(hot + halo, glow);
}
fn flowLight(p: vec3f, view: vec4f) -> vec4f {
  let time: f32 = U.uFlow.x;
  let heat: f32 = U.uFlow.y;
  let t: f32 = p.y;
  let a: f32 = p.x * 6.2831853;
  if (view.w > 0.0) { return plasmaLight(p,view); }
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
    return vec4f(mix(vec3f(.56,.73,.87),vec3f(1.0,.085,.014),heat),
      alpha * (.17 * U.uFlow.z + .19 * heat));
  }
  return vec4f(0.0);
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
  surface(0, 96, 52);
  for (let i = 1; i <= 2; i++) surface(i, 14, 36);
  for (let i = 3; i < 111; i++) surface(i, 1, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(indices);
  const flow = new THREE.Vector4(), state = new THREE.Vector4();
  const common = 'uniform vec4 uFlow, uState; varying vec3 vParam; varying vec4 vView;\n' + toGLSL(flowSource).replaceAll('atan2(', 'atan(');
  const material = new THREE.ShaderMaterial({
    uniforms: { uFlow: { value: flow }, uState: { value: state } },
    vertexShader: common + `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 local = flowPoint(position);
        vec3 delta = cameraPosition - (modelMatrix * vec4(local, 1.)).xyz;
        vParam = position.z < .5 ? local : position;
        vView = vec4(delta * mat3(modelMatrix),
          position.z < .5 ? distance(cameraPosition, modelMatrix[3].xyz) : 0.);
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
