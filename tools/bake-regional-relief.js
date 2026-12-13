// Deterministic regional solve for the home world's alpine catchment.
// Run with --write after changing the underlying planet. CI can compare
// the bytes without having to initialise a renderer or a GPU.
import { Vector3 } from 'three';
import { writeFileSync } from 'node:fs';
import { Planet } from '../src/planet.js';
import { smoothstep, clamp } from '../src/noise.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { regionalHeight } from '../src/regional-relief.js';

const size = 224, step = 144, count = size * size;
const centre = (size - 1) / 2;
const id = (x, y) => clamp(y, 0, size - 1) * size + clamp(x, 0, size - 1);
const grid = () => new Float64Array(count);
const dirs = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
const neighbours = dirs.map(([x, y]) => [x + size*y, 1 / Math.hypot(x, y)]);

function blur(field, stride) {
  const out = grid();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let sum = field[id(x,y)] * 4;
    for (const [dx,dy] of dirs) sum += (dx*dy ? 1 : 2) * field[id(x+dx*stride,y+dy*stride)];
    out[id(x,y)] = sum / 16;
  }
  return out;
}

// Runoff and entrained sediment travel downhill in a single sorted sweep.
// Divergent slopes divide the load. When transport capacity falls the excess
// settles on the fan. Evaluate all fluxes against the previous bed.
function erode(bed, datum) {
  const order = Uint32Array.from(bed, (_, i) => i);
  const discharge = grid(), load = grid(), change = grid(), weights = new Float64Array(8);
  for (let pass = 0; pass < 12; pass++) {
    order.sort((a,b) => bed[b] - bed[a] || a - b);
    discharge.fill(1);
    load.fill(0);
    change.fill(0);
    for (const i of order) {
      if (i < size || i >= count-size || i%size === 0 || i%size === size-1 || bed[i] <= datum) continue;
      let total = 0, slope = 0;
      for (let j = 0; j < 8; j++) {
        const [offset, scale] = neighbours[j];
        const fall = Math.max(0, bed[i]-bed[i+offset]) * scale / step;
        slope = Math.max(slope, fall);
        total += weights[j] = fall ** 3;
      }
      const water = discharge[i];
      const capacity = 10 * Math.log2(1 + water) * Math.sqrt(slope);
      const incision = Math.min(0.21 * step * slope, Math.max(0, capacity-load[i]) * 0.72);
      const deposit = Math.min(5, Math.max(0, load[i]-capacity) * 0.46);
      change[i] += deposit - incision;
      if (!total) continue;
      for (let j = 0; j < 8; j++) {
        if (!weights[j]) continue;
        const next = i + neighbours[j][0], fraction = weights[j] / total;
        discharge[next] += water * fraction;
        load[next] += (load[i]+incision-deposit) * fraction;
        const slide = fraction * 0.12 * Math.max(0, bed[i]-bed[next]-step*1.12/neighbours[j][1]);
        change[i] -= slide;
        change[next] += slide;
      }
    }
    for (let i = 0; i < count; i++) bed[i] += change[i];
  }
  return discharge;
}

export function survey(chart, x, y, out = new Vector3()) {
  const a = (x-centre)/chart.scale, b = (y-centre)/chart.scale;
  for (let k = 0; k < 3; k++) out.setComponent(k, chart.up[k]+a*chart.u[k]+b*chart.v[k]);
  return out.normalize();
}

export function bakeRelief() {
  const { spec, tuning } = canonicalHomeBody();
  const p = new Planet({ ...spec, tuning: { ...tuning, alpineSurvey: false }, posUniv: new Vector3(), deferRoots: true });
  const up = new Vector3(0.69824,-0.20584,0.68562).normalize();
  const u = new Vector3(-up.z, 0, up.x).normalize(), v = up.clone().cross(u);
  const scale = p.R / step, datum = Math.max(p.landDatum, p.seaLevel);
  const chart = { size, scale, up: up.toArray(), u: u.toArray(), v: v.toArray(), datum,
    minDot: 1/Math.sqrt(1+2*(centre/scale)**2), baseFreq: scale/18, detailFreq: scale/4 };
  const dir = new Vector3(), raw = grid(), bed = grid(), mask = grid();
  for (let i = 0; i < count; i++) {
    const x = i%size, y = Math.floor(i/size);
    raw[i] = p.height(survey(chart,x,y,dir), scale * 0.65);
    mask[i] = 1 - smoothstep(0.63, 0.98, Math.hypot(x-centre,y-centre)/centre);
  }
  // Lift the divides and retain the existing valley floors. Use relative
  // relief so that elevated but flat plateaux don't become isolated spikes.
  const regional = [1,2,4,8,16].reduce(blur,raw);
  const local = [1,2,4].reduce(blur,raw);
  for (let i = 0; i < count; i++) {
    // Two crossing fracture sets in resistant strata expose ridges above
    // the softer foot slopes. Route water only after the bed has folded.
    const x = (i%size)*step, y = Math.floor(i/size)*step;
    const warp = 320*p.nD.noise(x/2300,y/2100,1.3);
    const strike = Math.abs(p.nA.noise((x+warp)/1780,(y-0.44*x)/3890,4.7));
    const joints = Math.abs(p.nB.noise((x+0.38*y)/1510,(y+warp)/1080,11.3));
    const hard = smoothstep(370,1230,raw[i]-datum);
    const spine = 310*(0.46-strike) + 165*(0.42-joints);
    const uplift = 0.72*(raw[i]-regional[i]) + 0.55*(raw[i]-local[i]);
    bed[i] = raw[i] + clamp(uplift, -180, 435) + hard*spine;
  }
  const flow = erode(bed,datum);
  const diff = bed.map((h,i) => h-raw[i]);
  const broad = [1,2].reduce(blur,diff);
  const delta = chart.delta = new Int8Array(count*2);
  for (let i = 0; i < count; i++) {
    delta[i*2] = clamp(Math.round(mask[i]*broad[i]/4),-127,127);
    delta[i*2+1] = clamp(Math.round((mask[i]*diff[i]-delta[i*2]*4)/2),-127,127);
    bed[i] = regionalHeight(chart,survey(chart,i%size,Math.floor(i/size),dir),raw[i],p.fullMaxFreq);
  }
  // RG encodes elevation in metres, B blocked sky, A relative contributing area.
  const light = new Uint8ClampedArray(count*4);
  for (let i = 0; i < count; i++) {
    const x = i%size, y = Math.floor(i/size);
    let blocked = 0;
    for (const [dx,dy] of dirs) {
      let horizon = 0;
      for (const r of [1,2,4,7,12,20,34,55]) {
        const run = r * step * Math.hypot(dx,dy);
        horizon = Math.max(horizon,(bed[id(x+r*dx,y+r*dy)]-bed[i])/run - run/(2*p.R));
      }
      blocked += horizon/Math.hypot(1,horizon);
    }
    const z = clamp(Math.round(bed[i]-datum+4096),0,65535);
    light.set([z>>8,z&255,255*blocked/dirs.length,255*smoothstep(0.5,6,Math.log2(flow[i]))],i*4);
  }
  const { delta: heights, ...meta } = chart;
  const encode = bytes => Buffer.from(bytes.buffer).toString('base64').match(/.{1,4096}/g)
    .map(line => "  '"+line+"'").join(' +\n');
  return '// Generated by node tools/bake-regional-relief.js --write. Do not edit.\n'
    + 'export const region = '+JSON.stringify({ ...meta, seed: p.seed })+';\n'
    + 'export const displacement =\n'+encode(heights)+';\nexport const illumination =\n'+encode(light)+';\n';
}

if (process.argv.includes('--write')) {
  writeFileSync(new URL('../src/rhea-relief-data.js', import.meta.url), bakeRelief());
}
