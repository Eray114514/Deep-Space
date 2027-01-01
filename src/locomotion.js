// Metres, seconds. Both controllers integrate the same horizontal input in
// their own tangent frame. Only collisions and gravity belong to the carrier.
import { padWalkStick } from './pad-state.js';

export const PACE = Object.freeze({ eye: 1.70, walk: 2.1, run: 5.6, crouch: 1.2, response: 10 });

// A controller's left stick adds its analog tilt (a light push walks
// slowly); it sprints by its sprint button, never by tilt alone.
export function movementIntent(keys, crouch = false) {
  // Led for a step or two (to a thing that is to be picked up): neither keys nor stick, and as slowly as they are led.
  if (keys.lead) { const { forward, side } = keys.lead; return { forward, side, scale: PACE.walk / Math.max(1, Math.hypot(forward, side)), run: false, moving: forward !== 0 || side !== 0 }; }
  const pad = padWalkStick();
  const forward = Number(!!keys.KeyW) - Number(!!keys.KeyS) + (pad?.y || 0);
  const side = Number(!!keys.KeyD) - Number(!!keys.KeyA) + (pad?.x || 0);
  const magnitude = Math.hypot(forward, side);
  const run = !crouch && !!(keys.ShiftLeft || keys.ShiftRight);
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
  speed: 1.5,       // an easy front crawl
  sprint: 2.5,      // a quick one
  response: 2.6,
  strokeRate: 0.62,
  sprintRate: 1.0,
  treadRate: 0.55,
  scullRate: 0.72,  // any way but ahead
});

// An easy crawl goes forward by its pulls, two to a turn of the arms, and runs out a
// little between them. Mean 1 over a turn, so the pace above is the average speed.
export const crawlSurge = (phase) => 1 + 0.17 * Math.cos((phase - 0.06) * 4 * Math.PI);

// Grounded footstep stride lengths (walk ~2.2 steps/s, run ~3.1 steps/s, crouch ~1.8 steps/s).
export function stepDistance(running, crouching) {
  return running ? 1.82 : crouching ? 0.68 : 0.96;
}
