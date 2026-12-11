// Only one world can use the full atmosphere and cloud integrator. In
// orbit a small moon can be closer than the planet filling the view.
// Physics, local weather and terrain must keep their own reference body.
export function atmosphereBody(bodies, nearest, previous, eye, camera) {
  if (!nearest) return null;
  // Protect the entire local shell, including looking up and away from it.
  const shell = nearest.R + Math.max(nearest.atmoHeight || 0, nearest.R * 0.18);
  if (eye.distanceToSquared(nearest.posUniv) <= shell * shell) return nearest;
  const { x, y, z, w } = camera.quaternion;
  const fx = -2 * (x * z + w * y), fy = 2 * (w * x - y * z), fz = 2 * (x * x + y * y) - 1;
  const half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.hypot(1, camera.aspect) / camera.zoom);
  let best = nearest, bestScore = 0.01;
  for (const body of bodies) {
    if (!body.atmoMesh || body.isGasGiant || body.type === 'artificialHabitat' || body.group?.visible === false) continue;
    const dx = body.posUniv.x - eye.x, dy = body.posUniv.y - eye.y, dz = body.posUniv.z - eye.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance <= body.R) return body;
    const size = body.R / distance;
    if (size < 0.009) continue;
    // Approximate the fraction of the apparent radius inside the view.
    // A small preference for the current planet prevents the two histories
    // swapping on every frame near a tie.
    const radius = Math.asin(size);
    const cosine = (dx * fx + dy * fy + dz * fz) / distance;
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine)));
    const visible = Math.min(radius, (half + radius - angle) * 0.5);
    const score = visible * (body === previous ? 1.1 : 1);
    if (score > bestScore) { bestScore = score; best = body; }
  }
  return best;
}
