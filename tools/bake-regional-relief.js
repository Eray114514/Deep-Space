// Deterministic regional solve for the home world's alpine catchment.
// Run with --write after changing the underlying planet. CI can compare
// the bytes without having to initialise a renderer or a GPU.
import { Vector3 } from 'three';
import { writeFileSync } from 'node:fs';
import { Planet } from '../src/planet.js';
import { smoothstep, clamp } from '../src/noise.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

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
function erode(bed, datum, strength) {
  const order = Uint32Array.from(bed, (_, i) => i);
  const discharge = grid(), load = grid(), change = grid(), weights = new Float64Array(8);
  const fans = grid(), outlets = grid();
  for (let pass = 0; pass < 18; pass++) {
    order.sort((a,b) => bed[b] - bed[a] || a - b);
    discharge.fill(1);
    load.fill(0);
    change.fill(0);
    outlets.fill(0);
    for (const i of order) {
      if (i < size || i >= count-size || i%size === 0 || i%size === size-1 || bed[i] <= datum) continue;
      let total = 0, slope = 0;
      for (let j = 0; j < 8; j++) {
        const [offset, scale] = neighbours[j];
        const fall = Math.max(0, bed[i]-bed[i+offset]) * scale / step;
        slope = Math.max(slope, fall);
        // Split sheet flow on the piedmont, then focus it into channels
        // on steeper bedrock. A single steepest-cell trace makes stairs.
        total += weights[j] = fall*fall*(0.14+fall*fall);
      }
      const water = discharge[i];
      const soft = 1-strength[i];
      const capacity = (5 + 3*soft) * (1 + 1.37*Math.log2(water)) * slope**0.72;
      const incision = Math.min(0.26 * step * slope, Math.max(0, capacity-load[i]) * (0.32+0.54*soft));
      const deposit = Math.min(14, Math.max(0, load[i]-capacity) * 0.62);
      // A stream leaving a confined gully loses carrying capacity. Spread
      // this fraction laterally instead of filling the last cell vertically.
      const spill = deposit * smoothstep(4,32,water) * (1-smoothstep(.15,.55,slope));
      outlets[i] = spill;
      change[i] += deposit - spill - incision;
      if (!total) continue;
      for (let j = 0; j < 8; j++) {
        if (!weights[j]) continue;
        const next = i + neighbours[j][0], fraction = weights[j] / total;
        discharge[next] += water * fraction;
        load[next] += (load[i]+incision-deposit) * fraction;
        const repose = 0.72 + 1.16*strength[i];
        const slide = fraction * 0.16 * Math.max(0, bed[i]-bed[next]-step*repose/neighbours[j][1]);
        change[i] -= slide;
        change[next] += slide;
      }
    }
    const spread = blur(blur(outlets,1),2);
    for (let i = 0; i < count; i++) {
      bed[i] += change[i] + spread[i];
      fans[i] += spread[i];
    }
  }
  return { discharge, fans };
}

export function survey(chart, x, y, out = new Vector3()) {
  const a = (x-centre)/chart.scale, b = (y-centre)/chart.scale;
  for (let k = 0; k < 3; k++) out.setComponent(k, chart.up[k]+a*chart.u[k]+b*chart.v[k]);
  return out.normalize();
}

export function bakeRelief() {
  const { spec, tuning } = canonicalHomeBody();
  // The displacement and transport field were authored on the pre-crust
  // source sphere (fa00358a). Keep its formation inputs independent of
  // later climate revisions so rebaking light cannot move the valley.
  const formation = { tectonicActivity: .9834, impactRate: .5901, volcanicActivity: .8875,
    waterInventory: .395, erosion: .4955 };
  const p = new Planet({ ...spec, formation, radius: spec.seedRadius,
    tuning: { ...tuning, alpineSurvey: false }, posUniv: new Vector3(), deferRoots: true });
  const up = new Vector3(0.69824,-0.20584,0.68562).normalize();
  const u = new Vector3(-up.z, 0, up.x).normalize(), v = up.clone().cross(u);
  const scale = p.R / step, datum = Math.max(p.landDatum, p.seaLevel);
  const chart = { size, scale, up: up.toArray(), u: u.toArray(), v: v.toArray(), datum,
    minDot: 1/Math.sqrt(1+2*(centre/scale)**2), baseFreq: scale/18, detailFreq: scale/4 };
  const dir = new Vector3(), raw = grid(), bed = grid(), mask = grid(), strength = grid();
  for (let i = 0; i < count; i++) {
    const x = i%size, y = Math.floor(i/size);
    raw[i] = p.height(survey(chart,x,y,dir), scale * 0.65);
    mask[i] = 1 - smoothstep(0.63, 0.98, Math.hypot(x-centre,y-centre)/centre);
  }
  // Lift the divides and retain the existing valley floors. Use relative
  // relief so that elevated but flat plateaux don't become isolated spikes.
  const regional = [1,2,4,8,16].reduce(blur,raw);
  const local = [1,2,4].reduce(blur,raw);
  const relief = grid();
  // A catchment is wider than a single rock rib. Route the initial
  // drainage over the broad shoulders before resolving smaller joints.
  // Route tributaries on the folded massif, before the thin exposed
  // layers. Otherwise every local spur gets its own parallel outlet.
  const folded = local.map((z,i) => {
    const x = step*(i%size), y = step*Math.floor(i/size);
    const dip = p.nB.noise((x-.48*y)/3600,(y+.24*x)/3380,6.1);
    const fault = Math.abs(p.nD.noise(x/4150+dip*.24,y/3670,1.18));
    return z + smoothstep(250,1090,z-datum)*(215*dip + 326*(fault-.36));
  });
  const catchment = blur(folded, 2);
  const { discharge } = erode(catchment, datum, strength);
  const trunk = discharge.map(q => smoothstep(3.2, 7.6, Math.log2(q)));
  const gorge = blur(trunk,1), mouth = blur(blur(gorge,2),3);
  for (let i = 0; i < count; i++) {
    // Two crossing fracture sets in resistant strata expose ridges above
    // the softer foot slopes. Route water only after the bed has folded.
    const x = (i%size)*step, y = Math.floor(i/size)*step;
    const warp = 320*p.nD.noise(x/2300,y/2100,1.3);
    const strike = Math.abs(p.nA.noise((x+warp)/1780,(y-0.44*x)/3890,4.7));
    const joints = Math.abs(p.nB.noise((x+0.38*y)/1510,(y+warp)/1080,11.3));
    // A wide, soft foot receives debris below the steeper headwalls.
    // Key the transition to the surrounding bed, not a contour line.
    const height = local[i]-datum;
    const high = relief[i] = smoothstep(690,1670,height+.49*(local[i]-regional[i])+warp*.46);
    const hard = smoothstep(440,1450,raw[i]-datum)*(.16+.84*high);
    const level = local[i]-datum+.16*(x-centre*step)-.13*(y-centre*step);
    const seam = p.nC.noise((x+warp)/2940,y/3580,level/488);
    const strata = smoothstep(-.4,.48,seam);
    strength[i] = hard*(.34+.42*strata+.24*(1-smoothstep(.02,.43,joints)));
    const spine = 354*(0.43-strike) + 187*(0.41-joints);
    // Keep asymmetric ribs on the divides. Resistant outcrops interrupt
    // the crest, while the original lowland belt keeps its soil and trees.
    const spur = Math.abs(p.nD.noise((x+warp)/960,(y-.57*x)/2310,8.1));
    const uplift = .72*(raw[i]-regional[i]) + .51*(raw[i]-local[i]);
    const toe = smoothstep(250,520,height)*(1-high);
    const trough = smoothstep(0, .56, mouth[i]);
    // Tributary mouths widen and shallow downstream. Leave the steeper
    // walls either side of the trunk standing above its floodplain.
    const scour = (182*gorge[i] + 224*trough) * smoothstep(350,1100,height);
    const mass = smoothstep(240,925,height) * (1-.55*high);
    const crossFold = (folded[i]-local[i]) * (.64*mass+.34*high);
    // Keep distinct escarpments on the interfluves. Their soft side
    // rolls into the major drainage instead of repeating every joint.
    const scarp = (strata-.47) * (172+74*high) * (1-.68*trough);
    bed[i] = raw[i] + toe*(.99*(local[i]-raw[i])+32*trough)
      + clamp(uplift,-165,398)*(.015+.985*high) + crossFold - scour
      + hard*(.68*spine + scarp + 74*(.32-spur));
  }
  // Bind neighbouring spurs into larger buttresses. Small one-cell
  // channels scratched into a steep plane used to grow at every pass,
  // producing a comb of equally deep, equally long grooves. A resistant
  // divide or the bank of a major tributary can keep its own headwall.
  const mantle = blur(blur(bed, 1), 2);
  const benches = blur(mantle, 3);
  const shelter = grid();
  for (let i = 0; i < count; i++) {
    const z = local[i] - datum;
    const x = step*(i%size), y = step*Math.floor(i/size);
    const fault = p.nC.noise((x-.27*y)/1870,(y+.48*x)/2110,3.54);
    const upper = smoothstep(1460,2250,z + 0.54*(local[i]-regional[i]) + 355*fault);
    const bank = smoothstep(.055,.41,mouth[i]);
    const fill = smoothstep(380,890,z) * (1-upper) * (1-.56*bank) * (1-.48*strength[i]);
    shelter[i] = fill;
    const spur = mantle[i] - benches[i];
    const breakLine = p.nB.noise((x+420*fault)/1720,(y-.35*x)/1430,6.42);
    const block = smoothstep(-.19,.25,breakLine) - .5;
    bed[i] += fill * (.89*(mantle[i]-bed[i]) - .38*spur + 151*fault + 115*block*smoothstep(710,1090,z));
  }
  const { discharge:flow, fans } = erode(bed,datum,strength);
  const valley = blur(blur(bed,1),2);
  // A steep sheet also accumulates water downhill. Deepen only
  // streams that gather more flow than the neighbouring slope.
  const sheet = blur(blur(flow, 1), 2);
  for (let i=0;i<count;i++) {
    const high = smoothstep(260,860,raw[i]-datum);
    const convergence = smoothstep(2.4,6.6,Math.log2(flow[i]))
      * smoothstep(.95,2.4,flow[i]/sheet[i]);
    const channel = convergence*smoothstep(-12,96,valley[i]-bed[i]);
    const cliff = clamp((bed[i]-valley[i])*.34,-41,84);
    const mass = relief[i];
    // Confine the final incision to convergent streams. Distribute
    // colluvium over weak gullies and leave the main outlets exposed.
    const filled = shelter[i] * (1 - .75*smoothstep(5.1,8.4,Math.log2(flow[i])));
    bed[i] += .88*filled*(valley[i]-bed[i])
      + high*(1-.89*filled)*(cliff*(.07+.17*mass+strength[i])-channel*(12+61*mass));
  }
  // Talus migrates across the fall line between adjacent cuts. Follow
  // the local contour instead of blurring the ridge and valley together.
  // Broad tilted strata step out where the weak mantle is stripped away.
  const rock = bed.slice();
  const slopeField = blur(rock, 2);
  const heightAt = (x,y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const u = x-ix, v = y-iy;
    return (1-v)*((1-u)*rock[id(ix,iy)]+u*rock[id(ix+1,iy)])
      + v*((1-u)*rock[id(ix,iy+1)]+u*rock[id(ix+1,iy+1)]);
  };
  for (let i=0; i<count; i++) {
    const x = i%size, y = Math.floor(i/size);
    const dx = slopeField[id(x+1,y)]-slopeField[id(x-1,y)];
    const dy = slopeField[id(x,y+1)]-slopeField[id(x,y-1)];
    const run = Math.hypot(dx,dy);
    if (run < 1) continue;
    const z = slopeField[i]-datum;
    const wall = smoothstep(770,1430,z)*smoothstep(.085,.42,run/(2*step));
    const drainage = smoothstep(4,8,Math.log2(flow[i])) * smoothstep(.9,2,flow[i]/sheet[i]);
    const mass = wall*(1-.91*drainage)*(1-.82*smoothstep(80,270,rock[i]-slopeField[i]));
    const tx = -dy/run, ty = dx/run;
    const across = (r) => .5*(heightAt(x+tx*r,y+ty*r)+heightAt(x-tx*r,y-ty*r));
    const apron = .36*across(1.25)+.39*across(2.8)+.25*across(4.5);
    const fault = p.nC.noise(x*.065,y*.079,7.23);
    const layer = (z + step*(.16*(x-centre)-.13*(y-centre)) + 148*fault)/415;
    const layerNoise = p.nB.noise(x*.039+2.7,y*.046,layer);
    const shelf = smoothstep(-.19,.25,layerNoise)-.5;
    // Wide, connected outcrops displace the flank as one unit. On
    // either side their broken toes merge into the mobile apron.
    const strike = p.nD.noise(x*.034 + fault*.11,y*.031,8.64);
    const resistant = smoothstep(-.26,.15,strike + .19*layerNoise);
    const face = smoothstep(-.31,-.07,strike + .12*fault) - .52;
    const support = mass * smoothstep(460,1050,z);
    bed[i] += mass * (.94*clamp(apron-rock[i],-215,245)
      + 84*shelf + 67*fault)
      + support * (283*face + 136*shelf*resistant);
  }
  const diff = bed.map((h,i) => h-raw[i]);
  const broad = [1,2].reduce(blur,diff);
  const delta = chart.delta = new Int8Array(count*2);
  for (let i = 0; i < count; i++) {
    delta[i*2] = clamp(Math.round(mask[i]*broad[i]/4),-127,127);
    delta[i*2+1] = clamp(Math.round((mask[i]*diff[i]-delta[i*2]*4)/2),-127,127);
  }
  // The shadow horizon must follow the actual terrain under the survey.
  // Evaluate the newly solved displacements, never last bake's bytes.
  const live = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
  const source = live.surveyFrame.field;
  source.reliefChart = chart;
  for (let i = 0; i < count; i++) {
    bed[i] = source.baseHeight(survey(chart,i%size,Math.floor(i/size),dir), scale * .65);
  }
  live.dispose();
  p.dispose();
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
    // Centre the signed transport field at 128. Wet channels and dry
    // overlapping fans can now drive different material responses.
    // Only converging water darkens a channel. Diffuse sheet flow across
    // an apron can have a large catchment without cutting a stream.
    const channel = smoothstep(1.35,6.6,Math.log2(flow[i]))
      * (.46+.54*smoothstep(.55,1.7,flow[i]/sheet[i]));
    const fan = smoothstep(1,13,fans[i])*(1-smoothstep(.53,1,channel));
    light.set([z>>8,z&255,255*blocked/dirs.length,128+127*channel-128*fan],i*4);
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
