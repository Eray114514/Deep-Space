// Turning on where the mouse can go no farther.
//
// A locked mouse has no end: that is how one turns round and round. Three things leave it with one,
// and then no view, on foot, at a wheel or in the ship, comes all the way about:
//   - a controller is or was in use, and the lock is only said to be there (gamepad.js);
//   - the browser does not give the lock at all;
//   - it does, but what the mouse reports is a place on a screen: a remote desktop, a virtual machine, a tablet.
// In the first two the cursor is seen to stand at the edge of the window. In the third it is not seen, but how
// far it has gone in all comes to the very same figure again and again and never beyond it (Wall). In each the
// view goes on turning for as long as the cursor is held there.
//
// The listeners are added as this module loads, ahead of those that stop a move on its way (input-remap.js).

const SAME = 1.5, AWAY = 120;          // pixels: two ends that are one, and how far back one has been between two arrivals
const ARRIVALS = 4, AGAIN = 2;         // at one end before it counts as a wall, and when there has been one before
const EDGE = 3, RATE = 700, EASE = .3; // pixels from the edge of the window; pixels of the mouse a second; seconds to come up to that

/** One axis of a mouse that tells how far it moved: is there an end to it, and does it stand there? */
export class Wall {
  constructor() { this.found = false; this.clear(); }
  /** It has been somewhere else meanwhile, unseen. */
  clear() { this.at = 0; this.ends = [this.#end(-1), this.#end(1)]; }
  #end(way) { return { way, far: null, times: 0, away: true }; }
  /** By so much. True when that has shown a wall for the first time. */
  add(by) {
    this.at += by; let first = false;
    for (const end of this.ends) {
      const on = end.far === null ? 0 : (this.at - end.far) * end.way;
      if (end.far === null || on > SAME) { end.far = this.at; end.times = 1; end.away = false; } else if (on < -AWAY) end.away = true;
      else if (on >= -SAME && end.away) { end.away = false; if (++end.times >= ARRIVALS && !this.found) this.found = first = true; }
    }
    return first;
  }
  /** -1 or 1 while it stands at a wall, or 0. */
  get side() { if (!this.found) return 0; for (const { way, far, times } of this.ends) if (times >= AGAIN && Math.abs(this.at - far) <= SAME) return way; return 0; }
}

/** At which edge of a window so wide a cursor stands: -1, 1 or 0. gone: it has left the window. */
export const edgeAt = (x, wide, gone = false) => (x <= EDGE || gone && x < wide * .1 ? -1 : x >= wide - 1 - EDGE || gone && x > wide * .9 ? 1 : 0);

const walls = [new Wall(), new Wall()], cursor = { x: NaN, y: NaN, gone: false };
let own = null, plain = false, running = false, then = 0, held = 0;

function sides() {
  if (own.loose()) return Number.isFinite(cursor.x) ? [edgeAt(cursor.x, innerWidth, cursor.gone), edgeAt(cursor.y, innerHeight, cursor.gone)] : [0, 0];
  return own.held() && plain ? walls.map(({ side }) => side) : [0, 0];
}
function frame(now) {
  const dt = Math.min(.05, (now - then) / 1000), [x, y] = sides(); then = now;
  if (!x && !y || !document.hasFocus()) { running = false; held = 0; return; }
  held += dt; const by = RATE * dt * Math.min(1, held / EASE); own.turn(x * by, y * by); requestAnimationFrame(frame);
}
const wake = () => { if (running || !sides().some(Boolean)) return; running = true; held = 0; then = performance.now(); requestAnimationFrame(frame); };

function moved(e) {
  if (!own || !e.isTrusted) return; cursor.x = e.clientX; cursor.y = e.clientY; cursor.gone = false;
  if (own.held()) {
    const first = [walls[0].add(e.movementX || 0), walls[1].add(e.movementY || 0)].some(Boolean);
    // (read as the system has it, the browser keeps putting the cursor back from the edge: that may be all it needs)
    if (first && !plain) { plain = true; if (own.readPlain()) for (const wall of walls) { wall.found = false; wall.clear(); } }
  }
  wake();
}

/** own: loose() the page has the lock and the browser does not; held() the browser has it; readPlain() no raw movement any more, false if it was not raw; turn(dx, dy) */
export function installMouseEdge(given) { own = given; }

if (typeof window !== 'undefined') {
  window.addEventListener('mousemove', moved, true);
  document.addEventListener('mouseleave', (e) => { if (!own || !e.isTrusted) return; cursor.x = e.clientX; cursor.y = e.clientY; cursor.gone = true; wake(); });
  document.addEventListener('pointerlockchange', (e) => { if (e.isTrusted) for (const wall of walls) wall.clear(); }, true);
}
