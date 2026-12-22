// One piece of wood: a polyline with a radius at every point, and where on
// its parent it leaves.
import { len, norm, sub } from './vec3.js';

export class Stem {
  constructor(points, order, parent, parentArc) {
    this.points = points; this.order = order; this.parent = parent; this.parentArc = parentArc;
    this.arc = [0];
    for (let i = 1; i < points.length; i++) this.arc.push(this.arc[i - 1] + len(sub(points[i], points[i - 1])));
    this.length = this.arc[this.arc.length - 1];
    this.radii = null; this.children = []; this.twig = false; this.limb = -1;
  }
  // carry it on from its tip; `child` is the stem whose wood these points are, if it has one
  extend(points, child = null) {
    if (child) this.onward = { child, from: this.points.length - 1 };
    for (const p of points) {
      this.length += len(sub(p, this.points[this.points.length - 1]));
      this.points.push(p);
      this.arc.push(this.length);
    }
  }
  // point, direction and radius at t of the way along
  at(t) {
    const target = Math.min(1, Math.max(0, t)) * this.length;
    let i = 0;
    while (i < this.arc.length - 2 && this.arc[i + 1] < target) i++;
    const a = this.points[i], b = this.points[i + 1];
    const f = Math.min(1, Math.max(0, (target - this.arc[i]) / Math.max(1e-6, this.arc[i + 1] - this.arc[i])));
    return {
      point: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f],
      direction: norm(sub(b, a)),
      radius: this.radii ? this.radii[i] + (this.radii[i + 1] - this.radii[i]) * f : 0,
    };
  }
}

// The pipe model: the cross-section of a stem at any point is the sum of the
// twigs it still has to feed. `pipesOwn` is what a stem carries itself, set
// along it from the point `ownFrom` to its tip. Children are created after
// their parents, so walk the list backwards.
export function pipeRadii(stems, habit) {
  const exponent = habit.pipe || (habit.crown ? 1.8 : 2), trunk = stems[0];
  for (let s = stems.length - 1; s >= 0; s--) {
    const stem = stems[s], n = stem.points.length;
    const own = stem.pipesOwn ?? (stem.twig || !stem.children.length ? 1 : 0), from = stem.ownFrom ?? 0;
    const pipes = Float64Array.from({ length: n }, (_, i) => (stem.pipesOwn
      ? 0.4 + (own - 0.4) * (1 - Math.max(0, i - from) / (n - 1 - from)) : own));
    for (const c of stem.children) {
      const child = stems[c];
      for (let i = 0; i < n && stem.arc[i] <= child.parentArc + 1e-6; i++) pipes[i] += child.pipes[0];
    }
    stem.pipes = pipes;
  }
  const unit = habit.trunk.radius / Math.pow(Math.max(1, trunk.pipes[0]), 1 / exponent);
  for (const stem of stems) {
    stem.radii = Array.from(stem.pipes, (p) => Math.max(0.0015, unit * Math.pow(Math.max(p, 0.35), 1 / exponent)));
  }
  // Wood runs out. Whatever its pipes add up to, a limb ends as a twig, and is
  // only kept as thick as what still forks off it.
  for (let s = stems.length - 1; s > 0; s--) {
    const { radii, arc, children, onward } = stems[s], n = radii.length;
    for (let i = n - 1; i >= 0 && !onward; i--) {
      let most = 0.008 + 0.04 * (arc[n - 1] - arc[i]);
      if (most >= radii[i]) continue;
      for (const c of children) if (stems[c].parentArc >= (arc[i - 1] ?? 0) - 1e-6) most = Math.max(most, stems[c].radii[0]);
      radii[i] = Math.min(radii[i], most);
    }
  }
  for (const { radii, onward } of stems) {
    if (onward) for (let i = 1; i < onward.child.points.length; i++) radii[onward.from + i] = onward.child.radii[i];
  }
}

// A bole is not a cylinder: it thickens toward the ground below its lowest limb.
export function taperBole(trunk, habit, first) {
  for (let i = 0; i < trunk.points.length; i++) {
    const y = trunk.points[i][1];
    trunk.radii[i] *= 1 + (habit.trunk.taper ?? 0.22) * Math.pow(1 - Math.min(1, Math.max(0, y / Math.max(0.5, first))), 1.5);
  }
}
