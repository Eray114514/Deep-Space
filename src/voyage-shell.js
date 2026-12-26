// The skin of bent space a voyage wears. It is not a glow laid over the ship:
// it is a surface, found by marching a distance field of the real hull, and
// what is seen through it is the finished picture, displaced, and once more
// beside it, fainter, off its second face. Silk runs aft along it, and the light
// it gathers is a caustic worked out from the same waves, so bright threads and
// bends belong together. While the drive charges there is only current crawling
// over the plating; in the last moments the skin is laid on her from the bow aft.
// Runs on the whole picture, after the ship is drawn and before the lens glow.
// HALCYON body coordinates, metres, nose at -Z.
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { toGLSL } from './halcyon/ship/exhaust-shader.js';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';

const CELL = .5, SIZE = [72, 30, 96], ORIGIN = [-18, -5, -25], NEAREST = -2, SPAN = 10;
const STERN = 16.6;

/** Signed metres to the hull, on a grid. parts: [{ geometry, matrix }] */
export function hullField(parts) {
  const [nx, ny, nz] = SIZE, count = nx * ny * nz, FAR = 1e9;
  const field = new Float64Array(count).fill(FAR);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const mark = (x, y, z) => {
    const i = Math.floor((x - ORIGIN[0]) / CELL), j = Math.floor((y - ORIGIN[1]) / CELL), k = Math.floor((z - ORIGIN[2]) / CELL);
    if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) field[(k * ny + j) * nx + i] = 0;
  };
  for (const { geometry, matrix } of parts) {
    const at = geometry.attributes.position, index = geometry.index, n = index ? index.count : at.count;
    for (let f = 0; f < n; f += 3) {
      [a, b, c].forEach((v, o) => v.fromBufferAttribute(at, index ? index.getX(f + o) : f + o).applyMatrix4(matrix));
      const m = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (CELL * .6)));
      for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) {
        const u = i / m, v = j / m, w = 1 - u - v;
        mark(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
      }
    }
  }
  // Inside is where hull stands on five sides of six: she is open at the
  // hatches and nozzles, so nothing can be told by filling in from outside.
  const walls = new Uint8Array(count);
  const look = (start, stride, n) => {
    for (const [from, step] of [[0, 1], [n - 1, -1]]) {
      let met = 0;
      for (let q = 0; q < n; q++) {
        const o = start + (from + q * step) * stride;
        if (!field[o]) met = 1;
        walls[o] += met;
      }
    }
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) look((k * ny + j) * nx, 1, nx);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) look(k * ny * nx + i, nx, ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) look(j * nx + i, nx * ny, nz);
  // Exact squared distances, one axis at a time (Felzenszwalb).
  const line = new Float64Array(100), hull = new Int32Array(100), cut = new Float64Array(101);
  const sweep = (start, stride, n) => {
    for (let q = 0; q < n; q++) line[q] = field[start + q * stride];
    let k = 0;
    hull[0] = 0; cut[0] = -FAR; cut[1] = FAR;
    for (let q = 1; q < n; q++) {
      let s;
      while ((s = (line[q] + q * q - line[hull[k]] - hull[k] ** 2) / (2 * (q - hull[k]))) <= cut[k]) k--;
      hull[++k] = q; cut[k] = s; cut[k + 1] = FAR;
    }
    for (let q = 0, p = 0; q < n; q++) {
      while (cut[p + 1] < q) p++;
      field[start + q * stride] = (q - hull[p]) ** 2 + line[hull[p]];
    }
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) sweep((k * ny + j) * nx, 1, nx);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) sweep(k * ny * nx + i, nx, ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sweep(j * nx + i, nx * ny, nz);
  for (let o = 0; o < count; o++) field[o] = Math.sqrt(field[o]) * CELL * (walls[o] < 5 ? 1 : -1) - (walls[o] < 5 ? CELL * .5 : 0);
  // Round the steps of the grid off, or light pools on them in squares.
  for (let pass = 0; pass < 2; pass++) for (const stride of [1, nx, nx * ny]) {
    let before = field[0];
    for (let o = 0; o < count; o++) {
      const here = field[o], next = field[Math.min(count - 1, o + stride)], last = stride === 1 ? before : field[Math.max(0, o - stride)];
      before = here;
      field[o] = .25 * last + .5 * here + .25 * next;
    }
  }
  const data = new Uint8Array(count);
  for (let o = 0; o < count; o++) {
    const signed = field[o];
    data[o] = Math.round(255 * Math.min(1, Math.max(0, (signed - NEAREST) / SPAN)));
  }
  const texture = new THREE.Data3DTexture(data, nx, ny, nz);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.name = 'HALCYON distance field';
  texture.needsUpdate = true;
  return texture;
}

/** The same distance on the processor, for tracing paths round her. */
export function hullSampler({ image: { data } }) {
  const [nx, ny, nz] = SIZE, side = (x, n) => Math.max(0, Math.min(n - 1.001, x));
  return (x, y, z) => {
    const i = side((x - ORIGIN[0]) / CELL - .5, nx), j = side((y - ORIGIN[1]) / CELL - .5, ny), k = side((z - ORIGIN[2]) / CELL - .5, nz);
    const a = Math.floor(i), b = Math.floor(j), c = Math.floor(k), u = i - a, v = j - b, w = k - c, o = (c * ny + b) * nx + a, up = nx * ny;
    const low = (data[o] * (1 - u) + data[o + 1] * u) * (1 - v) + (data[o + nx] * (1 - u) + data[o + nx + 1] * u) * v;
    const high = (data[o + up] * (1 - u) + data[o + up + 1] * u) * (1 - v) + (data[o + up + nx] * (1 - u) + data[o + up + nx + 1] * u) * v;
    const over = Math.hypot(Math.max(0, ORIGIN[0] - x, x - ORIGIN[0] - nx * CELL), Math.max(0, ORIGIN[1] - y, y - ORIGIN[1] - ny * CELL), Math.max(0, ORIGIN[2] - z, z - ORIGIN[2] - nz * CELL));
    return (low * (1 - w) + high * w) / 255 * SPAN + NEAREST + over;
  };
}

/* A tile of running water. R: light that fell through the waves and gathered
   (square root of its density over 12), GB: slope of the waves, A: height. */
let water = null;
export function voyageWater() {
  if (water) return water;
  const n = 512, mask = n - 1, count = n * n, waves = 40;
  let seed = 40961;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const cosine = Float32Array.from({ length: n }, (_, i) => Math.cos(2 * Math.PI * i / n));
  const height = new Float32Array(count), gx = new Float32Array(count), gy = new Float32Array(count);
  let bend = 0;
  for (let w = 0; w < waves; w++) {
    // Whole periods only, so the tile has no seam.
    const size = 2 + 21 * (w / waves) ** 1.35, turn = random() * Math.PI;
    const kx = Math.round(size * Math.cos(turn)), ky = Math.round(size * Math.sin(turn)), k = Math.hypot(kx, ky);
    if (!k) continue;
    const phase = Math.floor(random() * n), a = k ** -1.95 * (.6 + .8 * random()), s = 2 * Math.PI / n;
    bend += .5 * (a * (k * s) ** 2) ** 2;
    for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++, o++) {
      const at = (kx * i + ky * j + phase) & mask, slope = -a * s * cosine[(at - n / 4) & mask];
      height[o] += a * cosine[at];
      gx[o] += slope * kx;
      gy[o] += slope * ky;
    }
  }
  // Drop light through it onto a floor set where the waves come to a focus.
  const floor = 1.25 / Math.sqrt(bend), fallen = new Float32Array(count), SUB = 3;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = j * n + i, r = j * n + ((i + 1) & mask), d = ((j + 1) & mask) * n + i, e = ((j + 1) & mask) * n + ((i + 1) & mask);
    for (let b = 0; b < SUB; b++) for (let a = 0; a < SUB; a++) {
      const u = a / SUB, v = b / SUB, p = (1 - u) * (1 - v), q = u * (1 - v), s = (1 - u) * v, t = u * v;
      const x = i + u + floor * (p * gx[o] + q * gx[r] + s * gx[d] + t * gx[e]) + n * 8;
      const y = j + v + floor * (p * gy[o] + q * gy[r] + s * gy[d] + t * gy[e]) + n * 8;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const l = x0 & mask, m = (x0 + 1) & mask, g = (y0 & mask) * n, h = ((y0 + 1) & mask) * n;
      fallen[g + l] += (1 - fx) * (1 - fy); fallen[g + m] += fx * (1 - fy);
      fallen[h + l] += (1 - fx) * fy; fallen[h + m] += fx * fy;
    }
  }
  let steep = 0, tall = 0;
  for (let o = 0; o < count; o++) { steep = Math.max(steep, Math.abs(gx[o]), Math.abs(gy[o])); tall = Math.max(tall, Math.abs(height[o])); }
  const data = new Uint8Array(count * 4), byte = x => Math.round(255 * Math.min(1, Math.max(0, x)));
  for (let o = 0; o < count; o++) {
    data[o * 4] = byte(Math.sqrt(fallen[o] / (SUB * SUB) / 12));
    data[o * 4 + 1] = byte(.5 + .5 * gx[o] / steep);
    data[o * 4 + 2] = byte(.5 + .5 * gy[o] / steep);
    data[o * 4 + 3] = byte(.5 + .5 * height[o] / tall);
  }
  water = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  water.wrapS = water.wrapT = THREE.RepeatWrapping;
  water.magFilter = THREE.LinearFilter;
  water.minFilter = THREE.LinearMipmapLinearFilter;
  water.generateMipmaps = true;
  water.colorSpace = THREE.NoColorSpace;
  water.name = 'voyage water';
  water.needsUpdate = true;
  return water;
}

export const SHELL_LAYOUT = [
  ['uEye', 'vec4f'],     // camera, pixels per radian
  ['uRight', 'vec4f'],   // camera axes scaled to the edge of the picture, tan of half its width
  ['uUp', 'vec4f'],      // and of half its height
  ['uAhead', 'vec4f'],   // view direction, 1 when the hull is seen from outside
  ['uTime', 'vec4f'],    // seconds, charge, rush, surge
  ['uFlow', 'vec4f'],    // metres the skin has run, its lip, how far aft it has come, how far aft it has gone again
  ['uLook', 'vec4f'],    // metres of displacement, light in the skin, how much of it there is, current on the hull
  ['uRing', 'vec4f'],    // vanishing point in the picture, radius, strength
  ['uSunA', 'vec4f'], ['uSunB', 'vec4f'],     // direction, strength
  ['uTintA', 'vec4f'], ['uTintB', 'vec4f'],
];

/** Metres from a point to the hull; the backend gives hullAt(unit). */
export const hullDistanceSource = /* wgsl */`
fn hullDistance(p: vec3f) -> f32 {
  // Astern the outline is drawn out, so the skin closes in a long tail.
  let z: f32 = min(p.z, ${STERN}) + max(0.0, p.z - ${STERN})*.30;
  let size: vec3f = vec3f(${SIZE.map(n => (n * CELL).toFixed(1)).join(', ')});
  let q: vec3f = (vec3f(p.x, p.y, z) - vec3f(${ORIGIN.map(v => v.toFixed(1)).join(', ')}))/size;
  let over: vec3f = max(vec3f(0.0), abs(q - vec3f(.5)) - vec3f(.5))*size;
  return hullAt(clamp(q, vec3f(0.0), vec3f(1.0)))*${SPAN.toFixed(1)} + ${NEAREST.toFixed(1)} + length(over);
}
`;

/* Each backend gives: sceneAt(ndc), hullAt(unit), fogAt(unit), waterAt(uv, lod). */
export const shellSource = /* wgsl */`
${hullDistanceSource}// Metres outside the skin. h: metres outside the hull. It is a sheet a hand's
// breadth off her, laid on from the bow aft behind a lip that stands higher.
fn skinForm(p: vec3f, h: f32) -> f32 {
  let run: f32 = U.uFlow.x;
  let roll: vec4f = fogAt(vec3f(p.x*.026, p.y*.032, p.z*.0068 - run*.0068));
  let aft: f32 = smoothstep(-21.0, 13.0, p.z);
  let laid: f32 = smoothstep(.0, 5.0, U.uFlow.z - p.z);
  let lip: f32 = (U.uFlow.z - p.z - 2.2)/2.4;
  let swell: f32 = (roll.w - .48)*(.10 + .34*aft);
  let lift: f32 = mix(.20, .34, aft) + .20*U.uTime.w + swell + U.uFlow.y*exp(-lip*lip);
  return h - lift*laid + .4*(1.0 - laid) + .55*max(0.0, U.uFlow.w - p.z);
}
fn skinAt(p: vec3f) -> f32 { return skinForm(p, hullDistance(p)); }
fn toPicture(p: vec3f) -> vec2f {
  let r: vec3f = p - U.uEye.xyz;
  let depth: f32 = max(.5, dot(r, U.uAhead.xyz));
  let right: vec3f = U.uRight.xyz/(U.uRight.w*U.uRight.w);
  let up: vec3f = U.uUp.xyz/(U.uUp.w*U.uUp.w);
  return vec2f(dot(r, right), dot(r, up))/depth;
}
// Silk drawn out along her: two layers slide over each other, some
// twenty times as long as they are wide. x: light it gathers, yzw: how it tilts the skin.
fn silk(p: vec3f, w: vec3f, lod: f32) -> vec4f {
  let run: f32 = U.uFlow.x;
  let a: f32 = (p.z - run)*.0032;
  let b: f32 = (p.z - run*.84)*.0053 + .31;
  let topA: vec4f = waterAt(vec2f(a, p.x*.076), lod);
  let topB: vec4f = waterAt(vec2f(b, p.x*.131 + .43), lod + .6);
  let sideA: vec4f = waterAt(vec2f(a + .37, p.y*.080 + .2), lod);
  let sideB: vec4f = waterAt(vec2f(b + .19, p.y*.137 + .7), lod + .6);
  let foreA: vec4f = waterAt(vec2f(p.x*.05, p.y*.05 + U.uTime.x*.05), lod);
  let foreB: vec4f = waterAt(vec2f(p.x*.08 + .3, p.y*.08 - U.uTime.x*.07), lod + .6);
  let gather: vec3f = vec3f(min(sideA.x, sideB.x), min(topA.x, topB.x), min(foreA.x, foreB.x));
  let light: f32 = dot(gather, w);
  let top: vec2f = topA.yz + .6*topB.yz - vec2f(.8);
  let side: vec2f = sideA.yz + .6*sideB.yz - vec2f(.8);
  let fore: vec2f = foreA.yz + .6*foreB.yz - vec2f(.8);
  let tilt: vec3f = w.y*vec3f(top.y, 0.0, .05*top.x) + w.x*vec3f(0.0, side.y, .05*side.x) + w.z*vec3f(fore.x, fore.y, 0.0);
  return vec4f(light*light*12.0, tilt);
}
fn arcHash(p: vec3f) -> f32 {
  let q: vec3f = fract(p*vec3f(.1031, .1030, .0973));
  let r: vec3f = q + dot(q, q.yzx + vec3f(33.33));
  return fract((r.x + r.y)*r.z);
}
fn arcNoise(p: vec3f) -> f32 {
  let i: vec3f = floor(p);
  let f: vec3f = p - i;
  let u: vec3f = f*f*f*(f*(f*6.0 - vec3f(15.0)) + vec3f(10.0));
  let low: vec4f = vec4f(arcHash(i), arcHash(i + vec3f(1.0, 0.0, 0.0)), arcHash(i + vec3f(0.0, 1.0, 0.0)), arcHash(i + vec3f(1.0, 1.0, 0.0)));
  let high: vec4f = vec4f(arcHash(i + vec3f(0.0, 0.0, 1.0)), arcHash(i + vec3f(1.0, 0.0, 1.0)), arcHash(i + vec3f(0.0, 1.0, 1.0)), arcHash(i + vec3f(1.0, 1.0, 1.0)));
  let m: vec4f = mix(low, high, u.z);
  return mix(mix(m.x, m.y, u.x), mix(m.z, m.w, u.x), u.y) - .5;
}
// Current that crawls over the plating: where a field crosses its middle there
// runs a line, fine as wire, with a breath of light round it. It strikes in one
// place at a time and jumps on several times a second. x: the wire, y: the breath.
fn current(p: vec3f, foot: f32) -> vec2f {
  var sum: vec2f = vec2f(0.0);
  for (var i: i32 = 0; i < 3; i++) {
    let k: f32 = f32(i);
    let beat: f32 = U.uTime.x*(6.0 + 2.3*k) + .37*k;
    let turn: f32 = floor(beat);
    let since: f32 = beat - turn;
    let seed: vec3f = vec3f(arcHash(vec3f(turn, k, 3.0)), arcHash(vec3f(turn, k, 5.0)), arcHash(vec3f(turn, k, 9.0)));
    let spot: vec3f = vec3f((seed.x - .5)*17.0, seed.y*6.0 - 1.0, seed.z*34.0 - 20.0);
    let gone: vec3f = (p - spot)*vec3f(1.0, 1.0, .62);
    let place: f32 = exp(-dot(gone, gone)*.055);
    if (place > .02) {
      let q: vec3f = p + seed*91.0;
      let bend: vec3f = vec3f(arcNoise(q*.9), arcNoise(q*.9 + vec3f(17.0)), arcNoise(q*.9 + vec3f(43.0)))*1.1
        + vec3f(arcNoise(q*3.1), arcNoise(q*3.1 + vec3f(29.0)), arcNoise(q*3.1 + vec3f(61.0)))*.42;
      // Metres from the line: the field over its slope, so that it is as fine
      // where the field is flat.
      let z: f32 = .30 + .11*k;
      let m: vec3f = (q + bend)*z;
      let v: f32 = arcNoise(m);
      let slope: vec3f = vec3f(arcNoise(m + vec3f(.12, 0.0, 0.0)), arcNoise(m + vec3f(0.0, .12, 0.0)), arcNoise(m + vec3f(0.0, 0.0, .12))) - vec3f(v);
      let steep: f32 = length(slope)/.12;
      // Only here and there along it, so that they are strokes and not a net.
      let part: f32 = smoothstep(.02, .14, arcNoise(q*.23 + vec3f(7.0)));
      let away: f32 = abs(v)/(z*max(.32, steep))*.55;
      let wide: f32 = .008 + .70*foot;
      let wire: f32 = exp(-away*away/(wide*wide))*min(1.0, .035/wide + .20)*smoothstep(.16, .55, steep)*part;
      let struck: f32 = exp(-since*3.4)*smoothstep(.0, .05, since)*(.35 + .65*seed.x);
      sum = sum + vec2f(wire, .016/(.05 + away*away*16.0)*exp(-away*2.6)*smoothstep(.16, .55, steep)*part)*place*struck;
    }
  }
  return sum;
}
fn shellLight(at: vec2f) -> vec4f {
  var bend: vec2f = vec2f(0.0);
  var ghost: vec2f = vec2f(0.0);
  var twice: f32 = 0.0;
  var light: vec3f = vec3f(0.0);
  var clear: vec3f = vec3f(1.0);
  let charge: f32 = U.uTime.y;
  let rush: f32 = U.uTime.z;
  let surge: f32 = U.uTime.w;
  if (U.uAhead.w > .5) {
    let eye: vec3f = U.uEye.xyz;
    let way: vec3f = normalize(U.uAhead.xyz + U.uRight.xyz*at.x + U.uUp.xyz*at.y);
    let low: vec3f = (vec3f(-20.5, -8.5, -28.5) - eye)/way;
    let high: vec3f = (vec3f(20.5, 12.5, 33.0) - eye)/way;
    let near: vec3f = min(low, high);
    let far: vec3f = max(low, high);
    let last: f32 = min(far.x, min(far.y, far.z));
    var t: f32 = max(.3, max(near.x, max(near.y, near.z)));
    var h: f32 = 9.0;
    var hit: f32 = 0.0;
    var skinned: f32 = 0.0;
    var skinT: f32 = 0.0;
    for (var i: i32 = 0; i < 72; i++) {
      if (t > last) { break; }
      let p: vec3f = eye + way*t;
      h = hullDistance(p);
      if (h < .03) { hit = 1.0; break; }
      if (skinned < .5) {
        let f: f32 = skinForm(p, h);
        if (f < .015) { skinned = 1.0; skinT = t; if (U.uLook.w < .004) { break; } }
        t = t + max(.05, min(f, h)*.72);
      } else {
        t = t + max(.06, h*.8);
      }
    }
    if (skinned > .5) {
      let p: vec3f = eye + way*skinT;
      let hs: f32 = hullDistance(p);
      let e: f32 = .20 + .003*skinT;
      let n0: vec3f = vec3f(1.0, -1.0, -1.0);
      let n1: vec3f = vec3f(-1.0, -1.0, 1.0);
      let n2: vec3f = vec3f(-1.0, 1.0, -1.0);
      let n3: vec3f = vec3f(1.0, 1.0, 1.0);
      let n: vec3f = normalize(n0*skinAt(p + n0*e) + n1*skinAt(p + n1*e) + n2*skinAt(p + n2*e) + n3*skinAt(p + n3*e) + vec3f(1e-5));
      var w: vec3f = n*n*n*n;
      w = w/(w.x + w.y + w.z);
      let lod: f32 = log2(max(1.0, skinT*39.0/U.uEye.w));
      let wave: vec4f = silk(p, w, lod);
      let m: vec3f = normalize(n + wave.yzw*.55);
      let facing: f32 = clamp(-dot(m, way), 0.0, 1.0);
      let outline: f32 = clamp(-dot(n, way), 0.0, 1.0);
      let across: vec3f = m + way*facing;
      // It comes over her in sheets that thin out to nothing where they touch
      // the hull and where they leave the stern.
      let drift: vec4f = fogAt(vec3f(p.x*.010 + .2, p.y*.012, p.z*.0062 - U.uFlow.x*.0062));
      let sheets: vec4f = fogAt(vec3f(p.x*.031 + .6, p.y*.035, p.z*.0060 - U.uFlow.x*.0074));
      let under: f32 = rush*(1.0 - .8*surge);
      let film: f32 = smoothstep(.03, .16, hs)*(1.0 - smoothstep(7.0, 15.0, p.z))
        *mix(1.0, smoothstep(.40, .64, .6*sheets.w + .4*drift.w), .85*under)*U.uLook.z;
      let body: f32 = smoothstep(.02, .30, outline)*film;
      let lip: f32 = (U.uFlow.z - p.z - 2.2)/2.4;
      let crest: f32 = min(1.0, U.uFlow.y*8.0)*exp(-lip*lip);
      let seat: vec3f = p + way*1.1;
      bend = toPicture(seat - across*U.uLook.x*body*(1.0 + 1.6*crest)) - at;
      // The second face of the sheet throws a fainter picture beside the first.
      ghost = toPicture(seat + across*U.uLook.x*body*1.7 + m*.10) - at;
      let edge: f32 = pow(1.0 - facing, 5.0);
      twice = body*(.10 + .55*edge + .25*crest);
      let back: vec3f = way + m*(2.0*facing);
      // What it mirrors: the light at the bow, the suns, and little else.
      let bow: f32 = pow(max(0.0, -back.z), 90.0);
      let sunA: f32 = max(0.0, dot(back, U.uSunA.xyz));
      let sunB: f32 = max(0.0, dot(back, U.uSunB.xyz));
      let suns: vec3f = U.uTintA.xyz*(U.uSunA.w*(pow(sunA, 420.0)*12.0 + pow(sunA, 22.0)*.05)) + U.uTintB.xyz*(U.uSunB.w*(pow(sunB, 420.0)*12.0 + pow(sunB, 22.0)*.05));
      let show: f32 = body*.35 + .65*smoothstep(.0, .10, outline)*film;
      light = light + show*(suns*(.10 + edge) + vec3f(.62, .82, 1.0)*bow*(.01 + edge)*(.30 + .5*surge) + vec3f(.050, .095, .175)*edge);
      // Light that runs aft in it, fine as thread, and the lip it was laid with.
      let hot: f32 = wave.x*wave.x/(wave.x + 1.6);
      let threads: f32 = smoothstep(.50, .74, drift.z*.7 + drift.w*.3)*U.uLook.y + 1.2*surge + 2.2*crest;
      light = light + show*threads*mix(vec3f(.035, .110, .300), vec3f(.74, .90, 1.0), clamp(hot*.55, 0.0, 1.0))*(hot + .02);
      light = light + vec3f(.30, .58, 1.0)*crest*show*(.03 + .9*edge);
      clear = mix(vec3f(1.0), vec3f(.84, .90, .95), body*(1.0 - facing*.5));
    }
    if (hit > .5 && U.uLook.w > .004) {
      let p: vec3f = eye + way*t;
      let bright: vec2f = current(p, t/U.uEye.w);
      light = light + U.uLook.w*(vec3f(.72, .88, 1.0)*bright.x*5.0 + vec3f(.10, .30, .95)*bright.y*1.3);
    }
  }
  if (U.uRing.w > .003) {
    // The jump pushes one soft swell of space past the eye. It has no light of its own.
    let shape: vec2f = vec2f(U.uRight.w/U.uUp.w, 1.0);
    let gap: vec2f = (at - U.uRing.xy)*shape;
    let r: f32 = length(gap);
    let lobe: vec4f = waterAt(vec2f(gap.x, gap.y)/max(r, .001)*.16 + vec2f(.5, U.uRing.z*.05), 2.0);
    let x: f32 = (r*(1.0 + .22*(lobe.w - .5)) - U.uRing.z)/(.07 + .22*U.uRing.z);
    if (abs(x) < 4.0) {
      let outward: vec2f = gap/max(r, .001)/shape;
      let push: vec2f = outward*(x*exp(-x*x)*.10*U.uRing.w*smoothstep(.02, .20, r));
      bend = bend - push;
      ghost = ghost - push;
    }
  }
  // Nothing is drawn beyond the frame, so nothing may be fetched from there.
  let inner: vec2f = smoothstep(vec2f(0.0), vec2f(.22), vec2f(1.0) - abs(at));
  bend = bend*inner;
  ghost = ghost*inner;
  var seen: vec3f = vec3f(0.0);
  if (dot(bend, bend) < 1e-9) {
    seen = sceneAt(at);
  } else {
    seen = vec3f(sceneAt(at + bend*.94).x, sceneAt(at + bend).y, sceneAt(at + bend*1.06).z);
  }
  if (twice > .004) { seen = mix(seen, max(seen, sceneAt(at + ghost)*vec3f(.86, .95, 1.10)), twice); }
  return vec4f(seen*clear + light, 1.0);
}
`;

const _m = new THREE.Matrix4(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), _back = new THREE.Vector3(), _v = new THREE.Vector3();
const { smoothstep, lerp } = THREE.MathUtils;

/** parts: [{ geometry, matrix }] of the hull. */
export function createVoyageShell(parts) {
  const uniforms = { tDiffuse: { value: null }, uHull: { value: hullField(parts) }, uFog: { value: liteCloudNoiseTexture() }, uWater: { value: voyageWater() } };
  for (const [name] of SHELL_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const u = name => uniforms[name].value;
  let laid = 0, peel = -60, age = 9, ring = 0, active = false, inside = false;
  return {
    uniforms,
    get active() { return active; },
    /** From the seat only the ring shows, and it is outside: the pass then runs
        before the cabin is drawn. Otherwise it runs after the ship. */
    get before() { return active && inside && uniforms.uRing.value.w > .003; },
    get after() { return active && !inside; },
    update(dt, { glow = 0, rush = 0, surge = 0, pace = 0, linger = 0, spark = 0 }) {
      const time = u('uTime'), flow = u('uFlow'), look = u('uLook');
      time.set((time.x + dt) % 3600, glow, rush, surge);
      flow.x = (flow.x + dt * ((34 + 46 * pace) * Math.max(rush, linger) + 60 * surge)) % 1e5;
      // Laid on from the bow in the last moments of the charge, over the jump.
      const leaving = linger > rush + .04;
      if (glow > .58 || rush > .02) laid = Math.min(1, laid + dt / .46);
      else if (!leaving) laid = 0;
      flow.z = -29 + 78 * laid ** 1.4;
      flow.y = .16 * smoothstep(laid, 0, .10) * (1 - smoothstep(laid, .75, 1));
      // Letting go, it is torn off over the stern.
      peel = leaving ? Math.min(40, Math.max(peel, -26) + dt * (52 + 2.4 * (peel + 40))) : -60;
      flow.w = peel;
      const gust = .5 + .5 * Math.sin(time.x * .71) * Math.sin(time.x * .43 + 1.3);
      look.x = lerp(.24, .46, gust) + .34 * surge;
      look.y = Math.max(rush, leaving ? linger : 0) * lerp(.10, .55, pace * gust);
      look.z = laid > 0 ? 1 : 0;
      look.w = Math.min(1.2, 1.1 * smoothstep(glow, .03, .30) * (1 - rush) + .9 * surge + .05 * rush + 1.3 * spark);
      if (surge > .01 && age > 3) age = 0;
      age += dt;
      ring = age < .9 ? .12 + 1.55 * (1 - Math.exp(-age * 2.1)) + age * .55 : 0;
      u('uRing').z = ring;
      u('uRing').w = age < .9 ? smoothstep(age, .02, .10) * (1 - smoothstep(age, .30, .9)) : 0;
      active = Math.max(glow, rush, surge, spark, u('uRing').w) > .004 || (leaving && peel < 36);
    },
    /** Once the camera is final. hull: its world matrix. axis: world heading. suns: [{ direction, color }] */
    view(camera, hull, { cockpit, height, axis, suns = [] }) {
      if (!active) return;
      inside = cockpit;
      _m.copy(hull).invert().multiply(camera.matrixWorld).extractBasis(_right, _up, _back);
      const p = camera.projectionMatrix.elements, x = 1 / p[0], y = 1 / p[5];
      _v.setFromMatrixPosition(_m);
      u('uEye').set(_v.x, _v.y, _v.z, height / (2 * y));
      u('uRight').set(_right.x * x, _right.y * x, _right.z * x, x);
      u('uUp').set(_up.x * y, _up.y * y, _up.z * y, y);
      u('uAhead').set(-_back.x, -_back.y, -_back.z, cockpit ? 0 : 1);
      _v.copy(axis).transformDirection(camera.matrixWorldInverse);
      const ahead = Math.max(.05, -_v.z);
      u('uRing').x = _v.x / ahead / x;
      u('uRing').y = _v.y / ahead / y;
      if (_v.z > -.05) u('uRing').w = 0;
      _m.copy(hull).invert();
      ['A', 'B'].forEach((id, i) => {
        const sun = suns[i];
        u('uSun' + id).w = sun ? 1 / suns.length : 0;
        if (!sun) return;
        _v.copy(sun.direction).transformDirection(_m);
        u('uSun' + id).set(_v.x, _v.y, _v.z, 1 / suns.length);
        u('uTint' + id).set(sun.color.r, sun.color.g, sun.color.b, 0);
      });
    },
    dispose() { uniforms.uHull.value.dispose(); },
  };
}

/** The same picture pass for the WebGL 2 chain. */
export function shellShader(uniforms) {
  return {
    name: 'VoyageShell', uniforms,
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform sampler2D tDiffuse, uWater;
      uniform sampler3D uHull, uFog;
      ${SHELL_LAYOUT.map(([name]) => `uniform vec4 ${name};`).join('\n')}
      varying vec2 vUv;
      vec3 sceneAt(vec2 at) { return textureLod(tDiffuse, clamp(at * .5 + .5, vec2(.001), vec2(.999)), 0.).rgb; }
      float hullAt(vec3 q) { return textureLod(uHull, q, 0.).r; }
      vec4 fogAt(vec3 q) { return textureLod(uFog, q, 0.); }
      vec4 waterAt(vec2 q, float lod) { return textureLod(uWater, q, lod); }
      ${toGLSL(shellSource)}
      void main() { gl_FragColor = shellLight(vUv * 2. - 1.); }`,
  };
}
