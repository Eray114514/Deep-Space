// The simulation publishes planet-local vegetation. Bind its original float32
// streams directly, including tree random/reveal and linear scatter colours.
export class VegetationDraws {
  constructor(device) {
    this.device = device;
    this.meshes = new WeakMap();
    this.sources = new WeakSet();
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
      args.destroy();
      this.meshes.delete(mesh);
      mesh.removeEventListener('dispose', dispose);
    };
    mesh.addEventListener('dispose', dispose);
  }

  draw(pass, mesh, start, count, instances) {
    const { args, words } = this.meshes.get(mesh);
    if (words[0] !== count || words[1] !== instances || words[2] !== start) {
      words.set([count, instances, start]);
      this.device.queue.writeBuffer(args, 0, words);
    }
    if (mesh.geometry.index) pass.drawIndexedIndirect(args, 0);
    else pass.drawIndirect(args, 0);
  }
}
