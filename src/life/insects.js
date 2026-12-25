import { Batch, Patches, V, geometry, ramp, tau } from './field.js';
import { mulberry32 } from '../rng.js';
import { Pollinator } from './insect-model.js';
import { anchor } from './perches.js';

const { sin, cos, max, min, floor, abs } = Math;
const pos = new V(), perch = new V(), base = new V(), facing = new V(), right = new V(), axial = new V();

export function specks() {
  return geometry([-1,-1,0,1,-1,0,1,1,0,-1,1,0],[0,1,2,0,2,3]);
}

const moteShader = /* wgsl */`
@vertex fn vs(i: In) -> Out {
  let eye = normalize(-i.pos.xyz);
  let right = normalize(cross(U.up.xyz+0.001*i.f.xyz,eye));
  let p = i.pos.xyz+i.pos.w*(right*i.p.x+cross(eye,right)*i.p.y);
  return placed(p,i.color.xyz,i.r.w,i.color.w,0.82,1.0,i.p.xy);
}
`;

function settle(p,s) {
  const rand = mulberry32(s.key);
  if (s.shore < -0.3 || s.steep>0.38 || s.wood>0.76 || s.moisture<0.08 || s.h>2200) return;
  s.dragon = s.wet || abs(s.shore)<3;
  s.swarm = s.wet || s.wood>0.1 || s.dragon;
  s.origin = s.axis.clone().multiplyScalar(p.R+s.top+0.37+0.19*rand());
  s.phase = rand()*tau;
  s.period = 9+8*rand();
  s.count = s.swarm ? 8+floor(13*rand()) : 0;
  s.hasAdult = rand()<(s.dragon ? 0.39 : 0.23);
  return s;
}

export function insectMotion(dragon,t,phase,flight) {
  if (dragon) return 0.072+0.04*sin(phase)+flight*(0.16+0.36*sin(t*tau*31+phase));
  return 0.16+(1-flight)*(0.48+0.47*sin(t*1.52+phase))+flight*(0.35+0.83*sin(t*tau*8.6+phase));
}

export class Insects {
  constructor(parent,enabled) {
    this.enabled = enabled;
    this.inspection = { remaining:0, pending:false };
    this.patches = new Patches('pollinators',4.7,14,settle);
    this.adults = ['butterfly','dragonfly'].map(name=>enabled.has(name)
      ? new Pollinator(parent,name) : null);
    this.points = new Batch(parent,'gnats',specks(),440,moteShader);
  }
  hide() {
    this.points.mesh.visible = false;
    for (const batch of this.adults) batch?.finish();
  }
  update(f) {
    const warmth = ramp(277,288,f.weather.temperatureK??291);
    const good = f.calm*warmth*(1-ramp(5,14,f.height))*(1-ramp(6,14,f.wind.length()));
    if (good<0.003 || !f.biotic || (!f.observer && f.speed>24)) return this.hide();
    const night = this.enabled.has('fireflies') ? (1-ramp(-0.2,0.02,f.sun))*ramp(283,292,f.weather.temperatureK??292) : 0;
    const motes = this.enabled.has('gnats') ? ramp(0.01,0.12,f.sun)*(1-ramp(0.32,0.59,f.sun)) : 0;
    if (night+motes<0.005 && (f.day===0 || (!this.adults[0] && !this.adults[1]))) return this.hide();
    this.inspection.remaining = 768;
    for (const s of this.patches.around(f)) {
      base.subVectors(s.origin,f.eye);
      const distance = base.length();
      if (distance>14 || !f.sees(base,3.8)) continue;
      const { phase, east, north, axis, dragon } = s;
      const { t } = f;
      if (s.hasAdult && f.day>0 && this.adults[+dragon]) {
        const a = t*tau/s.period+phase;
        const startled = f.observer ? 0 : 1-ramp(0.55,f.running ? 4.7 : 1.91,distance);
        // Resolve an actual near plant before the settling pass. In a bare
        // patch or above open water the insect keeps flying.
        const landed = distance<5.6 && anchor(f,s,perch,this.inspection);
        const support = landed ? 1-ramp(1.82,2.68,perch.distanceTo(f.eye)) : 0;
        const flight = 1-support*(1-max(startled,ramp(-0.46,0.37,sin(a))));
        const bend = flight*0.46*sin(2*a);
        const turn = phase+bend;
        facing.copy(east).multiplyScalar(cos(turn)).addScaledVector(north,sin(turn));
        right.crossVectors(axis,facing);
        const dart = dragon ? Math.tanh(2.4*sin(2.1*t+phase)) : sin(t*2.7+phase);
        pos.copy(base).addScaledVector(facing,flight*(0.51+0.65*cos(1.7*t+phase)))
          .addScaledVector(right,flight*0.68*dart)
          .addScaledVector(axis,flight*(0.59+0.25*sin(2.94*t+phase)+0.091*sin(9*t)));
        if (support>0) pos.addScaledVector(perch.sub(s.origin),1-flight);
        pos.addScaledVector(axial.copy(base).normalize(),startled*1.37);
        const d = pos.length();
        const alpha = f.day*good*ramp(0.08,0.23,d)*(1-ramp(9.1,12,d));
        let roll = bend;
        if (flight<1) {
          axial.copy(s.supportUp).lerp(axis,flight).normalize();
          facing.projectOnPlane(axial).normalize();
          // The shader builds its right vector from radial up and heading.
          right.crossVectors(axis,facing).normalize();
          roll -= Math.asin(max(-1,min(1,right.dot(axial))));
        }
        this.adults[+dragon].emit(s,pos,facing,roll,
          insectMotion(dragon,t,phase,flight),flight,alpha,(t*4)%tau,f.focal);
      }
      if (!s.swarm || night+motes<0.005) continue;
      const beam = ramp(0.63,0.97,base.dot(f.p.sunDirLocal)/max(0.01,distance));
      const swarm = motes*beam;
      if (swarm+night<0.01) continue;
      const fire = night>swarm;
      const extent = fire ? 2 : 0.55;
      const count = fire ? min(6,s.count) : s.count;
      for (let j=0;j<count;j++) {
        const u = j*19.317+phase, w = t*(fire ? 0.62 : 3.46)+u;
        const pulse = max(0,sin(t*(2.5+0.61*sin(u))+u+0.5*sin(0.92*t+phase)));
        const signal = fire ? night*pulse**6*(0.57+0.43*sin(1.4*t+u)) : swarm;
        if (signal<0.004) continue;
        pos.copy(base).addScaledVector(east,extent*(0.65*cos(u)+0.48*sin(w*1.11)))
          .addScaledVector(north,extent*(0.72*sin(0.74*u)+0.29*cos(w*1.54)))
          .addScaledVector(axis,0.72+0.47*sin(w*0.62)+0.12*sin(2.19*w));
        const d = pos.length();
        const alpha = signal*good*ramp(0.45,1.2,d)*(1-ramp(9,12,d));
        this.points.emit(pos,fire?0.014+0.0026*d:0.005+0.0007*d,east,0,north,alpha,
          0,0,0,0,fire?0.63:1,fire?0.96:0.78,fire?0.093:0.39,fire?5.4:2.1);
      }
    }
    for (const batch of this.adults) batch?.finish(f.up);
    this.points.finish(f.up);
  }
}
