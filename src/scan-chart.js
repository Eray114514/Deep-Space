// Ground scans are laid out in a flat chart tangent to the planet, so they
// are not stretched the way an axis-aligned projection is away from the
// planet's axes. The chart belongs to a cell of the sphere, not to the camera:
// every view inside a cell agrees about where the texture sits. Crossing into
// the next cell (tens of kilometres on) re-lays the scans once.
export const SCAN_SCALES = [1 / 2.4, 1 / 10.5, 1 / 18, 1 / 72];   // near, near-wide, aerial, aerial-wide
const CHART_CELLS = 48;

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

const row = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });
const _none = { set() {} }, _phases = SCAN_SCALES.map(row), _tiles = SCAN_SCALES.map(row), _at = row();
/** `gPlot` of the terrain's shader at a body-local position: its patterns finer than a few paces are laid by this. */
export function plotAt(origin) {
  terrainScanChart(origin, _none, _phases, _tiles); const [p] = _phases, [t] = _tiles;
  _at.set(t.x + p.x, t.y + p.y, t.z + p.z); return _at;
}
