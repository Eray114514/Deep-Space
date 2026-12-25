// The stones of river bars and shingle beaches, laid once and for all in tiles
// (tools/shingle-pack.mjs, tools/bake-shingle.mjs) that fit side by side any way
// round. Every tile of ground has one of the two beds of large stones, and over
// that everywhere the one of gravel, which lies high or low between them. Near the
// eye the stones are drawn one by one (webgpu/world/shingle-stones.js), further off
// and under water there is a picture of the same stones in the same places
// (terrain-wgsl.js).
//
// No three.js and no GPU in here: the tools read it too.
export const SHINGLE_TILE = 2.4;               // metres, as NEAR_TILE in terrain-scan-manifest.js
export const SHINGLE_DIRECTORY = '/assets/surfaces/shingle/';
export const SHINGLE_BEDS = ['cobble', 'shingle', 'gravel'];
export const GRAVEL = 2;
// What nothing and one mean in the picture's height, metres above the ground
export const SHINGLE_LOW = -0.055, SHINGLE_HIGH = 0.121;
// A stone is drawn as a thing from where it is this wide on the retina (half its
// width over its distance), and stands clear of the ground from so many times that.
export const SHINGLE_SHOWN = 0.0032, SHINGLE_CLEAR = 1.35;
// The widest stone that the picture's size channel can tell, half its width in metres
export const SHINGLE_WIDEST = 0.14;
export const STONE_WORDS = 12;
// Half the width of the smallest that the list has. The picture alone has those
// under it: they would be drawn for an eye less than two metres away.
export const SHINGLE_LEAST = 0.0065;

const RECORD = 11;     // sixteen-bit numbers to a stone in the file

/** The stones of all beds for the file: u v z a b c turn gx gy top seed. */
export function packStones(beds) {
  const total = beds.reduce((n, stones) => n + stones.length, 0), out = new Uint16Array(4 + 2 * beds.length + total * RECORD);
  out[0] = 0x4853; out[1] = beds.length; let at = 4;
  beds.forEach((stones) => { out[at++] = stones.length; });
  for (const stones of beds) for (const s of stones) {
    const put = (v, low, high) => { out[at++] = Math.round(Math.min(1, Math.max(0, (v - low) / (high - low))) * 65535); };
    put(s.u, 0, SHINGLE_TILE); put(s.v, 0, SHINGLE_TILE); put(s.z, -0.2, 0.2); put(s.a, 0, 0.3); put(s.b, 0, 0.3); put(s.c, 0, 0.3);
    put(s.turn, 0, Math.PI); put(s.gx, -1, 1); put(s.gy, -1, 1); out[at++] = s.seed & 0xffff;
    out[at++] = s.seed >>> 16;
  }
  return out.subarray(0, at);
}

/**
 * The same as the card reads them: { beds: [{ first, many, widths }], words }.
 * `widths` is half the width of each, the widest first.
 */
export function unpackStones(file) {
  const count = file[1], beds = []; let at = 4, first = 0;
  for (let k = 0; k < count; k++) { const many = file[at++]; beds.push({ first, many, widths: new Float32Array(many) }); first += many; }
  const words = new Uint32Array(first * STONE_WORDS), F = new Float32Array(words.buffer); let o = 0;
  for (const bed of beds) for (let i = 0; i < bed.many; i++, o += STONE_WORDS) {
    const take = (low, high) => low + file[at++] / 65535 * (high - low);
    F[o] = take(0, SHINGLE_TILE); F[o + 1] = take(0, SHINGLE_TILE); F[o + 2] = take(-0.2, 0.2);
    F[o + 4] = take(0, 0.3); F[o + 5] = take(0, 0.3); F[o + 6] = take(0, 0.3); F[o + 7] = take(0, Math.PI); F[o + 8] = take(-1, 1); F[o + 9] = take(-1, 1);
    words[o + 3] = file[at] + 65536 * file[at + 1]; at += 2; bed.widths[i] = F[o + 5];
    // how high its top is over the ground
    F[o + 10] = F[o + 2] + 0.94 * F[o + 6] + 0.25 * F[o + 5] * Math.hypot(F[o + 8], F[o + 9]);
  }
  return { beds, words };
}

// Which bed of large stones a tile of ground has
const mixed = (x, y, salt) => {
  let h = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h = Math.imul(h ^ (h >>> 13), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};
/** x and y count tiles along the ground's chart, modulo 1024 (uScanTile[0]). */
export const shingleBed = (x, y) => mixed(x & 1023, y & 1023, 47) & 1;
export const SHINGLE_BED_WGSL = /* wgsl */`
fn shingleMixed(x: u32, y: u32, salt: u32) -> u32 {
  var h = (x * 0x9e3779b1u) ^ (y * 0x85ebca77u) ^ salt;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du; h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return h ^ (h >> 16u);
}
fn shingleBed(tile: vec2f) -> i32 { let t = vec2u(vec2i(tile)) & vec2u(1023u); return i32(shingleMixed(t.x, t.y, 47u) & 1u); }
// How far a stone has come out of the picture, by half its width and its distance
fn shingleGrown(half: f32, away: f32) -> f32 { return smoothstep(1.0, ${SHINGLE_CLEAR}, half / (${SHINGLE_SHOWN} * max(away, 0.1))); }
`;

/**
 * A ball open below, as pebbleDome (materials/pebble-wgsl.js) wants its points:
 * `rings` from its top down to its rim, and `under` of them turning in below that.
 */
export function domeOf(segments, rings, under = 1) {
  const points = [1, 0, 0], index = [], ring = (r) => 1 + r * segments;
  for (let r = 1; r <= rings + under; r++) for (let k = 0; k < segments; k++) {
    const a = (k + 0.5 * (r & 1)) / segments * 2 * Math.PI, t = r <= rings ? r / rings * Math.PI / 2 : Math.PI * (0.5 + 0.29 * (r - rings) / under);
    points.push(r === rings ? 0 : Math.cos(t), Math.cos(a) * Math.sin(t), Math.sin(a) * Math.sin(t));
  }
  for (let k = 0; k < segments; k++) index.push(0, 1 + k, 1 + (k + 1) % segments);
  for (let r = 0; r < rings + under - 1; r++) for (let k = 0; k < segments; k++) {
    const n = (k + 1) % segments, a = ring(r) + k, b = ring(r) + n, c = ring(r + 1) + k, d = ring(r + 1) + n;
    // (every other ring is half a step round: ring r + 1 starts there when r is even)
    if ((r + 1) & 1) index.push(a, c, b, b, c, d); else index.push(a, c, d, a, d, b);
  }
  return { points: new Float32Array(points), index: new Uint16Array(index) };
}

// How much of the ground is beach, and how much of that is stones: landCover's rule
// (materials/land-cover-wgsl.js) as it is near by. at: metres from the middle of the
// world; h: over the sea.
export function beachAt(field, x, y, z, h, tilt) {
  const f = (a, b, c) => field.fieldAt(a, b, c), ramp = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const a = 1.6 * f(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3), b = f(y * 0.0027 + a, z * 0.0027 + a, x * 0.0027 + a);
  const c = f(z * 0.017 + b * 1.3, x * 0.017 + b * 1.3, y * 0.017 + b * 1.3), d = f(x * 0.094 + c * 1.1, y * 0.094 + c * 1.1, z * 0.094 + c * 1.1);
  const sheltered = f(x * 0.00071 + 13.6, y * 0.00071 + 13.6, z * 0.00071 + 13.6), top = 1.7 + 4.3 * (1 - sheltered);
  const strand = h < 0 ? 1 : (1 - ramp(top * 0.26, top * 1.12, h + (1.6 + 0.9 * top) * ((b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45))) * (1 - ramp(0.22, 0.46, tilt));
  return [strand, ramp(0.25, 0.75, ramp(0.10, 0.26, tilt + 0.10 * (sheltered - 0.5)) + 0.8 * ramp(top * 0.3, top * 0.55, h) * ramp(0.5, 0.7, c))];
}
export function stonyBeach(...at) { const [strand, stony] = beachAt(...at); return strand * stony; }
export const STONY_BEACH_WGSL = /* wgsl */`
fn stonyBeach(p: vec3f, h: f32, tilt: f32) -> f32 {
  let b = terrainField(p.yzx * 0.0027 + terrainField(p * 0.00041 + 5.3) * 1.6); let c = terrainField(p.zxy * 0.017 + b * 1.3); let d = terrainField(p * 0.094 + c * 1.1);
  let sheltered = terrainField(p * 0.00071 + 13.6); let top = 1.7 + 4.3 * (1.0 - sheltered);
  let strand = select((1.0 - smoothstep(top * 0.26, top * 1.12, h + (1.6 + 0.9 * top) * ((b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45))) * (1.0 - smoothstep(0.22, 0.46, tilt)), 1.0, h < 0.0);
  return strand * smoothstep(0.25, 0.75, smoothstep(0.10, 0.26, tilt + 0.10 * (sheltered - 0.5)) + 0.8 * smoothstep(top * 0.3, top * 0.55, h) * smoothstep(0.5, 0.7, c));
}
`;

export const PLOT_WGSL = /* wgsl */`
// terrainField, for what is laid out by the plot. That is counted afresh every 1024
// tiles, and so the lattice comes round there, after so many turns: without that all
// patterns broke off along a straight line across the country, every two kilometres.
fn plotGradient(p: vec3f, turns: f32) -> vec4f {
  let cell = floor(p); let f = p - cell; let a = cell - turns * floor(cell / turns); let b = cell + 1.0 - turns * floor((cell + 1.0) / turns);
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let dw = 30.0 * f * f * (1.0 - f) * (1.0 - f);
  let lo = vec4f(terrainHash(a), terrainHash(vec3f(a.x, b.y, a.z)), terrainHash(vec3f(a.xy, b.z)), terrainHash(vec3f(a.x, b.yz)));
  let hi = vec4f(terrainHash(vec3f(b.x, a.yz)), terrainHash(vec3f(b.xy, a.z)), terrainHash(vec3f(b.x, a.y, b.z)), terrainHash(b));
  let x = mix(lo, hi, w.x); let y = mix(x.xz, x.yw, w.y); let dx = hi - lo; let dxY = mix(dx.xz, dx.yw, w.y);
  return vec4f(vec3f(mix(dxY.x, dxY.y, w.z), mix(x.y - x.x, x.w - x.z, w.z), y.y - y.x) * dw, mix(y.x, y.y, w.z));
}
fn plotField(plot: vec3f, turns: f32, shift: f32) -> f32 { return plotGradient(plot * (turns / 1024.0) + shift, turns).w; }
fn plotWaves(plot: vec2f, turns: f32, own: f32) -> f32 { return plotGradient(vec3f(plot * (turns / 1024.0), own), turns).w; }
`;

// What the ground and the stones on it must agree on. Both have terrainField.
// plot: tiles along the chart; rel: how high the ground stands over the water;
// run: how far it is from it; fall: metres the water falls in one. On a beach the
// water is the sea, and run is shingleStrand of the place.
export const SHINGLE_GROUND_WGSL = /* wgsl */`${SHINGLE_BED_WGSL}${PLOT_WGSL}
// (its waves are thrown up twice as far as a river laps)
fn shingleStrand(h: f32, tilt: f32) -> f32 { return 0.5 * h / max(tilt, 0.03); }
// How high something has to lie to bury so much of the large stones, or of the
// gravel: their tops are nearly all at one height, a few stand well over that.
fn shingleOver(share: f32) -> f32 { let c = clamp(share, 0.002, 0.998); return 0.0166 - 0.0073 * log(1.0 - c) + 0.0125 * log(c); }
fn gravelOver(share: f32) -> f32 { let c = clamp(share, 0.002, 0.998); return 0.0084 - 0.0036 * log(1.0 - c) + 0.0085 * log(c); }
// Blown and trodden sand is never flat. xy: how it climbs, in metres to a tile; z: how high
fn shingleSwell(plot: vec2f) -> vec3f { let a = plotGradient(vec3f(plot * (2150.0 / 1024.0), 44.1), 2150.0); return vec3f(a.xy * 2.1, a.w - 0.5) * 0.045; }
// How high the gravel stands between the large stones, and the sand over both, in
// metres above the ground. What is coarse lies along the water and where it runs
// fast, what is fine behind that and in deep slack water, and in between bands of
// either run with the shore as the last floods left them. One goes over into the
// other in a metre here and three there: first the gaps fill, then the small ones
// go under, and the last great ones stand out of the sand by themselves. Where the
// shingle ends (laid: how much of the ground it is) it lies buried.
fn shingleLie(plot: vec2f, rel: f32, run: f32, fall: f32, laid: f32) -> vec2f {
  let n = plotWaves(plot, 174.0, 3.7); let m = plotWaves(plot, 543.0, 8.1); let frayed = plotWaves(plot, 1946.0, 33.7) - 0.5;
  let band = sin(max(run, 0.0) * 0.72 + 7.0 * n) * smoothstep(0.5, 3.0, run);
  let slack = 0.20 * smoothstep(0.4, 2.0, -rel) - 0.25 * smoothstep(0.004, 0.040, fall); let drift = plotWaves(plot, 297.0, 21.3);
  let fine = 0.50 * smoothstep(0.5, 14.0, run) + 0.16 * band + 1.9 * (n - 0.5) + 0.8 * (m - 0.5) + 0.25 * frayed + slack;
  let gravelly = 0.985 * smoothstep(0.0, 0.76, fine); let gravel = select(shingleOver(gravelly) - 0.006, -0.090, gravelly < 0.004);
  let sand = 0.52 * smoothstep(1.5, 14.0, run) - 0.10 * band + 2.0 * (drift - 0.5) + 0.7 * (m - 0.5) + 0.55 * frayed + slack + 0.9 * (1.0 - smoothstep(0.15, 0.95, laid));
  let wide = mix(0.30, 0.85, smoothstep(0.30, 0.66, n)); let sandy = mix(0.05 * smoothstep(1.0, 5.0, run), mix(0.972, 0.996, m), smoothstep(0.62 - wide, 0.62 + 0.55 * wide, sand));
  return vec2f(gravel, max(shingleOver(sandy), gravel + gravelOver(sandy)) + shingleSwell(plot).z * smoothstep(0.5, 0.95, sandy) + 0.20 * (1.0 - smoothstep(0.30, 0.62, laid)));
}
// The same where the ground is heaped against a great stone (ground-heaps.js). heap:
// how high, in metres, and from 1, where the water runs hard and has left only what
// is coarse, to -1 in the lee, where it drops its sand. The small ones fill the gaps
// there and bury the large ones the deeper the nearer they lie to the stone.
fn shingleHeaped(lie: vec2f, plot: vec2f, heap: vec2f) -> vec2f {
  if (heap.x <= 0.0) { return lie; }
  let hard = max(heap.y, 0.0); let slack = max(-heap.y, 0.0); let gravel = shingleOver(mix(mix(0.80, 0.30, hard), 0.985, slack)) - 0.006;
  return mix(lie, vec2f(gravel, gravel + gravelOver(mix(mix(0.30, 0.04, hard), 0.95, slack))), smoothstep(0.0, 0.030, heap.x * (0.4 + 1.2 * plotWaves(plot, 3174.0, 51.3))));
}
// Up to how high over the ground it is wet. The water laps, and is thrown up over
// a metre or two along it; further in it only stays in the shade between them.
fn shingleDamp(plot: vec2f, rel: f32, run: f32) -> f32 {
  let n = plotWaves(plot, 911.0, 3.3); return min(0.19 * (1.0 - max(run, 0.0) / (1.2 + 2.6 * n)), 0.13 + 0.28 * n - rel);
}
fn shingleWet(damp: f32, over: f32, soft: f32) -> f32 { return 1.0 - smoothstep(damp - soft, damp + soft, over); }
// Every river has the stones of its own hills: some blue and some brown, some dark
fn shingleTone(land: f32) -> vec3f {
  let k = clamp((land - 0.5) * 2.6 + 0.5, 0.0, 1.0); return mix(vec3f(0.84, 0.92, 0.99), vec3f(1.10, 1.0, 0.87), k) * (1.0 + 0.13 * sin(land * 41.0));
}
// Water fills the pores: a stone goes dark and its colour deep.
fn shingleSoaked(colour: vec3f, wet: f32) -> vec3f { return pow(colour, vec3f(1.0 + 0.42 * wet)) * (1.0 - 0.16 * wet); }
`;
