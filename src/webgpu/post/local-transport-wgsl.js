import { surfaceCodec } from '../world/lighting-surface.js';
import { mirrorCodecWGSL } from './reflection-wgsl.js';
import { WOOD_LIGHT_WGSL } from '../../vegetation/understorey-light.js';

const params = /* wgsl */`
struct Params {
  projection: mat4x4f, inverse: mat4x4f, priorView: mat4x4f,
  ground: vec4f, up: vec4f, sampling: vec4f, history: vec4f, options: vec4f,
  // the chart of the stands (understorey-light.js), its axes in the view: where across it a place lies;
  // (in the fourth of history, options and wood: how thick the air is overhead, in red, green and blue)
  // x how far it has come in, y one over its reach, z how far the eye is down among the trees
  woodU: vec4f, woodV: vec4f, wood: vec4f,
}
@group(0) @binding(0) var<uniform> u: Params;
fn positionAt(uv: vec2f, z: f32) -> vec3f {
  let clip=u.inverse*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),z,1);
  return clip.xyz/max(clip.w,1e-10);
}
fn logDistance(p: vec3f) -> f32 { return log2(1.0+max(-p.z,0.0)); }
// (lighting-surface.js)
fn isWater(m: vec4f) -> bool { return abs(m.w*255.0-1.0)<0.5; }
// and in the guide, where the coverage of anything else stands
const WATER_GUIDE=2.0/255.0;
fn guidesWater(g: vec4f) -> bool { return abs(g.a-WATER_GUIDE)<0.5/255.0; }
// How alike two places of a mirroring water lie. Close to, every ripple has a picture
// of its own, and what is taken from those that lean otherwise only clouds it: there a
// few degrees part them. Far off the ripples are finer than what the light is found for.
fn rippleAlike(turned: f32,ld: f32) -> f32 {
  let close=1.0-smoothstep(4.4,7.0,ld); return smoothstep(mix(0.70,0.9930,close),mix(0.94,0.9990,close),turned);
}
// (its own past it knows by where it was, and need not lie quite as it did)
fn rippleKept(turned: f32,ld: f32) -> f32 {
  let close=1.0-smoothstep(4.4,7.0,ld); return smoothstep(mix(0.70,0.960,close),mix(0.94,0.992,close),turned);
}
// The light of anything but water has its distance in a. Water has there, over 1, for
// how much of its mirror its light stands (mirroredByWater), and how far off it is
// comes from the depth of the pixel it was estimated for.
fn litDistance(z: texture_2d<f32>,cell: vec2i) -> f32 {
  let dims=vec2f(textureDimensions(z)); let xy=min(vec2i((vec2f(cell)+0.5)*u.sampling.x),vec2i(dims)-1);
  return logDistance(positionAt((vec2f(xy)+0.5)/dims,textureLoad(z,xy,0).x));
}
// The estimator samples integer texel floor(stride/2), including on even
// grids. The final partial cell can be clamped to the last full-res pixel.
fn lightGrid(pixel: vec2f, dims: vec2f) -> vec2f {
  let stride=u.sampling.x;
  let first=floor(0.5*stride)+0.5;
  let last=ceil(dims/stride)-1.0;
  let regular=(pixel-first)/stride;
  let prior=(last-1.0)*stride+first;
  let end=min(last*stride+first,dims-0.5);
  return select(regular,last-1.0+(pixel-prior)/max(end-prior,vec2f(1.0)),pixel>prior);
}
fn edge(uv: vec2f) -> f32 {
  let d=min(uv,1.0-uv);
  return smoothstep(0.0,0.08,min(d.x,d.y));
}
`;

const inputs = /* wgsl */`
@group(0) @binding(1) var color: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var surface: texture_2d<u32>;
@group(0) @binding(4) var tag: texture_2d<f32>;
@group(0) @binding(5) var donorComposition: texture_2d<f32>;
@group(0) @binding(6) var donorReaction: texture_2d<f32>;
${WOOD_LIGHT_WGSL}
// What a closed roof leaves of the light the open ground throws back. The ground
// in there lies in the shade: taken for a meadow in the sun, it lit every trunk
// and twig from below in one flat tan.
const ROOFED=0.84;
fn groundLeft(p: vec3f) -> f32 {
  let there=u.wood.x*u.wood.z;
  if (there<=0.0) { return 1.0; }
  let at=vec2f(dot(u.woodU,vec4f(p,1)),dot(u.woodV,vec4f(p,1)));
  let known=there*(1.0-smoothstep(0.80,0.98,length(at-0.5)*u.wood.y));
  if (known<=0.0) { return 1.0; }
  let size=vec2i(textureDimensions(stands));
  let tap=at*vec2f(size)-0.5; let f=fract(tap); let o=vec2i(floor(tap));
  let row=array<f32,2>(
    mix(textureLoad(stands,clamp(o,vec2i(0),size-1),0).r,textureLoad(stands,clamp(o+vec2i(1,0),vec2i(0),size-1),0).r,f.x),
    mix(textureLoad(stands,clamp(o+vec2i(0,1),vec2i(0),size-1),0).r,textureLoad(stands,clamp(o+vec2i(1,1),vec2i(0),size-1),0).r,f.x));
  return 1.0-ROOFED*known*standRoof(mix(row[0],row[1],f.y));
}
struct Estimate { @location(0) light: vec4f, @location(1) guide: vec4f }
fn donorStability(pixel: vec2i) -> f32 {
  return 1.0 - max(textureLoad(donorComposition, pixel, 0).x, textureLoad(donorReaction, pixel, 0).x);
}
fn gatherDiffuse(p: vec3f, n: vec3f, uv: vec2f, dims: vec2f, albedo: vec3f) -> vec3f {
  // Keep the planet's diffuse return when a donor moves out of view. A
  // visible surface replaces the incident radiance along its own direction.
  // Isolated foreground layers also see the exterior through openings.
  let ground=u.ground.rgb*(u.ground.a*groundLeft(p));
  let backdrop=ground*(0.5-0.5*dot(n,u.up.xyz));
  var flux=backdrop;
  let taps=u32(u.sampling.y);
  let phase=fract(dot(floor(uv*dims*0.25),vec2f(0.06711056,0.00583715))*52.9829189);
  let radius=min(0.26,3.8*u.projection[1][1]/max(-p.z,0.1)*0.5);
  let start=6.2831853*(phase+u.sampling.z);
  var direction=vec2f(cos(start),sin(start));
  let turn=mat2x2f(vec2f(-0.73736888,0.67549029),vec2f(-0.67549029,-0.73736888));
  for (var i=0u;i<taps;i++) {
    let t=(f32(i)+0.5)/f32(taps);
    let delta=direction*vec2f(dims.y/dims.x,1.0)*radius*(0.14+0.86*t);
    direction=turn*direction;
    let q=uv+delta;
    if (any(q<=vec2f(0)) || any(q>=vec2f(1))) { continue; }
    let pixel=vec2i(q*dims);
    let d=textureLoad(depth,pixel,0);
    if (d==0.0) {
      // An opening in the foreground layer sees the already integrated exterior.
      if (u.up.w>0.5) {
        let toward=normalize(positionAt(q,0.01));
        let sky=clamp(textureLoad(color,pixel,0).rgb,vec3f(0),vec3f(3));
        flux+=sky*(max(dot(n,toward),0.0)*edge(q)*donorStability(pixel)*0.35/f32(taps));
      }
      continue;
    }
    // Recover the centre of the texel that actually supplied the depth.
    let source=positionAt((vec2f(pixel)+0.5)/dims,d);
    let segment=source-p;
    let dist2=dot(segment,segment);
    if (dist2<0.0004 || dist2>100.0) { continue; }
    let wi=segment*inverseSqrt(dist2);
    let receiver=dot(n,wi)-0.025;
    if (receiver<=0.0) { continue; }
    let g=textureLoad(surface,pixel,0).xy;
    let donorN=octDecode(unpack4x8unorm(g.x).xy);
    let emission=select(0.65,max(dot(donorN,-wi),0.0),g.y>>24u!=0u);
    if (emission<=0.0) { continue; }
    // Test the segment against an intervening silhouette in projected space.
    let mid=(p+source)*0.5;
    let cp=u.projection*vec4f(mid,1);
    let midUv=cp.xy/cp.w*vec2f(0.5,-0.5)+0.5;
    let nearest=textureLoad(depth,vec2i(midUv*dims),0);
    let clear=nearest==0.0 || -positionAt(midUv,nearest).z>=-mid.z-max(0.05,0.10*sqrt(dist2));
    if (!clear) { continue; }
    let donor=clamp(textureLoad(color,pixel,0).rgb,vec3f(0),vec3f(3));
    let expected=select(ground*max(-dot(wi,u.up.xyz),0.0),backdrop,u.up.w>0.5);
    let w=receiver*emission*edge(q)*donorStability(pixel)/(1.0+dist2*0.22);
    flux+=(donor-expected)*w*(2.4/f32(taps));
  }
  return max(flux,vec3f(0))*albedo;
}
`;

export function estimateShader(reflection = '') {
  return surfaceCodec+params+inputs+reflection+ /* wgsl */`
@group(0) @binding(${reflection ? 11 : 7}) var stands: texture_2d<f32>;
@fragment fn fs(@builtin(position) pixel: vec4f) -> Estimate {
  let dims=vec2f(textureDimensions(depth));
  let xy=min(vec2i(pixel.xy*u.sampling.x),vec2i(dims)-1);
  let uv=(vec2f(xy)+0.5)/dims;
  let z=textureLoad(tag,xy,0).x;
  let data=textureLoad(surface,xy,0).xy;
  let coverage=unpack4x8unorm(data.y).a;
  if (z<=0.0 || z<textureLoad(depth,xy,0)*0.99999 || coverage<=0.0) { return Estimate(vec4f(0),vec4f(0)); }
  let p=positionAt(uv,z);
  let m=unpack4x8unorm(data.x);
  let water=isWater(m);
  let fade=(1.0-smoothstep(select(48.0,260.0,water),select(125.0,700.0,water),length(p)))*u.sampling.w;
  if (fade<=0.0) { return Estimate(vec4f(0),vec4f(0)); }
  let n=octDecode(m.xy);
  let base=unpack4x8unorm(data.y).rgb;
  let albedo=base*base;
  if (water) {
    ${reflection ? 'let seen=mirroredByWater(p,n,xy,dims,m)*fade;' : 'let seen=vec4f(0);'}
    return Estimate(seen+vec4f(0,0,0,1),vec4f(m.xyz,WATER_GUIDE));
  }
  var delta=vec3f(0);
  if (u.options.x>0.0) { delta=gatherDiffuse(p,n,uv,dims,albedo*(1.0-m.w))*u.options.x; }
  ${reflection ? 'delta+=reflectedLight(p,n,uv,xy,dims,m,albedo,coverage);' : ''}
  return Estimate(vec4f(delta*(coverage*fade),logDistance(p)),vec4f(m.xyz,coverage));
}`;
}

export const denoiseShader = surfaceCodec + params + /* wgsl */`
@group(0) @binding(1) var raw: texture_2d<f32>;
@group(0) @binding(2) var guide: texture_2d<f32>;
@group(0) @binding(3) var last: texture_2d<f32>;
@group(0) @binding(4) var priorGuide: texture_2d<f32>;
@group(0) @binding(5) var velocity: texture_2d<f32>;
@group(0) @binding(6) var reaction: texture_2d<f32>;
@group(0) @binding(7) var composition: texture_2d<f32>;
@group(0) @binding(8) var tag: texture_2d<f32>;
@fragment fn fs(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  let px=vec2i(pix.xy);
  let v=textureLoad(raw,px,0);
  if (v.a==0.0) { return v; }
  let g=textureLoad(guide,px,0);
  let n=octDecode(g.xy);
  var lo=v; var hi=v;
  var sum=v; var weight=1.0;
  // From close over it, level water runs far off within a few pixels, and its waves
  // turn: held to the distance and the slope of a wall it would find neither a
  // neighbour nor its own past, and show the pattern its rays are started in.
  let water=guidesWater(g);
  let strict=select(100.0,6.0,water);
  var away=v.a; if (water) { away=litDistance(tag,px); }
  // Between leaves a mirrored sight finds the sky or a leaf, one frame this and the
  // next that. Held to the pixels right beside it, its past would be cut back to
  // whichever they all show just now, in squares: water asks a wider ring as well.
  var wide=v; var many=1.0;
  for (var i=0u;i<select(4u,16u,water);i++) {
    let d=array<vec2i,16>(vec2i(-1,0),vec2i(1,0),vec2i(0,-1),vec2i(0,1),vec2i(-1,-1),vec2i(1,-1),vec2i(-1,1),vec2i(1,1),
      vec2i(-3,-1),vec2i(3,1),vec2i(1,-3),vec2i(-1,3),vec2i(-3,2),vec2i(3,-2),vec2i(2,3),vec2i(-2,-3))[i];
    let at=clamp(px+d,vec2i(0),vec2i(textureDimensions(raw))-1);
    let q=textureLoad(raw,at,0);
    let neighbor=textureLoad(guide,at,0);
    if (neighbor.a==0.0) { continue; }
    var there=q.a; if (water) { there=litDistance(tag,at); }
    let turned=dot(n,octDecode(neighbor.xy)); let w=select(smoothstep(0.82,0.98,turned),rippleAlike(turned,away),water)*exp2(-strict*abs(there-away)-20.0*abs(neighbor.z-g.z)-select(12.0,1000.0,water)*abs(neighbor.a-g.a));
    let share=select(0.45,1.0,i<8u); sum+=share*w*q; weight+=share*w;
    var near=w;
    if (water) {
      near=smoothstep(0.90,0.99,turned)*exp2(-strict*abs(there-away)-20.0*abs(neighbor.z-g.z)-1000.0*abs(neighbor.a-g.a));
      wide+=share*near*q; many+=share*near;
    }
    if (near>0.15) {lo=min(lo,q); hi=max(hi,q);}
  }
  // (where few of them lie as it does, the pattern the rays start in would show: there all about it are asked)
  if (water) { sum=mix(wide/many,sum/weight,smoothstep(2.5,6.0,weight)); weight=1.0; }
  var current=mix(v,sum/weight,select(0.4+0.38*g.z,0.9,water)); if (!water) { current.a=v.a; }
  if (u.history.z<0.5) { return current; }
  let dims=vec2f(textureDimensions(velocity));
  let xy=min(vec2i(pix.xy*u.sampling.x),vec2i(dims)-1);
  let uv=(vec2f(xy)+0.5)/dims;
  let reprojected=uv+textureLoad(velocity,xy,0).xy+u.history.xy/dims;
  if (any(reprojected<=vec2f(0)) || any(reprojected>=vec2f(1))) { return current; }
  let mask=max(textureLoad(reaction,xy,0).x,textureLoad(composition,xy,0).x);
  if (mask>=1.0) { return current; }
  let expected=logDistance((u.priorView*vec4f(positionAt(uv,textureLoad(tag,xy,0).x),1)).xyz);
  let previousNormal=normalize((u.priorView*vec4f(n,0)).xyz);
  let tap=lightGrid(reprojected*dims,dims);
  let f=fract(tap);
  var priorSum=vec4f(0); var confidence=0.0;
  for (var i=0u;i<4u;i++) {
    let o=vec2i(vec2u(i&1u,i>>1u));
    let old=vec2i(floor(tap))+o;
    let k=select(1.0-f,f,o==vec2i(1));
    if (k.x*k.y<0.0001 || any(old<vec2i(0)) || any(old>=vec2i(textureDimensions(last)))) { continue; }
    let h=textureLoad(last,old,0);
    let prior=textureLoad(priorGuide,old,0);
    if (prior.a<=0.0 || abs(g.z-prior.z)>0.15 || abs(g.a-prior.a)>0.12) { continue; }
    let w=k.x*k.y*select(1.0-smoothstep(0.012,0.045,abs(h.a-expected)),1.0,water)
      *select(smoothstep(0.84,0.97,dot(previousNormal,octDecode(prior.xy))),rippleKept(dot(previousNormal,octDecode(prior.xy)),away),water);
    priorSum+=w*h;
    confidence+=w;
  }
  // (What has a past needs its neighbours less. But where every other ray misses a crown,
  // the pattern they start in shows through it: a longer past, and no single ray for much.)
  if (water) { current=mix(v,sum/weight,mix(0.9,0.62,confidence*(1.0-mask))); }
  let pad=0.004+0.07*abs(v);
  let bounded=clamp(priorSum/max(confidence,0.0001),lo-pad,hi+pad);
  let settled=mix(current,bounded,select(0.81,0.88,water)*confidence*(1.0-mask));
  return vec4f(settled.rgb,select(v.a,settled.a,water));
}`;

export const compositeShader = surfaceCodec + params + mirrorCodecWGSL + /* wgsl */`
@group(0) @binding(1) var filtered: texture_2d<f32>;
@group(0) @binding(2) var guide: texture_2d<f32>;
@group(0) @binding(3) var material: texture_2d<u32>;
@group(0) @binding(4) var tag: texture_2d<f32>;
@group(0) @binding(5) var visible: texture_depth_2d;
@group(0) @binding(6) var probe: texture_2d<u32>;
@fragment fn fs(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  let xy=vec2i(pix.xy);
  let z=textureLoad(tag,xy,0).x;
  let data=textureLoad(material,xy,0).xy;
  if (z<=0.0 || z<textureLoad(visible,xy,0)*0.99999 || data.y>>24u==0u) { discard; }
  let m=unpack4x8unorm(data.x);
  let n=octDecode(m.xy);
  let here=positionAt(pix.xy/vec2f(textureDimensions(tag)),z);
  let ld=logDistance(here); let water=isWater(m);
  // (from close over it, level water runs far off within a few pixels)
  let strict=select(100.0,6.0,water);
  let tap=lightGrid(pix.xy,vec2f(textureDimensions(tag)));
  let f=fract(tap);
  var sum=vec4f(0); var weights=0.0;
  for (var i=0u;i<4u;i++) {
    let o=vec2i(vec2u(i&1u,i>>1u));
    let p=clamp(vec2i(floor(tap))+o,vec2i(0),vec2i(textureDimensions(guide))-1);
    let v=textureLoad(filtered,p,0);
    let g=textureLoad(guide,p,0);
    let k=select(1.0-f,f,o==vec2i(1));
    // (a ripple turned like none of those beside it has their mirror still: left without any it
    // kept what the water was given, as a crumb of clear sky in the picture of a wood)
    let turned=dot(n,octDecode(g.xy)); let angle=select(smoothstep(0.70,0.96,turned),max(rippleAlike(turned,ld),0.02),water);
    var away=v.a; if (water) { away=litDistance(tag,p); }
    let w=k.x*k.y*angle*exp2(-strict*abs(away-ld)-16.0*abs(g.z-m.z))*select(0.0,1.0,g.a>0.0 && guidesWater(g)==water);
    weights+=w; sum+=w*v;
  }
  let whole=max(weights,select(0.12,0.00001,water));
  var got=sum.rgb/whole;
  if (water) {
    let sure=clamp((sum.a-weights)/whole,0.0,1.0);
    got=got*waterMirror(here,n,m.z,u.up.xyz)-sure*givenToWater(unpackMirror(textureLoad(probe,xy,0).x),data.y);
  }
  return vec4f(got,0);
}`;
