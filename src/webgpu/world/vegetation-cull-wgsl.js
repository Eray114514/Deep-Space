import { behindDepthWGSL } from './occlusion-depth.js';
// Standing trees use a cylinder. Other plants and trees that can fall
// keep the sphere around their pivot. Test before the perspective divide.
import { placementBindings, generatePlant, plantTransform } from './vegetation-placement-wgsl.js';
import { TREE_LOD } from '../../vegetation/tree-lod.js';
import { FOOT_LANE_WGSL } from '../../vegetation/tree-lanes.js';
import { GRASS_LOD } from '../../vegetation/grass-lod.js';

// How many strips deep the sward is where nothing shows between them, and how high the leaves
// of the ordinary meadow stand beside the height of their patch.
const BAND_LAYERS = '14.0', BAND_HEIGHT = '0.22';
// How far the tufts of a thin sward stand alone, on ground that is not theirs.
const THIN = '(1.0-smoothstep(0.16,0.36,density*u.range.z))';
import { GROUND_COVER_WGSL } from './ground-cover-wgsl.js';
import { BAND_THIN, SWARD_GROUND_WGSL, packLie } from './sward-band-wgsl.js';
import { GUST_WGSL } from './grass-wind.js';
import { LOST } from '../../rock-reach.js';
import { FIELD_ROWS } from './field-batches.js';
import { STRIKE_PROBES, STRIKE_SLOTS } from '../../vegetation/tree-strikes.js';

export function buildVegetationCull(placed) { return /* wgsl */`
struct View {
  clip: mat4x4f,
  rowLengths: vec4f,
  eye: vec4f,
  range: vec4f,
  viewport: vec4f,
  previousOriginDelta: vec4f,
  config: vec4u,
  lod: vec4f,
  stage: vec4f,
  ${placed ? 'coverPhase: vec4f, scars: array<vec4f, 3>,' : ''}
  ${placed ? 'output: vec4u,' : ''}
}
${placed ? GROUND_COVER_WGSL + SWARD_GROUND_WGSL + GUST_WGSL + `
// Grass has two phases, times and flutter offsets in these twelve words;
// for trees the first says whether any has been struck. The last two stage lanes carry the gust amplitudes.
fn withGust(m: mat4x4f, phase: vec4f, time: f32, flutter: f32, gust: f32,
            wave: f32) -> mat4x4f {
  let ip = m[3].xyz;
  let wind = gustAt(ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47, time, phase, flutter, gust);
  var result = m;
  // Store along/across components. plantWind projects the complete 3D wind
  // through the actual instance axes, including yaw and terrain slope.
  result[2].w = 0.62*wind.x + 0.56*wave + 0.29;
  result[3].w = wind.y;
  return result;
}` : ''}
${placed ? `@group(0) @binding(0) var<uniform> views: array<View, ${FIELD_ROWS}>;
var<private> u: View;` : '@group(0) @binding(0) var<uniform> u: View;'}
${placed ? placementBindings : /* wgsl */`@group(0) @binding(1) var<storage, read> source: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> aux: array<f32>;
@group(0) @binding(3) var<storage, read> reveal: array<f32>;`}
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> attributes: array<f32>;
${placed ? '' : '@group(0) @binding(6) var<storage, read_write> born: array<f32>;'}
@group(0) @binding(7) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(9) var pyramid: texture_2d<f32>;
${placed ? `// The trees that were struck, by their own numbers (TreeStrikes.index): the
// number, then the row it has + 1, bit 11 if it broke in two, and from bit 16
// how many metres from its root it has come.
@group(0) @binding(14) var<uniform> strikes: array<vec4u, ${STRIKE_SLOTS / 2}>;
fn struckBy(seed: u32) -> u32 {
  var slot = seed & ${STRIKE_SLOTS - 1}u;
  for (var k = 0u; k < ${STRIKE_PROBES}u; k++) {
    let pair = strikes[slot >> 1u];
    let entry = select(pair.xy, pair.zw, (slot & 1u) == 1u);
    if (entry.y == 0u) { return 0u; }
    if (entry.x == seed) { return entry.y; }
    slot = (slot + 1u) & ${STRIKE_SLOTS - 1}u;
  }
  return 0u;
}` : ''}

${behindDepthWGSL}
${placed ? FOOT_LANE_WGSL : ''}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  ${placed ? 'u = views[id.y];' : ''}
  let i = id.x;
  if (i >= u.config.x) { return; }
  ${placed ? generatePlant : /* wgsl */`let m = source[i];
  if (m[3].w == 0.0) { return; }
  let root = m[3].xyz;
  let tree = u.config.y == 1u;
  var variation=0.5; var birth=-100.0; var attr=vec3f(1);
  if (tree) { variation=aux[i]; birth=reveal[i]; }
  else { attr=vec3f(aux[3u*i],aux[3u*i+1u],aux[3u*i+2u]); }`}
  let distanceToEye = distance(root,u.eye.xyz);
  ${placed ? '' : `// a far stone, which has its size here (rock-wgsl.js): less than a pixel
  if (m[0].w < 0.0 && distanceToEye > -m[0].w*${LOST.toFixed(1)}) { return; }`}
  var jitter = 1.0;
  if (tree) { jitter = 1.0 + (variation-0.5)*0.30; }
  var lodDistance=distanceToEye;
  // how much of a tree is still there, where the furthest thin out (1: all of it)
  var presence=1.0;
  ${placed ? `if (u.lod.x>0.0) {
    // Focal length excludes FSR jitter and the main view also owns shadow LOD.
    let rank=randomLane(seed,9u);
    let rim=distanceToEye/u.lod.z;
    if (tree) {
      // A tree changes level by how tall it stands on the screen (tree-lod.js):
      // u.lod.x is the height of this mesh's tree over the reference height.
      lodDistance/=clamp(u.lod.x*height*u.lod.y,${TREE_LOD.min},${TREE_LOD.max});
      // The furthest level thins out toward the edge of the field, a tree at
      // a time, and each tree fades as its turn comes (u.lod.w: from where).
      if (u.lod.w>0.0) {
        let keep=1.0-smoothstep(u.lod.w,0.97,rim);
        presence=clamp((keep*${1 + TREE_LOD.thinBand}-rank)/${TREE_LOD.thinBand},0.0,1.0);
        if (presence<=0.0) { return; }
      } else if (u.lod.w<0.0 && distanceToEye >= -u.lod.w*(0.94+0.12*rank)) { return; }   // the card's own begin (distant-plants-wgsl.js)
    } else if (shrub) {
      if (u.lod.w<0.0) { if (distanceToEye >= -u.lod.w*(0.94+0.12*rank)) { return; } }
      else if (rank>=1.0-smoothstep(0.62,1.0,rim)) { return; }
    } else {
      jitter=1.0+(variation-0.5)*${2*GRASS_LOD.jitter};
      lodDistance/=clamp(sqrt(width)*u.lod.y,${GRASS_LOD.min},${GRASS_LOD.max});
      // Share a stable rank across levels. Adaptive thinning only affects
      // distant patches. The broad field enters in world metres, even on zoom.
      var keep=1.0-smoothstep(0.62,1.0,rim);
      keep*=mix(1.0,u.stage.x,smoothstep(16.0,36.0,distanceToEye));
      // (so tall, they hide one another from afar: fewer will do)
      if (silver && u.stage.y==0.0 && !strip) { keep*=mix(1.0,0.66,smoothstep(24.0,60.0,distanceToEye)); }
      if (u.stage.y>0.0) { keep*=smoothstep(0.8*u.stage.y,1.2*u.stage.y,distanceToEye); }
      else {
        // leaves close by, and strips of the sward past them: both stand where one takes over
        let seen=distanceToEye/clamp(u.lod.y,${GRASS_LOD.min},${GRASS_LOD.max});
        keep*=select(1.0-smoothstep(${GRASS_LOD.end[0].toFixed(1)},${GRASS_LOD.end[1].toFixed(1)},seen),smoothstep(${GRASS_LOD.strips[0].toFixed(1)},${GRASS_LOD.strips[1].toFixed(1)},seen),strip);
      }
      if (strip) {
        // No more of them than it takes to hide what stands behind: along the ground a few
        // do, and from above it takes all there are. (metres of strip to a square metre)
        let n=cross(cell.dx.xyz+cell.twist.xyz*t,cell.dy.xyz+cell.twist.xyz*s);
        let down=abs(dot(n,root-u.eye.xyz))*inverseSqrt(max(1e-8,dot(n,n)))/max(1.0,distanceToEye);
        let sown=select(select(4.67,1.96,u.stage.y>0.0),0.70,(u.config.w&63u)==1u || (u.config.w&128u)!=0u);
        keep*=min(1.0,${BAND_LAYERS}*max(down,0.012)/(sown*max(0.10,density*u.range.z)*(1.0-${BAND_THIN}*${THIN})*max(0.10,height*select(${BAND_HEIGHT},1.0,silver))));
      }
      if ((u.config.w&63u)==1u || (u.config.w&128u)!=0u) {
        // Above a field the terrain represents the crowns. Against the
        // skyline draw their actual profile, only on grass-bearing slopes.
        let n=cross(cell.dx.xyz+cell.twist.xyz*t,cell.dy.xyz+cell.twist.xyz*s);
        let normal=n*inverseSqrt(max(1e-8,dot(n,n)));
        let angle=abs(dot(normal,root-u.eye.xyz))/max(1.0,distanceToEye);
        keep*= (1.0-select(smoothstep(0.12,0.42,angle),smoothstep(0.18,0.48,angle),silver))*smoothstep(0.89,0.98,abs(dot(normal,cell.up.xyz)));
      }
      presence=clamp((keep*1.12-rank)/0.12,0.0,1.0);
      if (presence<=0.0) { return; }
    }
  }` : ''}
  if (lodDistance < u.range.x*jitter || lodDistance >= u.range.y*jitter) { return; }
  ${placed ? `// Sparser presets leave more space per crown. Scale its footprint
  // after LOD selection so the blade mesh and morph distances stay put.
  // Use only the preset, never local gaps, field fade or adaptive thinning.
  if (!tree && !shrub && u.range.z<1.0) {
    let span=inverseSqrt(max(0.64,u.range.z));
    width*=mix(1.0,span,smoothstep(1.5,8.0,distanceToEye));
  }` : ''}
  var c = u.clip*vec4f(root,1.0);
  ${placed ? `var struck = 0u;
  if (tree && u.scars[0].x > 0.0) { struck = struckBy(seed); }` : ''}
  let radius = u.eye.w * ${placed ? 'max(width*spread,height) + f32(struck>>16u)' : 'max(max(length(m[0].xyz),length(m[1].xyz)),length(m[2].xyz))'} + 0.2;
  var e = u.rowLengths*radius;
  ${placed ? `if (tree && struck == 0u && u.coverPhase.w > 0.0) {
    // Project the vertical span and the perpendicular disc separately.
    // The local azimuth is irrelevant. This works for perspective views
    // and orthographic shadow cascades before constructing the instance.
    let axis = u.clip * vec4f(cell.up.xyz, 0.0);
    let radial = sqrt(max(vec4f(0), u.rowLengths*u.rowLengths - axis*axis));
    c += axis * (height*u.coverPhase.x);
    e = abs(axis) * (height*u.coverPhase.y) + radial * (width*spread*u.coverPhase.z) + u.rowLengths*0.2;
  }` : ''}
  if (any(abs(c.xy) > vec2f(c.w+e.w)+e.xy) || c.z < -e.z || c.z-e.z > c.w+e.w || behind(c,e)) { return; }
  // Upper bound including the perspective denominator. Sub-quarter-pixel
  // detail cannot produce a stable sample in the camera or the cascade.
  if (c.w > e.w) {
    let pixels = (e.xy + abs(c.xy/c.w)*e.w)*u.viewport.xy/(c.w-e.w);
    if (max(pixels.x,pixels.y) < 0.25) { return; }
  }
  ${placed ? plantTransform : ''}
  ${placed ? `// a tree that broke is drawn twice, for what stands and for what fell
  let meshed=((u.config.w>>12u)&15u)!=0u;
  let halves=select(1u,2u,meshed && (struck&2048u)!=0u);
  let first = u.output.x;
  let counter = u.output.y;
  let slot = first + atomicAdd(&args[counter],halves);
  let room = u32(u.previousOriginDelta.w);
  let capacity = first + room;
  if (slot+halves>capacity) { atomicMin(&args[counter],room); if (slot>=capacity) { return; } }`
    : 'let slot = atomicAdd(&args[1],1u);'}
  var placedMatrix = m;
  ${placed ? `if (tree) {
    // Both tree vertex paths read xyz axes. Store the scalar inputs in
    // unused affine lanes so a compacted tree needs only one instance fetch:
    // the last is the roof over its foot, which its own crown is part of.
    placedMatrix[0].w = variation;
    placedMatrix[1].w = birth;
    placedMatrix[2].w = woodRoof(woodStandAt(root-u.eye.xyz,crowd),1.0,1.0);
    let row=2.0*f32(struck&2047u)-1.0;
    // how the ground climbs along its own x and z
    let n=cross(cell.dx.xyz+cell.twist.xyz*t,cell.dy.xyz+cell.twist.xyz*s);
    let climb=clamp(-vec2f(dot(n,axis),dot(n,side))/dot(n,up),vec2f(-${TREE_LOD.climb}),vec2f(${TREE_LOD.climb}));
    if (!meshed) {
      // A mesh is one individual of one stage. The pictures of a species are
      // drawn as one mesh, and need to be told which of its trees this is.
      let kin=f32(stage)+min(randomLane(seed,11u),0.99999);
      placedMatrix[3].w = select(kin,-4.0*(row+select(0.0,1.0,(struck&2048u)!=0u))-kin,struck!=0u);
      placedMatrix[2].w = footLane(placedMatrix[2].w,climb);
    } else if (struck!=0u) {
      placedMatrix[3].w = -row;
    } else {
      // A mesh meets the hill it stands on, by eleven bits each (groundClimb in farflora-wgsl.js).
      let steps=round((climb/${(2*TREE_LOD.climb).toFixed(1)}+0.5)*2046.0);
      placedMatrix[3].w = 4096.0+steps.x*2048.0+steps.y;
    }
  } else if (u.config.y==0u) {
    // The affine bottom row is free. Morph before wind in the leaf shader.
    let end=u.range.y*jitter;
    placedMatrix[0].w=select(smoothstep(${GRASS_LOD.band}*end,end,lodDistance),0.0,u.range.y==${GRASS_LOD.palm.toFixed(1)});   // (the leaves at one's feet are those further out)
    if (strip) { placedMatrix[0].w=randomLane(seed,30u); placedMatrix[1].w=f32(min(sort,SORTS))+8.0*round(15.0*select(${THIN},heads,silver))+clamp(select(green,0.25*silk,silver),0.0,0.99); }
    else if (silver) { placedMatrix[1].w=silk; }
    else if (u.range.x<${GRASS_LOD.near.toFixed(1)} && u.stage.y==0.0) {
      // Only the added floor details vary. No grass lane is dropped.
      placedMatrix[1].w=clamp(groundWear(root,u.coverPhase,u.lod.w)+(randomLane(seed,12u)-0.5)*0.34,0.0,1.0);
    }
    placedMatrix=withGust(placedMatrix,u.scars[0],u.scars[2].x,u.scars[2].y,u.stage.z,wave);
  }` : ''}
  visible[slot] = placedMatrix;
  ${placed ? `if (halves==2u && slot+1u<capacity) {
    var top = placedMatrix; top[3].w -= 1.0;
    visible[slot+1u] = top;
    if (u.config.z != 0u) { top[3] = vec4f(root + u.previousOriginDelta.xyz,top[3].w); prior[slot+1u] = top; }
  }` : ''}
  if (u.config.z != 0u) {
    var old = placedMatrix;
    old[3] = vec4f(root + u.previousOriginDelta.xyz,placedMatrix[3].w);
    ${placed ? `if (u.config.y==0u) {
      old=withGust(old,u.scars[1],u.scars[2].z,u.scars[2].w,u.stage.w,
        meadowWave(meadowUV,u.scars[2].z));
    }` : ''}
    prior[slot] = old;
  }
  ${placed ? '' : 'if (tree) { attributes[slot] = variation; born[slot] = birth; }'}
  ${placed ? `if (u.config.y==0u) {
    // how much of the tuft is missing and, in whole steps above that, the roof of the wood over it
    // and how the sward lies there (GRASS_LIE_WGSL)
    attributes[slot*4u+3u] = floor(woodRoofAt(root-u.eye.xyz,wood.uWoodStand.w)*63.0+0.5) + ${packLie('vec2f(dot(lie,normalize(m[0].xyz)),dot(lie,normalize(m[2].xyz)))')} + min(1.0-presence,0.99);
  }` : ''}
  if (!tree) {
    let stride = ${placed ? 'select(3u,4u,u.config.y==0u)' : '3u'};
    let start = ${placed ? '4u * first + (slot - first) * stride' : 'slot * stride'};
    for (var j=0u;j<3u;j++) { attributes[start+j] = attr[j]; }
  }
}
`; }

export const vegetationCull=buildVegetationCull(false);
