import { FeatherDraw } from './feather-draw.js';
import { blend } from './field.js';
import { THREE_LIGHTING_WGSL } from '../webgpu/world/three-chunks-wgsl.js';

const vertex = /* wgsl */`
struct Insect { up: vec4f }
@group(2) @binding(0) var<uniform> U: Insect;
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) eye: vec3f,
  @location(1) n: vec3f,
  @location(2) tint: vec3f,
  @location(3) detail: vec4f,
  @location(4) shadow: vec4f,
  @location(5) local: vec3f,
  @location(6) @interpolate(flat) fade: f32,
}
@vertex fn vs(@location(0) source: vec3f, @location(1) normal: vec3f,
              @location(2) tint: vec3f, @location(3) detail: vec4f,
              @location(4) origin: vec4f, @location(5) forward: vec4f,
              @location(6) flight: vec4f, @location(7) pose: vec4f) -> Out {
  var o: Out;
  if (origin.w < 0.0001) {
    o.clip=vec4f(0.0,0.0,2.0,0.0);
    return o;
  }
  var p=source;
  var n=normal;
  let tag=detail.z;
  if (tag>=8.0) {
    let aft=tag==9.0 || tag==11.0;
    let angle=sign(p.x)*(flight.x+select(0.0,select(-.036,.058,dragon)+.023*sin(pose.x),aft)
      +abs(p.x)*(0.08+flight.y*0.41)*sin(pose.x));
    let c=cos(angle);
    let s=sin(angle);
    let basis=mat2x2f(c,s,-s,c);
    p=vec3f(basis*(p.xy-vec2f(0.0,0.011))+vec2f(0.0,0.011),p.z);
    n=vec3f(basis*n.xy,n.z);
  } else if (tag==5.0 && p.y<0.0) {
    p.y+=0.044*smoothstep(0.008,0.07,-p.y)*flight.y;
    p.z-=0.029*flight.y;
  }
  let right=normalize(cross(U.up.xyz,forward.xyz));
  let x=right*cos(forward.w)+cross(forward.xyz,right)*sin(forward.w);
  let axes=mat3x3f(x,cross(forward.xyz,x),forward.xyz);
  let at=origin.xyz+axes*p*origin.w;
  let v=object.modelViewMatrix*vec4f(at,1.0);
  o.clip=frame.projectionMatrix*v;
  o.eye=-v.xyz;
  o.local=source;
  o.tint=tint;
  o.n=object.normalMatrix*axes*n;
  o.detail=detail;
  o.fade=flight.z;
  if (lights.numDirectionalShadows>0u) {
    o.shadow=lights.directionalShadowMatrix[0]*(object.modelMatrix*vec4f(at,1.0));
  }
  return o;
}
fn speck(a:vec2f)->f32 {
  var p=fract(vec3f(a.xyx)*vec3f(.1031,.103,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
fn edge(v:f32,w:f32)->f32 {
  return 1.0-smoothstep(w,w+0.012,abs(v));
}
fn mark(p:vec2f,c:vec2f,r:vec2f)->f32 {
  return 1.0-smoothstep(0.86,1.0,length((p-c)/r));
}
@fragment fn fs(i:Out)->@location(0) vec4f {
  let view=normalize(i.eye);
  let tag=round(i.detail.z);
  let uv=i.detail.xy;
  let u=uv.x;
  let v=uv.y;
  let grain=speck(floor(vec2f(abs(i.local.x),i.local.z+i.local.y*0.33)*2840.0))-0.5;
  let black=vec3f(0.016,0.009,0.007);
  var color=i.tint;
  var n=normalize(i.n);
  if(dot(n,view)<0.0){ n=-n; }
  let grazing=pow(1.0-saturate(dot(n,view)),3.0);
  var opacity=i.fade;
  var shine=0.027;
  var through=0.018;
`;

const body = /* wgsl */`
  if (opacity<=speck(floor(i.clip.xy))) { discard; }
  opacity=1.0;
  if (tag==2.0) {
    let cells=vec2f(uv.x*111.0+floor(uv.y*59.0)*0.5,uv.y*59.0);
    let grid=smoothstep(0.32,0.52,length(fract(cells)-vec2f(0.5)));
    let teal=mix(vec3f(.013,.029,.045),vec3f(.027,.48,.42),smoothstep(-.003,.022,i.local.y));
    color=select(black,teal,dragon)*(0.97-0.18*grid+0.34*grain);
    color*=1.0-.54*smoothstep(.021,.036,i.local.y);
    let glint=length((i.local.yz-vec2f(.021,.060))*vec2f(127.0,133.0));
    if(dragon){color*=.27+.73*smoothstep(.15,.83,glint);}
    shine=0.28;
  } else if (tag==3.0) {
    let seam=1.0-smoothstep(.911,.996,v);
    let stripe=smoothstep(.12,.27,abs(u-.25)+.09*v);
    let blue=mix(vec3f(.095,.38,.67),vec3f(.13,.56,.88),v);
    color=mix(black,select(i.tint,blue,dragon && i.detail.w<8.0),seam*(1.0-.45*stripe));
    shine=0.095;
  } else if (tag==0.0 && dragon) {
    color=mix(vec3f(.026,.078,.099),vec3f(.31,.28,.119),edge(fract(u*4.0+v*.45)-.61,.07));
    color*=.81+.22*sin(32.0*u+7.0*v)+.26*grain;
    shine=.14;
  } else if (tag==5.0 && !dragon && i.local.y>.019) {
    color=mix(color,vec3f(.28,.225,.16),smoothstep(.85,.96,cos(i.local.z*1310.0)));
  }
  color*=1.0+.41*grain;
`;

const wings = /* wgsl */`
  if (dragon) {
    // Corrugated membrane, longitudinal spars and a branching reticulum.
    let p=vec2f(abs(i.local.x)*117.0,i.local.z*123.0);
    let q=vec2f(p.x+.44*p.y,p.y+.28*sin(.55*p.x)+.16*cos(1.36*p.x));
    let cell=floor(q);
    var first=8.0;
    var second=8.0;
    for(var dy=-1;dy<=1;dy++){
      for(var dx=-1;dx<=1;dx++){
        let at=cell+vec2f(f32(dx),f32(dy));
        let offset=vec2f(speck(at),speck(at+97.7))*.73+.13;
        let delta=at+offset-q;
        let d=dot(delta,delta);
        second=min(second,max(first,d));
        first=min(first,d);
      }
    }
    let threshold=min(.19,.077+.44*length(fwidth(q)));
    let vein=1.0-smoothstep(.004,threshold,second-first);
    let spar=select(max(edge(v,.018),edge(v-1.0,.008)),1.0,tag>=10.0);
    let rim=max(vein*.924,spar);
    let film=.5+.5*cos(vec3f(2.4,4.7,6.1)+v*19.0+u*5.2+grazing*11.0);
    color=mix(vec3f(.44,.49,.43)+film*.21,black,rim);
    opacity*=mix(.082+grazing*.23,.92,rim);
    shine=.31*(1.0-rim);
    through=.49;
  } else {
    let fore=tag==8.0;
    let p=vec2f(abs(i.local.x),i.local.z)*100.0;
    let ray=fract(v*select(9.0,11.0,fore)+sin(6.7*u+v*1.6)*.053);
    let salt=grain*.027+.011*sin(v*174.0);
    let outline=select(smoothstep(.096,.208,v),smoothstep(.185,.253,v),fore)*(1.0-smoothstep(select(.784,.68,fore),select(.88,.77,fore),v));
    let fringeLimit=max(outline,select(1.0-smoothstep(1.0,4.0,abs(p.y+13.0)),0.0,fore));
    let band=(u+salt+.018*sin(53.0*v))*mix(.69,1.0,fringeLimit);
    let ochre=mix(vec3f(.59,.032,.006),vec3f(1.0,.243,.012),smoothstep(.17,.95,u));
    color=mix(black,ochre,smoothstep(select(.52,.249,fore),select(.764,.407,fore),u+salt+.12*grain));
    color=mix(color,black,smoothstep(.827,.861,band));
    let blue=mark(vec2f(ray,band),vec2f(.5,.91),vec2f(.32,.048));
    color=mix(color,vec3f(.12,.25,.49),blue);
    if(fore){
      let point=p*vec2f(1.0,1.28)+grain*.62+.22*sin(p.yx*1.72);
      let bars=mark(point,vec2f(7.1,10.36),vec2f(1.57,3.98))+mark(point,vec2f(13.12,12.25),vec2f(2.05,4.19))
        +mark(point,vec2f(18.8,11.62),vec2f(2.17,4.04))+mark(point,vec2f(10.3,1.7),vec2f(1.94,2.03))
        +mark(point,vec2f(16.1,4.7),vec2f(1.15,1.16))+mark(point,vec2f(16.4,1.5),vec2f(.96,1.14));
      color=mix(color,black*.23,saturate(bars));
      let pale=max(mark(point,vec2f(21.54,10.3),vec2f(1.04,2.19)),mark(point,vec2f(16.2,11.62),vec2f(1.31,2.23)));
      color=mix(color,vec3f(.87,.75,.49),pale);
    }
    if(!fore){
      let rim=abs(p.x)-2.4+.12*(p.y+10.0);
      color=mix(color,black,.94*(1.0-smoothstep(.0,1.41,rim)));
    }
    let veins=edge(ray-.5,.013)*.34*smoothstep(.31,.44,u);
    let fringe=smoothstep(.969,.993,u+salt)*outline;
    color=mix(color,vec3f(.52,.46,.38),fringe*(.6+.44*grain));
    color*=1.0+.54*grain-veins-.19*(1.0-smoothstep(.15,.43,u));
    opacity*=.958-.21*fringe;
    through=.39;
    shine=.017;
  }
`;

const light = /* wgsl */`
  var irradiance=lights.ambientLightColor;
  for(var k=0u;k<lights.numHemisphereLights;k++){
    irradiance+=getHemisphereLightIrradiance(lights.hemisphereLights[k],n);
  }
  var spec=vec3f(0.0);
  for(var k=0u;k<lights.numDirectionalLights;k++){
    let star=getDirectionalLightInfo(lights.directionalLights[k]);
    var shade=1.0;
    if(k<lights.numDirectionalShadows && object.receiveShadow>0.5){
      let m=lights.directionalLightShadows[0];
      shade=getShadow(m.shadowMapSize,m.shadowIntensity,m.shadowBias,m.shadowRadius,i.shadow,fragCoordGL(i.clip));
    }
    let l=star.color*shade;
    let facing=dot(n,star.direction);
    irradiance+=l*(saturate(facing)+through*saturate(-facing));
    let h=saturate(dot(n,normalize(view+star.direction)));
    spec+=l*shine*pow(h,select(52.0,166.0,tag==2.0));
  }
  let rgb=applyFog(color*irradiance*RECIPROCAL_PI+spec,i.eye.z);
  return vec4f(rgb*opacity,opacity);
}
`;

class Membrane extends FeatherDraw {
  async prepare(level) {
    await super.load(level);
    const mesh=this.levels[level].mesh;
    mesh.castShadow=false;
    mesh.material.transparent=true;
    const port=mesh.material.userData.wgslWorld;
    port.phase='transparent';
    port.castShadow=false;
    port.state.depthWrite=false;
    port.state.blend=blend;
  }
}

export class Pollinator {
  constructor(parent,name) {
    const code=THREE_LIGHTING_WGSL+'\nconst dragon = '+(name==='dragonfly')+';\n'+vertex;
    this.body=new FeatherDraw(parent,name,18,code+body+light);
    this.wings=new Membrane(parent,name+'-wings',18,code+wings+light);
    this.loading=[];
  }

  load(lod) {
    return this.loading[lod] ??= Promise.all([this.body.load(lod),this.wings.prepare(lod)]);
  }

  emit(id,pos,dir,bank,angle,flight,alpha,t,focal) {
    if (alpha<0.002) return;
    let lod=pos.length()*focal<1.6 ? 1 : 0;
    if (!this.loading[lod] && typeof Worker!=='undefined') this.load(lod).catch(e=>console.warn('Pollinator asset',e));
    if (!this.body.levels[lod] || !this.wings.levels[lod]) lod=1-lod;
    if (!this.body.levels[lod] || !this.wings.levels[lod]) return;
    for (const draw of [this.body,this.wings]) draw.put(lod,id,pos,.1,dir,bank,angle,flight,alpha,0,t);
  }

  finish(up) {
    this.body.finish(up);
    this.wings.finish(up);
  }
}
