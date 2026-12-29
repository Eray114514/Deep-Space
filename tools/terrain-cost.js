// Playwright probe. Serve instrumentTerrain(source) for wgsl-mesh.js, and
// page.addInitScript(installTerrainProbe) before navigation. Change
// window.terrainCut between samples. Warm the pipelines and bundles after
// each switch. Diagnostic frames may have no colour or a tiny viewport.
export function instrumentTerrain(source) {
  function edit(before, after) {
    if (!source.includes(before)) throw Error('Terrain draw site changed: ' + before);
    source = source.replace(before, after);
  }
  const depth = source.includes('this.groundDepth(own, mesh, camera, desc)')
    ? 'this.groundDepth(own, mesh, camera, desc)' : 'this.depthVariants?.get(own)?.depth';
  // The grid-only depth pipeline drops the surface attributes. Switch to
  // the general layout when a probe needs the full colour vertex inputs.
  const measured = depth.startsWith('this.groundDepth')
    ? '(/^(current|position)(-tiny)?$/.test(window.terrainCut) ? this.depthVariants?.get(own)?.depth : ' + depth + ')'
    : depth;
  edit('const first = ahead ? ' + depth, 'const first = ahead ? window.terrainProbe(' + measured + ', true)');
  edit('const pipeline = desc.distantLand ? this.distantPipeline(own, mesh, camera, desc) : own;',
    'const pipeline = window.terrainProbe(desc.distantLand ? this.distantPipeline(own, mesh, camera, desc) : own, false);');
  edit('if (paired && !ahead) {', `if ((ahead || label === 'ground') && window.terrainCut?.endsWith('-tiny')) {
      pass.setViewport(0, 0, 8, 8, 0, 1);
    }
    if (paired && !ahead) {`);
  return source;
}

export function installTerrainProbe() {
  const sources = new WeakMap(), descriptors = new WeakMap(), variants = new WeakMap();
  const proto = GPUDevice.prototype;
  const shader = proto.createShaderModule, sync = proto.createRenderPipeline, async = proto.createRenderPipelineAsync;
  proto.createShaderModule = function(d) {
    const m = shader.call(this, d);
    if (d.code.includes('fn groundDepth(')) sources.set(m, d.code);
    return m;
  };
  function keep(device, d, pipeline) {
    if (sources.has(d.vertex.module)) descriptors.set(pipeline, { device, d });
    return pipeline;
  }
  proto.createRenderPipeline = function(d) { return keep(this, d, sync.call(this, d)); };
  proto.createRenderPipelineAsync = function(d) { return async.call(this, d).then(p => keep(this, d, p)); };
  window.terrainProbe = (pipeline, depth) => {
    const cut = (window.terrainCut || 'full').replace(/-tiny$/, '');
    if (cut === 'full' || !pipeline) return pipeline;
    if (depth && !['position', 'current', 'simple', 'bare'].includes(cut)) return pipeline;
    let cache = variants.get(pipeline);
    if (!cache) variants.set(pipeline, cache = new Map());
    if (cache.has(cut)) return cache.get(cut);
    const { device, d } = descriptors.get(pipeline);
    let code = sources.get(d.vertex.module);
    const vertex = { ...d.vertex }, fragment = { ...d.fragment };
    const signature = /@vertex fn temporalVertex\((.*?)\) -> TemporalVertex \{ let c = fsrCurrent\((.*?)\);/s.exec(code);
    if (['position', 'current', 'simple', 'bare'].includes(cut)) {
      fragment.entryPoint = 'groundDepth';
      fragment.targets = fragment.targets.map(({ format }) => ({ format, writeMask: 0 }));
      if (cut === 'current') vertex.entryPoint = 'vs';
      if (cut === 'position' || cut === 'bare') {
        vertex.entryPoint = 'measurePosition';
        const body = cut === 'bare'
          ? 'CameraPairData.current.projectionMatrix * (ObjectPairData.current.modelViewMatrix * vec4f(position, 1.0))'
          : 'fsrCurrent(' + signature[2] + ').position';
        code += '\n@vertex fn measurePosition(' + signature[1] + ') -> @invariant @builtin(position) vec4f { return ' + body + '; }';
      }
    } else {
      const start = code.indexOf('{', code.indexOf('fn fsrShade('));
      const [marker, value] = {
        constant: ['', 'vec4f(0.5)'],
        palette: ['let nearK = ', 'diffuseColor'],
        layers: [code.includes('prepareSurfaceStars(vLocalPos, landNeedsTransmission());')
          ? 'prepareSurfaceStars(vLocalPos, landNeedsTransmission());' : 'initializeSurfaceMedium(vLocalPos);', 'diffuseColor'],
        detail: ['var material: PhysicalMaterial;', 'vec4f(diffuseColor.rgb + normal, roughnessFactor)'],
        light: ['var fragColor = vec4f(reflectedLight.', 'vec4f(reflectedLight.indirectDiffuse + reflectedLight.directDiffuse + reflectedLight.indirectSpecular + reflectedLight.directSpecular, 1.0)'],
      }[cut];
      const at = code.indexOf(marker, start + 1);
      if (at < 0) throw Error('Missing ground cost marker ' + marker);
      let nesting = 1, end = start + 1;
      while (nesting) {
        if (code[end] === '{') nesting++;
        if (code[end] === '}') nesting--;
        end++;
      }
      const kept = code.slice(start + 1, at);
      const braces = (kept.match(/{/g)?.length || 0) - (kept.match(/}/g)?.length || 0);
      code = code.slice(0, at) + 'return ' + value + ';' + '}'.repeat(braces)
        + (braces ? 'return vec4f(0.0);' : '') + '}' + code.slice(end);
    }
    vertex.module = fragment.module = shader.call(device, { code, label: 'terrain cost ' + cut });
    const result = sync.call(device, { ...d, vertex, fragment });
    cache.set(cut, result);
    (window.terrainVariants ??= []).push({ depth, cut, vertex: vertex.entryPoint,
      priorStream: code.includes('var<storage,read> priorPositions:'), buffers: vertex.buffers });
    return result;
  };
}
