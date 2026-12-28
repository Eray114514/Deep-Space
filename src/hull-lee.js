// What a hull does to the sea it lies on. Inside it there is none, and beside it the waves stay
// under its deck: they climb no higher than a funnel that opens outwards from its sides. The sea
// is drawn by this (ocean-wgsl.js) and the CPU asks by it (Planet.sampleWaterSurface).
//
// Ship-local space as in ship-landing.js: y = 0 cabin deck, -Z nose, +Y dorsal.
import { Vector3, Vector4 } from 'three';
import { SHIP_WATERLINE_Y } from './ship-float.js';

export const STATIONS = 16;
const SKIN = 0.45;                  // the plating is so thick that nobody sees where the water ends in it (m)
const OVER = 0.28, OPENS = 0.22;    // how high over the waterline a wave gets at the side, and how much higher a metre on
const SOFT = 0.35, UNDER = 0.35, TALL = 4;

export const hullLee = {
  planet: null, strength: 0, at: new Vector3(), x: new Vector3(), y: new Vector3(), z: new Vector3(),
  // half its width at the waterline at sixteen places from bow to door
  wide: new Float32Array(STATIONS), from: 0, step: 1, door: 0, grid: null,
};

/** The outline of a hull where it goes into the water, from the shape that things knock against. */
export function hullOutline(grid, door, lee = hullLee) {
  if (lee.grid === grid) return lee;
  const { minX, minZ, step, nx, nz, minY, maxY } = grid, half = (iz) => {
    let most = 0; for (let ix = 0; ix < nx; ix++) { const k = iz * nx + ix; if (minY[k] <= SHIP_WATERLINE_Y && maxY[k] >= SHIP_WATERLINE_Y + UNDER) most = Math.max(most, Math.abs(minX + ix * step)); }
    return most;
  };
  let bow = 0; while (bow < nz && !half(bow)) bow++;
  lee.grid = grid; lee.door = door; lee.from = minZ + bow * step + SKIN; lee.step = (door - lee.from) / (STATIONS - 1);
  // (the narrowest within half a step, that no gap opens between two of them)
  for (let i = 0; i < STATIONS; i++) {
    const at = (lee.from + i * lee.step - minZ) / step, reach = lee.step / step / 2; let w = Infinity;
    for (let iz = Math.max(bow, Math.ceil(at - reach)); iz <= Math.min(nz - 1, Math.floor(at + reach), Math.floor((door - minZ) / step)); iz++) w = Math.min(w, half(iz));
    lee.wide[i] = Math.max(0, (Number.isFinite(w) ? w : 0) - SKIN);
  }
  return lee;
}

/** at, turn: the ship in the frame of the planet; strength 0..1. */
export function layHull(planet, at, turn, strength) {
  const lee = hullLee; lee.planet = planet; lee.strength = strength; if (!planet) return;
  lee.at.copy(at); lee.x.set(1, 0, 0).applyQuaternion(turn); lee.y.set(0, 1, 0).applyQuaternion(turn); lee.z.set(0, 0, 1).applyQuaternion(turn);
}

const away = (x, z) => {
  const lee = hullLee, s = Math.min(STATIONS - 1, Math.max(0, (z - lee.from) / lee.step)), i = Math.min(STATIONS - 2, Math.floor(s)), w = lee.wide[i] + (lee.wide[i + 1] - lee.wide[i]) * (s - i);
  return Math.hypot(Math.max(0, Math.abs(x) - w), Math.max(0, z - lee.door, lee.from - z));
};

const _q = new Vector3();
/** How much lower the sea stands at a place than its waves would have it. radius: of the waves there. */
export function leeDrop(planet, local, radius) {
  const lee = hullLee; if (lee.planet !== planet || !(lee.strength > 0)) return 0;
  _q.copy(local).setLength(radius).sub(lee.at); if (_q.lengthSq() > 3600) return 0;
  const y = _q.dot(lee.y), cap = SHIP_WATERLINE_Y + OVER + OPENS * away(_q.dot(lee.x), _q.dot(lee.z));
  const t = Math.max(0, SOFT - Math.abs(y - cap)) / SOFT;
  return lee.strength * (y - Math.min(y, cap) + t * t * SOFT / 4);
}

export const LEE_LAYOUT = [['uHullX', 'vec4f'], ['uHullY', 'vec4f'], ['uHullZ', 'vec4f'], ['uHullOn', 'vec4f'], ['uHullWide', 'array<vec4f, 4>']];

/** anchor: where on the planet the material measures from. */
export function leeUniforms(planet, anchor) {
  const rows = [new Vector4(), new Vector4(), new Vector4()], on = new Vector4(), wide = Array.from({ length: STATIONS / 4 }, () => new Vector4()), from = new Vector3();
  const row = (i, axis) => ({ get value() { const a = hullLee[axis]; return rows[i].set(a.x, a.y, a.z, a.dot(from.copy(anchor).sub(hullLee.at))); } });
  return {
    uHullX: row(0, 'x'), uHullY: row(1, 'y'), uHullZ: row(2, 'z'),
    uHullOn: { get value() { const lee = hullLee; return on.set(lee.planet === planet && planet ? lee.strength : 0, lee.from, 1 / lee.step, lee.door); } },
    uHullWide: { get value() { for (let i = 0; i < wide.length; i++) wide[i].fromArray(hullLee.wide, 4 * i); return wide; } },
  };
}

export const LEE_WGSL = /* wgsl */`
fn hullPlace(rel: vec3f) -> vec3f { return vec3f(dot(U.uHullX.xyz, rel) + U.uHullX.w, dot(U.uHullY.xyz, rel) + U.uHullY.w, dot(U.uHullZ.xyz, rel) + U.uHullZ.w); }
fn hullHalf(i: i32) -> f32 { return U.uHullWide[i >> 2u][i & 3]; }
// Metres from the side of the hull; 0 within
fn hullAway(q: vec3f) -> f32 {
  let s = clamp((q.z - U.uHullOn.y) * U.uHullOn.z, 0.0, ${STATIONS - 1}.0); let i = min(i32(s), ${STATIONS - 2});
  return length(max(vec2f(abs(q.x) - mix(hullHalf(i), hullHalf(i + 1), s - f32(i)), max(q.z - U.uHullOn.w, U.uHullOn.y - q.z)), vec2f(0.0)));
}
// How much lower the sea stands there than its waves would have it. rel: a place on the waves
fn hullDrop(rel: vec3f) -> f32 {
  if (U.uHullOn.x <= 0.0) { return 0.0; }
  let q = hullPlace(rel); if (dot(q, q) > 3600.0) { return 0.0; }
  let cap = ${(SHIP_WATERLINE_Y + OVER).toFixed(3)} + ${OPENS} * hullAway(q); let t = max(0.0, ${SOFT} - abs(q.y - cap)) / ${SOFT};
  return U.uHullOn.x * (max(0.0, q.y - cap) + t * t * ${SOFT / 4});
}
fn hullHolds(rel: vec3f) -> bool {
  if (U.uHullOn.x <= 0.0) { return false; }
  let q = hullPlace(rel); return q.y > ${(SHIP_WATERLINE_Y - UNDER).toFixed(3)} && q.y < ${TALL}.0 && abs(q.z) < 40.0 && hullAway(q) <= 0.0;
}
`;
