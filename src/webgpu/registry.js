// WebGPU-only code lives in modules that are imported dynamically once a
// WebGPURenderer exists (renderer-runtime.js), so the WebGL build never loads
// three.webgpu.js. Those modules register themselves here; shared code asks
// for a port by name and falls back to its WebGL path when there is none.
// No three.js import: this module is safe to load on either backend.
const ports = new Map();
const recipes = new WeakMap();
const patched = new WeakSet();
const factories = new WeakSet();

// Some game patches test hasOwnProperty to detect an earlier shader patch.
function copyHooks(target, source) {
  for (const key of ['onBeforeCompile', 'customProgramCacheKey', 'onBeforeRender']) {
    const property = Object.getOwnPropertyDescriptor(source, key);
    if (property) Object.defineProperty(target, key, property);
    else delete target[key];
  }
}

// Wrap the concrete copy(), after three has copied subtype-specific maps and
// ShaderMaterial.uniforms. clone() also dispatches here. Install only on
// classes actually used by WGSL ports, from whichever three build owns them.
function installMaterialCopy(material) {
  const proto = Object.getPrototypeOf(material);
  if (patched.has(proto)) return;
  const copy = proto.copy;
  Object.defineProperty(proto, 'copy', { configurable: true, writable: true, value(source) {
    if (this === source) return this;
    const previous = recipes.get(this);
    if (previous) {
      recipes.delete(this);
      for (const key of previous.properties) delete this[key];
      copyHooks(this, source);
    }
    const recipe = recipes.get(source);
    if (!recipe || recipe.descriptor !== source.userData.wgslWorld) return copy.call(this, source);
    // Keep normal userData's JSON-copy semantics. The compiled shader and
    // live simulation uniform banks are runtime state, sometimes cyclic.
    const data = { ...source.userData };
    delete data.shader;
    for (const key of recipe.userData) delete data[key];
    const input = Object.create(source);
    input.userData = data;
    const result = copy.call(this, input);
    for (const key of recipe.userData) {
      if (key in source.userData) this.userData[key] = source.userData[key];
    }
    for (const key of recipe.properties) {
      const property = Object.getOwnPropertyDescriptor(source, key);
      if (property) Object.defineProperty(this, key, property);
    }
    if (source.defines) this.defines = { ...source.defines };
    copyHooks(this, source);
    recipe.apply(this);
    return result;
  } });
  patched.add(proto);
}

// Re-run the factory against the destination. Copying even a non-enumerable
// descriptor by reference would leave getters closed over the original.
export function worldMaterialPort(port, { userData = [], properties = [] } = {}) {
  if (factories.has(port)) return port;
  function apply(material, ...args) {
    if (!material?.isMaterial) return port(material, ...args);
    const before = material.userData.wgslWorld;
    const result = port(material, ...args);
    const desc = material.userData.wgslWorld;
    if (desc && desc !== before) {
      Object.defineProperty(material.userData, 'wgslWorld', {
        value: desc, enumerable: false, configurable: true, writable: true,
      });
      recipes.set(material, { descriptor: desc, userData, properties, apply: (target) => apply(target, ...args) });
      installMaterialCopy(material);
    }
    return result;
  }
  factories.add(apply);
  return apply;
}

export function registerWebGPUPort(name, port, inputs) {
  ports.set(name, worldMaterialPort(port, inputs));
}

export function webgpuPort(name) {
  return ports.get(name) || null;
}

// Some imported material libraries expose their patch through a program key.
// Resolve those on first encounter, including meshes first seen in a shadow pass.
const programPorts = new Map();
const checkedPrograms = new WeakMap();

export function registerWorldProgram(key, port) {
  programPorts.set(key, worldMaterialPort(port));
}

export function resolveWorldMaterial(material) {
  if (!material || material.userData.wgslWorld) return material?.userData.wgslWorld;
  if (!Object.hasOwn(material, 'customProgramCacheKey')) return;
  const key = material.customProgramCacheKey;
  if (checkedPrograms.get(material) !== key) {
    checkedPrograms.set(material, key);
    programPorts.get(key.call(material))?.(material);
  }
  return material.userData.wgslWorld;
}
