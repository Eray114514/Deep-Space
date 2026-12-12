// HALCYON VII drive. Metres, seconds, ship axes. Limits govern added
// thrust only. Changing modes or power never disposes of kinetic energy.
export const DRIVE = Object.freeze({
  main: 18, boost: 45, reverse: 8, lateral: 5, lift: 6, brake: 24,
  // Translation keys select a low manoeuvring speed. Gravity-drive
  // vectoring can arrest drift faster than the fine jets build it.
  trimSpeed: 14, trimBrake: 26, vectorBrake: 38, boostVectorBrake: 76,
  counterBurn: 48, boostCounterBurn: 135,
  normalLimit: 360, boostLimit: 620, cruiseLimit: 1200, spoolTime: 1.2,
});

// Above manoeuvring speed the gravity drive can brake proportionally
// to speed. Match both force and distance at the handoff to the jets.
// Integrating this curve also gives the HUD and hazard sweep their range.
const brakeTau = DRIVE.normalLimit / DRIVE.brake;
export function stoppingDistance(speed) {
  return speed <= DRIVE.normalLimit ? speed * speed / (2 * DRIVE.brake)
    : brakeTau * (speed - DRIVE.normalLimit * .5);
}

export function stoppingTime(speed) {
  return speed <= DRIVE.normalLimit ? speed / DRIVE.brake
    : brakeTau * (1 + Math.log(speed / DRIVE.normalLimit));
}

export function brakeStep(speed, dt) {
  if (speed > DRIVE.normalLimit) {
    const fast = Math.min(dt, brakeTau * Math.log(speed / DRIVE.normalLimit));
    speed *= Math.exp(-fast / brakeTau);
    dt -= fast;
  }
  return Math.max(0, speed - DRIVE.brake * dt);
}
