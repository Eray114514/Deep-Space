import { hash3i, mulberry32, strHash32 } from '../rng.js';
import { V, ramp } from './field.js';
import { planRoute } from './flock.js';
import { FeatherDraw } from './feather-draw.js';

const tile = 2350, period = 630, length = 4000;
const center = new V(), pos = new V();

export class Migration {
  constructor(parent) {
    this.draw = new FeatherDraw(parent);
  }

  async preload() {
    await Promise.all([0,1,2].map(n=>this.draw.load(n)));
    // A cold browser can still be compiling the first visible pass after
    // pre-roll. Only offline shots can afford to block on that pipeline.
    for (const { mesh } of this.draw.levels) mesh.material.userData.wgslWorld.firstDrawRequired = true;
  }

  hide() {
    this.draw.finish();
    this.route = this.task = this.body = null;
  }

  // Flights belong to planet-fixed corridors and time windows. Crossing a
  // grid boundary never relocates an existing flock. Search neighbouring
  // corridors well before their closest approach to the observer.
  seek(f) {
    this.next = f.t+1.5;
    const { p } = f;
    const q = center.copy(f.up).multiplyScalar(p.R/tile);
    const x = Math.round(q.x), y = Math.round(q.y), z = Math.round(q.z);
    const seed = strHash32(p.seed+':life:flyways');
    const density = 1-0.77*ramp(0.13,0.65,f.sun);
    let best = Infinity, chosen;
    for (let i=x-2; i<=x+2; i++) for (let j=y-2; j<=y+2; j++) for (let k=z-2; k<=z+2; k++) {
      if (Math.abs(Math.sqrt(i*i+j*j+k*k)*tile-p.R)>tile*0.49) continue;
      const key = hash3i(i,j,k,seed), phase = f.t+key%period;
      const age = phase%period;
      if (age<0 || age>length/16) continue;
      const rng = mulberry32(key^Math.floor(phase/period));
      if (rng()>density) continue;
      const speed = 16+2.6*rng(), along = age*speed-length/2;
      if (along>length/2) continue;
      const axis = new V(i,j,k).normalize();
      const east = new V(-axis.z,0,axis.x).normalize();
      const north = new V().crossVectors(axis,east);
      const yaw = 6.283185*rng(), dx = Math.sin(yaw), dz = Math.cos(yaw);
      // Search on the sphere first. Measuring from a sea-level chord
      // would exclude the entire high plateau before probing the route.
      const distance = p.R*pos.copy(axis).multiplyScalar(p.R)
        .addScaledVector(east,dx*along).addScaledVector(north,dz*along).normalize().distanceTo(f.up);
      if (distance>=best || distance>1390) continue;
      const h = 88+285*rng(), path = [];
      for (let n=-3; n<=3; n++) {
        const a = n*length/6, b = 105*(rng()-0.5);
        path.push([dx*a+dz*b,h+30*rng(),dz*a-dx*b]);
      }
      const spec = { speed, count:15+Math.floor(26*rng()), seed:key, path, follow:0,
        formation:['line','v','v','uneven'][Math.floor(rng()*4)] };
      best = distance;
      chosen = { spec, axis, age };
    }
    if (chosen) {
      this.start = f.t-chosen.age;
      this.duration = length/chosen.spec.speed;
      this.task = planRoute(p,chosen.axis,chosen.spec,this.duration,'ground');
      this.draw.request(0);
    }
  }

  update(f) {
    const shot = f.capture;
    if (shot && !shot.flock) return this.hide();
    const weather = f.weather;
    const calm = f.day*f.calm*(1-ramp(14,22,weather.windSpeed ?? f.wind.length()));
    if (calm<0.001 || weather.precipitationKind==='snow' && weather.precipitation>0.08) return this.hide();
    let route = shot?.flock, t = shot?.t, alpha = calm;
    if (!route) {
      if (!f.biotic || f.height>1800) return this.hide();
      if (this.body!==f.p || f.dt<0 || f.dt>4) {
        this.hide();
        this.body = f.p;
        this.next = -Infinity;
      }
      if (this.route && (f.t>this.start+this.duration ||
          this.route.at(f.t-this.start).pos.distanceToSquared(f.eye)>1800**2)) this.route = null;
      if (!this.route && !this.task && f.t>=this.next) this.seek(f);
      if (this.task) {
        const deadline = performance.now()+0.135;
        for (let i=0; i<16; i++) {
          const r = this.task.next();
          if (r.done) {
            this.route = r.value;
            this.task = null;
            this.reveal = f.t;
            break;
          }
          if (performance.now()>=deadline) break;
        }
      }
      route = this.route;
      t = f.t-this.start;
      alpha *= ramp(0,3.8,f.t-this.reveal)*ramp(0,6,t)*ramp(0,7,this.duration-t);
    }
    if (route) {
      route.at(t);
      for (const b of route.birds) {
        pos.subVectors(b.pos,f.eye);
        if (!f.sees(pos,1.1)) continue;
        const distance = pos.length();
        const opacity = alpha*(1-ramp(690,1070,distance));
        if (opacity<=0.001) continue;
        if (opacity>0.3) f.sighted.geese.push(pos.x,pos.y,pos.z);
        const d = distance*f.focal/b.size;
        if (d<94) this.draw.request(1);
        if (d<24) this.draw.request(2);
        const lod = d<6.2 && this.draw.levels[2] ? 2 : d<36 && this.draw.levels[1] ? 1 : 0;
        const mix = lod===2 ? ramp(4.5,6.2,d) : lod===1 ? ramp(27,36,d) : 0;
        this.draw.put(lod,b.id,pos,b.size,b.dir,b.bank,b.phase,b.beat,opacity,mix,b.aim);
        if (mix>0) this.draw.put(lod-1,b.id,pos,b.size,b.dir,b.bank,b.phase,b.beat,opacity,-mix,b.aim);
      }
    }
    // The global ground probe describes soil. In a snow basin a large
    // part of the lower hemisphere is much brighter than the local soil.
    const snow = route && f.p.snowWeightAt
      ? f.p.snowWeightAt(f.up, f.eye.length()-f.p.R-f.height) : 0;
    this.draw.finish(f.up,snow);
  }
}
