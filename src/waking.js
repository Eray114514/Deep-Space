// Waking: eyes that open by themselves, and close again, before they stay open. This is the
// course of it, for whoever wakes anywhere; the picture is src/webgpu/post/eyes-pass.js.
//
//   waking.shut();            asleep: nothing is seen
//   waking.begin('deep');     and now awake, out of a deep sleep or ('light') a short one
//   waking.update(dt);        every frame; `on` while there is anything left of it
const smooth = (x) => x * x * (3 - 2 * x), ease = (x) => x * x * x * (x * (6 * x - 15) + 10);

// [second, value]; from one to the next it goes gently. Lids: 0 shut, 1 as far open as a face
// allows, past that they are out of sight. They go down faster than they come up.
const COURSES = {
  deep: {
    lids: [[0, 0], [.7, 0], [1.5, .15], [1.75, .11], [2.1, 0], [2.75, 0], [3.7, .42], [4.3, .33], [4.55, 0], [4.72, 0], [5.55, .72], [6.5, .78], [6.66, 0], [6.74, 0], [7.15, .95], [9.2, 1.35]],
    blur: [[0, 1], [2.1, 1], [3.9, .74], [4.6, .56], [5.7, .40], [6.66, .30], [7.3, .15], [9.2, 0]],
    twice: [[0, 1], [2.75, 1], [4.3, .62], [5.6, .48], [6.7, .20], [8.1, 0]],
    light: [[0, 1.5], [1.5, 2.1], [2.75, 1.9], [4.3, 1.35], [5.6, 1.28], [7.2, 1.06], [9.2, 1]],
    hears: [[0, 0], [.8, .05], [2.6, .30], [3.7, .55], [5.6, .9], [7.2, 1]],
  },
  light: {
    lids: [[0, 0], [.25, 0], [1.05, .58], [1.5, .52], [1.68, 0], [1.76, 0], [2.3, .95], [3.6, 1.35]],
    blur: [[0, .8], [1.05, .55], [1.7, .34], [2.4, .15], [3.6, 0]],
    twice: [[0, .6], [1.05, .45], [1.7, .2], [2.6, 0]],
    light: [[0, 1.5], [1.05, 1.4], [1.8, 1.15], [3.6, 1]],
    hears: [[0, .2], [1.4, 1]],
  },
};

const at = (keys, t, curve) => {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) { const [a, v] = keys[i - 1], [b, w] = keys[i]; return v + (w - v) * curve((t - a) / (b - a)); }
  return keys.at(-1)[1];
};

export class Waking {
  constructor() { this.course = null; this.t = 0; this.on = false; this.lids = 1.35; this.blur = this.twice = 0; this.light = this.hears = 1; }

  /** Seconds that a waking of this kind takes. */
  static seconds(kind = 'deep') { return COURSES[kind].lids.at(-1)[0]; }

  shut(kind = 'deep') { this.course = COURSES[kind]; this.t = 0; this.going = false; this.on = true; this.#set(); }
  begin(kind = 'deep') { this.shut(kind); this.going = true; }
  /** At once, as if it had been long ago. */
  end() { this.course = null; this.on = this.going = false; this.lids = 1.35; this.blur = this.twice = 0; this.light = this.hears = 1; }
  /** The eyes are open and stay so, whatever is not clear yet. */
  get open() { return !this.on || this.going && this.lids > .7 && this.t > this.course.lids.at(-3)[0]; }

  update(dt) { if (!this.on) return; if (this.going) this.t += dt; if (this.t >= this.course.lids.at(-1)[0]) this.end(); else this.#set(); }
  #set() {
    const { course: c, t } = this; this.lids = at(c.lids, t, smooth); this.blur = at(c.blur, t, ease); this.twice = at(c.twice, t, ease); this.light = at(c.light, t, smooth); this.hears = at(c.hears, t, smooth);
  }
}
