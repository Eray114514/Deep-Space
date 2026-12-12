// The simulation publishes planet-local vegetation. Bind its original float32
// streams directly, including tree random/reveal and linear scatter colours.
import { VegetationVisibility } from './vegetation-visibility.js';

export class VegetationDraws {
  constructor(device) {
    this.device = device;
    this.meshes = new WeakMap();
    this.sources = new WeakSet();
    this.disposals = new Set();
  }

  register(mesh) {
    if (this.meshes.has(mesh)) return;
    const args = this.device.createBuffer({ label: mesh.name + ' indirect', size: 20,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const draw = { args, words: new Uint32Array(5) };
    for (const attr of [mesh.instanceMatrix, mesh.instanceColor, mesh.geometry.attributes.aRand, mesh.geometry.attributes.aBorn]) {
      if (attr) this.sources.add(attr);
    }
    this.meshes.set(mesh, draw);
    const dispose = () => {
      this.disposals.delete(dispose);
      this.visibility?.release(draw);
      args.destroy();
      this.meshes.delete(mesh);
      mesh.removeEventListener('dispose', dispose);
    };
    mesh.addEventListener('dispose', dispose);
    this.disposals.add(dispose);
  }

  dispose() {
    for (const release of this.disposals) release();
    this.visibility?.dispose();
  }

  visibilityPass() {
    return this.visibility ??= new VegetationVisibility(this.device,
      new URLSearchParams(globalThis.location?.search).get('vegdebug') === '1');
  }

  prewarm() {
    // Compile both the CPU-stream and GPU-placement variants. Actual field
    // buffers, depth pyramids and draw arguments remain lazy.
    this.visibilityPass().placement();
  }

  prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow) {
    this.visibilityPass().prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow);
  }

  get counts() { return this.visibility?.counts; }

  draw(pass, mesh) {
    const { args } = this.meshes.get(mesh);
    if (mesh.geometry.index) pass.drawIndexedIndirect(args, 0);
    else pass.drawIndirect(args, 0);
  }
}
