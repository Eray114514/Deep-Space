// Bind empty slots through real pipelines and read published pixels after
// multiple draws of the same three texture, including late data and removal.
import * as T from 'three';

export async function textureCases(renderer, world) {
  world.device.pushErrorScope('validation');
  const target = new T.RenderTarget(1, 1, { type: T.FloatType, depthTexture: new T.DepthTexture(1, 1, T.FloatType) });
  renderer.setRenderTarget(target);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new T.Mesh(geometry);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const slot = { value: null };
  function bind(textures, code, expression) {
    mesh.material = new T.MeshBasicMaterial();
    mesh.material.userData.wgslWorld = {
      uniforms: { source: slot }, attributes: [['position']], textures,
      code: `${code}
        @vertex fn vs(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p.xy, 0.5, 1); }
        @fragment fn fs() -> @location(0) vec4f { return vec4f(${expression}, 0, 0, 1); }`,
    };
  }
  async function expect(value) {
    renderer.clear();
    world.beginFrame(scene, camera);
    world.draw(scene, camera, target, 'opaque');
    const pixel = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1);
    if (pixel[3] !== 1 || Math.abs(pixel[0] - value) > 1e-6) {
      throw new Error(`Texture pixel ${Array.from(pixel)}; expected red=${value}, alpha=1`);
    }
  }
  let emptyLayouts = 0;
  for (const kind of ['2d', 'array', 'cube', 'cube-array', '3d']) {
    for (const sampleType of ['float', 'unfilterable-float', 'depth', 'sint', 'uint']) {
      if (sampleType === 'depth' && kind === '3d') continue; // WGSL has no texture_depth_3d
      const dim = kind === 'array' ? '2d_array' : kind.replace('-', '_');
      const depth = sampleType === 'depth';
      const scalar = sampleType === 'sint' ? 'i32' : sampleType === 'uint' ? 'u32' : 'f32';
      const type = depth ? 'texture_depth_' + dim : `texture_${dim}<${scalar}>`;
      const sampler = depth ? 'sampler_comparison' : 'sampler';
      bind([{ binding: 1, uniform: 'source', kind, sampleType, sampler: { binding: 2, compare: depth } }],
        `@group(2) @binding(1) var src: ${type}; @group(2) @binding(2) var samp: ${sampler};`,
        depth && kind === '2d' ? 'textureSampleCompareLevel(src, samp, vec2f(0.5), 0.0)' : 'f32(textureDimensions(src).x)');
      await expect(1);
      emptyLayouts++;
    }
  }
  const ordinary = [{ binding: 1, uniform: 'source' }];
  const code = '@group(2) @binding(1) var src: texture_2d<f32>;';
  bind(ordinary, code, 'textureLoad(src, vec2i(0), 0).r');
  await expect(0);
  const data = new T.DataTexture(new Uint8Array([37, 0, 0, 255]), 1, 1);
  data.needsUpdate = true;
  slot.value = data;
  await expect(37 / 255);
  data.image.data[0] = 211;
  await expect(37 / 255);
  data.needsUpdate = true;
  await expect(211 / 255);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 1, 1);
  slot.value = new T.CanvasTexture(canvas);
  await expect(1);
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 1, 1);
  slot.value.needsUpdate = true;
  await expect(0);
  slot.value.dispose();

  slot.value = data;
  bind([{ ...ordinary[0], texelData: true }], code, 'textureLoad(src, vec2i(0), 0).r');
  await expect(211 / 255);
  data.image = { data: new Float32Array([3, 0, 0, 1, 5, 0, 0, 1]), width: 2, height: 1 };
  data.type = T.FloatType; data.needsUpdate = true;
  await expect(3);
  data.dispose();

  const integer = new T.DataTexture(new Int32Array([-9]), 1, 1, T.RedIntegerFormat, T.IntType);
  integer.needsUpdate = true; slot.value = integer;
  bind(ordinary, '@group(2) @binding(1) var src: texture_2d<i32>;', 'f32(textureLoad(src, vec2i(0), 0).r)');
  await expect(-9);
  slot.value = null;
  await expect(0); // remember the inferred sint layout across a null publication
  integer.dispose();
  const error = await world.device.popErrorScope();
  if (error) throw new Error(error.message);
  target.dispose();
  return { emptyLayouts, dynamicPixels: 10 };
}
