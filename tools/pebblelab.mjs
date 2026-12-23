// A page with nothing in it but the stones of a bar (tools/shingle-pack.mjs),
// near by as things and further off as the picture made of them, to judge both
// against photographs. node tools/pebblelab.mjs <out folder> [view,view…|bake]
// With `bake` it writes the picture and the list of stones that the game loads.
import { mkdirSync, writeFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { packBeds, TILE } from './shingle-pack.mjs';
import { domeOf, packStones, SHINGLE_BEDS, SHINGLE_HIGH, SHINGLE_LEAST, SHINGLE_LOW, SHINGLE_WIDEST, STONE_WORDS, unpackStones } from '../src/shingle-bed.js';

const [out = 'test-results/planet-look/pebbles1/lab', which = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const laid = packBeds().map(({ stones }) => stones), file = packStones(laid.map((stones) => stones.filter((s) => s.b >= SHINGLE_LEAST))), { beds: found, words } = unpackStones(packStones(laid));
const beds = found.map(({ first, many }) => ({ many, data: Buffer.from(words.buffer, first * STONE_WORDS * 4, many * STONE_WORDS * 4).toString('base64') }));
const code = { dome: [[7, 2, 1], [12, 4, 2], [22, 6, 3]].map((rings) => { const g = domeOf(...rings); return { points: [...g.points], index: [...g.index] }; }), LOW: SHINGLE_LOW, HIGH: SHINGLE_HIGH, WIDEST: SHINGLE_WIDEST };
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), page = await browser.newPage();
let wrong = 0;
page.on('console', (m) => { if (!/404|powerPref/.test(m.text())) { console.log('  ' + m.text().slice(0, 1500)); if (/error/i.test(m.text())) wrong++; } });
page.on('pageerror', (e) => { wrong++; console.log(String(e.stack || e).slice(0, 1500)); });
await page.route('**/__pebbles', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
await page.goto(`http://127.0.0.1:${port}/__pebbles`);
const shots = await page.evaluate(async ({ beds, TILE, which, extra }) => {
  const { PEBBLE_WGSL } = await import('/src/webgpu/world/materials/pebble-wgsl.js'), { SHINGLE_BED_WGSL, shingleBed } = await import('/src/shingle-bed.js');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', (e) => console.log('GPU error ' + e.error.message.slice(0, 1400)));
  const W = 1280, H = 720, PICTURE = 2048;
  // ---- a ball, finer and finer
  const ball = (level) => {
    const g = (1 + Math.sqrt(5)) / 2, v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p) => { const l = Math.hypot(...p); return p.map((x) => x / l); });
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let k = 0; k < level; k++) {
      const seen = new Map(), mid = (a, b) => { const key = a < b ? a * 1e5 + b : b * 1e5 + a; if (!seen.has(key)) { const m = v[a].map((x, i) => x + v[b][i]), l = Math.hypot(...m); seen.set(key, v.push(m.map((x) => x / l)) - 1); } return seen.get(key); };
      f = f.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]]; });
    }
    const p = new Float32Array(v.flat()), i = new Uint16Array(f.flat()), vertex = device.createBuffer({ size: p.byteLength, usage: 32 | 8 }), index = device.createBuffer({ size: (i.byteLength + 3) & ~3, usage: 16 | 8 });
    device.queue.writeBuffer(vertex, 0, p); device.queue.writeBuffer(index, 0, i.buffer.byteLength % 4 ? new Uint16Array([...i, 0]) : i); return { vertex, index, count: i.length };
  };
  const balls = [1, 2, 3, 4].map(ball), domes = extra.dome.map(({ points, index }) => {
    const p = new Float32Array(points), i = new Uint16Array(index.length % 2 ? [...index, 0] : index), vertex = device.createBuffer({ size: p.byteLength, usage: 32 | 8 }), ib = device.createBuffer({ size: i.byteLength, usage: 16 | 8 });
    device.queue.writeBuffer(vertex, 0, p); device.queue.writeBuffer(ib, 0, i); return { vertex, index: ib, count: index.length };
  });
  const code = PEBBLE_WGSL + SHINGLE_BED_WGSL + /* wgsl */`
struct View { clip: mat4x4f, eye: vec4f, sun: vec4f, tile: vec4f, how: vec4f }   // tile: metres of its corner, its bed; how: water's edge, wet to, mode, pixel
struct Stone { at: vec3f, seed: u32, size: vec3f, turn: f32, lean: vec2f, top: f32, spare: f32 }
@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage, read> stones: array<Stone>;
@group(1) @binding(0) var pictures: texture_2d_array<f32>;
@group(1) @binding(1) var facings: texture_2d_array<f32>;
@group(1) @binding(2) var smooth_: sampler;
struct Out { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) own: vec3f, @location(2) @interpolate(flat) id: u32 }
fn axesOf(s: Stone) -> mat3x3f {
  let up = normalize(vec3f(-s.lean, 1.0)); let along = vec3f(cos(s.turn), sin(s.turn), 0.0);
  let x = normalize(along - up * dot(along, up)); return mat3x3f(x, cross(up, x), up);
}
fn placed(q: vec3f, s: Stone) -> array<vec3f, 2> {
  let own = q * pebbleForm(q, s.seed).out * s.size; return array<vec3f, 2>(s.at + axesOf(s) * own, own);
}
@vertex fn vs(@location(0) q: vec3f, @builtin(instance_index) i: u32) -> Out {
  let p = placed(q, stones[i]); let at = p[0] + vec3f(V.tile.xy, 0.0);
  return Out(V.clip * vec4f(at, 1.0), at, p[1], i);
}
// How high the gravel stands between the large ones: from nothing at the water to over most of them
fn grit(p: vec2f) -> f32 { return mix(-0.09, 0.040, smoothstep(1.2, 6.5, p.y + 2.6 * (pebbleNoise(vec3f(p * 0.55, 0.0), 21u).w - 0.5))); }
@vertex fn vsDome(@location(0) way: vec3f, @builtin(instance_index) i: u32) -> Out {
  var s = stones[i]; let axes = axesOf(s); if (V.tile.z > 1.5) { s.at.z += grit(s.at.xy + V.tile.xy); s.top += grit(s.at.xy + V.tile.xy); } let own = pebbleDome(way, vec3f(axes[0].z, axes[1].z, axes[2].z), s.size, s.seed); let root = s.at + vec3f(V.tile.xy, 0.0);
  let grown = shingleGrown(s.size.y, distance(root, V.eye.xyz)); if (grown <= 0.0 || s.top < 0.002) { return Out(vec4f(0.0, 0.0, -1.0, 1.0), root, own, i); }
  var at = root + axes * own;
  at.z -= (1.0 - grown) * s.top; return Out(V.clip * vec4f(at, 1.0), at, own, i);
}
fn sky(d: vec3f) -> vec3f {
  let e = max(d.z, 0.0); var c = mix(vec3f(0.86, 0.93, 1.02), vec3f(0.20, 0.36, 0.72), 1.0 - exp(-3.2 * e));
  // the wood on the far bank
  let trees = 0.17 + 0.05 * pebbleNoise(vec3f(normalize(d.xy + 1e-5) * 9.0, 0.0), 5u).w + 0.03 * pebbleNoise(vec3f(normalize(d.xy + 1e-5) * 40.0, 0.0), 6u).w;
  c = mix(c, vec3f(0.035, 0.055, 0.025), (1.0 - smoothstep(trees - 0.01, trees + 0.01, d.z)) * smoothstep(-0.2, 0.2, d.y)); return select(c, vec3f(0.10, 0.09, 0.075), d.z < -0.02);
}
fn high(p: vec2f, bed: i32, lod: f32) -> f32 { return max(textureSampleLevel(pictures, smooth_, p / ${TILE}, bed, lod).a, textureSampleLevel(pictures, smooth_, p / ${TILE}, 2, lod).a + grit(p + V.tile.xy)); }
fn openAt(p: vec2f, z: f32, bed: i32) -> f32 {
  return mix(0.38, 1.0, smoothstep(-0.012, 0.005, z - high(p, bed, 3.9))) * mix(0.22, 1.0, smoothstep(-0.035, 0.018, z - high(p, bed, 5.6)));
}
fn sunOpen(p: vec2f, z: f32, bed: i32, jitter: f32) -> f32 {
  let s = V.sun.xyz; let flat_ = max(length(s.xy), 1e-3); let way = s.xy / flat_; let climb = s.z / flat_;
  var shade = 0.0; var t = 0.0035 * (0.8 + 0.4 * jitter);
  for (var i = 0; i < 9; i++) { let h = high(p + way * t, bed, clamp(log2(t * 0.10 / ${TILE} * ${PICTURE}.0), 0.0, 4.0)); shade = max(shade, (h - z - climb * t - 0.0008) / (0.0016 + 0.10 * t)); t *= 1.5; }
  return 1.0 - clamp(shade, 0.0, 1.0);
}
fn lit(at: vec3f, n: vec3f, look: PebbleLook, bed: i32, pixel: vec2f) -> vec3f {
  let v = normalize(V.eye.xyz - at); let l = V.sun.xyz; let h = normalize(v + l); let nl = saturate(dot(n, l)); let nv = max(dot(n, v), 0.02); let p = at.xy - V.tile.xy;
  let open = openAt(p, at.z, bed); let sun = V.sun.w * vec3f(1.0, 0.93, 0.83) * sunOpen(p, at.z, bed, pebbleLattice(vec3i(vec2i(pixel), 0), 1u));
  let up = 0.5 + 0.5 * n.z; let dome = mix(vec3f(0.10, 0.09, 0.075), vec3f(0.50, 0.62, 0.86), up) * open;
  let bounce = vec3f(0.20, 0.18, 0.15) * V.sun.w * 0.10 * (1.0 - open * 0.5);
  var c = look.colour * (sun * nl / 3.14159 + dome + bounce * look.colour);
  let a = look.rough * look.rough; let nh = saturate(dot(n, h)); let d = a * a / (3.14159 * pow(nh * nh * (a * a - 1.0) + 1.0, 2.0)); let k = a * 0.5;
  let g = 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)); let f0 = mix(0.035, 0.022, f32(look.rough < 0.3)); let f = f0 + (1.0 - f0) * pow(1.0 - saturate(dot(v, h)), 5.0);
  c += sun * nl * min(d * g * f, 40.0);
  let r = reflect(-v, n); let fv = f0 + (max(1.0 - look.rough, f0) - f0) * pow(1.0 - nv, 5.0);
  let gloss = mix(sky(normalize(r)), dome * 0.8 + 0.1, smoothstep(0.15, 0.7, look.rough));
  c += gloss * fv * open * open * smoothstep(-0.25, 0.1, r.z);
  return c;
}
fn wetAt(at: vec3f) -> f32 {
  let edge = V.how.x + 0.10 * (pebbleNoise(vec3f(at.xy * 1.7, 0.0), 11u).w - 0.5) + 0.05 * (pebbleNoise(vec3f(at.xy * 9.0, 0.0), 12u).w - 0.5);
  let rise = (at.y - edge) * 0.16 + at.z * 0.8; return 1.0 - smoothstep(V.how.y - 0.012, V.how.y + 0.012, rise);
}
fn tone(c: vec3f) -> vec3f { let x = c * 0.86; return pow(saturate(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14)), vec3f(1.0 / 2.2)); }
struct Seen { n: vec3f, look: PebbleLook }
fn stoneSeen(in: Out, fine: f32) -> Seen {
  let s = stones[in.id]; let q = normalize(in.own / s.size); let form = pebbleForm(q, s.seed); let look = pebbleLook(in.own, s.seed, s.size, fine);
  return Seen(form.lean / s.size, look);
}
@fragment fn fs(in: Out) -> @location(0) vec4f {
  let fine = 0.7 * length(fwidth(in.own)); let seen = stoneSeen(in, fine); let s = stones[in.id]; let look = pebbleWet(seen.look, wetAt(in.at));
  var n = normalize(seen.n); n = normalize(n - (look.bump - n * dot(look.bump, n))); 
  return vec4f(tone(lit(in.at, axesOf(s) * n, look, i32(V.tile.w), in.clip.xy)), 1.0);
}
// ---- the picture: the same from straight above
@vertex fn vsPicture(@location(0) q: vec3f, @builtin(instance_index) i: u32) -> Out {
  let p = placed(q, stones[i]); let at = p[0] + vec3f(V.tile.xy, 0.0);
  return Out(vec4f(at.xy / ${TILE} * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), clamp((at.z + 0.2) * 2.0, 0.0, 1.0), 1.0), at, p[1], i);
}
struct Picture { @location(0) colour: vec4f, @location(1) facing: vec4f }
@fragment fn fsPicture(in: Out) -> Picture {
  let seen = stoneSeen(in, ${(TILE / PICTURE).toFixed(6)}); let s = stones[in.id]; var n = normalize(seen.n); n = normalize(n - (seen.look.bump - n * dot(seen.look.bump, n)) * 0.7);
  return Picture(vec4f(seen.look.colour, in.at.z), vec4f((axesOf(s) * n).xy, seen.look.rough, select(0.0, s.size.y, s.top > 0.002)));
}
@vertex fn vsAll(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0); }
@fragment fn fsGrit(@builtin(position) p: vec4f) -> Picture {
  let at = vec3f(p.xy * ${(TILE / PICTURE).toFixed(8)}, 0.0); let a = pebbleNoise(at * 170.0, 3u); let b = pebbleNoise(at * 60.0, 4u);
  return Picture(vec4f(vec3f(0.15, 0.135, 0.11) * (0.7 + 0.8 * a.w * b.w), V.how.x + 0.006 * a.w), vec4f(normalize(vec3f(-a.xy * 0.35 - b.xy * 0.2, 1.0)).xy, 0.9, 0.0));
}
// ---- the picture laid on the ground
struct Flat { @builtin(position) clip: vec4f, @location(0) at: vec3f }
@vertex fn vsFlat(@builtin(vertex_index) i: u32) -> Flat {
  let c = vec2f(f32(i & 1u), f32(i >> 1u)); let at = vec3f(V.tile.xy + c * ${TILE}, V.how.w); return Flat(V.clip * vec4f(at, 1.0), at);
}
@fragment fn fsFlat(in: Flat) -> @location(0) vec4f {
  let bed = i32(V.tile.w); let uv = (in.at.xy - V.tile.xy) / ${TILE}; let g = textureSample(pictures, smooth_, uv, 2); let e = textureSample(facings, smooth_, uv, 2); let up = g.a + grit(in.at.xy);
  var c = textureSample(pictures, smooth_, uv, bed); var f = textureSample(facings, smooth_, uv, bed); if (up > c.a) { c = vec4f(g.rgb, up); f = e; }
  let at = vec3f(in.at.xy, c.a); let look = pebbleWet(PebbleLook(c.rgb, f.z, vec3f(0.0)), wetAt(at));
  return vec4f(tone(lit(at, normalize(vec3f(f.xy, sqrt(max(0.05, 1.0 - dot(f.xy, f.xy))))), look, bed, in.clip.xy)), 1.0);
}
@fragment fn fsHalf(@builtin(position) p: vec4f) -> @location(0) vec4f { return textureSampleLevel(pictures, smooth_, p.xy / V.eye.x, i32(V.tile.z), 0.0); }
`;
  const module = device.createShaderModule({ code }); for (const m of (await module.getCompilationInfo()).messages) console.log(m.type + ' ' + m.lineNum + ':' + m.linePos + ' ' + m.message);
  const layout0 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 3, buffer: { hasDynamicOffset: true, minBindingSize: 128 } }, { binding: 1, visibility: 3, buffer: { type: 'read-only-storage' } }] });
  const layout1 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, texture: { viewDimension: '2d-array' } }, { binding: 1, visibility: 2, texture: { viewDimension: '2d-array' } }, { binding: 2, visibility: 2, sampler: {} }] });
  const both = device.createPipelineLayout({ bindGroupLayouts: [layout0, layout1] }), buffers = [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }];
  const make = (vertex, fragment, targets, { mesh = true, count = 1, depth = true, compare = 'greater', strip = 'triangle-list', write = true, cull = 'none' } = {}) => device.createRenderPipeline({ layout: both, vertex: { module, entryPoint: vertex, buffers: mesh ? buffers : [] }, fragment: { module, entryPoint: fragment, targets: targets.map((format) => ({ format })) },
    primitive: { topology: strip, cullMode: cull, frontFace: 'ccw' }, multisample: { count }, ...(depth ? { depthStencil: { format: 'depth32float', depthCompare: compare, depthWriteEnabled: write } } : {}) });
  const uniform = device.createBuffer({ size: 256 * 4096, usage: 64 | 8 }), sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8, addressModeU: 'repeat', addressModeV: 'repeat' });
  const lists = beds.map(({ data }) => { const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), b = device.createBuffer({ size: raw.byteLength, usage: 128 | 8 }); device.queue.writeBuffer(b, 0, raw); return device.createBindGroup({ layout: layout0, entries: [{ binding: 0, resource: { buffer: uniform, size: 128 } }, { binding: 1, resource: { buffer: b } }] }); });
  const stack = () => device.createTexture({ size: [PICTURE, PICTURE, beds.length], mipLevelCount: 11, format: 'rgba16float', usage: 16 | 4 | 1 });
  const colours = stack(), facings = stack(), dummy = device.createTexture({ size: [1, 1, 1], format: 'rgba16float', usage: 4 });
  const see = (c, f) => device.createBindGroup({ layout: layout1, entries: [{ binding: 0, resource: c.createView({ dimension: '2d-array' }) }, { binding: 1, resource: f.createView({ dimension: '2d-array' }) }, { binding: 2, resource: sampler }] });
  const none = see(dummy, dummy), views = new Float32Array(256 * 1024); let next = 0;
  const put = (clip, eye, sun, tile, how) => { const at = next++ * 64; views.set(clip, at); views.set(eye, at + 16); views.set(sun, at + 20); views.set(tile, at + 24); views.set(how, at + 28); return at * 4; };
  const send = () => { device.queue.writeBuffer(uniform, 0, views, 0, next * 64); next = 0; };
  const picture = make('vsPicture', 'fsPicture', ['rgba16float', 'rgba16float']), grit = make('vsAll', 'fsGrit', ['rgba16float', 'rgba16float'], { mesh: false, compare: 'always', write: false }), half = make('vsAll', 'fsHalf', ['rgba16float'], { mesh: false, depth: false });
  {
    const depth = device.createTexture({ size: [PICTURE, PICTURE], format: 'depth32float', usage: 16 }), id = new Float32Array(16), e = device.createCommandEncoder();
    beds.forEach((bed, k) => {
      const pass = e.beginRenderPass({ colorAttachments: [colours, facings].map((t) => ({ view: t.createView({ dimension: '2d', baseArrayLayer: k, arrayLayerCount: 1, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' })), depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      pass.setBindGroup(1, none); pass.setBindGroup(0, lists[k], [put(id, [0, 0, 0, 0], [0, 0, 1, 1], [0, 0, k, 0], [extra.LOW + 0.006, 0, 0, 0])]); pass.setPipeline(grit); pass.draw(3);
      pass.setPipeline(picture); pass.setVertexBuffer(0, balls[3].vertex); pass.setIndexBuffer(balls[3].index, 'uint16');
      for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) { pass.setBindGroup(0, lists[k], [put(id, [0, 0, 0, 0], [0, 0, 1, 1], [x * TILE, y * TILE, k, 0], [0, 0, 0, 0])]); pass.drawIndexed(balls[3].count, bed.many); }
      pass.end();
    });
    for (const t of [colours, facings]) for (let k = 0; k < beds.length; k++) for (let m = 1; m < 11; m++) {
      const from = device.createBindGroup({ layout: layout1, entries: [{ binding: 0, resource: t.createView({ dimension: '2d-array', baseMipLevel: m - 1, mipLevelCount: 1 }) }, { binding: 1, resource: dummy.createView({ dimension: '2d-array' }) }, { binding: 2, resource: sampler }] });
      const pass = e.beginRenderPass({ colorAttachments: [{ view: t.createView({ dimension: '2d', baseArrayLayer: k, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(half); pass.setBindGroup(0, lists[k], [put(id, [PICTURE >> m, 0, 0, 0], [0, 0, 1, 1], [0, 0, k, 0], [0, 0, 0, 0])]); pass.setBindGroup(1, from); pass.draw(3); pass.end();
    }
    send(); device.queue.submit([e.finish()]); depth.destroy();
  }
  const seen = see(colours, facings), COUNT = 4, screen = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: 16 | 1 }), many = device.createTexture({ size: [W, H], sampleCount: COUNT, format: 'rgba8unorm', usage: 16 }), depth = device.createTexture({ size: [W, H], sampleCount: COUNT, format: 'depth32float', usage: 16 });
  const stonesDrawn = make('vsDome', 'fs', ['rgba8unorm'], { count: COUNT, cull: 'back' }), flat = make('vsFlat', 'fsFlat', ['rgba8unorm'], { mesh: false, count: COUNT, strip: 'triangle-strip' });
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
    // eye above the bar looking along +y, water's edge along x at `edge`
  globalThis.shot = async ({ eye, pitch, yaw = 0, fov = 55, sun = [0.55, 0.35, 0.62], strength = 3.2, edge = -99, wet = 0.05, mesh = 60, only = null, plane = 0 }) => {
    const a = pitch * Math.PI / 180, b = yaw * Math.PI / 180, f = [Math.sin(b) * Math.cos(a), Math.cos(b) * Math.cos(a), Math.sin(a)], r = [Math.cos(b), -Math.sin(b), 0], u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const view = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1], y = 1 / Math.tan(fov * Math.PI / 360), near = 0.03, clip = mul([y * H / W, 0, 0, 0, 0, y, 0, 0, 0, 0, 0, -1, 0, 0, near, 0], view);
    const l = Math.hypot(...sun), s = [...sun.map((x) => x / l), strength], e = device.createCommandEncoder(), pass = e.beginRenderPass({ colorAttachments: [{ view: many.createView(), resolveTarget: screen.createView(), clearValue: [0.72, 0.80, 0.90, 1], loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    pass.setBindGroup(1, seen); let drawn = 0; const span = 22, cx = Math.floor(eye[0] / TILE), cy = Math.floor(eye[1] / TILE);
    for (let y0 = cy - 3; y0 < cy + span; y0++) for (let x0 = cx - 14; x0 <= cx + 14; x0++) {
      const k = shingleBed(x0, y0), mx = Math.max(Math.abs((x0 + 0.5) * TILE - eye[0]) - TILE / 2, 0), my = Math.max(Math.abs((y0 + 0.5) * TILE - eye[1]) - TILE / 2, 0), away = Math.hypot(mx, my, eye[2]);
      if (((x0 + 0.5) * TILE - eye[0]) * f[0] + ((y0 + 0.5) * TILE - eye[1]) * f[1] < -2.5 * TILE) continue;
      for (const q of [k, 2]) {
        pass.setBindGroup(0, lists[q], [put(clip, [...eye, 1], s, [x0 * TILE, y0 * TILE, q, k], [edge, wet, away > mesh ? 0 : 1, plane])]);
        if (q === k) { pass.setPipeline(flat); pass.draw(4); }
        if (away > mesh || q !== k && away > 9) continue;
        const g = domes[away < 2.2 ? 2 : away < 6 ? 1 : 0]; pass.setPipeline(stonesDrawn); pass.setVertexBuffer(0, g.vertex); pass.setIndexBuffer(g.index, 'uint16'); pass.drawIndexed(g.count, beds[q].many); drawn += beds[q].many;
      }
    }
    pass.end(); const back = device.createBuffer({ size: W * 4 * H, usage: 1 | 8 }); e.copyTextureToBuffer({ texture: screen }, { buffer: back, bytesPerRow: W * 4 }, [W, H]); send(); device.queue.submit([e.finish()]);
    await back.mapAsync(1); const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(back.getMappedRange().slice(0)), W, H), 0, 0); back.destroy(); return canvas.toDataURL('image/png');
  };
  if (which === 'bake') {
    const half = (h) => { const e = h >> 10 & 31, f = h & 1023; return (h & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : f * 2 ** -24); }, table = Float32Array.from({ length: 65536 }, (_, i) => half(i)), N = PICTURE / 2, shots = [];
    const read = async (t, k) => {
      const b = device.createBuffer({ size: N * N * 8, usage: 1 | 8 }), e = device.createCommandEncoder(); e.copyTextureToBuffer({ texture: t, mipLevel: 1, origin: [0, 0, k] }, { buffer: b, bytesPerRow: N * 8 }, [N, N, 1]); device.queue.submit([e.finish()]);
      await b.mapAsync(1); const v = new Uint16Array(b.getMappedRange().slice(0)); b.destroy(); return Float32Array.from(v, (h) => table[h]);
    };
    const save = async (data, quality) => { const c = new OffscreenCanvas(N, N); c.getContext('2d').putImageData(new ImageData(data, N, N), 0, 0); const b = await c.convertToBlob({ type: 'image/webp', quality }); return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); };
    for (let k = 0; k < beds.length; k++) {
      const c = await read(colours, k), f = await read(facings, k), rgb = new Uint8ClampedArray(N * N * 4), nrm = new Uint8ClampedArray(N * N * 4), hao = new Uint8ClampedArray(N * N * 4), step = TILE / N, mean = [0, 0, 0], wrap = N - 1; let open = 0;
      const srgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055), ways = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4, z = c[i + 3]; let sky = 0;
        // how much of the sky is left between the stones round about
        for (const [dx, dy] of ways) { let steep = 0; for (let t = 1.5; t < 60; t *= 1.55) { const j = (((y + Math.round(dy * t)) & wrap) * N + ((x + Math.round(dx * t)) & wrap)) * 4; steep = Math.max(steep, (c[j + 3] - z) / (t * step)); } sky += 1 / (1 + steep * steep); }
        sky /= ways.length; open += sky;
        for (let q = 0; q < 3; q++) { rgb[i + q] = srgb(c[i + q]); mean[q] += c[i + q] * sky; }
        nrm[i] = 127.5 + 127.5 * f[i]; nrm[i + 1] = 127.5 - 127.5 * f[i + 1]; nrm[i + 2] = 255 * sky; hao[i] = 255 * (z - extra.LOW) / (extra.HIGH - extra.LOW); hao[i + 1] = 255 * Math.sqrt(f[i + 3] / extra.WIDEST); hao[i + 2] = hao[i];
        rgb[i + 3] = nrm[i + 3] = hao[i + 3] = 255;
      }
      console.log('bed ' + k + ' mean ' + mean.map((v) => (v / open).toFixed(3)) + ' open ' + (open / N / N).toFixed(3));
      shots.push([k + '_color', await save(rgb, 0.86)], [k + '_nrm', await save(nrm, 0.90)], [k + '_hao', await save(hao, 0.92)]);
    }
    return shots;
  }
  const all = {
    above: { eye: [1.2, 0.2, 1.15], pitch: -62 },
    stand: { eye: [1.2, 0, 1.7], pitch: -24 },
    wet: { eye: [1.2, 0, 1.7], pitch: -24, edge: 1.6, sun: [0.35, 0.75, 0.5] },
    low: { eye: [1.2, 0, 0.55], pitch: -14, edge: 1.0, sun: [0.35, 0.75, 0.42] },
    near: { eye: [1.2, 0.2, 0.42], pitch: -48, edge: 0.55, sun: [-0.7, 0.3, 0.55] },
    flat: { eye: [1.2, 0, 1.7], pitch: -24, mesh: 0 },
    // against the light, at the water's edge
    against: { eye: [1.2, 0, 0.8], pitch: -16, edge: 1.7, wet: 0.09, sun: [0.12, 0.88, 0.42] },
  };
  const shots = []; for (const [name, view] of Object.entries(all)) if (!which || which.split(',').includes(name)) shots.push([name, await shot(view)]);
  return shots;
}, { beds, TILE, which, extra: code });
for (const [name, url] of shots) writeFileSync(which === 'bake' ? `${out}/${name.replace(/^\d/, (k) => SHINGLE_BEDS[k])}.webp` : `${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
if (which === 'bake') writeFileSync(`${out}/stones.bin`, Buffer.from(file.buffer, file.byteOffset, file.byteLength));
console.log(shots.map(([n]) => n).join(' '), wrong ? wrong + ' errors' : 'clean');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]); server.close(); process.exit(0);
