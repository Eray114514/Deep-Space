// The integer mixer and sample lanes match the gameplay query in surface-cells.js.
// The six vec4s are four bilinear ground coefficients, up/cover and biome tint.
// The four w slots a kind of plant does not need carry something else for it:
// grove bits for trees, and for grass the depth of the sward at the corners.
// A tree cell has no tint either: tint.yzw say which kinds of tree it has and
// how its wood is shared out among them (treeCountry in tree-country.js).
//
// Each tree mesh draws some of the trees: u.config.w says which (treePick in
// tree-lanes.js). A mesh that stands for several stages of growth scales the
// others from its own by u.stage (width then height, half grown then young).
import { TREE_LANES_WGSL } from '../../vegetation/tree-lanes.js';
import { SHELTER_SIZE } from '../../vegetation/scrub-contact.js';
import { REED_APART } from '../../vegetation/reed-bed.js';
import { SCRUB_DEEP_WGSL, SCRUB_KINDS, SCRUB_SIZE_WGSL, SCRUB_TONE_WGSL } from '../../vegetation/scrub-country.js';
import { GRASS_FIT_FULL, GRASS_FIT_END, GROVE_SPREAD, TREE_CONTACT_FULL, TREE_CONTACT_END } from '../../vegetation/surface-cells.js';
import { TREE_FORM_WGSL } from '../../vegetation/tree-form.js';
import { DROWNED } from '../../vegetation/cell-sampling.js';
import { TURF_WGSL } from '../../ground-feet.js';
import { STAND_TONE_WGSL } from '../../vegetation/stand-tone.js';
import { SWARDS } from '../../vegetation/procgen/meadow.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, woodChartBindings, woodChartWGSL } from '../../vegetation/understorey-light.js';

const REED=SCRUB_KINDS.indexOf('reed');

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
fn mixBits(input:u32)->u32 {
  var x=(input^(input>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
fn randomLane(seed:u32,lane:u32)->f32 {
  return f32(mixBits(seed+lane*0x9e3779b9u)>>8u)/16777216.0;
}
${TREE_LANES_WGSL}
${SCRUB_SIZE_WGSL}${SCRUB_DEEP_WGSL}${SCRUB_TONE_WGSL}${TREE_FORM_WGSL}
${STAND_TONE_WGSL}
fn excluded(root:vec3f,padding:f32)->bool {
  for (var k=0u;k<u32(u.viewport.w);k++) {
    let b=boxes[k]; let delta=root-b.centre.xyz;
    if (dot(delta,delta) <= b.centre.w*b.centre.w &&
        abs(dot(delta,b.x.xyz))<=b.x.w+padding && abs(dot(delta,b.z.xyz))<=b.z.w+padding) { return true; }
  }
  return false;
}
${TURF_WGSL}`;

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
  if (tree) {
    // One bit a tree: whether its own root is inside a grove. A tree cell has
    // no grass or shrubs, and those two density slots hold the bits.
    let low=bitcast<u32>(cell.dx.w); let high=bitcast<u32>(cell.dy.w);
    grove=groveAt(low,high,lane); if (!grove) { density=cell.tint.x; }
    crowd=crowdAt(low,high,lane,stride,coverIn(crowd));
  }
  if (randomLane(seed,0u)>=density*u.range.z) { return; }
  if (tree) {
    let own=bitcast<u32>(cell.corner.w);
    species=treeKind(vec3u(cell.tint.yzw),own,lane,stride,grove,seed);
    if (species!=(u.config.w&63u)) { return; }
    stage=treeStage(species,own,lane,stride,crowd,seed);
    if (!treePicked(u.config.w,stage,crowd,seed)) { return; }
  }
  let s=(f32(lane%stride)+randomLane(seed,1u))/f32(stride);
  let t=(f32(lane/stride)+randomLane(seed,2u))/f32(stride);
  let plane=cell.corner.xyz+cell.dx.xyz*s+cell.dy.xyz*t+cell.twist.xyz*(s*t);
  // One mesh to each sort of grass, and a broad patch far off is of one sort too.
  // (config.w and 256: strips of the sward, which are of whatever sort stands there)
  // A plant is of the sort that holds the ground a pace from it, and one in
  // twelve has strayed further: that is how two stands run into each other.
  // Where the sward is deepest it is silver grass: a sort by itself (SILVER), of
  // fewer plants and larger ones, and the ordinary meadow leaves it room.
  var sort=0u; let mine=u.config.w&63u;
  let strip=!tree && !shrub && (u.config.w&256u)!=0u; let broad=strip || (!tree && !shrub && u.stage.y>0.0);
  let bank=mix(mix(cell.dy.w,cell.twist.w,s),mix(cell.up.w,cell.tint.w,s),t);
  // Its rim is one of patches, the same near and far: whatever is drawn there, on it or off it.
  var silver=false;
  if (!tree && !shrub && (u.config.w&64u)!=0u) {
    silver=bank>0.38 && plumeShare(bank+plumeRim(meadowCoords(plane,u.coverPhase,u.lod.w),0.0,bank),country)>clamp(0.5+0.8*(randomLane(seed,26u)-0.5),0.02,0.98);
  }
  if (!tree && !shrub && silver!=(mine==16u+SILVER)) { return; }
  if (silver) {
    if (!strip && randomLane(seed,29u)>select(0.88,0.72,u.stage.y==0.0)) { return; }
    sort=SILVER;
  } else if (!tree && !shrub && (mine>=16u || (broad && dot(country,vec3f(1.0))>0.0))) {
    let far_=select(0.8,7.0,randomLane(seed,21u)<0.083); let off=(vec3f(randomLane(seed,20u),randomLane(seed,24u),randomLane(seed,25u))-0.5)*far_;
    sort=standAt(meadowCoords(plane+off,u.coverPhase,u.lod.w),country).sort;
    if (mine>=16u && sort!=mine-16u) { return; }
  }
  let settle=groundOffset(i/lanes,lane,s,t,distance(plane,u.eye.xyz),tree,shrub,lanes);
  // (in the water, or where no shrub grows: DROWNED in cell-sampling.js)
  if ((tree || shrub) && settle<${(DROWNED/2).toFixed(1)}) { return; }
  let clump=(u.config.w>>3u)&3u;
  if (shrub) {
    // One mesh to each individual of each kind of scrub (scrub-country.js).
    species=scrubKindOf(settle);
    let many=u.config.w>>5u;
    if (species!=(u.config.w&7u)) { return; }
    // (all three of the reeds stand at a place that has any: reed-bed.js)
    if (species!=${REED}u && min(u32(randomLane(seed,11u)*f32(many)),many-1u)!=clump) { return; }
  }
  var root=plane+cell.up.xyz*settle;
  if (shrub && species==${REED}u && u.config.w>63u) {
    let a=normalize(cross(vec3f(0.31,0.91,0.27),cell.up.xyz)); let way=6.28318530718*(randomLane(seed,13u)+f32(clump)/3.0+0.10*randomLane(seed,14u+clump));
    root+=(a*cos(way)+cross(cell.up.xyz,a)*sin(way))*(${REED_APART}*(0.8+0.4*randomLane(seed,17u+clump)));
  }
  let variation=randomLane(seed,3u);
  let scale=mix(0.78,0.92,variation);
  var sward=0.5;
  var tufted=0.0;   // how far a turf has drawn together on dry ground
  var climb=vec3f(0.0);   // how what is heaped against a stone rises there, over the slope
  var width=scale; var height=scale*(0.97+0.16*randomLane(seed,5u));
  var girth=scale;
  // how far past its own width a plant reaches, for whoever bounds it
  var spread=1.0;
  if (tree) {
    // Its crown reaches for the gaps beside it (GROVE_SPREAD): the tree's
    // material spreads the crown, the trunk keeps its girth.
    let form=treeForm(seed,species,crowd,statureIn(cell.up.w));
    girth=form.x;
    spread=1.0+${GROVE_SPREAD}*crowd;
    width=form.x*select(1.0,select(u.stage.x,u.stage.y,stage==2u),stage>0u);
    height=form.y*select(1.0,select(u.stage.z,u.stage.w,stage==2u),stage>0u);
  } else if (shrub) {
    width=scrubSize(species,variation,scrubDeep(settle)); height=width;
  } else {
    // Cropped turf, an ordinary meadow, or a prairie to the waist: the depth
    // runs smoothly across cells, and every plant differs a little from it.
    // (and it ends ragged: the corners of a cell tell to some metres where, and a line drawn
    // between them is straight, so that from the air the rim was a row of triangles)
    let fall=min(1.0,length(vec2f(mix(cell.twist.w-cell.dy.w,cell.tint.w-cell.up.w,t),mix(cell.up.w-cell.dy.w,cell.tint.w-cell.twist.w,s))));
    var hem=bank;
    if (abs(bank)<0.6*fall) { hem+=0.9*fall*(groundWear(root,u.coverPhase,u.lod.w)-0.53); }
    if (hem<0.0) { return; }
    // Poor ground is never covered: the plants stand apart round the same
    // bare places the soil shows (groundWear in the terrain's shader).
    let poor=max(0.62*country.x*(1.0-country.y),0.80*country.z);
    // (nowhere does it stop short: toward sand, water and bare earth it grows lower and thinner)
    var edge=smoothstep(0.0,0.10,hem);
    if (poor>0.01) { edge*=smoothstep(-0.11,0.20,1.02-0.62*poor-groundWear(root,u.coverPhase,u.lod.w)); }
    if (edge<=0.0 || randomLane(seed,22u)>0.34+0.90*edge) { return; }
    let depth=clamp(bank+(randomLane(seed,10u)-0.5)*0.16,0.0,1.0);
    let tall=max(depth-0.5,0.0);
    if (silver) {
      height*=plumeRise(bank); spread=1.4*height/width;   // (its swells come on top of that: plumeBank)
    } else {
      height*=select(1.0+2.9*tall,0.42+1.16*depth,depth<0.5);
      if (broad) { height*=SWARD_RISE[sort]; }   // (a near one has its height in its mesh)
      // Cropped turf spreads sideways into the gaps between crowns.
      width*=select(1.0+0.7*tall,1.24-0.48*depth,depth<0.5);
      height*=mix(0.45,1.0,edge);
      // On dry ground a turf does not close: it draws together into tufts, with earth between.
      tufted=country.x*(1.0-country.y)*(1.0-smoothstep(0.45,0.75,depth))*select(0.0,1.0,sort<2u);
      height*=1.0+0.55*tufted; if (!strip) { width*=1.0-0.32*tufted; }
    }
    sward=depth;
    if (!broad) {
      let by=besideStone(root,cell.up.xyz,distance(root,u.eye.xyz),randomLane(seed,34u),depth);
      if (by.grow<0.0) { return; }
      root+=by.off; height*=1.0+by.grow; climb=by.climb;
    }
  }
  `;

export const plantTransform = /* wgsl */`
  var padding=select(select(0.75,1.1,shrub)*width,girth,tree);
  if (shrub) { padding*=SCRUB_SPAN[species]; }
  if (excluded(root,padding)) { return; }
  let up=cell.up.xyz;
  let pole=select(vec3f(0,1,0),vec3f(1,0,0),abs(up.y)>0.93);
  let tangent=normalize(cross(pole,up)); let bitangent=cross(tangent,up);
  var angle=randomLane(seed,6u)*6.28318530718;
  if (shrub) { angle=scrubTurn(species,randomLane(seed,6u),up,tangent,bitangent); }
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
  if (dot(climb,climb)>0.0) { axis+=up*clamp(dot(climb,axis),-0.5,0.5); side+=up*clamp(dot(climb,side),-0.5,0.5); }
  var stem=up;
  // Deep grass has gone to seed and pales toward straw at a distance; turf stays green.
  let seeded=smoothstep(0.55,1.0,sward);
  let tone=mix(vec3f(0.75,0.87,0.88),vec3f(1.33,1.20,1.02),randomLane(seed,7u));
  var attr=vec3f(0.94+0.12*variation);
  var meadowUV=vec4f(0.0);
  var wave=0.0;
  var silk=0.0;   // how bright the heads of silver grass are, 0 where it has none
  var green=0.0;   // how far it stands in green meadow
  var heads=0.0;   // the share of its stems that have one
  var lie=vec3f(0.0);   // how the top of the sward tilts there
  // (what grows in a rainforest is at home under its trees)
  if (shrub && species<5u && distanceToEye < 78.0) {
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
    var leaves=standTone(place,smoothstep(u.scars[0].y,u.scars[0].z,length(place)-u.scars[0].x),u.coverPhase.w)*treeTone(variation,u.coverPhase.w);
    if (cell.tint.x<0.0) { leaves=scrubTone(leaves,select(select(-1.0,-2.0,species==${REED}u),cell.tint.y,species==0u),variation); }
    attr*=leaves;
  }
  if (!tree && !shrub) {
    let wide=broad;
    meadowUV=meadowCoords(root,u.coverPhase,u.lod.w);
    // The ground wears the same patches, each as fine as it can show from here (the
    // terrain's meadowStand): a tuft that kept the finer ones would be a dot on it.
    let above=max(-dot(root-u.eye.xyz,up),1.5);
    let major=0.0009*distanceToEye*distanceToEye/above;
    // its swells, clumps and tussocks, as fine as the ground can show them from here
    let lush=select(0.0,swardLush(country),(u.config.w&64u)!=0u && !silver); green=lush;
    let over=swardOver(dot(u.eye.xyz-root,up)); let at=swardLie(meadowUV,up,min(major,0.0012*distanceToEye+0.07*major),lush,over);
    let spotted=meadowStand(at.spot,max(select(0.0,1.3,wide),major)); let stand=vec4f(swardHue(spotted.rgb,lush),spotted.w);
    wave=meadowWave(meadowUV,u.scars[2].x);
    // Keep roots fixed while nearby stems lean together. Body-local
    // directions and a shared phase keep the silhouette through LOD swaps.
    stem=normalize(up+cross(up,vec3f(0.31,0.91,0.27))*stand.w);
    if (silver) {
      let it=plumeBank(meadowUV); let a=normalize(cross(vec3f(0.31,0.91,0.27),up));
      stem=normalize(up+(a*it.way.x+cross(up,a)*it.way.y)*it.lean); height*=it.swell;
      // (whether it is in head it has from some paces off: so stems in head and stems without run into each other)
      let stray=14.0*meadowSlope(meadowUV.xyz+0.57,vec3u(32u,16u,16u)).xyz+12.0*(vec3f(randomLane(seed,31u),randomLane(seed,32u),randomLane(seed,33u))-0.5);
      heads=plumeBank(along(meadowUV,stray)).bloom; silk=select(0.0,1.0+it.open*wave*clamp(2.0*(u.lod.x-1.0),0.0,1.0),strip || randomLane(seed,28u)<heads);
    }
    // Broad patches average the colour of many crowns. Leave individual
    // blade variation in the mesh, but suppress patch-sized dark dots.
    // (what has dried out is one straw, with no blue of the living in it)
    let average=mix(tone,mix(vec3f(1.10,1.12,1.22),vec3f(1.04,1.01,0.86),country.x),select(0.74*smoothstep(30.0,95.0,distanceToEye),select(0.84,0.92,strip),wide));
    attr=cell.tint.rgb*average*mix(vec3f(1.0),vec3f(1.16,1.07,0.82),seeded);
    // (the tint is the ground's, which is painted as all its sorts together)
    attr*=select(vec3f(1.0),SWARD_TONE[min(sort,SORTS-1u)],wide && !silver)/swardMean(country).rgb;
    attr*=mix(vec3f(1.0),stand.rgb,0.32+0.68*smoothstep(3.0,14.0,distanceToEye));
    attr*=mix(vec3f(1.0),vec3f(1.62,1.46,1.16),tufted);   // (straw, not turf)
    attr*=1.0+select(0.105,0.17,strip)*wave*clamp(u.lod.x-1.0,0.0,1.0);
    if (!silver) {
      // (the leaves close by have a light of their own, and need less of this)
      height*=1.0+0.9*at.rise; attr*=mix(vec3f(1.0),at.tone,select(1.0-0.4*lush,1.0,strip))*swardPale(lush*smoothstep(4.0,24.0,distanceToEye)); lie=at.tilt*select(1.0-0.5*lush,1.0,strip);
      if (strip) { attr*=1.0+(0.28-0.18*over)*lush*(variation-0.5); }
    }
    // Sample once per accepted tuft, not once per blade vertex. The crown
    // and the soil underneath it then carry the same broken shelter edge.
    if (distanceToEye<480.0) {
      let shade=grassShelter(root-u.eye.xyz)*(1.0-smoothstep(360.0,480.0,distanceToEye));
      attr*=1.0-vec3f(0.55,0.40,0.47)*shade; // (dark and green: the light there is blue enough)
      silk*=1.0-0.47*shade;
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
