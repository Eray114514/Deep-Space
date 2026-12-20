import { Vector3 } from 'three';

// One prediction per focused planet. Wall time matches the delivery clock
// of the workers, even when simulation dt is clamped or the sun is frozen.
// Tangential travel only: a vertical dive should keep the same landing site.
export class SurfaceMotion {
  constructor() {
    this.velocity = new Vector3();
    this.ground = new Vector3();
    this.delta = new Vector3();
    this.lead = new Vector3();
    this.splitEye = new Vector3();
    this.reset();
  }

  reset() {
    this.last = null;
    this.speed = 0;
    this.descent = 0;
    this.ascent = 0;
    this.velocity.set(0, 0, 0);
  }

  update(eye, radius, now) {
    const distance = eye.length();
    const dt = (now - this.last) * 0.001;
    const step = this.delta.copy(eye).normalize().multiplyScalar(radius);
    if (this.last === null || dt <= 0 || dt > 0.45) {
      this.reset();
    } else {
      step.sub(this.ground).multiplyScalar(1 / dt);
      if (step.lengthSq() > 3200 ** 2) this.reset();
      else {
        // A radial dive increases the demand for grids without moving
        // their centre. Never add this component to the lateral lead.
        const radial = (distance - this.lastRadius) / dt;
        this.ascent = Math.max(0, radial);
        const inward = Math.max(0, -radial);
        this.descent = inward > 0 ? this.descent + (inward - this.descent) * (1 - Math.exp(-dt * 14)) : 0;
        // Clear stale momentum on a turn back into an already visited area.
        if (step.dot(this.velocity) < 0) this.velocity.set(0, 0, 0);
        this.velocity.lerp(step, 1 - Math.exp(-dt * 14));
      }
    }
    this.lastRadius = distance;
    this.last = now;
    this.ground.copy(eye).normalize().multiplyScalar(radius);
    this.speed = this.velocity.length();
    this.lead.copy(eye);
    if (this.speed > 12) this.lead.addScaledVector(this.velocity, Math.min(0.65, 1200 / this.speed));
    // Predict the next few submissions, not the longer path used to rank
    // jobs. A dive moves this eye closer without shifting the landing site.
    this.splitEye.copy(eye);
    if (this.speed > 12) this.splitEye.addScaledVector(this.velocity, Math.min(.16, 280 / this.speed));
    if (this.descent > 12) this.splitEye.addScaledVector(this.ground, -Math.min(.16 * this.descent, 280) / radius);
  }
}

export function rapidApproach(motion) {
  return motion?.speed > 80 || motion?.descent > 80 || motion?.ascent > 80;
}

// One score per waiting parent. The last of its four children can be
// completely outside the view and still hold up the whole visible split.
// The horizon and split tests are owned by the tree. Never cull work here.
function viewWeight(node, eye) {
  const { viewForward, viewCone } = node.lod;
  const z = viewForward.dot(node.centerPos) - viewForward.dot(eye);
  const d = eye.distanceTo(node.centerPos);
  const margin = z - d * viewCone;
  return Math.max(0, Math.min(1, (margin + .75 * node.size) / (.75 * node.size + (1 - viewCone) * d)));
}

export function splitPriority(node, wanted) {
  const { lod } = node;
  if (!lod.focused || lod.startupPriority || !lod.viewCone) return 0;
  const visible = viewWeight(node, lod.camLocal);
  const ahead = lod.motion?.splitEye && lod.motion.speed > 12 ? viewWeight(node, lod.motion.splitEye) : 0;
  return (wanted ? 1 : 0) + (wanted ? 5 : 2) * Math.max(visible, .8 * ahead);
}

// Only rank already requested nodes. Do not change the LOD or the coverage
// behind the ship. A look sideways may bias ties but cannot hide a landing.
export function streamDistance(node, urgent = false) {
  const { lod, size, centerPos } = node;
  const bias = !urgent && node.parent?.splitPriority && node.parent.processedFrame === lod._frame
    ? node.parent.splitPriority : 0;
  const distance = lod.nodeDistance(node) / size;
  const motion = lod.motion;
  if (!motion || motion.speed <= 12) return distance - bias;
  const ahead = Math.max(0, centerPos.distanceTo(motion.lead) / size - 0.75);
  const view = lod.viewForward;
  const forward = view.dot(centerPos) - view.dot(lod.camLocal);
  return 0.35 * distance + 0.65 * Math.min(distance, ahead) - bias
    - 0.28 * Math.max(0, Math.min(1, forward / ((distance + 0.75) * size)));
}
