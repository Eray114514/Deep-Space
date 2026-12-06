// A sphere around the planting point includes the entire bent plant. Test
// its homogeneous clip bounds before the divide, including near-plane cuts.
import { placementBindings, generatePlant, plantTransform } from './vegetation-placement-wgsl.js';
import { TREE_LOD } from '../../vegetation/tree-lod.js';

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
}
@group(0) @binding(0) var<uniform> u: View;
${placed ? placementBindings : /* wgsl */`@group(0) @binding(1) var<storage, read> source: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> aux: array<f32>;
@group(0) @binding(3) var<storage, read> reveal: array<f32>;`}
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> attributes: array<f32>;
@group(0) @binding(6) var<storage, read_write> born: array<f32>;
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
  if (tree${placed ? ' || u.config.y==0u' : ''}) { jitter = 1.0 + (variation-0.5)*0.30; }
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
    } else {
      // The full generator bounds are common to every mesh for this species.
      lodDistance/=clamp(sqrt(max(0.01,u.lod.x*width*u.lod.y)),0.64,1.58);
      if (rank>=1.0-smoothstep(0.62,1.0,rim)) { return; }
    }
  }` : ''}
  if (lodDistance < u.range.x*jitter || lodDistance >= u.range.y*jitter) { return; }
  let c = u.clip*vec4f(root,1.0);
  let radius = u.eye.w * ${placed ? 'max(width*spread,height)' : 'max(max(length(m[0].xyz),length(m[1].xyz)),length(m[2].xyz))'} + 0.2;
  let e = u.rowLengths*radius;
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
  visible[slot] = m;
  if (u.config.z != 0u) {
    var old = m;
    old[3] = vec4f(root + u.previousOriginDelta.xyz,1);
    prior[slot] = old;
  }
  if (tree) { attributes[slot] = variation; born[slot] = birth; }
  else { for (var j=0u;j<3u;j++) { attributes[slot*3u+j] = attr[j]; } }
}
`; }

export const vegetationCull=buildVegetationCull(false);
