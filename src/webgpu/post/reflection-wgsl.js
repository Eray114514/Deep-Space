// The pyramid starts at a 2x2 footprint; level -1 traces the original pixel.
// Padded mip dimensions keep every cell aligned even for odd FSR render sizes.
export const depthReduction = (first) => /* wgsl */`
@group(0) @binding(0) var source: ${first ? 'texture_depth_2d' : 'texture_2d<f32>'};
@group(0) @binding(1) var light: texture_2d<f32>;
${first ? `@group(0) @binding(2) var reaction: texture_2d<f32>;
@group(0) @binding(3) var composition: texture_2d<f32>;` : ''}
struct Tap { z: f32, flux: vec4f }
fn at(p: vec2i) -> Tap {
  let q = min(p, vec2i(textureDimensions(source)) - 1);
  let radiance = textureLoad(light, q, 0);
  ${first ? `let stable = 1.0 - max(textureLoad(reaction, q, 0).x, textureLoad(composition, q, 0).x);
  return Tap(textureLoad(source, q, 0), vec4f(min(radiance.rgb, vec3f(12)) * stable, stable));`
    : 'return Tap(textureLoad(source, q, 0).x, radiance);'}
}
struct Cell { @location(0) depth:f32, @location(1) radiance:vec4f }
@fragment fn fs(@builtin(position) pixel: vec4f) -> Cell {
  let p=vec2i(pixel.xy)*2;
  let a=at(p); let b=at(p+vec2i(1,0)); let c=at(p+vec2i(0,1)); let d=at(p+vec2i(1,1));
  let nearest = max(max(a.z, b.z), max(c.z, d.z));
  let weights = 1.0 - smoothstep(vec4f(0.06), vec4f(0.22), (nearest - vec4f(a.z,b.z,c.z,d.z)) / max(nearest, 1e-8));
  // Alpha is the fraction of the footprint supported by stable, co-depth radiance.
  return Cell(nearest, 0.25 * (a.flux*weights.x + b.flux*weights.y + c.flux*weights.z + d.flux*weights.w));
}`;

// What a water was given for a mirror by its own shader, which knows of the sky and
// roughly of the woods and hills round it (streamMirror in terrain-wgsl.js).
export const mirrorCodecWGSL = /* wgsl */`
// The sky in a level water, and how much of it woods and hills have left (packMirror).
fn unpackMirror(bits: u32) -> vec4f {
  let share=f32(bits>>24u)/255.0;
  return vec4f(vec3f(f32(bits&63u),f32((bits>>6u)&63u),f32((bits>>12u)&63u))/63.0*exp2((f32((bits>>18u)&63u)-48.0)*0.25),share*share);
}
// All it was given: that, and the woods, the hills and the air before them (packWater).
fn givenToWater(sky: vec4f,bits: u32) -> vec3f {
  let part=f32((bits>>12u)&255u)/255.0; let warm=f32((bits>>20u)&15u)/15.0;
  return sky.rgb*sky.a+part*part*max(sky.r,max(sky.g,sky.b))*vec3f(0.4+1.2*warm,1.0,0.42);
}
// How much of what comes along its mirrored sight a water sends to the eye. up: in view space.
fn waterMirror(p: vec3f,n: vec3f,rough: f32,up: vec3f) -> f32 {
  let nv=mix(clamp(dot(n,-normalize(p)),0.0,1.0),max(-dot(normalize(p),up),0.0),0.6*smoothstep(4.0,20.0,length(p)));
  let chop=max(rough*rough-0.008,0.0)/1.3;
  return 0.02+0.96*pow(1.0-min(sqrt(nv*nv+0.4*chop*chop),1.0),5.0);
}
`;

export const reflectionWGSL = mirrorCodecWGSL + /* wgsl */`
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var probe: texture_2d<u32>;
@group(0) @binding(9) var radiancePyramid: texture_2d<f32>;
@group(0) @binding(10) var coneSampler: sampler;
fn projected(p: vec3f) -> vec3f {
  let c=u.projection*vec4f(p,1);
  return vec3f(c.xy/c.w*vec2f(0.5,-0.5)+0.5,c.z/c.w);
}
// Level water mirrors what stands on its far side, a long way off. Low over it
// the ray keeps so close to the water all the way there that no cell of the
// pyramid is clear of it: it goes by even strides up the screen instead, and
// once it has passed behind something, back to where it went in. What it finds
// takes the place of all that the water was given for a mirror. That changes with
// every ripple, and is taken off where it is known pixel by pixel, in the composite:
// taken off here and smoothed with the rest, it left black bars between the ripples.
// The picture has no air in it yet. A wood across a lake shows paler in the water for
// what hangs before it, by so much of its sky (far: the metres from the water to it).
fn throughAir(seen: vec3f,sky: vec3f,far: f32) -> vec3f {
  return mix(seen,sky,1.0-exp(-max(far-20.0,0.0)/4200.0));
}
// The nearest thing in a cell of the pyramid, or in one pixel (level -1)
fn nearestIn(spot: vec2i,level: i32) -> f32 {
  if (level<0) { return textureLoad(depth,spot,0); }
  return textureLoad(pyramid,spot>>vec2u(u32(level+1)),level).x;
}
// How near the level water that p lies on comes within the cell of the pyramid round a pixel
fn waterIn(cell: vec2i,level: i32,p: vec3f,z: f32,dims: vec2f) -> f32 {
  let l=u32(level+1); let low=vec2f((cell>>vec2u(l))<<vec2u(l)); let down=dot(p,u.up.xyz); var nearest=0.0;
  for (var i=0u;i<4u;i++) {
    let at=positionAt((low+vec2f(vec2u(i&1u,i>>1u)<<vec2u(l)))/dims,z); let k=down/dot(at,u.up.xyz);
    if (k>0.0) { nearest=max(nearest,projected(at*k).z); }
  }
  return nearest;
}
// Beside the screen the bank goes on much as it does along its edge, and over it
// the crowns do: what water mirrors from there is taken from the picture folded
// back over that edge, and gives way slowly to what the water makes up itself.
const ASIDE=0.5; const ABOVE=0.4;
fn folded(uv: vec2f) -> vec2f { return vec2f(1.0-abs(1.0-abs(uv.x)),abs(uv.y)); }
fn brink(uv: vec2f) -> f32 {
  return smoothstep(0.0,0.15,ASIDE-max(-uv.x,uv.x-1.0))*smoothstep(0.0,ABOVE,ABOVE+uv.y)*smoothstep(0.0,0.08,1.0-uv.y);
}
// What shines from beyond the air: worlds at any hour, and once it is dark the stars.
// (The water had the sky to mirror from its own shader, but of these it knows nothing;
// the sun it had, as a light.)
fn beyondTheAir(ray: vec3f,rise: f32,sky: vec3f,rough: f32,dims: vec2f) -> vec3f {
  let calm=1.0-smoothstep(0.14,0.30,rough);
  if (calm<=0.0 || ray.z>-0.02) { return vec3f(0); }
  let c=projected(ray*1.0e5).xy;
  if (any(c<vec2f(-ASIDE,-ABOVE)) || any(c>vec2f(1.0+ASIDE,1.0))) { return vec3f(0); }
  let cell=vec2i(folded(c)*dims-0.5); let last=vec2i(dims)-1; var sum=vec3f(0);
  let dark=1.0-smoothstep(0.006,0.05,max(sky.r,max(sky.g,sky.b)));
  for (var i=0;i<4;i++) {
    let at=clamp(cell+vec2i(i&1,i>>1u),vec2i(0),last); let z=textureLoad(depth,at,0);
    if (z>0.0 && -positionAt((vec2f(at)+0.5)/dims,z).z<1.5e5) { continue; }
    let light=max(textureLoad(color,at,0).rgb,vec3f(0)); let peak=max(light.r,max(light.g,light.b));
    sum+=light*select(dark*min(1.0,6.0/max(peak,1e-4)),1.0-smoothstep(1.5,4.0,peak),z>0.0);
  }
  return calm*brink(c)*0.25*sum*exp(-vec3f(u.history.w,u.options.w,u.wood.w)/(max(rise,0.0)+0.05));
}
// The light of what a water mirrors, by how sure that is, and in a how sure.
fn mirroredByWater(p: vec3f,n: vec3f,xy: vec2i,dims: vec2f,m: vec4f) -> vec4f {
  if (u.options.y<=0.0) { return vec4f(0); }
  let given=unpackMirror(textureLoad(probe,xy,0).x); let sky=given.rgb/waterMirror(p,n,m.z,u.up.xyz);
  // (a ripple that would send it down into the water has another before it, which sends it up)
  var ray=reflect(normalize(p),n);
  let rise=dot(ray,u.up.xyz);
  ray=normalize(ray+u.up.xyz*(max(abs(rise),0.012)-rise));
  let origin=p+u.up.xyz*max(0.01,-p.z*0.0007);
  // (to the far shore of the widest of them: beyond where it stops a water has to make do
  // with what it was given, and where one bank stands in front of another that is a line)
  var distance=2400.0;
  if (ray.z>0.0001) { distance=min(distance,(-0.035-origin.z)/ray.z); }
  if (distance<0.1) { return vec4f(0); }
  let a=projected(origin);
  let b=projected(origin+ray*distance);
  let direction=b.xy-a.xy;
  let walls=(select(vec2f(-ASIDE,-ABOVE),vec2f(1.0+ASIDE,1),direction>=vec2f(0))-a.xy)/(select(vec2f(-1),vec2f(1),direction>=vec2f(0))*max(abs(direction),vec2f(1e-7)));
  let end=min(1.0,min(walls.x,walls.y));
  // (far out all of the way is a dozen pixels, with a whole bay between two of them)
  let path=length(direction*end*dims);
  let steps=min(max(path/3.0,clamp(path,1.0,14.0)),1.2*u.options.z);
  // Where a stride is longer than a pixel or two, a crown is hit or missed by where
  // the ray happens to start: ask cells as large as half a stride.
  let stride=length(direction*end*dims)/steps;
  let level=clamp(i32(floor(log2(max(stride,1.0))))-2,-1,min(2,i32(textureNumLevels(pyramid))-1));
  let jitter=fract(52.9829189*fract(dot(vec2f(xy),vec2f(0.06711056,0.00583715)))+u.sampling.z*4.854);
  // (and every ray sees the cells lie a little differently, or their squares show in the water:
  // those of single pixels too, where a ripple spreads a few of them over a yard of it)
  let slip=(fract(vec2f(jitter*11.0+0.37,jitter*23.0+f32(xy.y&7)*0.125))-0.5)*select(1.6,exp2(f32(level+1)),level>=0);
  var before=0.0; var was=-origin.z;
  for (var i=0.0;i<steps;i+=1.0) {
    let t=end*min((i+jitter)/steps,0.999);
    let at=mix(a,b,t);
    let closest=nearestIn(vec2i(folded(at.xy)*dims+slip),level);
    let here=-positionAt(at.xy,at.z).z; let gone=abs(here-was); was=here;
    if (closest<=0.0 || at.z>closest) { before=t; continue; }
    // (far off a step goes deep into a wood, and its trees stand apart: any of them will do)
    let there=-positionAt(at.xy,closest).z;
    let thick=0.4+0.07*there+0.8*gone;
    if (here>there+thick+gone) { before=t; continue; }
    var lo=before; var hi=t;
    for (var k=0u;k<5u;k++) {
      let mid=0.5*(lo+hi); let q=mix(a,b,mid); let z=nearestIn(vec2i(folded(q.xy)*dims+slip),level);
      if (z>0.0 && q.z<=z) { hi=mid; } else { lo=mid; }
    }
    let q=mix(a,b,hi); let spot=folded(q.xy)*dims+slip; let cell=vec2i(spot); let z=nearestIn(cell,level); let hit=positionAt(q.xy,z);
    let past=max(0.0,-positionAt(q.xy,q.z).z+hit.z);
    if (z<=0.0 || past>thick || dot(hit-p,u.up.xyz)<0.0) { before=t; continue; }
    // (not the water itself, further on. A cell of many pixels has the depth of that at its
    // near edge: taken for something that stands there, all water close by mirrored itself)
    if (isWater(unpack4x8unorm(textureLoad(surface,cell,0).x))
      && (textureLoad(tag,cell,0).x>=z*0.99999 || (level>=0 && z<=1.02*waterIn(cell,level,p,z,dims)))) { before=t; continue; }
    var incoming=clamp(textureLoad(color,cell,0).rgb,vec3f(0),vec3f(8));
    var sure=brink(q.xy)*(1.0-smoothstep(0.6*thick,thick,past));
    if (level>=0) {
      // (its light, and in a how much of the cell it fills)
      let whole=textureSampleLevel(radiancePyramid,coneSampler,spot/(2.0*vec2f(textureDimensions(radiancePyramid))),f32(level));
      incoming=clamp(whole.rgb/max(whole.a,0.02),vec3f(0),vec3f(8)); sure*=smoothstep(0.03,0.5,whole.a);
    }
    return sure*vec4f(throughAir(incoming,sky,length(hit-p)),1.0);
  }
  // Nothing in its way: what shows out there is the sky, or the hills under it.
  // (From high up one sees the land behind that place, and the water does not.)
  let low=1.0-smoothstep(12.0,40.0,-dot(p,u.up.xyz));
  let c=projected(origin+ray*min(distance,300.0));
  if (any(c.xy<vec2f(-ASIDE,-ABOVE)) || any(c.xy>vec2f(1.0+ASIDE,1.0)) || low<=0.0) { return vec4f(0); }
  let cell=vec2i(folded(c.xy)*dims); let z=textureLoad(depth,cell,0);
  // (where the water had it for the sky already, that is as fine as the ripples are)
  if (z<=0.0 || -positionAt(c.xy,z).z>1.5e5) {
    let open=smoothstep(0.0,0.3,1.0-given.a); return low*vec4f(brink(c.xy)*open*sky+beyondTheAir(ray,dot(ray,u.up.xyz),sky,m.z,dims),brink(c.xy)*open);
  }
  if (z>c.z || isWater(unpack4x8unorm(textureLoad(surface,cell,0).x))) { return vec4f(0); }
  return low*brink(c.xy)*vec4f(throughAir(clamp(textureLoad(color,cell,0).rgb,vec3f(0),vec3f(8)),sky,length(positionAt(c.xy,z)-p)),1.0);
}
fn reflectedLight(p: vec3f,n: vec3f,uv: vec2f,xy: vec2i,dims: vec2f,m: vec4f,albedo: vec3f,coverage: f32) -> vec3f {
  let glossy=1.0-smoothstep(0.32,0.72,m.z);
  if (glossy<=0.0 || u.options.y<=0.0) { return vec3f(0); }
  let ray=reflect(normalize(p),n);
  let origin=p+n*max(0.013,-p.z*0.0007)+ray*0.025;
  var distance=min(48.0,6.0-p.z*1.6);
  if (ray.z>0.0001) { distance=min(distance,(-0.035-origin.z)/ray.z); }
  if (distance<0.1) { return vec3f(0); }
  let a=projected(origin);
  let b=projected(origin+ray*distance);
  let direction=(b.xy-a.xy)*dims;
  let magnitude=length(direction);
  if (magnitude<2.0) { return vec3f(0); }
  let safeDir=select(vec2f(-1),vec2f(1),direction>=vec2f(0))*max(abs(direction),vec2f(1e-7));
  let signDir=select(vec2f(0),vec2f(1),direction>=vec2f(0));
  let epsilon=0.015/max(abs(direction.x),abs(direction.y));
  let top=i32(textureNumLevels(pyramid))-1;
  var level=min(2,top);
  var t=1.75/magnitude;
  for (var step=0u;step<u32(u.options.z);step++) {
    let coord=a.xy*dims+t*direction;
    if (t>=1.0 || any(coord<vec2f(0)) || any(coord>=dims)) { break; }
    let cellSize=f32(1u << u32(level+1));
    let cell=vec2i(floor(coord/cellSize));
    let walls=(vec2f(cell)+signDir)*cellSize;
    let dt=(walls-coord)/safeDir;
    let end=min(1.0,t+max(min(dt.x,dt.y),0.0));
    let entryZ=mix(a.z,b.z,t);
    let exitZ=mix(a.z,b.z,end);
    var closest=0.0;
    if (level>=0) { closest=textureLoad(pyramid,cell,level).x; }
    else { closest=textureLoad(depth,cell,0); }
    if (closest>0.0 && min(entryZ,exitZ)<=closest) {
      if (level>=0) { level--; continue; }
      let hitUv=(vec2f(cell)+0.5)/dims;
      let hit=positionAt(hitUv,closest);
      let travel=dot(hit-origin,ray);
      let thickness=clamp(0.035+0.013*max(travel,0.0)-p.z*0.001,0.04,0.44);
      let nearZ=-positionAt(hitUv,max(entryZ,exitZ)).z;
      let separation=max(0.0,nearZ+hit.z);
      if (travel>0.065 && separation<thickness && dot(hit-p,n)>0.008) {
        let hitMat=textureLoad(surface,cell,0).xy;
        let hn=octDecode(unpack4x8unorm(hitMat.x).xy);
        let facing=select(0.68,smoothstep(-0.06,0.30,dot(hn,-ray)),(hitMat.y>>24u)!=0u);
        let confidence=edge(hitUv)*smoothstep(1.4,5.0,t*magnitude)*glossy*facing*donorStability(cell)
          *(1.0-smoothstep(thickness*0.30,thickness,separation))*(1.0-smoothstep(22.0,48.0,travel));
        if (confidence<=0.0) { break; }
        let radius=m.z*m.z*travel*dims.y*u.projection[1][1]/max(-hit.z,0.1)*0.35;
        let mipUv=(vec2f(cell)+0.5)/(2.0*vec2f(textureDimensions(radiancePyramid)));
        let lod = clamp(log2(max(radius, 1.0)), 0.0, f32(top));
        let cone = textureSampleLevel(radiancePyramid, coneSampler, mipUv, lod);
        let levelZ = i32(round(lod));
        let coarseZ = textureLoad(pyramid, cell >> vec2u(u32(levelZ + 1)), levelZ).x;
        let sameDepth = 1.0 - smoothstep(0.06, 0.22, (coarseZ - closest) / max(coarseZ, 1e-8));
        let blur = smoothstep(0.3, 1.0, radius);
        let support = mix(1.0, cone.a * sameDepth, blur);
        let incoming = clamp(mix(textureLoad(color,cell,0).rgb, cone.rgb / max(cone.a, 0.001), blur), vec3f(0),vec3f(8));
        let existing=unpackRadiance(textureLoad(probe,xy,0).x);
        let nv=clamp(dot(n,-normalize(p)),0.0,1.0);
        let f0=mix(vec3f(0.04),albedo,m.w);
        let brdf=mix(f0,max(f0,vec3f(1.0-m.z)),pow(1.0-nv,5.0))*(1.0-0.42*m.z);
        let glass=coverage<0.99 && all(albedo==vec3f(0));
        let localWeight=mix(0.92,0.58,smoothstep(0.12,0.55,m.z));
        return confidence*support*localWeight*select(incoming*brdf-existing,incoming-existing/max(coverage,0.004),glass);
      }
    }
    t=end+epsilon;
    level=min(level+1,top);
  }
  return vec3f(0);
}`;
