// Run in a benchmark page outside timing windows. Replay the colour draws
// against the same prepass depth, transforms, wind, dither and indirect
// buffers. Two clean HDR targets expose even a single missing leaf pixel.
export async function verifyCrownDepth() {
  const world = NMS._internals.nodePipeline.world;
  const { device, depthVariants } = world;
  if (!depthVariants) throw Error('Crown coverage pipelines required');
  const lookup = depthVariants.get;
  const proto = GPUCommandEncoder.prototype;
  const begin = proto.beginRenderPass;
  const alternatives = new Map(), commands = [];
  const images = [];
  let captured = false, draws = 0, read;
  try {
    depthVariants.get = function (key) {
      const pair = lookup.call(this, key);
      if (pair) alternatives.set(pair.shade, key);
      return pair;
    };
    proto.beginRenderPass = function (desc) {
      const pass = begin.call(this, desc);
      if (captured || desc.label !== 'wgsl-world:vegetation' || desc.colorAttachments.length < 2) return pass;
      const encoder = this;
      let shade = false;
      for (const name of ['setPipeline', 'setVertexBuffer', 'setIndexBuffer', 'setBindGroup',
        'drawIndirect', 'drawIndexedIndirect']) {
        const method = pass[name];
        pass[name] = function (...args) {
          if (name === 'setPipeline') shade = alternatives.has(args[0]);
          if (!name.startsWith('draw') || shade) {
            if (name.startsWith('draw')) draws++;
            commands.push([name, args]);
          }
          method.apply(this, args);
        };
      }
      const end = pass.end;
      pass.end = function () {
        end.call(this);
        captured = true;
        const { width, height } = NMS._internals.nodePipeline.post;
        const bytesPerRow = Math.ceil(width * 8 / 256) * 256;
        const size = bytesPerRow * height;
        read = device.createBuffer({ size: size * 2, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        for (let i = 0; i < 2; i++) {
          const texture = device.createTexture({ size: [width, height], format: 'rgba16float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
          images.push(texture);
          const replay = begin.call(encoder, { ...desc, label: 'verify crown depth',
            colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store' },
              ...desc.colorAttachments.slice(1).map(a => ({ ...a, loadOp: 'load' }))] });
          for (const [name, args] of commands) {
            if (i && name === 'setPipeline' && alternatives.has(args[0])) replay.setPipeline(alternatives.get(args[0]));
            else replay[name](...args);
          }
          replay.end();
          encoder.copyTextureToBuffer({ texture }, { buffer: read, bytesPerRow, offset: size * i }, [width, height]);
        }
      };
      return pass;
    };
    const deadline = performance.now() + 5000;
    while (!captured && performance.now() < deadline) await new Promise(requestAnimationFrame);
    if (!draws || !read) throw Error('No crown colour draws to compare');
    await read.mapAsync(GPUMapMode.READ);
    const data = new Uint16Array(read.getMappedRange());
    const half = data.length / 2;
    let covered = 0, changed = 0;
    for (let i = 0; i < half; i += 4) {
      if (data[i + 3]) covered++;
      for (let c = 0; c < 4; c++) {
        if (data[i + c] !== data[half + i + c]) { changed++; break; }
      }
    }
    read.unmap();
    if (!covered || changed) throw Error(JSON.stringify({ covered, changed, draws }));
    return { covered, changed, draws };
  } finally {
    proto.beginRenderPass = begin;
    delete depthVariants.get;
    read?.destroy();
    for (const image of images) image.destroy();
  }
}
