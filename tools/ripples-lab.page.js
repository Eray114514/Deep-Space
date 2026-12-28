// A pool with nothing in it but water, to look at what src/webgpu/world/water-ripples.js makes of a body in it.
import { WaterRipples, RIPPLE_SIZES } from '../src/webgpu/world/water-ripples.js';
import * as THREE from '../vendor/three.module.js';
const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query', 'float32-filterable'].filter((f) => adapter.features.has(f)) });
const bad = []; device.onuncapturederror = (e) => bad.push(e.error.message);
const Q = THREE.Quaternion, V = THREE.Vector3, up = new V(0, 1, 0);
const limb = (a, b, r, more) => { const d = new V().subVectors(b, a), l = d.length(); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, round: r, turn: new Q().setFromUnitVectors(up, d.divideScalar(l || 1)), half: [0, l / 2, 0], ...more }; };
// Two legs of somebody who walks at a speed, water up to depth, and where they are
function walker(t, speed, depth, at) {
  const rate = speed / 1.5, out = [];
  for (const s of [-1, 1]) {
    const u = (t * rate + (s > 0 ? .5 : 0)) % 1, swing = u > .6 ? (u - .6) / .4 : -1;
    const z = swing >= 0 ? .38 - .76 * (swing * swing * (3 - 2 * swing)) : -.38 + .76 * u / .6, lift = swing >= 0 ? .16 * Math.sin(Math.PI * swing) : 0;
    const foot = new V(at.x + s * .1, .08 + lift - depth, at.z + z), hip = new V(at.x + s * .1, .92 - depth, at.z), knee = foot.clone().lerp(hip, .52).add(new V(0, 0, -.10 - lift * .8));
    const v = swing >= 0 ? speed * 2.4 : .1, more = { white: Math.min(1, v / 3.2) };
    out.push(limb(foot, knee, .062, more), limb(knee, hip, .085, more), limb(foot, foot.clone().add(new V(0, 0, -.2)), .05, more));
  }
  if (depth > .85) out.push(limb(new V(at.x, .95 - depth, at.z), new V(at.x, 1.4 - depth, at.z), .19, { white: speed / 6 }));
  return out;
}
function wheels(t, speed, depth, at, white) {
  const out = [];
  for (const z of [-2.25, .85, 2.25]) for (const s of [-1, 1]) out.push({ x: at.x + s * 1.42, y: .62 - depth, z: at.z + z, round: .06, turn: new Q(), half: [.16, .56, 0], kind: 1, white });
  out.push({ x: at.x, y: 1.0 - depth, z: at.z, round: .15, turn: new Q(), half: [1.05, .42, 2.95], white });
  return out;
}
const SCENES = {
  drop: { seconds: 1.2, depth: 2, bodies: (t) => [{ x: 0, y: .3 - 3 * t, z: 0, round: .12, turn: new Q(), half: [0, 0, 0], white: 1 }] },
  walk: { seconds: 5, depth: .7, speed: 1.4, bodies: (t, at) => walker(t, 1.4, .55, at) },
  run: { seconds: 5, depth: .5, speed: 3.6, bodies: (t, at) => walker(t, 3.6, .35, at) },
  chest: { seconds: 6, depth: 1.4, speed: 1.0, bodies: (t, at) => walker(t, 1.0, 1.2, at) },
  river: { seconds: 6, depth: .7, flow: [.35, 1.3], bodies: (t, at) => walker(0, .01, .55, at) },
  car: { seconds: 5, depth: 1, speed: 5, bodies: (t, at) => wheels(t, 5, .7, at, .8) },
  carwide: { seconds: 14, depth: 3, speed: 4, wide: true, bodies: (t, at) => wheels(t, 4, 1.35, at, .8) },
  ship: { seconds: 14, depth: 30, speed: 9, wide: true, bodies: (t, at) => [{ x: at.x, y: .1, z: at.z, round: .8, turn: new Q(), half: [1.8, .1, 8], white: .8 }] },
  jet: { seconds: 6, depth: 30, wide: true, bodies: () => [{ x: 0, y: 3, z: 0, round: 0, turn: new Q(), half: [0, 0, 0], kind: 2, white: .6, share: .13, reach: 40 }] },
};
const canvas = document.querySelector('#c'), shade = /* wgsl */`
struct Eye { at: vec4f, x: vec4f, y: vec4f, z: vec4f, pool: vec4f }
@group(0) @binding(0) var<uniform> eye: Eye; @group(0) @binding(1) var tex: texture_2d_array<f32>; @group(0) @binding(2) var s: sampler;
struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> O { let q = vec2f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0); return O(vec4f(q, 0.0, 1.0), q); }
fn hash(p: vec2f) -> f32 { let q = fract(p * vec2f(0.1031, 0.1030)); let r = q + dot(q, q.yx + 33.33); return fract((r.x + r.y) * r.x); }
fn noise(p: vec2f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y); }
fn cells(p: vec2f) -> f32 { var m = 9.0; let i = floor(p); for (var y = -1; y < 2; y++) { for (var x = -1; x < 2; x++) { let g = i + vec2f(f32(x), f32(y)); let q = g + vec2f(hash(g), hash(g + 7.7)); m = min(m, length(p - q)); } } return m; }
fn sky(d: vec3f) -> vec3f { let sun = normalize(vec3f(-0.5, 0.55, -0.7)); let h = max(d.y, 0.0); return mix(vec3f(0.72, 0.80, 0.88), vec3f(0.16, 0.34, 0.66), pow(h, 0.5)) + vec3f(1.0, 0.9, 0.7) * (pow(max(dot(d, sun), 0.0), 900.0) * 30.0 + 0.25 * pow(max(dot(d, sun), 0.0), 12.0)); }
@fragment fn fs(o: O) -> @location(0) vec4f {
  let d = normalize(eye.z.xyz + o.uv.x * eye.x.xyz + o.uv.y * eye.y.xyz);
  let flat_ = (eye.at.xyz - d * eye.at.y / min(d.y, -0.01)).xz; let g = max(length(fwidth(flat_)), 1e-4);
  if (d.y > -0.01) { return vec4f(sky(d), 1.0); }
  var t = -eye.at.y / d.y; let l = i32(eye.pool.z);
  for (var i = 0; i < 6; i++) { let q = eye.at.xyz + d * t; t = (textureSampleLevel(tex, s, (q.xz + eye.pool.xy) / eye.pool.w, l, 0.0).x - eye.at.y) / d.y; }
  let p = eye.at.xyz + d * t; let lod = max(0.0, log2(g / (eye.pool.w / 512.0)) - 1.0);
  let w = textureSampleLevel(tex, s, (p.xz + eye.pool.xy) / eye.pool.w, l, lod);
  if (eye.at.w > 0.5) { return vec4f(vec3f(0.5 + eye.at.w * (w.y * 0.6 + w.z * 0.8)), 1.0); }
  let n = normalize(vec3f(-w.y, 1.0, -w.z)); let f = 0.02 + 0.98 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
  let r = reflect(d, n); let bed = p.xz + n.xz * 0.5; let check = 0.85 + 0.15 * sin(bed.x * 9.0) * sin(bed.y * 9.0);
  let c = mix(vec3f(0.10, 0.17, 0.15) * check, sky(vec3f(r.x, abs(r.y), r.z)), f);
  let lace = 0.5 * cells(p.xz * 9.0 / (1.0 + 7.0 * f32(l))) + 0.35 * cells(p.xz * 23.0 / (1.0 + 7.0 * f32(l))) + 0.2 * noise(p.xz * 3.0); let c2 = mix(c, vec3f(0.85), smoothstep(1.0 - w.w, 1.25 - w.w, lace + 0.15) * smoothstep(0.02, 0.2, w.w));
  return vec4f(pow(c2, vec3f(1.0 / 2.2)), 1.0);
}`;
const module = device.createShaderModule({ code: shade }), pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format: 'rgba8unorm' }] } });
const sampler = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
window.shoot = async ({ scene, w, h, t: till, view = 'three' }) => {
  const s = SCENES[scene], ripples = new WaterRipples(device), wide = s.wide ? 1 : 0; await ripples.ready;
  const seconds = till || s.seconds, dt = 1 / 60, at = { x: 0, z: 0 };
  let t = 0, t0 = performance.now();
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    t += dt; const z = -(s.speed || 0) * t;
    ripples.step(wide, { dt, time: t, gravity: 9.8, depth: s.depth, flow: s.flow, middle: [0, z], bodies: s.bodies(t, at) });
    if (i % 60 === 59) await device.queue.onSubmittedWorkDone();
  }
  const took = (performance.now() - t0) / Math.round(seconds / dt), z = -(s.speed || 0) * t, k = wide ? (scene.startsWith('car') ? 2.2 : 4) : 1;
  const from = /top|lean/.test(view) ? new V(.01, wide ? 90 : 9, z + 4) : view === 'eye' ? new V(0, 1.1, z + .1) : new V(1.5 * k, 1.7 * k, z + 2.9 * k), to = view === 'eye' ? new V(0, 0, z - 1.3) : new V(0, 0, z + (/top|lean/.test(view) ? 4 : .9 * k));
  const zz = new V().subVectors(to, from).normalize(), x = new V().crossVectors(zz, /top|lean/.test(view) ? new V(0, 0, -1) : up).normalize(), y = new V().crossVectors(x, zz), fov = Math.tan(28 * Math.PI / 180);
  const data = new Float32Array([...from.toArray(), view === 'lean' ? 4 : 0, ...x.multiplyScalar(fov * w / h).toArray(), 0, ...y.multiplyScalar(fov).toArray(), 0, ...zz.toArray(), 0, 0, 0, wide, RIPPLE_SIZES[wide]]);
  const buffer = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(buffer, 0, data);
  const target = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }), encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(pipe); pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }, { binding: 1, resource: ripples.texture.createView({ dimension: '2d-array' }) }, { binding: 2, resource: sampler }] })); pass.draw(3); pass.end();
  const row = Math.ceil(w * 4 / 256) * 256, read = device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: row }, [w, h]); device.queue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ); const px = new Uint8Array(read.getMappedRange()), image = new ImageData(w, h);
  for (let j = 0; j < h; j++) image.data.set(px.subarray(j * row, j * row + w * 4), j * w * 4);
  canvas.width = w; canvas.height = h; canvas.getContext('2d').putImageData(image, 0, 0);
  return { png: canvas.toDataURL('image/png').split(',')[1], bad: bad.splice(0), took };
};
window.ready = true;
