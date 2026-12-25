import { Vector4 } from 'three';
import { V, geometry, meshFor, ramp, tau } from './field.js';
import { hashFloat, strHash32 } from '../rng.js';

const { abs, sin, cos, floor } = Math;
const side = new V(), line = new V(), head = new V();
const field = /* wgsl */`
struct Night { eye:vec4f, phase:vec4f, path:vec4f, along:vec4f }
@group(2) @binding(0) var<uniform> U:Night;
struct Out {
  @builtin(position) clip:vec4f,
  @location(0) p:vec4f,
}
fn projectSky(dir:vec3f)->vec4f {
  return frame.projectionMatrix*object.modelViewMatrix*vec4f(dir*85000.0,1.0);
}
`;

// Both the sky ribbons and the ocean use the same drifting oval. In the
// ocean only the long waves survive the spread of reflected directions.
export const oval = /* wgsl */`
fn curtainLatitude(lon:f32, phase:vec4f)->f32 {
  let a=lon*7.0+phase.z;
  return 1.177+0.028*sin(a+phase.y)+0.014*sin(a*3.0-0.8*phase.y)+0.005*cos(a*5.0+1.6*phase.y);
}
`;
const aurora = field + oval + /* wgsl */`
@vertex fn vs(@location(0) p:vec3f)->Out {
  let t=U.phase.y;
  let lon=p.x;
  // Use integral longitudinal harmonics so both vertices of the
  // antimeridian seam agree in position, luminance and motion.
  let a=lon*29.0-0.72*t+U.phase.z+p.z*1.72;
  let h=0.92+p.y*1.99+0.111*p.z+0.035*sin(a);
  let fold=0.0019*sin(a+sin(a+t)*1.18)+0.00028*sin(lon*146.0+2.7*t);
  let latitude=curtainLatitude(lon,U.phase);
  let lat=mix(latitude,1.177,0.63)+p.z*0.025+fold+0.005*p.y;
  let unit=vec3f(cos(lat)*cos(lon),sign(U.eye.y)*sin(lat),cos(lat)*sin(lon));
  let delta=unit*(U.eye.w+h)-U.eye.xyz;
  let dir=normalize(delta);
  // Along the two apparent ends of the oval the line of sight turns
  // tangent to the ribbon. Let its emission fall off before projected
  // longitudes reverse and several metres of curtain cover one pixel.
  let meridian=vec3f(-sin(lat)*cos(lon),sign(U.eye.y)*cos(lat),-sin(lat)*sin(lon));
  let localHour=dot(normalize(U.eye.xz+vec2f(1e-8,0.0)),vec2f(cos(lon),sin(lon)));
  let sector=exp(-19.0*max(0.0,1.0-localHour));
  let grazing=smoothstep(0.07,0.74,abs(dot(meridian,dir)));
  let crossing=mix(mix(0.33,1.0,grazing),sector,1.0-smoothstep(0.92,0.99,abs(normalize(U.eye.xyz).y)));
  let fade=smoothstep(0.003,0.19,dot(dir,normalize(U.eye.xyz)))*crossing
    *(1.0-smoothstep(4.9,11.8,length(delta)))*exp(-0.69*p.z);
  var o:Out;
  o.clip=projectSky(dir);
  o.p=vec4f(lon,p.y,p.z,fade);
  return o;
}
@fragment fn fs(i:Out)->@location(0) vec4f {
  let lon=i.p.x;
  let v=i.p.y;
  let k=i.p.z;
  let t=U.phase.y;
  let a=lon*84.0+0.38*t+k*2.76+U.phase.z+0.24*v;
  let w=lon*235.0+0.85*t+1.7*sin(a-t)+0.51*sin(4.0*a+t)+0.28*v;
  let width=fwidth(w);
  let shafts=0.73+0.16*sin(w*4.0+0.7*sin(w))*(1.0-smoothstep(0.18,0.8,width))
    +0.11*cos(w*11.0+2.2*sin(w*3.6))*(1.0-smoothstep(0.07,0.32,width));
  // Preserve the diffuse arc when the camera cannot resolve the rays.
  let rays=mix((0.83+0.17*sin(w))*shafts,0.58,smoothstep(0.4,1.96,width));
  let density=0.37+0.63*smoothstep(-0.84,0.93,0.60*sin(9.0*lon+t+k)
    +0.45*sin(27.0*lon-t+k*2.0)+0.28*cos(a));
  let base=0.111+0.011*sin(a*2.0);
  let glow=smoothstep(0.0,base,v)*exp(-7.3*abs(v-base))*(1.0-smoothstep(0.55,0.9,v));
  let high=smoothstep(0.13,0.47,v)*(1.0-smoothstep(0.47,1.0,v));
  let light=vec3f(0.041,0.243,0.149)*glow+vec3f(0.037,0.012,0.033)*high;
  let edge=1.0-smoothstep(0.002,0.011,fwidth(lon));
  return vec4f(light*rays*density*U.phase.x*i.p.w*edge,0.0);
}
`;

const meteor = field + /* wgsl */`
@vertex fn vs(@location(0) p:vec3f)->Out {
  let head=U.path.xyz;
  let side=normalize(cross(head,U.along.xyz));
  let dir=normalize(head+U.along.xyz*p.x*0.092+side*p.y*0.0029);
  var o:Out;
  o.clip=projectSky(dir);
  o.p=vec4f(p,0.0);
  return o;
}
@fragment fn fs(i:Out)->@location(0) vec4f {
  let x=i.p.x;
  let y=i.p.y;
  let glow=exp(-6.0*y*y-1700.0*x*x)*4.0;
  let tail=exp(-31.0*y*y)*smoothstep(-1.0,0.0,x)*(1.0-smoothstep(-0.005,0.024,x));
  return vec4f(mix(vec3f(1.0,0.56,0.24),vec3f(0.81,0.94,1.0),x+1.0)*(tail+glow)*U.path.w,0.0);
}
`;

function curtains() {
  const pos=[], idx=[];
  for (let k=0;k<3;k++) for (let i=0;i<=2048;i++) {
    const n=pos.length/3, a=tau*(i/2048-0.5);
    pos.push(a,0,k,a,1,k);
    if (i) idx.push(n-2,n-1,n,n-1,n+1,n);
  }
  return geometry(pos,idx);
}

export class Night {
  constructor(parent) {
    this.uniforms = {};
    const layout=['eye','phase','path','along'].map(key=>{
      this.uniforms[key]={ value:new Vector4(0,0,0,0) };
      return [key,'vec4f'];
    });
    const create=(name,g,code)=>{
      g.instanceCount=1;
      return meshFor(parent,name,g,{ layout,attributes:[['position']],code },this.uniforms);
    };
    this.curtain=create('aurora',curtains(),aurora);
    this.trail=create('meteor',geometry([-1,-1,0,0.08,-1,0,0.08,1,0,-1,1,0],[0,1,2,0,2,3]),meteor);
  }
  hide() {
    this.curtain.visible=false;
    this.trail.visible=false;
    this.uniforms.phase.value.x=0;
  }
  update(f) {
    const { p,up,eye,t,enabled } = f;
    this.hide();
    if (this.p!==p) {
      this.p=p;
      this.seed=strHash32(p.seed+':night');
    }
    const dark = (1-ramp(-0.28,-0.064,f.sun))*(1-ramp(30000,82000,eye.length()-p.R));
    if (dark<0.003) return;
    if (enabled.has('aurora') && p.seed==='MILKY-038:p:0,0,0:0') {
      const polar=ramp(0.797,0.911,abs(up.y));
      const phase=hashFloat(this.seed)*tau;
      const activity=0.51+0.28*sin(0.014*t+phase)+0.2*sin(0.039*t+phase);
      const clear=1-ramp(0.48,0.87,f.weather.coverage??0);
      const power=polar*activity*dark*clear;
      if (power>0.004) {
        this.curtain.visible=true;
        this.uniforms.eye.value.set(eye.x,eye.y,eye.z,p.R).multiplyScalar(1e-5);
        this.uniforms.phase.value.set(power,t*0.091,phase,p.R*1e-5);
        p.aurora=this.uniforms.phase.value;
      }
    }
    if (!enabled.has('meteor')) return;
    const slot=floor(t/87), key=this.seed^slot;
    const age=t-slot*87-3-79*hashFloat(key);
    if (age<0 || age>0.92) return;
    const angle=tau*hashFloat(key,1);
    side.set(-up.z,0,up.x).normalize();
    head.crossVectors(side,up).multiplyScalar(sin(angle)).addScaledVector(side,cos(angle));
    line.crossVectors(up,head).addScaledVector(up,-0.39-0.67*hashFloat(key,2)).normalize();
    head.addScaledVector(up,0.55+hashFloat(key,3)*1.76).normalize().addScaledVector(line,(age-0.46)*0.63).normalize();
    if (!f.sees(head,0.12)) return;
    const power=dark*ramp(0,0.16,age)*(1-ramp(0.54,0.92,age));
    this.uniforms.path.value.set(head.x,head.y,head.z,power);
    this.uniforms.along.value.set(line.x,line.y,line.z,0);
    this.trail.visible=true;
  }
}
