// Riding through a gate, and gates in general: { x, z, yaw (the way through it), half (its width), s, last? }.
const { abs, cos, sin } = Math;

/** Whether one has come by a gate on the way from (x0, z0) to (x1, z1): null, or { k: how far into that step, off: metres to its right, hit }. */
export function passes(g, x0, z0, x1, z1) {
  const c = cos(g.yaw), s = sin(g.yaw), was = -(x0 - g.x) * s - (z0 - g.z) * c, is = -(x1 - g.x) * s - (z1 - g.z) * c; if (is < 0) return null;
  const k = was < 0 ? was / (was - is) : 1, x = x0 + (x1 - x0) * k, z = z0 + (z1 - z0) * k, off = (x - g.x) * c - (z - g.z) * s; return { k, off, x, z, hit: abs(off) <= g.half };
}
