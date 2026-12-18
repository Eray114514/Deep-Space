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
    this.reset();
  }

  reset() {
    this.last = null;
    this.speed = 0;
    this.velocity.set(0, 0, 0);
  }

  update(eye, radius, now) {
    const dt = (now - this.last) * 0.001;
    const step = this.delta.copy(eye).normalize().multiplyScalar(radius);
    if (this.last === null || dt <= 0 || dt > 0.45) {
      this.reset();
    } else {
      step.sub(this.ground).multiplyScalar(1 / dt);
      if (step.lengthSq() > 3200 ** 2) this.reset();
      else {
        // Clear stale momentum on a turn back into an already visited area.
        if (step.dot(this.velocity) < 0) this.velocity.set(0, 0, 0);
        this.velocity.lerp(step, 1 - Math.exp(-dt * 14));
      }
    }
    this.last = now;
    this.ground.copy(eye).normalize().multiplyScalar(radius);
    this.speed = this.velocity.length();
    this.lead.copy(eye);
    if (this.speed > 12) this.lead.addScaledVector(this.velocity, Math.min(0.65, 1200 / this.speed));
  }
}

// Only rank already requested nodes. Do not change the LOD or the coverage
// behind the ship. A look sideways may bias ties but cannot hide a landing.
export function streamDistance(node) {
  const { lod, size, centerPos } = node;
  const distance = lod.nodeDistance(node) / size;
  const motion = lod.motion;
  if (!motion || motion.speed <= 12) return distance;
  const ahead = Math.max(0, centerPos.distanceTo(motion.lead) / size - 0.75);
  const view = lod.viewForward;
  const forward = view.dot(centerPos) - view.dot(lod.camLocal);
  return 0.35 * distance + 0.65 * Math.min(distance, ahead)
    - 0.28 * Math.max(0, Math.min(1, forward / ((distance + 0.75) * size)));
}
