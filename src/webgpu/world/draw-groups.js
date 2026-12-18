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

// Classify each group once, before the background pass. World and foreground
// cameras can use different masks even when they are the same Camera object.
export function collectColorDraws(lists, object, frustum, stats) {
  const materials = object.material;
  if (!Array.isArray(materials)) {
    const desc = resolveWorldMaterial(materials);
    if (!desc || !materials.visible || (object.isPoints && !desc.pointSprites)) return;
    if (object.frustumCulled && !frustum.intersectsObject(object)) { stats.culled++; return; }
    lists[desc.phase || 'opaque'].push(object);
  } else {
    let checkedBounds = false;
    for (const group of object.geometry.groups) {
      const material = materials[group.materialIndex];
      const desc = resolveWorldMaterial(material);
      if (!desc || !material.visible || (object.isPoints && !desc.pointSprites)) continue;
      if (!checkedBounds) {
        checkedBounds = true;
        if (object.frustumCulled && !frustum.intersectsObject(object)) { stats.culled++; return; }
      }
      lists[desc.phase || 'opaque'].push({ mesh: object, material, group, renderOrder: object.renderOrder });
    }
  }
}

const nearFirst = (a, b) => a.terrainDepth - b.terrainDepth;

// Opaque terrain writes depth without discards. Let the nearest slopes
// reject hidden pixels before the expensive terrain fragment shader.
// Sort only uninterrupted runs of one surface. Keep other draws, decals,
// groups and explicit render orders in their existing slots.
export function orderTerrain(items, camera, run) {
  const view = camera.matrixWorldInverse.elements;
  for (let i = 0; i < items.length;) {
    const start = i;
    const first = items[i++];
    const material = first.material;
    if (!material?.userData?.wgslWorld?.terrainCaster || first.group) continue;
    while (i < items.length && items[i].material === material && !items[i].group
      && items[i].renderOrder === first.renderOrder) i++;
    if (i - start < 2) continue;
    for (let j = start; j < i; j++) {
      const tile = items[j];
      // Tile origins are already rebased. Translation of the view
      // matrix is common to the run and doesn't affect the ordering.
      const m = tile.matrixWorld.elements;
      tile.terrainDepth = -(m[12]*view[2] + m[13]*view[6] + m[14]*view[10]);
      run.push(tile);
    }
    run.sort(nearFirst);
    for (let j = start; j < i; j++) items[j] = run[j-start];
    run.length = 0;
  }
}

// Close blades and crowns cover much of the expensive scanned ground.
// Move only the nearest opaque terrain behind that depth. The visibility
// pyramid still has the hills, buildings and rocks. Missing depth can
// only keep extra instances alive, never hide one that should be visible.
export function takeCoveredGround(items, plants, camera) {
  if (!plants.some(p => (p.mesh || p).userData.vegetationKind === 'grassNear')) return null;
  // Preserve order-dependent draws (including decals) and special views.
  if (items.some(orderDependent) || plants.some(orderDependent)) return null;
  const eye = camera.matrixWorld.elements;
  let kept = 0, near = null;
  for (const tile of items) {
    if (tile.geometry?.isStreamedGrid && tile.material.userData.wgslWorld.terrainCaster && !tile.renderOrder) {
      const m = tile.matrixWorld.elements;
      const x = m[12] - eye[12], y = m[13] - eye[13], z = m[14] - eye[14];
      if (x*x + y*y + z*z < 350*350) {
        (near ??= []).push(tile);
        continue;
      }
    }
    items[kept++] = tile;
  }
  items.length = kept;
  return near;
}

function orderDependent(item) {
  const state = item.material.userData.wgslWorld.state;
  return state?.depthWrite === false || state?.depthTest === false || (state?.blend && state.blend !== 'none');
}
