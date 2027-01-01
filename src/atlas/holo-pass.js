// Draws the wrist's hologram into the finished picture: after it has been brought
// to the screen's size, so that small letters stay sharp, and ahead of the glow of
// the lens, which it takes part in. What to draw is a HoloScene (holo-scene.js).
import { farWGSL, globeWGSL, quadWGSL, spreadWGSL, veilWGSL } from './holo-wgsl.js';

const FLOATS = 80, QUAD = 20, MOST = 340;
const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };

const halfOf = new Float32Array(1), bitsOf = new Uint32Array(halfOf.buffer);
export function toHalf(v) {
  halfOf[0] = v; const x = bitsOf[0], sign = x >>> 16 & 0x8000, e = (x >>> 23 & 255) - 112;
  return e <= 0 ? sign : e >= 31 ? sign | 0x7bff : sign | e << 10 | x >>> 13 & 0x3ff;
}

export class HoloPass {
  constructor(device, format = 'rgba16float') {
    this.device = device; this.format = format;
    this.numbers = new Float32Array(FLOATS); this.quads = new Float32Array(QUAD * MOST);
    this.maps = { serial: -1, sheet: -1 }; this.inkSerial = -1;
  }

  #describe() {
    const { device, format } = this, make = (label, code, topology) => {
      const module = device.createShaderModule({ label, code });
      return { label, layout: 'auto', vertex: { module, entryPoint: 'vs' }, primitive: { topology },
        fragment: { module, entryPoint: 'fs', targets: [{ format, blend: over }] } };
    };
    const soft = (label, code, entryPoint = 'fs') => { const d = make(label, code, 'triangle-list'); d.fragment = { module: d.vertex.module, entryPoint, targets: [{ format: 'rgba16float' }] }; return d; };
    return [make('hologram globe', globeWGSL, 'triangle-list'), make('hologram plates', quadWGSL, 'triangle-strip'), make('hologram veil', veilWGSL, 'triangle-list'),
      soft('hologram far', farWGSL), soft('hologram spread', spreadWGSL, 'down'), soft('hologram gather', spreadWGSL, 'up')];
  }

  #common() {
    if (this.buffer) return;
    const { device } = this;
    this.buffer = device.createBuffer({ label: 'hologram', size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.quadBuffer = device.createBuffer({ label: 'hologram plates', size: this.quads.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.#cube(1); this.#sheet(1);
    this.ink = this.#texture('hologram ink', 1, 1, 'rgba8unorm');
  }

  /** Compile ahead, so that raising the arm for the first time waits for nothing. */
  async prewarm() {
    this.#common();
    const made = await Promise.all(this.#describe().map((d) => this.device.createRenderPipelineAsync(d)));
    if (!this.globe) this.#set(made);
  }

  #set([globe, plate, veil, far, down, up]) { Object.assign(this, { globe, plate, veil, far, down, up }); }

  // The world out of focus, in a quarter of the picture's size and less
  #soften(encoder, target, shared) {
    const { device } = this, w = Math.ceil(target.width / 4), h = Math.ceil(target.height / 4);
    if (this.soft?.w !== w || this.soft.h !== h) {
      this.soft?.all.forEach((t) => t.destroy());
      const all = [1, 2, 4, 2, 1].map((k) => device.createTexture({ label: 'hologram far', size: [Math.max(1, Math.ceil(w / k)), Math.max(1, Math.ceil(h / k))], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT }));
      this.soft = { w, h, all, steps: [this.down, this.down, this.up, this.up].map((pipeline, i) => ({ pipeline, to: all[i + 1].createView(), group: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: all[i].createView() }, { binding: 1, resource: this.sampler }] }) })) };
    }
    const { all, steps } = this.soft, draw = (pipeline, group, view) => {
      const pass = encoder.beginRenderPass({ label: 'hologram far', colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] }); pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
    };
    draw(this.far, device.createBindGroup({ layout: this.far.getBindGroupLayout(0), entries: [...shared, { binding: 3, resource: target.createView() }] }), all[0].createView());
    for (const { pipeline, group, to } of steps) draw(pipeline, group, to);
    return device.createBindGroup({ layout: this.veil.getBindGroupLayout(0), entries: [...shared, { binding: 3, resource: all[0].createView() }, { binding: 4, resource: all[4].createView() }] });
  }

  #texture(label, n, layers, format) {
    return this.device.createTexture({ label, size: [n, n, layers], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  }

  #cube(n) {
    if (this.cube?.n === n) return;
    this.cube?.height.destroy(); this.cube?.colour.destroy();
    this.cube = { n, height: this.#texture('hologram heights', n, 6, 'r16float'), colour: this.#texture('hologram colours', n, 6, 'rgba8unorm-srgb') };
    this.groups = null;
  }

  #sheet(n) {
    if (this.fine?.n === n) return;
    this.fine?.height.destroy(); this.fine?.colour.destroy();
    this.fine = { n, height: this.#texture('hologram sheet heights', n, 1, 'r16float'), colour: this.#texture('hologram sheet colours', n, 1, 'rgba8unorm-srgb') };
    this.groups = null;
  }

  #fill(to, layer, { n, height, colour }) {
    const { queue } = this.device, wide = Math.ceil(n * 2 / 256) * 128, half = new Uint16Array(wide * n);
    const own = typeof Float16Array === 'function' ? new Float16Array(half.buffer) : null;   // the browser's own are quicker by far
    for (let j = 0; j < n; j++) if (own) own.set(height.subarray(j * n, (j + 1) * n), j * wide); else for (let i = 0; i < n; i++) half[j * wide + i] = toHalf(height[j * n + i]);
    queue.writeTexture({ texture: to.height, origin: [0, 0, layer] }, half, { bytesPerRow: wide * 2 }, [n, n]);
    queue.writeTexture({ texture: to.colour, origin: [0, 0, layer] }, colour, { bytesPerRow: n * 4 }, [n, n]);
  }

  // What has come from the map's thread, or been drawn anew, since the last picture
  #take({ chart, sheet, ink, inkSerial, fresh }) {
    if (chart?.faces && this.maps.serial !== chart.serial) {
      this.#cube(chart.n); chart.faces.forEach((face, i) => this.#fill(this.cube, i, face)); this.maps.serial = chart.serial;
    }
    if (sheet && this.maps.sheet !== sheet.stamp) { this.#sheet(sheet.n); this.#fill(this.fine, 0, sheet); this.maps.sheet = sheet.stamp; }
    if (ink && this.inkSerial !== inkSerial) {
      if (this.ink.width !== ink.width || this.ink.height !== ink.height) {
        this.ink.destroy(); this.groups = null; this.inkSerial = -1;
        this.ink = this.device.createTexture({ label: 'hologram ink', size: [ink.width, ink.height], format: 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      }
      // only the pieces drawn anew
      for (const [x, y, w, h] of this.inkSerial < 0 ? [[0, 0, ink.width, ink.height]] : fresh) {
        this.device.queue.copyExternalImageToTexture({ source: ink, origin: [x, y] }, { texture: this.ink, origin: [x, y], premultipliedAlpha: true }, [w, h]);
      }
      this.inkSerial = inkSerial; fresh.length = 0;
    }
  }

  /** What the next picture would have to wait for: the writing and the maps. */
  ahead(scene) { this.#common(); this.#take(scene); }

  /** target, depth, near: GPUTextures. scene: HoloScene, already laid out for this view. */
  render(target, depth, scene, near = depth) {
    const { device } = this;
    this.#common();
    if (!this.globe) this.#set(this.#describe().map((d) => device.createRenderPipeline(d)));
    this.#take(scene);
    const count = Math.min(MOST, scene.count);
    scene.write(this.numbers, target.width, target.height);
    device.queue.writeBuffer(this.buffer, 0, this.numbers);
    if (count) device.queue.writeBuffer(this.quadBuffer, 0, scene.quads, 0, count * QUAD);
    const shared = [{ binding: 0, resource: { buffer: this.buffer } }, { binding: 1, resource: depth.createView({ aspect: 'depth-only' }) }, { binding: 2, resource: this.sampler }, { binding: 7, resource: near.createView({ aspect: 'depth-only' }) }];
    if (!this.groups || this.depth !== depth || this.near !== near) {
      this.depth = depth; this.near = near;
      this.groups = [
        device.createBindGroup({ layout: this.globe.getBindGroupLayout(0), entries: [...shared, { binding: 3, resource: this.cube.height.createView({ dimension: 'cube' }) },
          { binding: 4, resource: this.cube.colour.createView({ dimension: 'cube' }) }, { binding: 5, resource: this.fine.height.createView({ dimension: '2d' }) }, { binding: 6, resource: this.fine.colour.createView({ dimension: '2d' }) }] }),
        device.createBindGroup({ layout: this.plate.getBindGroupLayout(0), entries: [...shared, { binding: 3, resource: { buffer: this.quadBuffer } }, { binding: 4, resource: this.ink.createView() }] }),
      ];
    }
    const encoder = device.createCommandEncoder({ label: 'hologram' });
    const veil = scene.veil.amount > 0.004 ? this.#soften(encoder, target, shared) : null;
    const pass = encoder.beginRenderPass({ label: 'hologram', colorAttachments: [{ view: target.createView(), loadOp: 'load', storeOp: 'store' }] });
    const { under, box } = scene;       // plates behind the globe, and what of the picture it may touch
    if (veil) { pass.setPipeline(this.veil); pass.setBindGroup(0, veil); pass.draw(3); }
    if (under) { pass.setPipeline(this.plate); pass.setBindGroup(0, this.groups[1]); pass.draw(4, under); }
    if (box && scene.chart?.faces) {
      pass.setScissorRect(...box); pass.setPipeline(this.globe); pass.setBindGroup(0, this.groups[0]); pass.draw(3); pass.setScissorRect(0, 0, target.width, target.height);
    }
    if (count > under) { pass.setPipeline(this.plate); pass.setBindGroup(0, this.groups[1]); pass.draw(4, count - under, 0, under); }
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  dispose() {
    for (const t of [this.cube?.height, this.cube?.colour, this.fine?.height, this.fine?.colour, this.ink, this.buffer, this.quadBuffer]) t?.destroy();
    this.soft?.all.forEach((t) => t.destroy()); this.soft = null;
    this.cube = this.fine = this.ink = this.buffer = null;
  }
}
