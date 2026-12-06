// How the tree field chooses a level of detail: by how tall a tree stands on
// the screen, not by how far off it is. A tree `ref` metres tall, on a screen
// whose focal length is 1200 pixels, changes level at the metres written in
// farflora.js; one twice as tall holds each level twice as far, a sapling
// gives it up at half the distance, and a longer lens or a larger screen
// pushes every change out with it. `min` and `max` bound that, so that the
// buffers of a level, sized for a view, always hold it.
//
// Two neighbouring levels draw the same tree across a band, the last `1 -
// band` of the nearer one's reach, and share its pixels by an ordered dither:
// no tree changes level in one frame. Shadow casters change at one distance,
// `shadow` of the way.
//
// Past `handover` (metres, for the reference tree) a tree is a picture of
// itself (tree-impostor.js). Past `thin` of the field's reach the pictures
// thin out one at a time, each fading over `thinBand` of the share kept, over
// ground that is by then painted as the canopy they made.
export const TREE_LOD = {
  ref: 30, min: 0.4, max: 2.0, band: 0.76, shadow: 0.88,
  handover: 400, thin: 0.6, thinBand: 0.12,
  // Pictures cast shadows out to here (metres from the eye, a tree's own
  // share of the last `shadowFade` either way). Past it the ground under them
  // is painted as canopy, shade and all, and wants no shadow on top of that.
  shadowReach: 1500, shadowFade: 350,
};
