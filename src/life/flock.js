import { Vector3 } from 'three';
import { makeRng } from '../rng.js';

const v = () => new Vector3();
const tau = 2*Math.PI;
const saturate = x => Math.min(1, Math.max(0,x));
const ease = t => t*t*(3-2*t);
const vec = a => Array.isArray(a) && a.length===3 && a.every(Number.isFinite);

// The same validation and random stream are used by the CLI and the game.
// No state is advanced on frame ticks. A seek or resumed cut has the same birds.
export function flockSettings(f, seed='cinema') {
  const fail = field => { throw Error('Invalid cinema flock '+field); };
  if (!f || typeof f!=='object' || Array.isArray(f)) fail('description');
  const spec = { species:'goose', count:21, formation:'v', speed:17.1, seed, follow:0, soar:0, ...f };
  for (const k in spec) {
    if (!['species','count','formation','speed','seed','follow','soar','start','heading','path'].includes(k)) fail(k);
  }
  if (spec.species!=='goose') fail('species');
  if (!Number.isInteger(spec.count) || spec.count<15 || spec.count>40) fail('count');
  if (!['v','line','uneven'].includes(spec.formation)) fail('formation');
  if (!Number.isFinite(spec.speed) || spec.speed<10 || spec.speed>28) fail('speed');
  if (!Number.isInteger(spec.follow) || spec.follow<0 || spec.follow>=spec.count) fail('follow');
  if (!Number.isFinite(spec.soar) || spec.soar<0 || spec.soar>1) fail('soar');
  if (typeof spec.seed!=='string' && !Number.isFinite(spec.seed)) fail('seed');
  if (spec.path!==undefined) {
    if (f.start!==undefined || f.heading!==undefined || !Array.isArray(spec.path)
        || spec.path.length<2 || !spec.path.every(vec)) fail('path');
    for (let i=1; i<spec.path.length; i++) {
      const a = spec.path[i-1], b = spec.path[i];
      if (Math.hypot(a[0]-b[0],a[2]-b[2])<1) fail('path segment');
    }
  } else if (!vec(spec.start) || !Number.isFinite(spec.heading)) fail('start or heading');
  return spec;
}

function guide(spec) {
  if (!spec.path) {
    const heading = spec.heading*Math.PI/180;
    return s => [spec.start[0]+s*Math.sin(heading),spec.start[1],spec.start[2]+s*Math.cos(heading)];
  }
  const points = spec.path.map(a=>v().fromArray(a));
  const dist = [0];
  for (let i=1; i<points.length; i++) {
    dist.push(dist[i-1]+points[i].distanceTo(points[i-1]));
  }
  const tangent = points.map((_,i)=>v().subVectors(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)]).normalize());
  return s => {
    if (s<=0) return points[0].clone().addScaledVector(tangent[0],s).toArray();
    const i = dist.findIndex(d=>d>s);
    if (i<0) return points.at(-1).clone().addScaledVector(tangent.at(-1),s-dist.at(-1)).toArray();
    const d = dist[i]-dist[i-1], t = (s-dist[i-1])/d;
    return points[i-1].clone().lerp(points[i],ease(t))
      .addScaledVector(tangent[i-1],d*t*(1-t)*(1-t)).addScaledVector(tangent[i],-d*t*t*(1-t)).toArray();
  };
}

function formation(spec) {
  const rng = makeRng('bar-headed:'+spec.seed);
  const { count } = spec;
  const left = spec.formation==='v' ? Math.floor(count/2)
    : spec.formation==='uneven' ? Math.floor(count*0.29) : 0;
  const sign = rng()<0.5 ? 1 : -1;
  const birds = [];
  let x = 0, depth = 0, drift = 0;
  for (let i=0; i<count; i++) {
    if (i===left+1) x = depth = drift = 0;
    if (i) {
      // A goose span is ~1.55 m. Slight overlap of successive wingtips
      // and variable longitudinal spacing, loosely based on Maeng et al.
      x += 1.24+0.32*rng();
      depth += 2.85+1.35*rng();
      drift = drift*0.74+1.12*(rng()-0.5);
    }
    birds.push({
      id:i, x:x*(i<=left ? sign : -sign), depth, drift, seed:rng()*tau,
      size:0.953+0.087*rng(), period:12+9*rng(), glide:rng()*18,
      pos:v(), dir:v(), up:v(), side:v(), bank:0, phase:0, beat:1,
    });
  }
  return birds;
}

function surfaceHeight(p, n) {
  return Math.max(p.hasLiquid ? p.seaLevel : -Infinity,p.height(n,p.fullMaxFreq));
}

const step = 14, margin = 230;
// Build a swept corridor on the rotating body. Interactive planning yields
// between terrain samples. The offline director can drain it before pre-roll.
export function* planRoute(p, axis, spec, duration, above='plane') {
  const birds = formation(spec);
  yield;
  const east = v().set(-axis.z,0,axis.x);
  if (!east.lengthSq()) east.x = 1;
  east.normalize();
  const north = v().crossVectors(axis,east);
  const path = guide(spec);
  const base = above==='sea' ? p.seaLevel||0 : above==='ground' ? 0 : surfaceHeight(p,axis);
  const low = Math.min(...birds.map(b=>b.x))-1.6;
  const high = Math.max(...birds.map(b=>b.x))+1.6;
  const rows = [], n = v(), side = v(), points = [];
  const count = Math.ceil((duration*spec.speed+2*margin)/step);
  for (let i=0; i<=count; i++) {
    const s = i*step-margin;
    const [x,y,z] = path(s), [x2,,z2] = path(s+1);
    const dir = axis.clone().multiplyScalar(p.R).addScaledVector(east,x).addScaledVector(north,z).normalize();
    const center = surfaceHeight(p,dir);
    yield;
    let floor = center;
    side.copy(north).multiplyScalar(x2-x).addScaledVector(east,z-z2).normalize();
    const samples = Math.ceil((high-low)/10);
    for (let j=0; j<=samples; j++) {
      n.copy(dir).addScaledVector(side,(low+(high-low)*j/samples)/p.R).normalize();
      floor = Math.max(floor,surfaceHeight(p,n));
      yield;
    }
    rows.push(Math.max(floor+19,(above==='ground' ? center : base)+y));
    points.push(dir);
  }
  // The climb begins well before the highest point of a ridge. A symmetric
  // filter on the envelope removes the corners without falling below it.
  for (let i=1; i<=count; i++) rows[i] = Math.max(rows[i],rows[i-1]-step*0.18);
  for (let i=count-1; i>=0; i--) rows[i] = Math.max(rows[i],rows[i+1]-step*0.18);
  for (let i=0; i<=count; i++) {
    let h = 0;
    for (let k=-6; k<=6; k++) h += (7-Math.abs(k))*rows[Math.min(count,Math.max(0,i+k))];
    points[i].multiplyScalar(p.R+Math.max(rows[i],h/49));
    if (i%32===31) yield;
  }
  return new Flyway(spec,points,birds);
}

export function prepareRoute(...args) {
  const plan = planRoute(...args);
  let sample;
  do sample = plan.next(); while (!sample.done);
  return sample.value;
}

class Flyway {
  constructor(spec,points,birds) {
    this.spec = spec;
    this.points = points;
    this.birds = birds;
    this.derivative = v();
    this.curvature = v();
    this.freq = 4.86+0.18*Math.cos(birds[0].seed);
    this.rotation = 48+8*Math.sin(birds[1].seed);
  }

  at(t) {
    if (t===this.time) return this.birds[this.spec.follow];
    this.time = t;
    const { birds, spec, points, derivative, curvature } = this;
    const advance = t*spec.speed, period = this.rotation;
    const cycle = (t+period*0.32)/period, change = ease(saturate((cycle-Math.floor(cycle)-0.84)/0.16));
    const swap = Math.floor(cycle)%2 ? 1-change : change;
    for (const b of birds) {
      // Only the two leaders change slots. The relieved bird crosses
      // underneath the other, briefly increasing vertical separation.
      const exchange = b.id<2 ? swap : 0;
      const neighbor = b.id<2 ? birds[1-b.id] : b;
      const offset = b.x+(neighbor.x-b.x)*exchange;
      const depth = b.depth+(neighbor.depth-b.depth)*exchange;
      const lapse = Math.sin(0.257*t+b.seed);
      const late = b.id>1 ? 1.15*Math.pow(Math.max(0,lapse),10) : 0;
      const s = advance-depth-late+0.12*Math.sin(1.026*t+b.seed);
      const u = (s+margin)/step;
      const i = Math.max(1,Math.min(points.length-3,Math.floor(u)));
      const a = points[i-1], c = points[i], d = points[i+1], e = points[i+2];
      const f = u-i, f2 = f*f, f3 = f*f2;
      b.pos.copy(c).lerp(d,ease(f)).addScaledVector(derivative.subVectors(d,a),0.5*(f3-2*f2+f))
        .addScaledVector(curvature.subVectors(e,c),0.5*(f3-f2));
      b.dir.subVectors(d,c).multiplyScalar(6*f*(1-f))
        .addScaledVector(derivative,0.5*(3*f2-4*f+1)).addScaledVector(curvature,0.5*(3*f2-2*f)).normalize();
      b.up.copy(b.pos).normalize();
      b.side.crossVectors(b.up,b.dir).normalize();
      const slope = curvature.sub(derivative).dot(b.side)/(2*step*step);
      const wave = 0.62*t-0.089*depth;
      const cross = 0.12*Math.sin(wave+b.seed)+0.23*Math.sin(wave*0.51);
      const height = 0.55*Math.sin(wave)+0.17*Math.sin(0.73*t+b.seed)+0.27*b.drift
        + (b.id ? 1 : -1)*4.6*exchange*(1-exchange);
      b.pos.addScaledVector(b.side,offset+cross).addScaledVector(b.up,height);
      b.up.copy(b.pos).normalize();
      b.dir.addScaledVector(b.up,(0.34*Math.cos(wave)+0.12*Math.cos(0.73*t+b.seed))/spec.speed)
        .addScaledVector(b.side,0.005*Math.cos(wave+b.seed)).normalize();
      b.bank = Math.max(-0.45,Math.min(0.45,-slope*spec.speed*spec.speed/9.81))+0.042*Math.sin(wave+b.seed);
      // Delayed wingbeat at the wake position, with gradual individual phase drift.
      b.phase = tau*this.freq*(t-depth/spec.speed) + 1.03*Math.sin(0.96*t+b.seed)+0.57*Math.sin(b.seed+wave);
      const glide = Math.abs((t+b.glide)%b.period-b.period*0.5);
      b.beat = (0.95+0.05*Math.cos(b.seed+0.7*t))*ease(saturate((glide-0.24)/0.35));
      // On rising air most of them hold their wings out, and a few beats now and then run back along the line.
      if (spec.soar) {
        const turn = (t+0.052*depth+0.5*Math.sin(b.seed))/9.4+0.31, part = turn-Math.floor(turn), some = (1-spec.soar)*0.5+0.09;
        b.beat *= 1-spec.soar*(1-ease(saturate(part/0.05))*ease(saturate((some-part)/0.05)));
      }
      b.aim = 0.070*Math.sin(0.81*t+b.seed);
    }
    return birds[spec.follow];
  }
}
