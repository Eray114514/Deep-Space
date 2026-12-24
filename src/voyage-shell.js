// The skin of bent space a voyage wears. It is not a glow laid over the ship:
// it is a surface, found by marching a distance field of the real hull, and
// what is seen through it is the finished picture, displaced. Waves run aft
// along it, and the light they gather is a caustic worked out from the same
// waves, so bright threads and bends belong together. While the drive charges
// it is a bubble that swells round the hull and then shrinks onto it.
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
  ['uFlow', 'vec4f'],    // metres the waves have run, bubble to skin, bubble radius, edge the skin has peeled back to
  ['uLook', 'vec4f'],    // metres of displacement, light in the waves, afterglow, front of the charge
  ['uRing', 'vec4f'],    // vanishing point in the picture, radius, strength
  ['uSunA', 'vec4f'], ['uSunB', 'vec4f'],     // direction, strength
  ['uTintA', 'vec4f'], ['uTintB', 'vec4f'],
];

/* Each backend gives: sceneAt(ndc), hullAt(unit), fogAt(unit), waterAt(uv, lod). */
export const shellSource = /* wgsl */`
fn hullDistance(p: vec3f) -> f32 {
  // Astern the outline is drawn out, so the skin closes in a long tail.
  let z: f32 = min(p.z, ${STERN}) + max(0.0, p.z - ${STERN})*.30;
  let size: vec3f = vec3f(${SIZE.map(n => (n * CELL).toFixed(1)).join(', ')});
  let q: vec3f = (vec3f(p.x, p.y, z) - vec3f(${ORIGIN.map(v => v.toFixed(1)).join(', ')}))/size;
  let over: vec3f = max(vec3f(0.0), abs(q - vec3f(.5)) - vec3f(.5))*size;
  return hullAt(clamp(q, vec3f(0.0), vec3f(1.0)))*${SPAN.toFixed(1)} + ${NEAREST.toFixed(1)} + length(over);
}
// Metres outside the skin. h: metres outside the hull.
fn skinForm(p: vec3f, h: f32) -> f32 {
  let run: f32 = U.uFlow.x;
  let roll: vec4f = fogAt(vec3f(p.x*.030, p.y*.036, p.z*.0125 - run*.0125));
  let curl: vec4f = fogAt(vec3f(p.x*.071 + .3, p.y*.080, p.z*.031 - run*.031));
  let aft: f32 = smoothstep(-21.0, 13.0, p.z);
  let swell: f32 = (roll.w - .48)*(.20 + .50*aft) + (curl.w - .5)*(.16 + .34*aft);
  let skin: f32 = h - mix(.22, .38, aft) - .35*U.uTime.w - swell + .55*max(0.0, U.uFlow.w - p.z);
  let ball: f32 = length(p - vec3f(0.0, 1.2, 1.5)) - U.uFlow.z - .9*(curl.w - .5);
  return mix(ball, skin, U.uFlow.y);
}
fn skinAt(p: vec3f) -> f32 { return skinForm(p, hullDistance(p)); }
fn toPicture(p: vec3f) -> vec2f {
  let r: vec3f = p - U.uEye.xyz;
  let depth: f32 = max(.5, dot(r, U.uAhead.xyz));
  let right: vec3f = U.uRight.xyz/(U.uRight.w*U.uRight.w);
  let up: vec3f = U.uUp.xyz/(U.uUp.w*U.uUp.w);
  return vec2f(dot(r, right), dot(r, up))/depth;
}
// Two trains of waves cross. x: gathered light, yzw: how they tilt the skin.
fn waves(p: vec3f, w: vec3f, lod: f32) -> vec4f {
  let run: f32 = U.uFlow.x;
  let a: f32 = p.z*.036 - run*.036;
  let b: f32 = p.z*.057 - run*.047 + .31;
  let topA: vec4f = waterAt(vec2f(a, p.x*.088), lod);
  let topB: vec4f = waterAt(vec2f(b, p.x*.127 + .43), lod + .55);
  let sideA: vec4f = waterAt(vec2f(a + .37, p.y*.088 + .2), lod);
  let sideB: vec4f = waterAt(vec2f(b + .19, p.y*.127 + .7), lod + .55);
  let foreA: vec4f = waterAt(vec2f(p.x*.07, p.y*.07 + U.uTime.x*.05), lod);
  let foreB: vec4f = waterAt(vec2f(p.x*.10 + .3, p.y*.10 - U.uTime.x*.07), lod + .5);
  // Light stays bright only where both trains gather it: it flickers and breaks.
  let gather: vec3f = vec3f(min(sideA.x, sideB.x), min(topA.x, topB.x), min(foreA.x, foreB.x));
  let light: f32 = dot(gather, w);
  let top: vec2f = topA.yz + .6*topB.yz - vec2f(.8);
  let side: vec2f = sideA.yz + .6*sideB.yz - vec2f(.8);
  let fore: vec2f = foreA.yz + .6*foreB.yz - vec2f(.8);
  let tilt: vec3f = w.y*vec3f(top.y, 0.0, top.x) + w.x*vec3f(0.0, side.y, side.x) + w.z*vec3f(fore.x, fore.y, 0.0);
  return vec4f(light*light*12.0, tilt);
}
fn shellLight(at: vec2f) -> vec4f {
  var bend: vec2f = vec2f(0.0);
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
    var close: f32 = 9.0;
    var hit: f32 = 0.0;
    for (var i: i32 = 0; i < 60; i++) {
      if (t > last) { break; }
      let p: vec3f = eye + way*t;
      h = hullDistance(p);
      if (h < .03) { break; }
      let f: f32 = skinForm(p, h);
      close = min(close, f);
      if (f < .015) { hit = 1.0; break; }
      t = t + max(.05, min(f, h)*.72);
    }
    if (hit > .5) {
      let p: vec3f = eye + way*t;
      let e: f32 = .22 + .003*t;
      let n0: vec3f = vec3f(1.0, -1.0, -1.0);
      let n1: vec3f = vec3f(-1.0, -1.0, 1.0);
      let n2: vec3f = vec3f(-1.0, 1.0, -1.0);
      let n3: vec3f = vec3f(1.0, 1.0, 1.0);
      let n: vec3f = normalize(n0*skinAt(p + n0*e) + n1*skinAt(p + n1*e) + n2*skinAt(p + n2*e) + n3*skinAt(p + n3*e) + vec3f(1e-5));
      var w: vec3f = n*n*n*n;
      w = w/(w.x + w.y + w.z);
      let lod: f32 = log2(max(1.0, t*46.0/U.uEye.w));
      let wave: vec4f = waves(p, w, lod);
      let m: vec3f = normalize(n + wave.yzw*1.05);
      let facing: f32 = clamp(-dot(m, way), 0.0, 1.0);
      let outline: f32 = clamp(-dot(n, way), 0.0, 1.0);
      // Displace what lies behind. The skin fades in from its outline, where
      // only its bright edge says that it is there.
      let across: vec3f = m + way*facing;
      // Under way it is no jelly: it comes over her in sheets that thin out to
      // nothing where they touch the hull and where they leave the stern.
      let drift: vec4f = fogAt(vec3f(p.x*.010 + .2, p.y*.012, p.z*.0105 - U.uFlow.x*.0062));
      let sheets: vec4f = fogAt(vec3f(p.x*.034 + .6, p.y*.038, p.z*.0095 - U.uFlow.x*.0105));
      let under: f32 = rush*(1.0 - .8*surge);
      let film: f32 = mix(1.0, smoothstep(.05, .28, h)*(1.0 - smoothstep(15.0, 28.0, p.z)), U.uFlow.y)
        *mix(1.0, smoothstep(.44, .66, .6*sheets.w + .4*drift.w), under);
      let body: f32 = smoothstep(.03, .42, outline)*film;
      let seat: vec3f = p + way*1.1;
      bend = toPicture(seat - across*U.uLook.x*body) - at;
      let edge: f32 = pow(1.0 - facing, 5.0);
      let back: vec3f = way + m*(2.0*facing);
      // What it mirrors: the light at the bow, the suns, and little else.
      let bow: f32 = pow(max(0.0, -back.z), 90.0);
      let sunA: f32 = max(0.0, dot(back, U.uSunA.xyz));
      let sunB: f32 = max(0.0, dot(back, U.uSunB.xyz));
      let suns: vec3f = U.uTintA.xyz*(U.uSunA.w*(pow(sunA, 260.0)*9.0 + pow(sunA, 14.0)*.10)) + U.uTintB.xyz*(U.uSunB.w*(pow(sunB, 260.0)*9.0 + pow(sunB, 14.0)*.10));
      let show: f32 = body*.4 + .6*smoothstep(.0, .12, outline)*film;
      light = light + show*U.uLook.z*(suns*(.14 + edge) + vec3f(.62, .82, 1.0)*bow*(.03 + edge)*(.40 + 1.5*surge) + vec3f(.055, .080, .120)*edge);
      // Gathered light, in drifts that sweep the length of her.
      let patch0: f32 = smoothstep(.50, .74, drift.z*.7 + drift.w*.3);
      let reach: f32 = (p.z - U.uLook.w)/8.5;
      let burst: f32 = charge*(1.0 - rush)*exp(-reach*reach);
      let level: f32 = 2.2*U.uLook.y*patch0 + 6.5*burst + 1.3*surge;
      let hot: f32 = wave.x*wave.x/(wave.x + 1.6);
      light = light + show*level*mix(vec3f(.045, .135, .270), vec3f(.78, .92, 1.0), clamp(hot*.55, 0.0, 1.0))*(hot + .10*burst + .012);
      // Where the hull stands out through the bubble the edge burns white.
      light = light + vec3f(.80, .93, 1.0)*(1.0 - U.uFlow.y)*exp(-h*5.0)*charge*1.6;
      clear = mix(vec3f(1.0), vec3f(.80, .88, .94), body*U.uLook.z*(1.0 - facing*.5));
    } else {
      light = vec3f(.10, .24, .42)*exp(-max(0.0, close)*2.6)*(.05*charge*(1.0 - rush) + .10*surge)*step(.03, h);
    }
  }
  if (U.uRing.w > .003) {
    // The jump throws one ring of the same glass past the eye.
    let shape: vec2f = vec2f(U.uRight.w/U.uUp.w, 1.0);
    let gap: vec2f = (at - U.uRing.xy)*shape;
    let r: f32 = length(gap);
    // Uneven all the way round, like anything blown out of a liquid.
    let lobe: vec4f = waterAt(vec2f(gap.x, gap.y)/max(r, .001)*.16 + vec2f(.5, U.uRing.z*.05), 2.0);
    let x: f32 = (r*(1.0 + .16*(lobe.w - .5)) - U.uRing.z)/(.045 + .115*U.uRing.z);
    if (abs(x) < 4.0) {
      let outward: vec2f = gap/max(r, .001)/shape;
      bend = bend - outward*(x*exp(-x*x)*.070*U.uRing.w*smoothstep(.02, .20, r));
      // Its inner lip is a clean line that splits the light a little.
      let split: vec3f = vec3f(x + .80, x + .775, x + .75)*15.0;
      let lip: vec3f = exp(-split*split);
      let bodyOf: f32 = smoothstep(-1.0, -.55, x)*exp(-max(0.0, x + .55)*1.7);
      light = light + U.uRing.w*(.10 + .90*smoothstep(.15, .95, lobe.y))*(lip*vec3f(.12, .18, .21) + vec3f(.008, .040, .058)*bodyOf);
    }
  }
  // Nothing is drawn beyond the frame, so nothing may be fetched from there.
  bend = bend*smoothstep(vec2f(0.0), vec2f(.22), vec2f(1.0) - abs(at));
  var seen: vec3f = vec3f(0.0);
  if (dot(bend, bend) < 1e-9) {
    seen = sceneAt(at);
  } else {
    seen = vec3f(sceneAt(at + bend*.94).x, sceneAt(at + bend).y, sceneAt(at + bend*1.06).z);
  }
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
  let peel = -60, age = 9, ring = 0, active = false, inside = false;
  return {
    uniforms,
    get active() { return active; },
    /** From the seat only the ring shows, and it is outside: the pass then runs
        before the cabin is drawn. Otherwise it runs after the ship. */
    get before() { return active && inside && uniforms.uRing.value.w > .003; },
    get after() { return active && !inside; },
    update(dt, { glow = 0, rush = 0, surge = 0, pace = 0, linger = 0 }) {
      const wait = glow * (1 - rush), time = u('uTime'), flow = u('uFlow'), look = u('uLook');
      time.set((time.x + dt) % 3600, glow, rush, surge);
      flow.x = (flow.x + dt * (5 * wait + (15 + 26 * pace) * Math.max(rush, linger) + 30 * surge)) % 1e5;
      flow.y = Math.max(smoothstep(glow, .34, .84), smoothstep(rush, 0, .2), rush < linger ? 1 : 0);
      flow.z = 12.5 * smoothstep(glow, .02, .5) - .8;
      // Letting go, the skin slides off over the stern.
      const leaving = linger > rush + .04;
      peel = leaving ? Math.min(40, Math.max(peel, -26) + dt * (16 + .9 * (peel + 40))) : -60;
      flow.w = peel;
      const gust = .5 + .5 * Math.sin(time.x * .71) * Math.sin(time.x * .43 + 1.3);
      look.x = Math.max(.95 * smoothstep(glow, .02, .3) * (1 - rush), Math.max(rush, leaving ? 1 : 0) * lerp(.26, .58, gust)) + .22 * surge;
      look.y = Math.max(rush, leaving ? linger : 0) * lerp(.10, .62, pace * gust);
      look.z = Math.min(1, Math.max(glow * 2.5, rush, leaving ? 1 : 0));
      look.w = lerp(22, -26, smoothstep(glow, .30, 1));
      if (surge > .01 && age > 3) age = 0;
      age += dt;
      ring = age < .9 ? .12 + 1.55 * (1 - Math.exp(-age * 2.1)) + age * .55 : 0;
      u('uRing').z = ring;
      u('uRing').w = age < .9 ? smoothstep(age, .02, .10) * (1 - smoothstep(age, .30, .9)) : 0;
      active = Math.max(glow, rush, surge, u('uRing').w) > .004 || (leaving && peel < 36);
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
