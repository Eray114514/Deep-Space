// Pipelines are created asynchronously by compileAsync itself; the material
// guard (webgpu/frame.js) wraps it. This is not a draw warm-up.
export function compilePrograms(renderer, source, camera, targetScene = null, { signal } = {}) {
  if (signal?.aborted) return Promise.reject(Object.assign(new Error('Shader preparation cancelled'), { code: 'aborted' }));
  return renderer.compileAsync(source, camera, targetScene).then(() => source);
}
