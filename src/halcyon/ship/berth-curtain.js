// The berth's privacy curtain: cloth that is drawn and stowed in the game.
//
// One function gives the cloth at any state between drawn across the berth
// (open = 0) and gathered against the stanchion at the foot of the bed
// (open = 1). The cloth keeps its length: as the track span closes up, the
// pleats deepen instead of the fabric shrinking. Stowed, a strap pulls the
// middle of the drop into a bundle; the strap is laid round that same bundle
// section, so cloth and strap cannot disagree about where the fabric is.
//
// Ship space, metres: +Y up, -Z forward. Track, stanchion and cleat are part
// of the ship model (tools/blender/halcyon/habitation_fitout.py, curtain()).
import * as THREE from 'three';
import { addCabinProp } from './cabin-props.js';
import { detailTexture } from './surfaces.js';

const X = -1.905;                 // the track's centreline
const TOP = 2.385, HEM = 0.74;    // glide eyes to hem; the hem clears the made bed
const Z_FIXED = 0.742;            // the end made fast at the stanchion
const SPAN_DRAWN = 2.14;          // track run covered when drawn (to the head of the bed)
const SPAN_STOWED = 0.40;         // glides run up together
const CLOTH = 2.36;               // cut width of the fabric
const PLEATS = 12;
const TIE_Y = 1.30, TIE_BAND = 0.019, TIE_SPAN = 0.120;
const PLEAT_MAX = 0.055, PLEAT_TIED = 0.028;
const NU = 288, NV = 48;
const TRAVEL_SECONDS = 1.7;

const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

/** How hard the strap holds the cloth at height y (0..1). */
function tieAt(y, open) {
  const pull = THREE.MathUtils.smoothstep(open, 0.72, 1);
  const d = (y - TIE_Y) / 0.25;
  return pull * Math.exp(-d * d);
}

/** Cloth point for u (0 free edge .. 1 fixed end), v (0 top .. 1 hem). */
function clothPoint(u, v, open, out) {
  const y = TOP - (TOP - HEM) * v;
  const tie = tieAt(y, open);
  const span = lerp(lerp(SPAN_DRAWN, SPAN_STOWED, ease(open)), TIE_SPAN, tie);
  const wave = span / PLEATS, cut = CLOTH / PLEATS;
  // Depth of a pleat whose cloth is `cut` long over a pitch of `wave`.
  let depth = Math.min(PLEAT_MAX, Math.sqrt(Math.max(0, cut * cut - wave * wave)) / Math.PI);
  depth = lerp(depth, Math.min(depth, PLEAT_TIED), tie) * (0.62 + 0.38 * v);
  // No two folds of a hung cloth are the same depth.
  depth *= 0.80 + 0.20 * Math.sin(u * 23.0 + 0.7) * Math.sin(u * 7.3 + 2.1);
  const phase = Math.PI * 2 * PLEATS * u + 0.35 * Math.sin(u * 11.0) * v;
  out.set(
    X + depth * (Math.sin(phase + 0.6) + 0.16 * Math.sin(phase * 2 + 1.3)),
    y + .008 * v * v * Math.cos(phase + .3),
    Z_FIXED - span * (1 - u) + 0.012 * v * Math.sin(u * 9.0) * (1 - tie),
  );
  return out;
}

function clothGeometry() {
  const geometry = new THREE.BufferGeometry();
  const count = (NU + 1) * (NV + 1);
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const uv = new Float32Array(count * 2);
  const index = [];
  for (let i = 0; i <= NU; i++) {
    for (let j = 0; j <= NV; j++) {
      const k = i * (NV + 1) + j;
      uv[k * 2] = (i / NU) * CLOTH / 0.5;
      uv[k * 2 + 1] = (j / NV) * (TOP - HEM) / 0.5;
      if (i < NU && j < NV) index.push(k, k + NV + 1, k + 1, k + 1, k + NV + 1, k + NV + 2);
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

function poseCloth(geometry, open, lightAtRest = null) {
  const position = geometry.getAttribute('position');
  const light = geometry.getAttribute('aCabinIrradiance');
  const p = new THREE.Vector3();
  for (let i = 0; i <= NU; i++) {
    for (let j = 0; j <= NV; j++) {
      clothPoint(i / NU, j / NV, open, p);
      const index = i * (NV + 1) + j;
      position.setXYZ(index, p.x, p.y, p.z);
      // The cabin bake is static. Shade the valleys as the cloth bunches,
      // always from the original sample so re-opening cannot darken it.
      if (lightAtRest) {
        const crest = THREE.MathUtils.smoothstep(p.x - X, -.032, .032);
        const hem = j === NV - 1 || j === 1 ? .72 : 1;
        const shade = (.42 + .91 * crest) * hem * (1 - .29 * tieAt(p.y, open));
        light.setXYZ(index, lightAtRest[index * 3] * shade,
          lightAtRest[index * 3 + 1] * shade, lightAtRest[index * 3 + 2] * shade);
      }
    }
  }
  position.needsUpdate = true;
  if (lightAtRest) light.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
}

/** The strap, laid round the stowed bundle's own section at the tie height. */
function strapGeometry() {
  const p = new THREE.Vector3();
  const v = (TOP - TIE_Y) / (TOP - HEM);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i <= NU; i++) {
    clothPoint(i / NU, v, 1, p);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
  }
  const slack = 0.0035, thick = 0.004;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const rx = (x1 - x0) / 2 + slack, rz = (z1 - z0) / 2 + slack;
  const SEG = 48;
  const ring = (grow) => Array.from({ length: SEG }, (_, i) => {
    // A strap under tension round a flat bundle: straight sides, round ends.
    const a = Math.PI * 2 * i / SEG, c = Math.cos(a), s = Math.sin(a);
    const k = 2 / 3.2;
    return [cx + (rx + grow) * Math.sign(s) * Math.abs(s) ** k, cz + (rz + grow) * Math.sign(c) * Math.abs(c) ** k];
  });
  const inner = ring(0), outer = ring(thick);
  const pos = [], idx = [];
  const quad = (a, b, c, d) => { const n = pos.length / 3; pos.push(...a, ...b, ...c, ...d); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG;
    const at = (r, k, y) => [r[k][0], y, r[k][1]];
    const lo = TIE_Y - TIE_BAND, hi = TIE_Y + TIE_BAND;
    quad(at(outer, i, lo), at(outer, j, lo), at(outer, j, hi), at(outer, i, hi));
    quad(at(inner, j, lo), at(inner, i, lo), at(inner, i, hi), at(inner, j, hi));
    quad(at(outer, i, hi), at(outer, j, hi), at(inner, j, hi), at(inner, i, hi));
    quad(at(inner, i, lo), at(inner, j, lo), at(outer, j, lo), at(outer, i, lo));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  return { geometry, cx, cz, rx: rx + thick, rz: rz + thick };
}

/**
 * Build the curtain into the cabin. Returns a controller:
 *   toggle()  draw it across the berth, or stow and strap it
 *   update(dt)
 *   drawn     true while it is, or is being, drawn across
 */
export function createBerthCurtain(ship) {
  if (!ship.int?.group) return null;
  const root = new THREE.Group();
  const fabric = new THREE.MeshStandardMaterial({ name: 'curtain-cloth', color: 0x3a3b3f, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  // UVs follow the cut fabric as it gathers, including under the tie.
  fabric.map = detailTexture('wall-weave', 'detail', 1);
  fabric.normalMap = detailTexture('wall-weave', 'normal', 1);
  fabric.normalScale.set(.7, .7);
  fabric.color.multiplyScalar(1.25);
  const leather = new THREE.MeshStandardMaterial({ name: 'curtain-strap', color: 0x5f3a26, roughness: 0.55, metalness: 0 });
  const steel = new THREE.MeshStandardMaterial({ name: 'curtain-hardware', color: 0x8e9196, roughness: 0.3, metalness: 1 });

  const cloth = new THREE.Mesh(clothGeometry(), fabric);
  cloth.name = 'berth-curtain';
  cloth.frustumCulled = false;
  // Lit once, drawn: every part of the cloth then carries the light of the place it hangs from.
  poseCloth(cloth.geometry, 0);
  root.add(cloth);

  const tie = strapGeometry();
  const strap = new THREE.Mesh(tie.geometry, leather);
  strap.name = 'curtain-tieback';
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.030, 0.026), steel);
  buckle.position.set(tie.cx + tie.rx + 0.002, TIE_Y, tie.cz - 0.01);
  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.004, TIE_BAND * 2, 0.030), leather);
  tab.position.set(tie.cx, TIE_Y, tie.cz + tie.rz + 0.010);
  const tied = new THREE.Group();
  tied.add(strap, buckle, tab);
  // Unbuckled, the strap hangs from its cleat on the stanchion.
  const loose = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.36, TIE_BAND * 2), leather);
  loose.name = 'curtain-tieback-loose';
  loose.position.set(X + 0.026, TIE_Y - 0.17, Z_FIXED + 0.012);
  root.add(tied, loose);

  const glideGeometry = new THREE.BoxGeometry(0.014, 0.050, 0.018);
  const glides = Array.from({ length: PLEATS + 1 }, () => new THREE.Mesh(glideGeometry, steel));
  for (const glide of glides) root.add(glide);

  addCabinProp(ship, root, { zone: 'cabin', name: 'berth-curtain-rig' });
  const lightAtRest = cloth.geometry.getAttribute('aCabinIrradiance').array.slice();

  const p = new THREE.Vector3();
  let open = 1, target = 1, shown = -1;
  const pose = () => {
    if (Math.abs(open - shown) < 1e-4) return;
    shown = open;
    poseCloth(cloth.geometry, open, lightAtRest);
    glides.forEach((glide, i) => {
      clothPoint(i / PLEATS, 0, open, p);
      glide.position.set(X, TOP + 0.022, p.z);
    });
    const strapped = open > 0.995 && target === 1;
    tied.visible = strapped;
    loose.visible = !strapped;
  };
  pose();

  return {
    get drawn() { return target === 0; },
    get open() { return open; },
    toggle() { target = target === 1 ? 0 : 1; shown = -1; },
    set(value) { open = target = value ? 0 : 1; shown = -1; pose(); },
    /** Hold the cloth part-way (0 drawn .. 1 stowed); for inspection. */
    hold(value) { open = target = value; shown = -1; pose(); },
    update(dt) {
      if (open !== target) {
        const step = dt / TRAVEL_SECONDS;
        open = target > open ? Math.min(target, open + step) : Math.max(target, open - step);
      }
      pose();
    },
  };
}
