import { Float32BufferAttribute } from 'three';
import { geometry, V, tau } from './field.js';

// Millimetres from the thorax. A bent culm shares the root transform but
// stays behind when the insect leaves it.
export function insectModel(dragon) {
  const pos = [], detail = [], index = [];
  const { sin, cos, sqrt } = Math;
  const grid = (cols, rows, part, point) => {
    for (let j=0;j<=rows;j++) for (let i=0;i<=cols;i++) {
      const n = pos.length/3, a = n-1-cols;
      const u = i/cols, v = j/rows;
      pos.push(...point(u,v));
      detail.push(part,u,v);
      if (i*j) index.push(a-1,a,n-1,n-1,a,n);
    }
  };
  const oval = (id,x,y,z,w,h,d) => grid(24,16,id,(u,v)=>{
    const a = u*tau, b = (v-0.5)*Math.PI;
    return [x+w*cos(a)*cos(b),y+h*sin(b),z+d*sin(a)*cos(b)];
  });
  const twig = (id,a,b,r,t) => {
    const start = new V(...a), end = new V(...b), axis = end.clone().sub(start).normalize();
    const right = new V(0,0,1).cross(axis).normalize(), up = right.clone().cross(axis);
    grid(6,1,id,(u,v)=>start.clone().lerp(end,v).addScaledVector(right,(r+(t-r)*v)*sin(u*tau))
      .addScaledVector(up,(r+(t-r)*v)*cos(u*tau)).toArray());
  };
  oval(0,0,0,0,dragon ? 2.45 : 1.65,dragon ? 2.9 : 1.9,4.4);
  oval(0,0,1,4.2,2,1.8,2);
  for (let j=0; j<10; j++) {
    const dz = dragon ? 2.67 : 0.97;
    const r = dragon ? 1.28-0.058*j : 1.37-0.067*j;
    grid(14,4,2+j,(u,v)=>{
      const w=r*(0.89+0.096*sin(v*Math.PI)+0.04*cos(v*tau));
      return [cos(u*tau)*w,(dragon ? 0.25+0.13*(j+v) : -0.15*(j+v))+sin(u*tau)*w,-2.62-dz*(j+v)];
    });
  }
  for (const side of [-1,1]) {
    const s = dragon ? 1 : 0.58;
    oval(1,1.34*s*side,1.93,4.65,1.87*s,1.97*s,1.81*s);
    if (!dragon) {
      const a = [0.61*side,2.2,5.6], b = [1.71*side,6.1,10.3], c = [3.8*side,8.2,15.2];
      twig(12,a,b,0.16,0.14);
      twig(12,b,c,0.14,0.21);
      oval(12,...c,0.28,0.27,0.47);
    }
    for (let j=-1;j<=1;j++) {
      const knee = [(3.2-0.65*j)*side,-1.7,j*3.1], toe = [1.32*side,-6,j*4.8];
      twig(12,[side,0,1.6*j],knee,0.32,0.18);
      twig(12,knee,toe,0.18,0.096);
      twig(12,toe,[side*0.6,-6.85,j*4.9+0.42],0.11,0.07);
    }
    for (const fore of [true,false]) {
      grid(32,12,fore ? 13 : 14,(u,v)=>{
        const edge = 1+0.016*sin(u*46)+0.01*sin(u*93);
        const t = Math.pow(4*u*(1-u),0.50);
        const w = dragon ? (fore ? 5.9 : 8.4)*t*(1-0.23*u) : (fore ? 16.8 : 18.4)*t;
        const x = dragon ? 1.1+u*(fore ? 31 : 29) : 0.9+(fore ? 26 : 20)*u*edge;
        const z = dragon ? (fore ? 1.3+4.4*u : -1.6-5.8*u) : fore ? 0.8+14.2*u : -2.7-9*u;
        return [side*x,1.1+(dragon ? 0.42 : 1.7)*t*sin(v*Math.PI),z+w*(v-0.5)*edge];
      });
    }
  }
  twig(15,[-49,-615,-36],[-6,-62,-29],3.1,1.1);
  twig(15,[-6,-62,-29],[-1,-14,-13],1.22,1.04);
  twig(15,[-1,-14,-13],[0,-7,-5],1.08,1.07);
  twig(15,[0,-7,-5],[0.12,-6.84,8],1.13,0.86);
  twig(15,[0.12,-6.84,8],[-1.2,-4.41,23],0.89,0.28);
  for (const side of [-1,1]) grid(19,5,16,(u,v)=>[u*side*53-1.6,-21+5*side+49*u-40*u*u,
    -14+0.3*side*u*32+11*(v-0.5)*sin(u*3.14)]);
  const g = geometry(pos,index);
  g.setAttribute('detail',new Float32BufferAttribute(detail,3));
  return g;
}

export const insectShader = /* wgsl */`
@vertex fn vs(i: In, @location(6) detail: vec3f) -> Out {
  let tag = detail.x;
  let dragon = i.gait.z>0.5;
  var p = i.p;
  let u = detail.y;
  let v = detail.z;
  if (tag==13.0 || tag==14.0) {
    let a = i.gait.y + select(0.0,0.13,tag==14.0) + 0.066*u*sin(i.gait.x);
    p = vec3f(p.x*cos(a),p.y+abs(p.x)*sin(a),p.z);
  }
  var at = i.pos.xyz+(i.r.xyz*p.x+U.up.xyz*p.y+i.f.xyz*p.z)*0.001;
  if (tag>=15.0) {
    let a = i.f.w;
    let stem = i.f.xyz*cos(a)-i.r.xyz*sin(a);
    at = i.color.xyz+(cross(U.up.xyz,stem)*p.x+U.up.xyz*p.y+stem*p.z)*0.001;
  }
  var o = placed(at,vec3f(1.0),i.r.w,tag,i.gait.z,i.gait.x,detail.yz);
  return o;
}
`;

export const insectFragment = /* wgsl */`
fn dotWing(p: vec2f,x:f32,y:f32,r:f32)->f32 {
  return 1.0-smoothstep(r-0.011,r+0.011,length(p-vec2f(x,y)));
}
fn ridge(x:f32,w:f32)->f32 {
  return 1.0-smoothstep(w,2.0*w,abs(fract(x)-0.5));
}
@fragment fn fs(i:Out)->@location(0) vec4f {
  let n = normalize(cross(dpdx(i.eye),dpdy(i.eye)));
  let v = normalize(i.eye);
  let normal = n*select(-1.0,1.0,dot(n,v)>0.0);
  let q = i.uv;
  let u = q.x;
  let y = q.y;
  let tag = i32(round(i.optical.x));
  let dragon = i.optical.y>0.5;
  let seed = fract(52.982*fract(dot(floor(q*vec2f(370.0,243.0)),vec2f(0.06711,0.00584))));
  let black = vec3f(0.018,0.013,0.009);
  let edge = min(min(u,1.0-u),min(y,1.0-y));
  var c = black;
  var alpha = i.color.a;
  var sheen = 0.0;
  var transmission = 0.0;
  if (tag==15 || tag==16) {
    c = mix(vec3f(0.045,0.071,0.01),vec3f(0.29,0.32,0.06),y);
    c *= 0.86+0.14*sin(y*76.0)+0.25*ridge(y,0.025);
    transmission = 0.38;
  } else if (tag==13 || tag==14) {
    let fore = tag==13;
    if (dragon) {
      let row = y*(6.4+1.6*u)+0.83*sin(u*4.7)+0.51*u*y;
      let rib = max(ridge(row,0.025),ridge(1.7*y+0.23*sin(u*5.0),0.009));
      let vein = max(rib,ridge(u*23.0+0.52*y+0.5*floor(row+0.5)+0.24*sin(row*16.8+u*42.0),0.029));
      let stigma = select(0.0,1.0,y>0.83 && u>0.77 && u<0.92);
      let frameLine = max(stigma,1.0-smoothstep(0.018,0.038,edge));
      c = mix(vec3f(0.25,0.38,0.46)+0.11*cos(vec3f(0,2,4)+dot(v,normal)*11.0+q.x*3.0),black,max(frameLine,vein));
      alpha *= 0.14+0.84*max(frameLine,0.66*vein);
      sheen = 0.36;
    } else {
      let scallop = 0.032*sin(43.0*u+31.0*y);
      let margin = min(1.0-u,select(y,1.0-y,fore)*0.54)+scallop;
      let rim = 1.0-smoothstep(0.085,0.116,margin);
      let vein = ridge(y*(4.4+u*1.1)+0.42*sin(u*4.2)+0.07*sin(8.0*y+u*3.9),0.019);
      c = mix(vec3f(0.37,0.056,0.012),vec3f(0.97,0.29,0.026),smoothstep(0.11,0.5,u));
      c = mix(c,black,rim);
      c = mix(c,vec3f(0.07,0.21,0.51),ridge(u*7.0+y*4.0,0.16)*ridge(margin+0.445,0.02));
      if (fore) {
        let bands = dotWing(q,0.46,0.84,0.132)+dotWing(q,0.7,0.86,0.128)+dotWing(q,0.83,0.65,0.131);
        c = mix(c,black,saturate(bands+dotWing(q,0.35,0.46,0.086)+dotWing(q,0.6,0.39,0.057)));
        c = mix(c,vec3f(0.94,0.77,0.42),dotWing(q,0.58,0.865,0.058)+dotWing(q,0.795,0.796,0.045));
      } else { c=mix(black,c,smoothstep(0.17,0.51,u)); }
      c *= (1.0-0.49*vein)*(0.76+0.42*seed);
      transmission = 0.52;
    }
  } else if (tag==1) {
    let cells = ridge(u*53.0+0.5*floor(y*36.0),0.09)+ridge(y*36.0,0.077);
    c=select(black,vec3f(0.037,0.076,0.077)*(1.26-cells*0.28),dragon);
    sheen=0.0785;
  } else if (tag==0 && dragon) {
    c=mix(vec3f(0.017,0.032,0.022),vec3f(0.63,0.508,0.15),ridge(u*6.4+y,0.054));
  } else if (tag>=2 && tag<10 && dragon) {
    c=mix(black,vec3f(0.043,0.215,0.35),smoothstep(0.04,0.09,y)*(1.0-smoothstep(0.93,0.98,y)));
    sheen=0.18;
  }
  var light = lights.ambientLightColor;
  for(var k=0u;k<lights.numHemisphereLights;k++){light+=getHemisphereLightIrradiance(lights.hemisphereLights[k],normal);}
  var spec=vec3f(0.0);
  for(var k=0u;k<lights.numDirectionalLights;k++){
    let sun=getDirectionalLightInfo(lights.directionalLights[k]);
    var shade=1.0;
    if(k<lights.numDirectionalShadows){
      let m=lights.directionalLightShadows[0];
      shade=getShadow(m.shadowMapSize,m.shadowIntensity,m.shadowBias,m.shadowRadius,i.shadow,fragCoordGL(i.clip));
    }
    let facing=dot(sun.direction,normal);
    light+=shade*sun.color*(saturate(facing)+transmission*saturate(-facing));
    spec+=shade*sun.color*sheen*pow(saturate(dot(normal,normalize(sun.direction+v))),27.0);
  }
  let rgb=applyFog(c*light*RECIPROCAL_PI+spec,i.eye.z);
  return vec4f(rgb*alpha,alpha);
}
`;
