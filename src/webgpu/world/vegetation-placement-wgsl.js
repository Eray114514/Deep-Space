// The integer mixer and sample lanes match the gameplay query in surface-cells.js.
// The six vec4s are four bilinear ground coefficients, up/cover and biome tint.
// The four w slots a kind of plant does not need carry something else for it:
// grove bits for trees, and for grass the depth of the sward at the corners.
export const placementBindings = /* wgsl */`
struct Cell { corner:vec4f, dx:vec4f, dy:vec4f, twist:vec4f, up:vec4f, tint:vec4f }
struct Box { centre:vec4f, x:vec4f, z:vec4f }
@group(0) @binding(1) var<storage,read> cells:array<Cell>;
@group(0) @binding(2) var<storage,read> boxes:array<Box>;
@group(0) @binding(3) var<storage,read> soil:array<f32>;
fn groundOffset(cell:u32,lane:u32,s:f32,t:f32,d:f32,tree:bool,shrub:bool,lanes:u32)->f32 {
  if (cell>=u32(soil[0])) { return 0.0; }
  if (shrub) { return soil[1u+cell*lanes+lane]; }
  if (tree) { return soil[1u+cell*lanes+lane]*(1.0-smoothstep(500.0,700.0,d)); }
  let uv=vec2f(s,t)*6.0; let grid=min(vec2u(uv),vec2u(5));
  let f=uv-vec2f(grid); let j=1u+cell*49u+grid.y*7u+grid.x;
  return mix(mix(soil[j],soil[j+1u],f.x),mix(soil[j+7u],soil[j+8u],f.x),f.y);
}
fn mixBits(input:u32)->u32 {
  var x=(input^(input>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
fn randomLane(seed:u32,lane:u32)->f32 {
  return f32(mixBits(seed+lane*0x9e3779b9u)>>8u)/16777216.0;
}
fn excluded(root:vec3f,padding:f32)->bool {
  for (var k=0u;k<u32(u.viewport.w);k++) {
    let b=boxes[k]; let delta=root-b.centre.xyz;
    if (dot(delta,delta) <= b.centre.w*b.centre.w &&
        abs(dot(delta,b.x.xyz))<=b.x.w+padding && abs(dot(delta,b.z.xyz))<=b.z.w+padding) { return true; }
  }
  return false;
}`;

export const generatePlant = /* wgsl */`
  let stride=u32(u.range.w);
  let lanes=stride*stride;
  let cell=cells[i/lanes]; let lane=i%lanes;
  let tree=u.config.y==1u; let shrub=u.config.y==2u;
  let seed=mixBits(bitcast<u32>(cell.corner.w) ^ ((lane+1u)*0x85ebca6bu) ^ (u.config.y*0xc2b2ae35u));
  var density=select(select(cell.dx.w,cell.twist.w,tree),cell.dy.w,shrub);
  var crowd=cell.up.w;
  if (tree) {
    // One bit a tree: whether its own root is inside a grove. A tree cell has
    // no grass or shrubs, and those two density slots hold the bits.
    var bits=bitcast<u32>(cell.dx.w); var bit=lane;
    if (lane>=32u) { bits=bitcast<u32>(cell.dy.w); bit=lane-32u; }
    if (((bits>>bit)&1u)==0u) { density=cell.tint.x; crowd=0.0; }
  }
  if (randomLane(seed,0u)>=density*u.range.z) { return; }
  if (tree) {
    let species=select(1u,0u,randomLane(seed,4u)<cell.tint.w)
      + select(0u,2u,u.lod.w>2.0 && randomLane(seed,8u)>=0.5);
    if (species!=u.config.w) { return; }
  }
  let s=(f32(lane%stride)+randomLane(seed,1u))/f32(stride);
  let t=(f32(lane/stride)+randomLane(seed,2u))/f32(stride);
  let plane=cell.corner.xyz+cell.dx.xyz*s+cell.dy.xyz*t+cell.twist.xyz*(s*t);
  let root=plane+cell.up.xyz*groundOffset(i/lanes,lane,s,t,distance(plane,u.eye.xyz),tree,shrub,lanes);
  let variation=randomLane(seed,3u);
  var scale=mix(0.78,0.92,variation);
  var sward=0.5;
  var width=scale; var height=scale*(0.97+0.16*randomLane(seed,5u));
  if (tree) {
    // A tree that grew up among others is drawn up toward the light: a
    // little larger all round, never stretched sideways (GROVE_GROWTH).
    scale=mix(0.74,1.2,variation)*(1.0+0.24*crowd);
    width=scale; height=scale*(0.92+0.2*randomLane(seed,5u));
  } else if (shrub) {
    width=mix(0.45,1.15,variation); height=width;
  } else {
    // Cropped turf, an ordinary meadow, or a prairie to the waist: the depth
    // runs smoothly across cells, and every plant differs a little from it.
    let depth=clamp(mix(mix(cell.dy.w,cell.twist.w,s),mix(cell.up.w,cell.tint.w,s),t)+(randomLane(seed,10u)-0.5)*0.16,0.0,1.0);
    let tall=max(depth-0.5,0.0);
    height*=select(1.0+2.9*tall,0.42+1.16*depth,depth<0.5);
    width*=select(1.0+0.7*tall,0.9+0.2*depth,depth<0.5);
    sward=depth;
  }
  `;

export const plantTransform = /* wgsl */`
  let padding=select(select(0.75,1.1,shrub),1.0,tree)*width;
  if (excluded(root,padding)) { return; }
  let up=cell.up.xyz;
  let pole=select(vec3f(0,1,0),vec3f(1,0,0),abs(up.y)>0.93);
  let tangent=normalize(cross(pole,up)); let bitangent=cross(tangent,up);
  let angle=randomLane(seed,6u)*6.28318530718;
  let axis=tangent*cos(angle)+bitangent*sin(angle);
  let m=mat4x4f(vec4f(axis*width,0),vec4f(up*height,0),vec4f(cross(axis,up)*width,0),vec4f(root,1));
  // Deep grass has gone to seed and pales toward straw at a distance; turf stays green.
  let seeded=smoothstep(0.55,1.0,sward);
  let attr=select(cell.tint.rgb*(0.95+0.16*randomLane(seed,7u))*mix(vec3f(1.0),vec3f(1.16,1.07,0.82),seeded),
    vec3f(0.94+0.12*variation),shrub);
  let birth=-100.0;`;
