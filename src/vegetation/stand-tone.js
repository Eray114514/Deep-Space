// The colour of a wood from stand to stand. A forest is not one green: damp
// hollows are deep and cool, dry shoulders olive to straw, high woods greyed
// by lichen and wind. One field of the planet, evaluated where the tree
// stands by the meshes and the pictures, and per pixel by the ground that is
// painted as canopy past them, so a stand keeps its colour at any distance.
//
// Multiplies leaf albedo. `high` is how near the tree line the place is
// (0..1), `k` how much of it a world takes: alien foliage keeps its own hues.
export const STAND_TONE_WGSL = /* wgsl */`
fn standTone(p: vec3f, high: f32, k: f32) -> vec3f {
  if (k <= 0.0) { return vec3f(1.0); }
  // country about a kilometre across, then the stands in it
  let a = p * 0.0067;
  let fold = sin(a + a.yzx * 0.64 + sin(a.zxy * 1.83));
  let b = p * 0.029;
  let grain = sin(b + b.zxy * 0.71 + fold * 1.4);
  let dry = dot(fold, vec3f(0.30, 0.25, 0.20)) + dot(grain, vec3f(0.13, 0.15, 0.10));
  var tone = mix(vec3f(1.0), vec3f(0.66, 0.79, 0.90), smoothstep(0.02, 0.52, -dry));
  tone = mix(tone, vec3f(1.21, 1.05, 0.84), smoothstep(0.06, 0.62, dry));
  tone = mix(tone, vec3f(1.02, 0.84, 1.36), high * 0.75);
  return mix(vec3f(1.0), tone, k);
}
// A few trees of any wood have turned, or stand dead.
fn treeTone(rand: f32, k: f32) -> vec3f {
  let lot = fract(rand * 61.7);
  let turned = select(vec3f(1.0), vec3f(1.62, 0.84, 0.70), lot < 0.010);
  return mix(vec3f(1.0), select(turned, vec3f(1.38, 0.84, 1.25), lot > 0.990), k);
}
`;

// What a crown keeps of its leaves' brightness once they can no longer be told
// apart. Leaves stand in each other's shade; close to, the shadows show it,
// and from across a valley neither the pictures nor the shadow maps do.
export const CROWN_DEPTH = 0.64;
export const CROWN_NEAR = 40, CROWN_FAR = 420;   // metres over which that comes in

// The heights between which a world's woods turn grey, from its own height
// scale: where landT passes the two values the ground's canopy uses.
export const STAND_HIGH = [0.27, 0.47];
export function standHeights(planet) {
  const at = (t) => {
    let lo = -2000, hi = 20000;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (planet.landT(mid) < t) lo = mid; else hi = mid;
    }
    return hi;
  };
  // (a stand-in planet without a height scale has no high woods)
  return planet.landT ? STAND_HIGH.map(at) : [1e6, 2e6];
}
export const standStrength = (planet) => (planet.type === 'lush' || planet.type === 'ocean' ? 1 : 0);
