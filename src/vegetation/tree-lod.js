// How the tree field chooses a level of detail: by how tall a tree stands on
// the screen, not by how far off it is. A tree `ref` metres tall, on a screen
// whose focal length is 1200 pixels, changes level at the metres written in
// farflora.js; one twice as tall holds each level twice as far, a sapling
// gives it up at half the distance, and a longer lens or a larger screen
// pushes every change out with it. `min` and `max` bound that, so that the
// buffers of a level, sized for a view, always hold it.
//
// Two neighbouring levels draw the same tree across a band, the last `1 -
// band` of the nearer one's reach, and hand it over card by card: no tree
// changes level in one frame, and none is seen through a screen of dots.
// Shadow casters change at one distance, `shadow` of the way.
//
// Past `handover` (metres, for the reference tree) a tree is a picture of
// itself (tree-impostor.js). Past `thin` of the field's reach the pictures
// thin out one at a time, each drawing in to its foot over `thinBand` of the
// share kept, over ground that is by then painted as the canopy they made.
export const TREE_LOD = {
  ref: 30, min: 0.4, max: 2.0, band: 0.88, shadow: 0.88,
  handover: 400, thin: 0.6, thinBand: 0.12,
  // Pictures cast shadows out to here (metres from the eye, a tree's own
  // share of the last `shadowFade` either way). Past it the ground under them
  // is painted as canopy, shade and all, and wants no shadow on top of that.
  shadowReach: 1500, shadowFade: 350,
  // The steepest ground the foot of a trunk is fitted to, metres up to a metre
  // along (vegetation-cull-wgsl.js writes how steep, farflora-wgsl.js reads it).
  climb: 2.5,
};

// Each LOD has its own outline. Include splayed limbs and the sunk root,
// and keep the result for all camera and shadow passes using this mesh.
const treeBounds = new WeakMap();
export function treeCylinder(geometry) {
  const cached = treeBounds.get(geometry);
  if (cached) return cached;
  const p = geometry.attributes.position;
  let low = Infinity, high = -Infinity, radial = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    low = Math.min(low, y);
    high = Math.max(high, y);
    radial = Math.max(radial, x * x + z * z);
  }
  const bounds = { center: (low + high) / 2, half: (high - low) / 2, radius: Math.sqrt(radial) };
  treeBounds.set(geometry, bounds);
  return bounds;
}
