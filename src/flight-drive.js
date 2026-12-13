// HALCYON VII. The main engines have a fixed rating in metres and seconds.
// Only the separate G drive can add displacement above boost speed.
export const DRIVE = Object.freeze({
  main: 35, boost: 150, reverse: 8, lateral: 5, lift: 6, brake: 72,
  trimSpeed: 14, trimBrake: 26, vectorBrake: 38, boostVectorBrake: 76,
  counterBurn: 65, boostCounterBurn: 230, spoolTime: 2.6,
  normalLimit: 500, boostLimit: 1500, cruiseLimit: 32000,
  fieldAccel: 2400, fieldBrake: 7200, takeover: 12000,
});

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
