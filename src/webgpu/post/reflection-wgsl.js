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

export const reflectionWGSL = /* wgsl */`
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var probe: texture_2d<u32>;
@group(0) @binding(9) var radiancePyramid: texture_2d<f32>;
@group(0) @binding(10) var coneSampler: sampler;
fn projected(p: vec3f) -> vec3f {
  let c=u.projection*vec4f(p,1);
  return vec3f(c.xy/c.w*vec2f(0.5,-0.5)+0.5,c.z/c.w);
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
