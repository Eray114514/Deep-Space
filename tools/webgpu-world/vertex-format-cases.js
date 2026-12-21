// Exact GPU-vs-GPU comparison, including the values observed by integer WGSL
// inputs. The reference uses 32-bit vertex streams and an expanded divisor.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { portStandardMaterial } from '../../src/webgpu/world/standard-wgsl.js';
import { packVertexSlots } from '../../src/webgpu/world/pack-vertex-slots.js';

function check(value, message) {
  if (!value) throw new Error(message);
}

export async function vertexFormatCases(renderer, world, target, makeImage) {
  const device = world.device;
  device.pushErrorScope('validation');
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(45, target.width / target.height, 0.01, 200);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  const render = async () => {
    scene.updateMatrixWorld(true);
    renderer.clear();
    world.beginFrame(scene, camera);
    check(world.draw(scene, camera, target, 'opaque') === 1, 'Expected one visible test mesh');
    return renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height);
  };
  const names = ['position', 'norm', 'uv', 'color', 'halfValue', 's8', 'u16', 'raw', 'sn32', 'un32', 'shift', 'missing'];
  const types = ['vec3f', 'vec4f', 'vec2f', 'vec4f', 'f32', 'vec2i', 'vec3u', 'f32', 'f32', 'f32', 'f32', 'vec4u'];
  const material = new T.MeshBasicMaterial();
  material.userData.wgslWorld = {
    attributes: names.map((name, i) => [name, types[i]]),
    code: `
struct Out { @builtin(position) pos: vec4f, @location(0) color: vec3f }
@vertex fn vs(@builtin(instance_index) instance: u32, ${names.map((name, i) => `@location(${i}) ${name}: ${types[i]}`).join(', ')}) -> Out {
  var out: Out;
  let index = f32(s8.x + i32(u16.z)) + raw + f32(missing.w);
  out.pos = vec4f(position.xy + vec2f(shift * 42.0, f32(instance % 2u) - 0.5), 0.5, 1);
  out.color = vec3f(norm.x + norm.w + uv.x + color.w, halfValue + sn32 + un32, index * 0.125 + color.r);
  return out;
}
@fragment fn fs(in: Out) -> @location(0) vec4f { return vec4f(in.color, 1); }`,
  };
  function makeGeometry(compact) {
    const g = new T.InstancedBufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([-.23, -.45, 0, .23, -.45, 0, 0, .45, 0], 3));
    g.setIndex(new T.BufferAttribute(compact ? new Uint8Array([0, 1, 2]) : new Uint16Array([0, 1, 2]), 1));
    const set = (name, Ctor, values, n, normalized = false) => {
      g.setAttribute(name, new T.BufferAttribute(new Ctor([...values, ...values, ...values]), n, normalized));
    };
    if (compact) {
      // An unusable fourth lane: vec4 must still see W = 1.
      const padded = new Int16Array([-32768, 0, 32767, 13, -32768, 0, 32767, 42, -32768, 0, 32767, 99]);
      g.setAttribute('norm', new T.InterleavedBufferAttribute(new T.InterleavedBuffer(padded, 4), 3, 0, true));
      set('uv', Uint16Array, [65535, 0], 2, true);
      set('color', Uint8Array, [0, 0, 0], 3, true);
      g.setAttribute('halfValue', new T.Float16BufferAttribute([0.5, 0.5, 0.5], 1));
      set('s8', Int8Array, [-3, 9], 2);
      set('u16', Uint16Array, [7, 0, 5], 3);
      set('raw', Int16Array, [-2], 1);
      const interleaved = new T.InstancedInterleavedBuffer(new Int8Array([-1, 1]), 1, 2);
      g.setAttribute('shift', new T.InterleavedBufferAttribute(interleaved, 1, 0, true));
      set('sn32', Int32Array, [-2147483648], 1, true);
      set('un32', Uint32Array, [4294967295], 1, true);
    } else {
      set('norm', Float32Array, [-1, 0, 1], 3);
      set('uv', Float32Array, [1, 0], 2);
      set('color', Float32Array, [0, 0, 0], 3);
      set('halfValue', Float32Array, [0.5], 1);
      set('s8', Int32Array, [-3, 9], 2);
      set('u16', Uint32Array, [7, 0, 5], 3);
      set('raw', Float32Array, [-2], 1);
      set('sn32', Float32Array, [-1], 1);
      set('un32', Float32Array, [1], 1);
      g.setAttribute('shift', new T.InstancedBufferAttribute(new Float32Array([-1 / 127, -1 / 127, 1 / 127, 1 / 127]), 1));
    }
    g.instanceCount = 4;
    return g;
  }
  const reference = makeGeometry(false), quantized = makeGeometry(true);
  const mesh = new T.Mesh(reference, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const compare = (a, b) => {
    check(a.length === b.length, 'Unexpected readback size');
    let lit = 0, max = 0;
    for (let i = 0; i < a.length; i++) {
      if (i % 4 === 3 && a[i] > 0) lit++;
      max = Math.max(max, Math.abs(a[i] - b[i]));
    }
    check(lit > 500 && max < 1e-5, `Vertex image comparison failed: ${lit} covered pixels, max error ${max}`);
    return { lit, max };
  };
  // Force a spill even on adapters that offer more than the default 8 slots.
  const layout = world.vertexLayout(world.materialState(material), quantized);
  layout.updates.push(...packVertexSlots(layout.buffers, layout.sources, 3));
  const results = [];
  let previous;
  for (const red of [0, 1]) {
    for (const geometry of [reference, quantized]) {
      const color = geometry.getAttribute('color');
      for (let i = 0; i < color.count; i++) color.setX(i, red);
      color.needsUpdate = true;
    }
    mesh.geometry = reference;
    const a = await render();
    mesh.geometry = quantized;
    const b = await render();
    results.push(compare(a, b));
    if (previous) check(b.some((v, i) => v !== previous[i]), 'Version change did not reach the image');
    previous = b;
  }

  // An InterleavedBufferAttribute can be retargeted in place. Its identity
  // and the new buffer's version can both match the cached layout.
  const norm = quantized.getAttribute('norm');
  norm.data = new T.InterleavedBuffer(new Int16Array([
    123, 0, 0, 32767, 123, 0, 0, 32767, 123, 0, 0, 32767,
  ]), 4);
  norm.offset = 1;
  const changed = await render();
  mesh.geometry = reference;
  const referenceNorm = reference.getAttribute('norm');
  for (let i = 0; i < referenceNorm.count; i++) referenceNorm.setX(i, 0);
  referenceNorm.needsUpdate = true;
  results.push(compare(await render(), changed));
  check(changed.some((v, i) => v !== previous[i]), 'Retargeted interleaved stream stayed stale');

  // Repack three half floats into four lanes. WGSL must see W = 1.
  quantized.setAttribute('color', new T.Float16BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  mesh.geometry = quantized;
  compare(changed, await render());

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync('/assets/halcyon/halcyon.glb');
  let hull;
  // Use the largest opaque exterior primitive. Paint names change between
  // ship builds, while the quantized vertex layout is the contract here.
  gltf.scene.getObjectByName('exterior').traverse(o => {
    if (o.isMesh && !o.material.transparent &&
        (!hull || o.geometry.attributes.position.count > hull.geometry.attributes.position.count)) hull = o;
  });
  check(hull, 'Could not find exterior hull in HALCYON asset');
  const normal = hull.geometry.getAttribute('normal');
  check(normal.normalized && normal.data?.array instanceof Int16Array, 'Expected quantized HALCYON normal');
  mesh.geometry = hull.geometry;
  mesh.material = portStandardMaterial(new T.MeshStandardMaterial({ color: 0x668aaa, side: T.DoubleSide }));
  const hullLayout = world.vertexLayout(world.materialState(mesh.material), mesh.geometry);
  check(hullLayout.buffers.some((b) => b.attributes.some((a) => a.format === 'snorm16x4'))
    && hullLayout.sources.includes(normal.data), 'Padded HALCYON normals should bind directly');
  scene.add(new T.HemisphereLight(0xffe6ce, 0x415888, 2));
  mesh.geometry.computeBoundingSphere();
  const { center, radius } = mesh.geometry.boundingSphere;
  camera.position.copy(center).addScaledVector(new T.Vector3(1, .7, 1).normalize(), radius * 2.8);
  camera.lookAt(center);
  camera.far = radius * 8;
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  const hullPixels = await render();
  const expanded = new T.BufferGeometry().copy(mesh.geometry);
  const normals = new T.Float32BufferAttribute(new Float32Array(normal.count * 3), 3);
  for (let i = 0; i < normal.count; i++) normals.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  expanded.setAttribute('normal', normals);
  mesh.geometry = expanded;
  const hullResult = compare(await render(), hullPixels);
  const validation = await device.popErrorScope();
  check(!validation, validation?.message);
  return { results, hull: { name: hull.name, vertices: normal.count, ...hullResult }, image: makeImage(hullPixels, false) };
}
