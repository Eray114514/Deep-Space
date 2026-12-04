// The pyramid starts at a 2x2 footprint; level -1 traces the original pixel.
// Padded mip dimensions keep every cell aligned even for odd FSR render sizes.
export const depthReduction = (first) => /* wgsl */`
@group(0) @binding(0) var source: ${first ? 'texture_depth_2d' : 'texture_2d<f32>'};
fn at(p: vec2i) -> f32 {
  let q=min(p,vec2i(textureDimensions(source))-1);
  return textureLoad(source,q,0)${first ? '' : '.x'};
}
@fragment fn fs(@builtin(position) pixel: vec4f) -> @location(0) f32 {
  let p=vec2i(pixel.xy)*2;
  return max(max(at(p),at(p+vec2i(1,0))),max(at(p+vec2i(0,1)),at(p+vec2i(1,1))));
}`;

export const reflectionWGSL = /* wgsl */`
@group(0) @binding(5) var pyramid: texture_2d<f32>;
@group(0) @binding(6) var probe: texture_2d<u32>;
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
        let confidence=edge(hitUv)*smoothstep(1.4,5.0,t*magnitude)*glossy*facing
          *(1.0-smoothstep(thickness*0.30,thickness,separation))*(1.0-smoothstep(22.0,48.0,travel));
        if (confidence<=0.0) { break; }
        let radius=clamp(m.z*m.z*travel*dims.y*u.projection[1][1]/max(-hit.z,0.1)*0.20,0.0,14.0);
        var radiance=textureLoad(color,cell,0).rgb;
        var weight=1.0;
        for (var j=0u;j<4u;j++) {
          let o=array<vec2f,4>(vec2f(-0.92,0.38),vec2f(0.38,0.92),vec2f(0.92,-0.38),vec2f(-0.38,-0.92))[j];
          let q=clamp(vec2i(vec2f(cell)+0.5+radius*o),vec2i(0),vec2i(dims)-1);
          let z=textureLoad(depth,q,0);
          let w=1.0-smoothstep(0.02,0.16,abs(z-closest)/max(closest,1e-9));
          radiance+=textureLoad(color,q,0).rgb*w; weight+=w;
        }
        let incoming=clamp(radiance/weight,vec3f(0),vec3f(8));
        let existing=unpackRadiance(textureLoad(probe,xy,0).x);
        let nv=clamp(dot(n,-normalize(p)),0.0,1.0);
        let f0=mix(vec3f(0.04),albedo,m.w);
        let brdf=mix(f0,max(f0,vec3f(1.0-m.z)),pow(1.0-nv,5.0))*(1.0-0.42*m.z);
        let glass=coverage<0.99 && all(albedo==vec3f(0));
        return confidence*select(incoming*brdf-existing,incoming-existing/max(coverage,0.004),glass);
      }
    }
    t=end+epsilon;
    level=min(level+1,top);
  }
  return vec3f(0);
}`;
