// Page side of the WGSL world-material parity framework (world-parity.js).
// Loaded into the running game with a dynamic import.
//
// capture() runs in the WebGL game: it keeps only the selected meshes (and
// the lights) visible, renders them with the main camera into a float
// target, and records what the draw used: mesh matrices, material uniforms
// (after onBeforeRender), material colour/PBR properties, lights, fog,
// camera, plus a content fingerprint of every bound texture.
//
// replay() runs in the WebGPU game at the same pose: it applies all of that
// to the same meshes (selected the same way), turns the per-draw hooks off so
// the captured values stand, draws only those meshes with a private
// WgslWorldRenderer into a float target and compares with the capture.
// Seeded textures are fingerprinted. captureTexels names mip-zero RGBA data
// tables whose CPU publications can differ across boots (weather and wakes).
// Materials using the live outdoor PMREM replay its equirectangular sky input.

import { resolveWorldMaterial } from '../../src/webgpu/registry.js';
import { getSharedPmremGenerator } from '../../src/shared-pmrem.js';

// Keep the source of the actual bake, including its quantized weather state.
// The game's two independently scheduled weather publications can differ even
// at the same frozen time. Each backend still convolves the source itself.
const probeSources = new WeakMap();
export function trackOutdoorProbe() {
  const { renderer, sceneRadiance } = NMS._internals;
  const probe = sceneRadiance?.outdoorProbe;
  if (!probe) return;
  const generator = getSharedPmremGenerator(renderer);
  const bake = generator.fromEquirectangular;
  generator.fromEquirectangular = function (source, ...args) {
    const target = bake.call(this, source, ...args);
    if (source.image?.data instanceof Uint16Array && source.type === NMS._THREE.HalfFloatType) {
      probeSources.set(target.texture, source.image);
    }
    return target;
  };
  probe.key = ''; // Include a probe that the game first published during boot.
}

const toB64 = (array) => {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const bytesFromB64 = (b64) => {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
};
const floatsFromB64 = (b64) => new Float32Array(bytesFromB64(b64).buffer);

function bakeCapturedProbe({ bytes, width, height }, renderer, THREE) {
  const data = new Uint16Array(bytesFromB64(bytes).buffer);
  const source = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.minFilter = source.magFilter = THREE.LinearFilter;
  source.needsUpdate = true;
  try { return getSharedPmremGenerator(renderer).fromEquirectangular(source); }
  finally { source.dispose(); }
}

function fingerprint(texture) {
  if (!texture) return null;
  const image = texture.image;
  const data = image?.data;
  let sum = 0, count = 0;
  if (data && data.length) {
    const step = Math.max(1, Math.floor(data.length / 4096));
    for (let i = 0; i < data.length; i += step) { sum += Number(data[i]) || 0; count++; }
  }
  return {
    name: texture.name || '', type: texture.constructor.name,
    w: image?.width ?? texture.width ?? 0, h: image?.height ?? texture.height ?? 0, d: image?.depth ?? 0,
    sum: count ? +(sum / count).toPrecision(6) : null,
  };
}

function serialize(v) {
  if (v === null || v === undefined) return { t: 'null' };
  if (typeof v === 'number' || typeof v === 'boolean') return { t: 'n', v: +v };
  if (v.isTexture) return { t: 'tex', v: fingerprint(v) };
  if (v.isColor) return { t: 'c', v: [v.r, v.g, v.b] };
  if (v.isVector2 || v.isVector3 || v.isVector4 || v.isQuaternion) return { t: 'vec', v: v.toArray() };
  if (v.isMatrix3 || v.isMatrix4) return { t: 'mat', v: Array.from(v.elements) };
  if (ArrayBuffer.isView(v)) return { t: 'typed', v: Array.from(v) };
  if (Array.isArray(v)) return { t: 'a', v: v.map(serialize) };
  return { t: 'other', v: v.constructor?.name || typeof v };
}

// Assign a serialized value into an existing uniform slot, in place where
// the slot holds an object (shared uniform objects keep their identity).
function assign(holder, key, s) {
  const current = holder[key];
  switch (s.t) {
    case 'n': holder[key] = typeof current === 'boolean' ? Boolean(s.v) : s.v; return true;
    case 'c': case 'vec': case 'mat':
      if (current?.fromArray) { current.fromArray(s.v); return true; }
      return false;
    case 'typed':
      if (ArrayBuffer.isView(current)) { current.set(s.v.slice(0, current.length)); return true; }
      return false;
    case 'a':
      if (!Array.isArray(current) && !ArrayBuffer.isView(current)) return false;
      s.v.forEach((e, i) => { if (i < current.length) assign(current, i, e); });
      return true;
    default: return false;
  }
}

function meshesOf(scene) {
  const list = [];
  scene.traverse((o) => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) list.push(o); });
  return list;
}
function lightsOf(scene) {
  const list = [];
  scene.traverse((o) => { if (o.isLight) list.push(o); });
  return list;
}

const PBR_PROPS = ['color', 'emissive', 'emissiveIntensity', 'roughness', 'metalness', 'opacity', 'envMapIntensity', 'specularIntensity', 'ior'];

function materialState(material, captureTexels, tables) {
  const uniforms = material.isShaderMaterial ? material.uniforms : material.userData?.shader?.uniforms;
  const out = { uniforms: {}, props: {} };
  for (const [k, u] of Object.entries(uniforms || {})) out.uniforms[k] = serialize(u?.value);
  for (const name of captureTexels) {
    const texture = uniforms[name]?.value;
    if (!texture?.isDataTexture) throw new Error('Missing capture DataTexture: ' + name);
    if (!tables[texture.uuid]) {
      const { width, height, data } = texture.image;
      if (!(data instanceof Float32Array || data instanceof Uint8Array) || data.length !== width * height * 4) {
        throw new Error('Expected an RGBA8 or RGBA32F lookup table: ' + name);
      }
      tables[texture.uuid] = { width, height, type: texture.type, bytes: toB64(data) };
    }
    out.uniforms[name].table = texture.uuid;
  }
  for (const p of PBR_PROPS) if (material[p] !== undefined) out.props[p] = serialize(material[p]);
  return out;
}

function lightState(light) {
  const shadow = light.shadow;
  return {
    type: light.type, visible: light.visible, layers: light.layers.mask,
    matrixWorld: Array.from(light.matrixWorld.elements),
    target: light.target ? Array.from(light.target.matrixWorld.elements) : null,
    color: [light.color.r, light.color.g, light.color.b], intensity: light.intensity,
    groundColor: light.groundColor ? [light.groundColor.r, light.groundColor.g, light.groundColor.b] : null,
    distance: light.distance, decay: light.decay, castShadow: light.castShadow,
    shadow: light.castShadow && shadow ? {
      bias: shadow.bias, normalBias: shadow.normalBias, radius: shadow.radius, intensity: shadow.intensity,
      mapSize: [shadow.mapSize.x, shadow.mapSize.y],
      camera: shadow.camera.isOrthographicCamera ? ['left', 'right', 'top', 'bottom', 'near', 'far', 'zoom'].map((k) => shadow.camera[k]) : null,
    } : null,
  };
}

// Accept the semantic layer number or its registered camera name. Resolve on
// both backends so a missing live camera cannot pass via a synthetic projection.
function captureView(key) {
  const { camera, nodePipeline } = NMS._internals;
  if (key == null) return { camera };
  for (const [layer, view] of nodePipeline.foregroundPass.layerCameras || []) {
    if (layer === key || view.name === key) return { camera: view, layer };
  }
  throw new Error('Unregistered foreground camera: ' + key);
}

/** WebGL side. selectSource: '(scene, THREE) => Mesh[]'. */
export async function capture(selectSource, width, height, captureTexels = [], layerCamera = null) {
  const { renderer, scene } = NMS._internals;
  const { camera, layer } = captureView(layerCamera);
  const THREE = NMS._THREE;
  const select = (0, eval)(`(${selectSource})`);
  const targets = select(scene, THREE);
  if (!targets.length) throw new Error('capture: the selector matched no meshes');
  const all = meshesOf(scene);
  const targetSet = new Set(targets);
  const hidden = [];
  for (const o of all) if (o.visible && !targetSet.has(o)) { o.visible = false; hidden.push(o); }
  const savedAspect = camera.aspect;
  const savedMask = camera.layers.mask;
  if (layer !== undefined) camera.layers.set(layer);
  const captureMask = camera.layers.mask;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType });
  const savedTarget = renderer.getRenderTarget();
  const savedAutoClear = renderer.autoClear;
  const savedClear = renderer.getClearColor(new THREE.Color()), savedAlpha = renderer.getClearAlpha();
  let pixels;
  try {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    pixels = new Float32Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  } finally {
    renderer.setRenderTarget(savedTarget);
    renderer.setClearColor(savedClear, savedAlpha);
    renderer.autoClear = savedAutoClear;
    for (const o of hidden) o.visible = true;
    camera.aspect = savedAspect;
    camera.layers.mask = savedMask;
    camera.updateProjectionMatrix();
    target.dispose();
  }
  const tables = {};
  const probes = {};
  const meshes = targets.map((mesh) => ({
    index: all.indexOf(mesh), name: mesh.name, material: mesh.material.name || mesh.material.type,
    matrixWorld: Array.from(mesh.matrixWorld.elements), ...materialState(mesh.material, captureTexels, tables),
  }));
  targets.forEach(({ material }, i) => {
    const texture = material.envMap;
    if (texture?.name !== 'outdoor-sky-pmrem') return;
    const source = probeSources.get(texture);
    if (!source) throw new Error('Missing live outdoor PMREM source for ' + meshes[i].material);
    probes[texture.uuid] ??= { width: source.width, height: source.height, bytes: toB64(source.data) };
    meshes[i].outdoorProbe = texture.uuid;
  });
  const fog = scene.fog ? { color: [scene.fog.color.r, scene.fog.color.g, scene.fog.color.b], density: scene.fog.density, near: scene.fog.near, far: scene.fog.far } : null;
  return {
    width, height, meshes, fog, tables, probes,
    lights: lightsOf(scene).map(lightState),
    camera: {
      layerCamera, fov: camera.fov, near: camera.near, far: camera.far, zoom: camera.zoom, layers: captureMask,
      matrixWorld: Array.from(camera.matrixWorld.elements),
    },
    pixels: toB64(pixels),
  };
}

// The replay draws synchronously and never updates world matrices, so the
// captured ones are written as they are (the game recomputes them next frame).
function setMatrixWorld(object, elements) {
  object.matrixWorld.fromArray(elements);
}

/** WebGPU side: same selector, applies `captured`, draws, compares. */
export async function replay(captured, selectSource) {
  const { renderer, scene } = NMS._internals;
  const THREE = NMS._THREE;
  const GPU = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { width, height } = captured;
  const select = (0, eval)(`(${selectSource})`);
  const targets = select(scene, THREE);
  const notes = [];
  if (targets.length !== captured.meshes.length) throw new Error(`replay: selector matched ${targets.length} meshes, capture has ${captured.meshes.length}`);
  const all = meshesOf(scene);
  const world = new WgslWorldRenderer(renderer);
  world.hooks = false;

  // Only the targets may draw (also as shadow casters).
  const targetSet = new Set(targets);
  const hidden = [];
  for (const o of all) if (o.visible && !targetSet.has(o)) { o.visible = false; hidden.push(o); }
  const restoreLights = [];
  const tables = new Map(), restoreTables = new Map();
  const probeTargets = new Map(), restoreProbes = new Map();
  try {
    targets.forEach((mesh, i) => {
      const c = captured.meshes[i];
      if (all.indexOf(mesh) !== c.index) notes.push(`mesh ${i}: scene index ${all.indexOf(mesh)} vs captured ${c.index}`);
      const material = mesh.material;
      if (c.outdoorProbe && !restoreProbes.has(material)) {
        if (material.envMap?.name !== 'outdoor-sky-pmrem') throw new Error('Missing live outdoor PMREM on ' + c.material);
        if (!probeTargets.has(c.outdoorProbe)) {
          const probe = bakeCapturedProbe(captured.probes[c.outdoorProbe], renderer, THREE);
          probe.texture.name = material.envMap.name;
          probeTargets.set(c.outdoorProbe, probe);
        }
        restoreProbes.set(material, material.envMap);
        material.envMap = probeTargets.get(c.outdoorProbe).texture;
      }
      const desc = resolveWorldMaterial(material);
      if (!desc) throw new Error(`replay: ${c.material} has no WGSL port (material.userData.wgslWorld)`);
      world.materialState(material); // runs onCompile, so patch uniforms exist
      setMatrixWorld(mesh, c.matrixWorld, THREE);
      for (const [p, s] of Object.entries(c.props)) {
        if (s.t === 'n') material[p] = s.v;
        else if (material[p]?.fromArray) material[p].fromArray(s.v);
      }
      for (const [name, s] of Object.entries(c.uniforms)) {
        const u = desc.uniforms[name];
        if (!u) continue;
        if (s.t === 'tex') {
          if (s.table) {
            if (!tables.has(s.table)) {
              const { width, height, type, bytes } = captured.tables[s.table];
              const data = type === THREE.FloatType ? floatsFromB64(bytes) : bytesFromB64(bytes);
              const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, type);
              texture.needsUpdate = true;
              tables.set(s.table, texture);
            }
            if (!restoreTables.has(u)) restoreTables.set(u, u.value);
            u.value = tables.get(s.table);
            continue;
          }
          const fp = fingerprint(u.value);
          if (JSON.stringify(fp) !== JSON.stringify(s.v)) notes.push(`${c.material}.${name}: texture ${JSON.stringify(fp)} vs captured ${JSON.stringify(s.v)}`);
          continue;
        }
        const descriptor = Object.getOwnPropertyDescriptor(u, 'value');
        if (descriptor && !descriptor.writable && !descriptor.set && typeof u.value !== 'object') continue; // getter from material props
        if (!assign(u, 'value', s) && s.t !== 'null' && s.t !== 'other') notes.push(`${c.material}.${name}: could not apply ${s.t}`);
      }
    });

    const lights = lightsOf(scene);
    if (lights.length !== captured.lights.length) notes.push(`lights: ${lights.length} vs captured ${captured.lights.length}`);
    lights.forEach((light, i) => {
      const c = captured.lights[i];
      if (!c || c.type !== light.type) return;
      restoreLights.push([light, light.visible]);
      light.visible = c.visible;
      light.layers.mask = c.layers;
      setMatrixWorld(light, c.matrixWorld, THREE);
      if (c.target && light.target) setMatrixWorld(light.target, c.target, THREE);
      light.color.fromArray(c.color);
      light.intensity = c.intensity;
      if (c.groundColor) light.groundColor.fromArray(c.groundColor);
      if (c.distance !== undefined) light.distance = c.distance;
      if (c.decay !== undefined) light.decay = c.decay;
      light.castShadow = c.castShadow;
      if (c.shadow) {
        Object.assign(light.shadow, { bias: c.shadow.bias, normalBias: c.shadow.normalBias, radius: c.shadow.radius, intensity: c.shadow.intensity });
        light.shadow.mapSize.fromArray(c.shadow.mapSize);
        if (c.shadow.camera) ['left', 'right', 'top', 'bottom', 'near', 'far', 'zoom'].forEach((k, j) => { light.shadow.camera[k] = c.shadow.camera[j]; });
      }
    });
    if (captured.fog && scene.fog) {
      scene.fog.color.fromArray(captured.fog.color);
      if (scene.fog.isFogExp2) scene.fog.density = captured.fog.density;
      else { scene.fog.near = captured.fog.near; scene.fog.far = captured.fog.far; }
    }

    const camera = captured.camera.layerCamera == null ? new THREE.PerspectiveCamera()
      : captureView(captured.camera.layerCamera).camera.clone(false);
    Object.assign(camera, { fov: captured.camera.fov, aspect: width / height, near: captured.camera.near, far: captured.camera.far });
    camera.zoom = captured.camera.zoom;
    camera.layers.mask = captured.camera.layers;
    camera.matrixWorld.fromArray(captured.camera.matrixWorld);
    camera.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const target = new GPU.RenderTarget(width, height, { type: GPU.FloatType, depthTexture: new GPU.DepthTexture(width, height, GPU.FloatType) });
    const savedTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.setRenderTarget(savedTarget);
    world.beginFrame(scene, camera);
    for (const phase of ['background', 'opaque', 'transparent']) {
      world.draw(scene, camera, target, phase, { clipDepth: captured.camera.layerCamera != null });
    }
    const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    const gpu = new Float32Array(raw.buffer, raw.byteOffset, width * height * 4);
    target.dispose();
    return { pixels: toB64(gpu), stats: world.stats, notes };
  } finally {
    for (const [material, envMap] of restoreProbes) material.envMap = envMap;
    for (const probe of probeTargets.values()) probe.dispose();
    for (const [u, texture] of restoreTables) u.value = texture;
    for (const texture of tables.values()) texture.dispose();
    for (const o of hidden) o.visible = true;
    for (const [light, visible] of restoreLights) light.visible = visible;
  }
}

export { floatsFromB64 };
