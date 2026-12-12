// CPU placement has already chosen the instances and their overlapping
// LODs. A compute dispatch per small species, variant and shadow cascade
// costs more than drawing its triangles. The two thresholds only change
// submission strategy, never the active prefix or its visibility range.
const ENTER_CULL = 96 * 1024;
const LEAVE_CULL = 64 * 1024;

export function publishScanBatch(mesh, kind) {
  mesh.visible = mesh.count > 0;
  if (!mesh.visible) return;

  const { geometry, userData } = mesh;
  const elements = geometry.index?.count ?? geometry.attributes.position.count;
  const threshold = userData.vegetationKind ? LEAVE_CULL : ENTER_CULL;
  userData.vegetationKind = elements * mesh.count >= threshold * 3 ? kind : null;

  // Both paths share the same source buffers. Upload only the live prefix.
  publish(mesh.instanceMatrix, mesh.count);
  publish(mesh.instanceColor, mesh.count);
}

function publish(attribute, count) {
  attribute.clearUpdateRanges();
  const components = count * attribute.itemSize;
  attribute.addUpdateRange(0, components);
  attribute.needsUpdate = true;
  // This is the entire draw, even for a newly allocated buffer or after
  // skipped frames. Ordinary dirty ranges cannot make that guarantee.
  attribute.liveComponents = components;
  attribute.liveVersion = attribute.version;
}
