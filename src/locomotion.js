// Metres, seconds. Both controllers integrate the same horizontal input in
// their own tangent frame. Only collisions and gravity belong to the carrier.
export const PACE = Object.freeze({ eye: 1.70, walk: 2.1, run: 5.6, crouch: 1.2, response: 10 });

export function movementIntent(keys, stick, crouch = false) {
  const forward = Number(!!keys.KeyW) - Number(!!keys.KeyS) + stick.y;
  const side = Number(!!keys.KeyD) - Number(!!keys.KeyA) + stick.x;
  const magnitude = Math.hypot(forward, side);
  const run = !crouch && !!(keys.ShiftLeft || keys.ShiftRight || Math.hypot(stick.x, stick.y) > 0.92);
  const scale = (crouch ? PACE.crouch : run ? PACE.run : PACE.walk) / Math.max(1, magnitude);
  return { forward, side, scale, run, moving: magnitude > 0 };
}

// Grounded footstep stride lengths (walk ~2.2 steps/s, run ~3.1 steps/s, crouch ~1.8 steps/s).
export function stepDistance(running, crouching) {
  return running ? 1.82 : crouching ? 0.68 : 0.96;
}
