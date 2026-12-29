// Mouse and stick movement on its way to the view. A mouse counts in whole
// steps, and one step turns the view by about three pixels: turned slowly the
// picture would hop from step to step. What a slow hand moves is therefore
// handed out over the next few frames. A quick one is passed on at once.

// Movement in one event from which nothing is held back.
export const QUICK = 6;
const SETTLE = 0.05;   // seconds in which most of a small step is handed out
const NOTHING = 0.004;

export class LookEase {
  constructor() { this.x = 0; this.y = 0; }

  get waiting() { return this.x !== 0 || this.y !== 0; }

  clear() { this.x = this.y = 0; }

  /** A move of the hand: how much of it, and of what still waits, the view turns now. */
  add(dx, dy) {
    this.x += dx; this.y += dy;
    return this.hand(0);
  }

  /** A frame later: how much more of what waits. */
  settle(dt) { return this.hand(1 - Math.exp(-dt / SETTLE)); }

  hand(least) {
    const { x, y } = this, size = Math.hypot(x, y);
    const share = Math.max(least, size / QUICK);
    if (share >= 1 || size < NOTHING) { this.clear(); return [x, y]; }
    this.x -= x * share; this.y -= y * share;
    return [x * share, y * share];
  }
}

/** Gives an event a movement to a fraction. (Made with one, a browser cuts it to a whole number.) */
export function setMovement(event, x, y) {
  Object.defineProperty(event, 'movementX', { value: x });
  Object.defineProperty(event, 'movementY', { value: y });
  return event;
}
