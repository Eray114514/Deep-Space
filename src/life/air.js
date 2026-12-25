import { Patches, Batch, V, geometry, ramp, tau } from './field.js';
import { hashFloat } from '../rng.js';

const { max, min, sin, cos, abs } = Math;
const q = new V(), pos = new V(), cross = new V(), tangent = new V(), lift = new V(), wind = new V();

function plant(p,s) {
  if (s.shore<0 || s.water>s.h || s.steep>0.67 || p.snowWeightAt(s.axis,s.h)>0.25) return;
  s.leaf = s.wood>0.36;
  if (!s.leaf && (s.moisture<0.08 || s.wood>0.18 || s.h>1700)) return;
  s.root = s.axis.clone().multiplyScalar(p.R+s.h);
  s.phase = hashFloat(s.key)*tau;
  return s;
}

// Measure convexity across both tangent axes. The mean gradient also keeps
// the streaks attached to the slope instead of projecting into the hillside.
function ridge(p,s) {
  if (s.shore<2 || s.wet || s.steep>0.83) return;
  const snow = p.type==='ice' || p.snowWeightAt(s.axis,s.h)>0.77;
  if (snow ? s.h<420 : !(p.type==='desert' || s.moisture< -0.52)) return;
  const biome = p.biomeAt(s.axis,s.h,s.moisture);
  if (!(snow ? biome==='ice'||biome==='snow' : biome==='sand')) return;
  const span = snow?16:9;
  const height = (axis,a)=>p.height(q.copy(s.axis).multiplyScalar(p.R).addScaledVector(axis,a).normalize());
  const e=height(s.east,span), w=height(s.east,-span), n=height(s.north,span), b=height(s.north,-span);
  const relief = s.h-0.5*min(e+w,n+b);
  if (relief < span*0.012) return;
  // A crest is wider than its centre sample. Check the footprint out
  // past the release point in both wind directions and reject bare slopes.
  for (const [axis,d,h] of [[s.east,span,e],[s.east,-span,w],[s.north,span,n],[s.north,-span,b]]) {
    q.copy(s.axis).multiplyScalar(p.R).addScaledVector(axis,d).normalize();
    if (h<p.seaLevel+2 || abs(h-s.h)>span*0.52) return;
    if (snow && p.type!=='ice' && p.snowWeightAt(q,h)<0.68) return;
    const ground = p.biomeAt(q,h,p.landMoisture(q));
    if (snow ? ground!=='ice' && ground!=='snow' : ground!=='sand') return;
  }
  s.strength = ramp(0.012,0.077,relief/span);
  s.normal = s.axis.clone().addScaledVector(s.east,(w-e)/(2*span)).addScaledVector(s.north,(b-n)/(2*span)).normalize();
  s.snow = snow;
  s.root = s.axis.clone().multiplyScalar(p.R+s.h);
  s.phase = hashFloat(s.key)*tau;
  return s;
}

const vertex = /* wgsl */`
@vertex fn vs(i: In) -> Out {
  let p = i.pos.xyz+i.pos.w*(i.f.xyz*i.p.x+i.r.xyz*i.p.y*i.f.w);
  return placed(p,i.color.xyz,i.r.w,i.gait.x,i.gait.y,i.gait.z,i.p.xy);
}
`;
const material = /* wgsl */`
fn hash(p:vec2f)->f32 {
  let q=fract(vec3f(p.xyx)*vec3f(0.1031,0.1030,0.0973));
  let a=q+dot(q,q.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn turbulence(p:vec2f)->f32 {
  let a=floor(p); let v=fract(p); let b=v*v*(3.0-2.0*v);
  return mix(mix(hash(a),hash(a+vec2f(1,0)),b.x),mix(hash(a+vec2f(0,1)),hash(a+vec2f(1,1)),b.x),b.y);
}
@fragment fn fs(i:Out)->@location(0) vec4f {
  let x=i.uv.x;
  let y=i.uv.y;
  let mode=i.optical.x;
  var c=i.color.rgb;
  var a=i.color.a;
  var shade=1.0;
  if(mode<1.5 && lights.numDirectionalShadows>0u) {
    let m=lights.directionalLightShadows[0];
    shade=getShadow(m.shadowMapSize,m.shadowIntensity,m.shadowBias,m.shadowRadius,i.shadow,fragCoordGL(i.clip));
  }
  var light=lights.ambientLightColor;
  for(var k=0u;k<lights.numHemisphereLights;k++){light+=getHemisphereLightIrradiance(lights.hemisphereLights[k],vec3f(0,1,0));}
  for(var k=0u;k<lights.numDirectionalLights;k++){
    light+=getDirectionalLightInfo(lights.directionalLights[k]).color*shade*i.optical.y;
  }
  if(mode<0.5){
    let u=x+0.07*sin(3.0*y);
    let shape=abs(u)-max(0.022,0.84-1.11*y*y+0.042*sin(29.0*y+8.0*u));
    a*=1.0-smoothstep(-0.02,0.06,shape);
    c*=0.86+0.31*step(0.0,u)+0.29*exp(-abs(u)*26.0)+0.08*sin((y-abs(u)*0.41)*24.0);
  } else if(mode<1.5){
    let t=y+0.35;
    let r=length(vec2f(x,y-0.22));
    let strands=pow(0.5+0.5*cos(24.0*atan2(x,t)+3.0*r),4.0);
    let plume=smoothstep(-0.07,0.34,t)*(1.0-smoothstep(0.39,0.88,r))*(0.37+0.63*strands);
    let seed=exp(-100.0*x*x-14.0*(y+0.65)*(y+0.65));
    a*=max(plume,seed);
    c=mix(c,vec3f(0.26,0.14,0.036),seed);
  } else {
    let z=i.optical.z;
    let p=vec2f(2.8*x-z,3.8*y+z*0.23);
    let n=turbulence(p)+0.55*turbulence(p*2.7)+0.28*turbulence(p*6.9);
    let h=y+0.23-0.21*x-0.18*n;
    let r2=x*x+0.77*y*y;
    let edge=(1.0-smoothstep(0.24,0.98,r2))*(1.0-smoothstep(0.46,0.96,abs(y)));
    a*=edge*exp(-8.2*h*h)*smoothstep(0.25,1.54,n);
  }
  return vec4f(applyFog(c*light*RECIPROCAL_PI,i.eye.z)*a,a);
}
`;

export class Air {
  constructor(parent,enabled) {
    this.enabled = enabled;
    this.local = new Patches('meadow',5.7,18,plant);
    this.crests = new Patches('crests',21,98,ridge);
    const quad = geometry([-1,-1,0,1,-1,0,1,1,0,-1,1,0],[0,1,2,0,2,3]);
    this.draw = new Batch(parent,'wind',quad,248,vertex,false,material);
  }
  hide() { this.draw.mesh.visible=false; }
  update(f) {
    const speed = f.wind.length();
    const flow = ramp(0.45,3.3,speed), gust = ramp(2.8,8.5,speed);
    if (speed<0.16 || f.height>116 || f.sun< -0.14) return this.hide();
    wind.copy(f.wind).normalize();
    const leaves = this.enabled.has('leaves'), seeds = this.enabled.has('seeds');
    if ((leaves || seeds) && f.biotic && f.height<23 && f.calm*f.day>0.005 && f.speed<28) {
      for (const s of this.local.around(f)) {
        const {leaf,phase,root,east,north,axis} = s;
        if (!(leaf ? leaves : seeds)) continue;
        const strength = f.day*f.calm*(leaf ? flow : 1-ramp(5,9,speed));
        if (strength<0.005) continue;
        const n = leaf?2:4;
        for (let j=0;j<n;j++) {
          const u = phase+j*7.153, w = f.t*2.74+u;
          const age = (f.t/(leaf?10+sin(u):7.5+cos(u))+u)%1;
          const a = strength*ramp(0,0.19,age)*(1-ramp(leaf?0.57:0.73,leaf?0.73:1,age));
          if (a<0.003) continue;
          pos.subVectors(root,f.eye).addScaledVector(east,1.2*sin(u)+0.47*sin(w))
            .addScaledVector(north,cos(u)+0.23*cos(w*1.6))
            .addScaledVector(axis,(leaf?8.6-11.4*age:2.7-1.8*age)+0.29*cos(w*0.73))
            .addScaledVector(wind,(age-0.5)*min(6.7,3*speed));
          const d = pos.length();
          if (d>=13 || !f.sees(pos,0.12)) continue;
          const beam = leaf?1:ramp(0.63,0.97,pos.dot(f.p.sunDirLocal)/max(0.01,d));
          const opacity = a*beam*ramp(0.44,1.12,d)*(1-ramp(9,13,d));
          if (opacity<0.004) continue;
          cross.crossVectors(pos,axis).normalize();
          const tilt = sin(w*0.87)*(leaf?1.44:0.6);
          lift.copy(axis).multiplyScalar(cos(tilt)).addScaledVector(cross,sin(tilt));
          tangent.copy(cross).multiplyScalar(cos(tilt)).addScaledVector(axis,-sin(tilt));
          if (leaf) tangent.applyAxisAngle(lift,1.28*sin(w*1.33));
          this.draw.emit(pos,leaf?0.043:0.024,tangent,leaf?1.83:1.26,lift,opacity,
            leaf?0:1,leaf?0.49+0.23*sin(w):2.25,0,0,leaf?0.27+0.16*sin(u):1,leaf?0.105:0.91,leaf?0.012:0.7);
        }
      }
    }
    const snowOn = this.enabled.has('snow'), sandOn = this.enabled.has('sand');
    if ((snowOn || sandOn) && gust>0.003 && f.speed<140 && (f.biotic || f.p.type==='ice' || f.p.type==='desert')) {
      for (const s of this.crests.around(f)) {
        const {root,normal,snow,phase} = s;
        if (!(snow ? snowOn : sandOn)) continue;
        pos.subVectors(root,f.eye);
        if (!f.sees(pos,28) || pos.lengthSq()>98*98) continue;
        tangent.copy(wind).projectOnPlane(normal).normalize();
        cross.crossVectors(tangent,normal).normalize();
        for (let j=0;j<3;j++) {
          const u = phase+j*2.38;
          const age = (f.t*(0.23+0.024*sin(u))+u)%1;
          const scale = (snow?7.2:5.5)*(0.58+gust*0.7);
          pos.subVectors(root,f.eye).addScaledVector(tangent,scale*(age*1.03-0.23))
            .addScaledVector(cross,2.4*sin(u)+age*cos(u)*0.96).addScaledVector(normal,(snow?1.14:0.29)*(0.38+age));
          lift.copy(normal).addScaledVector(cross,sin(u*2.39)*1.3);
          const d = pos.length();
          const opacity = s.strength*gust*ramp(scale*1.46,scale*2.15,d)*ramp(0,0.21,age)*(1-ramp(0.53,1,age))*(1-ramp(63,89,d));
          this.draw.emit(pos,scale,tangent,snow?0.336:0.158,lift,opacity*0.26,2,0.51,age*3+u,0,
            snow?0.8:0.73,snow?0.86:0.485,snow?0.92:0.236);
        }
      }
    }
    this.draw.finish(f.up);
  }
}
