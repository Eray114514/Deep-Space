import * as THREE from 'three';
import { SurfaceViewFrame } from './surface-view-frame.js';
import { groundTracks, trackUniforms } from './ground-tracks.js';

// Each final RepeatWrapping lookup owns its phase. In particular, the rock
// scale cannot be applied AFTER reducing the grass coordinate modulo one.
export function terrainDetailDomains(scale1 = 1 / 26, scale2 = 1 / 3.2) {
  if (![scale1, scale2].every(value => Number.isFinite(value) && value > 0)) {
    throw new RangeError('Invalid terrain detail scale.');
  }
  return [
    ['Sediment', 0.035], ['SedimentFine', 0.18], ['Ripple', 0.12],
    ['Shore', 0.0048], ['ShoreFine', 0.0011],
    ['Grain', scale1], ['GrainFine', scale2], ['Organic', scale2 * 0.32],
    ['Patch', 0.0035], ['PatchFine', 0.0012],
    ['Grass', 0.085], ['Rock', 0.085 * 0.78, 0.17],
    ['Sward', 1 / 42], ['Heath', 1 / 160],
  ].map(([name, scale, shift = 0]) => ({ name, scale, shift }));
}

// Ground scans are laid out in a flat chart tangent to the planet, so they
// are not stretched the way an axis-aligned projection is away from the
// planet's axes. The chart belongs to a cell of the sphere, not to the camera:
// every view inside a cell agrees about where the texture sits. Crossing into
// the next cell (tens of kilometres on) re-lays the scans once.
export const SCAN_SCALES = [1 / 2.4, 1 / 10.5, 1 / 18, 1 / 72];   // near, near-wide, aerial, aerial-wide
const CHART_CELLS = 48;

// Radians per metre in body space. The plant field and the terrain use
// different floating origins. Reduce their phases before converting to f32
// so the drift of dry leaves stays on the same soil across either rebase.
export const COVER_WAVES = [
  [1.32, -0.81, -1.67], [2.41, 2.73, 1.21],
  [-3.88, 1.73, -2.95], [5.93, 4.63, -3.41],
];

export function coverPhase(origin, out) {
  for (let i = 0; i < COVER_WAVES.length; i++) {
    const [x, y, z] = COVER_WAVES[i];
    out.setComponent(i, (origin.x * x + origin.y * y + origin.z * z) % (2 * Math.PI));
  }
  return out;
}

// Each slow meadow wave spans 64 turns of a ground-cover wave. Store the
// four turn counts in 24 exact bits, leaving the fine phases at full
// precision. Truncation matches the signed remainder in coverPhase.
export function meadowTurns(origin) {
  let turns = 0;
  for (let i = 0; i < COVER_WAVES.length; i++) {
    const [x, y, z] = COVER_WAVES[i];
    const angle = origin.x * x + origin.y * y + origin.z * z;
    turns |= (Math.trunc(angle / (2 * Math.PI)) & 63) << (6 * i);
  }
  return turns;
}

/**
 * Chart for a body-local position: `frame` gets columns T, B, N; `phases` one
 * (u, v, w, scale) per scale, the eye's position within its tile; `tiles` the
 * tile itself (x, y, modulo 1024), for lays that vary from tile to tile.
 */
export function terrainScanChart(origin, frame, phases, tiles) {
  const { x, y, z } = origin;
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  const snap = (value, major) => Math.round(value / major * CHART_CELLS) / CHART_CELLS;
  let n, ref;
  if (ax >= ay && ax >= az) { n = [Math.sign(x) || 1, snap(y, ax || 1), snap(z, ax || 1)]; ref = [0, 1, 0]; }
  else if (ay >= az) { n = [snap(x, ay), Math.sign(y), snap(z, ay)]; ref = [0, 0, 1]; }
  else { n = [snap(x, az), snap(y, az), Math.sign(z)]; ref = [1, 0, 0]; }
  const nl = Math.hypot(n[0], n[1], n[2]);
  n = [n[0] / nl, n[1] / nl, n[2] / nl];
  let t = [ref[1] * n[2] - ref[2] * n[1], ref[2] * n[0] - ref[0] * n[2], ref[0] * n[1] - ref[1] * n[0]];
  const tl = Math.hypot(t[0], t[1], t[2]);
  t = [t[0] / tl, t[1] / tl, t[2] / tl];
  const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  frame.set(t[0], b[0], n[0], t[1], b[1], n[1], t[2], b[2], n[2]);
  const along = (axis) => x * axis[0] + y * axis[1] + z * axis[2];
  const u = along(t), v = along(b), w = along(n);
  const fract = (value) => value - Math.floor(value);
  for (let i = 0; i < SCAN_SCALES.length; i++) {
    const scale = SCAN_SCALES[i];
    phases[i].set(fract(u * scale), fract(v * scale), fract(w * scale), scale);
    const wrap = (value) => ((Math.floor(value) % 1024) + 1024) % 1024;
    tiles?.[i].set(wrap(u * scale), wrap(v * scale), wrap(w * scale), 0);
  }
}

// The eye as a multiple of 4096 m, exact in 32 bits, and the rest. A chart laid
// out in the shader stays put to the centimetre around it.
export function splitEye(origin, far, near) {
  far.set(...[origin.x, origin.y, origin.z].map((v) => Math.round(v / 4096) * 4096));
  return near.copy(origin).sub(far);
}

// Where `far` lies on the ground pages, on the face of the cube under the eye:
// four times the face and the chart there in steps of 2^-16, which 32 bits hold
// exactly, and then the rest of it (groundNear in ground-pages-wgsl.js).
export function groundHome({ x, y, z }, far, out) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), f = far;
  const [face, u, v] = ax >= ay && ax >= az ? x > 0 ? [0, -f.z / f.x, f.y / f.x] : [1, -f.z / f.x, -f.y / f.x]
    : ay >= az ? y > 0 ? [2, f.x / f.y, -f.z / f.y] : [3, -f.x / f.y, -f.z / f.y] : z > 0 ? [4, f.x / f.z, f.y / f.z] : [5, f.x / f.z, -f.y / f.z];
  const s = Math.atan(u) * 2 / Math.PI + 0.5, t = Math.atan(v) * 2 / Math.PI + 0.5, a = Math.round(s * 65536) / 65536, b = Math.round(t * 65536) / 65536;
  return out.set(4 * face + a, b, s - a, t - b);
}

export function terrainDetailPhase(domain, anchor, target = [0, 0, 0]) {
  const x = anchor.x * domain.scale + domain.shift;
  const y = anchor.y * domain.scale + domain.shift;
  const z = anchor.z * domain.scale + domain.shift;
  target[0] = x - Math.floor(x);
  target[1] = y - Math.floor(y);
  target[2] = z - Math.floor(z);
  return target;
}

export function terrainDetailGLSL(domains) {
  return `uniform mat3 uTerrainViewToLocal;
uniform vec4 uTerrainDomains[${domains.length}];
vec3 terrainDetailPosition() { return uTerrainViewToLocal * -vViewPosition; }
` + domains.map((domain, index) =>
    `#define terrain${domain.name} uTerrainDomains[${index}]`).join('\n') + '\n';
}

export function bindTerrainDetailFrame(material, planet, domains) {
  const frame = new SurfaceViewFrame(planet), tracks = trackUniforms();
  const uniforms = {
    ...tracks.uniforms,
    uTerrainViewToLocal: frame.linear,
    uTerrainDomains: { value: domains.map(() => new THREE.Vector4()) },
    uCoverPhase: { value: new THREE.Vector4() },
    uMeadowTurns: { value: 0 },
    uScanFrame: { value: new THREE.Matrix3() },
    uScanPhase: { value: SCAN_SCALES.map(() => new THREE.Vector4()) },
    uScanTile: { value: SCAN_SCALES.map(() => new THREE.Vector4()) },
    uEyeFar: { value: new THREE.Vector3() }, uEyeNear: { value: new THREE.Vector3() }, uGroundHome: { value: new THREE.Vector4() },
  };
  const phase = [0, 0, 0]; let floorSeen = null;
  const previous = material.onBeforeRender;
  material.onBeforeRender = function (renderer, scene, camera, ...args) {
    previous?.call(this, renderer, scene, camera, ...args);
    // Common to all chunks: no per-object StandardMaterial uniform upload.
    // Actual draw camera includes cockpit offsets, remote views and rotation.
    const moved = frame.sync(camera);
    if (moved) terrainScanChart(frame.origin, uniforms.uScanFrame.value, uniforms.uScanPhase.value, uniforms.uScanTile.value);
    if (moved || tracks.out.seen !== groundTracks.revision) { tracks.out.seen = groundTracks.revision; groundTracks.fill(frame.origin, uniforms.uScanFrame.value, planet.bodyId || planet.seed, tracks.out); }
    // (the chart of the tufts may be laid while the eye rests)
    const world = material.userData.wgslWorld, laid = world?.floor ?? null;
    if (moved || laid !== floorSeen) { floorSeen = laid; world?.syncFloor?.(frame.origin); }
    if (!moved) return;
    coverPhase(frame.origin, uniforms.uCoverPhase.value);
    uniforms.uMeadowTurns.value = meadowTurns(frame.origin);
    for (let index = 0; index < domains.length; index++) {
      const domain = domains[index];
      terrainDetailPhase(domain, frame.origin, phase);
      uniforms.uTerrainDomains.value[index].set(...phase, domain.scale);
    }
    splitEye(frame.origin, uniforms.uEyeFar.value, uniforms.uEyeNear.value);
    groundHome(frame.origin, uniforms.uEyeFar.value, uniforms.uGroundHome.value);
  };
  material.userData.terrainDetailUniforms = uniforms;
  return uniforms;
}
