// Where the mark of a place stands on the screen. In the picture it lies on the place itself.
// Out of it, or behind one's back, it waits at the edge on the side one has to turn to, and
// points there: a thing behind that is drawn in the middle is taken for a second place.

const SIDE = .82, TOP = .72, LOW = .56;         // (shares of half the screen; the two lower corners have their own words)

/**
 * x, y, z: the way there as the camera has it: to the right, up, and -z ahead. tan: of half the angle of
 * view, upright. -> { x, y: -1..1, to the right and up; out: it is not in the picture; turn: which way
 * it is then, radians clockwise on the screen from the right }
 */
export function screenMark({ x, y, z }, tan, aspect) {
  let across = x / (tan * aspect), up = y / tan;
  if (z < 0) {
    const nx = across / -z, ny = up / -z, low = Math.abs(nx) > .55 ? -LOW : -TOP;
    if (Math.abs(nx) <= SIDE && ny <= TOP && ny >= low) return { x: nx, y: ny, out: false, turn: 0 };
  } else {
    // One looks round by turning, not over one's head: the further behind, the more it is left or right
    up *= 1 - .85 * z / (Math.hypot(x, y, z) || 1);
  }
  if (!across && !up) across = 1;
  const k = Math.min(SIDE / Math.abs(across), TOP / Math.abs(up)), nx = across * k, ny = Math.max(up * k, Math.abs(across * k) > .55 ? -LOW : -TOP);
  return { x: nx, y: ny, out: true, turn: Math.atan2(-up, across * aspect) };
}
