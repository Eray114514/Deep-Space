// The colour of a wood from stand to stand. A forest is not one green: damp
// hollows are deep and cool, dry shoulders olive to straw, high woods greyed
// by lichen and wind. One field of the planet, evaluated where the tree
// stands by the meshes and the pictures, and per pixel by the ground that is
// painted as canopy past them, so a stand keeps its colour at any distance.
//
// Multiplies leaf albedo. `high` is how near the tree line the place is
// (0..1), `k` how much of it a world takes: alien foliage keeps its own hues.
// The stands are as far apart as conifers and broad leaves are: with less, a
// forest seen from the air is one flat sheet, like water.
//
// Within a stand no two trees are the same green (treeTone): one is darker
// than the next, one yellower. A few have turned, or stand dead. (A cool one is
// bluer, but keeps its red: with less of that a leaf is no plant's green. What a
// damp stand, a cool tree and the shade take of it comes together, and one crown of
// emerald among the olive ones is all one sees.)
const SHADE = 0.50, WARMTH = [0.44, 0.10, -0.46], COOL = [0.16, 0.06, -0.42], BRONZE = [0.26, -0.10, 0.20], TURNED = [1.62, 0.84, 0.70], DEAD = [1.38, 0.84, 1.25], FEW = 0.016;
// Patches within patches, from a noise that runs no way more than another: sines
// laid over each other, however they are turned, weave a cloth, and from ten
// kilometres up every forest was one. Each size is bent by the one above it, so
// that the edges fray. [metres, share]
const PATCHES = [[5200, 0.36], [2300, 0.46], [980, 0.46], [410, 0.42], [170, 0.32]];
export const STAND_TONE_WGSL = /* wgsl */`
fn standCorner(c: vec3i, p: vec3f) -> f32 {
  let q = 0.6 - dot(p, p); if (q <= 0.0) { return 0.0; }
  let u = vec3u(c) * vec3u(0x8da6b343u, 0xd8163841u, 0xcb1ab31fu);
  var n = u.x ^ u.y ^ u.z; n = (n ^ (n >> 15u)) * 0x2c1b3c6du; n = (n ^ (n >> 12u)) * 0x297a2d39u; n ^= n >> 15u;
  let g = vec3f(vec3u(n, n >> 10u, n >> 20u) & vec3u(1023u)) / 511.5 - 1.0;
  return q * q * q * q * dot(g, p);
}
fn standPatch(x: vec3f) -> f32 {
  let i = floor(x + dot(x, vec3f(1.0 / 3.0))); let a = x - i + dot(i, vec3f(1.0 / 6.0)); let c = vec3i(i);
  let g = step(a.yzx, a); let l = 1.0 - g; let first = min(g, l.zxy); let second = max(g, l.zxy);
  return 32.0 * (standCorner(c, a) + standCorner(c + vec3i(first), a - first + 1.0 / 6.0)
    + standCorner(c + vec3i(second), a - second + 1.0 / 3.0) + standCorner(c + 1, a - 0.5));
}
fn standTone(p: vec3f, high: f32, k: f32) -> vec3f {
  if (k <= 0.0) { return vec3f(1.0); }
  var own = 0.0;
  var dry = 0.0;${PATCHES.map(([metres, share], i) => `
  own = standPatch(p * ${(1 / metres).toPrecision(7)} + vec3f(0.45, -0.45, 0.0) * own + ${(1.7 * i).toFixed(1)});
  dry += ${share} * own;`).join('')}
  var tone = mix(vec3f(1.0), vec3f(0.61, 0.70, 0.77), smoothstep(0.0, 0.52, -dry));
  tone = mix(tone, vec3f(1.40, 1.21, 0.92), smoothstep(0.0, 0.52, dry));
  tone = mix(tone, vec3f(1.02, 0.84, 1.36), high * 0.75);
  return mix(vec3f(1.0), tone, k);
}
fn treeTone(rand: f32, k: f32) -> vec3f {
  let lot = fract(rand * 61.7);
  let warmth = fract(rand * 8.31) - 0.5;
  let own = (1.0 + ${SHADE} * (fract(rand * 23.9) - 0.5)) * (1.0 + select(vec3f(${COOL.join(', ')}), vec3f(${WARMTH.join(', ')}), warmth > 0.0) * warmth) * (1.0 + vec3f(${BRONZE.join(', ')}) * (fract(rand * 97.3) - 0.5));
  let turned = select(own, vec3f(${TURNED.join(', ')}), lot < ${FEW});
  return mix(vec3f(1.0), select(turned, vec3f(${DEAD.join(', ')}), lot > 1.0 - ${FEW}), k);
}
`;
// The same for whoever paints trees rather than draws them (canopy-tile.js).
export function treeTone(rng) {
  const lot = rng(), shade = rng() - 0.5, warmth = rng() - 0.5, bronze = rng() - 0.5;
  return lot < FEW ? TURNED : lot > 1 - FEW ? DEAD : (warmth > 0 ? WARMTH : COOL).map((v, k) => (1 + SHADE * shade) * (1 + v * warmth) * (1 + BRONZE[k] * bronze));
}

// What a crown seen whole keeps of its leaves' brightness, which stand in each
// other's shade: for the canopy painted on the ground, that starts from the mean
// colour of a crown, and for WebGL. Under WebGPU a tree's own light has that shade.
export const CROWN_DEPTH = 0.67;
// A tree must be as bright at one level of detail as at the next. A crown of
// fewer, larger cards is made of its outer leaves and closes over the dark
// between them: left alone, every level comes out brighter than the one before.
export const LEVEL_LIGHT = { near: 1.2, mid: 1.13, far: 0.8 };
export const CROWN_NEAR = 40, CROWN_FAR = 420;   // metres over which leaves run together into a crown

// The heights between which a world's woods turn grey: where the height scale
// of the ground's canopy passes these two values. On a solved landform that
// scale is 0.71 at the snow line, on the others it is landT.
export const STAND_HIGH = [0.27, 0.47];
export function standHeights(planet) {
  const snow = planet.landform ? planet.pal?.snowLine : Infinity;
  if (snow < 1e8) return STAND_HIGH.map((t) => (planet.seaLevel || 0) + t / 0.71 * snow);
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
