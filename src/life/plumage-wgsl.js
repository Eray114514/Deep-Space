import { THREE_LIGHTING_WGSL } from '../webgpu/world/three-chunks-wgsl.js';

export function featherProgram(vertex,paint) {
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct Bird { up: vec4f }
@group(2) @binding(0) var<uniform> U: Bird;
struct BirdOut {
  @builtin(position) clip: vec4f,
  @location(0) eye: vec3f,
  @location(1) n: vec3f,
  @location(2) tint: vec3f,
  @location(3) detail: vec4f,
  @location(4) shadow: vec4f,
  @location(5) local: vec3f,
  @location(6) @interpolate(flat) fade: vec2f,
}
fn swivel(p: vec2f, a: f32) -> vec2f {
  let s = sin(a);
  let c = cos(a);
  return vec2f(c*p.x-s*p.y, c*p.y+s*p.x);
}

${vertex}
  let right = normalize(cross(U.up.xyz,forward.xyz));
  let wing = right*cos(bank)+cross(forward.xyz,right)*sin(bank);
  let axes = mat3x3f(wing,cross(forward.xyz,wing),forward.xyz);
  let at = origin.xyz+axes*p*origin.w;
  let view = object.modelViewMatrix*vec4f(at,1.0);
  o.clip = frame.projectionMatrix*view;
  // The raised shafts (a millimetre and a half) are drawn while they are wider
  // than a pixel. Further off the shaft painted on the vane stands for them.
  if (detail.z>15.5 && length(view.xyz)>0.48*frame.projectionMatrix[1][1]*origin.w) { o.clip = vec4f(0.0,0.0,2.0,0.0); }
  o.eye = -view.xyz;
  o.n = object.normalMatrix*(axes*n);
  o.tint = tint;
  o.detail = detail;
  o.local = source;
  o.fade = flight.zw;
  if (lights.numDirectionalShadows>0u) {
    o.shadow = lights.directionalShadowMatrix[0]*(object.modelMatrix*vec4f(at,1.0));
  }
  return o;
}

fn noiseCell(p: vec2f) -> f32 {
  var a = fract(vec3f(p.xyx)*vec3f(0.1031,0.1030,0.0973));
  a += dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}

fn softGrain(v: vec2f) -> f32 {
  let a = floor(v);
  let t = smoothstep(vec2f(0.0),vec2f(1.0),fract(v));
  let b = mix(noiseCell(a),noiseCell(a+vec2f(1.0,0.0)),t.x);
  let c = mix(noiseCell(a+vec2f(0.0,1.0)),noiseCell(a+vec2f(1.0)),t.x);
  return mix(b,c,t.y);
}
@fragment fn fs(i: BirdOut) -> @location(0) vec4f {
  let dither = fract(52.982 * fract(dot(floor(i.clip.xy),vec2f(0.06711056,0.00583715))));
  let fade = i.fade.y;
  if (dither>=i.fade.x || (fade>0.0 && dither<fade) || (fade<0.0 && dither>=-fade)) { discard; }
  let view = normalize(i.eye);
  let p = i.local;
  let uv = i.detail.xy;
  // Shafts and barbs thinner than a pixel fade to their mean instead of breaking into dots.
  let texel = fwidth(uv);
  let tag = round(i.detail.z);
  let seed = i.detail.w;
  let eye = tag==6.0;
  let feathers = tag>=8.0 || tag==3.0;
  let close = 1.0-smoothstep(2.0,12.0,length(i.eye));
  let rag = noiseCell(floor(vec2f(p.z,p.y+abs(p.x)*0.45)*1730.0))-0.5;
  let plume = noiseCell(floor(vec2f(p.z*215.0,(p.y+0.17*p.z+0.32*abs(p.x))*2100.0)))-0.5;
  var normal = normalize(i.n);
  let reverse = dot(normal,view)<0.0;
  if (reverse) { normal = -normal; }
  var color = i.tint;
  var transmit = 0.045;
  if (feathers) {
    let edge = abs(uv.x-0.5)*2.0;
    let remex = tag==10.0 || tag==11.0;
    let shaft = 0.094-uv.y*0.059;
    let drawn = max(shaft,3.0*texel.x);
    let rachis = (1.0-smoothstep(0.0,drawn,edge))*shaft/drawn;
    let barb = uv.y-0.039*edge-0.026*edge*edge;
    let barbs = select(73.0,280.0,remex);
    let fine = mix(0.5,noiseCell(vec2f(seed,floor(barb*barbs))),1.0-smoothstep(0.35,1.0,(texel.y+0.1*texel.x)*barbs));
    let misalign = smoothstep(0.72,1.0,edge)*(fine-0.52);
    let rim = smoothstep(0.86,0.98,max(edge,uv.y));
    let white = select(0.0,0.63*smoothstep(0.94,1.0,uv.y),tag==8.0);
    color *= 0.94+0.086*rim+0.22*misalign*close+0.19*(fine-0.5)*close;
    color = mix(color,vec3f(0.53,0.51,0.48),white);
    if (remex) {
      color += vec3f(0.54,0.49,0.42)*rachis*(1.0-0.78*uv.y);
      color *= 0.84+0.106*edge+0.26*fine*close;
      color += vec3f(0.048,0.042,0.037)*(1.0-smoothstep(0.52,0.92,uv.y))*select(0.35,1.0,tag==11.0);
      color *= select(1.03,0.62,reverse);
      transmit = 0.085+rim*0.25;
    } else {
      color *= 1.0+0.07*rachis;
      if (tag>=12.0 && tag<=15.0) {
        color *= 0.86+0.24*smoothstep(0.52,0.94,uv.y)+0.147*rim+(0.21*rag+0.13*plume)*close;
      }
      transmit = 0.11+0.21*rim;
    }
  }
  if (tag==7.0) { color *= 0.63+0.13*rag; }
  if (tag==9.0) {
    let edge = noiseCell(floor(vec2f(uv.y*153.0+p.z*76.0,uv.x*52.0)));
    color *= 0.94+close*(0.16*plume+0.24*rag+0.18*(edge-0.5));
  }
${paint}
if (eye) {
    let iris = length(vec2f(uv.x-0.52,uv.y-0.5)*vec2f(2.3,1.76));
    color = mix(vec3f(0.003),color,smoothstep(0.55,0.73,iris));
  }
  var light = lights.ambientLightColor;
  for (var k=0u;k<lights.numHemisphereLights;k++) {
    light += getHemisphereLightIrradiance(lights.hemisphereLights[k],normal);
  }
  let zenith = normalize(object.normalMatrix*U.up.xyz);
  let lower = saturate(0.5-0.5*dot(zenith,normal));
  let vane = tag==10.0 || tag==11.0;
  let fringe = smoothstep(0.79,1.0,max(abs(2.0*uv.x-1.0),uv.y));
  var specular = vec3f(0.0);
  var through = vec3f(0.0);
  for (var k=0u;k<lights.numDirectionalLights;k++) {
    let sun = getDirectionalLightInfo(lights.directionalLights[k]);
    var shade = 1.0;
    if (k<lights.numDirectionalShadows && object.receiveShadow>0.5) {
      let m = lights.directionalLightShadows[0];
      shade = getShadow(m.shadowMapSize,m.shadowIntensity,m.shadowBias,m.shadowRadius,i.shadow,fragCoordGL(i.clip));
    }
    let facing = dot(normal,sun.direction);
    let elevation = saturate(dot(zenith,sun.direction));
    let bounce = (lower+0.12)*elevation*sqrt(saturate(U.up.w))*vec3f(0.72,0.79,0.86);
    light += sun.color*(bounce+shade*(saturate(facing)+transmit*saturate(-facing)));
    // Keratin forward-scatters near the vane edge. Pigment blocks more
    // light along the shaft. Guard the lobe with the same solar visibility.
    let scatter = pow(saturate(-dot(view,sun.direction)),5.0);
    let softness = select(0.002,0.009,feathers);
    let edge = select(softness,0.023+0.072*fringe,vane);
    through += vec3f(1.0,0.83,0.64)*edge*sun.color*shade*scatter*(0.35+0.65*saturate(-facing));
    let h = saturate(dot(normal,normalize(view+sun.direction)));
    specular += shade*sun.color*select(select(0.007*pow(h,14.0),0.066*pow(h,34.0),tag==4.0),0.49*pow(h,360.0),eye);
  }
  // Other stars use the point-light path in binary systems. The part
  // already folded into the shadow light is removed by getPointLightInfo.
  for (var k=0u;k<lights.numPointLights;k++) {
    let source = lights.pointLights[k];
    let other = getPointLightInfo(source,-i.eye);
    let above = dot(zenith,other.direction);
    let facing = dot(normal,other.direction);
    light += other.color*sunsAbove(source,above)*(saturate(facing)+transmit*saturate(-facing));
  }
  if (eye) {
    specular += vec3f(0.23)*exp(-533.0*dot(normal.xy-vec2f(-0.2,0.27),normal.xy-vec2f(-0.2,0.27))) +
      vec3f(0.011,0.015,0.022)*smoothstep(0.16,0.52,normal.y);
  }
  let axilla = (1.0-smoothstep(0.02,0.143,length(vec2f(abs(p.x)-0.073,p.z-0.023))))*
    (1.0-smoothstep(-0.016,0.052,p.y));
  let ao = mix(0.82,1.0,smoothstep(-0.08,0.04,p.y))*(1.0-0.42*axilla);
  // @lighting exportMaterial(normal, select(0.79,0.15,eye), 0.0, color*ao);
  let rgb = applyFog(color*light*ao*RECIPROCAL_PI+specular+through,i.eye.z);
  return vec4f(rgb,1.0);
}
`;
}

export const wingStroke = /* wgsl */`
    // Smooth hinges: each joint affects the segment distal to its pivot.
    // On recovery the elbow trails, wrist rises and the hand lags behind.
    let wrist = smoothstep(0.36,0.51,extent);
    let primary = select(0.0,1.0,tag==11.0);
    let outer = primary*detail.y*detail.y*detail.w/9.0;
    let sweep = -recovery*(0.164*wrist+0.50*smoothstep(0.41,0.65,extent));
    let finger = (0.007*drive-0.011*recovery+0.013*cos(phase))*(detail.w-5.0)*primary*detail.y*detail.y;
    let swept = swivel(vec2f(extent-0.39,p.z-0.102),sweep+finger+beat*(0.105-0.465*cos(phase))*wrist);
    var span = swept.x+0.39;
    p.z = swept.y+0.102-0.039*recovery*smoothstep(0.06,0.24,extent)*(1.0-wrist);
    let roll = 0.089+beat*(0.888*cos(phase-0.017)+0.035)-0.055*side*bank;
    let elbow = -0.07+beat*(0.111*sin(phase-0.52)+0.22*recovery);
    let hand = beat*(0.27*sin(phase-0.41)-0.68*recovery)+0.025;
    let bend = beat*(0.16*drive-0.22*recovery+outer*0.065)+0.053;
    let twist = (0.147*drive+0.36*recovery-0.153*cos(phase))*beat*smoothstep(0.08,0.52,extent);
    let chord = swivel(vec2f(p.z-0.04,p.y-0.033),twist);
    var xy = vec2f(span,chord.y);
    xy += swivel(vec2f(max(0.0,span-0.55),0.0),bend)-vec2f(max(0.0,span-0.55),0.0);
    xy = vec2f(0.396,0.0)+swivel(xy-vec2f(0.396,0.0),hand*smoothstep(0.356,0.431,span));
    xy = vec2f(0.216,0.0)+swivel(xy-vec2f(0.216,0.0),elbow*smoothstep(0.18,0.259,span));
    xy = vec2f(0.066,0.0)+swivel(xy-vec2f(0.066,0.0),roll);
    let shoulder = beat*(0.017-0.019*cos(phase))*(1.0-smoothstep(0.068,0.28,extent));
    let weight = smoothstep(0.057,0.103,extent)*select(1.0,0.98,tag==15.0);
    p = mix(p,vec3f(side*xy.x,xy.y+0.033+shoulder,chord.x+0.04),weight);
    let ny = swivel(n.zy,twist);
    let nx = swivel(vec2f(n.x*side,ny.x),sweep);
    let nu = swivel(vec2f(nx.x,ny.y),weight*(roll+elbow*smoothstep(0.18,0.259,span)+wrist*hand+bend*smoothstep(0.51,0.60,span)));
    n = vec3f(side*nu.x,nu.y,nx.y);`;

export const plumageShader = featherProgram(/* wgsl */`
@vertex fn vs(@location(0) source: vec3f, @location(1) normal: vec3f,
              @location(2) tint: vec3f, @location(3) detail: vec4f,
              @location(4) origin: vec4f, @location(5) forward: vec4f,
              @location(6) flight: vec4f, @location(7) pose: vec4f) -> BirdOut {
  var o: BirdOut;
  if (origin.w < 0.0001) {
    o.clip = vec4f(0.0,0.0,2.0,0.0);
    return o;
  }
  let phase = flight.x;
  let beat = flight.y;
  let bank = forward.w;
  let tag = detail.z;
  let side = sign(source.x);
  let extent = abs(source.x);
  let drive = sin(phase);
  let recovery = smoothstep(-0.15,0.93,-sin(phase+0.48))*beat;
  var p = source;
  var n = normal;
  if (p.z>0.145 && tag<8.0) {
    // Stretch along the cervical column without scaling the head or bill.
    p.z += 0.024*smoothstep(0.145,0.298,p.z);
  }
  if (tag>=9.0) {
${wingStroke}
  } else {
    let neck = smoothstep(0.106,0.334,p.z);
    let yaw = pose.x*neck;
    let head = swivel(p.xz-vec2f(0.0,0.274),yaw);
    p = vec3f(head.x,p.y,head.y+0.274);
    n = vec3f(swivel(n.xz,yaw),n.y).xzy;
    p.y += pose.y*neck;
    p.y += beat*(0.010-0.011*cos(phase))*smoothstep(0.0,0.073,p.y)
      *(1.0-smoothstep(0.032,0.176,abs(p.z-0.013)));
    if (tag==8.0) {
      p.x *= 1.0+abs(bank)*0.84+0.23*recovery;
      p.y -= 0.015*drive*beat*detail.y;
    }
  }
  p.y -= (0.014*cos(phase-0.51)+0.004*drive)*beat*(1.0-smoothstep(0.095,0.316,p.z));`, /* wgsl */`
  if (tag==0.0 || tag==3.0) {
    let h = p.y-0.049+0.00155*plume*close;
    let z = p.z + 0.0026*rag*close;
    let lateral = abs(p.x);
    if (z>0.122) {
      let cheek = smoothstep(0.283,0.33,z);
      let line = smoothstep(0.16,0.29,z)*(1.0-smoothstep(0.292,0.309,z));
      let stripe = smoothstep(-0.021,-0.014,h+0.056*(0.29-z));
      color = mix(color,vec3f(0.65,0.66,0.65),max(cheek,stripe*line));
      let dark = vec3f(0.015,0.013,0.014);
      let crown = 0.334+0.77*(0.041-h)+lateral*0.096;
      let first = (1.0-smoothstep(0.0043,0.0068+0.004*smoothstep(0.012,0.029,h),abs(z-crown)))*smoothstep(0.012,0.016,h);
      let second = (1.0-smoothstep(0.0016,0.006+0.004*smoothstep(0.001,0.022,h),abs(z-0.317+0.93*(h-0.021))))*smoothstep(0.001,0.007,h+0.37*(z-0.329));
      let nape = smoothstep(0.008,0.011,h+0.065*(0.315-z))*(1.0-smoothstep(0.299,0.314,z));
      let chin = (1.0-smoothstep(-0.024,-0.016,h+0.052*(0.28-z)))*(1.0-smoothstep(0.306,0.343,z));
      let black = max(max(first,second),max(chin,nape)*smoothstep(0.137,0.182,z));
      let lore = abs(h-0.014+0.21*(z-0.362));
      let spot = softGrain(p.zy*559.0+vec2f(plume,rag)*0.41);
      let flecks = (1.0-smoothstep(0.002,0.011,lore))*smoothstep(0.362,0.374,z)*
        (1.0-smoothstep(0.381,0.402,z))*saturate(0.005+spot*0.96+plume*0.61+rag*0.63);
      let orbit = length((p.yz-vec2f(0.063,0.362))*vec2f(149.0,126.0));
      let orbital = 1.0-smoothstep(0.67,1.08+plume*0.21,orbit);
      color = mix(color,dark,max(flecks,black));
      let cheekShade = exp(-1480.0*dot(p.yz-vec2f(0.043,0.381),p.yz-vec2f(0.043,0.381)));
      color *= vec3f(1.0)-cheekShade*vec3f(0.13,0.18,0.24);
      color = mix(color,vec3f(0.095,0.061,0.028),orbital*0.89);
    } else {
      let flank = smoothstep(0.045,0.061,lateral)*(1.0-smoothstep(-0.127,-0.014,z))*smoothstep(-0.191,-0.146,z);
      let bar = sin(539.0*(z+p.y*0.36)+2.4*sin(221.0*z)+2.3*rag);
      color *= 1.0-(0.62+0.21*bar+0.27*rag)*flank;
      let vent = (1.0-smoothstep(-0.145,-0.086,z))*smoothstep(-0.181,-0.163,z);
      color *= 1.0-0.59*vent*smoothstep(0.038,0.051,lateral);
    }
    color *= 1.0+close*(0.16*rag+0.24*plume+0.028*sin(p.y*2400.0+4.0*sin(p.z*293.0)));
  }
  if (tag==4.0) {
    let seam = smoothstep(0.031,0.045,p.y);
    let ridges = softGrain(vec2f(240.0*p.z,1550.0*(p.y+p.z*0.069))+rag*0.42);
    color *= 0.72+0.19*uv.y+0.19*seam+(0.19*rag+0.067*plume+0.27*(ridges-0.5))*close;
    let heel = smoothstep(0.0,0.014,0.409-p.z)*smoothstep(0.17,0.39,abs(uv.x-0.5));
    color *= vec3f(1.0,0.98-0.24*heel,0.93-0.39*heel);
    let rim = exp(-abs(p.y-0.044+0.094*(p.z-0.423))*1200.0);
    color += vec3f(0.19,0.117,0.02)*rim;
    let nail = smoothstep(0.895,0.93,uv.y+0.063*abs(uv.x-0.5)+0.011*rag);
    color = mix(color,vec3f(0.016,0.014,0.013),nail);
  }`);
