// Runs in the page. A parent can request a split while all four children are
// invisible. Count the parent intersecting the camera frustum, not the jobs.
// Bounding spheres are conservative and do not account for occlusion by ridges.
export function installSurfaceWaitProbe() {
  const planet = NMS._planet(0);
  const tree = planet.lod;
  const { camera } = NMS._internals;
  const { Vector3 } = NMS._THREE;
  const right = new Vector3(), up = new Vector3(), delta = new Vector3();
  const original = tree.onSplitWait;
  let frame = -1, pending, tanX, tanY, scaleX, scaleY;
  const rows = [];
  tree.onSplitWait = (node, ready) => {
    if (tree._frame !== frame) {
      frame = tree._frame;
      planet.worldOffsetToLocal(right.set(1, 0, 0).applyQuaternion(camera.quaternion), right);
      planet.worldOffsetToLocal(up.set(0, 1, 0).applyQuaternion(camera.quaternion), up);
      tanX = 1 / camera.projectionMatrix.elements[0];
      tanY = 1 / camera.projectionMatrix.elements[5];
      scaleX = Math.hypot(1, tanX);
      scaleY = Math.hypot(1, tanY);
      pending = { unrequested: 0, building: 0, balancing: 0, central: 0, offscreen: 0, largestCellPx: 0 };
    }
    const sphere = node.mesh.geometry.boundingSphere;
    delta.copy(node.mesh.position).add(sphere.center).sub(tree.camLocal);
    const x = Math.abs(delta.dot(right)), y = Math.abs(delta.dot(up)), z = delta.dot(tree.viewForward);
    const r = sphere.radius;
    if (z + r <= 0 || x > z * tanX + r * scaleX || y > z * tanY + r * scaleY) {
      pending.offscreen++;
      return;
    }
    if (!node.children) pending.unrequested++;
    else if (ready) pending.balancing++;
    else pending.building++;
    if (x < z * tanX * .5 && y < z * tanY * .5) pending.central++;
    const cellPx = tree.focalPx * node.size / (node.gridCells * Math.max(1, delta.length()));
    pending.largestCellPx = Math.max(pending.largestCellPx, cellPx);
  };
  window.surfaceWaitProbe = {
    capture(time) {
      rows.push({ time, queue: tree.pendingBuilds, ground: tree.groundLodDeficit,
        ...(tree._frame === frame && pending) });
    },
    finish(end) {
      tree.onSplitWait = original;
      delete window.surfaceWaitProbe;
      const totals = { waitingMs: 0, parentSeconds: 0, unrequestedSeconds: 0, balanceSeconds: 0, centralSeconds: 0,
        groundMs: 0, worstCellPx: 0, peakParents: 0 };
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i], ms = (rows[i+1]?.time ?? end) - row.time;
        const count = (row.unrequested || 0) + (row.building || 0) + (row.balancing || 0);
        if (count) totals.waitingMs += ms;
        if (row.ground) totals.groundMs += ms;
        totals.parentSeconds += count * ms / 1000;
        totals.unrequestedSeconds += (row.unrequested || 0) * ms / 1000;
        totals.balanceSeconds += (row.balancing || 0) * ms / 1000;
        totals.centralSeconds += (row.central || 0) * ms / 1000;
        totals.peakParents = Math.max(totals.peakParents, count);
        totals.worstCellPx = Math.max(totals.worstCellPx, row.largestCellPx || 0);
      }
      return { totals, rows };
    },
  };
}
