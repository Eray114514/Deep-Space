// Deterministic field, rain, windward glass and sustained sea response.
import assert from 'node:assert/strict';
import { Color, Quaternion, Scene, Vector3 } from 'three';
import { WEATHER_SCALE } from '../src/world-clock.js';
import { createOceanClimate, sampleOceanClimate } from '../src/ocean-climate.js';
import { WeatherEffects } from '../src/weather-effects.js';
import { updateWeatherFilm, weatherFilm } from '../src/weather/precipitation.js';
import { DROP_FALL_SPEED, rainDrift, stormStrength, surfaceWind, weatherClearance } from '../src/weather/wind.js';

const up = new Vector3(0, 1, 0), air = { x: 12, y: 0, z: 16, speed: 20 };
const drift = (w, height = 0) => rainDrift(new Vector3(), w, height, 900);
const light = stormStrength(0.17, 0.9, 0.83, 20);
const storm = stormStrength(0.9, 0.9, 0.83, 20);
assert.equal(light, 0, 'heavy stratiform rain need not bring wind');
assert.equal(storm, 1);
assert.equal(stormStrength(0.95, 0, 0.9, 20), 0);
assert.equal(stormStrength(0.2, 0.4, 0.95, 38), 1, 'organised frontal squall');
const sample = (seconds, severity, lee = 0) =>
  surfaceWind(air, up, seconds * WEATHER_SCALE / 3600, 1200000, severity, -0.32, lee, 0.37);
const ordinary = sample(0, light), strong = sample(0, storm);
const calm = surfaceWind({ x: 0, y: 0, z: 0, speed: 0 }, up, 0, 1200000, storm, 1, 0, 0);
assert.equal(drift(calm).length(), 0);
assert.equal(calm.gust, 0);
assert.ok(drift(ordinary).length() < 1 && drift(strong).length() > 6);
assert.ok(drift(sample(0, storm, 1)).length() < 0.6 * drift(strong).length());
assert.deepEqual(drift(ordinary, 5), drift(ordinary));
const ocean = { hasLiquid: true, seaLevel: -57 };
for (const depth of [12, 340, 6700]) {
  const clearance = weatherClearance(ocean, depth + 55, -2);
  assert.equal(clearance, 55);
  assert.ok(drift(ordinary, clearance).length() < 1);
}
assert.equal(weatherClearance(ocean, 5, 800), 5, 'land wind follows hills');
assert.equal(weatherClearance({ hasLiquid: false }, 5, -800), 5);
assert.ok(drift(ordinary, 450).length() > 4);
assert.ok(drift(ordinary, 900).normalize().distanceTo(new Vector3().copy(air).normalize()) < 1e-8);
assert.ok(drift(ordinary, 899).distanceTo(drift(ordinary, 900)) < 0.001);
const sea = createOceanClimate('wind-test', { type: 'ocean' });
const waves = w => sampleOceanClimate(sea, up, { weather: w, depth: 1000 });
const run = Array.from({ length: 301 }, (_, i) => sample(i / 10, storm));
assert.deepEqual(run[42], sample(4.2, storm));
const speeds = run.map(w => w.wind.speed);
assert.ok(Math.max(...speeds) - Math.min(...speeds) > 5);
assert.ok(waves(ordinary).offshoreSignificantHeight < waves(strong).offshoreSignificantHeight);
for (let i = 1; i < run.length; i++) {
  const w = run[i];
  assert.ok(drift(w).distanceTo(drift(run[i - 1])) < 1);
  assert.equal(waves(w).offshoreSignificantHeight, waves(strong).offshoreSignificantHeight);
  assert.equal(waves(w).surfaceWindSpeed, w.wind.speed);
}

// Project a skew wind through the actual rain mesh and through the ship's
// inverse attitude. The observer moves independently of the falling drops.
const fx = new WeatherEffects(new Scene());
const ship = { group: { quaternion: new Quaternion().setFromAxisAngle(up, 0.71) } };
const body = { R: 1200000, worldOffsetToLocal: (p, out) => out.copy(p) };
for (const flow of [calm, ordinary, strong]) for (const speed of [0, 130]) {
  const velocity = new Vector3(speed, 0, 0), dt = 1 / 60, wind = drift(flow);
  fx.update({ ...flow, precipitationKind: 'rain', precipitation: 0.9 }, up, wind, 0, 1,
    { dt, displacement: velocity.clone().multiplyScalar(dt) });
  const { uVel, uEyeVel } = fx.rainFx.uniforms;
  const relative = uVel.value.clone().sub(uEyeVel.value);
  relative.y -= DROP_FALL_SPEED;
  relative.transformDirection(fx.rainFx.group.matrixWorld);
  updateWeatherFilm(dt, body, ship, velocity, up, wind, flow, 0.9, 0, 0, new Color());
  const hit = new Vector3().copy(weatherFilm.uRainBody.value).applyQuaternion(ship.group.quaternion);
  assert.ok(hit.distanceTo(relative) < 1e-8, 'glass and streaks must agree in world space');
  if (speed) assert.ok(hit.x < -0.98);
}
fx.dispose();
console.log('PASS: surface wind, terrain shelter, storm gusts, steady waves, height and relative rain');
