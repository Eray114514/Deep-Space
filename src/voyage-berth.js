// The way into a berth, for a voyage: the published lane of the port from open space to
// its door, and how to reach that lane from anywhere around the port. All of it is told
// from the centre of the port, turned the way the port stands at this moment.
import { Quaternion, Vector3 } from 'three';
import { berthQuaternion, berthToWorld, worldToBerth } from './station/departure.js';
import { BERTH } from './voyage-ways.js';

// Past the first published fix the run in begins this far from the door.
const OUTER = 140000;
const V = Vector3;

/** `sweep(direction, distance)`: whether the hull gets that far from where the ship is now. */
export function berthCourse(port, sweep = () => true) {
  const { fairway } = port.bay, fixes = fairway.map(({ pos }) => new V(...pos));
  const outer = fixes[0].clone().multiplyScalar(Math.max(1.3, OUTER / fixes[0].length()));
  const corners = [outer, ...fixes.slice(1)];
  const seen = p => berthToWorld(port, p, new V()).sub(port.posUniv);

  // Straight from `a` to `b`, or round the sphere about the port that is in the way.
  function round(a, b, reach) {
    const on = b.clone().sub(a), t = Math.min(1, Math.max(0, -a.dot(on) / on.lengthSq()));
    if (a.clone().addScaledVector(on, t).length() > reach || b.length() < reach) return [];
    const from = a.clone().normalize(), axis = from.clone().cross(b);
    if (axis.length() < 1e-3 * b.length()) axis.set(0, 1, 0).addScaledVector(from, -from.y);
    axis.normalize();
    const angle = from.angleTo(b), n = Math.max(1, Math.ceil(angle / .8) - 1), far = reach / Math.cos(angle / (n + 1) / 2) * 1.06;
    return Array.from({ length: n }, (_, i) => from.clone().applyAxisAngle(axis, angle * (i + 1) / (n + 1)).multiplyScalar(far));
  }

  return {
    /** Whether the ship is so close that there is only the way in. */
    near: nav => port.posUniv.distanceTo(nav.pos) < Math.max(BERTH.near, seen(outer).length() * 1.12),
    lane: () => corners.map(seen),
    up: () => new V(0, 1, 0).applyQuaternion(berthQuaternion(port, new Quaternion())),
    /** Corners of the way in from the ship, the door last; none when she is there, null when nothing is open. */
    way(nav) {
      const at = worldToBerth(port, nav.pos, new V()), start = nav.pos.clone().sub(port.posUniv), { apron, collar } = port.bay;
      const clear = p => { const way = p.clone().sub(start), long = way.length(); return long < 1 || sweep(way.divideScalar(long), long); };
      // Before the door already, or straight ahead of it.
      const lined = at.z > (apron || collar) && Math.hypot(at.x, at.y) < 35;
      if (lined && at.z < 1000) return [];
      if (lined && at.z < 8600) return [seen(fixes.at(-1))];
      const lane = corners.map(seen), reach = port.reach * 1.15;
      // Joins the lane wherever she can without turning back on herself, the door only from before it.
      const last = lane.length - 1, into = new V(0, 0, -1).applyQuaternion(berthQuaternion(port, new Quaternion()));
      for (let i = last; i >= 0; i--) {
        const on = i < last ? lane[i + 1].clone().sub(lane[i]).normalize() : into, way = lane[i].clone().sub(start).normalize();
        if (way.dot(on) > (i < last ? -.2 : .8) && clear(lane[i])) return lane.slice(i);
      }
      if (start.length() < reach) {
        // Behind it: out of the structures first, then round them.
        const { quaternion } = port.group, out = start.clone().normalize();
        for (const way of [out, ...[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(d => new V(...d).applyQuaternion(quaternion))]) {
          const p = way.clone().multiplyScalar(port.reach * 1.4);
          if (clear(p)) return [p, ...round(p, lane[0], reach), ...lane];
        }
        return null;
      }
      return [...round(start, lane[0], reach), ...lane];
    },
  };
}
