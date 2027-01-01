// The shapes of what a race is made of: the blades of a gate, the line between them, a ramp,
// and those who ride along. How they are lit is race-wgsl.js.
import * as THREE from 'three';
import { loadKit } from '../../rover/model.js';
import { GloveBones, POSES } from '../explorer/glove.js';
import { explorerModel } from '../explorer/model.js';
import { STUFF } from '../explorer/suit-finish.js';
import { ACROSS } from '../board/stance.js';
import { SIDE, rampAt, tailOf } from './ramps.js';

const V = THREE.Vector3, { ceil, cos, max, min, sin, PI } = Math, { clamp, smoothstep } = THREE.MathUtils;
const attribute = (list, size) => new THREE.BufferAttribute(new Float32Array(list), size);
function geometry({ at, out, look, uv, index }) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', attribute(at, 3)); g.setAttribute('normal', attribute(out, 3)); g.setAttribute('aLook', attribute(look, 4)); g.setAttribute('uv', attribute(uv, 2)); g.setIndex(index); g.computeBoundingSphere(); return g;
}

/**
 * The two blades of a gate, each at x = 0 with its foot at y = 0; the shader sets them apart. They lean out and close
 * in again over whoever goes through, thin as leaves at their edges and turned a little to who comes.
 */
export function bladesForm(tall = 1) {
  const at = [], out = [], look = [], uv = [], index = [], P = [[.20, -.7], [1.55, 2.0], [1.45, 5.0], [-1.55, 6.9]].map(([x, y]) => [x * tall, y * tall]), TURN = .52, ROWS = 44, COLS = 12;
  const curve = (t) => { const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t; return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]]; };
  const wide = (t) => tall * (.62 + .62 * smoothstep(t, 0, .34)) * (1 - smoothstep(t, .42, 1.0)) ** .8 + .012, along = [0]; for (let k = 1; k <= ROWS; k++) { const a = curve((k - 1) / ROWS), b = curve(k / ROWS); along.push(along[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const point = (t, u, face, side) => {
    const [x, y] = curve(t), [x1, y1] = curve(min(1, t + 1e-3)), [x0, y0] = curve(max(0, t - 1e-3)), l = Math.hypot(x1 - x0, y1 - y0), tx = (x1 - x0) / l, ty = (y1 - y0) / l, w = wide(t), c = cos(TURN), s = sin(TURN), thick = .15 * w * (1 - u * u), h = u * w / 2;
    // across the blade: in the plane of the gate and out of it; through it: square to that
    const p = new V(x + ty * c * h, y - tx * c * h, s * h), b = new V(-ty * s, tx * s, c).multiplyScalar(face * thick / 2); p.add(b); p.x *= side; return { p, w, thick };
  };
  for (const side of [-1, 1]) for (const face of [-1, 1]) {
    const first = at.length / 3;
    for (let k = 0; k <= ROWS; k++) for (let i = 0; i <= COLS; i++) {
      const t = k / ROWS, u = -cos(PI * i / COLS), { p, w, thick } = point(t, u, face, side), du = point(t, min(1, u + .02), face, side).p.sub(point(t, max(-1, u - .02), face, side).p), dt = point(min(1, t + .004), u, face, side).p.sub(point(max(0, t - .004), u, face, side).p), n = du.cross(dt).normalize();
      if (n.z * face < 0) n.negate(); at.push(p.x, p.y, p.z); out.push(n.x, n.y, n.z); look.push(u * w / 2, along[k], thick, side); uv.push(u, t);
      if (k && i) { const a = first + (k - 1) * (COLS + 1) + i - 1, b = a + 1, c = a + COLS + 1, d = c + 1; if (side * face > 0) index.push(a, b, c, b, d, c); else index.push(a, c, b, b, c, d); }
    }
  }
  return geometry({ at, out, look, uv, index });
}

/** The line on the snow: `half` to each side, `long` metres of it down the hill. place(x, z): where that point of it is, a Vector3. */
export function lineForm(half, long, place) {
  const at = [], out = [], look = [], uv = [], index = [], COLS = ceil(half * 2 / .8), ROWS = 6;
  for (let k = 0; k <= ROWS; k++) for (let i = 0; i <= COLS; i++) {
    const u = 2 * i / COLS - 1, v = 2 * k / ROWS - 1, p = place(u * half, v * long / 2); at.push(p.x, p.y, p.z); out.push(0, 1, 0); look.push(u * half, v * long / 2, 0, 2); uv.push(u, v);
    if (k && i) { const a = (k - 1) * (COLS + 1) + i - 1, b = a + 1, c = a + COLS + 1; index.push(a, c, b, b, c, c + 1); }
  }
  return geometry({ at, out, look, uv, index });
}

/** The veil from blade to blade: high at the blades, low in the middle. place(x, y): the point so high over the snow of the line. It meets them all the way up. */
export function veilForm(half, place) {
  const at = [], out = [], look = [], uv = [], index = [], COLS = ceil(half * 2 / .7), ROWS = 6;
  for (let k = 0; k <= ROWS; k++) for (let i = 0; i <= COLS; i++) {
    const u = 2 * i / COLS - 1, v = k / ROWS, y = v * (1.5 + 4.4 * u * u), t = clamp((y + .7) / 7.6, 0, 1), bulge = 3 * (1 - t) * (1 - t) * t * 1.55 + 3 * (1 - t) * t * t * 1.45 - t * t * t * 1.55, x = u * (half + bulge * u * u), p = place(x, y); at.push(p.x, p.y, p.z); out.push(0, 0, 1); look.push(x, y, 0, 0); uv.push(u, v);
    if (k && i) { const a = (k - 1) * (COLS + 1) + i - 1, b = a + 1, c = a + COLS + 1; index.push(a, b, c, b, c + 1, c); }
  }
  return geometry({ at, out, look, uv, index });
}

/** A ramp, as it bears: r as in ramps.js. place(x, z, high): the point so high over the snow. */
export function rampForm(r, place) {
  const at = [], out = [], look = [], uv = [], index = [], s = sin(r.yaw), c = cos(r.yaw), tail = tailOf(r), xs = [], zs = [];
  for (let i = -8; i <= 8; i++) xs.push(i / 8 * (r.half - .1)); for (const o of [.10, .22, .34, .46, .58]) { const x = r.half - .1 + o * (SIDE + .1) / .6; xs.push(x); xs.unshift(-x); }
  for (let k = 0; k <= 26; k++) zs.push(-r.long * (1 - k / 26)); for (const o of [.06, .16, .28, .42, .56, .70, .84, 1]) zs.push(o * tail);
  const spot = (along, across) => { const x = r.x - s * along + c * across, z = r.z - c * along - s * across, high = rampAt(r, x, z); return { p: place(x, z, high), high }; };
  zs.forEach((along, k) => xs.forEach((across, i) => {
    const { p, high } = spot(along, across), a = spot(along + .05, across).p.sub(spot(along - .05, across).p), b = spot(along, across + .05).p.sub(spot(along, across - .05).p), n = b.cross(a).normalize(); if (n.y < 0) n.negate();
    at.push(p.x, p.y, p.z); out.push(n.x, n.y, n.z); look.push(across, along, high, 3); uv.push(across / r.half, along / r.long);
    if (k && i) { const w = xs.length, e = (k - 1) * w + i - 1; index.push(e, e + 1, e + w, e + 1, e + w + 1, e + w); }
  }));
  return geometry({ at, out, look, uv, index });
}

// ---- those who ride along ---------------------------------------------------------------------

export const EXTRA = 3;                                    // bones more than the rig has: each hand as it is really turned, and the board
const SHINES = new Set(['visor', 'lamp', 'orange', 'signal', 'screen', 'lens', 'nozzle']);
let forms = null;
/** { near, far }: the suit with its hands and the board they stand on in one piece, over the rig's bones and `EXTRA` more. Fetched once. */
export function ghostForms() {
  forms ||= Promise.all([explorerModel(), loadKit('slope')]).then(([parts, kit]) => ({ near: ghostForm(parts, kit, '-far', 'far'), far: ghostForm(parts, kit, '-shade', 'shade') })); forms.catch(() => { forms = null; }); return forms;
}
export const HANDS = 35, BOARD_BONE = HANDS + 2;
function ghostForm(parts, kit, level, hands) {
  const at = [], out = [], part = [], bones = [], weights = [], index = [], _v = new V(), _n = new V();
  // only what is drawn of each, for the levels of the suit lie over the same points
  const add = (g, each) => { const to = new Map(), { array } = g.index; for (let i = 0; i < array.length; i++) { const k = array[i]; let j = to.get(k); if (j === undefined) { j = at.length / 3; to.set(k, j); each(k); } index.push(j); } };
  const put = (p, n, look, b, w) => { at.push(p.x, p.y, p.z); out.push(n.x, n.y, n.z); part.push(...look); bones.push(...b); weights.push(...w); };
  for (const name of ['lower', 'arms', 'upper', 'pack']) {
    const g = parts[name + level], { position: p, normal: n, kind, skinIndex: b, skinWeight: w } = g.attributes;
    add(g, (k) => {
      const id = kind ? kind.normalized ? Math.round(kind.getX(k) * 255) : kind.getX(k) : 0, stuff = STUFF[id] ?? STUFF[0], light = .2126 * stuff[1] + .7152 * stuff[2] + .0722 * stuff[3];
      put(_v.fromBufferAttribute(p, k), _n.fromBufferAttribute(n, k), [clamp(light ** .55 * 1.35, 0, 1), SHINES.has(stuff[0]) ? 1 : 0], [b.getX(k), b.getY(k), b.getZ(k), b.getW(k)], [w.getX(k), w.getY(k), w.getZ(k), w.getW(k)]);
    });
  }
  // the gloves, half shut, once and for all
  [-1, 1].forEach((side, i) => {
    const g = parts.gloves[hands][i], { position: p, normal: n, skinIndex: b, skinWeight: w } = g.attributes, joints = new GloveBones(side); joints.set(POSES.loose); const _p = new V(), _q = new V();
    add(g, (k) => {
      _p.set(0, 0, 0); _q.set(0, 0, 0); for (const c of ['getX', 'getY', 'getZ', 'getW']) { const m = joints.matrices[b[c](k)], much = w[c](k); if (!(much > 0) || !m) continue; _p.addScaledVector(_v.fromBufferAttribute(p, k).applyMatrix4(m), much); _q.addScaledVector(_n.fromBufferAttribute(n, k).transformDirection(m), much); }
      _p.z -= .022; put(_p, _q.normalize(), [.42, 0], [HANDS + i, 0, 0, 0], [1, 0, 0, 0]);
    });
  });
  // the board: a rider's axes are its own turned by ACROSS
  const back = new THREE.Matrix4().makeRotationFromQuaternion(ACROSS.clone().invert()), whole = '.far';
  const shade = (y) => { const c = kit.rows[Math.round((y ?? 0) * 255) * 3] ?? [.5, .5, .5]; return clamp((.2126 * c[0] + .7152 * c[1] + .0722 * c[2]) ** .5 * 1.25, .06, 1); };
  const lay = (name, place) => { const g = kit.pieces.get(name + whole) ?? kit.pieces.get(name), m = back.clone().multiply(place), { position: p, normal: n, _paint } = g.attributes; add(g, (k) => put(_v.fromBufferAttribute(p, k).applyMatrix4(m), _n.fromBufferAttribute(n, k).transformDirection(m), [shade(_paint?.getY(k)), 2], [BOARD_BONE, 0, 0, 0], [1, 0, 0, 0])); };
  lay('board', new THREE.Matrix4()); for (const name of ['binding', 'back', 'clasp', 'nozzle']) for (const { matrix } of kit.places.filter((p) => p.part === name)) lay(name, new THREE.Matrix4().fromArray(matrix));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', attribute(at, 3)); g.setAttribute('normal', attribute(out, 3)); g.setAttribute('aPart', attribute(part, 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(bones), 4)); g.setAttribute('skinWeight', attribute(weights, 4)); g.setIndex(at.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(index), 1) : new THREE.BufferAttribute(new Uint16Array(index), 1));
  g.boundingSphere = new THREE.Sphere(new V(0, .95, 0), 1.5); return g;
}
