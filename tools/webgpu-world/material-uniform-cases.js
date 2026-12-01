// A queued write is visible to every draw in a command buffer. If a later
// mesh changes group 2, the already encoded draws must keep their snapshot.
import * as T from 'three';

export async function materialUniformCases(renderer, world) {
  const width = 4;
  const target = new T.RenderTarget(width, 1, { type: T.FloatType, depthTexture: new T.DepthTexture(width, 1, T.FloatType) });
  renderer.setRenderTarget(target);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const geometry = new T.PlaneGeometry(0.5, 2);
  const material = new T.MeshBasicMaterial();
  const tint = { value: 0 };
  material.userData.wgslWorld = {
    attributes: [['position']], layout: [['tint', 'f32']], uniforms: { tint },
    code: `
      struct Params { tint: f32 }
      @group(2) @binding(0) var<uniform> U: Params;
      @vertex fn vs(@location(0) p: vec3f) -> @builtin(position) vec4f {
        return object.modelMatrix * vec4f(p.xy, 0.5, 1);
      }
      @fragment fn fs() -> @location(0) vec4f { return vec4f(U.tint, 0, 0, 1); }`,
  };
  const meshes = [];
  for (let i = 0; i < width; i++) {
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.position.x = -0.75 + 0.5 * i;
    mesh.onBeforeRender = () => { tint.value = mesh.userData.tint; };
    scene.add(mesh); meshes.push(mesh);
  }
  scene.updateMatrixWorld(true);
  const queue = world.device.queue;
  const write = queue.writeBuffer;
  let bytes = 0;
  queue.writeBuffer = function (buffer, offset, data, ...rest) {
    if (buffer.label === 'wgsl-world.material') bytes += data.byteLength;
    return write.call(this, buffer, offset, data, ...rest);
  };
  const counts = [];
  try {
    for (const [colors, expected] of [[[2, 2, 3, 2], 32], [[2, 2, 3, 2], 0], [[5, 5, 3, 5], 16], [[3, 3, 3, 3], 16]]) {
      meshes.forEach((mesh, i) => { mesh.userData.tint = colors[i]; });
      bytes = 0;
      renderer.clear();
      world.beginFrame(scene, camera);
      world.draw(scene, camera, target, 'opaque');
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, 1);
      if (bytes !== expected || !colors.every((c, i) => pixels[4 * i] === c && pixels[4 * i + 3] === 1)) {
        throw new Error(`Material snapshot mismatch: ${bytes}/${expected} bytes, pixels ${Array.from(pixels)}`);
      }
      counts.push(bytes);
    }
    const desc = material.userData.wgslWorld;
    desc.bindingScope = 'pass';
    let reads = 0;
    desc.uniforms.tint = { get value() { reads++; return tint.value; } };
    for (const mesh of meshes) delete mesh.onBeforeRender;
    for (const custom of [false, true]) {
      tint.value = 7;
      if (custom) meshes[2].onBeforeRender = () => { tint.value = 9; };
      bytes = 0; reads = 0;
      renderer.clear();
      world.beginFrame(scene, camera);
      world.draw(scene, camera, target, 'opaque');
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, 1);
      const colors = custom ? [7, 7, 9, 9] : [7, 7, 7, 7];
      if (reads !== (custom ? 3 : 1) || !colors.every((c, i) => pixels[4 * i] === c)) {
        throw new Error(`Pass-scoped material read ${reads} times, pixels ${Array.from(pixels)}`);
      }
      counts.push(bytes);
    }
  } finally {
    queue.writeBuffer = write;
    target.dispose();
  }
  return counts;
}
