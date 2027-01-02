// HALCYON VII. The main engines have a fixed rating in metres and seconds.
// Only the separate G drive can add displacement above boost speed.
export const DRIVE = Object.freeze({
  main: 35, boost: 150, reverse: 8, lateral: 5, lift: 6, brake: 72,
  trimSpeed: 14, trimBrake: 26, vectorBrake: 38, boostVectorBrake: 76,
  counterBurn: 65, boostCounterBurn: 230, spoolTime: 2.6,
  normalLimit: 500, boostLimit: 1500, cruiseLimit: 32000,
  fieldAccel: 2400, fieldBrake: 7200, takeover: 12000,
  transitLimit: 400000, deepLimit: 20000000, deepAccel: 1750000,
  bank: 150000, transitRamp: 8, releaseTime: 2.8, emergencyTime: 1.4,
});

// How fast she comes round with the stick hard over, rad/s: forty metres of ship, and quick for that.
// The program in world-flight.js holds the same stick and counts on the same rates.
export const TURN = Object.freeze({ pitch: .94, yaw: .80, roll: 1.05 });

// A burn has a beginning. The chambers take a moment to catch, throw her forward with more than
// they can keep up, and settle to their rating. `kick` 0..1: how rested they were; one that is
// lit again at once has little to throw.
export const BURN = Object.freeze({ catch: .05, full: .17, idle: .25, boost: 1.25, main: .55, fall: .34, rest: .9 });
const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** What is over the rating, 0..1, `age` seconds into a burn. */
export const burnKick = (age, kick = 1) => kick * ease(BURN.catch, BURN.full, age) * Math.exp(-Math.max(0, age - BURN.full) / BURN.fall);
/** Share of the rated thrust. */
export const burnShare = (age, kick = 1, over = BURN.boost) =>
  BURN.idle + (1 - BURN.idle) * ease(BURN.catch, BURN.full, age) + over * burnKick(age, kick);

// The last of the speed comes slowly: near their limit the drives ease off, and she is felt to arrive.
export const nearLimit = (speed, limit) => Math.min(1, Math.max(.18, (limit - speed) / (.11 * limit)));

export const transitAccel = (DRIVE.transitLimit - DRIVE.cruiseLimit) / DRIVE.transitRamp;

// Hold this rate from the instant X is pressed. Recomputing it every tick
// would give an exponential tail and invalidate the displayed stopping point.
export function emergencyRate(speed) {
  return Math.max(DRIVE.fieldBrake, speed / DRIVE.emergencyTime);
}

// Reference path for an explicitly requested fast crossing, in the giant's
// frame. Reserve the cloud banks at cruise speed. Symmetric ramps integrate
// to their mean speed, including on oblique chords too short for the cap.
export function planGiantTransit(chord, { edge = DRIVE.bank, limit = DRIVE.transitLimit, ramp = DRIVE.transitRamp } = {}) {
  const entry = DRIVE.cruiseLimit;
  if (!(chord >= 0 && edge >= 0 && ramp > 0 && limit > entry)
      || !Number.isFinite(chord + edge + ramp + limit)) throw new RangeError('Invalid transit profile');
  const edgeTime = Math.min(edge, chord / 2) / entry;
  const interior = Math.max(0, chord - 2 * edge);
  const acceleration = (limit - entry) / ramp;
  const peak = Math.min(limit, Math.sqrt(entry * entry + acceleration * interior));
  const rampTime = Math.min(ramp, interior / (entry + peak));
  const coastTime = Math.max(0, interior - ramp * (entry + limit)) / limit;
  return { peak, edgeTime, rampTime, coastTime, seconds: 2 * (edgeTime + rampTime) + coastTime };
}

// HUD, obstacle forecast and X share the integral.
const brakeTau = 1.15;
const brakeSwitch = DRIVE.brake * brakeTau;
export function stoppingDistance(speed) {
  return speed <= brakeSwitch ? speed * speed / (2 * DRIVE.brake)
    : brakeTau * (speed - brakeSwitch * .5);
}

export function stoppingTime(speed) {
  return speed <= brakeSwitch ? speed / DRIVE.brake
    : brakeTau * (1 + Math.log(speed / brakeSwitch));
}

export function brakeStep(speed, dt) {
  if (speed > brakeSwitch) {
    const fast = Math.min(dt, brakeTau * Math.log(speed / brakeSwitch));
    speed *= Math.exp(-fast / brakeTau);
    dt -= fast;
  }
  return Math.max(0, speed - DRIVE.brake * dt);
}
