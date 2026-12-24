import { THREE_LIGHTING_WGSL } from '../webgpu/world/three-chunks-wgsl.js';

export const birdShader = THREE_LIGHTING_WGSL + /* wgsl */`
struct Bird { up: vec4f, head: vec4f }
@group(2) @binding(0) var<uniform> U: Bird;
struct BirdIn {
  @location(0) p: vec3f,
  @location(1) folded: vec3f,
  @location(2) surface: vec3f,
  @location(3) tint: vec3f,
  @location(4) n: vec3f,
  @location(5) origin: vec4f,
  @location(6) forward: vec4f,
  @location(7) flight: vec4f,
  @location(8) pose: vec4f,
  @location(9) feet: vec4f,
}
struct BirdOut {
  @builtin(position) clip: vec4f,
  @location(0) eye: vec3f,
  @location(1) n: vec3f,
  @location(2) color: vec4f,
  @location(3) surface: vec3f,
  @location(4) shadow: vec4f,
  @location(5) local: vec3f,
  @location(6) @interpolate(flat) transition: f32,
  @location(7) @interpolate(flat) part: f32,
}
fn turn2(p: vec2f,a: f32) -> vec2f {
  let c = cos(a); let s = sin(a);
  return vec2f(c*p.x-s*p.y,s*p.x+c*p.y);
}
fn pitchBird(p: vec3f, a: f32) -> vec3f { return vec3f(p.x,turn2(p.yz,a)); }
fn yawBird(p: vec3f,a: f32) -> vec3f {
  let q = turn2(p.zx,a);
  return vec3f(q.y,p.y,q.x);
}
@vertex fn vs(i: BirdIn) -> BirdOut {
  let phase = i.flight.x;
  let beat = i.flight.y;
  let spread = i.flight.z;
  let legs = i.pose.z;
  let bank = i.forward.w;
  var p = i.p;
  var n = i.n;
  var color = i.tint;
  let tag = i.surface.x;
  let uv = i.surface.yz;
  let flight = smoothstep(0.0,1.0,spread);
  let species = i32(U.head.w);
  let stance = select(-0.259,-0.063,species==3)*(1.0-flight);
  let head = U.head.xyz + vec3f(0.0,-0.105,0.065)*flight;
  if (tag >= 16.0) {
    let side = sign(p.x);
    let x = abs(p.x);
    let recover = beat*smoothstep(-0.45,0.94,cos(phase));
    let shoulder = mix(0.24,0.21+0.97*sin(phase),beat);
    let elbow = shoulder-0.18-0.46*recover;
    let wrist = mix(-0.18,1.02*sin(phase-0.68)-0.58*recover,beat);
    let upper = clamp(x-0.065,0.0,0.15);
    let lower = clamp(x-0.215,0.0,0.175);
    let hand = max(0.0,x-0.39);
    let shaft = max(0.0,x-0.505);
    let sweep = 0.84*recover;
    let curl = shaft*shaft*(0.62-1.6*beat*cos(phase-0.35));
    let twist = (p.z-0.05)*beat*(0.32*cos(phase-x)-recover*x);
    let wide = min(x,0.065)+upper*cos(shoulder)+lower*cos(elbow)+hand*cos(wrist)*cos(sweep);
    let high = p.y+upper*sin(shoulder)+lower*sin(elbow)+hand*sin(wrist)+curl+twist;
    let back = p.z-hand*sin(sweep)-lower*recover*0.32;
    let digit = (tag-18.0)*2.04;
    let fan = select(0.0,(digit-0.45)*uv.y*uv.y*(select(0.083,0.037,species>=3)-0.036*recover),tag>=18.0 && tag<19.0);
    p = mix(i.folded,vec3f(side*wide,high+fan*0.31,back+fan),spread);
    if (tag>=18.0 && tag<19.0 && species==0) {
      let black = smoothstep(0.12,0.31,digit)*smoothstep(0.49-0.21*digit,0.53-0.21*digit,uv.y);
      let mirror = smoothstep(0.82,0.94,digit)*(1.0-smoothstep(0.08,0.105,abs(uv.y-0.83)+0.05*uv.x*uv.x));
      color = mix(color, vec3f(0.014,0.017,0.023), black);
      color = mix(color,vec3f(0.87),max(mirror,smoothstep(0.94,0.97,uv.y)));
    }
    if (tag==17.0 && species==0) { color = mix(color,vec3f(0.855),smoothstep(0.87,0.93,uv.y)); }
    if (species==2 && tag<19.0 && tag>=17.0) { color*=mix(0.76,0.28,smoothstep(0.6,1.0,uv.y)); }
    if (species==3 && tag==17.0) {
      color=mix(color,vec3f(0.018,0.049,0.26),smoothstep(0.52,0.58,uv.y));
      color=mix(color,vec3f(0.82),smoothstep(0.91,0.94,uv.y));
    }
    if (species==4 && tag>=17.0 && tag<19.0) { color+=vec3f(0.34)*smoothstep(0.68,0.99,abs(uv.x)); }
    n = mix(normalize(vec3f(side,9.0*(i.folded.y-0.01),0.0)),vec3f(-side*sin(wrist),cos(wrist),0.0),spread);
    if (tag>=20.0) { n=mix(normalize(vec3f(i.folded.x,i.folded.y-0.01,0.34*i.folded.z)),n,spread); }
  } else if (tag==15.0) {
    let fan = 0.71+flight*(0.45+abs(bank)*0.82+0.82*legs);
    p.x *= fan;
    p = yawBird(p,bank*-0.26);
    p.y += (0.014*legs-0.012+beat*0.012*sin(phase-0.6))*uv.y;
  } else if (tag>=8.0) {
    let side = select(-1.0,1.0,tag>=11.0);
    let foot = select(i.feet.xy,i.feet.zw,side>0.0);
    let hip = vec3f(side*0.033,-0.045,0.0);
    let heel = vec3f(side*0.037,-0.198,0.004);
    let hinge = vec3f(side*0.036,-0.117,-0.013);
    let footAt = mix(vec3f(side*0.031,-0.04,-0.138),heel+vec3f(0.0,foot.y,foot.x),legs);
    let chain = footAt-hip;
    let h = sqrt(max(0.00001,0.085*0.085-0.25*dot(chain,chain)));
    let joint = hip+0.5*chain+(0.39+0.61*(1.0-legs))*h*normalize(vec3f(0.0,-chain.z,chain.y));
    let piece = tag-select(8.0,11.0,side>0.0);
    if (piece==0.0) { p += (joint-hinge)*saturate((hip.y-p.y)/0.072); }
    else if (piece==1.0) { p += mix(joint-hinge,footAt-heel,saturate((hinge.y-p.y)/0.081)); }
    else { p = footAt + pitchBird(p-heel,(1.0-legs)*2.91)*mix(0.56,1.0,legs); }
  } else if (tag>=2.0) {
    p = head + yawBird(pitchBird(p,i.pose.y),i.pose.x);
    n = yawBird(pitchBird(n,i.pose.y),i.pose.x);
  } else if (tag==1.0) {
    let w = smoothstep(0.48,0.73,uv.y);
    p = mix(i.p,i.folded,flight);
    p = head + yawBird(pitchBird(p-head,i.pose.y*w),i.pose.x*w);
    n = yawBird(pitchBird(n,i.pose.y*w),i.pose.x*w);
  }
  if (species>0 && tag>=8.0 && tag<14.0) {
    p.z += select(-0.025,-0.094,species==3);
    if (species==2) { p.x *= 1.43; }
  }
  if (tag<8.0 || tag>=15.0) {
    let fraction = select(1.0,smoothstep(0.53,0.73,uv.y),tag==1.0);
    let cancel = select(0.0,-stance*fraction,tag<8.0);
    p = pitchBird(head+pitchBird(p-head,cancel),stance);
    n = pitchBird(n,stance+cancel);
  }
  let right = normalize(cross(U.up.xyz,i.forward.xyz));
  let base = cross(i.forward.xyz,right);
  let wing = right*cos(bank)+base*sin(bank);
  let axes = mat3x3f(wing,cross(i.forward.xyz,wing),i.forward.xyz);
  let at = i.origin.xyz + axes*p*i.origin.w;
  let view = object.modelViewMatrix*vec4f(at,1.0);
  var o: BirdOut;
  o.clip = frame.projectionMatrix*view;
  o.eye = -view.xyz;
  o.color = vec4f(color,i.flight.w);
  o.n = object.normalMatrix*(axes*n);
  o.surface = i.surface;
  o.local = i.p;
  o.transition = i.pose.w;
  o.part = tag;
  if (lights.numDirectionalShadows>0u) {
    o.shadow = lights.directionalShadowMatrix[0]*(object.modelMatrix*vec4f(at,1.0));
  }
  return o;
}

fn grain(p: vec2f) -> f32 {
  var a = fract(vec3f(p.xyx)*vec3f(0.1031,0.1030,0.0973));
  a += dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
@fragment fn fs(i: BirdOut) -> @location(0) vec4f {
  let threshold = fract(52.982 * fract(dot(floor(i.clip.xy),vec2f(0.06711056,0.00583715))));
  if (i.transition>0.0 && threshold<i.transition) { discard; }
  if (i.transition<0.0 && threshold>=-i.transition) { discard; }
  let tag = i.part;
  let uv = i.surface.yz;
  let vane = tag>=15.0 && tag!=16.0 && tag!=20.0;
  let view = normalize(i.eye);
  let faceNormal = normalize(cross(dpdx(i.eye),dpdy(i.eye)));
  var normal = normalize(i.n);
  if (tag>=8.0 && tag<15.0) { normal=faceNormal; }
  if (tag>=16.0) {
    let back = select(-1.0,1.0,dot(faceNormal,view)>0.0);
    normal = normalize(faceNormal*back + select(0.82,2.4,tag>=20.0)*normal*select(-1.0,1.0,dot(normal,view)>0.0));
  }
  normal *= select(-1.0,1.0,dot(normal,view)>0.0);
  var color = i.color.rgb;
  let shaft = 1.0-smoothstep(0.012,0.041,abs(uv.x));
  let stria = uv.y*191.0-abs(uv.x)*14.0;
  let barb = sin(stria+0.42*sin(stria*0.67));
  let dist = length(i.eye);
  let close = 1.0-smoothstep(1.0,4.0,dist);
  var translucent = 0.0;
  if (vane) {
    let edge = smoothstep(0.69,1.0,abs(uv.x));
    let fine=select(1.0,0.77+0.21*uv.y+0.058*smoothstep(0.87,1.0,uv.y),tag==21.0);
    color *= fine*(0.78+0.22*smoothstep(0.03,0.72,uv.y)+0.17*shaft*(1.0-uv.y)+0.073*barb*close);
    if (tag==21.0) { color*=1.0+0.082*smoothstep(0.85,1.0,abs(uv.x)); }
    translucent = 0.08+0.44*edge+0.16*smoothstep(0.84,1.0,uv.y);
    if (abs(uv.x) > 0.974+0.022*barb) { discard; }
  } else if (tag<=2.0) {
    let coord = vec2f(uv.x*128.0,uv.y*52.0);
    let filaments = coord.x*9.0+1.6*sin(coord.y*2.7+coord.x);
    let fiber = grain(floor(vec2f(filaments,coord.y*1.6)));
    let scallop = fract(coord.y + grain(floor(coord.xx*0.23)));
    let pennant=fract(uv.x*38.0+0.31*floor(uv.y*29.0))-0.5;
    let rim=fract(uv.y*29.0-pennant*pennant+0.038*barb);
    color *= 0.925 + close*(0.111*(fiber-0.5)+0.09*scallop+0.075*rim);
    let socket = length((abs(i.local)-vec3f(0.045,0.165,0.186))*vec3f(1.0,1.3,0.67));
    color *= 0.51+0.49*smoothstep(0.006,0.016,socket);
  }
  let species = i32(U.head.w);
  if (tag==1.0 && species!=0) {
    let dp = i.local-U.head.xyz;
    let tiny = grain(floor(uv*vec2f(370.0,120.0)));
    let tuft = sin(uv.x*263.89+0.77*sin(uv.y*42.0));
    let rag = (tiny-0.5)*0.0031+0.0007*tuft;
    let side = abs(dp.x);
    let sheen = pow(1.0-saturate(dot(normal,view)),1.5);
    let h = dp.y + rag;
    if (species==1) {
      if (i.local.y>0.013+rag || uv.y>0.56) {
        color=mix(vec3f(0.009,0.016,0.043),vec3f(0.017,0.083,0.161),0.17+sheen*0.83);
      }
      if (dp.z>0.004+0.32*side && h<0.002 && h> -0.051+0.29*side) { color=vec3f(0.34,0.071,0.028); }
      if (dp.z>0.031+rag && h>0.009 && h<0.033) { color=vec3f(0.27,0.06,0.027); }
    } else if (species==2) {
      let plumes = fract(uv.x*49.0+0.44*sin(uv.y*16.0))-0.5;
      let plume = fract(uv.y*21.0-1.6*plumes*plumes+0.018*barb);
      let gold = smoothstep(0.42,0.74,uv.y+0.075*plume)*(1.0-smoothstep(-0.027,0.015,dp.z+rag));
      color=mix(vec3f(0.068,0.037,0.022),vec3f(0.36,0.182,0.065),gold);
      color*=0.74+0.09*tuft+0.20*plume+0.24*tiny+0.093*grain(floor(uv*vec2f(114.0,33.0)));
      if (dp.z>0.02 && h<0.027 && h> -0.017) {color*=0.42;}
    } else if (species==3) {
      color=mix(color,vec3f(0.155,0.045,0.018),smoothstep(0.036,0.123,i.local.z));
      if (uv.y>0.565+rag) { color=vec3f(0.82); }
      if (uv.y>0.591+rag) { color=mix(vec3f(0.002,0.025,0.014),vec3f(0.011,0.133,0.086),1.0-abs(dot(normal,view))); }
      let flank = (1.0-smoothstep(0.016,0.134,i.local.z))*(1.0-smoothstep(0.51,0.62,uv.y));
      color *= 1.0+flank*close*0.28*sin(uv.y*840.0+3.1*sin(uv.x*145.0)+0.87*sin(uv.x*334.0));
      if (i.local.z< -0.189+rag) { color=mix(color,vec3f(0.017,0.018,0.016),smoothstep(0.189,0.226,-i.local.z)); }
    } else {
      if (i.local.z<0.061 && i.local.y>0.012) { color=vec3f(0.204,0.229,0.072); }
      let mask = vec3f(0.009,0.015,0.032);
      if (uv.y>0.54+rag) { color=mask; }
      let cheek = length(vec2f((dp.z-0.011)*14.6,(h-0.002)*21.6));
      color=mix(color,vec3f(0.81,0.827,0.75),1.0-smoothstep(0.958,1.022,cheek));
      let line = abs(h-0.011-0.12*dp.z+3.7*dp.z*dp.z);
      let stripe = 0.009-0.061*dp.z;
      if (uv.y>0.60 && dp.z> -0.077) {color=mix(color,mask,1.0-smoothstep(stripe-0.002,stripe+0.002,line));}
      let cap = smoothstep(0.039,0.044,h-4.1*dp.z*dp.z);
      color=mix(color,vec3f(0.038,0.128,0.29)+sheen*vec3f(0.012,0.068,0.099),cap);
    }
    color*=1.0+close*(0.17*(tiny-0.5)+0.052*tuft+0.045*barb);
  }
  if (species==2 && (tag==3.0 || tag==4.0)) {
    let cere = (1.0-smoothstep(0.046,0.061,i.local.z))*(1.0-smoothstep(0.011,0.018,abs(i.local.y)));
    color=mix(color*(1.0-0.71*uv.y),vec3f(0.77,0.382,0.032),cere);
  }
  if (species==0 && tag==4.0) {
    let spot=length((i.local.yz-vec2f(-0.016,0.104))*vec2f(138.0,107.0));
    color=mix(color,vec3f(0.72,0.042,0.009),1.0-smoothstep(0.71,1.2,spot));
  }
  if (tag>=8.0 && tag<14.0) {
    color*=0.91+0.09*cos(i.local.y*1670.0)+0.104*grain(floor(i.local.yz*1210.0));
  }
  if (species==4 && tag==19.0 && uv.y>0.93) {color=mix(color,vec3f(0.76),smoothstep(0.93,0.98,uv.y));}
  if (species==3 && (tag==21.0 || tag==20.0)) {
    color*=1.0+0.14*close*sin(3400.0*i.local.z+2.6*sin(i.local.x*310.0));
  }
  if (species==3 && tag>=3.0 && tag<=4.0 && uv.y>0.9) { color=vec3f(0.048,0.031,0.024); }
  if (tag==20.0) {
    let featherCell = vec2f(uv.x*10.0,uv.y*8.0);
    let wave = fract(featherCell.y)-0.5;
    let layer = fract(featherCell.x+wave*wave+0.33*floor(featherCell.y));
    let end = smoothstep(0.8,1.0,layer)*(1.0-smoothstep(0.29,0.49,abs(wave)));
    color *= 0.975 + 0.062*end+0.037*close*grain(floor(featherCell*vec2f(19.0,57.0)));
  }
  if (tag>=6.0 && tag<=7.0) {
    color += vec3f(0.92)*exp(-pow(length((uv-vec2f(0.038,0.612))*vec2f(13.0,7.0)),2.0)*9.0);
  }
  var light = lights.ambientLightColor;
  for (var k=0u;k<lights.numHemisphereLights;k++) {
    light += getHemisphereLightIrradiance(lights.hemisphereLights[k],normal);
  }
  let eye = tag>=6.0 && tag<=7.0;
  var specular = vec3f(0.0);
  for (var k=0u;k<lights.numDirectionalLights;k++) {
    let sun = getDirectionalLightInfo(lights.directionalLights[k]);
    var shade = 1.0;
    if (k<lights.numDirectionalShadows && object.receiveShadow>0.5) {
      let m = lights.directionalLightShadows[0];
      shade = getShadow(m.shadowMapSize,m.shadowIntensity,m.shadowBias,m.shadowRadius,i.shadow,fragCoordGL(i.clip));
    }
    let facing = dot(normal,sun.direction);
    light += shade*sun.color*(saturate(facing)+translucent*saturate(-facing));
    let h = saturate(dot(normal,normalize(view+sun.direction)));
    specular += shade*sun.color*select(0.013*pow(h,14.0),0.78*pow(h,180.0),eye);
  }
  if (eye) { specular += vec3f(0.85)*exp(-160.0*dot(normal.xy-vec2f(0.23,0.34),normal.xy-vec2f(0.23,0.34))) + vec3f(0.048,0.055,0.07)*smoothstep(0.16,0.52,normal.y)+vec3f(0.12,0.16,0.19)*pow(1.0-saturate(dot(view,normal)),2.0); }
  let ao = mix(0.76,1.0,smoothstep(-0.085,0.05,i.local.y));
  let rgb = applyFog(color*light*ao*RECIPROCAL_PI+specular,i.eye.z);
  return vec4f(rgb*i.color.a,i.color.a);
}
`;
