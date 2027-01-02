// Identical seed, terrain and contact arithmetic in the worker and the foreground.
// Use three.core directly because module workers have no document import map.
import * as THREE from '../../vendor/three.core.js';
import { colonyAt, standAt } from './mineral-stands.js';
import { direction, mixBits } from './cell-grid.js';
import { riverBank, rootedAt, WADES } from './river-bank.js';
import { blowdown, underTrees } from './woodland-pattern.js';
import { landColourAt } from '../landform/palette.js';
import { SCRUB_DENSITY, SCRUB_MOST, SCRUB_WALL, growsScrub, scrubChance, scrubDry, scrubFoot, scrubKind } from './scrub-country.js';
import { SNAG_KIND, coldAt, treeCountry, wetAt, winterAt } from './tree-country.js';
import { packStand, stature } from './stand-age.js';
import { overTrees, stuntedAt } from './tree-line.js';

const dir = new THREE.Vector3(), centre = new THREE.Vector3();
const corners = Array.from({length:4},()=>new THREE.Vector3());
const tint = new THREE.Color();
const soilPoint=new THREE.Vector3();
const soilDirection=new THREE.Vector3();
export const GRASS_GRID=6;
// A grove thins out through its edge: each tree needs a cover of its own to
// stand in it, the same spread the ground shader gives its painted crowns.
// (what is exported from here is also sown by on the GPU: webgpu/world/distant-trees-wgsl.js)
export const GROVE_COVER=0.22, GROVE_EDGE=0.36;
const grass = { grass:360, forest:250, dryland:150, slime:135, weird:90 };
const shrubs = { grass:0.06, forest:0.22, dryland:0.06, slime:.145, weird:.094 };
// Chance that one of a tree cell's 49 places holds a tree. A wood stands a
// tree to every 14 m or so, close enough for crowns grown to their true
// width to meet; open country keeps its scattered few.
export const TREE_LANES=7;
export const WOOD=0.92;
// The chance that a place in the open holds a tree, over the cover there.
export const STRAYS=0.35;
// Below this open country has a few cells with that much, not all of them with less.
export const OPEN_LEAST=0.045;
const trees = { forest:WOOD, grass:0.02, dryland:0.007, slime:0.09, weird:0.11 };
// Where in the wooded belt of planet.landT the upland mixture takes over.
export const UPLAND=[0.22,0.38];
const ramp=(a,b,x)=>{ const t=Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t); };

// Which kinds of tree a cell has (tree-country.js), in data[21..23].
const place={cold:undefined,wet:0,inside:0,high:0,river:0,sea:0,marsh:0,winter:0};
/** How much of a marsh the middle of a cell lies in, as what grows there goes by it. */
const swampAt=(p,at)=>p.landform ? ramp(0.3,0.7,p.groundAt(at).marsh) : 0;
function woodOf(p,centre,h,cover,jungle,data) {
  const kinds=p.flora?.trees?.kinds;
  if (!kinds?.length) { data[21]=0xffffff; data[22]=data[23]=0; return; }
  const land=p.landT(h), temperate=p.type==='lush' || p.type==='ocean', lat=p.beltAt(centre);
  place.inside=ramp(0.3,0.75,cover); place.high=ramp(UPLAND[0],UPLAND[1],land);
  place.cold=temperate ? coldAt(h/p.snowLineAt(lat),lat) : undefined;
  place.winter=temperate && p.pal.snow ? winterAt((h-p.snowLineAt(lat))/(0.1*p.hAmp),lat,p.pal.capLat || 9) : 0;
  if (temperate) {
    place.wet=wetAt(p.landMoisture(centre));
    place.river=p.landform ? p.groundAt(centre).river : 1e5; place.marsh=swampAt(p,centre); place.sea=p.hasLiquid ? h-p.seaLevel : 1e5;
  }
  treeCountry(p,kinds,centre,place,Math.round(RAIN_STEPS*jungle),data,21);
}

// The belt where a salt pan gives out had trees once. The salt killed them, and in air so
// dry they stand there still: some together, wide apart, and nothing alive among them.
const DEADWOOD=[0.2,0.9], ALL_DEAD=SNAG_KIND*(1+64+4096+262144);
function deadwoodAt(p,{x,y,z}) {
  const f=p.R/170, g=p.R/61;
  return ramp(-0.02,0.42,p.nB.noise(x*f+31,y*f-6,z*f)+0.4*p.nA.noise(x*g,y*g+19,z*g));
}

// A rainforest and a temperate wood do not meet at a line. A tree cell says
// how much of its wood is rainforest in RAIN_STEPS steps (treeCountry keeps it
// with its kinds): from planet.rainforestAt, and from stands a few hundred metres
// and a few kilometres across that take one side or the other where the two are
// in balance. Inside a cell the trees go over to rainforest in clumps of four
// places (rainClump in tree-lanes.js).
export const RAIN_STEPS=32;
export const RAIN_STAND_M=[380,2600];
function rainShare(p,centre,h,moisture) {
  if (!p.flora?.trees?.rain) return 0;
  const rain=p.rainforestAt(centre,h,moisture);
  if (rain<=0 || rain>=1) return rain>0 ? 1 : 0;
  const a=p.R/RAIN_STAND_M[0], b=p.R/RAIN_STAND_M[1];
  const stand=0.6*p.nC.noise(centre.x*a-31.7,centre.y*a+12.9,centre.z*a+58.1)
    +0.4*p.nC.noise(centre.x*b+7.3,centre.y*b-44.1,centre.z*b-19.6);
  return ramp(0.3,0.7,rain+2.4*stand*rain*(1-rain));
}

// What a place on a solved landform can carry: the rule the ground is painted
// by (landCover in land-cover-wgsl.js), with the same patches. `grow` is the share of
// it that holds soil and `stock` how thick that soil is stocked; the rest is
// whose country it is. Each from 0 to 1. `lie` is how steep the ground really is there,
// up over along: the solved land knows its hillsides and not the crags in them.
const country={grow:1,stock:1,dry:0,wet:0,high:0}, laid={rock:0,broken:0,high:0,cold:0,rooted:0};
// How much of a place is rock, by the slope and the ground that it has (landCover).
function rockAt(p,dir,h,tilt,crease,bare,moist) {
  const x=dir.x*p.R, y=dir.y*p.R, z=dir.z*p.R;
  const a=p.fieldAt(x*0.00041+5.3,y*0.00041+5.3,z*0.00041+5.3), ka=a*1.6, b=p.fieldAt(y*0.0027+ka,z*0.0027+ka,x*0.0027+ka);
  const kb=b*1.3, c=p.fieldAt(z*0.017+kb,x*0.017+kb,y*0.017+kb), kc=c*1.1, d=p.fieldAt(x*0.094+kc,y*0.094+kc,z*0.094+kc);
  const broken=(b-0.5)*0.55+(c-0.5)*0.6+(d-0.5)*0.45;
  const high=h/p.snowLineAt(p.beltAt(dir)), cold=ramp(0.74,1.04,high+0.22*broken), bald=ramp(0.42,0.90,high+0.16*(a-0.5)-0.25*moist);
  const rooted=(1-bald)*ramp(-0.2,0.2,moist), hold=0.84-0.28*bald+0.22*rooted;
  laid.rock=Math.max(ramp(hold,hold+0.36,tilt+broken*(0.62-0.22*rooted)+0.08*crease),ramp(0.44,0.78,bare*(0.44+0.70*bald-0.28*rooted)+0.72*broken+0.16*crease));
  laid.broken=broken; laid.high=high; laid.cold=cold; laid.rooted=rooted; return laid;
}
function countryAt(p,dir,h,lie) {
  const g=p.groundAt(dir), moist=p.landMoisture(dir)-0.1*g.crease, tilt=Math.max(Math.hypot(g.gx,g.gy,g.gz),lie);
  const x=dir.x*p.R, y=dir.y*p.R, z=dir.z*p.R, {rock,broken,high,cold,rooted}=rockAt(p,dir,h,tilt,g.crease,g.rock,moist);
  const scree=Math.max(ramp(0.40+0.28*rooted,0.62+0.36*rooted,tilt+broken*(0.3+0.32*rooted))*(0.35+0.65*Math.max(cold,ramp(0.1,0.5,g.rock)))*(1-0.35*rooted),cold*0.6);
  const {bar,bank}=riverBank(g.river,g.rel);
  // hollows and rises a stone's throw across, and the sand behind a beach
  const sway=p.fieldAt(x*0.013+3.7,y*0.013+3.7,z*0.013+3.7)-0.5;
  const shore=Math.max(h-p.seaLevel,g.shore);
  const strand=shore<8 ? (1-ramp(1.8,6.0,shore+4*sway))*Math.max(ramp(30,190,g.river*(1+1.1*sway)),1-ramp(0,0.9,shore)) : 0;
  country.high=ramp(0.50,0.80,high);
  country.wet=(1-country.high)*(1-strand)*Math.max(ramp(0.62,0.98,moist+0.7*sway)*(1-ramp(0.05,0.20,tilt)),0.85*bank);
  country.dry=Math.max((1-ramp(-0.30,0.24,moist+0.4*sway))*(1-0.8*bank),0.5*ramp(0.16,0.46,tilt)*(1-country.high),0.85*strand);
  country.grow=(1-rock)*(1-0.85*scree)*(1-0.5*cold)*(1-0.93*bar)*(1-0.35*strand)*(1-0.9*strand*strand);
  country.stock=(1-0.45*country.dry*country.dry-0.18*country.high)*(1-0.88*(1-ramp(-0.74,-0.42,moist)));
  return country;
}
// A grass cell packs its country above its density, in sixteenths. Whose it
// is decides which sorts of grass share it (SWARDS in procgen/meadow.js).
const sixteen=v=>Math.round(15*Math.min(1,Math.max(0,v)));
export const packCountry=(density,c)=>Math.min(0.999,density)+2*(sixteen(c.dry)+16*sixteen(c.wet)+256*sixteen(c.high));
export const cellDensity=v=>v%2;
// which country a cell has any of: 1 dry, 2 wet, 4 high
export const cellCountry=v=>{ const code=Math.floor(v/2); return Number((code&15)>0)|2*Number((code>>4&15)>0)|4*Number((code>>8&15)>0); };
// How far the ground is from being covered; 0 where a sward closes. The same
// line is in vegetation-placement-wgsl.js and in the terrain's shader.
export const cellPoverty=v=>{ const code=Math.floor(v/2); return Math.max(0.62*(code&15)/15*(1-(code>>4&15)/15),0.80*(code>>8&15)/15); };

export const CELL_FLOATS = 24;

export function plantSeed(cell,lane,kind) {
  return mixBits(cell ^ Math.imul(lane+1,0x85ebca6b) ^ Math.imul(kind,0xc2b2ae35));
}
export function randomLane(seed,k) { return (mixBits((seed+Math.imul(k,0x9e3779b9))>>>0)>>>8)/16777216; }
export function groveBit(words, base, lane) {
  return (words[base + (lane < 32 ? 7 : 11)] >>> (lane & 31)) & 1;
}

// Trees and shrubs are few and stand where the ground may be rough: each gets
// the height under its own root. Grass reads a grid laid over its cell.
// A tree whose place turns out to lie in a river or below the tide is struck out
// with DROWNED: it was sown by the cover of a cell, and streams and shores run
// through those.
export const DROWNED=-96;
export function cellPoint(cell,s,t) {
  const d=cell.data;
  for (let k=0;k<3;k++) {
    soilPoint.setComponent(k,cell.origin.getComponent(k)+(d[4+k]*s+d[8+k]*t+d[12+k]*s*t));
  }
  return soilPoint;
}

// The scrub of a cell by the rule of scrub-country.js: which of its places hold a
// shrub is found out here, with the height of each and its kind, and the others are struck out.
function scrubRoots(p,cell,stride,density) {
  const contact=new Float32Array(stride*stride).fill(DROWNED), k=density/SCRUB_DENSITY, freq=p.fullMaxFreq;
  const most=k*cell.data[22];
  let climate;
  for (let lane=0;lane<contact.length;lane++) {
    const seed=plantSeed(cell.seed,lane,2), roll=randomLane(seed,0);
    if (roll>=most) continue;
    cellPoint(cell,(lane%stride+randomLane(seed,1))/stride,(Math.floor(lane/stride)+randomLane(seed,2))/stride);
    const r=soilPoint.length(), h=p.height(soilDirection.copy(soilPoint).multiplyScalar(1/r),freq);
    if (h<p.seaLevel+0.1) continue;   // (reeds grow right down to the water)
    const moist=p.solvedMoisture(soilDirection,freq,climate??=p.broadMoisture(soilDirection,freq));
    const cover=p.woodlandCover(soilDirection,p.landT(h),moist,freq);
    const ground=p.groundAt(soilDirection,freq);
    if (roll>=k*scrubChance(p,soilDirection,ground,moist,cover,cell.steep)) continue;
    contact[lane]=scrubFoot(p.R+h-r,scrubChance.deep,scrubKind(p,soilDirection,ground,moist,scrubChance.jungle,randomLane(seed,12)));
  }
  return contact;
}

// What a place in the open has thrown, if that is enough for a tree there, and else 0. The
// highest of them stands for the open places of a cell (data[20]), and those that threw less
// and still have no tree are struck out with their roots.
const strayRoll=(strays,lane,cellSeed)=>{ const roll=randomLane(plantSeed(cellSeed,lane,1),0); return roll<strays[lane] ? roll+1e-6 : 0; };

export function contactSamples(planet,cell,wood,stride,shrub,shrubDensity,treeDensity) {
  if (cell.steep!==undefined) return scrubRoots(planet,cell,stride,shrubDensity ?? SCRUB_DENSITY);
  const exact=wood || shrub;
  const n=exact ? stride : GRASS_GRID+1;
  const contact=new Float32Array(n*n), tops=(planet.bare || planet.landform) && !exact ? new Float32Array(n*n) : null, lies=tops && !planet.bare ? new Float32Array(2*n*n) : null;
  // Match the f32 rejection in vegetation-placement-wgsl before querying
  // terrain. Empty lanes still own their slot, but need no root height.
  const threshold=shrub && shrubDensity!=null ? Math.fround(cell.data[11]*Math.fround(shrubDensity)) : 1;
  const bits=wood && treeDensity!=null ? new Uint32Array(cell.data.buffer,cell.data.byteOffset,CELL_FLOATS) : null;
  // CPU interaction queries multiply in double precision before rounding.
  // Either path may round up by one ulp at the acceptance threshold.
  const density=bits ? Math.max(treeDensity,Math.fround(treeDensity)) : 0;
  for (let lane=0;lane<contact.length;lane++) {
    const seed=plantSeed(cell.seed,lane,shrub ? 2 : 1);
    const chance=bits ? Math.fround(cell.data[groveBit(bits,0,lane) ? 15 : 20]*density) : threshold;
    if (chance<1 && randomLane(seed,0)>=chance) continue;
    if (bits && cell.strays && !groveBit(bits,0,lane) && !strayRoll(cell.strays,lane,cell.seed)) { contact[lane]=DROWNED; continue; }
    const s=exact ? (lane%stride+randomLane(seed,1))/stride : (lane%n)/GRASS_GRID;
    const t=exact ? (Math.floor(lane/stride)+randomLane(seed,2))/stride : Math.floor(lane/n)/GRASS_GRID;
    cellPoint(cell,s,t);
    const r=soilPoint.length();
    let h=planet.height(soilDirection.copy(soilPoint).multiplyScalar(1/r),planet.fullMaxFreq);
    if (tops) tops[lane]=h;
    // nothing here grows out of water: its root goes under the bed
    // (a trunk stands clear of what a river floods, but close to the edge of a bank)
    const beside=planet.landform ? planet.groundAt(soilDirection) : null, bank=beside ? beside.river : 9, beach=planet.hasLiquid ? h-planet.seaLevel : 9;
    if (lies) { lies[2*lane]=beside.crease; lies[2*lane+1]=beside.rock; }
    if (!wood) h-=4*(1-ramp(-0.2,0.7,bank)*ramp(0,0.5,beach));
    // (nor out of the bare rock of a cliff, or out of salt)
    if (!wood && planet.bare) { const soil=planet.soilAt(soilDirection,planet.fullMaxFreq); h-=4*Math.max(ramp(0.27,0.36,soil.rock),ramp(0.05,0.3,soil.salt ?? 0)); }
    const swamp=wood && beside?.marsh>0.5;
    contact[lane]=wood ? (swamp ? beside.rel<-WADES[0] || beach<0.3 : beach<0.45 || (beside?.carr>0.5 ? beside.rel<0.15 : bank<0.5 || beside?.rel<0.8)) ? DROWNED : planet.R+h-r-(swamp ? rootedAt(beside.marsh,beside.rel) : 0.25) : shrub ? scrubFoot(planet.R+h-r,0.2) : planet.R+h-r;
  }
  // What is too steep for sand is drawn as rock as well (bare-ground-wgsl.js), and so is what is too
  // steep for soil (landCover in land-cover-wgsl.js)
  if (tops) {
    const d=cell.data, across=Math.hypot(d[4],d[5],d[6])/GRASS_GRID, down=Math.hypot(d[8],d[9],d[10])/GRASS_GRID, last=GRASS_GRID;
    const moist=lies ? planet.landMoisture(soilDirection.copy(cellPoint(cell,0.5,0.5)).normalize()) : 0;
    for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
      const lane=j*n+i, a=Math.max(0,i-1), b=Math.min(last,i+1), e=Math.max(0,j-1), f=Math.min(last,j+1);
      const tilt=Math.hypot((tops[j*n+b]-tops[j*n+a])/((b-a)*across),(tops[f*n+i]-tops[e*n+i])/((f-e)*down));
      if (!lies) { contact[lane]-=4*ramp(0.72,0.98,tilt); continue; }
      const crease=lies[2*lane]; soilDirection.copy(cellPoint(cell,i/last,j/last)).normalize();
      contact[lane]-=4*ramp(0.35,0.65,rockAt(planet,soilDirection,tops[lane],tilt,crease,lies[2*lane+1],moist-0.1*crease).rock);
    }
  }
  return contact;
}

// Choose occasional overlooks from the terrain, without consulting the
// camera. Look downhill first. Require water, a real drop, or a distant
// ridge visible over the intervening shoulder. The entire opening tapers
// away inside its 96 m cell, including where two cube faces meet.
export function vistaAxis(p, up, h, seed) {
  if ((seed & 7) !== 1) return null;
  const east = new THREE.Vector3(-up.z,0,up.x);
  if (east.lengthSq()<1e-8) east.set(1,0,0);
  east.normalize();
  const north = new THREE.Vector3().crossVectors(up,east);
  const probe = new THREE.Vector3();
  const sample = (axis,r) => p.height(probe.copy(up).addScaledVector(axis,r/p.R).normalize(),p.fullMaxFreq);
  const dx = sample(east,-24)-sample(east,24), dy = sample(north,-24)-sample(north,24);
  if (dx*dx+dy*dy < .09) return null;
  const along = east.multiplyScalar(dx).addScaledVector(north,dy).normalize();
  const fore = sample(along,64), middle = sample(along,320), target = sample(along,2100);
  if (fore > h+2 || !(Math.min(fore,middle) < p.seaLevel+1 ||
      middle < h-26 || target > h+155 && middle < h+(target-h)*.15)) return null;
  return { along, across:north.crossVectors(up,along) };
}

// The same on a solved landform, by the lie of the cell itself: the GPU sows
// the trees far off by this rule, with only a page of ground to go by. An
// opening looks down a slope that falls at least so many metres over 64.
export const OUTLOOK={reach:24,least:0.09,fore:64,fall:3.2};
export function outlook(p,up,h,seed) {
  if ((seed&7)!==1) return null;
  const east=new THREE.Vector3(-up.z,0,up.x);
  if (east.lengthSq()<1e-8) east.set(1,0,0);
  east.normalize();
  const north=new THREE.Vector3().crossVectors(up,east), probe=new THREE.Vector3();
  const sample=(axis,r)=>p.height(probe.copy(up).addScaledVector(axis,r/p.R).normalize(),p.fullMaxFreq);
  const {reach,least,fore,fall}=OUTLOOK;
  const dx=sample(east,-reach)-sample(east,reach), dy=sample(north,-reach)-sample(north,reach);
  if (dx*dx+dy*dy<least) return null;
  const along=east.multiplyScalar(dx).addScaledVector(north,dy).normalize();
  if (sample(along,fore)>=h-fall) return null;
  return {along,across:north.crossVectors(up,along)};
}

// Neighbouring cells meet at their corners: each corner's height is asked of
// the terrain once, however many cells stand on it.
function cornerHeight(field,p,face,x,y,n,out) {
  direction(face,x,y,n,out);
  const key=(face*2097152+y)*2097152+x;
  let h=field.heights.get(key);
  if (h===undefined) { h=p.height(out,p.fullMaxFreq); field.heights.set(key,h); }
  return h;
}

// How steep the ground is about a corner, up over along.
// (up one side of a rib and down the other is steep, though it leads nowhere)
function lieAt(field,p,face,u,v,n,size) {
  const beside=(i,k)=>cornerHeight(field,p,face,u+i,v+k,n,soilPoint), top=beside(0,0);
  return Math.hypot(Math.abs(beside(1,0)-top)+Math.abs(top-beside(-1,0)),Math.abs(beside(0,1)-top)+Math.abs(top-beside(0,-1)))/(2*size);
}

// A cell of scrub-country.js says only how it lies: what grows on it goes by the
// ground under each root (scrubRoots).
function describeScrub(p,cell,field) {
  const {face,x,y,n}=cell;
  let highest=-Infinity;
  for (let j=0;j<4;j++) {
    const height=cornerHeight(field,p,face,x+(j&1),y+(j>>1),n,corners[j]);
    corners[j].multiplyScalar(p.R+height); highest=Math.max(highest,height);
  }
  if (highest<p.seaLevel+0.1) return null;
  const origin=corners[0].clone(), dx=corners[1].sub(origin), dy=corners[2].sub(origin);
  direction(face,x+0.5,y+0.5,n,centre);
  const steep=1-Math.abs(dir.crossVectors(dx,dy).normalize().dot(centre));
  if (steep>=0.34) return null;
  const seed=mixBits(p.intSeed ^ Math.imul(face+1,0x4ded731) ^ Math.imul(x,0x13c6ef37) ^ Math.imul(y,0x7c15d93b));
  const data=new Float32Array(CELL_FLOATS);
  new Uint32Array(data.buffer)[3]=seed;
  dx.toArray(data,4); dy.toArray(data,8);
  corners[3].sub(origin).sub(dx).sub(dy).toArray(data,12);
  data[11]=1; centre.toArray(data,16);
  // no colour of the ground's, but how dry it is there
  const mid=p.height(centre,p.fullMaxFreq), moist=p.solvedMoisture(centre,p.fullMaxFreq);
  data[20]=-1; data[21]=scrubDry(moist,mid/p.snowLineAt(p.beltAt(centre)),mid-p.seaLevel);
  // (and the most that a place in it may hold: more only where a rainforest can be, or reeds)
  data[22]=(p.beltAt(centre)<0.39 && moist>-0.3 && p.landT(mid)<0.40) || p.groundAt(centre,p.fullMaxFreq).river<44 ? SCRUB_WALL : SCRUB_MOST;
  return {origin,data,seed,steep};
}

export function describe(p,cell,field) {
  const {wood,shrub,size}=field;
  const {face,x,y,n}=cell;
  // A blade of grass does not care how high the middle of its 9 m cell is to
  // the centimetre; its corners, shared with its neighbours, say enough.
  let h=0;
  if (shrub && growsScrub(p)) return describeScrub(p,cell,field);
  if (!wood && !shrub) for (let j=0;j<4;j++) h+=cornerHeight(field,p,face,x+(j&1),y+(j>>1),n,corners[j])/4;
  direction(face,x+0.5,y+0.5,n,centre);
  if (wood || shrub) h=p.height(centre,p.fullMaxFreq);
  const biome=p.biomeAt(centre,h);
  // On a solved landform grass goes by the soil, not by the plants' own
  // elevation bands: it thins out up a mountain instead of stopping at a line.
  const solved=!wood && !shrub && Boolean(p.landform) && (p.type==='lush' || p.type==='ocean');
  // Its trees go by the cover under each root, whatever the middle of their cell
  // is: a brook through it does not clear ninety metres of wood.
  const sown=wood && Boolean(p.landform) && (p.type==='lush' || p.type==='ocean');
  if (!sown && ((!grass[biome] && !trees[biome] && !(solved && biome!=='snow' && biome!=='stream')) || (p.hasLiquid && h < p.seaLevel+0.6))) return null;
  if (shrub && !shrubs[biome]) return null;
  let cover=biome === 'forest' ? 1 : 0;
  const temperate=p.type==='lush' || p.type==='ocean';
  const mineral=wood && (biome==='slime' || biome==='weird') ? p.mineralBloom(centre,h,p.fullMaxFreq) : null;
  const seed=mixBits(p.intSeed ^ Math.imul(face+1,0x4ded731) ^ Math.imul(x,0x13c6ef37) ^ Math.imul(y,0x7c15d93b));
  let dead=false, strays=null, treeDensity=trees[biome]||0, openDensity=0, groveLow=0xffffffff, groveHigh=0xffffffff, jungle=0;
  if (wood && !treeDensity && !sown) return null;
  if (wood && temperate) {
    // A grove's edge is far finer than a cell. Each tree asks whether its
    // own root is inside one, so groves keep their shape instead of filling
    // whole cells; the cell carries one density for each side of the edge.
    const land=p.landT(h), moisture=p.landMoisture(centre);
    // (its trees do not wade)
    jungle=rainShare(p,centre,h,moisture)*(1-0.85*swampAt(p,centre));
    // Let the natural rise from water to high ground select viewpoints.
    // Shoreline coves and ridgelines open more often than broad flats.
    const bank = sown ? 0 : p.shelteredBank?.(centre,land,p.fullMaxFreq) ?? 0;
    const prospect = Math.max(bank,1-ramp(14,86,h-p.seaLevel),ramp(.28,.42,land));
    const vista = prospect > .06 && jungle < .55 ? (sown ? outlook : vistaAxis)(p,centre,h,seed) : null;
    // (the rain is the cell's; how the ground under a root holds it is its own)
    const climate = sown ? p.broadMoisture(centre,p.fullMaxFreq) : 0;
    let inside=0, groveCover=0, openCover=0;
    groveLow=0; groveHigh=0;
    const places=TREE_LANES*TREE_LANES;
    if (sown) strays=new Float32Array(places);
    for (let lane=0;lane<places;lane++) {
      const laneSeed=plantSeed(seed,lane,1);
      direction(face,x+(lane%TREE_LANES+randomLane(laneSeed,1))/TREE_LANES,
        y+(Math.floor(lane/TREE_LANES)+randomLane(laneSeed,2))/TREE_LANES,n,dir);
      let c=p.woodlandCover(dir,land,sown ? p.solvedMoisture(dir,p.fullMaxFreq,climate) : moisture,p.fullMaxFreq);
      // (nor is there a wood on a river: those beside it have had the light from there all their lives)
      if (sown) { const g=p.groundAt(dir,p.fullMaxFreq); if (g.marsh<=0.5 && (g.river<0.5 || g.rel<0.15)) c=0; }
      if (c > 0.1) {
        const x = dir.x*p.R, y = dir.y*p.R, z = dir.z*p.R;
        const bay = Math.sin(.075*x+.11*y-.063*z) * Math.sin(.12*z-.094*y);
        const hem = ramp(.06,.32,c)*(1-ramp(.46,.79,c));
        c = Math.max(0, c + hem*bay*.23 - (sown ? 0 : .91*blowdown(x,y,z,p.intSeed)*(1-jungle)));
        if (vista) {
          const along = dir.dot(vista.along)*p.R, across = dir.dot(vista.across)*p.R;
          // (no side of it is straight: crowns reach into it and stand back from it)
          const nib = sown ? Math.sin(.21*x+.33*y+.24*z) : 0, far = sown ? along + 9*bay + 5*nib : along;
          const fan = ramp(-21,-6,far)*(1-ramp(24,43,far));
          const slit = 1-ramp(5,14,Math.abs(across + (sown ? 9 : 4)*bay - 4*nib) - Math.max(0,along)*.19);
          c *= 1-fan*slit;
        }
      }
      if (c<=GROVE_COVER+GROVE_EDGE*randomLane(laneSeed,9)) { openCover+=c; if (strays) strays[lane]=STRAYS*c; continue; }
      inside++; groveCover+=c;
      if (lane<32) groveLow=(groveLow|1<<lane)>>>0; else groveHigh|=1<<lane-32;
    }
    cover=inside ? groveCover/inside : 0;
    // Inside a grove nearly every place holds a tree: a wood is closed
    // overhead, and thins out through its edge, not all through.
    treeDensity=WOOD*Math.min(1,0.45+cover);
    openDensity=!sown && inside<places ? STRAYS*openCover/(places-inside) : 0;
  } else if (mineral!==null) {
    // Narrow colonies at mineral outcrops, close stands in them, and round
    // about only here and there a tree by itself.
    // None roots in a cliff, nor in what still falls from it.
    let inside=0, stand=0;
    const cliff=Boolean(p.bare) && p.soilAt(centre,p.fullMaxFreq).near;
    const lie=p.bare?.turf ? p.soilAt(centre,p.fullMaxFreq) : null, loners=!lie ? 1 : lie.salt>.04 ? 0 : .3+.9*lie.grass;
    dead=Boolean(lie) && lie.salt>DEADWOOD[0] && lie.salt<DEADWOOD[1];
    groveLow=groveHigh=0;
    for (let lane=0;lane<TREE_LANES*TREE_LANES;lane++) {
      const laneSeed=plantSeed(seed,lane,1);
      direction(face,x+(lane%TREE_LANES+randomLane(laneSeed,1))/TREE_LANES,
        y+(Math.floor(lane/TREE_LANES)+randomLane(laneSeed,2))/TREE_LANES,n,dir);
      const c=dead ? deadwoodAt(p,dir) : standAt(p,dir,mineral);
      if (c<=.12+.5*randomLane(laneSeed,9)) continue;
      if (cliff) { const soil=p.soilAt(dir,p.fullMaxFreq); if (soil.rock>.3 || soil.fell>.12 || (!dead && soil.salt>.05)) continue; }
      inside++; stand+=c;
      if (lane<32) groveLow=(groveLow|1<<lane)>>>0; else groveHigh|=1<<lane-32;
    }
    cover=dead ? 0.1 : inside ? stand/inside : 0;
    const room=p.flora?.trees?.room ?? {close:1,lone:1};   // (strangeRoom, strange-woods.js)
    openDensity=treeDensity*(.10+.55*colonyAt(p,centre,mineral))*loners*room.lone; treeDensity=dead ? .34 : .84*room.close;
  } else if (wood) openDensity=treeDensity;
  // Open country carries isolated trees. Sample their occurrence before
  // requesting four terrain heights, preserving expected coverage.
  if (wood && !sown && openDensity<OPEN_LEAST) openDensity=mixBits(seed^0x9a42d4c3)/4294967296<openDensity/OPEN_LEAST ? OPEN_LEAST : 0;
  // (on a solved landform each goes by the cover at its own root, or the cells show from the
  // air as squares with trees and squares without)
  if (strays) for (let lane=0;lane<strays.length;lane++) openDensity=Math.max(openDensity,strayRoll(strays,lane,seed));
  if (wood && !(temperate || mineral!==null ? groveLow || groveHigh || openDensity : openDensity)) return null;
  if (wood && !temperate && mineral===null) treeDensity=openDensity;
  if (!wood && temperate) treeDensity=0.62*cover;
  for (let j=0;j<4;j++) {
    const height=cornerHeight(field,p,face,x+(j&1),y+(j>>1),n,corners[j]);
    corners[j].multiplyScalar(p.R+height-(wood ? 0.25 : 0));
  }
  const origin=corners[0].clone();
  const dx=corners[1].sub(origin), dy=corners[2].sub(origin);
  const area=dir.crossVectors(dx,dy).length()/(size*size);
  // (woodlandCover has asked how steep it is under each root of a solved landform)
  if (wood && !sown) {
    // The ground shader turns steep ground to bare rock; trees leave it too.
    const steep=1-Math.abs(dir.normalize().dot(centre));
    const lo=p.pal.slopeLo*(p.landform?0.85:0.5), hi=p.pal.slopeHi*(p.landform?0.95:0.7);
    const t=Math.min(1,Math.max(0,(steep-lo)/(hi-lo)));
    const rooted=1-t*t*(3-2*t);
    if (rooted<0.02) return null;
    treeDensity*=rooted; openDensity*=rooted;
  }
  // A world with grass but no rivers has it in meadows (landform/bare.js), and none on its cliffs.
  // (how steep it is goes by the corners as well: told by the cell, a meadow ended on a hillside in
  // squares, whose corners from the air were a row of teeth)
  const turf=!wood && !shrub && p.bare?.turf ? [0,0,0,0] : null;
  let swathe=0;
  if (turf) {
    const known=field.lands??=new Map();
    for (let j=0;j<4;j++) {
      const key=(face*2097152+y+(j>>1))*2097152+x+(j&1);
      let much=known.get(key);
      if (much===undefined) {
        const lie=lieAt(field,p,face,x+(j&1),y+(j>>1),n,size);
        much=p.soilAt(direction(face,x+(j&1),y+(j>>1),n,dir),p.fullMaxFreq).grass*(1-ramp(0.5,1.0,lie)); known.set(key,much);
      }
      turf[j]=much; swathe+=much/4;
    }
    if (swathe<0.03) return null;
  }
  const data=new Float32Array(CELL_FLOATS);
  const words=new Uint32Array(data.buffer);
  words[3]=seed;
  dx.toArray(data,4); dy.toArray(data,8);
  corners[3].sub(origin).sub(dx).sub(dy).toArray(data,12);
  // Rainforest floor (0..1): little grass grows under it, and what does is deep green.
  // It is under its trees only: a clearing in the same country is a meadow, and a deep one.
  const beneath=wood || shrub || !temperate || biome!=='forest' ? 0 : solved ? underTrees(p.woodlandCover(centre,p.landT(h),p.landMoisture(centre),p.fullMaxFreq)) : 1;
  const belt=!wood && !shrub && temperate ? p.rainforestAt(centre,h) : 0, rain=belt*(solved ? beneath : 1);
  data[7]=Math.min(1,(grass[biome]||0)/400*area)*(1-0.6*rain);
  if (turf) data[7]=Math.min(1,0.9*area)*ramp(0,0.16,swathe);
  // the four corners' ground, which neighbouring cells share
  const land=solved ? {dry:0,wet:0,high:0,grow:0,stock:0} : null;
  // The height field keeps the last ground sample. Finish the centre
  // before visiting corners and keep their bank heights beside the soil.
  if (solved) landColourAt(p,centre,h,0.08,tint,true);
  if (solved) for (let j=0;j<4;j++) {
    const key=(face*2097152+y+(j>>1))*2097152+x+(j&1), lands=field.lands??=new Map();
    let at=lands.get(key);
    if (!at) {
      const u=x+(j&1), v=y+(j>>1), top=cornerHeight(field,p,face,u,v,n,soilPoint), lie=lieAt(field,p,face,u,v,n,size);
      direction(face,u,v,n,dir);
      at={...countryAt(p,dir,top,lie),rel:p.groundAt(dir).rel};
      lands.set(key,at);
    }
    for (const k in land) land[k]+=at[k]/4;
  }
  if (solved) {
    if (land.grow<0.03) return null;
    land.dry*=1-belt;   // (nothing dries out in rainforest country)
    const rate=(0.92-0.24*beneath)*land.stock;
    data[7]=packCountry(Math.min(1,rate*area)*(1-0.6*rain)*ramp(0,0.55,land.grow),land);
  }
  data[11]=(shrubs[biome]||0)*area;
  if (shrub) {
    // Scrub grows in thickets with open ground between, not evenly.
    const f=p.R/70;
    const thicket=p.nC.noise(centre.x*f+41,centre.y*f-13,centre.z*f+7);
    const t=Math.min(1,Math.max(0,(thicket+0.12)/0.5));
    // Scrub fills some of the gaps between valley groves. Keep the
    // original thicket pattern and existing dry slopes intact.
    if (temperate && biome!=='forest' && p.lowlandAmp) {
      const bank=p.shelteredBank(centre,p.landT(h),p.fullMaxFreq);
      data[11]*=1+1.6*bank*ramp(-0.55,-0.18,p.landMoisture(centre));
    }
    data[11]*=0.12+2.1*t*t*(3-2*t);
    // On a strange world it crowds under the trees and about them.
    if (biome==='slime' || biome==='weird') data[11]*=.45+3.2*standAt(p,centre,p.mineralBloom(centre,h,p.fullMaxFreq));
    if (temperate) {
      const cover = p.woodlandCover(centre,p.landT(h),p.landMoisture(centre),p.fullMaxFreq);
      data[11] *= 1+1.7*ramp(.04,.29,cover)*(1-ramp(.45,.72,cover));
    }
  }
  data[15]=treeDensity*area;
  centre.toArray(data,16); data[19]=wood ? packStand(cover,stature(p,centre,sown ? stuntedAt(overTrees(p,centre,h,p.landMoisture(centre))) : 0)) : cover;
  // A tree cell has no grass or shrubs: those two slots hold the grove bits.
  if (wood) { words[7]=groveLow; words[11]=groveHigh; data[20]=strays ? openDensity : openDensity*area; }
  if (!wood && !shrub) {
    if (!solved) {
      if (turf) p.bare.colour(p.soilAt(centre,64),tint);
      else p.colorAt(centre,h,0.08,64,tint);
    }
    if (solved) {
      // the leaves are those of the soil that carries them, not of the stones between
      const heath=p._land[2], k=0.85*land.high;
      tint.r+=(heath[0]*1.12-tint.r)*k; tint.g+=(heath[1]*1.16-tint.g)*k; tint.b+=(heath[2]*0.98-tint.b)*k;
    }
    tint.lerp(p.flora.grassTint,solved ? 0.20*(1-0.9*land.dry)*(1-0.82*land.high) : 0.44);
    // (blue in the ground's colour is its stones': in a live blade the sun would wash it to mint)
    if (solved) tint.b+=(Math.min(tint.b,0.23*tint.g)-tint.b)*ramp(1.1,1.5,tint.g/Math.max(1e-4,tint.r));
    tint.toArray(data,20);
    data[20]*=1-0.36*rain; data[21]*=1-0.10*rain; data[22]*=1-0.38*rain;
  }
  data[23]=biome==='forest' ? 0.7 : biome==='slime' || biome==='weird' ? 0 : 0.9;
  if (wood) {
    // Keep tree count and placement stable. The relative abundance of
    // each growth habit follows the same exposed salts as the ground.
    woodOf(p,centre,h,mineral ?? cover,jungle,data);
    if (dead && p.flora?.trees?.kinds?.[SNAG_KIND]) { data[21]=0xffffff; data[22]=ALL_DEAD; }
  }
  // A grass cell has no shrubs, trees or species split: those four slots
  // hold the depth of the sward (planet.swardDepth) at its corners, where
  // neighbouring cells agree. Under a forest it stays low.
  if (!wood && !shrub) for (let j=0;j<4;j++) {
    direction(face,x+(j&1),y+(j>>1),n,dir);
    // The dry depth depends only on the shared corner. Apply cell biome
    // and rain afterwards, since those depend on the cell centre.
    const key=(face*2097152+y+(j>>1))*2097152+x+(j&1);
    const depths=field.depths??=new Map();
    let dry=depths.get(key);
    if (dry===undefined) {
      dry=p.swardDepth(dir);
      // and it shortens to nothing where a river floods, below zero in the water
      const at=solved ? field.lands.get(key) : null;
      if (p.landform) dry=Math.max(-1,Math.min(dry,0.5*((at?.rel ?? p.groundAt(dir).rel)-0.3)));
      if (solved) {
        // shorter on high and on dry ground, and down to nothing where the soil ends
        dry=dry<0 ? dry : dry*(1-0.35*at.high)*(1-0.25*at.dry)-0.9*(1-ramp(0.04,0.34,at.grow));
      }
      depths.set(key,dry);
    }
    const depth=turf ? dry-0.9*(1-ramp(0.04,0.34,turf[j])) : dry*(1-0.45*beneath);
    data[11+4*j]=belt>0 ? p.rainSward(depth,p.rainforestAt(dir,h),solved ? beneath : 1) : depth;
  }
  return {origin,data,seed,woodland:biome==='forest',strays};
}
