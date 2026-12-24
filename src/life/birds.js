import { mulberry32 } from '../rng.js';
import { Patches, V, habitat, ramp, tau } from './field.js';
import { Plumage } from './bird-draw.js';
import { Roost } from './roost.js';
import { birds } from './bird-model.js';

const GULL = 0, FLOCK = 1, HAWK = 2, DUCK = 3, TIT = 4;
const { sin, cos, max, min, atan2 } = Math;
const q = new V(), pos = new V(), forward = new V(), right = new V(), away = new V(), base = new V();

function territory(p, s) {
  const rand = mulberry32(s.key);
  const coast = s.shore > -160 && s.shore < 17 && !s.wet;
  const high = s.steep > 0.26 || s.h > 1150 || s.wood > 0.45;
  if (s.shore < -160 || (high && !coast && rand() > 0.46)) return;
  const kind = coast ? GULL : high ? HAWK : FLOCK;
  if (kind === FLOCK && (s.wet || rand() < 0.37)) return;
  const count = kind === GULL ? 2 + Math.floor(3 * rand()) : kind === HAWK ? 1 + +(rand() < 0.12) : 14 + Math.floor(11 * rand());
  const radius = kind === HAWK ? 67 : kind === GULL ? 38 : 57;
  const reach = radius + (kind === FLOCK ? 21 : 12);
  // Fly a broad contour above the highest bank on the circuit. Do not
  // follow individual samples with the bird (a sharp ridge makes it jump).
  let roof = s.top, trees = s.wood;
  for (let j = 0; j < 9; j++) {
    const a = j * tau / 9;
    q.copy(s.axis).multiplyScalar(p.R).addScaledVector(s.east, cos(a) * reach).addScaledVector(s.north, sin(a) * reach).normalize();
    const h = p.height(q);
    roof = max(roof, h);
    if (h > p.seaLevel + 2) trees = max(trees, p.woodlandCover(q, p.landT(h), p.landMoisture(q), p.fullMaxFreq));
  }
  const altitude = roof + (kind === HAWK ? 67 : kind === FLOCK ? 31 : 19) + 32 * ramp(0.03,0.28,trees);
  s.center = s.axis.clone().multiplyScalar(p.R + altitude);
  s.kind = kind;
  s.radius = radius;
  s.start = rand() * tau;
  s.rate = (rand() > 0.5 ? 1 : -1) * (kind === HAWK ? 0.174 : kind === GULL ? 0.264 : 0.223);
  s.members = members(rand, count);
  return s;
}

function members(rand, n) {
  return Array.from({ length: n }, (_, j) => ({
    x: (rand() - 0.5) * 2, y: (rand() - 0.5) * 2,
    z: (j + rand()) / n * 2 - 1, phase: rand() * tau,
    weight: 0.9 + rand() * 0.22, lag: rand() * 0.54,
  }));
}

function draw(batch, f, kind, b, bank, alpha, effort = 0, spread = 1, airborne = 1) {
  const dist = pos.length(), ship = f.hasShip ? f.ship.distanceTo(pos) : 1e5;
  const clearance = min(dist, ship - 16);
  alpha *= ramp(17, 26, ship);
  if (!f.observer) alpha *= ramp(0.35,1.3,dist);
  if (alpha < 0.003) return;
  // Waterbirds have to run on the water before the evasive climb.
  const flee = f.observer ? 0 : airborne * (1 - ramp(16, 45, clearance));
  if (flee > 0) {
    away.copy(pos);
    if (ship - 16 < dist) away.sub(f.ship);
    away.normalize().addScaledVector(f.up, 0.8);
    pos.addScaledVector(away, 8 * flee);
    forward.addScaledVector(away, 0.52 * flee).normalize();
    effort = max(effort, flee);
  }

  if (!f.sees(pos, 2)) return;
  const hawk = kind === HAWK, gull = kind === GULL;
  const hz = hawk ? 2.2 : gull ? 3.12 : kind === DUCK ? 5.3 : 6.7;
  const t = f.t / b.weight, phase = hz * tau * t + b.phase + 0.42 * sin(t*2.7 + b.phase);
  const beat = max(effort, ramp(hawk ? 0.94 : gull ? 0.43 : -0.62, 1, sin(t * (hawk ? 0.35 : gull ? 0.89 : 2.52) + b.phase))) * spread;
  const size = birds[kind].size*b.weight;
  const legs = kind===DUCK ? 1-ramp(0,0.65,spread) : 0;
  batch[kind].emit(pos,size,forward,bank,phase%tau,beat,spread,alpha,legs);
}

function circle(batch, f, s, visibility) {
  const { t } = f, { east, north, axis, rate, kind } = s;
  base.subVectors(s.center, f.eye);
  const range = kind === HAWK ? 260 : 197;
  const alpha = visibility * (1 - ramp(range * 0.65, range, base.length()));
  if (alpha < 0.003 || !f.sees(base,2*s.radius+32)) return;
  const flock = kind === FLOCK, hawk = kind === HAWK;
  for (const b of s.members) {
    // The turn travels along the column. Birds on the inside cut in first.
    const a = s.start + rate*t + b.z * (flock ? 0.29 : 1.55) + b.x * 0.06;
    const w = 0.5 + 0.5*sin(0.83*t + 1.7*b.z + s.start);
    const r = s.radius + b.x * (flock ? 3 + 8*w : 8);
    const bend = flock ? 0.32 : 0.07;
    const x = cos(a)*r, y = (sin(a)*0.82 + bend*sin(2*a))*r;
    const dx = -sin(a)*rate*r, dy = (0.82*cos(a) + 2*bend*cos(2*a))*rate*r;
    const h = hawk ? 17 : flock ? 5 : 3.8;
    const lift = a * 1.63 + b.phase * (flock ? 0.08 : 0.42);
    const bob = 1.23*t+b.phase;
    const z = h*sin(lift) + b.y*(flock ? 2.8+2*w : 4) + 0.72*sin(bob);
    pos.copy(base).addScaledVector(east,x).addScaledVector(north,y).addScaledVector(axis,z);
    forward.copy(east).multiplyScalar(dx).addScaledVector(north,dy)
      .addScaledVector(axis, h*1.63*rate*cos(lift)+0.88*cos(bob)).normalize();
    const turn = rate * (dx * (-0.82*sin(a) - 4*bend*sin(2*a)) + dy*cos(a)) * rate*r;
    const bank = atan2(turn, 9.81 * Math.hypot(dx,dy)) + 0.06*sin(bob);
    draw(batch, f, kind, b, bank, alpha);
  }
}

function flush(f, start, heading, wet, seed) {
  const { p, up, t } = f;
  const rand = mulberry32(seed);
  const side = new V().crossVectors(up,heading).normalize();
  const origin = start.clone();
  const floor = habitat(p, origin);
  if (wet ? !(floor.wet && floor.water >= floor.h - 0.05) : floor.wood < 0.32) return;
  const level = wet ? floor.water + 0.09 : floor.h + 36;
  origin.setLength(p.R + level);
  // Climb faster than the hillside. Reject a blocked take-off run.
  let slope = wet ? 0.38 : 0.48;
  for (const d of [5, 14, 30, 52, 77]) {
    const g = habitat(p, q.copy(origin).addScaledVector(heading, d));
    slope = max(slope, (g.top + (g.wood > 0.24 && !g.wet ? 34 : 1) - level) / d);
  }
  if (slope > 0.91) return;
  return { origin, side, heading: heading.clone(), wet, slope, start: t,
    members: members(rand, wet ? 5 : 17) };
}

export class Birds {
  constructor(parent,enabled) {
    this.batch = birds.map(spec=>enabled.has(spec.name) ? new Plumage(parent,spec) : null);
    // Build the shared meshes once during load. Crossing a LOD boundary
    // must not run a loft generator on the frame presenting the bird.
    for (const model of this.batch) if (model) for (let i=0;i<3;i++) model.level(i);
    this.roost = new Roost();
    this.patches = new Patches('birds', 178, 260, territory);
    this.last = new V();
    this.dir = new V();
    this.next = 0;
  }

  hide() {
    for (const model of this.batch) if (model) for (const draw of model.levels) if (draw) draw.mesh.visible = false;
    this.event = null;
    this.planet = null;
  }

  update(f) {
    const visibility = f.day * f.calm * (1 - ramp(125, 320, f.height));
    if (!f.biotic || visibility < 0.003) return this.hide();
    for (const model of this.batch) if (model) model.focal = f.focal;
    if (this.batch[GULL] || this.batch[TIT] || this.batch[DUCK]) this.roost.update(f,visibility,this.batch);
    for (const s of this.patches.around(f)) if (this.batch[s.kind]) circle(this.batch, f, s, visibility);
    if (this.planet !== f.p || f.dt < 0 || f.dt > 0.5 || this.last.distanceTo(f.eye) > 160) {
      this.last.copy(f.eye);
      this.event = null;
      this.next = f.t;
      this.planet = f.p;
    }
    const distance = this.last.distanceTo(f.eye);
    if (!f.observer && f.dt > 0 && distance > (f.walking ? 1.1 : 9)) {
      const travel = this.dir.subVectors(f.eye,this.last).projectOnPlane(f.up).normalize();
      this.last.copy(f.eye);
      if (f.height < 80 && f.t >= this.next && travel.lengthSq() > 0.9 && f.speed < 250) {
        const far = f.walking ? 29 : min(134,58+f.speed*0.68);
        const site = q.copy(f.eye).addScaledVector(travel,far).clone();
        const g = habitat(f.p, site);
        const wet = g.wet && f.height < 36;
        if (wet ? this.batch[DUCK] : this.batch[TIT] && !f.walking && f.speed > 15 && g.wood > 0.32) {
          const seed = this.patches.seed ^ Math.floor(f.t);
          const turn = ((seed & 1) ? 1 : -1) * (wet ? 0.62 : 0.94);
          if (!f.walking) site.addScaledVector(right.crossVectors(f.up,travel), Math.sign(turn) * 23);
          const event = flush(f, site, travel.applyAxisAngle(f.up,turn), wet, seed);
          if (event) {
            this.event = event;
            this.next = f.t + (wet ? 23 : 12);
          }
        }
      }
    }
    if (this.event) {
      const { start, wet, origin, side, heading, members, slope } = this.event;
      const age = f.t - start;
      base.subVectors(origin, f.eye);
      for (const b of members) {
        const a = max(0,age - b.lag - (wet ? 0.64 : 0.15));
        const d = 13*(a - 0.45*(1-Math.exp(-a/0.45)));
        const z = d*slope + (wet ? 0 : 1.8*b.y) + (2.7+b.y)*ramp(0,1.3,a);
        pos.copy(base).addScaledVector(heading,d + b.z*(wet ? 1.8 : 5))
          .addScaledVector(side, b.x*((wet ? 2 : 5)+0.18*d)).addScaledVector(f.up,z);
        forward.copy(heading).addScaledVector(side,0.18*b.x).addScaledVector(f.up,slope*ramp(0,0.4,a)).normalize();
        const alpha = visibility*ramp(0,0.36,age)*(1-ramp(4.5,6.1,age));
        draw(this.batch,f,wet ? DUCK : TIT,b,0.14*b.x,alpha,1,wet ? ramp(0,0.18,a) : 1,wet ? ramp(0.19,1.58,a) : 1);
      }
      if (age > 6.1) this.event = null;
    }
    for (const model of this.batch) model?.finish(f.up);
  }
}
