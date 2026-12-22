// The integer mixer and sample lanes match the gameplay query in surface-cells.js.
// The six vec4s are four bilinear ground coefficients, up/cover and biome tint.
// The four w slots a kind of plant does not need carry something else for it:
// grove bits for trees, and for grass the depth of the sward at the corners.
// A tree cell has no tint either: tint.yzw are the thresholds that sort its
// trees into species, and tint.y carries above its threshold, two a step, how
// much of the cell's wood is rainforest (RAIN_STEPS in surface-cells.js). A
// rainforest tree is one of three species of its own, from RAIN_KIND up.
//
// Each tree mesh draws some of the trees: u.config.w says which. Bits 0-3 the
// species, 4-6 the stages of growth (tall, half grown, young), 8-11 the
// individual and 12-15 how many individuals share those trees (0: all of them
// are this mesh's). A mesh that stands for several stages scales the others
// from its own by u.stage (width then height, half grown then young).
import { RAIN_KIND, RAIN_TREES, STAGE_SHARE } from '../../vegetation/tree-species.js';
import { SHELTER_SIZE } from '../../vegetation/scrub-contact.js';
import { GRASS_FIT_FULL, GRASS_FIT_END, GROVE_SPREAD, RAIN_STEPS, TREE_CONTACT_FULL, TREE_CONTACT_END } from '../../vegetation/surface-cells.js';
import { TREE_FORM_WGSL } from '../../vegetation/tree-form.js';
import { DROWNED } from '../../vegetation/cell-sampling.js';
import { STAND_TONE_WGSL } from '../../vegetation/stand-tone.js';
import { SWARDS } from '../../vegetation/procgen/meadow.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, woodChartBindings, woodChartWGSL } from '../../vegetation/understorey-light.js';

export const placementBindings = /* wgsl */`
struct WoodCharts { ${WOOD_CHART_LAYOUT.map(([name, type]) => name + ':' + type).join(', ')} }
@group(0) @binding(10) var<uniform> wood:WoodCharts;
${woodChartBindings(0, 11)}${WOOD_LIGHT_WGSL}${woodChartWGSL('wood')}
struct Cell { corner:vec4f, dx:vec4f, dy:vec4f, twist:vec4f, up:vec4f, tint:vec4f }
struct Box { centre:vec4f, x:vec4f, z:vec4f }
struct Shelter { axisU:vec4f, axisV:vec4f, pixels:array<u32> }
@group(0) @binding(6) var<storage,read> shelter:Shelter;
fn shelterValue(i:u32)->f32 {
  return f32((shelter.pixels[i>>2u] >> ((i&3u)*8u)) & 255u) / 255.0;
}
fn patchValue(i:u32,f:vec2f)->f32 {
  return mix(mix(shelterValue(i),shelterValue(i+1u),f.x),
    mix(shelterValue(i+512u),shelterValue(i+513u),f.x),f.y);
}
fn forestBed(delta:vec3f)->vec4f {
  let uv=vec2f(dot(shelter.axisU,vec4f(delta,1)),dot(shelter.axisV,vec4f(delta,1)));
  let p=(uv-0.5)*2048.0+127.5;
  if (any(p<vec2f(0)) || any(p>=vec2f(255))) { return vec4f(0); }
  let i=262144u+u32(p.y)*512u+u32(p.x);
  let f=fract(p);
  let edge=abs(p-127.5);
  return vec4f(patchValue(i,f),patchValue(i+256u,f),patchValue(i+131072u,f),patchValue(i+131328u,f)) *
    (1.0-smoothstep(100.5,127.5,max(edge.x,edge.y)));
}
fn grassShelter(delta:vec3f)->f32 {
  let uv=vec2f(dot(shelter.axisU,vec4f(delta,1)),dot(shelter.axisV,vec4f(delta,1)));
  if (any(uv<vec2f(0.002)) || any(uv>vec2f(0.998))) { return 0.0; }
  let p=uv*${SHELTER_SIZE}.0-0.5;
  let i=u32(p.y)*${SHELTER_SIZE}u+u32(p.x);
  let j=i+${SHELTER_SIZE}u;
  let f=fract(p);
  return mix(mix(shelterValue(i),shelterValue(i+1u),f.x),
    mix(shelterValue(j),shelterValue(j+1u),f.x),f.y);
}
@group(0) @binding(1) var<storage,read> cells:array<Cell>;
@group(0) @binding(2) var<storage,read> boxes:array<Box>;
@group(0) @binding(3) var<storage,read> soil:array<f32>;
fn groundOffset(cell:u32,lane:u32,s:f32,t:f32,d:f32,tree:bool,shrub:bool,lanes:u32)->f32 {
  if (cell>=u32(soil[0])) { return 0.0; }
  if (shrub) { return soil[1u+cell*lanes+lane]; }
  if (tree) {
    let own=soil[1u+cell*lanes+lane];
    return own*(1.0-select(smoothstep(${TREE_CONTACT_FULL}.0,${TREE_CONTACT_END}.0,d),0.0,own<${(DROWNED/2).toFixed(1)}));
  }
  if (d>=${GRASS_FIT_END}.0) { return 0.0; }
  let uv=vec2f(s,t)*6.0; let grid=min(vec2u(uv),vec2u(5));
  let f=uv-vec2f(grid); let j=1u+cell*49u+grid.y*7u+grid.x;
  let offset=mix(mix(soil[j],soil[j+1u],f.x),mix(soil[j+7u],soil[j+8u],f.x),f.y);
  return offset*(1.0-smoothstep(${GRASS_FIT_FULL}.0,${GRASS_FIT_END}.0,d));
}
// Which sorts of grass share a cell (SWARDS in procgen/meadow.js), as upper
// bounds on one roll: by how dry, how wet and how high its country is.
const SORTS=${SWARDS.length}u;
const SWARD_TONE=array<vec3f,SORTS>(${SWARDS.map((s)=>`vec3f(${s.tone.join(',')})`).join(',')});
const SWARD_RISE=array<f32,SORTS>(${SWARDS.map((s)=>s.rise.toFixed(3)).join(',')});
fn swardBounds(c:vec3f)->array<f32,SORTS> {
  let heather=0.50*c.z*c.z; let moor=heather+0.42*c.z;
  let sedge=moor+(1.0-moor)*0.70*c.y; let bunch=sedge+(1.0-sedge)*0.74*c.x*(1.0-c.y);
  let fescue=bunch+(1.0-bunch)*(0.26+0.30*c.x);
  return array<f32,SORTS>(1.0,fescue,bunch,sedge,moor,heather);
}
fn swardMean(c:vec3f)->vec4f {
  let bounds=swardBounds(c); var sum=vec4f(0.0); var below=0.0;
  for (var k=SORTS;k>1u;k--) { let share=bounds[k-1u]-below; sum+=share*vec4f(SWARD_TONE[k-1u],SWARD_RISE[k-1u]); below=bounds[k-1u]; }
  return sum+(1.0-below)*vec4f(SWARD_TONE[0],SWARD_RISE[0]);
}
fn mixBits(input:u32)->u32 {
  var x=(input^(input>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
fn randomLane(seed:u32,lane:u32)->f32 {
  return f32(mixBits(seed+lane*0x9e3779b9u)>>8u)/16777216.0;
}
${TREE_FORM_WGSL}
${STAND_TONE_WGSL}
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
  // a grass cell carries its country above its density (packCountry)
  var country=vec3f(0.0);
  if (!tree && !shrub) {
    let code=u32(cell.dx.w*0.5); density=cell.dx.w-2.0*f32(code);
    country=vec3f(vec3u(code,code>>4u,code>>8u)&vec3u(15u))/15.0;
  }
  var crowd=cell.up.w;
  var stage=0u; var species=0u;
  var grove=true;
  var jungle=false;
  if (tree) {
    // One bit a tree: whether its own root is inside a grove. A tree cell has
    // no grass or shrubs, and those two density slots hold the bits.
    var bits=bitcast<u32>(cell.dx.w); var bit=lane;
    if (lane>=32u) { bits=bitcast<u32>(cell.dy.w); bit=lane-32u; }
    if (((bits>>bit)&1u)==0u) { density=cell.tint.x; crowd=0.0; grove=false; }
  }
  if (randomLane(seed,0u)>=density*u.range.z) { return; }
  if (u.config.y==0u && u.config.w>=16u) {
    // One mesh to each sort of grass. Most plants are of the sort that holds
    // the pace of ground about them, so each sort stands in clumps.
    let ground=((lane%stride)>>2u)+((lane/stride)>>2u)*16u;
    let near=f32(mixBits(bitcast<u32>(cell.corner.w)^((ground+1u)*0x7f4a7c15u))>>8u)/16777216.0;
    let roll=select(randomLane(seed,20u),near,randomLane(seed,21u)<0.72);
    let bounds=swardBounds(country); var sort=0u;
    for (var k=1u;k<SORTS;k++) { if (roll<bounds[k]) { sort=k; } }
    if (sort!=u.config.w-16u) { return; }
  }
  if (tree) {
    let pick=u.config.w;
    let family=((lane%stride)>>1u)+((lane/stride)>>1u)*4u;
    let kin=mixBits(bitcast<u32>(cell.corner.w)^((family+1u)*0x7f4a7c15u));
    let related=(kin&7u)<=2u;
    let own=randomLane(seed,4u);
    let sort=select(own,f32(kin>>8u)/16777216.0,related);
    let rainSteps=floor(cell.tint.y*0.5);
    species=u32(sort>=cell.tint.y-2.0*rainSteps)+u32(sort>=cell.tint.z)+u32(sort>=cell.tint.w);
    if (rainSteps>0.0) {
      // the cell's trees go over to rainforest four places at a time
      let clump=((lane%stride)>>1u)+((lane/stride)>>1u)*4u;
      let turn=f32(mixBits(bitcast<u32>(cell.corner.w)^((clump+1u)*0x27d4eb2fu)^0x51ed270bu)>>8u)/16777216.0;
      if (turn*${RAIN_STEPS}.0<rainSteps) {
        jungle=true;
        // emergent, canopy or palm: palms keep to the gaps and the edges
        let shares=select(vec2f(${RAIN_TREES.sort[1].join(',')}),vec2f(${RAIN_TREES.sort[0].join(',')}),grove);
        species=${RAIN_KIND}u+u32(own>=shares.x)+u32(own>=shares.y);
      }
    }
    if (species!=(pick&15u)) { return; }
    // more young trees come up under a closed wood than in open country (treeStage)
    var age=randomLane(seed,8u);
    if (!jungle && related && (((lane%stride)|(lane/stride))&1u)!=0u) {
      age=select(0.62*age,0.65+0.35*age,(kin&8u)!=0u);
    }
    let tall=mix(${STAGE_SHARE.open[0]},${STAGE_SHARE.wood[0]},crowd);
    let half=tall+mix(${STAGE_SHARE.open[1]},${STAGE_SHARE.wood[1]},crowd);
    stage=u32(age>=tall)+u32(age>=half);
    if ((((pick>>4u)>>stage)&1u)==0u) { return; }
    let individuals=(pick>>12u)&15u;
    if (individuals>0u && min(u32(randomLane(seed,11u)*f32(individuals)),individuals-1u)!=((pick>>8u)&15u)) { return; }
  }
  let s=(f32(lane%stride)+randomLane(seed,1u))/f32(stride);
  let t=(f32(lane/stride)+randomLane(seed,2u))/f32(stride);
  let plane=cell.corner.xyz+cell.dx.xyz*s+cell.dy.xyz*t+cell.twist.xyz*(s*t);
  let settle=groundOffset(i/lanes,lane,s,t,distance(plane,u.eye.xyz),tree,shrub,lanes);
  // (in the water, or where no shrub grows: DROWNED in cell-sampling.js)
  if ((tree || shrub) && settle<${(DROWNED/2).toFixed(1)}) { return; }
  let root=plane+cell.up.xyz*settle;
  let variation=randomLane(seed,3u);
  let scale=mix(0.78,0.92,variation);
  var sward=0.5;
  var width=scale; var height=scale*(0.97+0.16*randomLane(seed,5u));
  var girth=scale;
  // how far past its own width a plant reaches, for whoever bounds it
  var spread=1.0;
  if (tree) {
    // Its crown reaches for the gaps beside it (GROVE_SPREAD): the tree's
    // material spreads the crown, the trunk keeps its girth.
    let form=treeForm(seed,species,crowd);
    girth=form.x;
    spread=1.0+${GROVE_SPREAD}*crowd;
    width=form.x*select(1.0,select(u.stage.x,u.stage.y,stage==2u),stage>0u);
    height=form.y*select(1.0,select(u.stage.z,u.stage.w,stage==2u),stage>0u);
  } else if (shrub) {
    width=mix(0.45,1.15,variation); height=width;
  } else {
    // Cropped turf, an ordinary meadow, or a prairie to the waist: the depth
    // runs smoothly across cells, and every plant differs a little from it.
    let bank=mix(mix(cell.dy.w,cell.twist.w,s),mix(cell.up.w,cell.tint.w,s),t);
    if (bank<0.0) { return; }
    // Poor ground is never covered: the plants stand apart round the same
    // bare places the soil shows (groundWear in the terrain's shader).
    let poor=max(0.62*country.x*(1.0-country.y),0.80*country.z);
    if (poor>0.01 && groundWear(root,u.coverPhase,u.lod.w)+0.22*(randomLane(seed,22u)-0.5)>1.02-0.62*poor) { return; }
    let depth=clamp(bank+(randomLane(seed,10u)-0.5)*0.16,0.0,1.0);
    let tall=max(depth-0.5,0.0);
    height*=select(1.0+2.9*tall,0.42+1.16*depth,depth<0.5);
    // a broad patch far off stands for all the sorts that share its cell
    if (u.stage.y>0.0) { height*=swardMean(country).w; }
    // Cropped turf spreads sideways into the gaps between crowns.
    width*=select(1.0+0.7*tall,1.24-0.48*depth,depth<0.5);
    sward=depth;
  }
  `;

export const plantTransform = /* wgsl */`
  let padding=select(select(0.75,1.1,shrub)*width,girth,tree);
  if (excluded(root,padding)) { return; }
  let up=cell.up.xyz;
  let pole=select(vec3f(0,1,0),vec3f(1,0,0),abs(up.y)>0.93);
  let tangent=normalize(cross(pole,up)); let bitangent=cross(tangent,up);
  let angle=randomLane(seed,6u)*6.28318530718;
  let rotation=vec2f(cos(angle),sin(angle));
  var axis=tangent*rotation.x+bitangent*rotation.y;
  var side=cross(axis,up);
  let fitted=!tree && !shrub && i/lanes<u32(soil[0]) && distanceToEye<24.0;
  if (fitted) {
    // Fit the patch's base to the same bilinear soil as its centre, keeping
    // the stems upright. The corners otherwise float on the downhill side.
    let uv=vec2f(s,t)*6.0;
    let grid=min(vec2u(uv),vec2u(5));
    let f=uv-vec2f(grid);
    let j=1u+i/lanes*49u+grid.y*7u+grid.x;
    let du=mix(soil[j+1u]-soil[j],soil[j+8u]-soil[j+7u],f.y);
    let dv=mix(soil[j+7u]-soil[j],soil[j+8u]-soil[j+1u],f.x);
    let n=cross(cell.dx.xyz+cell.twist.xyz*t+up*(6.0*du),cell.dy.xyz+cell.twist.xyz*s+up*(6.0*dv));
    let slope=dot(n,up);
    if (abs(slope)>0.001) {
      let weight=1.0-smoothstep(14.0,24.0,distanceToEye);
      axis-=up*(clamp(dot(n,axis)/slope,-0.65,0.65)*weight);
      side-=up*(clamp(dot(n,side)/slope,-0.65,0.65)*weight);
    }
  }
  var stem=up;
  // Deep grass has gone to seed and pales toward straw at a distance; turf stays green.
  let seeded=smoothstep(0.55,1.0,sward);
  let tone=mix(vec3f(0.75,0.87,0.88),vec3f(1.33,1.20,1.02),randomLane(seed,7u));
  var attr=vec3f(0.94+0.12*variation);
  var meadowUV=vec4f(0.0);
  var wave=0.0;
  if (shrub && distanceToEye < 78.0) {
    let bed = forestBed(root-u.eye.xyz)*(1.0-smoothstep(42.0,78.0,distanceToEye));
    let bank = bed.y*(1.0-bed.w)*0.43;
    let bush = max(0.0,1.0+bank-0.64*bed.x-0.84*bed.z);
    if (bush < 0.09) { return; }
    width *= bush;
    height *= bush;
  }
  if (shrub && u.coverPhase.w>0.0) {
    // the green of its country, as the pictures of the scrub further off take it
    // (leafTone in farflora-wgsl.js): coverPhase the middle of the field, scars the heights
    let place=u.coverPhase.xyz+root;
    attr*=standTone(place,smoothstep(u.scars[0].y,u.scars[0].z,length(place)-u.scars[0].x),u.coverPhase.w)*treeTone(variation,u.coverPhase.w);
  }
  if (!tree && !shrub) {
    let wide=u.stage.y>0.0;
    meadowUV=meadowCoords(root,u.coverPhase,u.lod.w);
    let stand=meadowStand(meadowUV,select(0.0,1.3,wide));
    wave=meadowWave(meadowUV,u.scars[2].x);
    // Keep roots fixed while nearby stems lean together. Body-local
    // directions and a shared phase keep the silhouette through LOD swaps.
    stem=normalize(up+cross(up,vec3f(0.31,0.91,0.27))*stand.w);
    // Broad patches average the colour of many crowns. Leave individual
    // blade variation in the mesh, but suppress patch-sized dark dots.
    let average=select(tone,mix(tone,vec3f(1.10,1.12,1.22),0.78),wide);
    attr=cell.tint.rgb*average*mix(vec3f(1.0),vec3f(1.16,1.07,0.82),seeded);
    if (wide) { attr*=swardMean(country).rgb; }
    attr*=mix(vec3f(1.0),stand.rgb,0.32+0.68*smoothstep(3.0,14.0,distanceToEye));
    attr*=1.0+0.105*wave*clamp(u.lod.x-1.0,0.0,1.0);
    // Sample once per accepted tuft, not once per blade vertex. The crown
    // and the soil underneath it then carry the same broken shelter edge.
    if (distanceToEye<480.0) {
      let shade=grassShelter(root-u.eye.xyz)*(1.0-smoothstep(360.0,480.0,distanceToEye));
      attr*=1.0-vec3f(0.55,0.40,0.47)*shade; // (dark and green: the light there is blue enough)
      if (distanceToEye < 82.0) {
        let bed = forestBed(root-u.eye.xyz) * (1.0-smoothstep(44.0,78.0,distanceToEye));
        let retreat = smoothstep(0.27,0.99,bed.x);
        let verge = smoothstep(0.11,0.39,bed.z)*(1.0-smoothstep(0.4,0.77,bed.z));
        let ear = smoothstep(0.73,0.97,randomLane(seed,23u))*(1.0-bed.w);
        height *= 1.0+0.31*verge+ear*0.49;
        attr *= mix(vec3f(1.0),vec3f(1.24,1.095,0.86),ear);
        let thin = smoothstep(randomLane(seed,15u)*0.72,0.35+randomLane(seed,15u)*0.72,retreat);
        let vitality = (1.0-thin)*(1.0-0.68*retreat);
        if (vitality < 0.015) { return; }
        height *= vitality;
        width *= sqrt(vitality);
        attr *= mix(vec3f(1.0),vec3f(1.24,0.94,0.63),max(retreat*0.68,bed.z));
      }
    }
    {
      // Beyond the soil that is fitted, follow the cell's tangent plane instead
      // of burying the uphill half and lifting the downhill tips: the light
      // on a far slope is read off these axes too (scatter-wgsl.js).
      let held=select(1.0,smoothstep(14.0,24.0,distanceToEye),fitted);
      let n=cross(cell.dx.xyz+cell.twist.xyz*t,cell.dy.xyz+cell.twist.xyz*s);
      let slope=dot(n,up);
      if (abs(slope)>0.001) {
        axis-=up*(clamp(dot(n,axis)/slope,-0.65,0.65)*held);
        side-=up*(clamp(dot(n,side)/slope,-0.65,0.65)*held);
      }
    }
  }
  let m=mat4x4f(vec4f(axis*width,0),vec4f(stem*height,0),vec4f(side*width,0),vec4f(root,1));
  // A tree carries how closed the wood is where it stands, for its shading,
  // and in steps of two above that how far it has faded out with distance.
  let birth=-100.0-select(0.0,crowd+2.0*round((1.0-presence)*31.0),tree);`;
