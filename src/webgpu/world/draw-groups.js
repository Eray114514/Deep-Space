import { resolveWorldMaterial } from '../registry.js';

// Match projectObject and WebGLShadowMap: grouped meshes draw each visible
// material over the intersection of its group and the geometry draw range.
function accepts(material, phase) {
  const desc = resolveWorldMaterial(material);
  return desc && material.visible && (phase === 'shadow' ? desc.castShadow !== false : (desc.phase || 'opaque') === phase);
}

export function collectWorldDraws(items, object, frustum, phase, stats) {
  const materials = object.material;
  const grouped = Array.isArray(materials);
  if (grouped ? !materials.some((m) => accepts(m, phase)) : !accepts(materials, phase)) return;
  if (object.frustumCulled && !frustum.intersectsObject(object)) { stats.culled++; return; }
  if (grouped) {
    for (const group of object.geometry.groups) {
      const material = materials[group.materialIndex];
      if (accepts(material, phase)) items.push({ mesh: object, material, group, renderOrder: object.renderOrder });
    }
  } else {
    items.push(object);
  }
}
