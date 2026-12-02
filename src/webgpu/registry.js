// WebGPU-only code lives in modules that are imported dynamically once a
// WebGPURenderer exists (renderer-runtime.js), so the WebGL build never loads
// three.webgpu.js. Those modules register themselves here; shared code asks
// for a port by name and falls back to its WebGL path when there is none.
// No three.js import: this module is safe to load on either backend.
const ports = new Map();
const recipes = new WeakMap();
const patched = new WeakSet();
const factories = new WeakSet();

// ShaderMaterial and MeshPhysicalMaterial call super.copy(). Only the
// outermost wrapper can see the final uniforms, maps and material defines.
const copying = new WeakSet();
const deferred = new WeakMap();

function copyMaterial(target, source, copy) {
  const previous = recipes.get(target);
  const recipe = recipes.get(source);
  const active = recipe && recipe.descriptor === source.userData.wgslWorld;
  let input = source;
  if (active) {
    // three JSON-copies userData. Compiled shaders can be cyclic and port
    // descriptors close over their original material. Strip runtime inputs.
    const data = { ...source.userData };
    delete data.shader;
    for (const key of recipe.userData) delete data[key];
    input = Object.create(source);
    input.userData = data;
  }
  const result = copy.call(target, input);
  recipes.delete(target);
  deferred.delete(target);
  if (active) {
    for (const key of recipe.userData) {
      if (key in source.userData) target.userData[key] = source.userData[key];
    }
  }
  // Native copy retains *destination* hooks. A fresh clone normally lost
  // the source patch. Game clone overrides that reinstall it register their
  // own port after copy returns (for example furniture and ship finishes).
  if (active && target.onBeforeCompile === source.onBeforeCompile) {
    for (const key of recipe.properties) {
      const property = Object.getOwnPropertyDescriptor(source, key);
      if (property) Object.defineProperty(target, key, property);
    }
    recipe.apply(target);
  } else if (previous && previous.hook === target.onBeforeCompile && previous.patchedShader) {
    previous.apply(target);
  } else if (active) {
    // A caller can explicitly reattach the GLSL hook after clone() returns.
    deferred.set(target, { data: target.userData, hook: source.onBeforeCompile, recipe });
  }
  return result;
}

function installMaterialCopy(material) {
  const proto = Object.getPrototypeOf(material);
  if (patched.has(proto)) return;
  const copy = proto.copy;
  Object.defineProperty(proto, 'copy', { configurable: true, writable: true, value(source) {
    if (this === source) return this;
    if (copying.has(this)) return copy.call(this, source);
    copying.add(this);
    try {
      return copyMaterial(this, source, copy);
    } finally {
      copying.delete(this);
    }
  } });
  patched.add(proto);
}

// Re-run the factory against the destination. Copying even a non-enumerable
// descriptor by reference would leave getters closed over the original.
export function worldMaterialPort(port, { userData = [], properties = [], bindingScope } = {}) {
  if (factories.has(port)) return port;
  function apply(material, ...args) {
    if (!material?.isMaterial) return port(material, ...args);
    const before = material.userData.wgslWorld;
    const result = port(material, ...args);
    const desc = material.userData.wgslWorld;
    if (desc && desc !== before) {
      if (bindingScope) desc.bindingScope = bindingScope;
      Object.defineProperty(material.userData, 'wgslWorld', {
        value: desc, enumerable: false, configurable: true, writable: true,
      });
      deferred.delete(material);
      recipes.set(material, { descriptor: desc, hook: material.onBeforeCompile,
        patchedShader: Object.hasOwn(material, 'onBeforeCompile'), userData, properties, apply: (target) => apply(target, ...args) });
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
  const pending = deferred.get(material);
  if (pending && pending.data === material.userData && pending.hook === material.onBeforeCompile) {
    deferred.delete(material);
    pending.recipe.apply(material);
    if (material.userData.wgslWorld) return material.userData.wgslWorld;
  }
  if (!Object.hasOwn(material, 'customProgramCacheKey')) return;
  const key = material.customProgramCacheKey;
  if (checkedPrograms.get(material) !== key) {
    checkedPrograms.set(material, key);
    programPorts.get(key.call(material))?.(material);
  }
  return material.userData.wgslWorld;
}
