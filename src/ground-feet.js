// How high the ground stands against each stone near the eye. The heaps
// (ground-heaps.js) write it, the stones read it (webgpu/world/materials/
// rock-wgsl.js): a stone finds its own column by the two words that say how it
// is bedded and what lies on it, which no other near by has the same. A column is
// a small map of the heap as it lies under and about the stone, over the stone's
// own floor: its heights along the longer side of that by those along the shorter.
import * as THREE from '../vendor/three.core.js';

export const HEAP_REACH = 40;                  // metres from the eye within which a stone has a heap
export const HEAP_FULL = 24, HEAP_GONE = 36;   // as far as it stands to its full height, and where it has gone flat
const FOOT_BITS = 8;
export const FOOT_SLOTS = 1 << FOOT_BITS, FOOT_LONG = 48, FOOT_WIDE = 30, FOOT_ROWS = 2 + FOOT_LONG * FOOT_WIDE / 8, FOOT_TRIES = 6;   // (eight along the longer side to a row)

// Two heights go into one number, to half a millimetre each.
const LOW = -0.7, STEPS = 4095, STEP = 2 / STEPS;
export const heightWord = (a, b) => { const n = (x) => Math.min(STEPS, Math.max(0, Math.round((x - LOW) / STEP))); return n(a) * 4096 + n(b); };

export const GRAIN = 1.36;   // the highest grains stand this many times their coarseness up a stone
export const SNOW_GRAIN = 0.004;   // how coarse snow is, in metres. A stone that lies in it has something else at that place in its column: under -1, and by how much is the way the wind blows there, in turns
export const coarseness = (word) => (word < 0 ? SNOW_GRAIN : word);

/** The column a stone's entry is looked for in first. */
export const footSlot = (word) => Math.imul(word, 0x9e3779b1) >>> 32 - FOOT_BITS;

const table = new THREE.DataTexture(new Float32Array(FOOT_SLOTS * FOOT_ROWS * 4), FOOT_SLOTS, FOOT_ROWS, THREE.RGBAFormat, THREE.FloatType);
table.minFilter = table.magFilter = THREE.NearestFilter;
table.generateMipmaps = false;
table.needsUpdate = true;
export const feet = { value: table };

/** The heaps on the bed of a bar, by their stones: the one who lays the bed's own stones puts those up on them (webgpu/world/shingle-stones.js). */
export const barHeaps = { version: 0, held: new Map() };

/** The heaps that turf grows on, by their stones: a small map of each for the grass (vegetation/plant-footprints.js). */
export const turfHeaps = { version: 0, held: new Map() };
export const TURF_SIDE = 15, TURF_BOXES = 20, TURF_MARK = 7331;   // points a side; how many footprints' room it takes; what the count of them is known by
/** A plant's root by the stones about it: where it goes, how much taller it grows, or less than nothing if it does not, and how the ground climbs there. */
export const TURF_WGSL = /* wgsl */`
struct Beside { off:vec3f, grow:f32, climb:vec3f }
fn turfWord(at:u32,i:u32)->f32 {
  let b=boxes[at+1u+i/12u]; let q=i%12u;
  let v=select(select(b.z,b.x,q<8u),b.centre,q<4u);
  return v[q%4u];
}
// how far off the stone is and how high the ground is heaped, p in steps of the map
fn turfLie(at:u32,p:vec2f)->vec2f {
  let c=min(vec2u(max(p,vec2f(0.0))),vec2u(${TURF_SIDE - 2}u)); let f=clamp(p-vec2f(c),vec2f(0.0),vec2f(1.0)); var sum=vec2f(0.0);
  for (var k=0u;k<4u;k++) {
    let o=vec2u(k&1u,k>>1u); let word=turfWord(at,(c.y+o.y)*${TURF_SIDE}u+c.x+o.x); let first=floor(word/4096.0);
    let w=mix(vec2f(1.0)-f,f,vec2f(o)); sum+=w.x*w.y*vec2f(first,word-first*4096.0);
  }
  return sum*${STEP.toExponential(6)}+${LOW};
}
fn besideStone(root:vec3f,up:vec3f,far_:f32,chance:f32,depth:f32)->Beside {
  var out=Beside(vec3f(0.0),0.0,vec3f(0.0)); let first=u32(u.viewport.w);
  if (far_>=${HEAP_GONE}.0 || boxes[first].centre.y!=${TURF_MARK}.0) { return out; }
  // the stone it stands nearest to
  let many=u32(boxes[first].centre.x); var at=0u; var lie=vec2f(9.0,0.0); var p=vec2f(0.0);
  for (var k=0u;k<many;k++) {
    let next=first+1u+k*${TURF_BOXES}u; let b=boxes[next]; let delta=root-b.centre.xyz;
    if (dot(delta,delta)>=b.centre.w*b.centre.w) { continue; }
    let reach=vec2f(b.x.w,b.z.w); let q=(vec2f(dot(delta,b.x.xyz),dot(delta,b.z.xyz))/reach+1.0)*${(TURF_SIDE - 1) / 2}.0;
    if (any(q<=vec2f(0.0)) || any(q>=vec2f(${TURF_SIDE - 1}.0))) { continue; }
    let there=turfLie(next,q); if (there.x<lie.x) { at=next; lie=there; p=q; }
  }
  if (at==0u) { return out; }
  let b=boxes[at]; let steps=${(TURF_SIDE - 1) / 2}.0/vec2f(b.x.w,b.z.w); let stands=1.0-smoothstep(${HEAP_FULL}.0,${HEAP_GONE}.0,far_);
  let ex=vec2f(0.5,0.0); let ey=vec2f(0.0,0.5); var go=vec2f(0.0); let rim=0.03+0.14*chance;
  if (lie.x<rim) {
    // What would have stood under the stone stands about it. (far inside there is none)
    let g=vec2f(turfLie(at,p+ex).x-turfLie(at,p-ex).x,turfLie(at,p+ey).x-turfLie(at,p-ey).x)*steps; let l=length(g);
    if (lie.x<-0.6 || l<0.15) { if (stands>0.5) { out.grow=-1.0; } return out; }
    go=g/l*((rim-lie.x)*stands); p+=go*steps; lie=turfLie(at,p);
  }
  // A patch is nearly a metre across: it takes the lie of all the ground under it, and a
  // little over, for what a ship has pressed flat has to lie on that, not in it.
  let wx=vec2f(0.3*steps.x,0.0); let wy=vec2f(0.0,0.3*steps.y);
  let round=max(vec4f(turfLie(at,p+wx).y,turfLie(at,p-wx).y,turfLie(at,p+wy).y,turfLie(at,p-wy).y),vec4f(0.0));
  let climb=(round.xz-round.yw)/0.6*stands; let mean=0.5*(round.xz+round.yw); let here=max(lie.y,0.0); let most=max(here,max(mean.x,mean.y));
  let high=0.5*(most+(here+mean.x+mean.y)/3.0)+0.015*smoothstep(0.0,0.03,most);
  let own=vec3f(turfWord(at,${TURF_SIDE ** 2}u),turfWord(at,${TURF_SIDE ** 2 + 1}u),turfWord(at,${TURF_SIDE ** 2 + 2}u));
  out.off=b.x.xyz*go.x+b.z.xyz*go.y+up*(dot(go,own.yz)+high*stands); out.climb=b.x.xyz*climb.x+b.z.xyz*climb.y;
  // It is left to stand there, and has the rain that runs off the stone. (a deep meadow is as tall as it gets)
  out.grow=0.42*(1.0-0.8*smoothstep(0.1,0.4,depth))*smoothstep(0.18,0.50,own.x)*(1.0-smoothstep(0.10,0.42,lie.x))*stands;
  return out;
}`;

/**
 * How far a stone keeps the sun from what lies right at its foot, on the side away
 * from that: the shadow map's own slack leaves a bright line there, the narrower the
 * more it runs along the light. off: from the stone, as the heaps have it (0.09 m to
 * one); away: which way that is.
 */
export const FOOT_SHADE_WGSL = /* wgsl */`
fn footShade(off: f32, away: vec3f, sun: vec3f) -> f32 { let from_ = -dot(away, sun); return (1.0 - smoothstep(0.4, 1.1, off / clamp(from_ * 1.7, 0.2, 1.0))) * smoothstep(0.03, 0.3, from_); }`;

/** Reads it: metres over the plane the stone is packed with, how much of the heap stands there yet, and how coarse it is, or for snow the way it is blown. */
export const FOOT_WGSL = /* wgsl */`
fn footAt(slot: i32, i: i32, j: i32) -> f32 {
  let word = textureLoad(uFeet, vec2i(slot, 2 + j * ${FOOT_LONG / 8} + i / 8), 0)[i % 8 / 2]; let first = floor(word / 4096.0);
  return ${LOW} + ${STEP.toExponential(6)} * select(first, word - first * 4096.0, i % 2 == 1);
}
fn footOf(bed: f32, cover: f32, at: vec2f, away: f32) -> vec3f {
  if (away > ${HEAP_GONE}.0) { return vec3f(0.0); }
  let first = (u32(bed) * 0x9e3779b1u) >> ${32 - FOOT_BITS}u;
  for (var i = 0u; i < ${FOOT_TRIES}u; i++) {
    let slot = i32((first + i) % ${FOOT_SLOTS}u); let own = textureLoad(uFeet, vec2i(slot, 0), 0);
    if (own.x != bed || own.y != cover) { continue; }
    let of_ = textureLoad(uFeet, vec2i(slot, 1), 0);
    let p = clamp((select(at, at.yx, of_.w > 0.5) - own.zw) * of_.xy, vec2f(0.0), vec2f(${FOOT_LONG}.0, ${FOOT_WIDE}.0) - 1.001);
    let c = vec2i(p); let f = p - vec2f(c);
    let height = mix(mix(footAt(slot, c.x, c.y), footAt(slot, c.x + 1, c.y), f.x), mix(footAt(slot, c.x, c.y + 1), footAt(slot, c.x + 1, c.y + 1), f.x), f.y);
    return vec3f(height, 1.0 - smoothstep(${HEAP_FULL}.0, ${HEAP_GONE}.0, away), of_.z);
  }
  return vec3f(0.0);
}`;

/** The same for one who holds a column by itself, as the tests do. */
export function lieAt(column, x, z) {
  const [, , a0, b0, da, db, , turned] = column, p = Math.min(FOOT_LONG - 1.001, Math.max(0, ((turned ? z : x) - a0) * da)), q = Math.min(FOOT_WIDE - 1.001, Math.max(0, ((turned ? x : z) - b0) * db)), i = Math.floor(p), j = Math.floor(q), s = p - i, t = q - j;
  const at = (m, n) => { const k = n * FOOT_LONG + m, word = column[(2 + (k >> 3)) * 4 + ((k & 7) >> 1)], first = Math.floor(word / 4096); return LOW + STEP * (m & 1 ? word - first * 4096 : first); };
  return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
}
