// What comes out of nowhere between two frames of a flight, to the pixel.
//
// The frame before is carried over to where the camera is now, by the depth of
// the scene; whatever the picture then shows that was not within a pixel of its
// place before has just appeared. Counted by blocks of the picture and by how
// far off it stands. Clouds and water move on their own: the sky is left out.
//
// It also measures whether what grows far off stands up from the ground: the
// share of pixels whose height differs from both neighbours' by metres. A
// painted wood has none of it, however good its colours.
export const BLOCK = 20, FAR = [0, 500, 1000, 2000, 4000, 8000, 16000, 30000], LEAST = 9;

/** Installs LOOK.watch in the page: begin(), frame(shot, eye, quat, up), end(). */
export async function installPops(page) {
  await page.evaluate(({ BLOCK, FAR, LEAST }) => {
    const L = window.LOOK, bands = FAR.length;
    const code = (w, h) => /* wgsl */`
struct View { unproject: mat4x4f, project: mat4x4f, back: mat4x4f, up: vec4f, size: vec4f }
@group(0) @binding(0) var<uniform> u: View;
@group(0) @binding(1) var now: texture_2d<f32>;
@group(0) @binding(2) var was: texture_2d<f32>;
@group(0) @binding(3) var depth: texture_depth_2d;
@group(0) @binding(4) var<storage, read_write> sums: array<atomic<u32>>;
fn at(p: vec2i) -> vec3f { let d = vec2f(textureDimensions(depth)); let uv = (vec2f(p) + 0.5) / u.size.xy;
  let z = textureLoad(depth, vec2i(uv * d), 0); let q = u.unproject * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, max(z, 1e-12), 1.0); return select(q.xyz / q.w, vec3f(0.0), z <= 0.0); }
fn luma(t: texture_2d<f32>, p: vec2i) -> f32 { return dot(textureLoad(t, clamp(p, vec2i(0), vec2i(u.size.xy) - 1), 0).rgb, vec3f(0.3, 0.55, 0.15)) * 255.0; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy); if (any(p >= vec2i(u.size.xy))) { return; }
  let c = at(p); if (c.z == 0.0) { return; }
  let off = length(c); var band = 0u; ${FAR.map((d, i) => `if (off >= ${d}.0) { band = ${i}u; }`).join(' ')}
  atomicAdd(&sums[band * 4u], 1u);
  // height over the ones beside it, by the second difference, so that a slope counts for nothing
  if (p.x > 2 && p.x < i32(u.size.x) - 3) {
    let a = at(p - vec2i(2, 0)); let b = at(p + vec2i(2, 0));
    if (a.z != 0.0 && b.z != 0.0 && abs(dot(a + b - 2.0 * c, u.up.xyz)) > 3.0) { atomicAdd(&sums[band * 4u + 1u], 1u); }
  }
  if (u.size.z < 0.5) { return; }
  let q = u.back * vec4f(c, 1.0); let s = u.project * vec4f(q.xyz, 1.0); if (s.w <= 0.0) { return; }
  let from_ = vec2f(s.x / s.w * 0.5 + 0.5, 0.5 - s.y / s.w * 0.5) * u.size.xy - 0.5; if (any(from_ < vec2f(1.0)) || any(from_ > u.size.xy - 2.0)) { return; }
  let base = vec2i(floor(from_)); var lo = 1e9; var hi = -1e9;
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) { let v = luma(was, base + vec2i(x, y)); lo = min(lo, v); hi = max(hi, v); } }
  let v = luma(now, p); let over = max(v - hi, lo - v); if (over <= ${LEAST}.0) { return; }
  atomicAdd(&sums[band * 4u + 2u], 1u); atomicAdd(&sums[band * 4u + 3u], u32(over));
  atomicAdd(&sums[${bands * 4}u + u32(p.y / ${BLOCK}) * ${Math.ceil(w / BLOCK)}u + u32(p.x / ${BLOCK})], 1u);
}`;
    L.watch = {
      begin() {
        const { renderer } = NMS._internals, canvas = renderer.domElement, device = renderer.backend.device, w = canvas.width, h = canvas.height;
        const words = bands * 4 + Math.ceil(w / BLOCK) * Math.ceil(h / BLOCK), tex = () => device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
        const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: code(w, h) }), entryPoint: 'main' } });
        Object.assign(this, { device, w, h, words, pipeline, tex: [tex(), tex()], k: 0, out: [], waits: [], last: null,
          view: device.createBuffer({ size: 224, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), sums: device.createBuffer({ size: words * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }) });
      },
      // shot: the picture; eye, quat: where the camera stood for it; up: away from the ground there
      frame(shot, eye, quat, up) {
        const { device, w, h } = this, M = NMS._THREE.Matrix4, camera = NMS._pipeline.camera, depth = NMS._pipeline.world.gpuTexture(NMS._pipeline.sceneTarget.depthTexture);
        const now = this.tex[this.k & 1], was = this.tex[this.k + 1 & 1], index = this.k++, turn = new M().makeRotationFromQuaternion(quat), back = turn.clone();
        device.queue.copyExternalImageToTexture({ source: shot }, { texture: now }, [w, h]);
        if (this.last) { back.setPosition(eye.clone().sub(this.last.eye)); back.premultiply(new M().makeRotationFromQuaternion(this.last.quat).transpose()); }
        const level = up.clone().applyQuaternion(quat.clone().invert()), data = new Float32Array(56);
        camera.projectionMatrixInverse.toArray(data, 0); camera.projectionMatrix.toArray(data, 16); back.toArray(data, 32); data.set([level.x, level.y, level.z, 0, w, h, this.last ? 1 : 0, 0], 48);
        device.queue.writeBuffer(this.view, 0, data); this.last = { eye: eye.clone(), quat: quat.clone() };
        const read = device.createBuffer({ size: this.words * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), encoder = device.createCommandEncoder(); encoder.clearBuffer(this.sums);
        const pass = encoder.beginComputePass(); pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.view } }, { binding: 1, resource: now.createView() }, { binding: 2, resource: was.createView() },
          { binding: 3, resource: depth.createView({ aspect: 'depth-only' }) }, { binding: 4, resource: { buffer: this.sums } }] }));
        pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end(); encoder.copyBufferToBuffer(this.sums, 0, read, 0, this.words * 4); device.queue.submit([encoder.finish()]);
        this.waits.push(read.mapAsync(GPUMapMode.READ).then(() => { this.out[index] = new Uint32Array(read.getMappedRange().slice(0)); read.destroy(); }));
      },
      async end() { await Promise.all(this.waits); for (const t of this.tex) t.destroy(); this.view.destroy(); this.sums.destroy(); return { w: this.w, h: this.h, frames: this.out }; },
    };
  }, { BLOCK, FAR, LEAST });
}

/** Frames in which blocks of the picture gained far more than around them. */
export function findPops(frames, w, h, { factor = 4, least = 24 } = {}) {
  const head = FAR.length * 4, cols = Math.ceil(w / BLOCK), blocks = cols * Math.ceil(h / BLOCK), pops = [];
  for (let k = 2; k < frames.length - 1; k++) {
    let pixels = 0, worst = { pixels: 0 };
    for (let b = 0; b < blocks; b++) {
      const v = frames[k][head + b]; if (v < least) continue;
      const near = []; for (let j = Math.max(1, k - 6); j <= Math.min(frames.length - 1, k + 6); j++) if (j !== k) near.push(frames[j][head + b]);
      near.sort((p, q) => p - q); const over = v - near[near.length >> 1];
      if (over >= least && v > factor * (near[near.length >> 1] + 2)) { pixels += over; if (over > worst.pixels) worst = { pixels: over, x: (b % cols + 0.5) * BLOCK, y: (Math.floor(b / cols) + 0.5) * BLOCK }; }
    }
    if (pixels) pops.push({ frame: k, pixels, worst });
  }
  return pops.sort((a, b) => b.pixels - a.pixels);
}

/** By distance: how much of the picture lies there, stands up, and has just appeared. */
export function byDistance(frames) {
  return FAR.map((from, i) => {
    let all = 0, stands = 0, fresh = 0; frames.forEach((f, k) => { all += f[i * 4]; stands += f[i * 4 + 1]; if (k) fresh += f[i * 4 + 2]; });
    return { from, share: all, relief: all ? +(100 * stands / all).toFixed(1) : 0, fresh: all ? +(1e4 * fresh / all).toFixed(2) : 0 };
  }).map((b, _, a) => ({ ...b, share: +(100 * b.share / a.reduce((s, x) => s + x.share, 0)).toFixed(1) }));
}
