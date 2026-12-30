// How a loaded forty-metre hull comes down, takes the ground and leaves it.
//
// Every manoeuvre is integrated once, before it is flown, at a fixed step, into
// a track of samples. The same start always gives the same track, its length is
// known before the first frame, and what must hold at the end (the hull exactly
// on its pad, no part of it under a hill) is put right on the samples instead
// of by a push in mid-flight.
//
// No three.js here: the curves can be drawn and tested in Node.
//
// Frame: the level pad. x starboard, y up, z aft of the parked heading, origin
// where the hull's own origin rests. Yaw turns the nose to port, pitch lifts
// the nose, roll lifts the starboard side (the signs of rotations about y, x, z).

export const G0 = 9.81;
export const STEP = 1 / 120;

// One sample: position, attitude, how far the hull has leant from level into
// the slope of the pad, travel of the three struts from where they rest
// (positive shortens the leg), lift as a share of the weight, main drive.
export const X = 0, Y = 1, Z = 2, YAW = 3, PITCH = 4, ROLL = 5, LEAN = 6,
  STRUT = 7, LIFT = 10, DRIVE = 11, STRIDE = 12;

const DEG = Math.PI / 180;
// Nose, starboard and port shoes, [x, z] (GEAR_PADS in ship-landing.js).
const GEAR = [[0, -7.6], [6.15, 9.7], [-6.15, 9.7]];
// Centre of mass and radii of gyration. The mains carry two thirds.
const CG_Z = 3.6, PITCH_R2 = 9.4 ** 2, ROLL_R2 = 5.6 ** 2;
const LOAD = [(9.7 - CG_Z) / 17.3, (CG_Z + 7.6) / 34.6, (CG_Z + 7.6) / 34.6];
// How far the weight at 1 g closes a strut: the leg hangs this much longer in flight.
const SAG = [0.23, 0.29, 0.29];
// Tilting by atan(a / TILT) gives the acceleration a: lift nozzles and trim
// jets carry the rest, so 0.8 g asks for fourteen degrees and not for forty.
const TILT = 3.2 * G0;
// How far ahead of the attitude the pilot thinks (s), and how fast the stick moves.
const LEAD = 0.68, SLEW = 15 * DEG, TILT_MAX = Math.tan(14.5 * DEG);

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smoother = (x) => { const t = clamp(x, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

// The last metres go by at a walking pace and the ground is felt for in the last
// half metre; above that the ship drops and is caught late, as hard as a loaded
// hull is caught (m/s2).
const FEEL = 0.45, SLOW = 1.3, CATCH = 7.6, TOUCH = 0.95, WALK = 1.7;
// With the hull's origin this far over the pad all three legs hang free.
const CLEAR = 2.2;
// Skimming the ground it may be on its way up over a rise. Close to it the ship stops that
// as hard as it does in flight (flight-terrain-follow.js), m/s², instead of sailing on up.
const HOLD_DOWN = 32;
// Down among trees no faster than this, and slower for one that is among them already.
const WADE = 8, WADE_LOW = 4.5;

/** Sink rate the pilot holds at a height: quick high up, a walking pace at the end. */
export function sinkRate(h, haste = 1) {
  if (h <= 0) return TOUCH;
  if (h < FEEL) return TOUCH + (WALK - TOUCH) * h / FEEL;
  if (h < SLOW) return WALK + 0.45 * (h - FEEL);
  return Math.min(60, Math.sqrt((WALK + 0.45 * (SLOW - FEEL)) ** 2 + 2 * CATCH * haste * (h - SLOW)));
}
// How hard that has to be slowed on the way (m/s2).
const easing = (h, haste) => (h <= 0 ? 0 : h < FEEL ? (WALK - TOUCH) / FEEL * sinkRate(h) : h < SLOW ? 0.45 * sinkRate(h) : CATCH * haste);

// Seconds before a braking hull has its nose up and really slows.
const REACT = 1.4;

// Braking a pilot asks for at a speed: hard while fast, easing off so that the
// nose is already coming down as the hull stops. `peak` is the hardest.
const firm = (v, peak) => mix(Math.min(0.76 * G0, peak), peak, smooth(8, 46, v));
function braking(v, peak) {
  const a = firm(v, peak), soft = 1.5 * v;
  return a * soft / Math.pow(a ** 4 + soft ** 4, 0.25);
}
const peakFor = (v) => clamp(v / 7.5, 0.76 * G0, 3 * G0);
// Distance covered while slowing from each speed, BIN metres per second apart.
const BIN = 0.5;
function brakingTable(top, peak) {
  const n = Math.ceil(top / BIN) + 2, far = new Float32Array(n);
  for (let i = 1; i < n; i++) { const v = (i - 0.5) * BIN; far[i] = far[i - 1] + v * BIN / braking(v, peak); }
  return far;
}
function speedFor(far, r) {
  let a = 0, b = far.length - 1;
  if (r >= far[b]) return b * BIN;
  while (b - a > 1) { const m = (a + b) >> 1; if (far[m] > r) b = m; else a = m; }
  return (a + (r - far[a]) / (far[b] - far[a])) * BIN;
}

/**
 * Room a hull at `speed` needs to stop: about three quarters of a g, and more
 * only when it comes in so fast that this would carry it out of sight.
 */
export function stoppingDistance(speed) {
  return speed < 4 ? 0 : speed * REACT + brakingTable(speed, peakFor(speed)).at(-2);
}

// A landing out of flight brakes harder the faster it comes in, and still only half as hard as
// the pilot's own brake (flight-drive.js). The push builds up over ONSET seconds.
const landingPeak = (v) => (0.9 + v / 115) * G0, ONSET = 0.7;
const easy = (v, peak) => { const soft = 1.6 * v; return peak * soft / Math.pow(peak ** 4 + soft ** 4, 0.25); };
function brakeRun(speed, peak) {
  const far = [0], fast = [speed];
  for (let v = speed, s = 0, i = 1; v > 0.02 && i < 40 / STEP; i++) {
    v = Math.max(0, v - easy(v, peak) * smoother(i * STEP / ONSET) * STEP); s += v * STEP;
    far.push(s); fast.push(v);
  }
  return { far, fast, peak, length: far.at(-1) };
}
/** Metres a ship at `speed` flies on before it stands, braking for a landing; `hard` times as hard. */
export const landingRun = (speed, hard = 1) => (speed > 0.02 ? brakeRun(speed, landingPeak(speed) * hard).length : 0);
/** How much harder than usual it may brake for a place that is a little near. */
export const HARDEST = 1.4;
// What moves it over to a place beside its way (m/s2).
const SHIFT = 2.6;

/**
 * The way over the ground to the pad at the origin, known before it is flown: straight on along
 * the velocity it has, slowing all the time, so that it stands abreast of the pad, and over to it
 * meanwhile. It never runs past and comes back. Only for a pad that lies behind where it can stop
 * it comes to a stand first (`stands`, seconds) and then goes there.
 * Returns at(t, out) => [x, z, vx, vz, ax, az].
 */
function wayTo(x, z, vx, vz) {
  const speed = Math.hypot(vx, vz), ex = speed > 0.02 ? vx / speed : 0, ez = speed > 0.02 ? vz / speed : 0, ahead = -(x * ex + z * ez);
  const usual = landingPeak(speed);
  let run = brakeRun(speed, usual);
  if (speed > 0.02 && Math.abs(run.length - ahead) > 0.01) {
    let soft = 0.6, hard = HARDEST;
    for (let i = 0; i < 14; i++) { const k = (soft + hard) / 2; run = brakeRun(speed, usual * k); if (run.length > ahead) soft = k; else hard = k; }
  }
  const { far, fast, length } = run, cx = -x - ex * length, cz = -z - ez * length, over = Math.hypot(cx, cz);
  const stands = -(cx * ex + cz * ez) > 3 ? fast.findIndex((v) => v < 1.5) * STEP : 0, takes = Math.max(1.6, Math.sqrt(5.77 * over / SHIFT));
  const at = (t, out) => {
    const s = clamp(t / STEP, 0, far.length - 1), i = Math.min(far.length - 2, Math.floor(s)), f = s - i;
    const gone = far.length > 1 ? mix(far[i], far[i + 1], f) : 0, v = far.length > 1 ? mix(fast[i], fast[i + 1], f) : 0, slow = far.length > 1 && s < far.length - 1 ? (fast[i + 1] - fast[i]) / STEP : 0;
    const k = clamp((t - stands) / takes, 0, 1), p = smoother(k), dp = 30 * (k * (1 - k)) ** 2 / takes, ddp = 60 * k * (1 - k) * (1 - 2 * k) / takes ** 2;
    out[0] = x + ex * gone + cx * p; out[1] = z + ez * gone + cz * p;
    out[2] = ex * v + cx * dp; out[3] = ez * v + cz * dp;
    out[4] = ex * slow + cx * ddp; out[5] = ez * slow + cz * ddp;
    return out;
  };
  return { at, stands, peak: run.peak };
}

// Slow wander of the attitude: a hull on lift jets is never quite still.
function wander(t, seed) {
  const a = seed * 6.2831853;
  return [
    0.55 * Math.sin(1.32 * t + a) + 0.30 * Math.sin(2.23 * t + 2.1 * a) + 0.12 * Math.sin(3.61 * t + 3.7 * a),
    0.62 * Math.sin(1.13 * t + 1.7 * a) + 0.34 * Math.sin(1.97 * t + 0.6 * a) + 0.12 * Math.sin(3.17 * t + 4.3 * a),
  ];
}

// Where that leaves the hull, metres to starboard and aft: the same swings, twice integrated.
function sway(t, seed) {
  const a = seed * 6.2831853, k = -0.7 * TILT * DEG;
  return [
    -k * (0.62 / 1.13 ** 2 * Math.sin(1.13 * t + 1.7 * a) + 0.34 / 1.97 ** 2 * Math.sin(1.97 * t + 0.6 * a)),
    k * (0.55 / 1.32 ** 2 * Math.sin(1.32 * t + a) + 0.30 / 2.23 ** 2 * Math.sin(2.23 * t + 2.1 * a)),
  ];
}

function makeTrack(samples, extra) {
  const data = Float32Array.from(samples), count = data.length / STRIDE;
  return { data, count, duration: (count - 1) * STEP, ...extra };
}

/** The track at `t` seconds, blended between its samples, into `out`. */
export function sampleTrack(track, t, out = new Float32Array(STRIDE)) {
  const s = clamp(t / STEP, 0, track.count - 1), i = Math.min(track.count - 2, Math.floor(s)), f = s - i;
  const a = Math.max(0, i) * STRIDE, b = a + STRIDE, d = track.data;
  for (let k = 0; k < STRIDE; k++) out[k] = d[a + k] + (d[b + k] - d[a + k]) * f;
  return out;
}

/**
 * Play a track faster than it was flown: from its own pace at the start, where
 * it takes over a moving ship, up to `rate`, and gently again at the ground. With `still`
 * only what is slower than about that many metres per second over the ground is hurried:
 * a ship told to land must not seem to dash off first.
 * Returns { duration, touchdown, at(wall seconds) => track seconds }.
 */
export function paceTrack(track, rate = 1, { easeIn = 1.2, last = 1, still = 0 } = {}) {
  const dt = 1 / 60, n = Math.ceil(track.duration / dt) + 1, clock = new Float32Array(n);
  const td = track.touchdown || track.duration;
  for (let i = 1; i < n; i++) {
    const t = (i - 0.5) * dt, r = mix(mix(1, still ? 1 + (rate - 1) / (1 + (overGround(track, t) / still) ** 2) : rate, easeIn > 0 ? smooth(0, easeIn, t) : 1), last, smooth(td - 2.4, td - 0.6, t));
    clock[i] = clock[i - 1] + dt / r;
  }
  const at = (wall) => {
    if (wall >= clock[n - 1]) return track.duration;
    let a = 0, b = n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (clock[m] > wall) b = m; else a = m; }
    return Math.min(track.duration, (a + (Math.max(0, wall) - clock[a]) / Math.max(1e-6, clock[b] - clock[a])) * dt);
  };
  const wallOf = (t) => { const s = clamp(t / dt, 0, n - 1), i = Math.min(n - 2, Math.floor(s)); return mix(clock[i], clock[i + 1], s - i); };
  return { duration: wallOf(track.duration), touchdown: wallOf(td), at, wallOf };
}

const overGround = (track, t) => Math.hypot(trackVelocity(track, t, seenSpeed)[0], seenSpeed[2]), seenSpeed = [0, 0, 0];

/** Velocity of the hull at `t`, metres per second, into `out` as [x, y, z]. */
export function trackVelocity(track, t, out = [0, 0, 0]) {
  const i = clamp(Math.round(t / STEP), 1, track.count - 2) * STRIDE, d = track.data;
  for (let k = 0; k < 3; k++) out[k] = (d[i + STRIDE + k] - d[i - STRIDE + k]) / (2 * STEP);
  return out;
}

/**
 * Braking, hover, descent and touchdown.
 *
 * `start` carries position, velocity and attitude in the pad frame. The attitude is only
 * levelled: a pilot who hangs there nose down to see the place is not thrown forward by it.
 * `slope` is
 * the pad's own tilt [pitch, roll]. Afloat, the struts give way to the water
 * the hull displaces; with `hover` it stops in the air at the pad. `over` is
 * what it keeps above on the way, the crowns: a height, or one for each distance
 * from the pad. `curve`: it comes in from afar down one line, a little steeper
 * all the way and never in a hurry, instead of dropping onto the place from above.
 * `wood`: how high the crowns round the pad are; from a little over them it
 * goes down slowly, while its jets blow the hole it will stand in.
 */
export function flyDescent({ start, slope = [0, 0], gravity = G0, afloat = false, hover = false, seed = 0.37, settle = 2.5, over = 0, wood = 0, curve = false }) {
  const g = clamp(gravity, 1.3, 24), dt = STEP, samples = [];
  let { x, y, z, vx = 0, vy = 0, vz = 0, yaw = 0, pitch = 0, roll = 0 } = start;
  const v0 = Math.hypot(vx, vz), r0 = Math.hypot(x, z);
  // Down the curve it is steered all the way. Out of flight the way over the ground is laid down first.
  const way = curve ? null : wayTo(x, z, vx, vz), spot = [0, 0, 0, 0, 0, 0], peak = way ? way.peak : peakFor(v0);
  const far = way ? null : brakingTable(Math.max(v0 * 1.25, 12), peak);
  // Nor does it fall faster than the lift can still catch: the legs are springs, and
  // a hull driven into them is thrown back into the sky.
  if (!hover) vy = Math.max(vy, -0.6 - Math.sqrt(2 * 0.6 * G0 * Math.max(0, y - 2.4)));
  if (curve) vy = -0.6 * (y - 3) / Math.max(r0, 1) * Math.hypot(vx, vz);
  // From high up there is a long way to go: fall and brake harder, still by lift alone.
  const haste = 1 + 0.65 * smooth(90, 380, y), fall = clamp(0.92 * g, 0.6 * G0, 0.68 * G0) * haste;
  // Already below the glide path it comes in level instead of climbing to meet it: from close over
  // the ground, just high enough for its legs. Crowns on the way still get their height.
  const shelf = Math.max(clamp(y + 0.5, 4, 8), y * 0.85), overWood = Math.max(8, y * 0.85), tops = typeof over === 'function' ? over : () => over, drop = curve ? (y - 3) / Math.max(r0, 1) : 0;
  // (out of the crowns there is further to go)
  const gently = hover || tops(24) > 10 ? 0.55 : 0.34;
  // The attitude the hull is taken over with is shown as it is and levels out: what is left of it
  // neither pushes nor is hidden by the nozzles.
  const pitch0 = way ? pitch : 0, roll0 = way ? roll : 0, TAKEN = 2.3, levels = clamp(1.4 + Math.max(Math.abs(pitch0), Math.abs(roll0)) / (30 * DEG), 1.8, 3.8), yaw0 = yaw;
  if (way) pitch = roll = 0;
  let gone = 0, go = 1;
  let wx = 0, wy = 0, wz = 0, lift = 1, lean = 0, touch = -1, settled = 0, held = 0, gx0 = 0, gz0 = 0, cp = pitch, cr = roll;
  // Springs in units of the hull's own mass. A heavier world stiffens them so
  // that the legs never bottom out standing still.
  const stiff = LOAD.map((w, i) => w * Math.max(0.5 * G0, g / 1.25) / SAG[i]);
  const sag = LOAD.map((w, i) => w * g / stiff[i]);
  const damp = stiff.map((k, i) => 2 * 0.30 * Math.sqrt(k * LOAD[i]));
  const strut = [-sag[0], -sag[1], -sag[2]], rate = [0, 0, 0];
  const DRAFT = 0.95, buoy = g / DRAFT;
  // On the way up a slope it may start lower than the pad. The ground there is not yet
  // under its shoes: it has to come over the pad before it can stand on it.
  let clear = afloat || hover || y > CLEAR;
  // Uphill legs meet the ground first: the hull hangs back towards level.
  const flare = hover ? 0 : 3.2 * DEG + clamp(-0.25 * slope[0], -2 * DEG, 2 * DEG), hang = clamp(-0.25 * slope[1], -2.2 * DEG, 2.2 * DEG);

  for (let n = 0; n < 60 / dt; n++) {
    const t = n * dt, down = touch >= 0 && !hover, x0 = x, z0 = z;
    if (way && !down) {
      [x, z, vx, vz] = way.at(gone, spot); vx *= go; vz *= go;
      const still = (1 - smooth(12, 45, Math.hypot(vx, vz))) * smoother(t / 3), [sx, sz] = sway(t, seed), c = Math.cos(yaw), s = Math.sin(yaw);
      x += (c * sx + s * sz) * still; z += (c * sz - s * sx) * still;
    }
    const speed = Math.hypot(vx, vz);
    // The attitude lags the stick, so the pilot flies the hull as it will be
    // once the tilt now building has done its work.
    const jp0 = TILT * wx, jr0 = -TILT * wz, C = Math.cos(yaw), N = Math.sin(yaw);   // how fast the push itself changes
    const jx = C * jr0 + N * jp0, jz = -N * jr0 + C * jp0;
    if (way) way.at(gone + go * LEAD, spot);
    const qx = way ? spot[0] : x + LEAD * (vx + LEAD * (gx0 / 2 + LEAD * jx / 6)), qz = way ? spot[1] : z + LEAD * (vz + LEAD * (gz0 / 2 + LEAD * jz / 6));
    const ux = vx + LEAD * (gx0 + LEAD * jx / 2), uz = vz + LEAD * (gz0 + LEAD * jz / 2), r = Math.hypot(qx, qz);
    // Close to the ground the nozzles turn and the hull need not: what is seen of
    // a tilt shrinks, what it does stays. On the ground the hull is what it is.
    const low = smooth(8, 2.5, y), trimP = flare * low, trimR = hang * low, taken = smoother(t / TAKEN), swivel = down ? 1 : 1 + 1.8 * smooth(14, 3.5, y) * (hover ? 1 : taken);
    const held0 = touch >= 0 ? 0 : 1 - smoother(t / levels);
    const nose = trimP + (pitch - trimP) / swivel + pitch0 * held0, bank = trimR + (roll - trimR) / swivel + roll0 * held0;
    samples.push(x, y, z, yaw, nose, bank, lean, strut[0], strut[1], strut[2], Math.max(0, lift), 0);
    if (touch >= 0 && t - touch >= settle) break;
    if (hover && touch < 0 && t > 1 && Math.abs(y) < 0.25 && Math.abs(vy) < 0.5 && r < 0.6 && speed < 0.6) touch = t;

    // Horizontal: the speed that can still be taken off in the distance left.
    // (from below it stays out by the edge of the pad until it is high enough)
    clear ||= y > CLEAR;
    const away = clear ? r : Math.max(0, r - 14 * (1 - smooth(-2, CLEAR, way ? y + LEAD * Math.max(0, vy) : y)));
    let ax, az, slow, turn;
    if (way) {
      ax = spot[4] * go * go; az = spot[5] * go * go; slow = Math.hypot(ax, az);
      const pass = clear || t > 20 ? 1 : smooth(0, 14, away);
      go += clamp(pass - go, -9 / Math.max(speed, 7.5) * dt, 0.8 * dt); gone += go * dt;
      // The heading stays the pilot's. What the pad asks for is turned on the way down.
      turn = t < way.stands ? yaw0 : 0;
    } else {
      const want = speedFor(far, away) * (away < 1 ? Math.sqrt(away) : 1);
      slow = braking(want, peak);
      const ex = r > 1e-4 ? -qx / r : 0, ez = r > 1e-4 ? -qz / r : 0, closing = ux * ex + uz * ez;
      const ff = -slow * clamp(closing / Math.max(want, 0.5), 0, 1.2);
      ax = 1.25 * (want * ex - ux) + ff * ex; az = 1.25 * (want * ez - uz) + ff * ez;
      const most = Math.max(firm(speed, peak) * 1.15, 0.3 * G0), a = Math.hypot(ax, az);
      if (a > most) { ax *= most / a; az *= most / a; }
      // The nose looks where the hull is going until it is slow enough to turn.
      const along = smooth(16, 46, speed) * smooth(20, 110, r), course = speed > 2 ? Math.atan2(-vx, -vz) : 0;
      turn = along > 0 ? wrap(course) * along : 0;
    }
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // World to hull axes, then the tilt that would push that way.
    const bx = c * ax - s * az, bz = s * ax + c * az, w = wander(t, seed);
    const still = (1 - smooth(12, 45, speed)) * (1.35 - 0.6 * smooth(4.5, 1.5, y)), tilt = Math.max(TILT, (way ? peak : firm(speed, peak)) * 1.08 / TILT_MAX); // past fourteen degrees reverse thrust does the rest
    const fade = down ? Math.exp(-(t - touch) * 3) : 1;
    const wantP = Math.atan(bz / tilt) + trimP + w[0] * DEG * still, wantR = -Math.atan(bx / tilt) + trimR + w[1] * DEG * still;
    // Nobody slams forty metres of ship about: the stick moves at a rate too.
    cp += clamp(wantP - cp, -SLEW * dt, SLEW * dt); cr += clamp(wantR - cr, -SLEW * dt, SLEW * dt);

    let my = 0, mp = 0, mr = 0, load = 0;
    if (afloat) {
      const deep = DRAFT - y;
      if (deep > 0) {
        load = Math.min(1, deep / DRAFT);
        my = Math.max(0, buoy * Math.min(deep, 2.2) - 2 * 0.20 * Math.sqrt(buoy) * vy);
        // A long hull rides level: bow and stern push back as they go under.
        mp = (-7.6 * pitch - 2 * 0.24 * 2.75 * wx) * load;
        mr = (-9.0 * roll - 2 * 0.20 * 3.0 * wz) * load;
      }
    } else if (lean > 0.98 && !hover && clear) {
      for (let i = 0; i < 3; i++) {
        const [gx, gz] = GEAR[i], d = y - gz * nose + gx * bank, v = vy - (gz * wx - gx * wz) / swivel, close = sag[i] - d;
        if (close <= 0) { strut[i] += (-sag[i] - strut[i]) * Math.min(1, dt * 14); rate[i] = 0; continue; }
        load = Math.max(load, 1);
        strut[i] = -d; rate[i] = -v;
        // The gas spring stiffens near the end of the stroke.
        const f = Math.max(0, stiff[i] * close * (1 + 2.2 * Math.max(0, close - sag[i]) / 0.2) - damp[i] * v * (v < 0 ? 1 : 2.3));
        my += f; mp -= f * (gz - CG_Z) / PITCH_R2; mr += f * gx / ROLL_R2;
      }
    }
    if (load > 0 && touch < 0) { if (way) { vx = (x - x0) / dt; vz = (z - z0) / dt; } touch = t; pitch = nose; roll = bank; wx /= swivel; wz /= swivel; }

    // Lift: hold the sink rate for this height, keep above the glide until over
    // the pad, and let go of the weight once the ground has it.
    // The first shoe to meet the ground is the lowest one, as the hull is held.
    const held3 = smooth(1.6, 0.7, y), nose3 = mix(flare, nose, held3), wing3 = bank * held3;
    const foot = afloat || hover ? 0 : Math.max(sag[0] + GEAR[0][1] * nose3, sag[1] + GEAR[1][1] * nose3 + GEAR[1][0] * Math.abs(wing3));
    const near = y - foot + Math.max(vy, -4) * 0.23;
    // (lift answers at once: for the curve it is where the hull is now that counts)
    const off = curve ? Math.hypot(x, z) : r, left = Math.min(1, off / Math.max(r0, 1)), on = curve ? -(x * vx + z * vz) / Math.max(off, 1) : 0;
    const line = curve ? 3 + drop * off * (1.4 - 0.4 * left) : Math.min(3.0 + 0.40 * (r - 1.6) * smooth(1.6, 4, r), shelf), top = tops(off) * smooth(5, 19, off);
    // (from the curve onto the height over the crowns it eases off in time)
    const soft = curve ? 4 * smooth(0, 12, top) : 0, part = soft > 0.01 ? Math.exp(clamp((line - top) / soft, -30, 30)) : 0;
    const glide = r < 1.6 && clear ? -1e3 : part ? top + soft * Math.log(1 + part) : Math.max(line, Math.min(top, overWood));
    let sink = hover ? Math.sign(y) * Math.min(sinkRate(SLOW + Math.abs(y), haste) - 1.4, 0.9 * Math.abs(y)) : sinkRate(near, haste);
    const above = y - glide;
    let slope1 = easing(near, haste);
    if (curve) {
      // down the curve as fast as it comes along it, and the last metres ever more slowly
      const steep = drop * (1.4 - 0.8 * left) * (part ? part / (1 + part) : 1), go = r < 1.6 ? 1e3 : steep * on + 0.9 * above, end = 1.3 + gently * Math.max(0, near);
      if (Math.min(go, end) < sink) { sink = Math.min(go, end); slope1 = go > end ? gently * end : steep * slow; }
    } else if (above < 60 && !hover) sink = Math.min(sink, above > 0 ? Math.sqrt(2 * CATCH * haste * above + 0.1) : Math.max(-9 - 0.5 * speed, above * 0.9, -Math.sqrt(-0.8 * fall * above)));
    // Drifting over the pad, wait for it before going down the last metres.
    sink *= y > 1.5 && !hover ? 1 - 0.7 * smooth(1.8, 5.5, r) * smooth(10, 4, y) : 1;
    if (wood > 0) {
      const above = y - Math.min(wood + 9, 42), held = Math.sqrt((start.y < wood ? WADE_LOW : WADE) ** 2 + 2 * CATCH * haste * Math.max(0, above));
      if (held < sink) { sink = held; slope1 = above > 0 ? CATCH * haste : 0; }
    }
    let ay = 2.4 * (-sink - vy) + (vy < 0 && sink > 0 ? slope1 * clamp(-vy / Math.max(sink, 0.5), 0, 1.1) : 0);
    const stop = vy > 0 && !hover ? mix(Math.max(HOLD_DOWN, fall), fall, smooth(24, 90, y)) : fall;
    ay = clamp(ay, -stop, 0.84 * G0 * haste);
    // Jets splashing back off the ground push up under the belly.
    const cushion = down || hover ? 0 : 0.075 * g * Math.exp(-Math.max(0, y - foot) / 2.2);
    // The pilot has felt it before, but not quite in time.
    let wantLift = 1 + (ay - 0.85 * cushion) / g;
    if (down) { held += dt; wantLift = held < 0.1 ? 0.8 : 0; }
    lift += (wantLift - lift) * Math.min(1, dt / (down ? 0.3 : 0.2));

    const acc = down ? my + g * (lift - 1) : (lift - 1) * g + cushion * lift + my;
    vy += acc * dt; y += vy * dt;
    // The contact point of a skidding shoe holds; until then the tilt drives.
    if (down) {
      const grip = Math.exp(-dt * (afloat ? 1.2 : 9)); vx *= grip; vz *= grip;
    } else if (!way) {
      const gp = tilt * Math.tan(clamp(pitch - trimP, -0.6, 0.6)), gr = -tilt * Math.tan(clamp(roll - trimR, -0.6, 0.6));
      gx0 = c * gr + s * gp; gz0 = -s * gr + c * gp;
      vx += gx0 * dt; vz += gz0 * dt;
    }
    if (down || !way) { x += vx * dt; z += vz * dt; }

    // Attitude: a big hull answers slowly and swings a touch past.
    const W = 2.25, D = 0.70, hold = down ? fade * clamp(lift, 0, 1) : 1;
    const jp = clamp(W * W * (cp - pitch) - 2 * D * W * wx, -26 * DEG, 26 * DEG) * hold;
    const jr = clamp(W * W * (cr - roll) - 2 * D * W * wz, -30 * DEG, 30 * DEG) * hold;
    wx += (jp + mp) * dt; wz += (jr + mr) * dt;
    pitch += wx * dt; roll += wz * dt;
    const Wy = 1.15;
    wy += clamp(Wy * Wy * wrap(turn - yaw) - 2 * 0.82 * Wy * wy, -24 * DEG, 24 * DEG) * dt;
    if (down) wy *= Math.exp(-dt * 6);
    const spin = (curve ? 21 : 34) * DEG;
    wy = clamp(wy, -spin, spin); yaw += wy * dt;
    lean = smooth(16, 3.2, y) * smooth(9, 2, r); if (down) lean = 1;
    // Nothing may hold a manoeuvre up for ever.
    if (!down && !way && t > 42) { x *= 0.98; z *= 0.98; }
    if (!Number.isFinite(y + x + z + pitch + roll)) break;
    settled = y;
  }
  const track = makeTrack(samples, { touchdown: touch < 0 ? 0 : touch, settled });
  mainDrive(track);
  rest(track, afloat);
  return track;
}

// The nozzles astern push along the hull and nowhere else: they burn while it
// gathers way, flare shorter against the braking hull, and have nothing to do
// in a hover. After the touch they are shut off (below zero).
function mainDrive(track) {
  const d = track.data, n = track.count, W = 15, ti = track.touchdown > 0 ? Math.round(track.touchdown / STEP) : n;
  let burn = 0;
  for (let i = 0; i < n; i++) {
    const a = clamp(i - W, 0, n - 1) * STRIDE, b = i * STRIDE, c = clamp(i + W, 0, n - 1) * STRIDE, s = Math.sin(d[b + YAW]), q = Math.cos(d[b + YAW]);
    const ax = (d[c + X] - 2 * d[b + X] + d[a + X]) / (W * STEP) ** 2, az = (d[c + Z] - 2 * d[b + Z] + d[a + Z]) / (W * STEP) ** 2;
    const push = (-s * ax - q * az) / G0, low = smooth(3, 12, d[b + Y]);
    const want = i < W || i >= n - W ? 0 : clamp(push > 0 ? 1.1 * push : -0.7 * push, 0, 1) * low;
    burn += (want - burn) * STEP / (want > burn ? 0.22 : 0.3);
    d[b + DRIVE] = i > ti ? -1 : burn;
  }
}

// The last centimetres: whatever the pilot was out by is taken off over the
// final seconds before the ground, and what still swings at the end dies away.
function rest(track, afloat) {
  const d = track.data, n = track.count, ti = Math.round(track.touchdown / STEP), last = (n - 1) * STRIDE;
  const off = [d[last + X], 0, d[last + Z], wrap(d[last + YAW])], from = Math.max(0, ti - 4.2 / STEP), out = afloat ? 1.1 : 0.7;
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE, w = smoother((i - from) / Math.max(1, n - 1 - from) * (n - 1 - from) / Math.max(1, ti - from));
    d[o + X] -= off[0] * w; d[o + Z] -= off[2] * w; d[o + YAW] -= off[3] * w;
    const e = 1 - smoother((i - (n - 1 - out / STEP)) / (out / STEP));
    if (e < 1) for (const k of [Y, PITCH, ROLL, STRUT, STRUT + 1, STRUT + 2]) d[o + k] *= e;
    if (i > ti && !afloat) { // each shoe stays on the ground while the hull works
      const y = d[o + Y], p = d[o + PITCH], r = d[o + ROLL];
      if (e < 1) for (let g = 0; g < 3; g++) d[o + STRUT + g] = Math.max(d[o + STRUT + g], -(y - GEAR[g][1] * p + GEAR[g][0] * r) - 1e-4);
    }
  }
}

/**
 * The same flight for whoever sits in it: a hull that noses up and rolls as far
 * as it does from outside turns the whole view with it, and that is no comfort.
 * `share` of the attitude stays, once it has levelled from where it began.
 */
export function calmTrack(track, share) {
  const d = track.data, ti = track.touchdown > 0 ? Math.round(track.touchdown / STEP) : Infinity;
  const p0 = d[PITCH], r0 = d[ROLL], hang = [d[STRUT], d[STRUT + 1], d[STRUT + 2]];
  for (let i = 0; i < track.count; i++) {
    const o = i * STRIDE, was = (1 - share) * (1 - smoother(i * STEP / 2.6));
    const p = d[o + PITCH] = d[o + PITCH] * share + p0 * was, r = d[o + ROLL] = d[o + ROLL] * share + r0 * was;
    if (i > ti) for (let g = 0; g < 3; g++) d[o + STRUT + g] = Math.max(hang[g], -(d[o + Y] - GEAR[g][1] * p + GEAR[g][0] * r));
  }
  return track;
}

/** When the nose leg takes its load: from then on all three stand. */
export function noseDownAt(track) {
  for (let i = Math.round(track.touchdown / STEP); i < track.count; i++) {
    if (track.data[i * STRIDE + STRUT] > track.data[STRUT] + 0.02) return i * STEP;
  }
  return track.touchdown;
}

/**
 * Where the ground swells close under the hull the legs are stiffer: the ship
 * comes down on them and nods less, instead of digging its nose in.
 */
export function stiffenLegs(track, floor, points) {
  const d = track.data, from = track.touchdown, nose = noseDownAt(track), hang = [d[STRUT], d[STRUT + 1], d[STRUT + 2]];
  let share = 1;
  for (const [px, py, pz] of points) {
    const room = Math.max(0, py - floor(px, pz)) * 0.8;
    for (let i = Math.round(nose / STEP); i < track.count; i++) {
      const o = i * STRIDE, low = pz * Math.sin(d[o + PITCH]) - px * Math.sin(d[o + ROLL]) - d[o + Y];
      if (low > room && low > 0.02) share = Math.min(share, room / low);
    }
  }
  if (share >= 1) return 1;
  share = Math.max(0.35, share);
  for (let i = Math.ceil(from / STEP); i < track.count; i++) {
    const o = i * STRIDE, k = mix(1, share, smooth(from, nose, i * STEP));
    const y = d[o + Y] *= k, p = d[o + PITCH] *= k, r = d[o + ROLL] *= k;
    for (let g = 0; g < 3; g++) d[o + STRUT + g] = Math.max(hang[g], -(y - GEAR[g][1] * p + GEAR[g][0] * r));
  }
  return share;
}

/**
 * Keep the hull over whatever lies between here and the pad. `floor(x, z)` is
 * the ground in the pad frame; `points` the hull's lowest places. The lift this
 * asks for is spread over the seconds around it, so it reads as a pilot who saw
 * the hill, not as a bump. A ship that starts closer to the ground than `margin` is not
 * thrown up to it: it keeps the room it has, and gains the rest on its way.
 */
export function clearGround(track, floor, points, margin = 2.6) {
  const d = track.data, n = track.count, every = 12, m = Math.ceil(n / every) + 1, up = new Float32Array(m);
  const last = track.touchdown > 0 ? Math.round(track.touchdown / STEP) : n;
  let worst = 0, room = margin;
  for (let j = 0; j < m; j++) {
    const i = Math.min(n - 1, j * every); if (i >= last) break;
    // What no lift can reach in the first second does not say how far it goes up.
    const least = mix(room, margin, smoother(i * STEP / 3.5)), late = smoother(i * STEP / 1.2);
    const o = i * STRIDE, far = Math.hypot(d[o + X], d[o + Z]), over = smooth(0.8, 9, far);
    // Straight above the pad the gear has the last word, not the margin.
    if (over <= 0 && j) continue;
    const c = Math.cos(d[o + YAW]), s = Math.sin(d[o + YAW]);
    for (const [px, py, pz] of points) {
      const yy = py - pz * Math.sin(d[o + PITCH]) + px * Math.sin(d[o + ROLL]);
      const gap = d[o + Y] + yy - floor(d[o + X] + c * px + s * pz, d[o + Z] - s * px + c * pz);
      if (!j) room = Math.min(room, Math.max(0.3, gap));
      else if (over > 0 && gap < least * over) up[j] = Math.max(up[j], (least * over - gap) * late);
    }
    worst = Math.max(worst, up[j]);
  }
  if (worst <= 0) return 0;
  const wide = new Float32Array(m), R = Math.round(1.6 / STEP / every);
  for (let j = 0; j < m; j++) for (let k = -R; k <= R; k++) wide[j] = Math.max(wide[j], up[clamp(j + k, 0, m - 1)]);
  for (let pass = 0; pass < 3; pass++) {
    const q = wide.slice(), H = Math.round(R / 2);
    for (let j = 0; j < m; j++) { let sum = 0; for (let k = -H; k <= H; k++) sum += q[clamp(j + k, 0, m - 1)]; wide[j] = sum / (2 * H + 1); }
  }
  // The start is where the player is and the end is the pad: neither may move.
  for (let i = 0; i < n; i++) {
    const s = i / every, j = Math.min(m - 2, Math.floor(s)), t = i * STEP;
    d[i * STRIDE + Y] += mix(wide[j], wide[j + 1], s - j) * smoother(t / 1.2) * (1 - smoother((t - track.touchdown + 3) / 2.2));
  }
  return worst;
}

/**
 * Spool up, unload the legs, rise, steady, then put the nose up and go. x and z
 * are in the frame of the parked hull; `release` is the velocity it is handed
 * over with. `climb` is how much steeper than usual the ground ahead makes it go.
 */
export function flyLiftoff({ gravity = G0, afloat = false, seed = 0.61, duration = 5.2, climb = 0 }) {
  const g = clamp(gravity, 1.3, 24), dt = STEP, samples = [], sag = LOAD.map((w, i) => SAG[i] * Math.min(1.25, g / G0));
  const strut = [0, 0, 0], reach = afloat ? 0.95 : Math.max(...sag), go = 2.35, n = Math.round(duration / dt);
  let y = 0, z = 0, vy = 0, vz = 0, pitch = 0, roll = 0, wx = 0, wz = 0, off = -1;
  for (let i = 0; i <= n; i++) {
    const t = i * dt, drive = smoother((t - go) / 1.25), spool = smooth(0, 0.95, t);
    samples.push(0, y, z, 0, pitch, roll, 1 - smooth(0.9, 2.3, t), strut[0], strut[1], strut[2],
      Math.min(1.35, spool * 1.02 + 0.12 * smooth(0.9, 1.5, t) + 0.2 * drive), drive);
    // Until the lift takes the whole weight the hull only stands taller on its legs.
    if (off < 0) {
      const freed = smooth(0.18, 1.02, t), before = y;
      y = reach * freed; vy = (y - before) / dt;
      const lag = 0.9 * DEG * Math.sin(Math.PI * smooth(0.35, 1.5, t));
      wx = (lag - pitch) / dt; pitch = lag;
      for (let k = 0; k < 3; k++) strut[k] = -Math.min(sag[k], Math.max(0, y - GEAR[k][1] * pitch));
      if (freed >= 1) { off = t; wx = 0; }
    } else {
      const w = wander(t, seed), rise = mix(0.9, 3.4, smooth(off, go, t));
      const ay = mix(clamp(2.2 * (rise - vy), -2, 2.6), 13.5 + 56 * climb, drive), az = -56 * drive;
      vy += ay * dt; y += vy * dt; vz += az * dt; z += vz * dt;
      const wantP = 0.9 * DEG * (1 - drive) + 10.5 * DEG * smooth(go - 0.25, go + 1.1, t) + 0.5 * w[0] * DEG * (1 - drive), wantR = 0.7 * w[1] * DEG * (1 - drive);
      wx += clamp(4.4 * (wantP - pitch) - 3.0 * wx, -0.5, 0.5) * dt; wz += clamp(4 * (wantR - roll) - 2.8 * wz, -0.5, 0.5) * dt;
      pitch += wx * dt; roll += wz * dt;
      for (let k = 0; k < 3; k++) strut[k] += (-sag[k] - strut[k]) * Math.min(1, dt * 10);
    }
  }
  return makeTrack(samples, { touchdown: off, release: [0, vy, vz] });
}

/** Unmanned departure from a high hover: eases off the hover, then climbs away. */
export function flyAway({ duration = 9.5 } = {}) {
  const samples = [], n = Math.round(duration / STEP);
  let y = 0, z = 0, vy = 0, vz = 0, pitch = 0, wx = 0;
  for (let i = 0; i <= n; i++) {
    const t = i * STEP, drive = smoother((t - 0.7) / 2.6);
    samples.push(0, y, z, 0, pitch, 0, 0, 0, 0, 0, 1 + 0.2 * drive, drive);
    vy += (1.2 * smooth(0, 1.2, t) + 26 * drive) * STEP; vz -= 44 * drive * STEP; y += vy * STEP; z += vz * STEP;
    wx += clamp(2.6 * (0.42 * drive - pitch) - 2.6 * wx, -0.35, 0.35) * STEP; pitch += wx * STEP;
  }
  return makeTrack(samples, { touchdown: 0, release: [0, vy, vz] });
}
