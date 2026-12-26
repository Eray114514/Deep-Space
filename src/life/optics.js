import { Matrix4 } from 'three';
import { V, blend, ramp } from './field.js';

const { max, min, sqrt, asin, cos } = Math;
const side = new V(), vertical = new V(), sunward = new V(), shadow = new V();
const toView = new Matrix4(), projection = new Matrix4();

// Minimum deviation in the horizontal plane of a 60-degree ice prism.
// Projecting an oblique ray into this plane changes its refractive index.
export function parhelion(mu) {
  const horizontal = sqrt(max(1e-5,1-mu*mu));
  const n = sqrt(1.31*1.31-mu*mu)/horizontal;
  return 2*asin(min(1,n/2))-Math.PI/3;
}

// Project narrow spherical strips after cloud composition. Depth is tested
// against the same reversed scene depth read by the atmosphere and the mist.
const optics = /* wgsl */`
struct Optics {
  project:mat4x4f,
  star:vec4f, up:vec4f, east:vec4f, high:vec4f,
  shadow:vec4f, intensity:vec4f, distance:vec4f, jitter:vec4f,
}
@group(0) @binding(0) var<uniform> U:Optics;
@group(0) @binding(1) var terrain:texture_depth_2d;
@group(0) @binding(2) var clouds:texture_2d<f32>;
struct Ray {
  @builtin(position) clip:vec4f,
  @location(0) ray:vec3f,
  @location(1) @interpolate(flat) kind:u32,
}
@vertex fn vs(@builtin(vertex_index) id:u32,@builtin(instance_index) kind:u32)->Ray {
  let a=f32(id/2u)*(6.28318530718/168.0);
  let edge=f32(id%2u);
  var angle=mix(35.0,56.0,edge);
  var axis=-U.star.xyz;
  if(kind==1u){angle=mix(17.5,48.0,edge);axis=-axis;}
  if(kind==2u){angle=8.5*edge;}
  let radial=U.east.xyz*cos(a)+U.high.xyz*sin(a);
  let dir=axis*cos(radians(angle))+radial*sin(radians(angle));
  var r:Ray;
  r.ray=dir;
  r.kind=kind;
  r.clip=U.project*vec4f(dir*U.distance[kind],1.0);
  return r;
}
fn showerMask(c:vec4f)->f32 {
  let deck=select(0.0,1.0-c.a,c.a>=0.0);
  let luma=dot(c.rgb,vec3f(0.2126,0.7152,0.0722))/max(0.17,deck);
  return smoothstep(0.17,0.76,deck)*(1.0-smoothstep(0.17,0.56,luma));
}
fn gaussian(x:f32)->f32 {return exp(-x*x);}
fn spectrum(x:f32)->vec3f {
  let d=(vec3f(x)-vec3f(0.91,0.5,0.15))/vec3f(0.32,0.37,0.36);
  return exp(-d*d)+0.13*vec3f(1,0,1)*gaussian((x-0.1)*4.0);
}
// Ice turns light by no less than this, in degrees, through two of its faces that stand at sixty: red, green,
// blue. slant: how far the ray leans along the edge between them, its sine squared.
const ICE=vec3f(1.3066,1.311,1.3175);
fn least(slant:f32)->vec3f {
  let n=sqrt((ICE*ICE-slant)/max(1.0-slant,0.0001));
  return 2.0*degrees(asin(min(vec3f(1.0),0.5*n)))-60.0;
}
// Most light leaves near the least turn: a sharp edge toward the sun, a long fall away from it.
// Each colour begins at its own, and past the first red they lie over one another as white.
fn gathered(past:vec3f,soft:f32,fall:f32,ends:f32)->vec3f {
  let far=max(past,vec3f(0.0));
  return smoothstep(vec3f(-soft),vec3f(soft),past)*exp(-far/ends)/sqrt(1.0+far/fall);
}
@fragment fn fs(i:Ray)->@location(0) vec4f {
  let z=textureLoad(terrain,vec2i(i.clip.xy),0);
  if(z>i.clip.z){ discard; }
  let dir=normalize(i.ray);
  let mu=dot(dir,U.up.xyz);
  let x=dot(dir,U.east.xyz);
  let y=dot(dir,U.high.xyz);
  let day=smoothstep(-0.02,0.041,mu);
  let d=degrees(acos(clamp(dot(dir,U.star.xyz)*select(-1.0,1.0,i.kind==1u),-1.0,1.0)));
  let streak=0.82+0.12*sin(16.0*x+9.0*y+U.star.w)+0.06*cos(49.0*x-28.0*y+0.71*U.star.w);
  let uv=i.clip.xy/vec2f(textureDimensions(terrain))-U.jitter.xy;
  let size=vec2i(textureDimensions(clouds));
  let pixel=clamp(vec2i(uv*vec2f(size)),vec2i(0),size-1);
  let current=textureLoad(clouds,pixel,0);
  let trans=current.a;
  // A masked sample has negative alpha. There is no scattering surface there.
  let deck=select(0.0,1.0-trans,trans>=0.0);
  var light=vec3f(0.0);
  var shade=0.0;
  if(i.kind==0u){
    let f=(d-40.42)/1.93;
    // The local rain report alone cannot place a shower behind a bow.
    // Use the resolved cloud along this ray. Its RGB is premultiplied by
    // extinction. Reject clear holes and sunlit cloud tops, even in a fixture.
    if(deck<=0.17){discard;}
    let strength=showerMask(current);
    if(strength<0.001){discard;}
    // Fade as the ray approaches the edge of a bank, without carrying
    // colour into holes in the cloud mask or across a foreground ridge.
    var support=0.0;
    for(var k=0;k<8;k++){
      let a=f32(k)*2.399963;
      let delta=vec2i(vec2f(cos(a),sin(a))*f32(size.y)*(0.008+0.006*f32(k)));
      support+=showerMask(textureLoad(clouds,clamp(pixel+delta,vec2i(0),size-1),0));
    }
    let rain=strength*smoothstep(0.33,0.92,support*0.125);
    let g=(53.24-d)/2.67;
    let primary=spectrum(f)+0.33*spectrum(f+0.39)+vec3f(0.22)*smoothstep(35.0,40.5,d)*(1.0-smoothstep(40.0,42.0,d));
    let secondary=0.083*spectrum(g);
    let shower=0.67+0.33*smoothstep(-1.0,1.0,sin(5.2*x-3.1*y+U.star.w)+0.4*cos(11.0*x+U.star.w));
    light=rain*day*streak*shower*(primary+secondary)*0.086;
    shade=rain*day*shower*0.068*smoothstep(42.08,42.92,d)*(1.0-smoothstep(50.05,50.9,d));
  } else if(i.kind==1u){
    // Crystals that tumble turn it any way: the ring.
    var ice=0.17*gathered(vec3f(d)-least(0.0),0.62,1.5,8.0);
    // Plates that float level turn it along the horizon: a mock sun on either side, with a tail.
    let tilt=degrees(asin(clamp(mu,-1.0,1.0))-asin(clamp(U.up.w,-1.0,1.0)));
    let flat_=dir-U.up.xyz*mu;let sunward=U.star.xyz-U.up.xyz*U.up.w;
    let turn=degrees(acos(clamp(dot(normalize(flat_),normalize(sunward)),-1.0,1.0)));
    ice+=(1.0-smoothstep(0.46,0.62,U.up.w))*1.7*gathered(vec3f(turn)-least(U.up.w*U.up.w),0.42,0.75,6.0)
      *(gaussian(tilt/0.95)+0.2*gaussian(tilt/2.6));
    // From their sides it comes back white, at the height of the sun all the way round.
    ice+=vec3f(0.05*gaussian(tilt/0.32)*exp(-max(0.0,d-24.0)/16.0));
    // Columns lie level too, their edges pointing anywhere: two wings on top of the ring, and below it.
    // The one that sends light here lies square to the way from the sun to here.
    let edge=normalize(cross(U.up.xyz,flat_-sunward));
    let lean=dot(U.star.xyz,edge);let slant=min(lean*lean,0.9);
    // (none lies quite level: the farther out along the wings, the more that blurs them)
    let loose=0.4+4.5*slant;
    let round_=degrees(acos(clamp((dot(dir,U.star.xyz)-slant)/(1.0-slant),-1.0,1.0)));
    ice+=0.095/sqrt(U.up.w*U.up.w+slant+0.004)*gathered(vec3f(round_)-least(slant),loose,1.1,3.4)*exp(-5.0*slant)/(1.0+1.6*slant);
    // There is as much of it as there is thin high cloud on the way, and none behind a thick one.
    let veil=mix(0.45,1.0,smoothstep(0.015,0.24,deck))*(1.0-smoothstep(0.4,0.88,deck));
    let warm=exp(-vec3f(0.03,0.07,0.15)/(0.07+max(0.0,U.up.w)));
    light=day*veil*streak*warm*ice*0.42*smoothstep(17.6,19.4,d)*(1.0-smoothstep(36.0,47.6,d));
  } else {
    let v=d/U.high.w;
    let ring=spectrum((v-0.69)/0.48)+0.44*spectrum((v-1.49)/0.69)+0.14*spectrum((v-2.51)/0.75);
    let scatter=smoothstep(0.12,0.89,deck);
    light=scatter*(0.195*ring+vec3f(0.09)*gaussian(v*1.35));
    let p=(dir*U.distance.z-U.shadow.xyz*U.distance.z);
    let plane=vec2f(dot(p,U.east.xyz),dot(p,U.high.xyz));
    let blur=U.distance.z*0.0039+1.65;
    let body=length(plane/(vec2f(4.0,14.0)+blur));
    let wings=length((plane-vec2f(0.0,-2.0))/(vec2f(14.0,3.8)+blur));
    shade=scatter*U.shadow.w*0.76*gaussian(min(body,wings))*(1.0-smoothstep(6.7,8.35,d));
  }
  return vec4f(light,shade)*U.intensity[i.kind];
}
`;

export class Optics {
  constructor(scene) {
    this.data = new Float32Array(48);
    this.active = 0;
    scene.userData.lifeOptics = this;
  }
  hide() { this.active=0; }

  update(f) {
    this.active = 0;
    const { p,weather:w,up,eye,sun,enabled,clouds } = f;
    if (sun<0.003 || !f.biotic || !p.cloudBands?.length) return;
    const h = eye.length()-p.R, sunDir=p.sunDirLocal;
    const shell = clouds?.activePlanet===p ? clouds.marchUniforms : null;
    const depth = shell?.uShellDepth.value??11000;
    const ceiling = shell ? shell.uShellTop.value-p.R : 14000;
    if (h>ceiling+9200) return;
    const star = ramp(0.003,0.095,sun)*(1-ramp(0.21,0.79,w.storm||0));
    const r = enabled.has('rainbow') && w.precipitationKind==='rain' ? ramp(0.02,0.27,w.precipitation)*(1-ramp(0.617,0.672,sun)) : 0;
    const halo = enabled.has('halo') && h<ceiling && sun<0.99999 && star>0 && (w.precipitation??0)<0.1;
    const above = enabled.has('glory') && sun>0.17 && h>900 && !f.walking && f.ship.lengthSq()<400*400;
    if (!(r || halo || above)) return;
    const facing = f.look.dot(sunDir), diagonal = Math.acos(f.cosLimit);
    const see = (dot,lo,hi) => dot>=cos(min(Math.PI,diagonal+hi)) && dot<=cos(max(0,lo-diagonal));
    const cover = w.coverage??0;
    let bow=0, ring=0, glory=0, distance=1000;
    const sample = shell && (r || above) ? clouds.weatherSampleAt(eye) : null;
    const base = sample?.cloudBaseAlt??w.cloudBaseMeters??1400;
    if ((r && h<base+150 && see(-facing,0.61,0.98)) || (halo && see(facing,0.3,0.84))) {
      // The forecast at the sun intercept may differ from the shower here.
      const towards = (height)=>{
        const travel=max(0,height-h)/max(sun,0.065);
        return p.weatherAt(sunward.copy(eye).addScaledVector(sunDir,travel).normalize());
      };
      const path = w.fixture ? w : towards(base+depth*0.32);
      const direct = star*(1-ramp(0.55,0.94,path.coverage??cover))*(1-ramp(0.28,0.87,path.fog||0));
      if (r && see(-facing,0.61,0.98)) {
        // The observer can be standing just outside the cloud shadow.
        // Test the actual background in fs, not the cover above the camera.
        bow = direct*r*(1-ramp(base-160,base+150,h));
      }
      if (halo && direct>0.001 && see(facing,0.3,0.84)) {
        const ice = w.fixture ? w : towards(ceiling+0.41*depth);
        ring=direct*ramp(0.29,0.69,ice.highMask||0)*(1-ramp(0.55,0.91,ice.highType||0));
      }
    }
    if (above && see(-facing,0,0.151)) {
      const top = base + depth*(0.13+0.38*(w.cloudType??0.3)+0.12*(w.convective||0));
      distance=max(1,(h-top)/sun);
      glory=star*ramp(0.18,0.36,sun)*ramp(0.53,0.87,w.fixture ? cover : sample?.cover??cover)
        *ramp(95,470,distance)*(1-ramp(2650,6100,distance));
    }
    this.active=(bow>0.002?1:0)|(ring>0.002?2:0)|(glory>0.002?4:0);
    if (!this.active) return;
    side.crossVectors(up,sunDir);
    if (side.lengthSq()<1e-10) side.set(0,0,1).projectOnPlane(up);
    side.normalize();
    vertical.crossVectors(sunDir,side);
    if (glory>0) shadow.copy(f.ship).addScaledVector(sunDir,-distance-f.ship.dot(up)/sun).normalize();
    else shadow.copy(sunDir).addScaledVector(up,-sun).normalize();
    const a=this.data;
    const put=(i,v,s)=>{v.toArray(a,i);a[i+3]=s;};
    put(16,sunDir,(f.t*0.028)%(Math.PI*200));
    put(20,up,sun);
    put(24,side,parhelion(sun)*180/Math.PI);
    put(28,vertical,1.72+0.35*(w.humidity??0.5));
    put(32,shadow,1-ramp(1150,4200,distance));
    a[36]=bow;a[37]=ring;a[38]=glory;
    a[40]=min(76000,max(24000,0.023*p.R));a[41]=ceiling+0.41*depth;a[42]=distance;
    this.f=f;
  }

  render(renderer,target,depth,camera) {
    if (!this.active || !this.f.root.visible || !depth) return;
    const { backend } = renderer, { device } = backend;
    const dst=backend.get(target.texture).texture, z=backend.get(depth).texture;
    const passClouds = this.f.clouds;
    const c = passClouds?.enabled && passClouds.activePlanet===this.f.p ? passClouds.compositeUniforms : null;
    const t = c?.tCloud?.value;
    const history = t && backend.get(t).texture;
    if (!dst || !z || !history) return;
    this.data[44] = c.uSceneJitterUv?.value.x ?? 0;
    this.data[45] = c.uSceneJitterUv?.value.y ?? 0;
    if (this.device!==device || this.format!==dst.format) {
      this.buffer?.destroy();
      this.device=device;this.format=dst.format;
      this.buffer=device.createBuffer({size:this.data.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      const module=device.createShaderModule({label:'cloud optics',code:optics});
      this.pipeline=device.createRenderPipeline({label:'cloud optics',layout:'auto',
        vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:dst.format,blend}]},
        primitive:{topology:'triangle-strip'}});
      this.depth=null;
    }
    if (this.depth!==z) {
      this.depth=z;
      this.groups=new WeakMap();
    }
    // The resolved cloud target alternates between two textures on every frame.
    let group=this.groups.get(history);
    if (!group) {
      group=device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:this.buffer}},{binding:1,resource:z.createView({aspect:'depth-only'})},
        {binding:2,resource:history.createView()},
      ]});
      this.groups.set(history,group);
    }
    toView.multiplyMatrices(camera.matrixWorldInverse,this.f.root.matrixWorld).setPosition(0,0,0);
    projection.multiplyMatrices(camera.projectionMatrix,toView).toArray(this.data);
    device.queue.writeBuffer(this.buffer,0,this.data);
    const encoder=device.createCommandEncoder({label:'cloud optics'});
    const pass=encoder.beginRenderPass({colorAttachments:[{view:dst.createView(),loadOp:'load',storeOp:'store'}]});
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0,group);
    for(let i=0;i<3;i++) if (this.active & (1<<i)) pass.draw(338,1,0,i);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }
}
