import { featherProgram, wingStroke } from './plumage-wgsl.js';

// Unsigned 12-bit pairs stored exactly, including in the previous instance matrix.
const skeleton = /* wgsl */`
fn pair(code: f32) -> vec2f {
  let hi = floor(code/4096.0);
  return vec2f(code-4096.0*hi,hi)/4095.0;
}
fn segment(q: vec2f, a: vec2f, b: vec2f, c: vec2f, d: vec2f) -> vec2f {
  let u = b-a;
  let t = q-a;
  let basis = vec2f(dot(t,u),dot(t,vec2f(-u.y,u.x)))/dot(u,u);
  let axis = d-c;
  return c+axis*basis.x+vec2f(-axis.y,axis.x)*basis.y;
}
@vertex fn vs(@location(0) source: vec3f, @location(1) normal: vec3f,
              @location(2) tint: vec3f, @location(3) detail: vec4f,
              @location(4) folded: vec3f, @location(5) foldNormal: vec3f,
              @location(6) origin: vec4f, @location(7) forward: vec4f,
              @location(8) flight: vec4f, @location(9) pose: vec4f) -> BirdOut {
  var o: BirdOut;
  if (origin.w < 0.0001) {
    o.clip = vec4f(0.0,0.0,2.0,0.0);
    return o;
  }
  let phase = flight.x;
  let articulation = pair(pose.y);
  let spread = articulation.x;
  let support = articulation.y;
  let beat = flight.y*spread;
  let bank = select(forward.w,0.0,forward.w>3.0);
  let slope = select(vec2f(0.0),pair(forward.w-4.0)-vec2f(0.5),forward.w>3.0);
  let tag = detail.z;
  let side = sign(source.x);
  let extent = abs(source.x);
  let drive = sin(phase);
  let recovery = smoothstep(-0.15,0.93,-sin(phase+0.48))*beat;
  var p = source;
  var n = normal;
  let heave = (0.017*cos(phase-0.51)+0.006*drive)*beat;
  let reach = spread*(1.0-support*0.88);
  if (tag>=9.0 && tag<=16.0) {
    // The manus swings around the flank after the elbow lifts clear.
${wingStroke}
    if (species==2u && tag==11.0) {
      p.y += 0.026*smoothstep(4.0,9.0,detail.w)*pow(detail.y,3.8);
    }
    let extend = smoothstep(0.0,1.0,spread);
    let arc = 4.0*extend*(1.0-extend)*smoothstep(0.05,0.37,extent);
    p = mix(folded,p,extend)+arc*vec3f(side*0.092,0.108,-0.096);
    n = normalize(mix(foldNormal,n,extend)+vec3f(0.0,0.00001,0.0));
    p.y -= heave;
  } else if (tag>=21.0) {
    let offsets = (pair(select(pose.z,pose.w,side>0.0))-vec2f(0.5))*0.32;
    let knee = vec2f(-0.047,ankleBase+0.033);
    let hock = vec2f(-0.122,ankleBase-0.023);
    let heel = vec2f(-0.193,ankleBase+0.004);
    let hip = knee-vec2f(heave,0.0);
    let grounded = heel+offsets.yx;
    let tucked = vec2f(-0.044,ankleBase-0.129)-vec2f(heave,0.0);
    let plant = mix(tucked,grounded,support);
    // Two-link inverse kinematics with a caudal hock. Under extension keep
    // the foot locked, distributing any compliance over both segments.
    let axis = plant-hip;
    let d = max(0.001,length(axis));
    let a = length(knee-hock);
    let b = length(hock-heel);
    let along = (a*a-b*b+d*d)/(2.0*d);
    let rise = sqrt(max(0.00001,a*a-along*along));
    let foldedHock = hip+(axis*along+vec2f(-axis.y,axis.x)*rise)/d;
    let bend = mix(foldedHock,vec2f(foldedHock.x,plant.y-0.007),support*(1.0-smoothstep(0.0,0.043,abs(offsets.x)))*0.82);
    if (tag==23.0 || tag==24.0) {
      let angle = -2.94*(1.0-support)-slope.x*support;
      p = vec3f(p.x,plant+swivel(p.yz-heel,angle));
      n = vec3f(n.x,swivel(n.yz,angle));
      let pivot = vec2f(0.037*side,plant.x);
      p = vec3f(pivot+swivel(p.xy-pivot,slope.y*support),p.z);
      n = vec3f(swivel(n.xy,slope.y*support),n.z);
      p.x *= 0.66+0.34*support;
    } else {
      let upper = tag!=22.0;
      let a0 = select(hock,knee,upper);
      let b0 = select(heel,hock,upper);
      let a1 = select(bend,hip,upper);
      let b1 = select(plant,bend,upper);
      p = vec3f(p.x,segment(p.yz,a0,b0,a1,b1));
      n = normalize(vec3f(n.x,segment(a0+n.yz,a0,b0,a1,b1)-a1));
    }
  } else {
    let look = (pair(pose.x)-vec2f(0.5))*vec2f(6.0,3.0);
    let weight = smoothstep(cervical.x,cervical.y,source.y+0.28*(source.z-cervical.z))
      *smoothstep(-0.027,0.079,source.z);
    let column = mix(weight,smoothstep(0.0,1.0,weight),0.45);
    let pivot = cervical.yz;
    let tilt = column*look.y;
    let yaw = weight*look.x;
    let yz = swivel(p.yz-pivot,tilt)+pivot;
    let xz = swivel(vec2f(p.x,yz.y-pivot.y),yaw);
    let np = swivel(n.yz,tilt);
    n = vec3f(swivel(vec2f(n.x,np.y),yaw),np.x).xzy;
    p = vec3f(xz.x,yz.x,xz.y+pivot.y);
    // Lower and extend the articulated neck. Keep the cranium level while
    // the base follows the thorax. Scapular motion dies out before the head.
    // In flight the column unfolds along the breast. Distribute extension
    // over the whole tract so the ventral sternum never follows the skull.
    let top = select(0.135,0.083,species==2u || species==1u);
    let anterior = smoothstep(-0.035,0.155,source.z+0.29*source.y);
    let neck = smoothstep(-0.057,top,source.y);
    let advance = smoothstep(-0.055,top+0.008,source.y+0.14*(source.z-cervical.z));
    let drop = neck*anterior;
    p = vec3f(p.x,p.yz+extension*vec2f(drop,advance*anterior)*reach);
    let turn = reach*(1.0-neck)*anterior*0.68;
    n = vec3f(n.x,swivel(n.yz,turn));
    p.y += beat*(0.012-0.013*cos(phase))*smoothstep(0.0,0.071,p.y)*
      (1.0-smoothstep(0.018,0.144,abs(p.z-0.015)));
    if (tag==8.0) {
      let fan = select(1.0,0.62,species==1u);
      p.x *= fan*(1.0+abs(bank)*0.62+0.22*recovery+support*spread*0.43);
      if (species==2u) { p.y += 0.12*abs(p.x)*detail.y; }
      if (species==4u) { p.y += 0.016*abs(p.x)*15.0; }
      p.y -= 0.019*drive*beat*detail.y+0.028*support*spread;
    }
    p.y -= heave*(1.0-weight);
  }`;

const paint = /* wgsl */`
  if (tag==0.0 || tag==3.0 || tag==25.0) {
    let fibre = softGrain(vec2f(217.0*p.z,1780.0*(p.y+0.21*p.z+0.34*abs(p.x)))+rag*0.51);
    color *= 1.0+close*(0.16*rag+0.26*plume+0.25*(fibre-0.5));
  }
  if (tag==4.0) {
    let grain = softGrain(vec2f(310.0*p.z,1600.0*(p.y+0.073*p.z))+rag*0.42)-0.5;
    color *= 0.81+0.21*uv.y+close*(0.20*rag+0.13*plume+0.24*grain);
  }
  if (tag==22.0 || tag==23.0) {
    let scales = sin(uv.y*144.0+2.3*uv.x);
    color *= 0.85+close*(0.091*scales+0.24*rag+0.18*plume);
  }
  if (tag==0.0 || tag==3.0) {
    // Malar feathers break up the orbital mask and throat. The direction
    // of grain turns from the commissure, following the lower jaw.
    let origin = select(vec2f(0.142,0.223),vec2f(0.085,0.222),species==2u);
    let delta = p.yz-origin;
    let temple = exp(-345.0*dot(delta,delta));
    let strands = softGrain(vec2f(194.0*delta.y,1810.0*delta.x-381.0*delta.y+1.23*plume));
    color *= 1.0+temple*close*((strands-0.5)*0.51-0.14);
  }
  if (species==0u) {
    if (tag==11.0 && seed>=6.0 && uv.y<0.92) {
      color *= 0.61;
    }
    if (tag==4.0 && uv.y<0.31) {
      color *= vec3f(0.91,0.83,0.81);
    }
    if (tag==10.0 || tag==11.0) {
      let mirror = tag==11.0 && seed>=8.0;
      let hem = smoothstep(select(0.87,0.94,tag==11.0),select(0.89,0.955,tag==11.0),uv.y+rag*0.01);
      let mirrorSize = select(1.36,1.0,seed>8.5);
      let spot = 1.0-smoothstep(0.79,1.0,mirrorSize*length((uv-vec2f(0.5,0.862))*vec2f(2.12,15.3))+0.084*rag);
      color = mix(color,vec3f(0.68),max(hem,select(0.0,spot,mirror)));
      if (reverse && seed<5.0) { color = mix(color,vec3f(0.61),0.51); }
    }
    if (tag==0.0 || tag==3.0) {
      let eyeRing = length((p.yz-vec2f(0.155,0.184))*vec2f(144.0,122.0));
      let lore = abs(p.y-0.144-0.31*(0.212-p.z));
      let spot = 1.0-smoothstep(0.001,0.011,lore+0.003*rag);
      color *= 1.0-0.27*spot*smoothstep(0.155,0.196,p.z);
      let gape = 1.0-smoothstep(0.001,0.006,abs(p.y-0.144+0.26*(p.z-0.22))+0.002*plume);
      color = mix(color,vec3f(0.31,0.19,0.08),gape*smoothstep(0.195,0.221,p.z));
      color *= 0.56+0.44*smoothstep(0.9,1.92,eyeRing+rag*0.09);
    }
  }
  if (tag==6.0) {
    // Radial iris fibres, dark limbus, and the brow's cast shadow.
    let polar=(uv-vec2f(0.52,0.5))*vec2f(2.24,1.74);
    let radius=length(polar);
    let fibres=sin(atan2(polar.y,polar.x)*63.0+rag*1.72);
    color*=(.86+.17*fibres+.09*rag)*(1.0-.76*smoothstep(.82,1.05,radius));
    color*=1.0-.72*smoothstep(.67,1.0,uv.y);
  }
  if (species==2u) {
    if (tag>=12.0 && tag<=15.0) {
      let vane = smoothstep(0.0,0.18,abs(uv.x-0.5));
      let broken = smoothstep(0.69,1.0,uv.y+0.122*plume);
      color *= 0.58+0.72*noiseCell(vec2f(tag,seed))+0.23*vane;
      color += vec3f(0.071,0.043,0.011)*broken;
    }
    if (tag==0.0 || tag==3.0) {
      let d = p.y-0.090-0.28*(0.175-p.z);
      let hood = smoothstep(0.152,0.198,p.z)*smoothstep(0.055,0.076,p.y);
      let mask = exp(-1520.0*dot(p.yz-vec2f(0.095,0.211),p.yz-vec2f(0.095,0.211)));
      color *= 1.0-0.68*mask+hood*0.71*smoothstep(0.008,0.023,d);
      if (tag==3.0) {
        color *= 0.79+0.93*smoothstep(0.41,1.0,uv.y)+0.23*plume;
      }
    }
    if (tag==11.0 || tag==10.0 || tag==8.0) {
      let bars = sin(uv.y*51.5+seed*0.61-abs(uv.x-0.5)*1.47+0.38*rag);
      color *= 0.82+0.24*bars-0.33*smoothstep(0.76,0.91,uv.y);
    }
    if (tag>=12.0 && tag<=15.0) {
      color += vec3f(0.077,0.041,0.015)*smoothstep(0.89,0.97,uv.y+rag*0.023);
    }
  }
  if (species==3u) {
    if (tag>=11.0 && tag<=15.0) {
      // Buff edging is brightest at a worn free tip. Keep the buried
      // margins dark so they do not form stripes across the folded wing.
      let hem = smoothstep(0.36,0.51,abs(uv.x-0.5)+0.048*rag);
      let wear = smoothstep(0.58,1.0,uv.y+0.07*rag);
      color += vec3f(0.059,0.054,0.043)*hem*(0.14+wear);
      color *= 0.96+0.056*sin(5.43*seed)+0.053*wear;
    }
    if (tag==0.0 || tag==3.0) {
      let boundary = p.z + 0.42*p.y + 0.05*abs(p.x) - 0.073 + rag*0.006;
      let rust = smoothstep(0.046,0.091,p.z)*(1.0-smoothstep(0.049,0.081,p.y));
      color *= 1.0+rust*(0.11*plume+0.14*rag+0.10*sin(270.0*p.y+77.0*p.z+2.6*plume));
      let flank = mix(vec3f(0.414,0.39,0.35),vec3f(0.185,0.067,0.035),smoothstep(-0.02,0.025,boundary));
      color = mix(color,flank,(1.0-smoothstep(0.012,0.05,p.y))*smoothstep(-0.165,-0.114,p.z));
    }
    let sheen = dot(normal,view);
    if (tag==0.0 || tag==3.0) {
      let h = p.y-0.094-0.095*(p.z-0.11)+rag*0.0014;
      if (h>0.0 && p.z>0.056) {
        let iridescence = 0.5+0.5*sin(6.7*sheen+2.7*normal.y+plume*0.17);
        color = mix(vec3f(0.004,0.012,0.028),vec3f(0.012,0.13,0.036),iridescence);
        color *= (0.53+0.79*smoothstep(0.107,0.152,p.y))*(1.0+plume*0.43+0.21*rag);
        let ring = 1.0-smoothstep(0.0043,0.0056,h);
        color = mix(color,vec3f(0.67,0.63,0.56),ring*smoothstep(0.088,0.108,p.z));
        color*=.33+.67*smoothstep(.007,.015,length(p.yz-vec2f(.166,.177)));
      } else if (p.z<0.043 && p.z> -0.134 && p.y<0.028) {
        let marks = sin(p.z*2120.0+1.67*sin(p.y*337.0+0.6*rag)+plume*1.12);
        color *= 1.0+0.17*marks*close;
      }
    }
    if (tag==10.0 && seed>2.0) {
      let blue = mix(vec3f(0.047,0.019,0.132),vec3f(0.024,0.046,0.14),sheen);
      let bars = smoothstep(0.86,0.875,uv.y);
      color = mix(blue,vec3f(0.013),bars);
      color = mix(color,vec3f(0.67),smoothstep(0.936,0.956,uv.y+0.014*rag));
    }
    if (tag==12.0 && seed>3.0 && seed<17.0) {
      color = mix(color,vec3f(0.54),smoothstep(0.785,0.822,uv.y+rag*0.022));
      color = mix(color,vec3f(0.019),smoothstep(0.872,0.912,uv.y));
    }
  }
  if (species==4u) {
    if (tag==8.0) { color = vec3f(0.073,0.188,0.346)*(0.69+0.27*uv.y+0.12*rag); }
    if (tag==0.0 || tag==3.0 || tag==25.0) {
      let side = abs(p.x);
      let h = p.y+rag*0.003+plume*0.002;
      let crown = 0.181-0.16*(p.z-0.135)-1.78*side*side;
      let collar = 0.037+0.47*p.z-0.025*sin(19.0*p.z);
      let line = 0.155+0.089*(0.183-p.z)-max(0.0,0.146-p.z)*0.36+0.003*sin(67.0*p.z)+0.002*rag;
      let blue = vec3f(0.038,0.129,0.299);
      let navy = vec3f(0.007,0.014,0.026);
      if (h>collar-0.018 && p.z>0.004) {
        color = mix(vec3f(0.68,0.66,0.60),blue,smoothstep(crown,crown+0.004,h));
        let eyebrow = (1.0-smoothstep(0.008,0.013,abs(h-line)))*smoothstep(0.033,0.067,p.z);
        let bib = 1.0-smoothstep(0.0,0.006,h-collar);
        let ear = (1.0-smoothstep(0.022,0.061,p.z+0.49*(h-0.126)+0.008*rag))*(1.0-smoothstep(0.105,0.166,h));
        color = mix(color,navy,max(ear,max(eyebrow,bib)));
      } else if (p.y<0.015) {
        color = mix(color,navy,(1.0-smoothstep(0.005,0.026,side))*smoothstep(-0.02,0.05,p.z));
      }
      let eyeDist=length((p.yz-vec2f(.156,.165))*vec2f(55.0,42.0));
      color*=.53+.47*smoothstep(.72,1.28,eyeDist);
      color *= 1.0+close*(0.44*plume+0.27*rag);
    }
    if (tag==13.0) { color = mix(color,vec3f(0.59,0.62,0.58),smoothstep(0.73,0.84,uv.y)); }
    if (tag==11.0 || tag==10.0) { color += vec3f(0.039,0.09,0.15)*smoothstep(0.31,0.49,abs(uv.x-0.5)); }
  }
  if (species==1u) {
    if (reverse && tag>=9.0 && tag<=15.0) {
      color = mix(color,vec3f(0.66,0.523,0.376),1.0-smoothstep(0.138,0.449,abs(p.x)));
    }
    if (tag==0.0 || tag==3.0) {
      let h = p.y+plume*0.004+rag*0.0035+.012*sin(22.0*p.z)
        -.008*sin(12.0*abs(p.x))+.015*(1.0-smoothstep(-.123,.042,p.z));
      let chest = smoothstep(0.105,0.139,p.z);
      let throat = 1.0-smoothstep(0.046,0.073,h+0.25*(p.z-0.142));
      let forehead = smoothstep(0.184,0.201,p.z)*(1.0-smoothstep(0.109,0.128,h));
      let rust = max(forehead,throat*chest*smoothstep(-0.016,0.012,h));
      color = mix(vec3f(.61,.49,.34)*(1.0+.19*plume+.15*sin(23.0*p.z)),vec3f(0.012,0.021,0.049),smoothstep(-0.012,0.003,h+0.034*chest));
      color = mix(color,vec3f(0.128,0.033,0.018),rust);
      color *= 1.0+close*(0.28*plume+0.22*rag);
    }
    if (tag==8.0) {
      let spot = 1.0-smoothstep(0.9,1.0,length((uv-vec2f(0.41+.09*rag,0.85-0.28*pow(seed/5.0,5.0)))*vec2f(3.6+seed*.15,22.0+seed)));
      color = mix(color,vec3f(0.65),spot);
    }
  }
`;

export function birdShader({ id, neck, stretch, ankle }) {
  const definition = 'const species = '+id+'u;\n'+
    'const ankleBase: f32 = '+ankle.toFixed(5)+';\n'+
    'const cervical = vec3f('+neck+');\n'+
    'const extension = vec2f('+stretch+');\n';
  return featherProgram(definition+skeleton,paint);
}
