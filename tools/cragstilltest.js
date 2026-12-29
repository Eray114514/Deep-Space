// Bare rock stands still while one walks past it (src/webgpu/world/materials/crag-wgsl.js). A place on the rock that
// one eye is shown, on an edge or down in a joint, is shown at that same place to an eye half a pace on; and when the
// mesh under it comes to be drawn a hand higher and a little steeper, as its tiles grow finer, the joints do not run.
// From far off the same joints are seen as from close by. Runs the ground shader's own code on the graphics card.
//   node tools/cragstilltest.js [--tell]
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const tell = process.argv.includes('--tell');
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
let result;
try {
  const page = await browser.newPage();
  await page.route('**/__crag.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`http://127.0.0.1:${port}/__crag.html`);
  result = await page.evaluate(async () => {
    const { CRAG_WGSL } = await import('/src/webgpu/world/materials/crag-wgsl.js');
    const device = await (await navigator.gpu.requestAdapter()).requestDevice(), errors = []; device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
    // Heights and slopes of a made-up stone wall, that come round: blocks of a hand to a metre with grit on them
    const SIZE = 512, LEVELS = 10, high = new Float32Array(SIZE * SIZE); let state = 7; const roll = () => (state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0) / 4294967296;
    for (const [cells, much] of [[5, 0.5], [13, 0.3], [47, 0.14], [128, 0.06]]) {
      const own = Array.from({ length: cells * cells }, roll), at = (i, j) => own[(j + cells) % cells * cells + (i + cells) % cells], ease = (v) => { const k = Math.min(1, Math.max(0, (v - 0.32) / 0.36)); return k * k * (3 - 2 * k); };
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) { const u = x / SIZE * cells, v = y / SIZE * cells, i = Math.floor(u), j = Math.floor(v), s = ease(u - i), t = ease(v - j); high[y * SIZE + x] += 1.5 * much * ((at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t); }
    }
    const picture = (texels) => {
      const texture = device.createTexture({ size: [SIZE, SIZE, 2], format: 'rgba8unorm', mipLevelCount: LEVELS, usage: 6 });
      for (let level = 0, size = SIZE, now = texels; level < LEVELS; level++, size >>= 1) {
        for (const layer of [0, 1]) device.queue.writeTexture({ texture, mipLevel: level, origin: [0, 0, layer] }, Uint8Array.from(now, (v) => Math.round(255 * Math.min(1, Math.max(0, v)))), { bytesPerRow: size * 4 }, [size, size]);
        const half = size >> 1, next = new Float32Array(half * half * 4); for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) for (let k = 0; k < 4; k++) { const a = (2 * y * size + 2 * x) * 4 + k; next[(y * half + x) * 4 + k] = (now[a] + now[a + 4] + now[a + size * 4] + now[a + size * 4 + 4]) / 4; } now = next;
      }
      return texture.createView({ dimension: '2d-array' });
    };
    { let sum = 0; for (const v of high) sum += v; sum /= high.length; for (let i = 0; i < high.length; i++) high[i] += 0.47 - sum; }
    const colour = new Float32Array(SIZE * SIZE * 4), detail = new Float32Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) { const i = y * SIZE + x, dx = (high[y * SIZE + (x + 1) % SIZE] - high[y * SIZE + (x + SIZE - 1) % SIZE]) * 18, dy = (high[(y + 1) % SIZE * SIZE + x] - high[(y + SIZE - 1) % SIZE * SIZE + x]) * 18, long = Math.hypot(1, dx, dy); colour.set([0.3, 0.3, 0.3, high[i]], i * 4); detail.set([0.5 - 0.5 * dx / long, 0.5 + 0.5 * dy / long, 0.8, 0.9], i * 4); }
    const code = `
struct Ask { eye: vec4f, normal: vec4f, step_: vec4f, normal2: vec4f, look: vec4f } @group(0) @binding(0) var<uniform> A: Ask;
@group(0) @binding(1) var uNearColor: texture_2d_array<f32>; @group(0) @binding(2) var uNearDetail: texture_2d_array<f32>; @group(0) @binding(3) var uNearColorSampler: sampler; @group(0) @binding(4) var<storage, read_write> told: array<vec4f>;
const NEAR_ROCK: i32 = 0; const NEAR_CRAG: i32 = 1; const NEAR_ALPINE: i32 = 0; struct Means { uNearMean: array<vec3f, 2> } const U = Means(array<vec3f, 2>(vec3f(0.3), vec3f(0.3)));
${CRAG_WGSL.replaceAll('uNearDetailSampler', 'uNearColorSampler')}
const PIXEL = 0.00095;
fn place(p: vec3f) -> vec3f { return (p + vec3f(480.0, 480.0, 240.0)) / 2.4; }
fn plane(eye: vec3f, ray: vec3f, n: vec3f, rise: f32) -> vec3f { return eye + ray * ((rise - dot(eye, n)) / min(dot(ray, n), -0.01)); }
fn spotOf(eye: vec3f, p: vec3f, n: vec3f) -> CragSpot {
  var spot: CragSpot; let g = place(p); spot.tile = vec3i(floor(g)); spot.at = g - floor(g); spot.normal = n; let to = eye - p; spot.away = length(to); spot.eye = to / spot.away; spot.sun = normalize(vec3f(0.3, -0.5, 0.7)); spot.filled = 0.0;
  let wide = spot.away * PIXEL; let lean = max(dot(spot.eye, n), 0.02); spot.seen = pow(wide, 0.4) * pow(wide / lean, 0.6);
  let r = normalize(cross(spot.eye, vec3f(0.0, 0.0, 1.0))); let u = cross(r, spot.eye); spot.dx = (r - n * dot(r, n)) * wide / 2.4; spot.dy = (plane(eye, -spot.eye + u * PIXEL, n, dot(p, n)) - p) / 2.4; return spot; }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let k = f32(id.x); let across = vec2f(fract(k * 0.7548776662), fract(k * 0.5698402910)) * 2.0 - 1.0; let eye = A.eye.xyz; let n = A.normal.xyz;
  let f = normalize(A.look.xyz - eye); let r = normalize(cross(f, vec3f(0.0, 0.0, 1.0))); let ray = normalize(f + (r * across.x * 1.4 + cross(r, f) * across.y * 0.8) * A.eye.w); told[2u * id.x] = vec4f(-1.0);
  if (dot(ray, n) > -0.06) { return; }
  let p = plane(eye, ray, n, 0.0); let first = cragMet(spotOf(eye, p, n)); let seat = p + first.sink; let there = seat - n * first.deep; let d = length(there - eye);
  let eye2 = eye + A.step_.xyz; let p2 = plane(eye2, normalize(there - eye2), n, 0.0); let other = cragMet(spotOf(eye2, p2, n)); let off = p2 + other.sink - seat; let e2 = normalize(eye2 - there);
  told[2u * id.x] = vec4f(length(off - e2 * dot(off, e2)) / (d * PIXEL), length(off), d, abs(first.deep));
  // the same places of the rock, asked for as from close by and as from far off
  let g = place(seat); let tile = vec3i(floor(g)); let w = cragWeights(n); let stands = smoothstep(0.12, 0.45, 1.0 - n.z);
  told[2u * id.x + 1u] = vec4f(cragOver(g - floor(g), tile, w, 0.002, 1.4, stands).y, cragOver(g - floor(g), tile, w, 0.03, 4.0, stands).y, 0.0, 0.0);
  // and the rock on a mesh that is drawn a hand higher there
  let g2 = place(seat + n * 0.08); let n2 = A.normal2.xyz; told[2u * id.x + 1u].z = cragOver(g - floor(g), tile, w, 0.01, 2.6, stands).x; told[2u * id.x + 1u].w = cragOver(g2 - floor(g2), vec3i(floor(g2)), cragWeights(n2), 0.01, 2.6, smoothstep(0.12, 0.45, 1.0 - n2.z)).x;
}`;
    const module = device.createShaderModule({ code }); for (const m of (await module.getCompilationInfo()).messages) if (m.type === 'error') errors.push(`${m.lineNum}: ${m.message}`); if (errors.length) return { errors };
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } }), COUNT = 32768, sampler = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }), views = [picture(colour), picture(detail)];
    const out = device.createBuffer({ size: COUNT * 32, usage: 0x84 }), back = device.createBuffer({ size: COUNT * 32, usage: 9 });
    const unit = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); }, runs = [];
    const lean = (degrees, turn) => { const a = degrees * Math.PI / 180; return [Math.sin(a) * Math.cos(turn), Math.sin(a) * Math.sin(turn), Math.cos(a)]; };
    // an eye so far along a slope and out from it, and the way it goes
    for (const [name, degrees, far, by] of [
      ['wall, 3 m', 82, 3, 0.5], ['wall, 12 m', 82, 12, 0.7], ['wall, 40 m', 82, 40, 2], ['steep, 3 m', 55, 3, 0.5], ['slope, 3 m', 34, 3, 0.5], ['slope, 25 m', 34, 25, 1], ['level, 2 m', 6, 2, 0.5], ['level, 15 m', 6, 15, 0.5],
    ]) {
      const n = lean(degrees, 0.7), n2 = lean(degrees + 0.7, 0.7), over = unit([-n[1], n[0], 0]), up = [n[1] * over[2] - n[2] * over[1], n[2] * over[0] - n[0] * over[2], n[0] * over[1] - n[1] * over[0]];
      const stand = degrees > 70 ? 0.8 : Math.max(1.7, 0.12 * far) / far, eye = [0, 1, 2].map((k) => 3 + n[k] * stand * far - over[k] * far * 0.6), look = [0, 1, 2].map((k) => eye[k] - n[k] * stand * far + over[k] * far * 0.6);
      const off = eye[0] * n[0] + eye[1] * n[1] + eye[2] * n[2] - stand * far; for (let k = 0; k < 3; k++) { eye[k] -= n[k] * off; look[k] -= n[k] * off; }   // (the hill goes through the middle of the chart)
      const ask = device.createBuffer({ size: 80, usage: 0x48 }); device.queue.writeBuffer(ask, 0, new Float32Array([...eye, 0.42, ...n, 0, ...over.map((v, k) => v * by * 0.8 + up[k] * by * 0.3), 0, ...n2, 0, ...look, 0]));
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ask } }, { binding: 1, resource: views[0] }, { binding: 2, resource: views[1] }, { binding: 3, resource: sampler }, { binding: 4, resource: { buffer: out } }] });
      const work = device.createCommandEncoder(), pass = work.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(COUNT / 64); pass.end(); work.copyBufferToBuffer(out, 0, back, 0, COUNT * 32); device.queue.submit([work.finish()]);
      await back.mapAsync(1); const got = new Float32Array(back.getMappedRange()).slice(); back.unmap(); const pixels = [], metres = [], deep = [], joint = [[0, 0], [0, 0]]; let rose = 0, spread = 0, many = 0;
      for (let i = 0; i < got.length; i += 8) { if (got[i] < 0) continue; pixels.push(got[i]); metres.push(got[i + 1]); deep.push(got[i + 3]); const inOne = got[i + 4] > 0.5 ? 0 : 1; joint[inOne][0] += got[i + 5]; joint[inOne][1]++; rose += (got[i + 7] - got[i + 6]) ** 2; spread += got[i + 6] ** 2; many++; }
      const at = (list, share) => list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))];
      runs.push({ name, count: pixels.length, half: at(pixels, 0.5), most: at(pixels, 0.95), metres: at(metres, 0.95), relief: at(deep, 0.95), rose: Math.sqrt(rose / many), rough: Math.sqrt(spread / many), inJoints: joint[0][1], near: joint[0][0] / joint[0][1], beside: joint[1][0] / joint[1][1] });
    }
    return { errors, runs };
  });
} finally { await browser.close(); server.close(); }

assert.deepEqual(result.errors, []);
for (const r of result.runs) {
  if (tell) console.log(`${r.name.padEnd(28)} ${r.count} places; off by ${r.half.toFixed(3)} pixels, 95 %: ${r.most.toFixed(3)} pixels, ${(100 * r.metres).toFixed(1)} cm; relief ${(100 * r.relief).toFixed(0)} cm; in joints ${r.inJoints}, seen there from 30 m ${r.near.toFixed(2)}, beside them ${r.beside.toFixed(2)}; on a mesh drawn 8 cm higher ${(100 * r.rose).toFixed(1)} cm off, of ${(100 * r.rough).toFixed(1)}`);
  assert.ok(r.count > 3000, `${r.name}: hardly any rock was looked at`); assert.ok(r.relief > 0.03, `${r.name}: the rock is flat`);
  assert.ok(r.half < 0.05 && r.most < 0.5, `${r.name}: the rock runs, by ${r.most.toFixed(2)} pixels for half a pace`);
  assert.ok(r.rose < 0.6 * r.rough, `${r.name}: the rock is another where its mesh is drawn 8 cm higher`);
}
const all = result.runs.filter((r) => r.inJoints), near = all.reduce((sum, r) => sum + r.near * r.inJoints, 0) / all.reduce((sum, r) => sum + r.inJoints, 0);
assert.ok(all.length > 2 && near > 0.4 && Math.max(...result.runs.map((r) => r.beside)) < 0.05, `the joints seen from far off are others than those close by (${near.toFixed(2)})`);
console.log('bare rock stands still: ok');
