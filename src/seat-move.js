import { MathUtils } from 'three';

// How somebody gets out of the pilot's chair, and into it: the chair goes back on its rails
// and round to face the cabin, and then the pilot gets up out of it. Told once, for what is
// seen (ship-view.js), the chair itself (effects.js) and the body (surface-gameplay.js).

const { clamp, lerp, smoothstep } = MathUtils;
const smootherstep01 = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** The end of each part, as a share of the whole; sitting down it is gone through backwards, from wherever one stood. */
export const SEAT_PHASE = { slide: .24, turn: .56, rise: .80 };
export const SEAT_SLIDE = .48;
// seconds: the chair back, and round; up out of it, and down into it
const TIME = { slide: 1.0, turn: 1.35, up: 1.70, down: 1.85 };
const part = (phase, a, b) => clamp((phase - a) / (b - a), 0, 1);

export const seatSlideAt = (phase) => smootherstep01(part(phase, 0, SEAT_PHASE.slide));
export const seatTurnAt = (phase) => smootherstep01(part(phase, SEAT_PHASE.slide, SEAT_PHASE.turn));
/** How far through getting up, in time and not eased: 0 sitting, 1 on the feet. */
export const seatRiseAt = (phase) => part(phase, SEAT_PHASE.turn, SEAT_PHASE.rise);
/** How far off one still is, on the way to sit down. */
export const seatClearAt = (phase) => part(phase, SEAT_PHASE.rise, 1);
/** From here on whoever wants to walk does: the feet carry the weight already. */
export const SEAT_FREE = .72;

/** What of the whole goes by in a second. `reach`: how long the way to the chair takes. */
export function seatPace(phase, leaving, reach = 1) {
  const { slide, turn, rise } = SEAT_PHASE, at = leaving ? phase + 1e-6 : phase - 1e-6;
  if (at < slide) return slide / TIME.slide;
  if (at < turn) return (turn - slide) / TIME.turn;
  if (at < rise) return (rise - turn) / (leaving ? TIME.up : TIME.down);
  return (1 - rise) / reach;
}
/** How long it takes to come up to the chair and turn one's back on it. */
export const seatReach = (far, turn) => clamp(Math.max(far / 1.15, Math.abs(turn) / 2.3) + .15, .5, 1.9);

/** Through `keys` ([when, ...values]) without a corner, and at rest at both ends. */
function along(keys, t, out) {
  let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
  const a = keys[k], b = keys[k + 1], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), last = keys.length - 1;
  const slope = (i, c) => {
    if (i === 0 || i === last) return 0;
    const l = (keys[i][c] - keys[i - 1][c]) / (keys[i][0] - keys[i - 1][0]), r = (keys[i + 1][c] - keys[i][c]) / (keys[i + 1][0] - keys[i][0]);
    return l * r <= 0 ? 0 : 2 * l * r / (l + r);       // never past what it goes through
  };
  for (let c = 1; c < a.length; c++) {
    const m0 = slope(k, c) * h, m1 = slope(k + 1, c) * h, u2 = u * u, u3 = u2 * u;
    out[c - 1] = (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * m1;
  }
  return out;
}

// The eye: ahead of the column the chair turns on, over the deck, and how far the head is bent.
// Back in the chair, a look at both hands on the arms of it, the weight over the feet, and up.
const EYE = [[0, .035, 1.43, -.70], [.14, .09, 1.42, -1.045], [.34, .33, 1.36, -1.03], [.56, .69, 1.36, -.62], [.72, .76, 1.55, -.32], [.88, .70, 1.682, -.11], [1, .66, 1.70, -.04]];
// The hips: on the cushion till the weight is over the feet
const HIPS = [[0, .10, .625], [.38, .14, .622], [.50, .20, .655], [.62, .285, .77], [.74, .345, .88], [.88, .37, .94], [1, .375, .95]];
export const seatEye = (rise, out) => along(EYE, rise, out);
export const seatHips = (rise, out) => along(HIPS, rise, out);

const _k = [0, 0, 0];
/**
 * Where the eye is for a phase: { ahead, up, pitch } from the column, `ahead` and `up` those
 * it has at the controls. Sat down hard on, the cushion gives a little.
 */
export function seatedEye(phase, ahead, up, leaving, out) {
  const rise = seatRiseAt(phase), slide = seatSlideAt(phase), turn = part(phase, SEAT_PHASE.slide, SEAT_PHASE.turn);
  // off the controls and back against the rest, before the chair is all the way round
  const back = smootherstep01(clamp(slide * .55 + turn * .75, 0, 1)), nod = smoothstep(turn, .52, 1);
  seatEye(rise, _k);
  out.ahead = lerp(ahead, _k[0], back); out.up = lerp(up, _k[1], back); out.pitch = lerp(-.05 * back, _k[2], nod);
  if (!leaving && phase < SEAT_PHASE.turn) { const since = (SEAT_PHASE.turn - phase) / (SEAT_PHASE.turn - SEAT_PHASE.slide) * TIME.turn / .09; out.up -= .024 * since * Math.exp(1 - since); }
  return out;
}
