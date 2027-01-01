// The shapes of what a race is made of: the masts of a gate, the line between them, a ramp,
// and those who ride along. How they are lit is race-wgsl.js.
import * as THREE from 'three';
import { loadKit } from '../../rover/model.js';
import { GloveBones, POSES } from '../explorer/glove.js';
import { explorerModel } from '../explorer/model.js';
import { STUFF } from '../explorer/suit-finish.js';
import { ACROSS } from '../board/stance.js';
import { SIDE, rampAt, tailOf } from './ramps.js';

const V = THREE.Vector3, { ceil, cos, max, min, sin, PI } = Math, { clamp, lerp, smoothstep } = THREE.MathUtils;
const attribute = (list, size) => new THREE.BufferAttribute(new Float32Array(list), size);
function geometry({ at, out, look, uv, index }) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', attribute(at, 3)); g.setAttribute('normal', attribute(out, 3)); g.setAttribute('aLook', attribute(look, 4)); g.setAttribute('uv', attribute(uv, 2)); g.setIndex(index); g.computeBoundingSphere(); return g;
}

// How a mast stands, foot to tip: a long shallow bow, closing in a little over whoever goes through.
const BOW = [[.06, -.7], [.60, 1.6], [.82, 4.3], [-.30, 6.6]];
const bowAt = (t, k) => { const s = 1 - t; return s * s * s * BOW[0][k] + 3 * s * s * t * BOW[1][k] + 3 * s * t * t * BOW[2][k] + t * t * t * BOW[3][k]; };

/**
 * The two masts of a gate, each at x = 0 with its foot at y = 0; the shader sets them apart. Each is two fins of dark
 * glass, thin as a hand, and in the gap between them a wire that shines. aLook: across (the wire: which way out of its
 * middle), along, what it is (0 a fin, 1 the wire, 2 the air about it), which side. uv: across -1 to 1, foot to tip.
 */
export function bladesForm() {
  const at = [], out = [], look = [], uv = [], index = [], TURN = .62, c = cos(TURN), s = sin(TURN);
  const spot = (t) => { const x = bowAt(t, 0), y = bowAt(t, 1), t1 = min(1, t + 1e-3), t0 = max(0, t - 1e-3), dx = bowAt(t1, 0) - bowAt(t0, 0), dy = bowAt(t1, 1) - bowAt(t0, 1), l = Math.hypot(dx, dy); return { x, y, tx: dx / l, ty: dy / l }; };
  const along = []; for (let k = 0, far = 0, was = spot(0); k <= 400; k++) { const p = spot(k / 400); far += Math.hypot(p.x - was.x, p.y - was.y); along.push(far); was = p; } const reach = (t) => along[Math.round(clamp(t, 0, 1) * 400)];
  // across a mast: in the plane of the gate and turned a little out of it, toward who comes; `off` metres from its middle
  const across = (p, off, through = 0) => new V(p.x + p.ty * c * off - p.ty * s * through, p.y - p.tx * c * off + p.tx * s * through, s * off + c * through);
  const sheet = (rows, cols, point) => {
    for (const side of [-1, 1]) { const first = at.length / 3; for (let k = 0; k <= rows; k++) for (let i = 0; i <= cols; i++) {
      const q = point(k / rows, i / cols, side); at.push(q.p.x * side, q.p.y, q.p.z); out.push(q.n.x * side, q.n.y, q.n.z); look.push(q.a, q.l, q.what, side); uv.push(q.u, q.t);
      if (k && i) { const a = first + (k - 1) * (cols + 1) + i - 1, b = a + 1, e = a + cols + 1, d = e + 1; if (side * (q.turn ?? 1) > 0) index.push(a, b, e, b, d, e); else index.push(a, e, b, b, e, d); }
    } }
  };
  // off: of its middle; from, to: of the whole; wide(t): of its own; deep: how thick for its width
  const fin = (off, from, to, wide, deep) => { for (const face of [1, -1]) sheet(40, 8, (k, i) => {
    const t = lerp(from, to, k), p = spot(t), w = wide(k), u = -cos(PI * i), thick = deep * w * (1 - u * u) + .004, n = new V(p.ty * (c * u * deep * 2.2 - s * face), -p.tx * (c * u * deep * 2.2 - s * face), s * u * deep * 2.2 + c * face).normalize();
    return { p: across(p, off(k) + u * w / 2, face * thick / 2), n, a: off(k) + u * w / 2, l: reach(t), what: 0, u, t, turn: face };
  }); };
  fin(() => .085, 0, 1, (k) => (.15 + .11 * smoothstep(k, 0, .30)) * (1 - smoothstep(k, .45, 1.0)) ** .9 + .010, .22);
  fin((k) => -.075 - .020 * sin(PI * k), .115, .70, (k) => .085 * smoothstep(k, 0, .22) * (1 - smoothstep(k, .55, 1)) + .008, .30);
  // the wire: its points in its middle and the way out of it beside, for the shader to draw it as thin as can still be seen
  const wire = (k) => lerp(.118, .93, k), gap = (t) => -.030 + .030 * smoothstep(t, .66, .93);
  sheet(48, 6, (k, i) => { const t = wire(k), p = spot(t), a = 2 * PI * i, o = across(p, gap(t)), n = new V(p.ty * cos(a), -p.tx * cos(a), -sin(a)); return { p: o, n, a: .009 * smoothstep(1 - k, 0, .02), l: reach(t), what: 1, u: 0, t, turn: 1 }; });
  sheet(24, 1, (k, i) => { const t = lerp(.09, .96, k), p = spot(t); return { p: across(p, gap(t)), n: new V(p.tx, p.ty, 0), a: .34, l: reach(t), what: 2, u: i * 2 - 1, t, turn: 1 }; });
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
  const at = [], out = [], look = [], uv = [], index = [], COLS = ceil(half * 2 / .5), ROWS = 6;
  for (let k = 0; k <= ROWS; k++) for (let i = 0; i <= COLS; i++) {
    const u = 2 * i / COLS - 1, v = k / ROWS, y = v * (1.25 + 3.2 * u * u * u * u), t = clamp((y + .7) / 7.3, 0, 1), x = u * (half + bowAt(t, 0) * u * u), p = place(x, y); at.push(p.x, p.y, p.z); out.push(0, 0, 1); look.push(x, y, 0, 0); uv.push(u, v);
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
  forms ||= formsOf(boardPieces); forms.catch(() => { forms = null; }); return forms;
}
export const HANDS = 35, BOARD_BONE = HANDS + 2;
/** The same with something else under them: pieces(kit) gives [{ name, place (in the axes of the body), bone }] out of the kit of the slope; fingers: how their hands are shut. */
export const formsOf = (pieces, fingers = POSES.loose) => Promise.all([explorerModel(), loadKit('slope')]).then(([parts, kit]) => ({ near: ghostForm(parts, kit, pieces(kit), '-far', 'far', fingers), far: ghostForm(parts, kit, pieces(kit), '-shade', 'shade', fingers) }));
// the board: a rider's axes are its own turned by ACROSS
function boardPieces(kit) {
  const back = new THREE.Matrix4().makeRotationFromQuaternion(ACROSS.clone().invert()), lay = (name, place) => ({ name, place: back.clone().multiply(place), bone: BOARD_BONE });
  return [lay('board', new THREE.Matrix4()), ...['binding', 'back', 'clasp', 'nozzle'].flatMap((name) => kit.places.filter((p) => p.part === name).map(({ matrix }) => lay(name, new THREE.Matrix4().fromArray(matrix))))];
}
function ghostForm(parts, kit, pieces, level, hands, fingers) {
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
    const g = parts.gloves[hands][i], { position: p, normal: n, skinIndex: b, skinWeight: w } = g.attributes, joints = new GloveBones(side); joints.set(fingers); const _p = new V(), _q = new V();
    add(g, (k) => {
      _p.set(0, 0, 0); _q.set(0, 0, 0); for (const c of ['getX', 'getY', 'getZ', 'getW']) { const m = joints.matrices[b[c](k)], much = w[c](k); if (!(much > 0) || !m) continue; _p.addScaledVector(_v.fromBufferAttribute(p, k).applyMatrix4(m), much); _q.addScaledVector(_n.fromBufferAttribute(n, k).transformDirection(m), much); }
      _p.z -= .022; put(_p, _q.normalize(), [.42, 0], [HANDS + i, 0, 0, 0], [1, 0, 0, 0]);
    });
  });
  const whole = '.far';
  const shade = (y) => { const c = kit.rows[Math.round((y ?? 0) * 255) * 3] ?? [.5, .5, .5]; return clamp((.2126 * c[0] + .7152 * c[1] + .0722 * c[2]) ** .5 * 1.25, .06, 1); };
  const lay = (name, m, bone) => { const g = kit.pieces.get(name + whole) ?? kit.pieces.get(name), { position: p, normal: n, _paint } = g.attributes; add(g, (k) => put(_v.fromBufferAttribute(p, k).applyMatrix4(m), _n.fromBufferAttribute(n, k).transformDirection(m), [shade(_paint?.getY(k)), 2], [bone, 0, 0, 0], [1, 0, 0, 0])); };
  for (const { name, place, bone } of pieces) lay(name, place, bone);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', attribute(at, 3)); g.setAttribute('normal', attribute(out, 3)); g.setAttribute('aPart', attribute(part, 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(bones), 4)); g.setAttribute('skinWeight', attribute(weights, 4)); g.setIndex(at.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(index), 1) : new THREE.BufferAttribute(new Uint16Array(index), 1));
  g.boundingSphere = new THREE.Sphere(new V(0, .95, 0), 1.5); return g;
}
