// Metres, seconds. Both controllers integrate the same horizontal input in
// their own tangent frame. Only collisions and gravity belong to the carrier.
import { padWalkStick } from './pad-state.js';

export const PACE = Object.freeze({ eye: 1.70, walk: 2.1, run: 5.6, crouch: 1.2, response: 10 });

// A controller's left stick adds its analog tilt (a light push walks
// slowly); it sprints by its sprint button, never by tilt alone as the
// touch stick does.
export function movementIntent(keys, stick, crouch = false) {
  const pad = padWalkStick();
  const forward = Number(!!keys.KeyW) - Number(!!keys.KeyS) + stick.y + (pad?.y || 0);
  const side = Number(!!keys.KeyD) - Number(!!keys.KeyA) + stick.x + (pad?.x || 0);
  const magnitude = Math.hypot(forward, side);
  const run = !crouch && !!(keys.ShiftLeft || keys.ShiftRight || Math.hypot(stick.x, stick.y) > 0.92);
  const scale = (crouch ? PACE.crouch : run ? PACE.run : PACE.walk) / Math.max(1, magnitude);
  return { forward, side, scale, run, moving: magnitude > 0 };
}

// Open water. The body is carried by it: the eye rides a hand above the live
// surface and never goes under it. Metres, seconds, strokes per second.
export const SWIM = Object.freeze({
  eye: 0.20,        // resting eye height above the surface
  minEye: 0.07,     // the lens never touches the water, even on a plunge
  capture: 0.32,    // buoyancy takes hold this far above the resting eye line
  spring: 34,
  damping: 11.5,
  speed: 1.5,       // breaststroke
  sprint: 2.5,      // front crawl
  response: 2.6,
  strokeRate: 0.62,
  sprintRate: 1.0,
  treadRate: 0.55,
});

// Breaststroke moves in surges: the arm pull, then the kick, then a glide.
// Mean 1 over a stroke, so the pace above is the average speed.
export function breaststrokeSurge(phase) {
  const bump = (centre, width) => {
    let d = Math.abs(phase - centre);
    if (d > 0.5) d = 1 - d;
    const t = Math.max(0, 1 - d / width);
    return t * t * (3 - 2 * t);
  };
  return 0.62 + 0.55 * bump(0.34, 0.2) + 0.9 * bump(0.76, 0.16);
}

// Grounded footstep stride lengths (walk ~2.2 steps/s, run ~3.1 steps/s, crouch ~1.8 steps/s).
export function stepDistance(running, crouching) {
  return running ? 1.82 : crouching ? 0.68 : 0.96;
}
