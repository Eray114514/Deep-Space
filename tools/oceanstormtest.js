import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createOceanClimate, sampleOceanClimate } from '../src/ocean-climate.js';
import { createOceanWaveField, sampleOceanWaveField } from '../src/ocean-wave-field.js';
import { refineStormSurvey } from '../src/near-water-geometry.js';
import { WaterInteractionField } from '../src/water-interaction.js';
import { UnderwaterSystem } from '../src/underwater.js';

const direction = new THREE.Vector3(1, 0, 0);
const storm = (gravity) => createOceanClimate('storm4', { gravity, oceanClass: 'pelagic-storm' });
const weather = { wind: { speed: 48 } };
const climate = storm(9.81);
const deep = sampleOceanClimate(climate, direction, { depth: 900, weather });
const shallows = sampleOceanClimate(climate, direction, { depth: 3, weather });
assert.ok(deep.significantHeight > 90 && deep.significantHeight < deep.wavelength * 0.11);
assert.ok(shallows.significantHeight <= 3 * 0.62);
assert.equal(shallows.offshoreSignificantHeight, deep.significantHeight);
assert.ok(storm(3).swellPeriod > storm(16).swellPeriod);
assert.equal(storm(3).stormLength, storm(16).stormLength);

const field = createOceanWaveField('storm4', { period: climate.swellPeriod, storm: true });
const options = { significantHeight: deep.significantHeight, footprint: 4 };
let peak = 0, trough = 0, sum = 0, squares = 0;
const count = 16384;
for (let i = 0; i < count; i++) {
  const p = new THREE.Vector3(6000000, (i % 128) * 31, Math.floor(i / 128) * 37);
  const { height, gradient } = sampleOceanWaveField(field, p, i * 0.03, options);
  peak = Math.max(peak, height);
  trough = Math.min(trough, height);
  sum += height;
  squares += height * height;
  if (i % 53 === 0) {
    const at = (delta) => sampleOceanWaveField(field, p.clone().setY(p.y + delta), i * 0.03, options);
    const slope = (at(0.01).height - at(-0.01).height) / 0.02;
    assert.ok(Math.abs(slope - gradient.y) < 1e-5, 'steep crest derivative matches displacement');
  }
}
const hs = 4 * Math.sqrt(squares / count - (sum / count) ** 2);
assert.ok(peak > 90 && trough < -35 && peak > -trough * 1.3, 'asymmetric giant crests');
assert.ok(Math.abs(hs - deep.significantHeight) < 7);
const survey = refineStormSurvey({
  centerDirection: direction,
  grid: { size: 16384, cells: 20, coreCells: 3, cellSize: 64 },
  depth: Float32Array.from({ length: 441 }, (_, i) => (i % 21) * 2 - 5),
}, { seaRadius: 6000000 }, { size: 16384, cells: 112, coreCells: 34, cellSize: 14 });
assert.equal(survey.depth[56 * 113 + 56], 15);
assert.ok(survey.waterCell[56 * 113 + 56] < 15);
assert.ok(survey.depth.every(d => d >= -5 && d <= 35), 'bounded survey interpolation');

for (const hz of [15, 60, 144]) {
  const wake = new WaterInteractionField();
  const point = new THREE.Vector3(0, 6000000, 0);
  const heading = new THREE.Vector3();
  for (let i = 0; i <= hz * 2; i++) {
    heading.set(Math.cos(i / hz), 0, Math.sin(i / hz));
    if (i) point.addScaledVector(heading, 240 / hz);
    wake.update(1 / hz);
    wake.skim(point, heading, 240, 1);
    assert.ok(wake.positions[wake.head].distanceTo(point) < 1e-6);
  }
  const end = point.clone();
  for (let i = wake.cursor - 1; i >= Math.max(0, wake.cursor - wake.capacity); i--) {
    const j = i % wake.capacity;
    assert.ok(end.distanceTo(wake.positions[j]) < 0.001, 'no hole on a fast turn');
    end.addScaledVector(wake.directions[j], -wake.spans[j]);
  }
  wake.endSkim();
  wake.update(0.5);
  wake.skim(point.addScalar(42), heading, 240, 0.7);
  assert.equal(wake.spans[wake.head], 0, 'lift-off breaks the track');
  wake.update(8.01);
  assert.equal(wake.activeCount(), 0);
}

const fx = new UnderwaterSystem();
const planet = {
  liquid: 'water', gravity: 9.81,
  worldPositionToLocal: (p, out) => out.copy(p),
  localOffsetToWorld: (p, out) => out.copy(p),
};
const cameraPosUniv = new THREE.Vector3(0, 6000018, 0);
const args = { dt: 1 / 60, planet, upDir: new THREE.Vector3(0, 1, 0), cameraPosUniv,
  shipOffset: new THREE.Vector3(30, -6, 0), shipVel: new THREE.Vector3(150, 0, 0),
  keelClearance: 9.6, waterContact: 1 };
fx.update(args);
assert.ok(fx.sprayPoints.visible && fx.sprayCursor > 10);
assert.ok(Math.abs(fx.sprayPositions[1] + 18) < 2, 'spray is born at the wave surface');
const x = fx.sprayPositions[0];
cameraPosUniv.x += 18;
fx.update({ ...args, dt: 0, waterContact: 0 });
assert.ok(Math.abs(fx.sprayPositions[0] - x + 18) < 1e-4, 'camera travel leaves droplets behind');
fx.advanceSpray(2, 9.81);
fx.update({ ...args, waterContact: 0 });
assert.equal(fx.sprayPoints.visible, false);
fx.dispose();
console.log('PASS storm waves, survey, swept turns and spray', { hs, peak, trough });
