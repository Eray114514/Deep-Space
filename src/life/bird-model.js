import { Vector3, Float32BufferAttribute, InstancedBufferGeometry } from 'three';

const xyz = (x, y, z) => new Vector3(x,y,z);
const { sin, cos, PI, abs, sqrt } = Math;
const ivory = [0.83,0.84,0.81], mantle = [0.33,0.39,0.45], ink = [0.021,0.023,0.028];
const bill = [0.93,0.51,0.043], foot = [0.59,0.278,0.212];

export const gull = {
  id: 0, name: 'gull', size: 1, webbed: true,
  head: [0,0.154,0.172], body: ivory, mantle, foot, bill,
  // Width, then the dorsal and ventral landmarks at each cross section.
  contour: [
    [0.009,0.038,-0.239,0.022,-0.234],[0.043,0.056,-0.172,-0.014,-0.182],
    [0.067,0.069,-0.109,-0.054,-0.108],[0.086,0.079,-0.046,-0.082,-0.028],
    [0.092,0.085,0.006,-0.085,0.042],[0.089,0.089,0.044,-0.066,0.113],
    [0.078,0.097,0.074,-0.033,0.157],[0.066,0.113,0.095,0.012,0.182],
    [0.057,0.139,0.102,0.065,0.184],[0.050,0.164,0.105,0.102,0.188],
    [0.048,0.184,0.116,0.12,0.214],[0.042,0.198,0.137,0.137,0.224],
    [0.032,0.203,0.162,0.165,0.219],[0.014,0.201,0.183,0.189,0.206],
    [0.0004,0.198,0.195,0.197,0.196],
  ],
  upper: [[0.033,-0.001,0.023,0.014],[0.063,0.002,0.015,0.011],[0.091,0,0.012,0.01],
    [0.107,-0.002,0.011,0.011],[0.12,-0.007,0.007,0.01],[0.126,-0.017,0.001,0.004]],
  lower: [[0.034,-0.011,0.022,0.009],[0.067,-0.010,0.014,0.006],[0.102,-0.013,0.011,0.009],[0.119,-0.016,0.004,0.004]],
};

// Scale the skull about the eye line independently of the thorax.
function species(options) {
  const { skull, chest, length, neck, billLength, billWidth, hook } = options;
  const head = [0,0.154*neck,0.172*length];
  const contour = gull.contour.map(([w,a,b,c,d],j) => {
    const t = Math.max(0,Math.min(1,(j-6)/4));
    const y = h => h*chest*(1-t)+(head[1]+(h-0.154)*skull)*t;
    const z = f => f*length*(1-t)+(head[2]+(f-0.172)*skull)*t;
    return [w*(chest*(1-t)+skull*t),y(a),z(b),y(c),z(d)];
  });
  // The eagle's tomium turns downward ahead of the shorter mandible.
  // Its pointed tip curls back towards the throat.
  if (options.id===2) {
    return { ...options,head,contour,
      upper:[[0.029,-0.002,0.026,0.017],[0.051,0.001,0.022,0.018],
        [0.065,0.0,0.018,0.017],[0.078,-0.004,0.012,0.015],
        [0.084,-0.015,0.007,0.014],[0.084,-0.026,0.004,0.008],[0.079,-0.035,0.0007,0.002]],
      lower:[[0.026,-0.017,0.022,0.011],[0.048,-0.014,0.020,0.012],
        [0.065,-0.016,0.012,0.007],[0.077,-0.018,0.003,0.002]] };
  }
  const beak = (rows,lower) => rows.map(([z,y,w,h],j) => {
    const u = j/(rows.length-1);
    if (options.id===4 || options.id===1) {
      return [0.026*skull+(z-0.026)*billLength,lower ? -0.006+0.002*u : 0.003-0.006*u,
        (0.023-0.021*u)*billWidth,(lower ? 0.008 : 0.012)*(1-0.87*u)];
    }
    const wide = options.id===3 ? 0.021+0.006*sin(u*PI) : w*(1-u*0.49);
    return [0.033*skull+(z-0.033)*billLength,y*billWidth+(lower ? (options.id===3 ? 0.006 : 0.002) : hook*u**4),
      wide*billWidth*(lower && options.id!==3 ? 0.92 : 1),h*billWidth*(options.id===3 ? 0.59 : 1)*(options.id===4 ? 1-0.65*u : 1)];
  });
  return { ...options,head,contour,upper:beak(gull.upper,false),lower:beak(gull.lower,true) };
}

export const swallow = species({
  id:1, name:'swallow', size:0.23, skull:1.04,chest:0.87,length:0.96,neck:0.68,
  billLength:0.42,billWidth:0.68,hook:0.008,body:[0.73,0.53,0.29],mantle:[0.019,0.041,0.092],
  foot:ink,bill:ink,tail:0.364,span:1.02,chord:0.83,
});
export const eagle = species({
  id:2, name:'eagle', size:1.42, skull:1.03,chest:1.07,length:1.05,neck:0.86,
  body:[0.105,0.057,0.031],mantle:[0.081,0.047,0.031],
  foot:[0.66,0.36,0.046],bill:[0.084,0.073,0.068],tail:0.356,span:1.01,chord:1.48,
});
export const mallard = species({
  id:3, name:'mallard', size:0.91, skull:1.17,chest:1.16,length:1.27,neck:1.12,
  billLength:1.12,billWidth:1.07,hook:0.009,body:[0.41,0.375,0.32],mantle:[0.15,0.117,0.087],
  foot:[0.79,0.163,0.009],bill:[0.75,0.46,0.019],tail:0.328,span:0.755,chord:1.24,webbed:true,
});
export const tit = species({
  id:4, name:'tit', size:0.192, skull:1.32,chest:1.19,length:0.96,neck:0.88,
  billLength:0.74,billWidth:0.83,hook:0.014,body:[0.69,0.55,0.082],mantle:[0.055,0.16,0.27],
  foot:[0.124,0.16,0.17],bill:ink,tail:0.451,span:0.685,chord:1.19,
});
export const birds = [gull,swallow,eagle,mallard,tit];

function section(rows, t) {
  const j = Math.min(rows.length - 2, Math.floor(t));
  const a = rows[Math.max(j-1,0)], b = rows[j], c = rows[j+1], d = rows[Math.min(j+2,rows.length-1)];
  const u = t-j;
  return b.map((v,k) => v + 0.5*u*(c[k]-a[k] + u*(2*a[k]-5*v+4*c[k]-d[k] + u*(3*(v-c[k])+d[k]-a[k]))));
}

// The folded location belongs to each vane. Sliding the primaries under the
// scapulars this way keeps the resting wing close to the flank.
export function birdModel(spec = gull, detail = 2) {
  const high = detail === 2, mid = detail > 0;
  const g = new InstancedBufferGeometry();
  const data = { position: [], folded: [], surface: [], tint: [] }, indices = [];
  const vertex = (p, rest, part, u, v, color, shade = 1) => {
    if (spec.id && part>=2 && part<=7 && part!==3 && part!==4) p.multiplyScalar(spec.skull);
    if (spec.id && part>=16) {
      p.x *= spec.span;
      p.z *= spec.chord;
      rest.x *= spec.chest;
      rest.z *= spec.id===3 ? 0.94 : spec.length;
      rest.y *= spec.chest;
    }
    data.position.push(p.x,p.y,p.z);
    data.folded.push(rest.x,rest.y,rest.z);
    data.surface.push(part,u,v);
    data.tint.push(color[0]*shade,color[1]*shade,color[2]*shade);
  };
  const grid = (cols, rows, at) => {
    for (let j=0; j<=rows; j++) for (let i=0; i<=cols; i++) {
      const n = data.position.length/3, a = n-cols-1;
      at(i/cols,j/rows);
      if (i && j) indices.push(a-1,a,n-1,n-1,a,n);
    }
  };
  const round = high ? 36 : mid ? 16 : 8;
  const loft = (rows, part, shade, vertical = false, slices = round) => {
    grid(slices, (rows.length-1)*(high ? 3 : 1), (u,v) => {
      const [z,y,w,h] = section(rows,v*(rows.length-1));
      const a = u*2*PI;
      const p = vertical ? xyz(w*cos(a),z,y+h*sin(a)) : xyz(w*cos(a),y+h*sin(a),z);
      vertex(p,p,part,u,v,shade(p,u,v),0.93+0.07*sin(a));
    });
  };
  const oval = (center, radii, part, color, count = high ? 16 : 8) => {
    grid(count,Math.ceil(count/2), (u,v) => {
      const a = u*2*PI, b = (v-0.5)*PI;
      const p = xyz(center[0]+radii[0]*cos(a)*cos(b),center[1]+radii[1]*sin(b),center[2]+radii[2]*sin(a)*cos(b));
      vertex(p,p,part,u,v,color);
    });
  };
  const rod = (a,b,r,s,part,color) => {
    const axis = b.clone().sub(a).normalize();
    const right = axis.clone().cross(abs(axis.y)>0.88 ? xyz(0,0,1) : xyz(0,1,0)).normalize();
    const normal = axis.clone().cross(right);
    grid(high ? 9 : 5,1,(u,v)=>{
      const t = u*PI*2, w = v ? s : r;
      const p = a.clone().lerp(b,v).addScaledVector(right,w*cos(t)).addScaledVector(normal,w*sin(t));
      vertex(p,p,part,u,v,color);
    });
  };
  const skin = (u,v,offset=0) => {
    const [w,yt,zt,yb,zb] = section(spec.contour,v);
    const a = u*2*PI, k = (1+sin(a))*0.5;
    const p = xyz((w+offset)*cos(a),yb+(yt-yb)*k+sin(a)*offset,zb+(zt-zb)*k);
    if (spec.id===4 && v>6 && v<10) p.z += 0.011*sin((v-6)*PI/4);

    const out = p.clone();
    if (v>3) {
      const t = Math.min(1,(v-3)/6);
      out.y -= (0.105+0.38*(p.y-0.15)*(1-t))*t*t;
      out.z += (0.065+0.065*(1-t))*t;
    }
    const back = p.y>0.042 && p.z<0.043 && v<6;
    return { p,out, color:back ? spec.mantle : spec.body };
  };
  grid(round, (spec.contour.length-1)*(high ? 4 : mid ? 2 : 1),(u,v)=>{
    const {p,out,color} = skin(u,v*(spec.contour.length-1));
    vertex(p,out,1,u,v,color);
  });
  if (high) {
    // Split the edge of the mantle into offset, tapered scapular feathers.
    for (let j=0;j<9;j++) for (let k=0;k<16;k++) {
      const t = 0.013*sin(j*8.17+k*13.4);
      const u0 = (k+0.5*(j%2))/16;
      const v0 = 8.67-j*0.71;
      grid(3,3,(u,v)=>{
        const dv = (v-0.34)*(1.13-0.45*(v0/9));
        const w = (u-0.5)*(0.079-0.048*v*v);
        const {p,out,color} = skin(u0+w+t,v0-dv,0.00036+0.00042*sin(PI*v)*(1-2*(u-0.5)**2));
        vertex(p,out,1,u0+w+t,(v0-dv)/14,color,0.971+0.029*v+t);
      });
    }
  }
  loft(spec.upper,3,()=>spec.bill,false,high ? 22 : 8);
  loft(spec.lower,4,()=>spec.bill,false,high ? 18 : 8);
  for (const side of [-1,1]) {
    const at = (x,y,z) => [side*x,y,z];
    if (mid) {
      oval(at(0.04045,0.011,0.014),[0.0048,0.0082,0.0087],5,spec.id ? ink : [0.65,0.27,0.024]);
      oval(at(0.0409,0.011,0.014),[0.005,0.0068,0.007],5,ink);
      oval(at(0.042,0.011,0.014),[0.0036,0.0056,0.0056],6,spec.id && spec.id!==2 ? [0.042,0.023,0.014] : [0.63,0.51,0.21]);
      oval(at(0.0429,0.011,0.014),[0.0029,0.0035,0.0035],7,[0.003,0.004,0.005]);
      if (spec.id===2) {
        rod(xyz(...at(0.039,0.018,0.004)),xyz(...at(0.037,0.023,0.035)),0.0042,0.007,5,[0.103,0.056,0.028]);
        rod(xyz(...at(0.038,-0.007,0.021)),xyz(...at(0.021,-0.012,0.049)),0.0014,0.0026,3,bill);
        oval(at(0.021,0.006,0.048),[0.0017,0.0025,0.0045],5,ink);
      }
      if (!spec.id) oval(at(0.014,0.005,0.074),[0.0016,0.0023,0.006],5,[0.125,0.052,0.009]);

      if (!spec.id) rod(xyz(...at(0.020,-0.009,0.039)),xyz(...at(0.008,-0.011,0.117)),0.0012,0.0007,3,[0.16,0.055,0.015]);
    }
    const hip = xyz(side*0.033,-0.045,0), ankle = xyz(side*0.036,-0.117,-0.013), heel = xyz(side*0.037,-0.198,0.004);
    const leg = side>0 ? 11 : 8;
    rod(hip,ankle,0.013,0.0049,leg,spec.foot);
    rod(hip,hip.clone().lerp(ankle,0.71),0.026,0.009,leg,spec.body);
    rod(ankle,heel,0.0049,0.0037,leg+1,spec.foot);
    if (mid) {
      oval(ankle.toArray(),[0.0064,0.0078,0.006],leg+1,spec.foot,10);
      oval(heel.toArray(),[0.006,0.005,0.008],leg+2,spec.foot,10);
    }
    if (spec.webbed && high) {
      const spur = heel.clone().add(xyz(side*0.004,0.003,-0.012));
      rod(heel,spur,0.0026,0.0018,leg+2,spec.foot);
      rod(spur,spur.clone().add(xyz(0,-0.003,-0.004)),0.0018,0.0004,leg+2,ink);
    }
    if (!spec.webbed) {
      const hind = heel.clone().add(xyz(side*0.004,-0.002,-0.047));
      rod(heel,hind,0.004,0.003,leg+2,spec.foot);
      rod(hind,hind.clone().add(xyz(0,-0.008,-0.011)),0.003,0.0003,leg+2,ink);
    }
    for (let j=-1;j<=1;j++) {
      const toe = xyz(heel.x+0.031*j,-0.201,(spec.webbed?0.068:0.059)-0.011*abs(j));
      rod(heel,toe,0.0038,0.0018,leg+2,spec.foot);
      if (mid) rod(toe,toe.clone().add(xyz(0.002*j,-0.003,0.006)),0.0019,0.0004,leg+2,ink);
      if (j<1 && spec.webbed) grid(high?5:1,1,(u,v)=>{
        const t = j+u, reach = 0.066-0.014*abs(t)-0.011*sin(PI*u);
        const p = xyz(heel.x+0.03*v*t,-0.199-0.002*v,heel.z+v*reach);
        vertex(p,p,leg+2,u,v,spec.foot,0.84);
      });
    }
  }

  function feather(start,end,width,across,normal,part,color,fold,seed) {
    const span = end.clone().sub(start);
    grid(high ? 4 : 2,high ? 8 : mid ? 4 : 2,(u,v) => {
      const w = u*2-1;
      const belly = Math.pow(Math.max(0,1-(v-0.51)**2*3.68),0.34);
      const x = width*w*belly*(1-0.17*w);
      const t = v-0.046*w*w*Math.pow(v,4);
      const p = start.clone().addScaledVector(span,t).addScaledVector(across,x)
        .addScaledVector(normal,width*(0.39*sin(t*PI)-0.13*w*w));
      vertex(p,fold ? fold(p,w,t,x) : p,part,w,v,color,0.95+0.048*sin(84*seed)+0.046*w-0.18*(1-v));
    });
  }
  const up = xyz(0,1,0);
  const feathers = mid ? 12 : 6;
  for (let j=0; j<feathers; j++) {
    const t = 2*j/(feathers-1)-1;
    const tip = spec.id===1 ? 0.25+0.36*abs(t)**5 : (spec.tail ?? 0.3)-0.011*t*t;
    const width = [0.081,0.15,0.12,0.078,0.072][spec.id];
    feather(xyz(0.032*t,0.025,-0.134),xyz(width*t,0.028-0.008*t*t,-tip),
      0.037*6/feathers,xyz(1,0,0),up,15,spec.id ? spec.mantle : spec.body,null,j);
  }
  if (spec.id===3 && mid) {
    // Paired, rolled upper tail coverts on the breeding drake.
    for (const side of [-1,1]) grid(high ? 6 : 3, high ? 20 : 10,(u,v)=>{
      const a = 4.81*v, radius = 0.041-0.021*v;
      const width = (u-0.5)*(0.026-0.018*v*v);
      const r = radius+side*width*0.52;
      const p = xyz(side*(0.013+0.008*sin(a))+width,
        0.073-r*cos(a)+0.008*u*(1-u),-0.238-r*sin(a));
      vertex(p,p,15,u*2-1,v,[0.008,0.014,0.013],0.8+0.25*u);
    });
  }
  for (const side of [-1,1]) {
    const v3 = (x,y,z)=>xyz(side*x,y,z);
    // A continuous scapular tract rounds the near edge of a folded wing.
    // It rolls on top of the lesser coverts as the shoulder extends.
    const mantlePoint = (u,v,rise=0)=>{
      u = Math.max(0,Math.min(1,u));
      const t = 0.5-0.5*cos(u*PI), h = sin(u*PI);
      const a = 0.37 + (v-0.5)*h*2.08;
      const radius = (0.108-0.036*t)*Math.sqrt(0.6+0.4*sin(u*PI))+rise;
      const rest = v3(radius*cos(a),0.012+radius*0.78*sin(a),0.116-0.305*t);
      const p = v3(0.049+u*0.34,0.022+0.03*u+0.032*sin(PI*v)-0.02*v+rise,0.078-0.032*sin(2*PI*u)-v*0.128);
      return [p,rest];
    };
    grid(high ? 36 : mid ? 16 : 8,high ? 22 : mid ? 8 : 4,(u,v)=>{
      vertex(...mantlePoint(u,v),20,u,v,spec.mantle,0.89+0.1*v);
    });
    if (high) {
      for (let j=0;j<7;j++) for (let k=0;k<8;k++) {
        const shift = sin(j*12.23+k*7.58);
        const start = 0.137+j*0.098+0.027*(k%2)+0.011*shift;
        const row = 0.093+k*0.114+0.014*shift;
        grid(4,5,(u,v)=>{
          const w=u*2-1;
          const s=start+(v-0.19)*(0.126+0.077*start)-0.027*w*w*v;
          const h=row-0.041*v+w*0.086*(1-0.28*v*v);
          const bump=0.00023+(0.0026-0.00086*start)*v*(1-0.67*w*w);
          vertex(...mantlePoint(s,h,bump),21,w,v,spec.mantle,0.91+0.072*v+0.048*shift+0.031*w);
        });
      }
    }
    const folded = (s,v,x,h) => {
      const t = Math.min(1,Math.max(0,s));
      const a = (v-0.31)*1.72;
      const section = Math.sqrt(Math.min(1,0.51+t*2.9))*(1-0.87*t*t);
      const width = (0.092+0.009*sin(t*PI*2))*section;
      const height = 0.079*section;
      return v3(width*cos(a)+x,0.003+0.023*t+height*sin(a)+h,0.118-s*0.471);
    };
    // Rounded leading edge and one continuous underwing under the feather rows.
    grid(high ? 20 : 10,high ? 9 : 4,(u,v)=>{
      const x = 0.047+u*0.48;
      const lead = 0.093-0.034*sin(2*PI*u)-0.039*u;
      const p = v3(x,0.022+0.03*u+0.034*sin(PI*v)-0.023*v,lead-(0.22-0.076*u)*v);
      vertex(p,folded(0.037+0.52*u+0.11*(v-0.48)**2,1-v,-0.003,0.001),16,v,u,spec.mantle);
    });
    const primaries = mid ? 10 : 6, secondaries = mid ? 15 : 7;
    const rows = high ? 4 : mid ? 2 : 1;
    for (let row=0;row<rows;row++) {
      const factor = [1,0.74,0.52,0.32][row];
      for (let j=0; j<secondaries;j++) {
        const s = j/(secondaries-1), x = 0.063+0.345*s;
        const z = 0.061-0.037*sin(PI*s)+0.049*s;
        const a = v3(x,0.025+0.025*s+0.002*row,z);
        const b = v3(x+0.068*s-0.021,0.002+0.011*s+0.006*row,-0.162+0.045*s);
        b.lerp(a,1-factor);
        const fold = (p,w,t,d)=>folded(0.018+0.243*s+(0.31+0.155*s)*t*factor-d*1.3,0.98-0.635*s-0.13*t+d*4.4,0.0014*row,0.0012*row);
        feather(a,b,0.026*15/secondaries,v3(1,0,0),up,row ? 19 : 17,spec.mantle,fold,j+row*21);
      }
      for (let j=0;j<primaries;j++) {
        const s = j/(primaries-1);
        const a = v3(0.381+0.112*s,0.046-0.014*s+0.002*row,0.08-0.021*s);
        const b = v3(0.438+0.315*sin(1.48*s),0.013-0.038*s+0.008*row,-0.116-0.054*sin(PI*s)+0.053*s);
        if (spec.id===2) {
          b.x = side*(0.448+0.299*sin(1.83*s));
          b.z = -0.124+0.175*s**1.72;
          b.y += 0.032*s;
        } else if (spec.id===1) {
          b.z -= 0.147*s;
        } else if (spec.id>=3) {
          b.x = side*(0.442+0.303*sin(2.07*s));
          b.z += 0.138*s;
        }
        b.lerp(a,1-factor);
        const fold = (p,w,t,d)=>folded(0.23+0.13*s+(0.433+0.203*s)*t*factor*(row?0.83:1),
          0.15+0.37*s+0.02*t+d*7.3,0.001*row+(row?0.002:0.01)*t,0.002*row+(row?0:0.016*t));
        const across = v3(cos(1.16*s),0,sin(1.16*s));
        feather(a,b,(spec.id===2 ? 0.029 : 0.032)*10/primaries,across,up,row ? 19 : 18+s*0.49,spec.mantle,fold,j+row*13);
      }
    }
  }
  for (const [name, values] of Object.entries(data)) g.setAttribute(name,new Float32BufferAttribute(values,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
