// The glow of air struck at several kilometres a second, worked out from the shape
// of the real hull. Once, when she is built, air is let run past her slice by
// slice: it turns along whatever it meets, is heated where it is stopped, and
// carries that heat off the edges of nose, chines and wings in sheets. The
// picture pass then walks each line of sight through what was found: the layer
// pressed against the hull, the sheets behind it, and the shock that stands
// off the whole of her. Nothing here is a shape laid round the ship.
// HALCYON body coordinates, metres, nose at -Z.
import * as THREE from 'three';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';

// Half of her: the other half is its mirror image.
const CELL = .5, NX = 44, NY = 56, NZ = 120, LOW_Y = -13, BOW = -27;
const SIZE_X = NX * CELL, SIZE_Y = NY * CELL, SIZE_Z = NZ * CELL, STERN = BOW + SIZE_Z;
// The air comes from ahead and a little below, as she sinks into it.
const RISE = .13;

/** hull(x, y, z): metres to the hull, below nothing inside. */
export function entryField(hull) {
  return march(hull, false).next().value;
}

// Only the opening screen needs to share this work with the compositor.
// Each slice reads exactly the same completed predecessor as the direct bake.
export async function prepareEntryField(hull, yieldTask) {
  const slices = march(hull, true);
  let start = performance.now();
  for (;;) {
    const step = slices.next();
    if (step.done) return step.value;
    if (performance.now() - start > 10) {
      await yieldTask();
      start = performance.now();
    }
  }
}

function* march(hull, sliced) {
  const { exp, max, min, abs, hypot, floor } = Math, smooth = THREE.MathUtils.smoothstep, half = THREE.DataUtils.toHalfFloat;
  const count = NX * NY, flow = new Uint16Array(count * NZ * 4), heat = new Uint8Array(count * NZ * 4);
  // From where the air came, how much it glows, metres since it was struck, metres to the shock.
  const names = ['x', 'y', 'glow', 'age', 'shock'];
  const make = () => Object.fromEntries(names.map(name => [name, new Float32Array(count)]));
  let last = make(), now = make();
  const near = new Float32Array(count), struck = new Float32Array(count), spread = new Float32Array(count), calm = new Float32Array(count), face = new Float32Array(count), within = new Float32Array(count);
  const got = {};
  const sample = (f, o, u, v) => (f[o] * (1 - u) + f[o + 1] * u) * (1 - v)
    + (f[o + NX] * (1 - u) + f[o + NX + 1] * u) * v;
  const read = (from, x, y, shock = false) => {
    const side = x < 0 ? -1 : 1;
    const i = max(0, min(NX - 1.001, abs(x) / CELL - .5)), j = max(0, min(NY - 1.001, (y - LOW_Y) / CELL - .5));
    const a = floor(i), b = floor(j), u = i - a, v = j - b, o = b * NX + a;
    if (shock) return sample(from.shock, o, u, v);
    got.x = sample(from.x, o, u, v);
    got.y = sample(from.y, o, u, v);
    got.glow = sample(from.glow, o, u, v);
    got.age = sample(from.age, o, u, v);
    got.x *= side * min(1, abs(x) / (.5 * CELL));
    return got;
  };
  for (let k = 0; k < NZ; k++) {
    const z = BOW + (k + .5) * CELL;
    for (let j = 0, o = 0; j < NY; j++) for (let i = 0; i < NX; i++, o++) {
      const x = (i + .5) * CELL, y = LOW_Y + (j + .5) * CELL, h = near[o] = hull(x, y, z);
      let vx = 0, vy = RISE, vz = 1, met = 0;
      if (h < 3) {
        let a = hull(x + .4, y, z) - hull(x - .4, y, z), b = hull(x, y + .4, z) - hull(x, y - .4, z), c = hull(x, y, z + .4) - hull(x, y, z - .4);
        const n = 1 / max(1e-4, hypot(a, b, c));
        a *= n; b *= n; c *= n;
        met = max(0, -(b * RISE + c) / hypot(1, RISE));
        const turn = met * smooth(3 - h, .2, 2.8) * 1.06;
        vx += a * turn; vy += b * turn; vz += c * turn;
      }
      face[o] = met; within[o] = 0;
      struck[o] = h > -.6 ? met ** 2.1 * exp(-((max(0, h) / 1.15) ** 2)) : 0;
      if (!k) {
        now.x[o] = x; now.y[o] = y; now.glow[o] = 0; now.age[o] = 40; now.shock[o] = h;
        continue;
      }
      vz = max(.4, vz);
      const from = read(last, x - vx / vz * CELL, y - vy / vz * CELL), hot = struck[o];
      now.x[o] = from.x; now.y[o] = from.y;
      now.glow[o] = min(1.3, from.glow * exp(-CELL / 17) + (.46 * hot + .05 * met * exp(-max(0, h))) * CELL);
      now.age[o] = min(40, (from.age + CELL) * (1 - min(1, hot * 3.2)));
      now.shock[o] = min(h, read(last, x, y - RISE * CELL, true) - CELL * (.10 + .13 * exp(-(z + 23) / 16)));
    }
    // Inside the hull the nearest air outside is carried on, so that nothing dark
    // bleeds out through her skin where the grid is read between its points.
    for (let j = 0, o = 0; j < NY; j++) for (let i = 0; i < NX; i++, o++) {
      const h = near[o];
      if (h >= 0 || h < -1.9) continue;
      const x = (i + .5) * CELL, y = LOW_Y + (j + .5) * CELL;
      const a = hull(x + .5, y, z) - hull(x - .5, y, z), b = hull(x, y + .5, z) - hull(x, y - .5, z), n = (.45 - h) / max(.2, hypot(a, b));
      const from = read(now, x + a * n, y + b * n);
      now.x[o] = from.x; now.y[o] = from.y; now.glow[o] = from.glow * .82; now.age[o] = from.age;
      const u = max(0, min(NX - 1, Math.round((x + a * n) / CELL - .5))), v = max(0, min(NY - 1, Math.round((y + b * n - LOW_Y) / CELL - .5)));
      within[o] = max(within[o], .9 * face[v * NX + u]);
    }
    for (let o = 0; o < count; o++) face[o] = max(face[o], within[o]);
    // Sheets thicken as they go.
    const mix = .015 + .05 * smooth(z, -5, STERN);
    for (let j = 0, o = 0; j < NY; j++) for (let i = 0; i < NX; i++, o++) {
      const g = now.glow, side = i ? g[o - 1] : g[o], right = i < NX - 1 ? g[o + 1] : g[o], below = j ? g[o - NX] : g[o], above = j < NY - 1 ? g[o + NX] : g[o];
      spread[o] = g[o] + mix * (side + right + below + above - 4 * g[o]);
    }
    now.glow.set(spread);
    for (let j = 0, o = 0; j < NY; j++) for (let i = 0; i < NX; i++, o++) {
      const e = i < NX - 1 ? 1 : 0, w = i ? 1 : 0, n = j < NY - 1 ? NX : 0, b = j ? NX : 0;
      const across = hypot(now.x[o + e] - now.x[o - w], now.y[o + e] - now.y[o - w]) / ((e + w) * CELL);
      const up = hypot(now.x[o + n] - now.x[o - b], now.y[o + n] - now.y[o - b]) / ((n + b) / NX * CELL);
      calm[o] = (1 - smooth(max(across, up), 1.2, 2.4)) * (1 - smooth(face[o], .12, .42));
    }
    for (let o = 0; o < count; o++) {
      const at = (k * count + o) * 4;
      flow[at] = half(now.x[o]); flow[at + 1] = half(now.y[o]); flow[at + 2] = half(now.glow[o]); flow[at + 3] = half(max(-30, min(30, now.shock[o])));
      heat[at] = Math.round(255 * min(1, face[o])); heat[at + 1] = Math.round(255 * now.age[o] / 40);
      heat[at + 2] = Math.round(255 * calm[o]); heat[at + 3] = 255;
    }
    [last, now] = [now, last];
    if (sliced) yield;
  }
  const texture = (data, type, name) => {
    const t = new THREE.Data3DTexture(data, NX, NY, NZ);
    t.format = THREE.RGBAFormat;
    t.type = type;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.name = name;
    t.needsUpdate = true;
    return t;
  };
  return { flow: texture(flow, THREE.HalfFloatType, 'HALCYON entry flow'), heat: texture(heat, THREE.UnsignedByteType, 'HALCYON entry heat') };
}

/** Points of her skin that the air runs onto most squarely, where sparks come loose. */
export function entrySparks(hull, count) {
  const seeds = [];
  let seed = 7919;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (let i = 0; i < 40000 && seeds.length < count * 3; i++) {
    let x = (random() * 2 - 1) * 17, y = -5 + random() * 13, z = -25 + random() * 38, h = hull(x, y, z);
    if (Math.abs(h) > 1.8) continue;
    const a = hull(x + .4, y, z) - hull(x - .4, y, z), b = hull(x, y + .4, z) - hull(x, y - .4, z), c = hull(x, y, z + .4) - hull(x, y, z - .4);
    const n = 1 / (Math.hypot(a, b, c) || 1), met = -(b * RISE + c) * n;
    if (met < .3 || random() > met) continue;
    // drawn onto the skin, a hand's breadth clear of it
    h = (h - .12) * n;
    x -= a * h; y -= b * h; z -= c * h;
    if (Math.abs(hull(x, y, z) - .12) < .2) seeds.push(x, y, z);
  }
  return seeds;
}

/** Where her outline ends in points: wing tip, fin tip and the lower corner of the
    stern on her right side. x, y, z and strength for each, twelve numbers. */
export function entryTips(hull) {
  const best = [[-1e9], [-1e9], [-1e9]];
  for (let z = -24; z < 24; z += .5) for (let y = -8; y < 12; y += .25) for (let x = 0; x < 20; x += .25) {
    if (hull(x, y, z) > .12) continue;
    // The aftmost of equals: that is where the air leaves her.
    const scores = [x + .06 * z, x > 3 ? y + .06 * z : -1e9, .5 * x - y + .8 * z];
    scores.forEach((score, i) => { if (score > best[i][0]) best[i] = [score, x, y, z]; });
  }
  return best.map(([, x = 0, y = 0, z = 0], i) => [x, y, z, [1, .72, .55][i]]);
}

export const PLASMA_LAYOUT = [
  ['uEye', 'vec4f'],     // camera, metres in front of it that stay clear
  ['uRight', 'vec4f'],   // camera axes scaled to the edge of the picture
  ['uUp', 'vec4f'],      // 1 by day, when it has to hold its own against lit ground
  ['uAhead', 'vec4f'],   // view direction, 1 when the hull is seen from outside
  ['uDepth', 'vec4f'],   // two terms of the projection, share of the glow over the hull, and outside the canopy
  ['uHeat', 'vec4f'],    // glow of the air, heat in the skin, metres the air has run, gust
  ['uSky', 'vec4f'],     // away from the ground, and how high the horizon stands along it
  ['uTip0', 'vec4f'],    // where a streamer leaves her right side, and how strong it is
  ['uTip1', 'vec4f'],
  ['uTip2', 'vec4f'],
];

/* Each backend gives: sceneAt(ndc), hullAt(unit), fogAt(unit), flowAt(unit), heatAt(unit), and
   depthAt(pixel): metres ahead of the camera to the ship drawn there, 1e6 beside her. */
export const plasmaSource = hullDistance => /* wgsl */`
${hullDistance}
fn plasmaHash(p: vec2f) -> f32 {
  return fract(52.9829189*fract(dot(p, vec2f(.06711056, .00583715))));
}
// Hot gas goes from pale gold through orange and crimson to violet as it cools.
// Against lit ground it has to be deeper, or it bleaches to a pale haze.
fn plasmaTint(warm: f32, lit: f32) -> vec3f {
  let cool: vec3f = mix(vec3f(.26, .070, .30), vec3f(.95, .15, .13), smoothstep(.04, .30, warm));
  let tint: vec3f = mix(mix(cool, vec3f(1.0, .33, .090), smoothstep(.26, .60, warm)), vec3f(1.0, .60, .28), smoothstep(.66, 1.0, warm));
  return tint*mix(vec3f(1.0), vec3f(2.2, 1.25, .70), lit);
}
// 1 when she is looked at along the stream, from behind.
fn astern(way: vec3f) -> f32 {
  return smoothstep(.45, .85, -(way.y*${RISE.toFixed(2)} + way.z));
}
// A streamer torn off one of her points: a thread of hot gas in a frayed sleeve.
// Worked out where the line of sight passes it, so it never breaks into steps.
fn streamer(eye: vec3f, way: vec3f, tip: vec4f, side: f32, solid: f32, lit: f32) -> vec4f {
  let axis: vec3f = normalize(vec3f(0.0, ${RISE.toFixed(2)}, 1.0));
  let root: vec3f = vec3f(tip.x*side, tip.y, tip.z);
  let b: f32 = dot(way, axis);
  let open: f32 = max(.004, 1.0 - b*b);
  let along: f32 = (b*dot(way, root - eye) - dot(axis, root - eye))/open;
  if (along <= -6.0) { return vec4f(0.0); }
  let s: f32 = clamp(along, 0.0, 95.0);
  let run: f32 = U.uHeat.z;
  let sway: vec4f = fogAt(vec3f((s - run*.9)*.0085, .31*side + tip.y*.07, .5));
  let core: vec3f = root + axis*s + vec3f((sway.x - .5)*side, sway.z - .5, 0.0)*(s*.050);
  let t: f32 = dot(way, core - eye);
  if (t < 0.0 || t > solid) { return vec4f(0.0); }
  let off: vec3f = eye + way*t - core;
  // At eleven widths even the broad sleeve transmits less than 2e-7.
  let edge = 11.0 * 1.65 * (.13 + .021*s);
  if (dot(off, off) > edge*edge) { return vec4f(0.0); }
  let fray: vec4f = fogAt(vec3f(off.xy*.09 + vec2f(tip.x*.03, .2), (s - run)*.0135));
  let curl: vec4f = fogAt(vec3f(off.xy*.31 + vec2f(.6, tip.y*.05) + fray.xy*.12, (s - run*1.1)*.036));
  let wide: f32 = (.13 + .021*s)*(.40 + 1.25*fray.x);
  let r: f32 = length(off)/wide;
  let reach: f32 = exp(-s/27.0)*smoothstep(U.uEye.w*.45, U.uEye.w*1.25, t)*smoothstep(-6.0, .5, along);
  // It burns in shreds: whole at the root, more gap than flame at the end.
  let shred: f32 = smoothstep(.30 + .006*s, .56 + .006*s, .5*fray.x + .5*curl.x);
  let thread: f32 = exp(-r*r)*mix(1.0, 1.7*shred, smoothstep(1.0, 14.0, s));
  let sleeve: f32 = exp(-r*r*.13)*shred;
  let deep: f32 = min(2.6, inverseSqrt(open))*tip.w*reach*mix(.42, 1.0, astern(way));
  let warm: f32 = U.uHeat.x*exp(-s/21.0);
  let glow: vec3f = plasmaTint(min(1.0, warm + .16), lit)*(thread*1.25) + plasmaTint(warm*.62, lit)*(sleeve*.20);
  return vec4f(glow*deep, (thread*.8 + sleeve*.10)*deep);
}
// What the pilot sees go by: tongues of gas that part at the bow and run back
// over the canopy, on a few sleeves of air round the seat.
fn canopyLight(way: vec3f, run: f32, lit: f32) -> vec3f {
  let axis: vec3f = normalize(vec3f(0.0, ${(-RISE).toFixed(2)}, -1.0));
  let ahead: f32 = dot(way, axis);
  let off: vec3f = way - axis*ahead;
  let sine: f32 = max(.02, length(off));
  let round: vec2f = off.xy/sine;
  var sum: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 4; i++) {
    let radius: f32 = 2.4 + 1.9*f32(i);
    let along: f32 = -radius*ahead/sine;
    let drift: f32 = (along - run*(1.0 - .10*f32(i)));
    let slow: vec4f = fogAt(vec3f(round*.16 + vec2f(.37*f32(i), .21), drift*.0060));
    let quick: vec4f = fogAt(vec3f(round*(.44 + .05*f32(i)) + slow.xy*.10, drift*.0125 + .3*f32(i)));
    let fine: vec4f = fogAt(vec3f(round*1.25 + quick.xy*.08, drift*.019));
    let body: f32 = .40*slow.w + .34*quick.x + .26*fine.x;
    let tongue: f32 = smoothstep(.47, .74, body);
    // Nothing dead ahead, where the sleeve would close to a point.
    let open: f32 = smoothstep(.10, .62, sine)*exp(min(0.0, along + 26.0)*.05);
    sum = sum + plasmaTint(U.uHeat.x*(.05 + .60*tongue), lit)*(tongue*open*(1.0 - .16*f32(i)));
  }
  // She meets the air belly first.
  return sum*(.52 - .48*round.y);
}
fn plasmaLight(at: vec2f, pixel: vec2f) -> vec4f {
  let eye: vec3f = U.uEye.xyz;
  let way: vec3f = normalize(U.uAhead.xyz + U.uRight.xyz*at.x + U.uUp.xyz*at.y);
  let low: vec3f = (vec3f(-23.0, -14.0, -27.0) - eye)/way;
  let high: vec3f = (vec3f(23.0, 26.0, 96.0) - eye)/way;
  let near: vec3f = min(low, high);
  let far: vec3f = max(low, high);
  let last: f32 = min(far.x, min(far.y, far.z));
  let first: f32 = max(.3, max(near.x, max(near.y, near.z)));
  let outside: f32 = U.uAhead.w;
  let lit: f32 = U.uUp.w*(1.0 - smoothstep(U.uSky.w - .16, U.uSky.w + .20, dot(way, U.uSky.xyz)));
  // Where the ship stands in the way. From the seat she is drawn later.
  var solid: f32 = 1e6;
  if (outside > .5) { solid = depthAt(pixel)/max(.05, dot(way, normalize(U.uAhead.xyz))); }
  // Over her plating the streaks would read as the grain of the plating itself.
  var grain: f32 = 1.0;
  if (solid < 1e5) { grain = .25; }
  // Nothing in front of this plane contributes, even to refraction.
  // Leave the thin, incandescent sheet finely sampled at full heat.
  let stride = 1.0 + 1.65*(1.0 - smoothstep(.03, .44, U.uHeat.x));
  var t: f32 = max(first, U.uEye.w*.35) + .9*plasmaHash(pixel);
  var light: vec3f = vec3f(0.0);
  var thick: f32 = 0.0;
  // Seen from astern the wake is looked through end to end. Take each sheet of it
  // for what it is across, or the whole of it adds up to a fog before the eye.
  let down: vec3f = normalize(vec3f(0.0, ${RISE.toFixed(2)}, 1.0));
  let across: f32 = min(1.0, length(way - down*dot(way, down))*1.25);
  let behind: f32 = outside*astern(way);
  var skin: vec3f = vec3f(0.0);
  var warp: vec2f = vec2f(0.0);
  for (var i: i32 = 0; i < 112; i++) {
    if (t > last || t > solid) { break; }
    let p: vec3f = eye + way*t;
    let aft: f32 = max(0.0, p.z - ${(STERN - .3).toFixed(1)});
    let wide: f32 = 1.0 + aft*.010;
    let q: vec3f = vec3f(abs(p.x)/wide, (p.y - aft*${RISE.toFixed(2)})/wide, p.z - aft);
    let size: vec3f = vec3f(${SIZE_X.toFixed(1)}, ${SIZE_Y.toFixed(1)}, ${SIZE_Z.toFixed(1)});
    let unit: vec3f = (q - vec3f(0.0, ${LOW_Y.toFixed(1)}, ${BOW.toFixed(1)}))/size;
    let cell: vec3f = clamp(unit, vec3f(0.0), vec3f(1.0));
    let air: vec4f = flowAt(cell);
    let shock: f32 = air.w - .08*aft + length((unit - cell)*size);
    var ds: f32 = .30 + .0040*t + .012*max(0.0, p.z - 14.0);
    let skirt: f32 = 1.7 + 5.5*behind*smoothstep(-26.0, -4.0, p.z)*(1.0 - smoothstep(17.0, 23.0, p.z));
    if (shock > skirt) {
      t = t + max(ds, (shock - skirt + .4)*.85);
      continue;
    }
    // Out among the tongues nothing is thin.
    ds *= stride;
    if (shock > 1.7) { ds = ds*2.0; }
    // Past the stern only the sheet and its refraction survive.
    var hull: f32 = 1e4;
    if (aft <= 0.0 || outside < .5) { hull = hullDistance(p); }
    if (outside < .5 && hull < .02) { t = t + .4; continue; }
    let mark: vec4f = heatAt(cell);
    let run: f32 = U.uHeat.z;
    // Streaks lie along the paths the air took round her.
    let path: vec2f = vec2f(air.x*clamp(p.x*4.0, -1.0, 1.0), air.y);
    let calm: f32 = max(mark.z, .75*(1.0 - outside))*grain;
    let broad: vec4f = fogAt(vec3f(path*.031, (p.z - run)*.0052));
    let fine: vec4f = fogAt(vec3f(path*.092 + broad.xy*.07, (p.z - run*1.24)*.0098));
    let hair: vec4f = fogAt(vec3f(path*.27 + fine.xy*.06, (p.z - run*1.1)*.0070));
    let body: f32 = mix(.5, .55*broad.w + .45*broad.z, .25 + .75*calm);
    let thread: f32 = mix(.5, .30*fine.x + .18*fine.w + .52*hair.x, calm);
    let mesh: f32 = .46*body + .54*thread;
    let age: f32 = mark.y*40.0 + aft;
    // Tongues: the older the gas, the less of it still burns, so each ends in a point.
    let cut: f32 = .40 + .0052*age;
    let strand: f32 = smoothstep(cut, cut + .17, mesh);
    var hot: f32 = 0.0;
    if (mark.x > .10 && aft <= 0.0) {
      let off: f32 = max(0.0, hull)/.50;
      hot = pow(mark.x, 2.2)*exp(-off*off)*(.7 + .6*thread);
    }
    let edge: f32 = (shock - .75)/.30;
    let wall: vec3f = min(unit*size + vec3f(9.0, 0.0, 9.0), (vec3f(1.0) - unit)*size);
    let inner: f32 = smoothstep(.5, 5.0, min(wall.x, wall.y));
    let bow: f32 = exp(-edge*edge)*exp(-max(0.0, p.z + 22.0)/15.0)*(1.0 - smoothstep(-4.0, 24.0, p.z))*(.55 + .9*body)*inner;
    let far: f32 = mix(1.0, across, outside*smoothstep(2.0, 20.0, p.z));
    let sheet: f32 = air.z*exp(-aft/22.0)*(2.7*strand*strand)*(1.0 - .5*min(1.0, hot))*exp(-age/34.0)*inner*far;
    // The layer between hull and shock flares in clumps that lick out past her outline.
    // Seen best from astern, where it stands round her against the ground.
    let clear0: f32 = max(0.0, hull);
    let room: f32 = (1.4 + .34*clamp(p.z + 25.0, 0.0, 32.0))*mix(.45, 1.0, behind);
    let lobe: f32 = .5*broad.w + .3*fine.x + .2*fine.w;
    let tongue: f32 = room*smoothstep(.36, .74, lobe) + .05;
    let flare: f32 = (1.0 - smoothstep(.10, 1.0, clear0/tongue));
    var licks: f32 = 0.0;
    if (flare > .01 && p.z < 22.0 && p.z > -26.0) {
      let silk: vec4f = fogAt(vec3f(path*.62 + hair.xy*.10, (p.z - run*1.15)*.0085));
      licks = .08 + .95*smoothstep(.40, .64, .55*hair.x + .45*fine.w) + 1.15*smoothstep(.52, .74, .7*silk.x + .3*hair.w);
    }
    let lick: f32 = flare*licks*exp(-clear0/(.52*room))*smoothstep(-26.0, -12.0, p.z)*(1.0 - smoothstep(2.0, 22.0, p.z))*(.62 + .38*smoothstep(-6.0, 5.0, -p.y))*inner*grain*mix(.35, 1.0, behind);
    let clear: f32 = smoothstep(U.uEye.w*.35, U.uEye.w, t);
    let warm: f32 = U.uHeat.x*(exp(-age/9.5)*.80 + .30*strand);
    // The last stride ends at her skin, or each one more would show as a contour.
    let gain: f32 = min(ds, solid - t)*clear;
    light = light + gain*(vec3f(1.0, .50, .34)*(hot*(2.8 + .5*lit)*U.uHeat.x) + plasmaTint(warm, lit)*(sheet*.82) + plasmaTint(U.uHeat.x*(.16 + .55*flare*exp(-clear0/3.0)), lit)*(lick*.15) + vec3f(.60, .36, .78)*(bow*.075));
    thick = thick + gain*(hot*.30 + sheet*(.20 + .32*lit) + lick*(.05 + .16*lit) + bow*.02);
    warp = warp + (fine.xy - vec2f(.5))*(gain*(sheet + hot)*.0011);
    t = t + ds;
  }
  if (outside > .5) {
    for (var i: i32 = 0; i < 6; i++) {
      var tip: vec4f = U.uTip0;
      if (i/2 == 1) { tip = U.uTip1; }
      if (i/2 == 2) { tip = U.uTip2; }
      let one: vec4f = streamer(eye, way, tip, 1.0 - 2.0*f32(i%2), solid, lit);
      light = light + one.rgb;
      thick = thick + one.a*(.15 + .5*lit);
    }
  }
  // Leading edges glow themselves, and cool more slowly than the air.
  if (solid < 1e5 && U.uHeat.y > .003) {
    let p: vec3f = eye + way*solid;
    let cell: vec3f = clamp((vec3f(abs(p.x), p.y, p.z) - vec3f(0.0, ${LOW_Y.toFixed(1)}, ${BOW.toFixed(1)}))/vec3f(${SIZE_X.toFixed(1)}, ${SIZE_Y.toFixed(1)}, ${SIZE_Z.toFixed(1)}), vec3f(0.0), vec3f(1.0));
    let k: f32 = pow(heatAt(cell).x, 1.6)*U.uHeat.y;
    skin = mix(vec3f(.50, .050, .008), vec3f(1.0, .36, .10), k)*(k*k*1.5);
  }
  if (outside < .5) { light = light + canopyLight(way, U.uHeat.z, lit*.4)*.62; }
  let glow: f32 = U.uHeat.w*mix(U.uDepth.w, 1.0, outside);
  let bend: vec2f = warp*smoothstep(vec2f(0.0), vec2f(.2), vec2f(1.0) - abs(at));
  if (solid < 1e5) {
    // A layer looked straight through is thin: her plating stays in sight under it.
    return vec4f((sceneAt(at) + skin)*exp(-thick*glow*.22) + light*(glow*U.uDepth.z), 1.0);
  }
  return vec4f(sceneAt(at + bend)*exp(-thick*glow) + light*glow, 1.0);
}
`;

const _m = new THREE.Matrix4(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), _back = new THREE.Vector3(), _v = new THREE.Vector3();

/** field: texture of hullField(), distance: hullSampler() of it. */
export function createEntryPlasma(field, distance, { flow, heat } = entryField(distance)) {
  const uniforms = { tDiffuse: { value: null }, tDepth: { value: null }, uHull: { value: field }, uFog: { value: liteCloudNoiseTexture() }, uAir: { value: flow }, uStruck: { value: heat } };
  for (const [name] of PLASMA_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const u = name => uniforms[name].value;
  entryTips(distance).forEach((tip, i) => u('uTip' + i).fromArray(tip));
  let active = false, inside = false, clock = 0, gust = .5;
  return {
    uniforms,
    get active() { return active; },
    get before() { return active && inside; },
    get after() { return active && !inside; },
    /** 0..1, how the glow wavers. */
    get gust() { return gust; },
    update(dt, input) {
      const glow = input?.heat || 0, state = u('uHeat');
      clock = (clock + dt) % 3600;
      // Skin takes seconds to heat and longer to cool.
      state.y += (glow - state.y) * (1 - Math.exp(-dt * (glow > state.y ? .75 : .28)));
      state.x = glow;
      state.z = (state.z + dt * 128) % 1e5;
      gust = .5 + .5 * Math.sin(clock * 11.3) * Math.sin(clock * 7.1 + 1.3) * Math.sin(clock * 2.9 + .4);
      state.w = Math.pow(glow, 1.15) * (.90 + .20 * gust);
      active = glow > .004 || state.y > .02;
    },
    /** Once the camera is final. hull: its world matrix. up: away from the ground, rim: sine of the horizon's height. */
    view(camera, hull, { cockpit = false, day = 0, up = null, rim = 0 } = {}) {
      if (!active) return;
      inside = cockpit;
      _m.copy(hull).invert().multiply(camera.matrixWorld).extractBasis(_right, _up, _back);
      const p = camera.projectionMatrix.elements, x = 1 / p[0], y = 1 / p[5];
      _v.setFromMatrixPosition(_m);
      u('uEye').set(_v.x, _v.y, _v.z, cockpit ? 11 : 34);
      u('uRight').set(_right.x * x, _right.y * x, _right.z * x, x);
      u('uUp').set(_up.x * y, _up.y * y, _up.z * y, day);
      if (up) {
        _v.copy(up).transformDirection(_m.copy(hull).invert());
        u('uSky').set(_v.x, _v.y, _v.z, rim);
      } else u('uSky').set(0, 0, 0, 1);
      u('uAhead').set(-_back.x, -_back.y, -_back.z, cockpit ? 0 : 1);
      u('uDepth').x = p[10];
      u('uDepth').y = p[14];
      u('uDepth').z = .17;
      u('uDepth').w = .34;
    },
    dispose() { flow.dispose(); heat.dispose(); },
  };
}
