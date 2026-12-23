// The passes that make the cloud volumes and charts, on the bare device.
function checked(module, label) {
  return async () => {
    const { messages } = await module.getCompilationInfo();
    for (const m of messages) {
      if (m.type === 'error') throw new Error(`${label}:${m.lineNum} ${m.message}`);
    }
  };
}

export function kernel(device, label, code) {
  const module = device.createShaderModule({ label, code });
  return {
    pipeline: device.createComputePipeline({ label, layout: 'auto', compute: { module, entryPoint: 'main' } }),
    checkCompilation: checked(module, label),
  };
}

// A fragment shader that fills a part of a texture. Unlike a kernel it can write
// formats of two channels.
export function printer(device, label, code, format) {
  const module = device.createShaderModule({ label, code });
  return {
    pipeline: device.createRenderPipeline({
      label, layout: 'auto', vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    }),
    checkCompilation: checked(module, label),
  };
}

// uniforms: a buffer, or a part of one, at binding 0. The others follow from 1 on.
function bind(device, pass, uniforms, bindings, output, label) {
  const entries = uniforms ? [{ binding: 0, resource: uniforms.buffer ? uniforms : { buffer: uniforms } }] : [];
  bindings.forEach((resource, i) => { if (resource) entries.push({ binding: i + 1, resource }); });
  if (output) entries.push({ binding: 10, resource: output });
  return device.createBindGroup({ layout: pass.pipeline.getBindGroupLayout(0), entries, label });
}

export function dispatch(device, encoder, pass, uniforms, bindings, output, label, groups) {
  const run = encoder.beginComputePass({ label });
  run.setPipeline(pass.pipeline);
  run.setBindGroup(0, bind(device, pass, uniforms, bindings, output, label));
  run.dispatchWorkgroups(...groups);
  run.end();
}

// rects: [x, y, width, height] of what is to be filled.
export function print(device, encoder, pass, uniforms, bindings, view, label, rects) {
  const run = encoder.beginRenderPass({ label, colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }] });
  run.setPipeline(pass.pipeline);
  run.setBindGroup(0, bind(device, pass, uniforms, bindings, null, label));
  for (const rect of rects) {
    run.setScissorRect(...rect);
    run.draw(3);
  }
  run.end();
}
