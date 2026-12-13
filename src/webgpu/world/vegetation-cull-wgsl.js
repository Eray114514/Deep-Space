// Standing trees use a cylinder. Other plants and trees that can fall
// keep the sphere around their pivot. Test before the perspective divide.
import { placementBindings, generatePlant, plantTransform } from './vegetation-placement-wgsl.js';
import { TREE_LOD } from '../../vegetation/tree-lod.js';
import { GRASS_LOD } from '../../vegetation/grass-lod.js';
import { GROUND_COVER_WGSL } from './ground-cover-wgsl.js';
import { GUST_WGSL } from './grass-wind.js';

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
}
${placed ? GROUND_COVER_WGSL + GUST_WGSL + `
// Grass reuses the twelve tree scar words for two phases, times and
// flutter offsets. The last two stage lanes carry the gust amplitudes.
fn withGust(m: mat4x4f, phase: vec4f, time: f32, flutter: f32, gust: f32,
            rotation: vec2f, wave: f32) -> mat4x4f {
  let ip = m[3].xyz;
  let wind = gustAt(ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47, time, phase, flutter, gust);
  var result = m;
  // Undo the patch's random yaw once, before the vertex shader applies
  // weather direction. Otherwise neighbouring crowns blow opposite ways.
  let flow = vec2f(0.62*wind.x + 0.56*wave + 0.29, wind.y);
  result[2].w = dot(flow,rotation);
  result[3].w = dot(flow,vec2f(-rotation.y,rotation.x));
  return result;
}` : ''}
@group(0) @binding(0) var<uniform> u: View;
${placed ? placementBindings : /* wgsl */`@group(0) @binding(1) var<storage, read> source: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> aux: array<f32>;
@group(0) @binding(3) var<storage, read> reveal: array<f32>;`}
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> attributes: array<f32>;
${placed ? '' : '@group(0) @binding(6) var<storage, read_write> born: array<f32>;'}
@group(0) @binding(7) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(9) var pyramid: texture_2d<f32>;

fn behind(c: vec4f, e: vec4f) -> bool {
  if (u.viewport.z == 0.0 || c.w <= e.w || c.z + e.z >= c.w - e.w) { return false; }
  let a = (c.xy-e.xy)/(c.w-e.w); let b = (c.xy+e.xy)/(c.w-e.w);
  let d = (c.xy-e.xy)/(c.w+e.w); let f = (c.xy+e.xy)/(c.w+e.w);
  let lo = clamp(min(a,d)*0.5+0.5, vec2f(0), vec2f(1));
  let hi = clamp(max(b,f)*0.5+0.5, vec2f(0), vec2f(1));
  let p = vec2u(vec2f(lo.x, 1.0-hi.y)*u.viewport.xy)/8u;
  let q = vec2u(vec2f(hi.x, 1.0-lo.y)*u.viewport.xy)/8u;
  let level = min(u32(ceil(log2(f32(max(max(q.x-p.x,q.y-p.y),1u))))), textureNumLevels(pyramid)-1u);
  let last = textureDimensions(pyramid,level)-1u;
  let p0 = min(p >> vec2u(level),last); let p1 = min(q >> vec2u(level),last);
  if (any(p1-p0 > vec2u(1))) { return false; }
  let z = min(min(textureLoad(pyramid,p0,level).x,textureLoad(pyramid,p1,level).x),
              min(textureLoad(pyramid,vec2u(p0.x,p1.y),level).x,textureLoad(pyramid,vec2u(p1.x,p0.y),level).x));
  return (c.z+e.z)/(c.w-e.w) + 1e-6 < z;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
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
      }
    } else if (shrub) {
      if (rank>=1.0-smoothstep(0.62,1.0,rim)) { return; }
    } else {
      jitter=1.0+(variation-0.5)*${2*GRASS_LOD.jitter};
      lodDistance/=clamp(sqrt(width)*u.lod.y,${GRASS_LOD.min},${GRASS_LOD.max});
      // Share a stable rank across levels. Adaptive thinning only affects
      // distant patches. The broad field enters in world metres, even on zoom.
      var keep=1.0-smoothstep(0.62,1.0,rim);
      keep*=mix(1.0,u.stage.x,smoothstep(16.0,36.0,distanceToEye));
      if (u.stage.y>0.0) { keep*=smoothstep(0.8*u.stage.y,1.2*u.stage.y,distanceToEye); }
      if (u.config.w==1u) {
        // Above a field the terrain represents the crowns. Against the
        // skyline draw their actual profile, only on grass-bearing slopes.
        let n=cross(cell.dx.xyz+cell.twist.xyz*t,cell.dy.xyz+cell.twist.xyz*s);
        let normal=n*inverseSqrt(max(1e-8,dot(n,n)));
        let angle=abs(dot(normal,root-u.eye.xyz))/max(1.0,distanceToEye);
        keep*= (1.0-smoothstep(0.12,0.42,angle))*smoothstep(0.89,0.98,abs(dot(normal,cell.up.xyz)));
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
  let radius = u.eye.w * ${placed ? 'max(width*spread,height)' : 'max(max(length(m[0].xyz),length(m[1].xyz)),length(m[2].xyz))'} + 0.2;
  var e = u.rowLengths*radius;
  ${placed ? `var standing = tree && u.coverPhase.w > 0.0;
  if (standing) {
    for (var k = 0u; k < 3u; k++) {
      let scar = u.scars[k];
      if (scar.w == 0.0) { break; }
      let offset = root - scar.xyz;
      if (dot(offset, offset) <= scar.w) { standing = false; break; }
    }
  }
  if (standing) {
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
  let slot = atomicAdd(&args[1],1u);
  ${placed ? 'let capacity=u32(u.previousOriginDelta.w); if (slot>=capacity) { atomicMin(&args[1],capacity); return; }' : ''}
  var placedMatrix = m;
  ${placed ? `if (tree) {
    // Both tree vertex paths read xyz axes. Store the two scalar inputs in
    // unused affine lanes so a compacted tree needs only one instance fetch.
    placedMatrix[0].w = variation;
    placedMatrix[1].w = birth;
  } else if (u.config.y==0u) {
    // The affine bottom row is free. Morph before wind in the leaf shader.
    let end=u.range.y*jitter;
    placedMatrix[0].w=smoothstep(${GRASS_LOD.band}*end,end,lodDistance);
    if (u.range.x==0.0 && u.stage.y==0.0) {
      // Only the added floor details vary. No grass lane is dropped.
      placedMatrix[1].w=clamp(groundWear(root,u.coverPhase)+(randomLane(seed,12u)-0.5)*0.34,0.0,1.0);
    }
    placedMatrix=withGust(placedMatrix,u.scars[0],u.scars[2].x,u.scars[2].y,u.stage.z,rotation,wave);
  }` : ''}
  visible[slot] = placedMatrix;
  if (u.config.z != 0u) {
    var old = placedMatrix;
    old[3] = vec4f(root + u.previousOriginDelta.xyz,1);
    ${placed ? `if (u.config.y==0u) {
      old=withGust(old,u.scars[1],u.scars[2].z,u.scars[2].w,u.stage.w,rotation,
        meadowWave(meadowUV,u.scars[2].z));
    }` : ''}
    prior[slot] = old;
  }
  ${placed ? '' : 'if (tree) { attributes[slot] = variation; born[slot] = birth; }'}
  ${placed ? 'if (u.config.y==0u) { attributes[slot*4u+3u] = 1.0-presence; }' : ''}
  if (!tree) {
    let stride = ${placed ? 'select(3u,4u,u.config.y==0u)' : '3u'};
    for (var j=0u;j<3u;j++) { attributes[slot*stride+j] = attr[j]; }
  }
}
`; }

export const vegetationCull=buildVegetationCull(false);
