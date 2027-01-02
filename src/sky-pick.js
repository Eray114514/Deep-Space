// A destination chosen by looking at it: a star, a world, a port, or a place on the ground below.
// On foot, who stands and looks up at the night sky for a moment has the stars one can go to
// pointed out, and the one in the middle named; F keeps it. In the ship the same is under a
// held G (a short press sets out). What is in the sky and where the ground is, is for the game to say
// (main.js); here is which of it is meant, and how it is drawn.

export const PICK = {
  cone: .42,          // radians about the middle within which the others are pointed out: most of what is seen at once
  catch: .05,         // and within which one is meant: the eye does not have to be on it to a hair
  keep: .012,         // one that is meant stays so until another is nearer by this
  most: 14,
  still: .07,         // radians a second the look may wander while one only stands and looks
  dwell: .9,          // seconds of that, before anything is pointed out
  away: .5,           // a turn faster than this, for LEAVE seconds, and they go
  leave: .35,
  hold: .32,          // seconds the key is down before it is no short press
};

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

/**
 * things: [{ id, way: unit vector, wide?: half the angle it takes up, weight?: 0..1, what of it is worth pointing out }]
 * -> { chosen: id or null, shown: the nearest of them, the chosen first }
 */
export function inSight(things, look, chosen = null, { cone = PICK.cone, most = PICK.most } = {}) {
  let best = null, least = Infinity, kept = null; const near = [];
  for (const thing of things) {
    const off = Math.max(0, angle(thing.way, look) - (thing.wide ?? 0)); if (off > cone) continue;
    near.push({ thing, off }); if (thing.id === chosen && off < PICK.catch * 1.5) kept = off;
    // (of two in front of each other the one with a disc to it is meant)
    const rank = off - Math.min(.006, thing.wide ?? 0); if (off < PICK.catch && rank < least) { least = rank; best = thing.id; }
  }
  if (kept !== null && !(least < kept - PICK.keep)) best = chosen;
  near.sort((a, b) => (b.thing.id === best) - (a.thing.id === best) || a.off - b.off);
  return { chosen: best, shown: near.slice(0, most).map(({ thing }) => thing) };
}

/**
 * Whether anything is pointed out at all. On foot: `free` (nothing else is going on, and the sky is there to be
 * seen), the look at rest. Aboard: as long as the key is held.
 */
export class Pointing {
  constructor() { this.on = false; this.rest = this.fast = 0; this.chosen = null; }
  /** turned: radians the look went since the last call. held: the key. -> is anything to be shown? */
  update(dt, { free, turned = 0, held = false }) {
    if (held) { this.on = true; this.held = true; return true; }
    if (this.held) { this.held = false; this.stop(); return false; }
    if (!free) { this.stop(); return false; }
    const pace = turned / Math.max(dt, 1e-3);
    if (!this.on) { this.rest = pace < PICK.still ? this.rest + dt : 0; if (this.rest >= PICK.dwell) { this.on = true; this.fast = 0; } } else { this.fast = pace > PICK.away ? this.fast + dt : Math.max(0, this.fast - dt * .5); if (this.fast > PICK.leave) this.stop(); }
    return this.on;
  }
  stop() { this.on = false; this.rest = this.fast = 0; this.chosen = null; }
}

/**
 * Where a look from above comes down on a world: heights(dir) is the ground or the sea over the middle,
 * in metres, for a unit vector; from and way in the world's own frame. -> metres along it, or null.
 */
export function groundAlong(from, way, heights, highest) {
  const along = dot(from, way), d2 = dot(from, from), miss = d2 - along * along; if (miss > highest * highest) return null;
  const reach = Math.sqrt(highest * highest - miss), enter = Math.max(0, -along - reach), leave = -along + reach; if (leave <= 0) return null;
  const at = { x: 0, y: 0, z: 0 }, over = (t) => { const x = from.x + way.x * t, y = from.y + way.y * t, z = from.z + way.z * t, r = Math.hypot(x, y, z); at.x = x / r; at.y = y / r; at.z = z / r; return r - heights(at); };
  let t = enter, last = enter, step = 30;
  for (let i = 0; i < 90 && t <= leave; i++) {
    const h = over(t); if (h <= 0) { let a = last, b = t; if (i) for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (over(m) > 0) a = m; else b = m; } return b; }
    last = t; step = Math.max(30, h * .6, (t - enter) * .04); t += step;
  }
  return null;
}

/** The marks themselves: a point of light on each, in its own colour, and round the one that is meant a ring and its words. */
export class SkyPickView {
  constructor(host) {
    const root = this.root = document.createElement('div'); root.id = 'sky-pick'; root.setAttribute('aria-hidden', 'true');
    this.marks = Array.from({ length: PICK.most }, () => { const i = document.createElement('i'); i.hidden = true; root.append(i); return i; });
    this.words = document.createElement('div'); this.words.append(this.name = document.createElement('span'), this.note = document.createElement('small'), this.act = document.createElement('small')); root.append(this.words); host.append(root);
  }
  /** marks: [{ x, y, colour, chosen }] in pixels; words: { x, y, name, note, act } or null. */
  draw(on, marks = [], words = null) {
    this.root.classList.toggle('is-on', on);
    this.marks.forEach((mark, k) => {
      const at = on && marks[k]; mark.hidden = !at; if (!at) return;
      mark.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`; mark.style.setProperty('--star', at.colour); mark.classList.toggle('is-meant', !!at.chosen);
    });
    this.words.classList.toggle('is-on', on && !!words); if (!words) return;
    this.words.style.transform = `translate(${words.x.toFixed(1)}px, ${words.y.toFixed(1)}px)`; this.words.classList.toggle('is-left', words.x > innerWidth * .74);
    for (const part of ['name', 'note', 'act']) if (this[part].textContent !== words[part]) this[part].textContent = words[part];
  }
}
