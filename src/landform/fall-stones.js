// What has come off the wall of a waterfall lies at its foot, along the pool and in
// it: where that is, for those who lay the stones (rock-placement.js).
import { locate } from './lattice.js';
import { fallsOfNode, nodesAbout } from './fall-places.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const REACH = 150;                      // metres about the brink that have such stones, and the cell asking for them
const kept = new WeakMap(), _spot = {}, _at = [0, 0, 0];

// The fall this near a direction, or none. Asked for every cell there is: what lies
// about a node of the map is looked up once.
export function fallNear(p, d, reach = REACH) {
  const L = p.landform; let known = kept.get(L); if (!known) kept.set(L, known = new Map());
  const at = locate(d.x, d.y, d.z, _spot), key = (at.f * L.n + Math.floor(at.s * L.n)) * L.n + Math.floor(at.t * L.n); let list = known.get(key);
  if (!list) { if (known.size > 400) known.clear(); list = []; for (const node of nodesAbout(L, d.x, d.y, d.z, 1)) fallsOfNode(L, node, list); known.set(key, list); }
  for (const f of list) { const x = d.x - f.dir[0], y = d.y - f.dir[1], z = d.z - f.dir[2], most = (reach + f.high) / p.R; if (x * x + y * y + z * z < most * most) return f; }
  return null;
}

// How likely a stone has come to rest at a direction: thick under the wall, a few further out
export function fallenAt(p, f, d, scratch) {
  const { dir, way, high, half } = f, R = p.R, lx = dir[1] * way[2] - dir[2] * way[1], ly = dir[2] * way[0] - dir[0] * way[2], lz = dir[0] * way[1] - dir[1] * way[0];
  const dx = d.x - dir[0], dy = d.y - dir[1], dz = d.z - dir[2], x = R * (dx * lx + dy * ly + dz * lz), z = R * (dx * way[0] + dy * way[1] + dz * way[2]); if (z < 0) return 0;
  const g = p.groundAt(d, p.fullMaxFreq); if (g.fell > 0.25 || g.rel < -1.8 && Math.abs(x) < half) return 0;
  const wet = g.river < 0, ez = z - (0.35 * high + 1.4 * half), long = Math.hypot(x, ez) || 1, wall = (metres) => {
    const a = metres * x / long / R, b = metres * ez / long / R; for (let i = 0; i < 3; i++) _at[i] = [d.x, d.y, d.z][i] + a * [lx, ly, lz][i] + b * way[i];
    return p.groundAt(scratch.set(..._at).normalize(), p.fullMaxFreq).fell > 0.35;
  };
  return (wall(6) ? 0.9 : wall(13) ? 0.4 : wet ? 0.08 : 0.03) * (1 - smooth(60 + 0.6 * high, 130 + high, z));
}

// Whether something that reaches so far to either side would stand in falling water
export function behindFall(p, d, reach) {
  const f = fallNear(p, d, 0); if (!f) return false; const { dir, way, high, half } = f;
  const dx = d.x - dir[0], dy = d.y - dir[1], dz = d.z - dir[2], z = p.R * (dx * way[0] + dy * way[1] + dz * way[2]);
  const x = p.R * (dx * (dir[1] * way[2] - dir[2] * way[1]) + dy * (dir[2] * way[0] - dir[0] * way[2]) + dz * (dir[0] * way[1] - dir[1] * way[0]));
  return Math.abs(x) < half + reach && z > -10 && z < 0.3 * high + 12;
}

// How much of the spray of a fall a place gets, from none to all of it
export function sprayAt(p, d) {
  const f = fallNear(p, d, 0); if (!f) return 0; const { dir, way, high, half } = f, k = 0.25 * high / p.R, x = d.x - dir[0] - k * way[0], y = d.y - dir[1] - k * way[1], z = d.z - dir[2] - k * way[2];
  return 1 - smooth(half + 6, half + 0.75 * high + 12, p.R * Math.sqrt(x * x + y * y + z * z));
}
