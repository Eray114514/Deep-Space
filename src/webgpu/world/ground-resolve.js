// A full-viewport pass costs more than a narrow strip at the horizon.
// The tile origins and the eye share the same rebased world coordinates.
export function distantView(tiles, camera) {
  const eye = camera.matrixWorld.elements;
  for (const tile of tiles) {
    const p = tile.matrixWorld.elements;
    const dx = p[12] - eye[12], dy = p[13] - eye[13], dz = p[14] - eye[14];
    const distance = tile.material.userData.wgslWorld.distantLand;
    if (dx * dx + dy * dy + dz * dz < distance * distance) return false;
  }
  return true;
}

// Tiny distant triangles share very few helper lanes. Rasterize the visible
// samples first so a single quad runs the original material for four pixels.
export function groundResolveWGSL(location, motion, output) {
  return `
struct GroundHit { @location(0) site: vec4u, @location(1) detail: vec4u, }
@fragment fn markSite(in: VOut, @location(${location}) prior: vec4f) -> GroundHit {
  ${motion}
  // Keep the undisplaced position: woods can lift the drawn vertex by metres.
  let p = bitcast<vec4u>(vec4f(in.vLocalPos, in.vSurfaceHeight));
  let n = normalize(in.vLocalNrm);
  let face = n.xy / max(0.0001, dot(abs(n), vec3f(1.0)));
  let oct = select((1.0 - abs(face.yx)) * select(vec2f(1), vec2f(-1), face < vec2f(0)), face, n.z >= 0.0);
  return GroundHit(p, vec4u(bitcast<u32>(in.position.z), pack2x16float(clamp(motion, vec2f(-2), vec2f(2))),
    pack4x8unorm(in.vExtra), pack4x8unorm(vec4f(0.5 + 0.5 * oct, in.vMat.xz))));
}

@group(3) @binding(0) var groundHits: texture_2d_array<u32>;
@vertex fn groundPanel(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
  return vec4f(f32((n << 1u) & 2u) * 2.0 - 1.0, f32(n & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
@fragment fn visibleSite(@builtin(position) screen: vec4f) -> TemporalPixel {
  let id = vec2i(screen.xy);
  var sourcePixel = id;
  var info = textureLoad(groundHits, id, 1, 0);
  let miss = info.x == 0u;
  // Extend the winning plane into uncovered helper lanes at silhouettes.
  if (miss) {
    for (var k = 1; k <= 3; k++) {
      sourcePixel = id ^ vec2i(k & 1, k >> 1);
      info = textureLoad(groundHits, sourcePixel, 1, 0);
      if (info.x != 0u) { break; }
    }
    if (info.x == 0u) { info.x = bitcast<u32>(1.0); }
  }
  var site = bitcast<vec4f>(textureLoad(groundHits, sourcePixel, 0, 0));
  let depth = bitcast<f32>(info.x);
  let motion = unpack2x16float(info.y);
  let nm = unpack4x8unorm(info.w);
  let oct = 2.0 * nm.xy - 1.0;
  let z = 1.0 - abs(oct.x) - abs(oct.y);
  let n = normalize(vec3f(oct - select(vec2f(-1), vec2f(1), oct >= vec2f(0)) * max(0.0, -z), z));
  let proj = CameraPairData.current.projectionMatrix;
  let scale = vec2f(proj[0].x, proj[1].y);
  let pixel = vec2f(2, -2) / CameraPairData.current.viewport.zw;
  let ndc = screen.xy * pixel + vec2f(-1, 1);
  let along = proj[3].z / max(depth + proj[2].z, 1e-18);
  var eye = vec3f(-(ndc + proj[2].xy) / scale, 1.0) * along;
  let local = MaterialPairData.current.uTerrainViewToLocal;
  if (miss) {
    let origin = eye + vec3f(vec2f(id - sourcePixel) * pixel / scale, 0.0) * along;
    let viewNormal = n * local;
    let denom = dot(eye, viewNormal);
    if (abs(denom) > 0.08 * along) { eye *= dot(origin, viewNormal) / denom; }
    site = vec4f(site.xyz + local * (origin - eye), site.w);
  }
  var in: VOut;
  in.position = vec4f(screen.xy, depth, 1.0 / along);
  in.vSurfaceHeight = site.w;
  in.vLocalPos = site.xyz;
  in.vViewPosition = eye;
  in.vLocalNrm = n;
  in.vNormal = n * local;
  in.vMat = vec3f(nm.z, 0, nm.w);
  in.vExtra = unpack4x8unorm(info.z);
  let c = fsrShade(in, true);
  if (miss) { discard; }
  ${output}
}`;
}

// Only the first material in a view can own the scratch images. Other
// planets and any variant still compiling use their ordinary tile draws.
export function groundResolve(world, variants, pipeline) {
  if (variants.resolve !== undefined) return variants.resolve;
  const { device } = world, { fragment, depthStencil } = variants.source;
  const layout = world.groundHitLayout ??= device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'uint', viewDimension: '2d-array' } },
  ] });
  const bindGroupLayouts = [0, 1, 2].map(i => pipeline.getBindGroupLayout(i));
  const module = fragment.module;
  const mark = device.createRenderPipelineAsync({
    ...variants.source, label: 'Ground samples',
    fragment: { module, entryPoint: 'markSite', targets: [{ format: 'rgba32uint' }, { format: 'rgba32uint' }] },
    depthStencil: { ...depthStencil, depthCompare: 'equal', depthWriteEnabled: false },
  });
  const read = device.createRenderPipelineAsync({
    label: 'Land material', layout: device.createPipelineLayout({ bindGroupLayouts: [...bindGroupLayouts, layout] }),
    vertex: { module, entryPoint: 'groundPanel' },
    fragment: { ...fragment, entryPoint: 'visibleSite', constants: { ...fragment.constants, distantLand: 1 } },
    // Reversed depth rejects sky before the full material runs.
    depthStencil: { ...depthStencil, depthCompare: 'less', depthWriteEnabled: false },
  });
  variants.resolve = null;
  Promise.all([mark, read]).then(
    ([mark, read]) => { variants.resolve = { mark, read }; },
    error => console.warn('Ground resolve unavailable', error),
  );
  return null;
}

export function groundHits(world, { width, height }) {
  const prior = world.groundHits;
  if (prior && prior.width === width && prior.height === height) return prior;
  prior?.texture.destroy();
  const texture = world.device.createTexture({
    label: 'Visible ground', size: [width, height, 2], format: 'rgba32uint',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const attachments = [0, 1].map(baseArrayLayer => ({
    view: texture.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }),
    loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0],
  }));
  const group = world.device.createBindGroup({ layout: world.groundHitLayout,
    entries: [{ binding: 0, resource: texture.createView({ dimension: '2d-array' }) }] });
  return world.groundHits = { texture, attachments, group, width, height };
}
