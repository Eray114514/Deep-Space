// Shared first-person viewmodel building blocks for the surface arsenal:
//   - Real-time planetary sun/sky environment uniforms for optic glass
//   - Micro-detail & rain-bead PBR shader patcher (chainable on existing shaders)
//   - Articulated gloved hands (`buildHand`) + right/left hand rig helpers
//   - Volumetric/starburst muzzle flash (`buildMuzzleFlash`)
//   - Parallax-free reflex/holo/chevron/microdot lens (`buildOpticLens`)
//   - Live magnified scope ocular display (`buildMagnifiedScopeDisplay`)
//   - Critically-damped spring & pose math utilities
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { webgpuPort } from '../webgpu/registry.js';

const V3 = THREE.Vector3;
const Quat = THREE.Quaternion;
const Mat4 = THREE.Matrix4;

// ------------------------------------------------------------ math & springs

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const saturate = (v) => Math.min(1, Math.max(0, v));

export function smoothstep(edge0, edge1, x) {
  const t = saturate((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function smootherstep(x) {
  const t = saturate(x);
  return t * t * t * (t * (6 * t - 15) + 10);
}

export const damp = (current, target, lambda, dt) =>
  target + (current - target) * Math.exp(-lambda * dt);

export const spring = (k, d) => ({ x: 0, v: 0, k, c: d });

export function stepSpring(s, target, dt) {
  const steps = dt > 0.012 ? Math.ceil(dt / 8e-3) : 1;
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    s.v += ((target - s.x) * s.k - s.v * s.c) * h;
    s.x += s.v * h;
  }
  return s.x;
}

export const quatEuler = (x, y, z, order = 'XYZ') =>
  new Quat().setFromEuler(new THREE.Euler(x, y, z, order));

export const triangleCount = (geo) => {
  if (!geo?.attributes?.position) return 0;
  return (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
};

export function countObjectTriangles(root) {
  let total = 0;
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) total += triangleCount(obj.geometry);
  });
  return Math.round(total);
}

// ------------------------------------------------ shared lens sun/sky & rain

export const SHARED_LENS_SUN = {
  dir: new THREE.Vector3(0.916, 0.225, 0.331).normalize(),
  color: new THREE.Color(1, 0.72, 0.42),
  up: new THREE.Vector3(0, 1, 0),
};

// What is left of the brightness of anything that does not follow the light of the
// world, once the exposure has opened for the dark: lit reticles, stray light in glass.
export const SHARED_LENS_HELD = { value: 1 };

export const SHARED_LENS_SKY = {
  zenith: new THREE.Color(0.055, 0.085, 0.13),
  horizon: new THREE.Color(0.95, 0.55, 0.28),
  horizonAway: new THREE.Color(0.16, 0.22, 0.3),
};

function assignVec3(dst, src, normalizeVec = false) {
  if (!src) return;
  if (src.isVector3) dst.copy(src);
  else if (Array.isArray(src)) dst.set(src[0] ?? 0, src[1] ?? 0, src[2] ?? 0);
  else if (typeof src === 'object' && 'x' in src) dst.set(src.x, src.y, src.z);
  if (normalizeVec && dst.lengthSq() > 1e-10) dst.normalize();
}

function assignColor(dst, src) {
  if (src == null) return;
  if (src.isColor) dst.copy(src);
  else if (Array.isArray(src)) dst.setRGB(src[0] ?? 0, src[1] ?? 0, src[2] ?? 0);
  else dst.set(src);
}

export function setLensEnvironment({
  sunDir,
  sunColor,
  skyZenith,
  skyHorizon,
  skyHorizonAway,
  worldUp,
  held,
} = {}) {
  if (Number.isFinite(held)) SHARED_LENS_HELD.value = held;
  assignVec3(SHARED_LENS_SUN.dir, sunDir, true);
  assignColor(SHARED_LENS_SUN.color, sunColor);
  assignVec3(SHARED_LENS_SUN.up, worldUp, true);
  assignColor(SHARED_LENS_SKY.zenith, skyZenith);
  assignColor(SHARED_LENS_SKY.horizon, skyHorizon);
  assignColor(SHARED_LENS_SKY.horizonAway, skyHorizonAway);
}

export const SHARED_RAIN_WETNESS = { value: 0 };

// Patch a MeshStandardMaterial / MeshPhysicalMaterial with procedural
// micro-detail (kind 0 = anodised, 1 = machined steel, 2 = polymer, -1 = wetness
// & rain beads only, preserving existing wear/camo shaders). Safe to chain onto
// materials that already define `onBeforeCompile`.
export function applyDetailShader(material, kind = 0, wetUniform = SHARED_RAIN_WETNESS) {
  if (!material || (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial)) {
    return material;
  }
  if (material.userData?._vmDetailPatched) {
    material.userData._vmWetUniform = wetUniform;
    return material;
  }
  const prevCompile = material.onBeforeCompile;
  const prevCacheKey = typeof material.customProgramCacheKey === 'function'
    ? material.customProgramCacheKey.bind(material)
    : null;
  material.userData = material.userData || {};
  material.userData._vmDetailPatched = true;
  material.userData._vmWetUniform = wetUniform;

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile && prevCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevCompile(shader, renderer);
    }
    shader.uniforms.uVmDetailKind = { value: kind };
    shader.uniforms.uRain = material.userData._vmWetUniform || wetUniform;
    shader.uniforms.uVmWorldUp = { value: SHARED_LENS_SUN.up };
  };
  material.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|vm-detail-${kind}`;
  };
  webgpuPort('viewmodel-detail')?.(material, kind, wetUniform, Boolean(prevCompile && prevCompile !== THREE.Material.prototype.onBeforeCompile));
  return material;
}

// ------------------------------------------------ Viewmodel base materials

export const VIEWMODEL_BASE_COLOURS = {
  brass: () => new THREE.MeshStandardMaterial({
    color: 0xc29a45, roughness: 0.42, metalness: 1, vertexColors: true,
  }),
  glove_fabric: () => new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x23262a).multiplyScalar(0.5), roughness: 0.93, metalness: 0, vertexColors: true,
  }),
  anodized_black: () => {
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.034, 0.037, 0.043), roughness: 0.34, metalness: 0.62, vertexColors: true,
    });
    return applyDetailShader(m, 0);
  },
  gunmetal: () => {
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.042, 0.044, 0.048), roughness: 0.44, metalness: 0.76, vertexColors: true,
    });
    return applyDetailShader(m, 1);
  },
  polymer: () => {
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.028, 0.030, 0.033), roughness: 0.56, metalness: 0.04, vertexColors: true,
    });
    return applyDetailShader(m, 2);
  },
};

// ------------------------------------------------ Articulated gloved hands
// Procedural glove geometry, with a shared wrist, forearm and elbow for every pose.

function mergeColored(list) {
  const valid = list.filter(Boolean).map((g) => {
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    return g;
  });
  if (!valid.length) return new THREE.BufferGeometry();
  const hasColor = valid.some((g) => g.attributes.color);
  const cleaned = valid.map((g) => {
    if (hasColor && !g.attributes.color) {
      const c = new Float32Array(g.attributes.position.count * 3).fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    }
    return g;
  });
  const allIndexed = cleaned.every((g) => g.index);
  const allNonIndexed = cleaned.every((g) => !g.index);
  const normalized = allIndexed || allNonIndexed
    ? cleaned
    : cleaned.map((g) => (g.index ? g.toNonIndexed() : g));
  return mergeGeometries(normalized, false) || new THREE.BufferGeometry();
}

// Linear colour over a dark woven base. Suede palms, dark gussets and
// a single light, bonded insert across the metacarpals.
const Bv = [5.4, 5.45, 5.1], Fv = [4.1, 4.12, 3.9], Lv = [2.4, 2.45, 2.46];
const am = [7.2, 6.7, 5.7], lm = [3.3, 3.4, 3.38], dC = [1.4, 1.5, 1.55];
const kf = [31, 30, 25], gl = [8.6, 8.6, 7.9], Df = [2.6, 2.65, 2.7];
const pC = [38, 9.5, 1.6], E_ = [4.2, 4.56, 4.85];
var um = (i) => (i < 0 ? 0 : i > 1 ? 1 : i);
var xl = (i, e, t) => ((t = um((t - i) / (e - i))), t * t * (3 - 2 * t));
var Ff = (i, e) => Math.sign(i) * Math.pow(Math.abs(i), e);
var vC = (i) => {
  let e = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return e - Math.floor(e);
};
var Xo = new V3(), S_ = new V3(0, 0, -1);

class RingStrip {
  constructor(e) {
    this.N = e; this.P = []; this.C = []; this.weld = [];
  }
  v(e, t, n = 1) {
    this.P.push(e.x, e.y, e.z);
    this.C.push(t[0] * n, t[1] * n, t[2] * n);
  }
  rings() {
    return this.P.length / 3 / this.N;
  }
  collapse() {
    this.weld.push(this.rings() - 1);
  }
  geo(e = false) {
    let t = this.N, n = this.rings(), s = [];
    for (let a = 0; a < n - 1; a++) {
      for (let l = 0; l < t; l++) {
        let c = a * t + l, u = a * t + (l + 1) % t, h = c + t, f = u + t;
        e ? s.push(c, u, h, u, f, h) : s.push(c, h, u, u, h, f);
      }
    }
    let o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    o.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    o.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(this.P.length / 3 * 2), 2));
    o.setIndex(s);
    o.computeVertexNormals();
    let r = o.attributes.normal;
    for (let a of this.weld) {
      let l = 0, c = 0, u = 0;
      for (let f = 0; f < t; f++) {
        l += r.getX(a * t + f); c += r.getY(a * t + f); u += r.getZ(a * t + f);
      }
      let h = Math.hypot(l, c, u) || 1;
      for (let f = 0; f < t; f++) r.setXYZ(a * t + f, l / h, c / h, u / h);
    }
    return o;
  }
}

function gridSurface(i, e, t) {
  let n = [], s = [], o = [], r = i.length, a = e.length;
  for (let c = 0; c < a; c++) {
    for (let u = 0; u < r; u++) {
      let h = t(i[u], e[c], Xo);
      n.push(Xo.x, Xo.y, Xo.z);
      s.push(h[0], h[1], h[2]);
    }
  }
  for (let c = 0; c < a - 1; c++) {
    for (let u = 0; u < r - 1; u++) {
      let h = c * r + u, f = h + 1, p = h + r, d = p + 1;
      o.push(h, f, p, f, d, p);
    }
  }
  let l = new THREE.BufferGeometry();
  l.setAttribute('position', new THREE.Float32BufferAttribute(n, 3));
  l.setAttribute('color', new THREE.Float32BufferAttribute(s, 3));
  l.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.length / 3 * 2), 2));
  l.setIndex(o);
  l.computeVertexNormals();
  return l;
}

var GRID_STEPS = [-1, -0.9, -0.5, 0, 0.5, 0.9, 1];
var gridEdge = (i) => (Math.abs(i) > 0.95 ? -1 : Math.abs(i) > 0.8 ? 0.82 : 1);

function gloveStrap(i, e, t, n, s, o, r, a = null, l = false, c = GRID_STEPS, u = GRID_STEPS) {
  return gridSurface(c, u, (h, f, p) => {
    let d = i + h * t, v = e + (l ? f : -f) * n, g = Math.min(gridEdge(h), gridEdge(f)), x = r(d, v) + (g < 0 ? -22e-4 : s * g);
    p.set(d, l ? -x : x, v);
    if (a) a(p);
    let y = typeof o === 'function' ? o(h, f) : o, b = g < 0 ? 0.5 : g < 1 ? 0.8 : 1;
    return [y[0] * b, y[1] * b, y[2] * b];
  });
}

export const HAND_FINGERS = [
  { base: [-0.031, 0, -0.094], len: [0.044, 0.026, 0.022], rad: [96e-4, 9e-3, 83e-4, 76e-4] },
  { base: [-0.0105, 1e-3, -0.099], len: [0.049, 0.03, 0.023], rad: [97e-4, 91e-4, 84e-4, 77e-4] },
  { base: [0.0105, 0, -0.095], len: [0.045, 0.028, 0.022], rad: [94e-4, 88e-4, 81e-4, 74e-4] },
  { base: [0.03, -2e-3, -0.086], len: [0.035, 0.021, 0.02], rad: [84e-4, 78e-4, 72e-4, 66e-4] },
];

var Nv = [12, 34, 44, 68, 90, 112, 136, 146, 168, 192, 220, 245, 270, 295, 320, 348].map((i) => i * Math.PI / 180);
const T_ = Nv.length, A_ = .00055, xC = [.1, .10, .068];
const digitStations = [.10, .14, .17, .20, .24, .28, .34, .41, .5, .59, .66, .72, .76, .80, .83, .86, .90];

function buildDigit(i) {
  let e = new RingStrip(T_), { base: t, qs: n, len: s, rad: o } = i, r = i.pads || [1, 1, 0], a = i.patchJ ?? 1, l = i.bump || xC, c = i.tipW || 1, u = i.tipH || 1, h = [], f = [], p = t.clone();
  for (let M = 0; M < 3; M++) {
    h.push(p.clone());
    f.push(S_.clone().applyQuaternion(n[M + 1]));
    p.addScaledVector(f[M], s[M]);
  }
  let d = S_.clone().applyQuaternion(n[0]), v = (M) => (M ? f[M - 1] : d);
  let g = [0, 1, 2].map((M) => new V3().addVectors(v(M), f[M]).normalize());
  let x = (M, E) => (M.x - h[E].x) * g[E].x + (M.y - h[E].y) * g[E].y + (M.z - h[E].z) * g[E].z;
  let y = (M, E) => {
    let w = x(M, E);
    if (w > 0) M.addScaledVector(v(E), -w / v(E).dot(g[E]));
  };
  let b = (M, E) => {
    let w = x(M, E);
    if (w < 0) M.addScaledVector(f[E], -w / f[E].dot(g[E]));
  };
  let m = new V3(), A = new Quat();
  let _ = (M, E, w, S) => {
    let z = S.kD || 1, H = S.kP || 1, O = S.ao || 1;
    for (let q = 0; q < T_; q++) {
      let U = Math.cos(Nv[q]), T = Math.sin(Nv[q]), D = q >= 1 && q <= 7, C = q >= 2 && q <= 6;
      let G = w * U, j = T > 0 ? w * 0.96 * T * (C ? z : 1 + (z - 1) * 0.4) : w * 0.98 * T * H;
      if (S.pad && C) { G += U * A_ * S.pad; j += T * A_ * S.pad; }
      // Raised welt on each side, gathered fabric under the flexion crease.
      if (q === 0 || q === 8) G += U * .00063 * Math.min(1, w / .005);
      if (T < 0 && S.fold) j -= T * .00065 * S.fold;
      if (T > 0 && S.gather) {
        const crease = Math.sin(S.gather * 28 + .9 * Math.sin(2 * Nv[q]) + i.base.x * 121);
        const pleat = Math.sin(44 * S.gather + 1.7 * U + i.base.z * 50);
        const tension = xl(.55, .91, S.gather) + xl(.38, .11, S.gather);
        j += T * (.0006 * pleat + .00027 * crease - .00027) * tension;
      }
      G *= S.wx || 1; j *= S.wy || 1;
      m.set(G, j, 0).applyQuaternion(M).add(E);
      if (S.a >= 0) y(m, S.a);
      if (S.b >= 0) b(m, S.b);
      let N = D ? Bv : q >= 10 && q <= 14 ? am : lm, Q = O;
      // Continuous leather over the joints, gussets down the sides.
      if (S.pad && C) Q *= 1 + .36 * S.pad;
      if (S.gather && T > 0) Q *= 1 + .14 * Math.cos(44 * S.gather + 1.7 * U + i.base.z * 50);
      if (q === 1 || q === 7) Q *= .64;
      if (S.patch && C) Q *= .96;
      if (S.saddle && q >= 8) N = am;
      if (q === 0 || q === 8) N = gl;
      if (q === 9 || q === 15) Q *= .66;
      if (q >= 9) Q *= S.aoP || 1;
      if (q === 7 && S.stitch) N = gl;
      e.v(m, N, Q);
    }
  };
  const thumb = !!i.saddle;
  const root = h[0].clone().addScaledVector(d, -(i.rootBack ?? .012));
  _(n[0], Xo.copy(root).addScaledVector(d, -.002), 1e-5, { a: 0, b: -1, ao: .5 });
  e.collapse();
  _(n[0], root, o[0] * (i.rootK || 1), { a: 0, b: -1, ao: i.rootAo || .5, saddle: thumb });
  if (thumb) {
    // Smooth saddle from the palm into the thumb. No joint plane at its
    // root. A straight cut there produces a visible notch in opposition.
    const end = h[0].clone().addScaledVector(f[0], s[0] * .64);
    const curve = new THREE.QuadraticBezierCurve3(root, h[0], end);
    for (let j = 1; j <= 13; j++) {
      const t = j / 13;
      const radius = o[0] * (.67 + .36 * Math.sin(Math.PI * t) + .135 * t);
      A.slerpQuaternions(n[0], n[1], t);
      _(A, curve.getPoint(t, Xo), radius, { a: -1, b: -1, saddle: true,
        gather: t * .4, ao: .96 + .049 * Math.sin(t * 14) });
    }
  }
  for (let M = 0; M < 3; M++) {
    for (let E = 0; E <= 6 && !(thumb && M === 0); E++) {
      const w = E / 6;
      A.slerpQuaternions(n[M], n[M + 1], w);
      _(A, Xo.copy(h[M]).addScaledVector(E < 3 ? v(M) : f[M], (w - .5) * .0035), o[M], {
        a: w < 0.5 ? M : -1, b: w < 0.5 ? -1 : M,
        kD: 1 + l[M] * Math.sin(Math.PI * w),
        patch: M === a, saddle: i.saddle && M < 2,
        wx: M === 2 ? 1 + (c - 1) * 0.5 : 1, wy: M === 2 ? 1 + (u - 1) * 0.5 : 1,
        ao: M === 0 && !i.rootAo ? .72 + .28 * w : 1, aoP: .88 - .21 * Math.sin(Math.PI * w),
      });
    }
    if (M < 2) {
      for (const w of digitStations) {
        if (thumb && M === 0 && w < .65) continue;
        const flare = M === 0 ? .15 * (1 - xl(.1, .72, w)) : 0;
        const S = (o[M] + (o[M + 1] - o[M]) * w) * (1 + flare - .034 * Math.sin(Math.PI * w));
        const pad = xl(.21, .3, w) * xl(.79, .7, w);
        _(n[M + 1], Xo.copy(h[M]).addScaledVector(f[M], s[M] * w), S, {
          a: M + 1, b: M, pad: r[M] && pad,
          fold: w === .17 || w === .83, gather: w, stitch: w === .34 || w === .66,
          saddle: i.saddle && M === 0, ao: M === 0 && !i.rootAo ? 0.86 + 0.14 * xl(0, 0.5, w) : 1,
        });
      }
    } else {
      let E = o[3], w = s[2] - E;
      _(n[3], Xo.copy(h[2]).addScaledVector(f[2], s[2] * 0.2), o[2] * 0.97, { a: -1, b: 2, stitch: 1, wx: c, wy: u });
      _(n[3], Xo.copy(h[2]).addScaledVector(f[2], s[2] * 0.42), (o[2] + E) * 0.5, { a: -1, b: 2, kP: 1.08, wx: c, wy: u });
      for (let S of [0, 0.6, 1.05, 1.36]) {
        _(n[3], Xo.copy(h[2]).addScaledVector(f[2], w + E * 1.08 * Math.sin(S)), E * Math.cos(S), { a: -1, b: -1, kP: 1.06, wx: c, wy: u });
      }
      _(n[3], Xo.copy(h[2]).addScaledVector(f[2], w + E * 1.08), 1e-5, { a: -1, b: -1 });
      e.collapse();
    }
  }
  return e.geo();
}

var quatYaw = (i) => new Quat().setFromAxisAngle(new V3(0, 1, 0), i);
var quatPitch = (i) => new Quat().setFromAxisAngle(new V3(1, 0, 0), i);

function buildFinger(i, e) {
  let t = [quatYaw(e[3] || 0)];
  for (let n = 0; n < 3; n++) t.push(t[n].clone().multiply(quatPitch(-e[n])));
  return buildDigit({ base: new V3(i.base[0], i.base[1], i.base[2]), qs: t, len: i.len, rad: i.rad });
}

function thumbFrame(i, e) {
  let t = i.clone().negate(), n = new V3().crossVectors(e, t);
  if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
  n.normalize();
  let s = new V3().crossVectors(t, n);
  return new Quat().setFromRotationMatrix(new Mat4().makeBasis(n, s, t));
}

function buildThumb(i) {
  let e = i.map((o) => new V3(o[0], o[1], o[2]).normalize()), t = new V3(-0.72, 0.69, 0), n = [], s = e[2].clone().sub(e[0]);
  if (s.length() > 0.12) t.multiplyScalar(0.25).addScaledVector(s.normalize(), -1);
  for (let o = 0; o < 3; o++) n.push(thumbFrame(e[o], t));
  n.unshift(thumbFrame(new V3(-.75, -.17, -.64).normalize(), t));
  return buildDigit({
    base: new V3(-0.028, -7e-3, -0.014), qs: n, len: [0.044, 0.031, 0.026], rad: [0.0165, 0.0118, 0.011, 0.01],
    pads: [0, 1, 0], patchJ: 2, bump: [0, .13, .08], tipW: 1.12, tipH: 0.86, saddle: 1, rootBack: .023, rootK: .67, rootAo: 1,
  });
}

var Qc = 6e-3;
var D_ = (i) => -0.0975 + 0.0125 * Math.pow((i + 8e-3) / 0.04, 2);
var Ov = (i) => D_(i) + 6e-3;
var Hv = (i) => 0.029 + 0.014 * xl(0.05, 0.85, i);
var L_ = (i) => 0.0185 - 65e-4 * xl(0.1, 1, i);
var k_ = (i) => 0.0185 + 3e-3 * Math.sin(Math.PI * um(i * 1.6)) - 55e-4 * xl(0.3, 1, i);

function palmBackHeight(i, e) {
  let t = um((Qc - e) / (Qc - Ov(i))), n = Math.min(0.999, Math.abs(i / Hv(t)));
  return L_(t) * Math.pow(1 - Math.pow(n, 2.5), 0.4);
}

function buildPalm() {
  const e = new RingStrip(64), t = new V3();
  const n = Array.from({ length: 65 }, (_, j) => [j / 64, 0, 1, 1]);
  n.push([1, -.005, .80, 1], [1, -.009, .45, .985], [1, -.0105, .04, .97]);
  for (let [s, o, r, a] of n) {
    let l = Hv(s) * a, c = L_(s) * r, u = k_(s) * r;
    for (let h = 0; h < e.N; h++) {
      let f = (h + 0.5) / e.N * Math.PI * 2, p = Math.cos(f), d = Math.sin(f);
      let v = l * Ff(p, 0.8), g = d >= 0 ? c * Ff(d, 0.8) : u * Ff(d, 0.8) * (1 + 0.14 * Math.max(0, v / l) * Math.sin(Math.PI * s));
      let x = d > .3 ? Bv : d < -.3 ? am : lm, y = 1;
      if (d < 0) {
        // A broad thumb pad and a smaller heel flank the hollow of the
        // palm. Shallow diagonal ribs follow the natural gripping crease.
        const lateral = v / l;
        const heel = Math.exp(-(((v + .019) / .014) ** 2 + ((s - .34) / .29) ** 2));
        const outer = Math.exp(-(((lateral - .54) / .33) ** 2 + ((s - .33) / .21) ** 2));
        const line = s - .55 - .10 * lateral - .08 * lateral ** 2;
        const groove = Math.exp(-((line / .043) ** 2));
        const press = xl(.04, .15, line) * xl(.39, .31, line) * xl(.91, .61, Math.abs(lateral));
        const rib = .5 - .5 * Math.cos(103 * line);
        const sink = Math.sin(Math.PI * s) * xl(0, .48, -d);
        g -= (.004 * heel + .0026 * outer - .0015 * groove - .0014 * (1 - Math.abs(lateral))
          + press * (.0011 + .0013 * rib)) * sink;
        y *= .78 + .23 * heel + .26 * outer - .33 * groove - .25 * press * (1 - rib);
        if (outer > .45 || press > .36) x = Fv;
        if (outer > .33 && outer < .49) y *= .58;
      }
      t.set(v, g, Qc + (Ov(v) - Qc) * s + o);
      if (s < .25) y *= .81 + .19 * s / .25;
      if (o < 0) { x = lm; y = 0.7 + o * 30; }
      e.v(t, x, y);
    }
  }
  // Close the palm behind the four finger roots. Splayed fingers must not
  // expose an open slit when viewed along the fingertips.
  for (let h = 0; h < e.N; h++) e.v(t.set(0, 0, -.09), lm, .55);
  e.collapse();
  return e.geo();
}

function buildThumbWeb(i) {
  let t = new RingStrip(24), n = new V3(), s = new V3(), o = new V3(), r = new V3(), a = new V3();
  // A soft saddle with a concave free edge. A straight loft from the
  // index to the thumb produces a flat triangular web when the hand opens.
  const base = new V3(-.028, -.007, -.014);
  const mid = new V3(-.039, -.004, -.035);
  const root = new V3(-.022, -.003, -.017);
  const edge = new V3(-.036, -.002, -.082);
  const distal = base.clone().addScaledVector(i, .043);
  const q = new V3(), tangent = new V3();
  for (let j = 0; j <= 22; j++) {
    const v = .01 + .99 * j / 22;
    const x = 1 - v;
    // One edge travels with the metacarpal, the other dives into the
    // palm. Shorten the web as the thumb folds beneath the fingers.
    s.copy(root).lerp(distal, v);
    o.copy(root).lerp(edge, v);
    r.subVectors(s, o).normalize();
    q.copy(s).lerp(o, .5);
    tangent.subVectors(q, root);
    a.crossVectors(r, tangent).normalize();
    if (a.y < 0) a.negate();
    const length = s.distanceTo(o) * .52 + .008 * x;
    const thickness = .0138 * (1 - .51 * v);
    for (let k = 0; k < t.N; k++) {
      const theta = Math.PI * 2 * k / t.N;
      const along = Math.cos(theta), height = Math.sin(theta);
      n.copy(q).addScaledVector(r, length * along);
      const curve = (1 - along * along) * v * v * .90;
      n.lerp(mid, curve);
      n.addScaledVector(a, height * thickness * (1 - .36 * curve) * Math.sin(Math.PI * Math.pow(v, 1.5)) ** .32);
      if (j === 0) n.copy(root);
      t.v(n, height < 0 ? am : Bv, .86 + .09 * Math.cos(13 * v - along));
    }
  }
  let u = t.geo(), h = u.attributes.position, f = u.index.array, p = 0;
  for (let d = 0; d < f.length; d += 3) {
    s.fromBufferAttribute(h, f[d]);
    o.fromBufferAttribute(h, f[d + 1]);
    n.fromBufferAttribute(h, f[d + 2]);
    p += s.dot(o.cross(n));
  }
  if (p < 0) {
    for (let d = 0; d < f.length; d += 3) {
      let v = f[d + 1]; f[d + 1] = f[d + 2]; f[d + 2] = v;
    }
    u.computeVertexNormals();
  }
  return u;
}

function mirrorGeometry(i) {
  i.scale(-1, 1, 1);
  if (!i.index) {
    let t = i.attributes.position.count, n = new Uint32Array(t);
    for (let s = 0; s < t; s++) n[s] = s;
    i.setIndex(new THREE.BufferAttribute(n, 1));
  }
  let e = i.index.array;
  for (let t = 0; t < e.length; t += 3) {
    let n = e[t + 1]; e[t + 1] = e[t + 2]; e[t + 2] = n;
  }
  return i;
}

export function buildHand(opts) {
  let parts = [], debug = opts.debugParts || null;
  let add = (name, geo) => { parts.push(geo); if (debug) debug.push([name, geo]); return geo; };
  add('palm', buildPalm());
  // A single shaped back wraps the knuckles and blends into the gauntlet.
  // Piping, topstitching and the bonded scuff panel share vertices.
  const stations = Array.from({ length: 89 }, (_, j) => j / 88);
  const cuts = Array.from({ length: 65 }, (_, j) => j / 32 - 1);
  add('dorsal', gridSurface(cuts, stations, (u, t, out) => {
    const w = Math.abs(u);
    const x = u * (.025 + .016 * xl(.04, .80, t) - .005 * xl(.78, 1, t))
      - .0015 * (1 - t) - .005 * Math.max(0, -u) * Math.sin(Math.PI * 1.45 * t);
    const along = t + (.016 * u + .07 * (t - .5) * w ** 3) * Math.sin(t * Math.PI);
    // Scallop the seam between the four roots. Curl the leading edge down
    // into the bend instead of leaving a straight flap above a closed fist.
    let weight = 0, bend = 0, root = 0, peak = 0;
    for (const [j, { base }] of HAND_FINGERS.entries()) {
      const falloff = Math.exp(-(((x - base[0]) / .0076) ** 2));
      const pose = j === 0 && opts.indexPoses ? opts.indexPoses[0] : opts.fingers[j];
      weight += falloff;
      root += base[2] * falloff;
      bend += pose[0] * falloff;
      peak = Math.max(peak, falloff);
    }
    const curl = xl(.05, 1.15, bend / weight);
    const seam = root / weight + .002 - peak * (.010 - .004 * curl);
    const profile = D_(x) - .009 + .004 * u ** 4;
    const front = profile + (seam - profile) * xl(.67, 1, t);
    const z = .004 + along * (front - .004) + .005 * Math.sin(Math.PI * t) * u * u;
    const edge = Math.min(t, 1 - t, (1 - w) * .45);
    let knuckles = 0;
    for (const { base } of HAND_FINGERS) {
      knuckles += Math.exp(-(((x - base[0]) / .009) ** 2 + ((t - .86) / .16) ** 2));
    }
    // The saddle narrows at the wrist and follows the line of the
    // metacarpals. Sink a double seam into the leather on either side.
    const tip = .718 + .055 * u - .087 * u * u;
    const bottom = .16 + .061 * w ** 2 + .019 * u;
    const margin = Math.min(tip - t, t - bottom, (.58 + .14 * t - Math.abs(u - .06)) * .34);
    const insert = xl(-.02, .036, margin);
    const piping = Math.exp(-(((margin - .023) / .012) ** 2));
    const stitch = Math.exp(-((margin / .011) ** 2));
    const pull = t + .052 * u + .027 * Math.sin(4 * u + 3.2 * t);
    const gather = Math.sin(97 * pull + 1.1 * Math.cos(7 * u)) * Math.exp(-(((pull - .167) / .12) ** 2));
    const crease = Math.sin(56 * t + 6.4 * u + Math.sin(u * 7) + .83 * Math.cos(t * 21 - u * 4))
      * (1 - .88 * insert) * (.69 + .31 * Math.sin(17 * t + 4 * u));
    const dart = t - .71 - .12 * u + .036 * Math.sin(5 * u);
    const joint = Math.exp(-((dart / .029) ** 2)) - .8 * Math.exp(-(((dart + .036) / .022) ** 2));
    const crown = .0019 + .0035 * knuckles + .0011 * insert + .00042 * piping - .0005 * stitch
      + .00081 * gather + .00085 * joint * (1 - .48 * curl) + .00079 * crease;
    const turn = xl(.8, 1, t);
    const y = palmBackHeight(x, z) + crown * xl(0, .09, edge) - .005 * (1 - xl(0, .06, edge))
      - turn * (.002 + .0048 * curl + .003 * (1 - peak));
    out.set(x, y, z);
    if (edge < .02) return t > .9 ? Fv : Lv;
    const stitchRun = Math.abs(u - .06) > .53 && t < tip - .044 && t > bottom + .036 ? t : x * 10;
    const thread = piping * (Math.cos(139 * stitchRun) > -.26 ? 1 : .15);
    const wear = 1 + .067 * Math.cos(43 * u + 17 * t) * Math.sin(87 * t + u) + .1 * joint;
    const pad = insert * xl(.26, .56, t) * (1 - xl(.68, .75, t));
    const value = (4.6 + insert * 1.7 + pad * 1.25 + knuckles * .6 + .95 * crease + .8 * gather)
      * (1 - .58 * stitch) * wear + 4.3 * thread;
    // Keep the HALCYON rescue stripe in the binding, clear of the flexion line.
    if (margin > .022 && t < bottom + .057 && u > -.47 && u < -.05) return [28, 8.6, 2.3];
    if (margin > .022 && t < bottom + .057 && u > .04 && u < .18) return [22, 23, 21];
    return [value * (1 + .11 * insert), value, value * (1 - .11 * insert)];
  }));
  // Finger roots overlap the same palm in the open and closed meshes.

  let indexGeos = [];
  for (let d = 0; d < 4; d++) {
    if (d === 0 && opts.indexPoses) {
      for (let pose of opts.indexPoses) indexGeos.push(buildFinger(HAND_FINGERS[0], pose));
      continue;
    }
    add('finger' + d, buildFinger(HAND_FINGERS[d], opts.fingers[d]));
  }
  add('thumb', buildThumb(opts.thumb));
  add('web', buildThumbWeb(new V3(opts.thumb[0][0], opts.thumb[0][1], opts.thumb[0][2]).normalize()));

  let forearmDir = new V3(opts.forearm[0], opts.forearm[1], opts.forearm[2]).normalize();
  const wristZ = 0.022;
  // Distances are in metres. A longer sleeve continues up the upper arm.
  const elbowZ = wristZ + 0.245;
  const elbowBlend = 0.034;
  const upperArmDir = new V3().fromArray(opts.upperArm ?? [0, -.25, .97]).normalize();
  const center = new V3(), tangent = new V3(), sectionQ = new Quat();
  let forearmQ = new Quat().setFromUnitVectors(new V3(0, 0, 1), forearmDir), identQ = new Quat(), tmpQ = new Quat();
  let bendWrist = (pt) => {
    tmpQ.slerpQuaternions(identQ, forearmQ, xl(2e-3, 0.042, pt.z));
    pt.z -= wristZ; pt.applyQuaternion(tmpQ); pt.z += wristZ;
    return pt;
  };
  {
    let v = new RingStrip(40), g = new V3();
    const x = [
      [-.012, -.003, Lv, .68], [-.009, .0014, Fv, .74], [-.007, .002, Bv, 1],
      [-.003, .0025, Bv, .87], [.001, .002, Lv, .95], [.004, .0028, Fv, .82],
      [.007, .0031, Bv, .89], [.010, .0019, Fv, .7], [.012, .003, Df, 1.2],
      [.0305, .0032, Df, 1.2], [.032, .002, gl, .7], [.04, .002, gl, 1],
      [.054, .0024, gl, 1], [.058, .0026, kf, .7], [.058, -.004, gl, .4],
    ];
    for (let [y, b, m, A] of x) {
      for (let _ = 0; _ < v.N; _++) {
        let M = (_ + 0.5) / v.N * Math.PI * 2, E = Math.sin(M);
        const crimp = y < .012 ? .0011 * Math.sin(5 * M + y * 560) + .0005 * Math.sin(13 * M - y * 165) : 0;
        v.v(bendWrist(g.set((0.0296 + b + crimp) * Ff(Math.cos(M), 0.8), (E >= 0 ? 0.0185 + b : 0.0204 + b) * Ff(E, 0.8), y)), m, A);
      }
    }
    add('cuff', v.geo(true));
  }
  // A soft hook-and-loop closure wraps the wrist. Its folded edge ends
  // on the thumb side so the tail stays clear of the pressure lock.
  const tab = Array.from({ length: 37 }, (_, j) => j / 18 - 1);
  add('strapTab', gridSurface(tab, tab, (u, t, p) => {
    const x = .0235 * u - .003;
    const z = .0215 - .0076 * t * (1 - .26 * u ** 6) - .0017 * u;
    const edge = Math.max(Math.abs(t), Math.abs(u));
    const height = .0217 * (1 - (Math.abs(x) / .0328) ** 2.5) ** .4;
    const rim = Math.exp(-(((edge - .81) / .069) ** 2));
    p.set(x, height + .0015 + .0005 * rim - .003 * xl(.85, 1, edge), z);
    bendWrist(p);
    if (edge > .9) return Lv;
    if (rim > .4 && (Math.round(18 * (u + t)) % 3)) return gl;
    if (u < -.53 && Math.abs(t) < .51) return u < -.68 ? pC : kf;
    return Fv;
  }));
  add('pullTab', gloveStrap(3e-3, 4e-3, 65e-4, 0.0115, 22e-4, pC, () => 0.022, bendWrist, true));
  const cuff = new RingStrip(48);
  for (const [z, r, color] of [
    [.031, .024, Df], [.032, .034, Df], [.034, .036, gl], [.037, .0365, kf],
    [.04, .0365, kf], [.041, .035, Df], [.043, .035, Df], [.044, .037, pC],
    [.049, .038, pC], [.05, .038, gl], [.056, .0385, Df], [.059, .039, gl],
    [.064, .039, gl], [.067, .036, Df], [.075, .035, Df], [.079, .032, Df],
  ]) {
    for (let i = 0; i < cuff.N; i++) {
      const a = i * Math.PI * 2 / cuff.N;
      const latch = i % 12 < 3 && z > .041 && z < .059;
      const radius = r + (latch ? .0013 : 0);
      cuff.v(bendWrist(Xo.set(radius * Math.cos(a), radius * .85 * Math.sin(a), z)), latch ? Lv : color, color === pC ? .58 : .87);
    }
  }
  add('pressure-lock', cuff.geo(true));
  const gloveCount = parts.reduce((sum, g) => sum + g.index.count, 0);
  if (!opts.gloveOnly) {
    let d = [];
    for (let z = 0; z < 24; z++) {
      d.push(z * 15);
      if (z === 4 || z === 16) d.push(z * 15 + 11.5);
      if (z === 5 || z === 17) d.push(z * 15 + 3.5);
    }
    d.sort((z, H) => z - H);
    let v = d.length, g = d.indexOf(75), x = d.indexOf(255), y = new RingStrip(v), b = new V3(), m = wristZ + (opts.sleeve ?? 0.34);
    // Integrate the two segment directions through a rounded elbow. Rotate
    // each cross-section with the tangent so a bent sleeve retains its volume.
    const poseSection = (z) => {
      const blend = um((z - elbowZ + elbowBlend) / (2 * elbowBlend));
      const upper = Math.max(0, z - elbowZ - elbowBlend) + elbowBlend * blend * blend;
      center.copy(forearmDir).multiplyScalar(z - wristZ - upper).addScaledVector(upperArmDir, upper);
      center.z += wristZ;
      tangent.copy(forearmDir).lerp(upperArmDir, blend).normalize();
      sectionQ.setFromUnitVectors(forearmDir, tangent).multiply(forearmQ);
    };
    let A = [[.061, 0], [.063, 1], [.065, 2], [.067, 3], [.069, 3], [.071, 4], [.073, 5]];
    let _ = [0.1415, 0.143, 0.157, 0.1582, 0.1662, 0.1674, 0.181, 0.1825], M = _.slice(), E = Math.ceil((m - 0.074) / .0038);
    for (let z = 0; z <= E; z++) {
      let H = 0.074 + (m - 0.074) * z / E;
      if (!_.some((O) => Math.abs(O - H) < 16e-4)) M.push(H);
    }
    M.sort((z, H) => z - H);
    for (let z of M) A.push([z, 6]);
    let w = 0;
    for (let [z, H] of A) {
      poseSection(z);
      for (let O = 0; O < v; O++) {
        let q = d[O] * Math.PI / 180, U, T = 1, D = E_;
        if (H === 0) { U = 0.0292; T = 0.4; }
        else if (H === 1) { U = .034; T = .48; }
        else if (H === 2) { U = .036; T = .56; }
        else if (H === 3) {
          let C = Math.cos(q * 12);
          U = 0.0368 + 12e-4 * C; T = 0.62 + 0.26 * C;
        } else if (H === 4) { U = 0.0356; T = 0.55; }
        else if (H === 5) { U = 0.038; T = 0.9; }
        else {
          let C = um((z - 0.0685) / (elbowZ - 0.0685));
          let G = 48e-4 * Math.exp(-Math.pow((C - 0.13) / 0.11, 2));
          let j = 48e-4 * xl(0.62, 0.85, C);
          // Past the elbow, tension smooths the outside panel. Keep shallow
          // fabric folds on the inside instead of ridges around a whole arm.
          if (opts.shoulderSocket) j *= .12 + .38 * (.5 + .5 * Math.sin(q - .7));
          let N = Math.pow(Math.abs(Math.sin(Math.PI * z / 0.027 + 1.7 * Math.sin(q + 0.5) + 0.8 * Math.sin(2 * q + 1.3))), 0.6) * 2 - 1.25;
          let Q = Math.pow(Math.abs(Math.sin(Math.PI * z / 0.034 + 1.9 * Math.sin(q - 0.8) + 0.7 * Math.sin(2 * q))), 0.6) * 2 - 1.25;
          let K = Math.sin(z * 40 + 2 * Math.sin(q * 2 + 1)) + 0.6 * Math.sin(3 * q + z * 25);
          const muscle = .011 * Math.exp(-Math.pow((z - .183) / .068, 2));
          const upperArm = .017 * xl(elbowZ - .012, elbowZ + .095, z);
          U = .0375 + muscle + upperArm + .003 * C + G * N + j * Q + .0016 * K;
          T = 0.78 + 0.26 * xl(-1.1, 0.5, (G * N + j * Q) / (G + j + 8e-4)) + 0.04 * K;
          if (opts.shoulderSocket) T += (.90 - T) * .55 * C;
          const tension = Math.exp(-(((z - .117) / .037) ** 2));
          const bend = .58 * Math.sin(209 * z + 4.1 * Math.sin(q + z * 9))
            + .42 * Math.cos(147 * z + 5.2 * Math.cos(q));
          // Short asymmetric folds pull away from the watch and the
          // high-visibility band. The back of the forearm stays taut.
          const draw = z + .021 * Math.cos(q - .42) + .009 * Math.sin(3 * q + 11 * z);
          const tuck = Math.exp(-(((draw - .203) / .011) ** 2))
            - .64 * Math.exp(-(((draw - .214) / .007) ** 2));
          const crease = Math.exp(-(((draw - .126) / .009) ** 2))
            - .8 * Math.exp(-(((draw - .134) / .006) ** 2));
          const strain = tuck * (.56 + .44 * Math.sin(2 * q)) + crease * (.71 - .29 * Math.sin(q));
          U += .0023 * bend * tension + .0042 * strain;
          T *= (1 + .22 * bend * tension + .26 * strain) * (1 + .11 * Math.sin(q * 2 - .7));
          let ie = vC(w);
          if (z > .1425 && z < .1815) {
            const seam = z < .147 || z > .178;
            U += seam ? .001 : .0024;
            D = seam ? Df : z > .1575 && z < .167 ? (O < 8 ? pC : kf) : Lv;
            T *= .78 + .3 * ie;
          }
        }
        if (H > 0) {
          if (O === g || O === x) { U += 19e-4; T *= 1.3; }
          else if (Math.abs(O - g) === 1 || Math.abs(O - x) === 1) T *= 0.52;
        }
        b.set(Math.cos(q) * U, Math.sin(q) * U * 0.84, 0).applyQuaternion(sectionQ).add(center);
        y.v(b, D, T);
        w++;
      }
    }
    poseSection(m + .006);
    for (let z = 0; z < v; z++) y.v(center, E_, 0.3);
    y.collapse();
    const sleeve = y.geo(true);
    if (opts.shoulderSocket) {
      // A posed sleeve uses the authored longitudinal station of each ring.
      // The other glove parts keep zero here and remain rigid.
      for (const part of parts) part.attributes.uv?.array.fill(0);
      for (let i = 0; i < sleeve.attributes.uv.count; i++) {
        const z = A[Math.floor(i / v)]?.[0] ?? m + .006;
        sleeve.attributes.uv.setX(i, z - wristZ);
      }
      opts.shoulderSocket.copy(center);
      if (opts.mirror) opts.shoulderSocket.x *= -1;
    }
    add('sleeve', sleeve);
  }

  let out = {
    fabric: mergeColored(parts),
    rubber: null,
    index: indexGeos.length ? indexGeos : null,
    knuckle: HAND_FINGERS[0].base.slice(),
  };
  out.fabric.userData.gloveCount = gloveCount;
  if (opts.mirror) {
    mirrorGeometry(out.fabric);
    if (out.index) out.index.forEach(mirrorGeometry);
    out.knuckle[0] *= -1;
  }
  return out;
}

export function dirInFrame(quat, vec, mirror = false) {
  const out = new V3(vec[0], vec[1], vec[2]).normalize().applyQuaternion(quat.clone().invert());
  if (mirror) out.x *= -1;
  return [out.x, out.y, out.z];
}

function makeViewMesh(geo, mat, name = '') {
  const m = new THREE.Mesh(geo, mat);
  if (name) m.name = name;
  m.castShadow = false;
  m.receiveShadow = false;
  m.frustumCulled = false;
  return m;
}

export function createRightHandRig({
  gripPos = [0, -0.1, 0.073],
  gripQuat = null,
  palmOffset = [6e-3, -0.031, -0.085],
  fingers = null,
  indexPoses = null,
  thumb = null,
  forearm = null,
  sleeve = 0.34,
  gloveMaterial = null,
} = {}) {
  const q = gripQuat
    ? gripQuat.clone()
    : quatEuler(-0.24, 0, 0).multiply(quatEuler(0, 0, -Math.PI / 2));
  const mat = gloveMaterial || applyDetailShader(VIEWMODEL_BASE_COLOURS.glove_fabric(), 2);
  const hand = buildHand({
    mirror: false,
    fingers: fingers || [null, [0.62, 1.72, 0.8, 0], [0.68, 1.7, 0.8, -0.03], [0.74, 1.66, 0.8, -0.09]],
    indexPoses: indexPoses || [[0.1, 0.16, 0.1, 0.05], [0.46, 1.15, 0.5, 0]],
    thumb: thumb || [
      dirInFrame(q, [-0.85, 0.05, -0.5]),
      dirInFrame(q, [-0.6, -0.05, -0.8]),
      dirInFrame(q, [-0.05, -0.2, -0.97]),
    ],
    forearm: forearm || dirInFrame(q, [0.27, -0.44, 0.86]),
    upperArm: dirInFrame(q, [-.16, -.18, .97]),
    sleeve,
  });

  const group = new THREE.Group();
  group.name = 'fp-right-hand';
  group.quaternion.copy(q);
  const gp = Array.isArray(gripPos) ? new V3().fromArray(gripPos) : gripPos.clone();
  const po = Array.isArray(palmOffset) ? new V3().fromArray(palmOffset) : palmOffset.clone();
  group.position.copy(gp).sub(po.applyQuaternion(q));

  const fabricMesh = makeViewMesh(hand.fabric, mat, 'fp-right-glove');
  const triggerFingerMesh = makeViewMesh(hand.index[0].clone(), mat, 'fp-trigger-finger');
  group.add(fabricMesh, triggerFingerMesh);

  const restAttr = hand.index[0].attributes;
  const pullAttr = hand.index[1].attributes;
  let shownWeight = -1;

  function setTriggerFinger(w) {
    const cw = clamp(w, 0, 1);
    if (Math.abs(cw - shownWeight) < 4e-3) return;
    shownWeight = cw;
    const pos = triggerFingerMesh.geometry.attributes.position;
    const nrm = triggerFingerMesh.geometry.attributes.normal;
    const p0 = restAttr.position.array, p1 = pullAttr.position.array;
    const n0 = restAttr.normal.array, n1 = pullAttr.normal.array;
    for (let i = 0; i < p0.length; i++) {
      pos.array[i] = p0[i] + (p1[i] - p0[i]) * cw;
      nrm.array[i] = n0[i] + (n1[i] - n0[i]) * cw;
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
  }
  setTriggerFinger(0);

  const tris = Math.round(triangleCount(hand.fabric) + triangleCount(hand.index[0]));
  return { group, setTriggerFinger, tris, fabricMesh, triggerFingerMesh, gripQuat: q };
}

export function createLeftHandRig({
  fingers = null,
  thumb = null,
  forearm = null,
  sleeve = 0.34,
  supportQuat = null,
  gloveMaterial = null,
} = {}) {
  const q = supportQuat
    ? supportQuat.clone()
    : quatEuler(0, 0, Math.PI / 2).multiply(quatEuler(0.06, 0, 0));
  const mat = gloveMaterial || applyDetailShader(VIEWMODEL_BASE_COLOURS.glove_fabric(), 2);
  const hand = buildHand({
    mirror: true,
    fingers: fingers || [
      [1.27, 1.42, 0.75, 0.02],
      [1.3, 1.45, 0.75, 0],
      [1.3, 1.45, 0.75, -0.02],
      [1.33, 1.45, 0.75, -0.05],
    ],
    thumb: thumb || [
      dirInFrame(q, [0, 0.25, -0.97], true),
      dirInFrame(q, [0.05, 0.1, -0.99], true),
      dirInFrame(q, [0, 0, -1], true),
    ],
    forearm: forearm || dirInFrame(q, [-0.5, -0.35, 0.79], true),
    upperArm: dirInFrame(q, [.24, -.10, .96], true),
    sleeve,
  });

  const group = new THREE.Group();
  group.name = 'fp-left-hand';
  const fabricMesh = makeViewMesh(hand.fabric, mat, 'fp-left-glove');
  group.add(fabricMesh);
  const tris = Math.round(triangleCount(hand.fabric));
  return { group, tris, fabricMesh, supportQuat: q };
}

// ------------------------------------------------ muzzle flash

export function buildMuzzleFlash({ suppressed = false } = {}) {
  const pos = [], uvs = [], types = [], idx = [];
  const quad = (a, b, c, d, type) => {
    const base = pos.length / 3;
    for (const p of [a, b, c, d]) pos.push(p[0], p[1], p[2]);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let k = 0; k < 4; k++) types.push(type);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const k = suppressed ? 0.52 : 1;
  const r0 = 0.13 * k, r1 = 0.13 * 0.7 * k;
  quad([-r0, -r0, -0.03 * k], [r0, -r0, -0.03 * k], [r0, r0, -0.03 * k], [-r0, r0, -0.03 * k], 0);
  quad([-r1, -r1, -0.09 * k], [r1, -r1, -0.09 * k], [r1, r1, -0.09 * k], [-r1, r1, -0.09 * k], 0);
  const jr = 0.065 * k, jl = (suppressed ? 0.22 : 0.34);
  quad([-jr, 0, 0.01], [jr, 0, 0.01], [jr, 0, -jl], [-jr, 0, -jl], 1);
  quad([0, -jr, 0.01], [0, jr, 0.01], [0, jr, -jl], [0, -jr, -jl], 1);
  const sl = 0.17 * k, sc = 0.05 * k, su = 0.035 * k;
  quad([-sl, -sc, su], [sl, -sc, su], [sl, sc, su], [-sl, sc, su], 2);
  quad([-sl, 0, su + sc], [sl, 0, su + sc], [sl, 0, su - sc], [-sl, 0, su - sc], 2);
  const cr = 0.05 * k, hr = 0.03 * (suppressed ? 0.85 : 1);
  quad([-cr, -cr, -0.01], [cr, -cr, -0.01], [cr, cr, -0.01], [-cr, cr, -0.01], 3);
  quad([-hr, -hr, 0.02], [hr, -hr, 0.02], [hr, hr, 0.02], [-hr, hr, 0.02], 4);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aType', new THREE.Float32BufferAttribute(types, 1));
  geo.setIndex(idx);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uSeed: { value: 0 },
      uInt: { value: 0 },
      uHeat: { value: 0 },
      uJet: { value: suppressed ? 0.18 : 1 },
    },
  });
  webgpuPort('viewmodel-muzzle-flash')?.(mat, suppressed);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = suppressed ? 'muzzle-flash-suppressed' : 'muzzle-flash';
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------ reflex / holo optic lens

export function rectWindowPoly(cx, cy, width, height, chamfer = 0.0022) {
  const hw = width * 0.5, hh = height * 0.5;
  const c = Math.min(chamfer, hw * 0.45, hh * 0.45);
  return [
    [cx - hw + c, cy - hh],
    [cx + hw - c, cy - hh],
    [cx + hw, cy - hh + c],
    [cx + hw, cy + hh - c],
    [cx + hw - c, cy + hh],
    [cx - hw + c, cy + hh],
    [cx - hw, cy + hh - c],
    [cx - hw, cy - hh + c],
  ];
}

const RETICLE_MODES = { dot: 0, holo: 1, chevron: 2, microdot: 3 };

// Build a parallax-free collimator / holographic optic glass window at local `z = zPos`
// whose dichroic coating dynamically reflects `SHARED_LENS_SUN` and `SHARED_LENS_SKY`.
export function buildOpticLens(
  windowPoly,
  zPos = 0,
  { reticle = 'dot', color = [1, 0.16, 0.08], brightness = 7.2, tilt = 0.1 } = {}
) {
  const shape = new THREE.Shape();
  windowPoly.forEach((pt, idx) => (idx ? shape.lineTo(pt[0], pt[1]) : shape.moveTo(pt[0], pt[1])));
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.translate(0, 0, zPos);

  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const pt of windowPoly) {
    minX = Math.min(minX, pt[0]); maxX = Math.max(maxX, pt[0]);
    minY = Math.min(minY, pt[1]); maxY = Math.max(maxY, pt[1]);
  }
  const posAttr = geo.attributes.position;
  const uvAttr = geo.attributes.uv;
  const spanX = Math.max(1e-5, maxX - minX);
  const spanY = Math.max(1e-5, maxY - minY);
  for (let i = 0; i < posAttr.count; i++) {
    uvAttr.setXY(i, (posAttr.getX(i) - minX) / spanX, (posAttr.getY(i) - minY) / spanY);
  }

  const mode = RETICLE_MODES[reticle] ?? 0;
  const retColor = new THREE.Color(color[0] ?? 1, color[1] ?? 0.16, color[2] ?? 0.08);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uBright: { value: brightness },
      uReticleMode: { value: mode },
      uRetCol: { value: retColor },
      uTilt: { value: tilt },
      uSun: { value: SHARED_LENS_SUN.dir },
      uSunCol: { value: SHARED_LENS_SUN.color },
      uUp: { value: SHARED_LENS_SUN.up },
      uZen: { value: SHARED_LENS_SKY.zenith },
      uHor: { value: SHARED_LENS_SKY.horizon },
      uHorAway: { value: SHARED_LENS_SKY.horizonAway },
      uHeld: SHARED_LENS_HELD,
    },
  });
  webgpuPort('viewmodel-optic-lens')?.(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `optic-lens-${reticle}`;
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------ magnified scope display

// Build an ocular `opticGlass` mesh + front `objective` Object3D compatible with
// `SurfaceWeapons.renderScopeView(renderer)`:
//   - `opticGlass.material.uniforms`: `tScope`, `eyeBox`, `ads`, `uEyeOffset`, ...
//   - `opticGlass.material.map`: getter/setter directly backed by `uniforms.tScope.value`
//     so `lens.material.map = scopeTarget.texture` and `lens.material?.map === scopeTarget.texture`
//     work seamlessly alongside `uniforms.tScope.value`.
//   - `objective`: `THREE.Object3D` placed at the front of the scope pointing down `-Z`.
export function buildMagnifiedScopeDisplay({
  radius = 0.017,
  z = 0.02,
  y = 0,
  objectiveZ = -0.048,
  objectiveY = null,
  reticleColor = [1, 0.22, 0.12],
} = {}) {
  const geo = new THREE.CircleGeometry(radius, 48);
  const uniforms = {
    tScope: { value: null },
    uHasScope: { value: 0 },
    eyeBox: { value: 1 },
    ads: { value: 0 },
    uEyeOffset: { value: new THREE.Vector2(0, 0) },
    uRetCol: { value: new THREE.Color(reticleColor[0] ?? 1, reticleColor[1] ?? 0.22, reticleColor[2] ?? 0.12) },
    uSun: { value: SHARED_LENS_SUN.dir },
    uSunCol: { value: SHARED_LENS_SUN.color },
    uUp: { value: SHARED_LENS_SUN.up },
    uZen: { value: SHARED_LENS_SKY.zenith },
    uHor: { value: SHARED_LENS_SKY.horizon },
    uHorAway: { value: SHARED_LENS_SKY.horizonAway },
  };

  const mat = new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms,
  });
  webgpuPort('viewmodel-scope-display')?.(mat);

  // Alias `material.map` <-> `uniforms.tScope.value` so both SurfaceWeapons's
  // `lens.material.map` contract and direct `uniforms.tScope` updates stay in sync.
  Object.defineProperty(mat, 'map', {
    get() {
      return uniforms.tScope.value;
    },
    set(tex) {
      uniforms.tScope.value = tex || null;
      uniforms.uHasScope.value = tex ? 1 : 0;
    },
    enumerable: true,
    configurable: true,
  });

  const opticGlass = new THREE.Mesh(geo, mat);
  opticGlass.name = 'optic-glass';
  opticGlass.position.set(0, y, z);
  opticGlass.renderOrder = 6;
  opticGlass.frustumCulled = false;
  opticGlass.onBeforeRender = () => {
    uniforms.uHasScope.value = uniforms.tScope.value ? 1 : 0;
  };

  const objective = new THREE.Object3D();
  objective.name = 'scope-objective';
  objective.position.set(0, objectiveY ?? y, objectiveZ);

  return {
    opticGlass,
    objective,
    uniforms,
    update({ ads = 0, eyeBox = 1, eyeOffsetX = 0, eyeOffsetY = 0 } = {}) {
      uniforms.ads.value = clamp(ads, 0, 1);
      uniforms.eyeBox.value = clamp(eyeBox, 0, 1);
      uniforms.uEyeOffset.value.set(eyeOffsetX, eyeOffsetY);
      uniforms.uHasScope.value = uniforms.tScope.value ? 1 : 0;
    },
  };
}
