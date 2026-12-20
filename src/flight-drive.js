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
