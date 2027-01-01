import { mulberry32 } from '../rng.js';
import { frozenOver } from '../snow-depth.js';
import { Patches, V, ramp, tau } from './field.js';

const { sin, cos, max, min, floor, abs } = Math;
const q = new V(), pos = new V(), forward = new V();
const stride = 0.103;
// How high the middle of a standing bird is over its feet, and of one that lies on the ice, in body lengths.
const STANDS = 0.202, LIES = 0.080;
const windowed = (a,b,edge,t) => ramp(a,a+edge,t)*(1-ramp(b-edge,b,t));

// Walking distance belongs to the body, but the support feet stay in
// absolute ground coordinates. Each foot advances once every other step.
export function stepAt(n, side) {
  const turn = max(0,(n-side)*0.5);
  const completed = floor(turn);
  const swing = min(1,2*(turn-completed));
  const from = max(0,2*completed+side-1);
  const to = min(6,2*completed+side+1);
  return { z: from+(to-from)*ramp(0,1,swing), lift: 0.036*sin(Math.PI*swing)**2 };
}

// Most of the ducks on a shut lake lie down on it once they have walked a little, and are up again before they leave: 0..1.
export function lyingDown(s, age) {
  if (!s.lies) return 0;
  const down = windowed(7.6,s.stay-1.5,1.3,age);
  return s.threat===null ? down : min(down,windowed(7.6,s.stay-1.5,1.3,s.threat))*(1-ramp(0,0.4,age-s.threat));
}

export function roostPose(age, stay, threat = null) {
  const take = threat === null ? age-stay : age-threat-0.44;
  const arrive = max(0,-age);
  const depart = max(0,take);
  const walking = min(7,max(0,((threat === null ? age : min(age,threat))-4)/0.38));
  const left = stepAt(walking,0), right = stepAt(walking,1);
  const walk = stride*(left.z+right.z)*0.5;
  const step = sin(walking*Math.PI)**2;
  const time = arrive+depart;
  const rise = time*(0.23 + 1.62*ramp(0,1.27,time));
  const travel = time*(1.15+4.82*ramp(0,2.1,time))*(arrive ? -1 : 1);
  const wings = max(ramp(0.01,0.6,arrive),ramp(-0.02,0.26,take));
  const settle = 1-ramp(0.01,0.39,time);
  // Face the launch corridor before crouching. A sudden disturbance
  // interrupts grooming from the current pose without snapping the neck.
  const alert = threat===null ? 0 : ramp(0,0.32,age-threat);
  const idle = settle*(1-ramp(-1.32,-0.38,age-stay))*(1-alert);
  const preen = windowed(9.4,13.8,0.94,age%21)*idle;
  const shake = windowed(15,16.3,0.35,age%21)*idle;
  const yaw = (0.32*sin(age*0.71)+0.48*sin(1.38*age+0.63)+0.24*sin(0.28*age))*idle;
  const ready = windowed(-0.44,0.3,0.27,take);
  return {
    left: left.z, right: right.z, rise,
    along: walk+travel, high: 0.202+rise+0.006*step-0.032*ready,
    lz: (left.z*stride-walk)*settle, ly: (left.lift-0.006*step+0.032*ready)*settle,
    rz: (right.z*stride-walk)*settle, ry: (right.lift-0.006*step+0.032*ready)*settle,
    legs: 1-ramp(0.36,1.4,time),
    yaw: yaw*(1-preen) + preen*(2.18+0.16*sin(age*6.2)),
    pitch: 0.081*sin(age*1.1)+preen*(0.91+0.21*sin(age*6.2))+0.084*shake*sin(41*age),
    phase: tau*(age*3.36+shake*0.36*sin(18*age)),
    beat: (1-ramp(1.55,3.8,arrive))+shake*0.09,
    wing: max(wings,shake*(0.16+0.035*sin(age*35))),
    tilt: 0.25*windowed(0,1.3,0.4,arrive)+0.23*ramp(0,0.5,depart),
    alpha: 1-ramp(3.2,5.1,time),
  };
}

function site(p,s) {
  const rand = mulberry32(s.key);
  const shore = s.shore>1.6 && s.shore<17 && !s.wet && s.wood<0.05;
  const duck = s.wet && (s.marsh>0.38 || s.river<4);
  const woods = s.wood>0.32 && s.shore>6 && rand()<0.42;
  if ((!shore && !duck && !woods) || s.steep>0.28 || s.shore<0) return;
  s.kind = duck ? 3 : shore ? 0 : 4;
  const over = duck && s.river<0 && s.water>=s.h-0.01, shut = over && frozenOver(p,s.axis,s.h);
  s.swim = over && !shut;
  // (few of them stay on when it freezes over, and none where nothing has grown for a thousand kilometres)
  if (shut && (rand()>0.42 || (p.beltAt?.(s.axis) ?? abs(s.axis.y))>(p.pal?.capLat || 9)+0.05)) return;
  s.lies = shut && rand()<0.6;
  const a = rand()*tau;
  s.dir = s.east.clone().multiplyScalar(cos(a)).addScaledVector(s.north,sin(a));
  s.origin = s.axis.clone().multiplyScalar(p.R+s.top);
  const delta = point => {
    const h = p.height(point.normalize(),p.fullMaxFreq)-s.top;
    return s.swim ? max(0,h) : h;
  };
  const height = d => delta(q.copy(s.origin).addScaledVector(s.dir,d));
  s.slope = height(0.63)/0.63;
  const cross = q.crossVectors(s.axis,s.dir).normalize().multiplyScalar(0.15).add(s.origin);
  s.bank = delta(cross)/0.15;
  // A 20% crossfall changes the extension at either ankle by 7.4 mm
  // on a gull, still inside the flexion reserve of the two leg segments.
  if (abs(s.bank)>0.20 || abs(s.slope)>0.105 || abs(height(0.31)-s.slope*0.31)>0.01) return;
  for (const d of [-26,-11,-4,4,11,26]) if (height(d) > 0.18*abs(d)) return;
  s.stay = 34+rand()*22;
  s.period = s.stay+26;
  s.phase = rand()*s.period;
  s.threat = null;
  return s;
}

// A planted foot follows the displayed triangle. Collision height is
// the fallback while the terrain mesh streams. A fixed world-space foothold
// must be queried again as its chunk morphs, even when the bird stands still.
const surface = { normal:new V() }, across = new V();
function footResidual(p,s,size,step,leg,offset) {
  const cache = s.contacts ??= [];
  const lateral = leg ? 0.037 : -0.037;
  const sample = i => {
    const key = 2*i+leg;
    const along = i*stride+offset;
    q.copy(across).multiplyScalar(lateral*size)
      .addScaledVector(s.dir,(along+0.004)*size).add(s.origin).normalize();
    surface.normal.copy(s.axis);
    const shown = p.lod?.renderedRadiusAt?.(q,surface);
    // Extremely coarse tiles can sit metres from the landing site.
    if (shown!=null && Math.abs(shown-p.R-s.top)<0.45) {
      const n = surface.normal;
      const up = max(0.7,n.dot(s.axis));
      s.toeSlope += max(-0.34,min(0.34,-n.dot(s.dir)/up));
      s.toeBank += max(-0.34,min(0.34,-n.dot(across)/up));
      s.samples++;
      return (shown-p.R-s.top)/size-(s.slope*along+s.bank*lateral+.001);
    }
    if (cache[key]===undefined) {
      const ground = p.height(q,p.fullMaxFreq)-s.top;
      cache[key] = ground/size-(s.slope*along+s.bank*lateral+.001);
    }
    return cache[key];
  };
  const i = floor(step), a = sample(i);
  return step===i ? a : a+(step-i)*(sample(i+1)-a);
}

export class Roost {
  constructor() {
    this.patches = new Patches('strand',17,51,site);
  }

  update(f, visibility, models) {
    if (f.height>44 || (f.speed>110 && !f.observer)) return;
    for (const s of this.patches.around(f)) {
      const model = models[s.kind];
      if (!model) continue;
      const size = model.spec.size;
      pos.subVectors(s.origin,f.eye);
      const distance = pos.length();
      const range = s.kind===4 ? 51-28*ramp(0.23,0.54,f.focal) : 51;
      if (distance>=range) continue;
      // Test the whole approach corridor before a bird comes into view.
      // Checking just its current centre would make it blink at trunks.
      if (s.wood>0.14 && f.treesNear && s.clear===undefined) {
        s.clear = true;
        for (const tree of f.treesNear(f.p,s.origin,23)) {
          q.subVectors(tree.root,s.origin);
          const z = q.dot(s.dir), y = q.dot(s.axis);
          if (abs(z)>16) continue;
          const across = q.addScaledVector(s.dir,-z).addScaledVector(s.axis,-y).length();
          const radius = 0.62*abs(z)+1>y+tree.base*tree.height ? tree.crown : tree.radius;
          if (across<radius+size*0.64) { s.clear=false; break; }
        }
      }
      if (s.clear===false) continue;
      const t = f.t+s.phase, cycle = floor((t+6)/s.period);
      const age = t-cycle*s.period;
      if (s.cycle!==cycle || f.dt<0 || f.dt>0.75) {
        s.threat = null;
        s.cycle = cycle;
      }
      if (!f.observer && s.threat===null && age>=0 && age<s.stay && f.dt>0) {
        if ((f.walking && distance < (f.running ? 14 : s.kind===4 ? 3.1 : s.kind===3 ? 5.2 : 3.8)) ||
            (f.hasShip && f.ship.distanceTo(pos)<32 && f.speed>1)) s.threat = age;
      }
      const m = roostPose(age,s.stay,s.threat);
      const alpha = m.alpha*visibility*(1-ramp(0.7*range,range,distance));
      if (alpha<=0.003) continue;
      const flight = ramp(0,0.65,m.rise);
      const walk = max(0,min(0.62,m.along));
      const along = walk*size+(m.along-walk)*(s.kind===4 ? 0.5 : 1);
      const lift = s.slope*walk*size;
      const feet = size*(s.kind===3 ? -0.094 : s.kind===4 ? -0.025 : 0);
      const down = lyingDown(s,age);
      const body = s.swim ? 0.046+0.009*sin(f.t*2.7+s.phase) : STANDS+(LIES-STANDS)*down;
      const height = body*size+(m.high-STANDS)*(size+flight*((s.kind===4 ? 1.65 : 1)-size));
      pos.addScaledVector(s.dir,along).addScaledVector(s.axis,height+lift+feet*s.slope);
      if (!f.sees(pos,size*1.1) || (f.hasShip && f.ship.distanceTo(pos)<14)) continue;
      forward.copy(s.dir).addScaledVector(s.axis,m.tilt).normalize();
      const cadence = s.kind===4 ? 2.82 : s.kind===3 ? 1.54 : 1;
      // (the feet stay where they are as the body comes down between them)
      const fold = min(0.14,(STANDS-LIES)*down);
      let left = fold+m.ly+m.lz*s.slope-0.037*s.bank;
      let right = fold+m.ry+m.rz*s.slope+0.037*s.bank;
      const weight = s.swim ? 0 : (1-ramp(7,15,distance*f.focal/size))*(1-flight);
      let incline = 0, cant = 0;
      if (weight>0) {
        across.crossVectors(s.axis,s.dir);
        s.toeSlope = s.toeBank = s.samples = 0;
        const dl = weight*footResidual(f.p,s,size,m.left,0,feet/size);
        const dr = weight*footResidual(f.p,s,size,m.right,1,feet/size);
        // Keep the nominal leg length when a tile moves under both feet.
        const heave = (dl+dr)*.5;
        pos.addScaledVector(s.axis,heave*size);
        left += dl-heave;
        right += dr-heave;
        incline = Math.atan(s.samples ? s.toeSlope/s.samples : s.slope)*weight;
        cant = Math.atan(s.samples ? s.toeBank/s.samples : s.bank)*weight;
      }
      model.emit(pos,size,forward,0,(m.phase*cadence)%tau,m.beat,m.wing,alpha,s.swim ? ramp(0,0.18,flight)*m.legs : m.legs*(1-ramp(0.6,1,down)),m.yaw,m.pitch,
        m.lz,left,m.rz,right,s,incline,cant);
    }
  }
}
