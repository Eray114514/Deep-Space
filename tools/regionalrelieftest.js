import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { terrainResidualPixels } from '../src/quadtree.js';
import { vertexRequest, prepareVertices } from '../src/terrain-vertices.js';
import { sampleGrid } from '../src/terrain-grid.js';
import { regionalHeight } from '../src/regional-relief.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { bakeRelief, survey } from './bake-regional-relief.js';

const file = new URL('../src/rhea-relief-data.js', import.meta.url);
assert.ok(bakeRelief() === readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), 'Rebake the regional survey');
const { spec, tuning } = canonicalHomeBody();
// Test the authored erosion grid here. rheascaletest checks its projection.
const home = new Planet({ ...spec, radius: spec.seedRadius, tuning, posUniv: new Vector3(), deferRoots: true });
const chart = home.reliefChart;
const centre = (chart.size - 1) / 2;
const worker = TerrainHeightField.fromSnapshot(home.createGridSnapshot());
const base = TerrainHeightField.fromSnapshot(home.createTerrainSnapshot());
base.surveyFrame.field.reliefChart = null;
assert.notEqual(worker.reliefChart.delta.buffer, chart.delta.buffer);
const light = home.reliefLight.image.data;
assert.equal(light.length, chart.size**2 * 4);
let cut = 0, raised = 0, dark = 0, wet = 0, fans = 0, ledges = 0;
const d = new Vector3();
for (let i = 0; i < chart.size**2; i += 13) {
  const x = i%chart.size, y = Math.floor(i/chart.size);
  survey(chart,x,y,d);
  const h = home.height(d), original = base.height(d);
  if (h < original-25) cut++;
  if (h > original+25) raised++;
  if (light[i*4+2] > 45) dark++;
  if (light[i*4+3] > 183) wet++;
  if (light[i*4+3] < 80) fans++;
  if (Math.abs(h-regionalHeight(chart,d,original,home.fullMaxFreq))>4) ledges++;
  const metres = light[i*4]*256 + light[i*4+1] - 4096 + chart.datum;
  assert.ok(Math.abs(home.height(d,chart.scale*0.65)-metres) <= 0.501);
  if (original <= chart.datum+100 || Math.hypot(x-centre,y-centre) >= centre) assert.equal(h,original);
  assert.equal(h > chart.datum,original > chart.datum);
  for (const f of [chart.baseFreq,chart.detailFreq,chart.scale*.68,chart.scale*1.43,home.fullMaxFreq]) {
    assert.equal(home.height(d,f),worker.height(d,f));
    if (f===chart.baseFreq) assert.equal(home.height(d,f),base.height(d,f));
    for (const edge of [f,2*f]) {
      const sample = rate => regionalHeight(chart,d,1100,rate,home.nC);
      assert.ok(Math.abs(sample(edge*0.999999)-sample(edge*1.000001)) < 0.001);
    }
  }
}
assert.ok(Math.min(cut,raised,dark,wet,fans,ledges)>50);
// Cross the same slopes before and after the survey at one cell per
// sample. Short parallel ribs must flatten on the apron but not on the
// exposed walls above it. Use the unmodified bed to classify both.
const apron = [0, 0], wall = [0, 0];
for (let y = 40; y < 144; y += 6) {
  const section = field => Array.from({ length: 109 }, (_, i) =>
    field.height(survey(chart, i + 56, y, d)) - chart.datum);
  const old = section(base), next = section(home);
  for (let i = 1; i < old.length - 1; i++) {
    const band = old[i] >= 550 && old[i] < 950 ? apron : old[i] >= 1300 ? wall : null;
    if (!band) continue;
    band[0] += Math.abs(old[i-1] + old[i+1] - 2*old[i]);
    band[1] += Math.abs(next[i-1] + next[i+1] - 2*next[i]);
  }
}
assert.ok(apron[1] < .8 * apron[0] && apron[1] > .25 * apron[0], 'Subdued, uneven foot slopes');
assert.ok(wall[1] > wall[0], 'Keep the upper ribs and buttresses');
// Walk through the outer chart border, the +X/+Z face seam and both
// new octave boundaries. No new displacement can leak into the river mouth.
for (let k=0;k<64;k++) {
  const phi=k*Math.PI/32;
  for (const r of [.995,1,1.005]) {
    survey(chart,centre*(1+r*Math.cos(phi)),centre*(1+r*Math.sin(phi)),d);
    assert.equal(home.height(d),base.height(d));
  }
  const seam = eps => new Vector3(1,-.302+k*.00038,1+eps).normalize();
  for (const f of [chart.detailFreq,chart.scale*1.43,home.fullMaxFreq]) {
    const a=home.height(seam(-1e-10),f), b=worker.height(seam(1e-10),f);
    assert.ok(Math.abs(a-b)<.005,'continuous face crossing');
  }
}
const opposite = new Vector3(...chart.up).negate();
assert.equal(home.height(opposite),base.height(opposite));
// Compare the projected error to actual built parent/child grids.
const lod=home.lod;
let peak=lod.roots[0];
lod.buildNodeMesh(peak);
for (let level=1;level<=9;level++) {
  lod.createChildren(peak);
  const u=-chart.up[2]/chart.up[0], v=chart.up[1]/chart.up[0];
  peak=peak.children.find(c=>c.u0<=u && c.u1>u && c.v0<=v && c.v1>v);
  lod.buildNodeMesh(peak);
}
lod.createChildren(peak);
for (const child of peak.children) {
  assert.equal(peak.childPeak, null);
  lod.buildNodeMesh(child);
}
// Check a real alpine tile. A changed diagonal must improve the centre
// sample or continue a coarse crease. Both halves of that crease have to
// survive subdivision, including for a worker's cropped parent quadrant.
let changes = 0, inherited = 0, saved = 0;
for (const child of peak.children) {
  const { level, face, u0, v0, u1, v1, gridCells: n, childX, childY } = child;
  const frequency = home.freqAtLevel(level);
  const job = structuredClone({ level, face, u0, v0, u1, v1, cells: n, frequency, vertices: vertexRequest(child) });
  const grid = sampleGrid(worker, job);
  const data = prepareVertices(worker, job, grid);
  const geo = child.mesh.geometry;
  assert.deepEqual(data.diagonals, geo.ridgeDiagonals);
  assert.deepEqual(data.packed, geo.attributes.aMat.data.array);
  const height = geo.attributes.aSurfaceHeight;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, a = k + j, c = a + n + 1;
    const flip = !!geo.ridgeDiagonals?.[k];
    const parentKey = ((j + childY * n) >> 1) * n + ((i + childX * n) >> 1);
    const coarse = !!peak.mesh.geometry.ridgeDiagonals?.[parentKey];
    assert.deepEqual([...geo.index.array.subarray(k*6, k*6+6)], flip
      ? [a,a+1,c+1,a,c+1,c] : [a,a+1,c,a+1,c+1,c]);
    if (coarse === ((i & 1) === (j & 1))) {
      assert.equal(flip, coarse);
      if (coarse) inherited++;
    } else if (flip) {
      const centre = new Vector3(1, v0 + (v1-v0) * (j+.5)/n, -u0 - (u1-u0) * (i+.5)/n).normalize();
      const h = home.height(centre, frequency);
      const oldError = Math.abs(h - (height.getX(a+1)+height.getX(c))*.5);
      const newError = Math.abs(h - (height.getX(a)+height.getX(c+1))*.5);
      assert.ok(newError < oldError);
      changes++;
      saved += oldError - newError;
    }
  }
}
assert.ok(changes > 0 && saved > 0 && inherited > 0);
console.log('Ridge diagonals', { changes, inherited, saved });
const measured=Math.max(...peak.children.map(c=>c.parentPeak));
assert.equal(peak.childPeak,measured);
assert.ok(measured>1 && measured<300);
lod.disposeChildren(peak);
assert.equal(peak.childPeak,measured);
const horizontal=new Vector3(...chart.u);
const projected=(axis,scale,sign=1)=>{
  const eye=peak.centerPos.clone().addScaledVector(axis,-25000);
  return terrainResidualPixels(peak,eye,axis.clone().multiplyScalar(sign),.65,scale,
    Math.max(1,eye.distanceTo(peak.centerPos)-peak.size*.75));
};
assert.equal(projected(horizontal,900,-1),0);
assert.ok(projected(horizontal,900)>projected(peak.centerDir,900)*2);
assert.equal(projected(horizontal,1800),2*projected(horizontal,900));
home.dispose();
console.log('PASS: regional relief, runoff, sky visibility, coastal protection, LOD and worker parity',
  {cut,raised,dark,wet,fans,ledges});
