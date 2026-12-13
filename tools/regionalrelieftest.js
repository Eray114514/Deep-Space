import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { regionalHeight } from '../src/regional-relief.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { bakeRelief, survey } from './bake-regional-relief.js';

const file = new URL('../src/rhea-relief-data.js', import.meta.url);
assert.ok(bakeRelief() === readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), 'Rebake the regional survey');
const { spec, tuning } = canonicalHomeBody();
const home = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
const chart = home.reliefChart;
const centre = (chart.size - 1) / 2;
const worker = TerrainHeightField.fromSnapshot(home.createGridSnapshot());
const base = TerrainHeightField.fromSnapshot(home.createTerrainSnapshot());
base.reliefChart = null;
assert.notEqual(worker.reliefChart.delta.buffer, chart.delta.buffer);
const light = home.reliefLight.image.data;
assert.equal(light.length, chart.size**2 * 4);
let cut = 0, raised = 0, dark = 0, wet = 0;
const d = new Vector3();
for (let i = 0; i < chart.size**2; i += 13) {
  const x = i%chart.size, y = Math.floor(i/chart.size);
  survey(chart,x,y,d);
  const h = home.height(d), original = base.height(d);
  if (h < original-25) cut++;
  if (h > original+25) raised++;
  if (light[i*4+2] > 45) dark++;
  if (light[i*4+3] > 100) wet++;
  const metres = light[i*4]*256 + light[i*4+1] - 4096 + chart.datum;
  assert.ok(Math.abs(home.height(d,chart.scale*0.65)-metres) <= 0.501);
  if (original <= chart.datum+100 || Math.hypot(x-centre,y-centre) >= centre) assert.equal(h,original);
  assert.equal(h > chart.datum,original > chart.datum);
  for (const f of [chart.baseFreq,chart.detailFreq,home.fullMaxFreq]) {
    assert.equal(home.height(d,f),worker.height(d,f));
    if (f===chart.baseFreq) assert.equal(home.height(d,f),base.height(d,f));
    for (const edge of [f,2*f]) {
      const sample = rate => regionalHeight(chart,d,800,rate);
      assert.ok(Math.abs(sample(edge*0.999999)-sample(edge*1.000001)) < 0.001);
    }
  }
}
assert.ok(Math.min(cut,raised,dark,wet)>50);
const opposite = new Vector3(...chart.up).negate();
assert.equal(home.height(opposite),base.height(opposite));
console.log('PASS: regional relief, runoff, sky visibility, coastal protection, LOD and worker parity',
  {cut,raised,dark,wet});
