// Surface model of the Zhenhai dockyard: painted plate, bare steel, foil,
// glazing, radiators and luminaires. Sky visibility and the fixed sodium and
// white floods are baked per corner by tools/blender/zhenhai/build.py.
// One arithmetic body serves GLSL and WGSL; only declarations differ.
import * as THREE from 'three';
import { worldMaterialPort } from '../webgpu/registry.js';
import { legendTexture } from './zhenhai-surfaces.js';
import { envelope, envelopeTextures, panelVertex } from './envelope.js';

const shading = /* glsl */`
  vec3 n = normalize(norm);
  vec3 v = normalize(eye);
  float dist = length(eye);
  float kind = coat.w;
  // Every filtered lookup happens before the finish branches.
  vec3 gm = grain(uv*0.0113+vec2(uv.y,-uv.x)*0.0029);
  vec3 gs = grain(uv*vec2(0.043,0.0071)+gm.rr*0.02);
  vec3 gf = grain(uv*0.37+vec2(-uv.y,uv.x)*0.051);
  float deck = step(0.75,light.a);
  float shellPaint = (1.0-step(0.125,abs(kind)))*(1.0-deck);
  ${envelope}
  float footprint = meter;
  float row = floor(max(kind,4.0)+0.5)-4.0;
  vec4 legend = lettering(vec2(uv.x,1.0-(row+1.0-uv.y)/16.0));
  float close = 1.0-smoothstep(0.05,0.42,footprint);
  float night = 1.0-smoothstep(0.03,1.2,flux.g);
  // Only the berth uses the irradiance atlas and scan. Carry the gradients
  // across the branch, including across markings with 0..1 stencil UVs.
  vec2 apronUV = (localPos.xz+vec2(210.0,0.0))/vec2(420.0,210.0);
  vec2 yardUV = mix(mix(uv,localPos.xy,step(3.5,kind)),vec2(localPos.x,-localPos.z),deck);
  vec2 dx = dFdx(yardUV);
  vec2 dy = dFdy(yardUV);
  vec2 atlasDX = dFdx(apronUV);
  vec2 atlasDY = dFdy(apronUV);
  vec3 illumination = light.rgb;
  if (deck > 0.5) {
    vec3 pool = apronLight(apronUV,atlasDX,atlasDY);
    illumination = vec3(pool.r*mix(0.62,1.0,light.r),pool.gb);
  }
  float ao = illumination.r;
  vec3 bt = cross(n,tangentU);
  vec2 slope = enamelSlope;
  float soot = clamp((1.0-ao)*1.5,0.0,1.0)*(0.45+gm.b);
  vec3 albedo = coat.rgb;
  float metal = 0.0;
  float rough = 0.62;
  vec3 glow = vec3(0.0);
  float sheen = 1.0;
  if (kind < -0.5) {
    // Luminaires: lens, strip and beacon. The beacon phase differs per fitting.
    float gain = 2.2;
    if (kind < -9.0) {
      float seed = fract(dot(floor(localPos*0.05),vec3(0.137,0.611,0.287)));
      gain = 0.12+11.0*pow(max(0.0,cos(phase+seed*6.2832)),38.0);
    } else if (kind < -1.5) {
      gain = 4.6;
    }
    glow = albedo*gain*(0.55+0.45*night);
    albedo = albedo*0.05;
    slope = vec2(0.0);
    rough = 0.3;
  } else if (kind < 0.375) {
    albedo = enamelRGB*mix(vec3(1.0),vec3(0.78,0.74,0.71),soot*0.57);
    metal = mix(0.085+scoured*0.68,0.84,machined)*(1.0-deck);
    rough = topcoat;
  } else if (kind < 0.625) {
    albedo *= 0.85+0.3*gm.r;
    rough = 0.82;
    slope *= 0.4;
  } else if (kind < 0.9) {
    // Multilayer insulation: crinkled, mirror-like, gold.
    slope = (gm.rb-vec2(0.5))*0.9+(gf.rb-vec2(0.5))*0.35*close;
    metal = 1.0;
    rough = 0.24;
    albedo *= 0.8+0.4*gm.g;
  } else if (kind < 1.5) {
    // Curtain wall. Storeys and bays come from sheet coordinates, occupancy
    // from two hashes: rooms, and the departments that share a shift.
    vec2 cell = uv/vec2(3.6,4.4);
    float storey = floor(cell.y);
    vec2 fc = fract(cell);
    // Each storey is partitioned into rooms of two to six bays.
    vec2 qs = fract(vec2(storey,storey+7.0)*vec2(0.1031,0.11369));
    qs += vec2(dot(qs,qs.yx+vec2(19.19)));
    float hs = fract((qs.x+qs.y)*qs.x);
    float shift = fract((qs.x+qs.y)*qs.y);
    float span = 2.0+floor(hs*4.99);
    vec2 id = vec2(floor((cell.x+hs*17.0)/span),storey);
    vec2 q = fract(id*vec2(0.1031,0.11369));
    q += vec2(dot(q,q.yx+vec2(19.19)));
    float h1 = fract((q.x+q.y)*q.x);
    float h3 = fract((q.x+q.y)*q.y);
    vec2 dept = floor(vec2(cell.x/26.0,storey/3.0));
    vec2 q2 = fract(dept*vec2(0.1031,0.11369));
    q2 += vec2(dot(q2,q2.yx+vec2(19.19)));
    float h2 = fract((q2.x+q2.y)*q2.x);
    float ratio = footprint/3.6;
    float res = smoothstep(0.20,1.1,ratio);
    float sparse = smoothstep(0.8,3.0,ratio);
    float haze = smoothstep(3.0,9.0,ratio);
    float aa = clamp(ratio,0.004,0.5);
    float pane = smoothstep(0.045-aa,0.045+aa,fc.x)*smoothstep(0.045-aa,0.045+aa,1.0-fc.x)
      *smoothstep(0.13-aa,0.13+aa,fc.y)*smoothstep(0.10-aa,0.10+aa,1.0-fc.y);
    pane = mix(pane,0.66,res);
    // A third of the rooms are in use, by department. Past a pixel per
    // room only the departments, then only the storeys, can be told apart.
    // At orbital distances preserve districts, not individual window
    // samples. The blocks break up the skyline without a flickering grid.
    vec2 block = floor(uv/vec2(235.0,112.0));
    vec2 q3 = fract(block*vec2(0.131,0.173));
    q3 += vec2(dot(q3,q3.yx+vec2(13.71)));
    float h4 = fract((q3.x+q3.y)*q3.x);
    float lit = mix(step(0.72,h1*0.5+h2*0.35+shift*0.4),mix(0.05+0.6*h2*shift,0.055+0.27*h4,haze),sparse);
    float blind = mix(smoothstep(h3*0.7,h3*0.7+0.05,1.0-fc.y),0.72,res);
    vec3 room = albedo*mix(vec3(1.0),vec3(0.66,0.86,1.2),step(0.78,mix(h3,h4,haze)))*mix(0.55+0.9*h1,1.0,haze);
    // A ceiling line and a darker floor read as depth through the glass.
    float depth = mix(0.62+0.38*smoothstep(0.55,0.95,fc.y)+0.5*exp(-abs(fc.y-0.86)*26.0),0.86,res);
    glow = room*lit*pane*blind*depth*(0.34+1.82*night);
    albedo = mix(vec3(0.055,0.060,0.066),vec3(0.012,0.017,0.024),pane);
    metal = 0.0;
    rough = mix(0.5,0.07,pane);
    slope = vec2(0.0);
    sheen = 1.0+2.0*pane;
  } else if (kind < 2.25) {
    // Radiator: heat pipes under black ceramic, glowing dull red at the root.
    float pitch = uv.y/2.6;
    float fin = mix(0.5+0.5*cos(pitch*6.2832),0.5,smoothstep(0.3,1.3,footprint/2.6));
    float heat = coat.r;
    albedo = vec3(0.020,0.021,0.024)*(0.7+0.6*fin)*(0.85+0.3*gm.r);
    glow = vec3(1.0,0.115,0.018)*heat*heat*heat*(0.10+0.24*night)*(0.72+0.28*fin)*(0.8+0.4*gm.g);
    rough = 0.74;
    slope = vec2(0.0,(fin-0.5)*0.5*(1.0-smoothstep(0.3,1.3,footprint/2.6)));
  } else if (kind < 2.75) {
    vec2 pv = abs(fract(uv/vec2(1.9,3.8))-vec2(0.5));
    float bus = max(smoothstep(0.46,0.49,pv.x),smoothstep(0.47,0.49,pv.y))*(1.0-smoothstep(0.15,0.9,footprint));
    albedo = mix(coat.rgb*(0.7+0.6*gm.r),vec3(0.20,0.21,0.22),bus);
    rough = 0.16;
    slope = vec2(0.0);
    sheen = 2.2;
  } else if (kind < 3.5) {
    float sp = fract((uv.x+uv.y)/9.0);
    float bar = mix(smoothstep(0.47,0.53,abs(sp-0.5)*2.0),0.5,smoothstep(0.25,1.6,footprint/9.0));
    albedo = mix(vec3(0.018),coat.rgb,bar)*(0.78+0.4*gm.r)*(1.0-0.4*soot);
    rough = 0.6;
  } else {
    // Lettering has its own stencil coordinates, independent of the coating.
    if (legend.a < 0.1) { discard; }
    albedo = mix(vec3(0.081,0.090,0.099),coat.rgb*(0.86+0.24*gm.r),legend.a);
    slope = vec2(0.0);
    rough = 0.66;
  }
  // D04. The trolley tracks, tug paths and the middle of the slip wear
  // through the topcoat. Keep painted bars and lettering on the same sheet.
  vec3 spill = vec3(0.0);
  if (light.a > 0.25 && kind >= 0.0 && (kind < 0.38 || kind > 2.75)) {
    vec3 scuff = wear(yardUV*0.089,dx*0.089,dy*0.089);
    vec3 mottling = wear(yardUV*0.022+vec2(0.31,0.48),dx*0.022,dy*0.022);
    float width = abs(localPos.x);
    float track = min(abs(width-76.0),abs(width-84.0));
    float lane = exp(-0.19*track*track)+0.68*exp(-0.015*(width-11.0)*(width-11.0));
    float traffic = deck*lane*(0.58+0.88*gs.r);
    float wearMask = clamp(0.46*scuff.b+0.36*mottling.b+0.18*gm.r,0.0,1.0);
    float faded = smoothstep(0.59,0.89,wearMask+traffic*0.16);
    float marking = max(step(2.75,kind),step(0.51,coat.r));
    float dirt = smoothstep(0.56,0.92,1.0-wearMask+0.25*(1.0-ao));
    // The apron coating is aggregate. On the steel door only flaked paint
    // shows the abrasive layer; preserve the direction of the metal grain.
    float abrasive = mix(0.16+0.38*faded,1.0,deck);
    albedo *= mix(1.0,(0.53+0.94*scuff.r)*(0.65+0.70*mottling.r),abrasive);
    albedo *= mix(vec3(1.0),vec3(0.53,0.46,0.40),dirt*0.8*abrasive);
    albedo *= 1.0-0.31*traffic;
    albedo = mix(albedo,vec3(0.11,0.12,0.13),marking*faded*0.8);
    rough = clamp(rough-0.06*deck-0.14*traffic+abrasive*(0.55*(scuff.g-0.5)+0.23*(mottling.b-0.5)),0.21,0.82);
    slope += (scuff.rg-vec2(0.5))*0.14*abrasive;
    if (deck > 0.5) {
      // Local spill from the green lead-in and blue edge luminaires.
      float edgeZ = clamp(round((localPos.z-41.0)/16.0),0.0,9.0)*16.0+41.0;
      float midZ = clamp(round((localPos.z-87.0)/18.0),0.0,5.0)*18.0+87.0;
      vec2 edgeD = vec2(width-51.6,localPos.z-edgeZ);
      vec2 midD = vec2(width,localPos.z-midZ);
      spill = vec3(0.09,0.32,1.0)/(1.0+dot(edgeD,edgeD)*0.36)
            + vec3(0.06,0.72,0.27)/(1.0+dot(midD,midD)*0.56);
    }
  }
  // Facets smaller than a pixel behave as a rougher lobe.
  rough = max(rough,smoothstep(1.5,48.0,footprint)*0.52);
  vec3 nb = normalize(n+tangentU*slope.x+bt*slope.y);
  float incidence = max(dot(n,sun),0.0);
  float ndl = max(dot(nb,sun),0.0)*min(1.0,incidence*9.0);
  vec3 h = normalize(v+sun);
  float ndh = max(dot(nb,h),0.0);
  float ndv = max(dot(nb,v),0.03);
  float fres = pow(1.0-max(dot(v,h),0.0),5.0);
  vec3 f0 = mix(vec3(0.04),albedo,metal);
  float alpha = rough*rough;
  float a2 = alpha*alpha;
  float dd = ndh*ndh*(a2-1.0)+1.0;
  float lobe = a2/(dd*dd);
  float vis = 0.25/(mix(ndl,1.0,alpha)*mix(ndv,1.0,alpha)+0.04);
  vec3 spec = (f0+(vec3(1.0)-f0)*fres)*min(lobe*vis,24.0)*ndl*sheen;
  vec3 base = albedo*(1.0-metal);
  vec3 direct = flux*vec3(1.09,1.046,0.957)*(base*ndl+spec*(0.30+0.42*shellPaint))*visibility;
  // The planet fills a cone below the yard. Everything else is black sky.
  float down = -dot(nb,up);
  float planetView = smoothstep(-0.62,0.86,down);
  vec3 mirror = reflect(-v,nb);
  float disc = smoothstep(planetCos-0.10,planetCos+0.07,-dot(mirror,up));
  float fview = pow(1.0-ndv,5.0);
  vec3 fenv = f0+(max(vec3(1.0-rough),f0)-f0)*fview;
  vec3 ambient = base*(shine*planetView*bounce+vec3(0.010,0.012,0.017)+vec3(0.013,0.020,0.035)*night);
  ambient += fenv*sheen*(shine*disc*bounce*(1.15-0.75*rough)+vec3(0.008,0.010,0.015));
  float limb = 1.0-smoothstep(0.0,0.05+0.43*rough,abs(dot(mirror,-up)-planetCos));
  ambient += fenv*shine*bounce*limb*(1.0-rough)*1.8*shellPaint;
  // Sunlit decks and frames light their neighbours. One bounce, unshadowed.
  float fill = 0.5+0.5*dot(nb,sun);
  ambient += base*flux*(0.016+0.046*fill*fill);
  // Sodium and white floods. Exposure opens up in the planet's shadow.
  vec3 floods = illumination.g*illumination.g*vec3(1.0,0.56,0.22)+illumination.b*illumination.b*vec3(0.72,0.86,1.0);
  floods += spill;
  vec3 lamp = (base+f0*0.35)*floods*(1.5+2.6*night);
  lamp += shellPaint*fenv*floods*min(2.4,0.29/(rough*rough));
  lamp += deck*fenv*floods*min(0.85,0.13/(rough*rough));
  vec3 radiance = direct+ambient*ao*ao+lamp*(0.4+0.6*ao)+glow;
  float rangeFog = smoothstep(3400.0,104000.0,dist);
  radiance += vec3(0.0045,0.0067,0.0105)*bounce*rangeFog;
`;

const layout = [['sun', 'vec3f'], ['flux', 'vec3f'], ['up', 'vec3f'], ['phase', 'f32'], ['bounce', 'f32'],
  ['lightView', 'mat4x4f'], ['farTile', 'vec4f'], ['nearTile', 'vec4f'], ['midTile', 'vec4f'],
  ['shadowWeight', 'f32'], ['shine', 'vec3f'], ['planetCos', 'f32'], ['seamDetail', 'f32']];

// Separable biweight PCF over the three sun cascades of PortSun.
function shadowTaps(outer) {
  const sums = [];
  const weight = (axis, i) => i === -2 ? 'rim' + axis + '.x' : i === 3 ? 'rim' + axis + '.y' : 'w' + axis + '[' + (i + 1) + ']';
  for (let y = -2; y <= 3; y++) {
    const row = [];
    for (let x = -2; x <= 3; x++) {
      if ((x === -2 || x === 3 || y === -2 || y === 3) !== outer) continue;
      const offset = 'vec2(' + x + '.0,' + y + '.0)';
      row.push(weight('x', x) + '*sunlight(lo+' + offset + '/tile.w,level,tile.w,z+dot(dz,' + offset + '-st))');
    }
    if (row.length) sums.push(weight('y', y) + '*(' + row.join('+') + ')');
  }
  return sums.join('+\n    ');
}

const sampleTile = /* glsl */`
  vec4 tile = mix(nearTile,midTile,step(0.5,level));
  tile = mix(tile,farTile,step(1.5,level));
  float texel = 2.0*tile.z/tile.w;
  vec3 faceNormal = normalize(lightNorm);
  vec3 receiver = lightPos + faceNormal*texel*(.49+.45*(1.0-abs(faceNormal.z)));
  vec2 p = (receiver.xy-tile.xy)/texel + vec2(tile.w*0.5-0.5);
  vec2 st = fract(p);
  vec2 lo = (floor(p)+vec2(0.5))/tile.w;
  float depthScale = 0.5/max(50000.0,farTile.z);
  float z = 0.5-(receiver.z+0.23*texel)*depthScale;
  vec2 dz = faceNormal.xy*(texel*depthScale/max(.045,faceNormal.z));
  vec4 dx = vec4(-1.0,0.0,1.0,2.0)-vec4(st.x);
  vec4 dy = vec4(-1.0,0.0,1.0,2.0)-vec4(st.y);
  float radius = 2.0+softness;
  float falloff = 1.0/(radius*radius);
  vec4 wx = vec4(1.0)-falloff*dx*dx;
  vec4 wy = vec4(1.0)-falloff*dy*dy;
  float sumX = dot(wx,wx);
  float sumY = dot(wy,wy);
  wx *= wx;
  wy *= wy;
  float total = ${shadowTaps(false)};
  if (softness>0.0) {
    vec2 edgeX = vec2(-2.0,3.0)-vec2(st.x);
    vec2 edgeY = vec2(-2.0,3.0)-vec2(st.y);
    vec2 rimx = max(vec2(0.0),vec2(1.0)-falloff*edgeX*edgeX);
    vec2 rimy = max(vec2(0.0),vec2(1.0)-falloff*edgeY*edgeY);
    sumX += dot(rimx,rimx);
    sumY += dot(rimy,rimy);
    rimx *= rimx;
    rimy *= rimy;
    total += ${shadowTaps(true)};
  }
  return total/(sumX*sumY);
`;
const shadowFilter = /* glsl */`
  float visibility = 1.0;
  if (farTile.w > 0.0 && lightNorm.z > 0.0) {
    float face = abs(dot(normalize(norm),normalize(eye)));
    float oblique = min(face,lightNorm.z);
    float soften = 1.0-smoothstep(.21,.67,oblique);
    vec2 fine = abs(lightPos.xy-nearTile.xy)/nearTile.z;
    vec2 city = abs(lightPos.xy-midTile.xy)/midTile.z;
    float first = smoothstep(0.76,0.98,max(fine.x,fine.y));
    float second = smoothstep(0.76,0.98,max(city.x,city.y));
    if (first < 1.0) { visibility = filterSun(lightPos,lightNorm,0.0,soften); }
    if (first > 0.0 && second < 1.0) {
      visibility = mix(visibility,filterSun(lightPos,lightNorm,1.0,0.0),first);
    }
    if (second > 0.0) {
      visibility = mix(visibility,filterSun(lightPos,lightNorm,2.0,0.0),second);
    }
    visibility = mix(1.0,visibility,shadowWeight);
  }
`;

const mathWGSL = code => code.replace(/\b(float|vec[234]) (\w+) =/g, 'var $2 =').replace(/\b(vec[234])\(/g, '$1f(')
  .replaceAll('dFdx(', 'dpdx(').replaceAll('dFdy(', 'dpdy(');
const wgsl = /* wgsl */`
struct Finish {
  ${layout.map(([key, t]) => key + ': ' + t + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: Finish;
@group(2) @binding(1) var enamelTex: texture_2d<f32>;
@group(2) @binding(2) var enamelSampler: sampler;
@group(2) @binding(3) var signs: texture_2d<f32>;
@group(2) @binding(4) var signsSampler: sampler;
@group(2) @binding(5) var farSun: texture_depth_2d;
@group(2) @binding(6) var nearSun: texture_depth_2d;
@group(2) @binding(7) var finishTex: texture_2d<f32>;
@group(2) @binding(8) var finishSampler: sampler;
@group(2) @binding(9) var midSun: texture_depth_2d;
@group(2) @binding(10) var apronTex: texture_2d<f32>;
@group(2) @binding(11) var apronSampler: sampler;
@group(2) @binding(12) var deckTex: texture_2d<f32>;
fn apronLight(st:vec2f,x:vec2f,y:vec2f) -> vec3f { return textureSampleGrad(apronTex,apronSampler,st,x,y).rgb; }
fn wear(st:vec2f,x:vec2f,y:vec2f) -> vec3f { return textureSampleGrad(deckTex,enamelSampler,st,x,y).rgb; }
fn rolled(st:vec2f) -> vec3f { return textureSample(enamelTex,enamelSampler,st).rgb; }
fn grain(st:vec2f) -> vec3f { return textureSample(finishTex,finishSampler,st).rgb; }
fn lettering(st:vec2f) -> vec4f { return textureSample(signs,signsSampler,st); }
fn sunlight(uv: vec2f,edge: f32,res: f32,z: f32) -> f32 {
  let pixel = vec2i(uv*res);
  if (edge < 0.5) { return step(z,textureLoad(nearSun,pixel,0)); }
  if (edge < 1.5) { return step(z,textureLoad(midSun,pixel,0)); }
  return step(z,textureLoad(farSun,pixel,0));
}
fn filterSun(lightPos: vec3f,lightNorm: vec3f,level: f32,softness: f32) -> f32 {
  let nearTile = U.nearTile;
  let midTile = U.midTile;
  let farTile = U.farTile;
  ${mathWGSL(sampleTile)}
}
struct Out {
  @builtin(position) position: vec4f,
  @location(0) eye: vec3f,
  @location(1) norm: vec3f,
  @location(2) uv: vec2f,
  @location(3) coat: vec4f,
  @location(4) lightPos: vec3f,
  @location(5) lightNorm: vec3f,
  @location(6) tangentU: vec3f,
  @location(7) localPos: vec3f,
  @location(8) light: vec4f,
  @location(9) panel: vec3f,
}
@vertex fn vs(@location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
              @location(3) coat: vec4f, @location(4) tangent: vec4f, @location(5) light: vec4f) -> Out {
  var out: Out;
  out.position = frame.projectionMatrix * (object.modelViewMatrix*vec4f(pos,1.0));
  out.eye = frame.cameraPosition - (object.modelMatrix*vec4f(pos,1.0)).xyz;
  out.norm = (object.modelMatrix*vec4f(normalize(n),0.0)).xyz;
  out.uv = uv;
  out.localPos = pos;
  // Signed 16-bit normalised: paint as a square root, kind in 1/1024.
  let paint = coat.rgb;
  out.coat = vec4f(paint*paint,coat.w*31.9990234375);
  out.light = light;
  out.lightPos = (U.lightView * object.modelMatrix * vec4f(pos,1.0)).xyz;
  out.lightNorm = (U.lightView * vec4f(out.norm,0.0)).xyz;
  out.tangentU = (object.modelMatrix*vec4f(normalize(tangent.xyz),0.0)).xyz;
  let axisW = tangent.w;
  ${mathWGSL(panelVertex)}
  out.panel = chart;
  return out;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let eye = i.eye;
  let norm = i.norm;
  let uv = i.uv;
  let coat = i.coat;
  let light = i.light;
  let sun = U.sun;
  let flux = U.flux;
  let phase = U.phase;
  let shadowWeight = U.shadowWeight;
  let up = U.up;
  let bounce = U.bounce;
  let shine = U.shine;
  let planetCos = U.planetCos;
  let seamDetail = U.seamDetail;
  let panel = i.panel;
  let lightPos = i.lightPos;
  let lightNorm = i.lightNorm;
  let farTile = U.farTile;
  let nearTile = U.nearTile;
  let midTile = U.midTile;
  let tangentU = i.tangentU;
  let localPos = i.localPos;
  ${mathWGSL(shadowFilter)}
  ${mathWGSL(shading)}
  return vec4f(radiance,1.0);
}`;

const vary = 'varying vec3 eye, norm, lightPos, lightNorm, tangentU, localPos, panel; varying vec2 st; varying vec4 coat, light;';
const port = worldMaterialPort((material) => {
  material.userData.wgslWorld = {
    code: wgsl, layout, uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['aCoat', 'vec4f'], ['aAxis', 'vec4f'],
      ['aLight', 'vec4f']],
    textures: [{ binding: 1, uniform: 'enamelTex', sampler: { binding: 2 } },
      { binding: 3, uniform: 'signs', sampler: { binding: 4 } },
      { binding: 5, uniform: 'farSun', sampleType: 'depth' },
      { binding: 6, uniform: 'nearSun', sampleType: 'depth' },
      { binding: 7, uniform: 'finishTex', sampler: { binding: 8 } },
      { binding: 9, uniform: 'midSun', sampleType: 'depth' },
      { binding: 10, uniform: 'apronTex', sampler: { binding: 11 } },
      { binding: 12, uniform: 'deckTex' }],
    phase: 'opaque', castShadow: false, firstDrawRequired: true,
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}, { bindingScope: 'pass' });

export function yardFinish(images) {
  const { enamel, grain } = envelopeTextures(images);
  const markings = legendTexture();
  const mat = new THREE.ShaderMaterial({
    name: 'Zhenhai / yard finish',
    uniforms: {
      enamelTex: { value: enamel }, signs: { value: markings }, finishTex: { value: grain }, seamDetail: { value: 1 },
      // The exterior can already be in view while the service layer loads.
      apronTex: { value: enamel }, deckTex: { value: enamel },
      sun: { value: new THREE.Vector3(0, 1, 0) }, up: { value: new THREE.Vector3(0, 1, 0) },
      flux: { value: new THREE.Vector3() }, shine: { value: new THREE.Vector3(.27, .32, .43) },
      bounce: { value: 1 }, phase: { value: 0 }, planetCos: { value: .73 }, shadowWeight: { value: 1 },
      lightView: { value: new THREE.Matrix4() },
      farTile: { value: new THREE.Vector4(0, 0, 0, 0) }, nearTile: { value: new THREE.Vector4() },
      midTile: { value: new THREE.Vector4() },
      farSun: { value: null }, nearSun: { value: null }, midSun: { value: null },
    },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aCoat;
      attribute vec4 aLight;
      attribute vec4 aAxis;
      uniform mat4 lightView;
      ${vary}
      void main() {
        st = uv;
        localPos = position;
        eye = cameraPosition - (modelMatrix*vec4(position,1.0)).xyz;
        norm = mat3(modelMatrix)*normalize(normal);
        lightPos = (lightView*modelMatrix*vec4(position,1.0)).xyz;
        lightNorm = mat3(lightView)*norm;
        tangentU = mat3(modelMatrix)*normalize(aAxis.xyz);
        float axisW = aAxis.w;
        ${panelVertex}
        panel = chart;
        vec3 paint = aCoat.rgb;
        coat = vec4(paint*paint,aCoat.w*31.9990234375);
        light = aLight;
        gl_Position = projectionMatrix*(modelViewMatrix*vec4(position,1.0));
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D enamelTex, signs, finishTex, apronTex, deckTex;
      uniform highp sampler2D farSun, nearSun, midSun;
      uniform vec4 farTile, nearTile, midTile;
      uniform vec3 sun, flux, up, shine;
      uniform float phase, bounce, shadowWeight, planetCos, seamDetail;
      ${vary}
      vec3 rolled(vec2 p) { return texture2D(enamelTex,p).rgb; }
      vec3 apronLight(vec2 p,vec2 x,vec2 y) { return textureGrad(apronTex,p,x,y).rgb; }
      vec3 wear(vec2 p,vec2 x,vec2 y) { return textureGrad(deckTex,p,x,y).rgb; }
      vec3 grain(vec2 p) { return texture2D(finishTex,p).rgb; }
      vec4 lettering(vec2 p) { return texture2D(signs,p); }
      float sunlight(vec2 p,float edge,float res,float z) {
        return step(z,edge<0.5 ? texture2D(nearSun,p).r : edge<1.5 ? texture2D(midSun,p).r : texture2D(farSun,p).r);
      }
      float filterSun(vec3 lightPos, vec3 lightNorm, float level, float softness) {
        ${sampleTile}
      }
      void main() {
        #include <logdepthbuf_fragment>
        vec2 uv = st;
        ${shadowFilter}
        ${shading}
        gl_FragColor = vec4(radiance,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  mat.addEventListener('dispose', () => { enamel.dispose(); markings.dispose(); grain.dispose(); });
  return port(mat);
}
