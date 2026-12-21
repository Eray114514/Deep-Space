import { Matrix4 } from 'three';

// Predict Object3D.updateWorldMatrix(true, false) without consuming dirty
// flags while a frame is still waiting for its programs. Since r188, updating
// any ancestor also forces a child with a manually maintained local matrix.
export function pendingWorldMatrix(object) {
  const chain = [];
  for (let node = object; node; node = node.parent) chain.push(node);
  const world = new Matrix4(), local = new Matrix4();
  let force = false;
  for (let i = chain.length - 1; i >= 0; i--) {
    const node = chain[i];
    force ||= node.matrixAutoUpdate || node.matrixWorldNeedsUpdate;
    if (!force || !node.matrixWorldAutoUpdate) world.copy(node.matrixWorld);
    else world.multiply(node.matrixAutoUpdate
      ? local.compose(node.position, node.quaternion, node.scale) : node.matrix);
  }
  return world;
}
