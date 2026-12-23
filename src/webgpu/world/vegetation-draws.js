// The simulation publishes planet-local vegetation. Bind its original float32
// streams directly, including tree random/reveal and linear scatter colours.
import { VegetationVisibility } from './vegetation-visibility.js';
import { LeafSprigs } from './leaf-sprigs.js';

export class VegetationDraws {
  constructor(device) {
    this.device = device;
    this.meshes = new WeakMap();
    this.sources = new WeakSet();
    this.disposals = new Set();
    this.leaves = new LeafSprigs(device);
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
    this.leaves.attach(mesh);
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

  // A mesh whose plants are not in view yet, but will be before long.
  reserve(mesh) {
    this.register(mesh);
    this.visibilityPass().reserve(mesh, this.meshes.get(mesh));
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
    // real leaves are chosen from the plants this view has just found visible
    const plants = this.leaves.take(items, projection, shadow), visibility = this.visibilityPass();
    visibility.prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow);
    if (plants?.length) this.leaves.choose(world, encoder, items, plants, camera, projection, viewport,
      depth && camera.reversedDepth ? visibility.depth.view : null, temporal, shadow);
  }

  get counts() { return this.visibility?.counts; }

  draw(pass, mesh) {
    const { args } = this.meshes.get(mesh);
    if (mesh.geometry.index) pass.drawIndexedIndirect(args, 0);
    else pass.drawIndirect(args, 0);
  }
}
