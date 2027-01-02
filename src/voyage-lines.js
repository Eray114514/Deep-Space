// The light a voyage drive sheds, drawn the way iron filings show a magnet: hundreds
// of sparks, each a grain with a glow of its own and a tail that crumbles away, that leave the point at the bow, spread, close round the real
// hull and run aft along it. The paths are traced once through the hull's distance
// field, as water would take past her. What moves along them, how long the sparks are
// and how many burn is a matter of the moment (see `update` in voyage-wake.js).
// HALCYON body coordinates, metres, nose at -Z.
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { makeRng } from './rng.js';
import { webgpuPort } from './webgpu/registry.js';

export const BOW = [0, -.35, -22.4];
const PATHS = 460, STATIONS = 132;
// A source in a stream: half the width and the height the paths open to.
const WIDE = 19, HIGH = 8.5;
const WIDER = 4.2;

/** field(x, y, z): signed metres to the hull. */
export function tracePaths(field, count = PATHS) {
  const rand = makeRng('voyage-lines:v1'), paths = [];
  const p = new THREE.Vector3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  const squash = HIGH / WIDE, source = WIDE * WIDE / 4;
  for (let i = 0; i < count; i++) {
    // Evenly over the section they open to, so none crowd at the axis.
    const share = (i + rand()) / count, lean = Math.acos(1 - 2 * share ** 1.15), turn = i * 2.399963 + .8 * rand();
    const clear = .16 + 2.3 * rand() ** 3;
    v.set(Math.sin(lean) * Math.cos(turn), Math.sin(lean) * Math.sin(turn), Math.cos(lean));
    p.set(BOW[0] + v.x * .22, BOW[1] + v.y * .22 * squash, BOW[2] + v.z * .22);
    const points = [p.x, p.y, p.z], runs = [0];
    for (let run = 0, step = .22; p.z < 190 && points.length < 1500;) {
      const x = p.x - BOW[0], y = (p.y - BOW[1]) / squash, z = p.z - BOW[2], r = Math.max(.2, Math.hypot(x, y, z));
      const k = source / r ** 3;
      v.set(k * x, k * y * squash, 1 + k * z);
      if (p.z < 26) {
        const d = field(p.x, p.y, p.z);
        if (d < clear + 2.2) {
          const e = .5;
          n.set(field(p.x + e, p.y, p.z) - field(p.x - e, p.y, p.z), field(p.x, p.y + e, p.z) - field(p.x, p.y - e, p.z),
            field(p.x, p.y, p.z + e) - field(p.x, p.y, p.z - e));
          if (n.lengthSq() > 1e-8) {
            n.normalize();
            const into = v.dot(n), near = 1 - THREE.MathUtils.smoothstep(d, clear, clear + 2.2);
            if (into < 0) v.addScaledVector(n, -into * near);
            if (d < clear) v.addScaledVector(n, (clear - d) * 1.6 * v.length());
          }
        }
      }
      step = p.z < 20 ? Math.min(.62, step * 1.1) : step * 1.045;
      p.addScaledVector(v.normalize(), step);
      run += step;
      points.push(p.x, p.y, p.z);
      runs.push(run);
    }
    paths.push({ points, runs, seed: rand(), other: rand() });
  }
  return paths;
}

function ribbons(paths) {
  const total = paths.length * STATIONS * 2, position = new Float32Array(total * 3), ahead = new Float32Array(total * 3), run = new Float32Array(total * 4);
  const index = new Uint32Array(paths.length * (STATIONS - 1) * 6);
  let o = 0, f = 0;
  for (const { points, runs, seed, other } of paths) {
    const last = runs.length - 1, base = o;
    let at = 0;
    const place = r => {
      while (at < last - 1 && runs[at + 1] < r) at++;
      const t = Math.min(1, (r - runs[at]) / (runs[at + 1] - runs[at]));
      return [0, 1, 2].map(c => points[at * 3 + c] + (points[at * 3 + 3 + c] - points[at * 3 + c]) * t);
    };
    for (let j = 0; j < STATIONS; j++) {
      // Close together round the bow, a few metres apart where the paths are straight.
      const x = j / (STATIONS - 1), r = runs[last] * (.12 * x + .88 * x ** 2.1);
      const here = place(r), next = place(Math.min(runs[last], r + .05)), from = at;
      if (j === STATIONS - 1) next[2] = here[2] + .05;
      at = Math.min(from, at);
      for (const side of [-1, 1]) {
        position.set(here, o * 3);
        ahead.set([next[0] - here[0], next[1] - here[1], next[2] - here[2]].map(d => d * 20), o * 3);
        run.set([r, side, Math.round(seed * 256) / 256, Math.round(other * 256) / 256], o * 4);
        o++;
      }
      if (!j) continue;
      const b = base + j * 2;
      index.set([b - 2, b - 1, b, b - 1, b + 1, b], f);
      f += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aAhead', new THREE.BufferAttribute(ahead, 3));
  geometry.setAttribute('aRun', new THREE.BufferAttribute(run, 4));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

export const LINES_LAYOUT = [
  ['uClock', 'vec4f'],   // seconds, metres the sparks have run, length of a spark, share of them that burn
  ['uReach', 'vec4f'],   // how far aft they have come, metres that fade behind that, light, how unsteady they are
  ['uLens', 'vec4f'],    // metres a pixel covers at one metre, 1 seen from outside and 0 from the seat, extra width, unused
  ['uAhead', 'vec4f'],   // view direction, shared with the skin
];

export const linesSource = /* wgsl */`
fn sparkHash(x: f32) -> f32 {
  return fract(sin(x*78.233 + 1.713)*43758.547);
}
// run: metres from the bow, side, two seeds.
fn sparkPoint(p: vec3f, ahead: vec3f, run: vec4f, eye: vec3f) -> vec3f {
  let clock: f32 = U.uClock.x;
  let a: f32 = run.z*40.0;
  let b: f32 = run.w*40.0;
  // They quiver as they go, more the further they are from her.
  let k: f32 = U.uReach.w*(.010 + .0030*run.x)*smoothstep(.5, 9.0, run.x);
  let off: vec3f = vec3f(sin(run.x*.19 - clock*11.0 + a) + .3*sin(run.x*.43 - clock*23.0 + b),
    sin(run.x*.17 - clock*9.0 + b) + .3*sin(run.x*.47 - clock*21.0 + a), 0.0)*k;
  let here: vec3f = p + off;
  let far: f32 = max(.5, dot(here - eye, U.uAhead.xyz));
  let side: vec3f = cross(ahead, eye - here);
  // Never thinner than the picture can hold, never more than a few millimetres.
  let w: f32 = max(.006, (1.45 + U.uLens.z)*U.uLens.x*far);
  // (the strip is wider than the grain, for the light round it)
  return here + side*(run.y*w*${WIDER.toFixed(1)}/max(1e-5, length(side)));
}
// x: light, y: how much of the width is used, z: metres in one length of the pattern
fn sparkTint(p: vec3f, run: vec4f, eye: vec3f) -> vec4f {
  let away: f32 = distance(eye, p);
  let near: f32 = smoothstep(2.0 + 5.0*U.uLens.y, 9.0 + 7.0*U.uLens.y, away);
  let reach: f32 = 1.0 - smoothstep(U.uReach.x - U.uReach.y, U.uReach.x, run.x);
  // Out in the wake they thin away.
  let wake: f32 = exp(-max(0.0, p.z - 16.0)*.017);
  // From the seat they are only seen going by, not where they part at the bow.
  let seat: f32 = mix(.55*smoothstep(7.0, 22.0, run.x), 1.0, U.uLens.y);
  return vec4f(near*reach*wake*seat*U.uReach.z, away, 0.0, 0.0);
}
fn sparkLight(run: vec4f, tint: vec4f, dx: f32) -> vec4f {
  let size: f32 = U.uClock.z;
  // (The seeds are whole steps of 1/256, so that no pixel reads another one.)
  // The pattern along one path: a spark now and then, each with a light of its own.
  let gap: f32 = size*(2.2 + 3.4*run.w);
  let pace: f32 = .72 + .56*run.z;
  let x: f32 = (run.x - U.uClock.y*pace)/gap + run.z*61.0;
  let cell: f32 = floor(x);
  let one: f32 = sparkHash(cell*1.37 + floor(run.w*256.0 + .5)*1.21);
  let two: f32 = sparkHash(cell*2.11 + floor(run.z*256.0 + .5)*.67);
  let at: f32 = (x - cell)*gap;
  let span: f32 = size*(.35 + .65*two);
  let blur: f32 = max(.04, 1.4*dx);
  // It leads with its bright end and trails off behind.
  let head: f32 = 1.0 - smoothstep(span - blur, span + blur, at);
  let tail: f32 = smoothstep(0.0, span, at);
  let burn: f32 = step(1.0 - U.uClock.w, one)*(.10 + .90*two*two*two);
  // What trails behind is not a line but what has come off it: crumbs, fewer and smaller further back.
  let piece: f32 = at/(span*.085) + two*9.0;
  let crumb: f32 = sparkHash(floor(piece) + cell*3.1 + floor(run.w*256.0 + .5)*.37);
  let lie: f32 = fract(piece) - .5;
  let dusty: f32 = crumb*crumb*2.4*exp(-lie*lie*15.0);
  let told: f32 = 1.0 - smoothstep(.35, 1.1, dx/(span*.085));
  let broken: f32 = mix(mix(.62, dusty, told), 1.0, smoothstep(.80, .97, tail));
  let y: f32 = run.y*${WIDER.toFixed(1)}/mix(.55, 1.25, tail*tail);
  let body: f32 = head*tail*tail*broken;
  // a round light about the grain itself
  let ahead: f32 = (at - span*.96)/max(span*.055, 1.2*dx);
  let glow: f32 = .16*exp(-abs(run.y)*5.0 - ahead*ahead*.16)*(1.0 - smoothstep(.75, 1.0, abs(run.y)));
  let across: f32 = .95*exp(-y*y*3.0);
  let hot: f32 = body*burn;
  let tone: vec3f = mix(vec3f(.10, .28, .95), vec3f(.74, .90, 1.0), clamp(hot*1.7*tail + .35*exp(-run.x*.10), 0.0, 1.0));
  return vec4f((tone*hot*across + vec3f(.36, .62, 1.0)*glow*burn)*tint.x, 1.0);
}
`;

export function createVoyageLines(field, shared) {
  const geometry = ribbons(tracePaths(field)), uniforms = {};
  for (const [name] of LINES_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  uniforms.uAhead = shared;
  const material = new THREE.ShaderMaterial({
    name: 'voyage lines',
    uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('voyage-lines')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Voyage lines';
  mesh.frustumCulled = false; // shown and hidden with the wake it hangs on
  mesh.renderOrder = 9;
  return { mesh, uniforms, dispose() { geometry.dispose(); material.dispose(); } };
}
