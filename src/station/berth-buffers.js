import { fixedSources } from '../geometry-clusters.js';

// The pilot has left the port behind. Keep its silhouette, contact meshes,
// shared fittings and single-copy finishes. Only the private buffers of the sealed
// deck and service layer can sleep. The normal approach staging can refill
// them, with no request, decoder or shader compilation on the way back.
const cold = new WeakMap(), waking = new WeakSet();

function trim(root, world, staged) {
  if (!root || root.visible) return;
  waking.delete(root);
  let queue = cold.get(root);
  if (!queue) {
    queue = [];
    root.traverse(mesh => {
      if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh) return;
      const g = mesh.geometry;
      for (const a of Object.values(g.attributes)) {
        if (!a.residentBytes) queue.push(a.data || a);
      }
      // A fixed cluster selection can keep the index in a compute bind
      // group across frames. Leave it and the bounds together.
      if (g.index && !fixedSources.has(g)) queue.push(g.index);
    });
    cold.set(root, queue);
    staged.delete(root);
    world.staticGroups.delete(root);
  }
  // Release after submission, a few meshes per frame. Never recycle into
  // a different geometry while a shadow pass could still reference it.
  for (let i = 0; i < 16 && queue.length; i++) {
    const source = queue.pop(), entry = world.buffers.get(source);
    if (!entry) continue;
    world.buffers.delete(source);
    entry.buffer.destroy();
  }
}

export function restBerth(port, world, staged, range) {
  // A 4x lens can bring fittings back as far out as 1,720 km.
  if (range > 2300000) trim(port.services?.root, world, staged);
  if (range > 300000) trim(port.hall, world, staged);
}

export function wakeBerth(port, stage) {
  for (const root of [port.services?.root, port.hall]) {
    if (!root) continue;
    if (cold.delete(root)) waking.add(root);
    // On a plotted approach the regular staged upload takes over.
    if (!waking.has(root)) continue;
    // A cancelled course must still finish staging on a manual approach.
    if (!stage) continue;
    if (!stage(root)) return true;
    waking.delete(root);
  }
  return false;
}
