// Each signed cube face owns a disjoint, equiangular grid. Indices survive
// origin rebases, crossing a cube edge, different quality and camera paths.
import { direction, mixBits } from './cell-grid.js';
export { direction, mixBits };
import * as THREE from 'three';
import { excludedRoot } from './plant-footprints.js';
import { entryFor, RAIN_KIND, RAIN_TREES, STAGE_SHARE } from './tree-species.js';

const quarter = Math.PI / 4;
const dir = new THREE.Vector3(), centre = new THREE.Vector3();
const corners = Array.from({length:4},()=>new THREE.Vector3());
const tint = new THREE.Color();
const soilPoint=new THREE.Vector3();
const motion=new THREE.Vector3();
const soilDirection=new THREE.Vector3();
export const GRASS_GRID=6;
const TREE_CONTACT_FULL=500, TREE_CONTACT_END=700;
// Grass this close to where the field is centred stands on sampled soil.
// Further out it rides the plane of its cell, a few centimetres off.
const GRASS_CONTACT=90;
// A grove thins out through its edge: each tree needs a cover of its own to
// stand in it, the same spread the ground shader gives its painted crowns.
const GROVE_COVER=0.22, GROVE_EDGE=0.36;
const grass = { grass:360, forest:250, dryland:150, slime:135, weird:90 };
const shrubs = { grass:0.06, forest:0.22, dryland:0.06 };
// Chance that one of a tree cell's 49 places holds a tree. A wood stands a
// tree to every 14 m or so, close enough for crowns grown to their true
// width to meet; open country keeps its scattered few.
const TREE_LANES=7, WOOD=0.92;
const trees = { forest:WOOD, grass:0.02, dryland:0.007, slime:0.09, weird:0.11 };
// A tree that grew up among others is drawn up toward the light: a little
// larger all round, never stretched sideways.
export const GROVE_GROWTH=0.24;
// Its crown reaches for the gaps beside it and closes them: the tree field's
// shader spreads the crown, not the trunk, by this much in a closed wood, so
// that crowns a tree's width apart meet overhead.
export const GROVE_SPREAD=0.28;
// Every species has country of its own, a few hundred metres across, where it
// crowds the others out: a wood is a patchwork of stands, not one even mixture.
const STAND_M=420, STAND_GAIN=2.0;
// Where in the wooded belt of planet.landT the upland mixture takes over.
const UPLAND=[0.22,0.38];
const shares=[0,0,0,0];
const ramp=(a,b,x)=>{ const t=Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t); };

// Which species a tree is: three thresholds on one roll (data[21..23]), from
// the shares each species holds inside a wood, at its edge and in open
// country, and on high ground (tree-species.js).
function speciesThresholds(p,centre,cover,land,data) {
  const kinds=p.flora?.trees?.kinds;
  if (!kinds?.length) { data[21]=data[23]; data[22]=1; data[23]=1; return; }
  const inside=ramp(0.3,0.75,cover), high=ramp(UPLAND[0],UPLAND[1],land);
  const f=p.R/STAND_M;
  let total=0;
  for (let k=0;k<4;k++) {
    const kind=kinds[k];
    shares[k]=0;
    if (!kind) continue;
    const [interior,edge,upland]=kind.share;
    const stand=p.nC.noise(centre.x*f+17.3*k+5,centre.y*f-9.1*k,centre.z*f+3.7*k);
    shares[k]=((edge+(interior-edge)*inside)*(1-high)+upland*high)*Math.exp(STAND_GAIN*stand);
    total+=shares[k];
  }
  let run=0;
  for (let k=0;k<3;k++) { run+=shares[k]/(total||1); data[21+k]=kinds[k+1] ? run : 1; }
}

// A rainforest and a temperate wood do not meet at a line. A tree cell says
// how much of its wood is rainforest in RAIN_STEPS steps (added to data[21] two
// a step, above the threshold kept there): from planet.rainforestAt, and from
// stands a few hundred metres and a few kilometres across that take one side
// or the other where the two are in balance. Inside a cell the trees go over
// to rainforest in clumps of four places (rainClump). The same arithmetic runs
// in vegetation-placement-wgsl.js.
export const RAIN_STEPS=32;
const RAIN_STAND_M=[380,2600];
function rainShare(p,centre,h,moisture) {
  if (!p.flora?.trees?.rain) return 0;
  const rain=p.rainforestAt(centre,h,moisture);
  if (rain<=0 || rain>=1) return rain>0 ? 1 : 0;
  const a=p.R/RAIN_STAND_M[0], b=p.R/RAIN_STAND_M[1];
  const stand=0.6*p.nC.noise(centre.x*a-31.7,centre.y*a+12.9,centre.z*a+58.1)
    +0.4*p.nC.noise(centre.x*b+7.3,centre.y*b-44.1,centre.z*b-19.6);
  return ramp(0.3,0.7,rain+2.4*stand*rain*(1-rain));
}
function rainClump(seed,lane,stride) {
  const clump=(lane%stride>>1)+(Math.floor(lane/stride)>>1)*4;
  return (mixBits((seed^Math.imul(clump+1,0x27d4eb2f)^0x51ed270b)>>>0)>>>8)/16777216;
}

// How old a tree is, 0 tall, 1 half grown, 2 young, from its own roll: a
// closed wood has more young trees coming up under it than open country.
// The same arithmetic runs in vegetation-placement-wgsl.js.
export function treeStage(roll,crowd) {
  const tall=STAGE_SHARE.open[0]+(STAGE_SHARE.wood[0]-STAGE_SHARE.open[0])*crowd;
  const mid=tall+STAGE_SHARE.open[1]+(STAGE_SHARE.wood[1]-STAGE_SHARE.open[1])*crowd;
  return Number(roll>=tall)+Number(roll>=mid);
}
export const CELL_FLOATS = 24;

export function plantSeed(cell,lane,kind) {
  return mixBits(cell ^ Math.imul(lane+1,0x85ebca6b) ^ Math.imul(kind,0xc2b2ae35));
}
export function randomLane(seed,k) { return (mixBits((seed+Math.imul(k,0x9e3779b9))>>>0)>>>8)/16777216; }
function groveBit(words, base, lane) {
  return (words[base + (lane < 32 ? 7 : 11)] >>> (lane & 31)) & 1;
}

function treeKind(d, base, cellSeed, lane, stride, grove, roll) {
  const steps = Math.floor(d[base+21] / 2);
  if (steps > 0 && rainClump(cellSeed,lane,stride) * RAIN_STEPS < steps) {
    const [first, second] = RAIN_TREES.sort[grove ? 0 : 1];
    return RAIN_KIND + Number(roll >= Math.fround(first)) + Number(roll >= Math.fround(second));
  }
  return Number(roll >= d[base+21] - 2*steps) + Number(roll >= d[base+22]) + Number(roll >= d[base+23]);
}

// Trees and shrubs are few and stand where the ground may be rough: each gets
// the height under its own root. Grass reads a grid laid over its cell.
function cellPoint(cell,s,t) {
  const d=cell.data;
  for (let k=0;k<3;k++) {
    soilPoint.setComponent(k,cell.origin.getComponent(k)+(d[4+k]*s+d[8+k]*t+d[12+k]*s*t));
  }
  return soilPoint;
}

function contactSamples(planet,cell,wood,stride,shrub,shrubDensity) {
  const exact=wood || shrub;
  const n=exact ? stride : GRASS_GRID+1;
  const contact=new Float32Array(n*n);
  // Match the f32 rejection in vegetation-placement-wgsl before querying
  // terrain. Empty lanes still own their slot, but need no root height.
  const threshold=shrub && shrubDensity!=null ? Math.fround(cell.data[11]*Math.fround(shrubDensity)) : 1;
  for (let lane=0;lane<contact.length;lane++) {
    const seed=plantSeed(cell.seed,lane,shrub ? 2 : 1);
    if (threshold<1 && randomLane(seed,0)>=threshold) continue;
    const s=exact ? (lane%stride+randomLane(seed,1))/stride : (lane%n)/GRASS_GRID;
    const t=exact ? (Math.floor(lane/stride)+randomLane(seed,2))/stride : Math.floor(lane/n)/GRASS_GRID;
    cellPoint(cell,s,t);
    const r=soilPoint.length();
    const h=planet.height(soilDirection.copy(soilPoint).multiplyScalar(1/r),planet.fullMaxFreq);
    contact[lane]=planet.R+h-r-(wood ? 0.25 : 0);
  }
  return contact;
}

function groundOffset(field,c,lane,s,t,distance) {
  if (!field.wood && !field.shrub) {
    // the published grid, which eases out toward the edge of the sampled soil
    const soil=field.contact, g=GRASS_GRID, at=1+c*(g+1)*(g+1);
    const x=s*g, y=t*g, ix=Math.min(g-1,Math.floor(x)), iy=Math.min(g-1,Math.floor(y));
    const j=at+iy*(g+1)+ix, a=x-ix, b=y-iy;
    return (soil[j]*(1-a)+soil[j+1]*a)*(1-b)+(soil[j+g+1]*(1-a)+soil[j+g+2]*a)*b;
  }
  const contact=field.cells[c].contact;
  if (!contact) return 0;
  if (field.shrub) return contact[lane];
  if (field.wood) {
    const f=Math.max(0,Math.min(1,(distance-TREE_CONTACT_FULL)/(TREE_CONTACT_END-TREE_CONTACT_FULL)));
    return contact[lane]*(1-f*f*(3-2*f));
  }
  return 0;
}

// What a plant of grass makes of that depth, at s,t inside its cell. The
// same arithmetic runs in vegetation-placement-wgsl.js.
export function swardScale(d,base,s,t,own) {
  const depth=Math.min(1,Math.max(0,(d[base+11]*(1-s)+d[base+15]*s)*(1-t)+(d[base+19]*(1-s)+d[base+23]*s)*t+(own-0.5)*0.16));
  return depth<0.5 ? {height:0.42+1.16*depth,width:1.24-0.48*depth} : {height:1+2.9*(depth-0.5),width:1+0.7*(depth-0.5)};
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

export function discover(up,planet,size,radius,ordered=true) {
  const n = Math.ceil(planet.R * Math.PI / (2*size));
  const reach = (radius+size*1.5)/planet.R;
  const cells = [];
  for (let face=0;face<6;face++) {
    const axis=face>>1, major=up.getComponent(axis)*(face&1 ? -1 : 1);
    if (major < 1/Math.sqrt(3)-reach || major <= 0) continue;
    const uv = k => (Math.atan(up.getComponent((axis+k)%3)/major)/quarter+1)*n/2;
    const cx=uv(1), cy=uv(2);
    // On the cube the angle of either projected coordinate changes by at
    // most arc length / its shortest projected radius.
    const span=Math.ceil(reach*n/(2*quarter*Math.max(0.15,major-reach)))+2;
    for (let y=Math.max(0,Math.floor(cy)-span);y<Math.min(n,Math.ceil(cy)+span);y++) {
      for (let x=Math.max(0,Math.floor(cx)-span);x<Math.min(n,Math.ceil(cx)+span);x++) {
        direction(face,x+0.5,y+0.5,n,dir);
        const distance=dir.distanceTo(up)*planet.R;
        if (distance <= radius+size) cells.push({face,x,y,n,distance,key:face+'/'+x+'/'+y});
      }
    }
  }
  if (ordered) cells.sort((a,b)=>a.distance-b.distance || a.face-b.face || a.y-b.y || a.x-b.x);
  return cells;
}

function describe(p,cell,field) {
  const {wood,shrub,size}=field;
  const {face,x,y,n}=cell;
  // A blade of grass does not care how high the middle of its 9 m cell is to
  // the centimetre; its corners, shared with its neighbours, say enough.
  let h=0;
  if (!wood && !shrub) for (let j=0;j<4;j++) h+=cornerHeight(field,p,face,x+(j&1),y+(j>>1),n,corners[j])/4;
  direction(face,x+0.5,y+0.5,n,centre);
  if (wood || shrub) h=p.height(centre,p.fullMaxFreq);
  const biome=p.biomeAt(centre,h);
  if ((!grass[biome] && !trees[biome]) || (p.hasLiquid && h < p.seaLevel+0.6)) return null;
  if (shrub && !shrubs[biome]) return null;
  let cover=biome === 'forest' ? 1 : 0;
  const temperate=p.type==='lush' || p.type==='ocean';
  const seed=mixBits(p.intSeed ^ Math.imul(face+1,0x4ded731) ^ Math.imul(x,0x13c6ef37) ^ Math.imul(y,0x7c15d93b));
  let treeDensity=trees[biome]||0, openDensity=0, groveLow=0xffffffff, groveHigh=0xffffffff, jungle=0;
  if (wood && !treeDensity) return null;
  if (wood && temperate) {
    // A grove's edge is far finer than a cell. Each tree asks whether its
    // own root is inside one, so groves keep their shape instead of filling
    // whole cells; the cell carries one density for each side of the edge.
    const land=p.landT(h), moisture=p.landMoisture(centre);
    jungle=rainShare(p,centre,h,moisture);
    let inside=0, groveCover=0, openCover=0;
    groveLow=0; groveHigh=0;
    const places=TREE_LANES*TREE_LANES;
    for (let lane=0;lane<places;lane++) {
      const laneSeed=plantSeed(seed,lane,1);
      direction(face,x+(lane%TREE_LANES+randomLane(laneSeed,1))/TREE_LANES,
        y+(Math.floor(lane/TREE_LANES)+randomLane(laneSeed,2))/TREE_LANES,n,dir);
      const c=p.woodlandCover(dir,land,moisture,p.fullMaxFreq);
      if (c<=GROVE_COVER+GROVE_EDGE*randomLane(laneSeed,9)) { openCover+=c; continue; }
      inside++; groveCover+=c;
      if (lane<32) groveLow=(groveLow|1<<lane)>>>0; else groveHigh|=1<<lane-32;
    }
    cover=inside ? groveCover/inside : 0;
    // Inside a grove nearly every place holds a tree: a wood is closed
    // overhead, and thins out through its edge, not all through.
    treeDensity=WOOD*Math.min(1,0.45+cover);
    openDensity=inside<places ? 0.35*openCover/(places-inside) : 0;
  } else if (wood) openDensity=treeDensity;
  // Open country carries isolated trees. Sample their occurrence before
  // requesting four terrain heights, preserving expected coverage.
  if (wood && openDensity<0.045) openDensity=mixBits(seed^0x9a42d4c3)/4294967296<openDensity/0.045 ? 0.045 : 0;
  if (wood && !(temperate ? groveLow || groveHigh || openDensity : openDensity)) return null;
  if (wood && !temperate) treeDensity=openDensity;
  if (!wood && temperate) treeDensity=0.62*cover;
  for (let j=0;j<4;j++) {
    const height=cornerHeight(field,p,face,x+(j&1),y+(j>>1),n,corners[j]);
    corners[j].multiplyScalar(p.R+height-(wood ? 0.25 : 0));
  }
  const origin=corners[0].clone();
  const dx=corners[1].sub(origin), dy=corners[2].sub(origin);
  const area=dir.crossVectors(dx,dy).length()/(size*size);
  if (wood) {
    // The ground shader turns steep ground to bare rock; trees leave it too.
    const steep=1-Math.abs(dir.normalize().dot(centre));
    const lo=p.pal.slopeLo, hi=p.pal.slopeHi;
    const t=Math.min(1,Math.max(0,(steep-lo*0.5)/(hi*0.7-lo*0.5)));
    const rooted=1-t*t*(3-2*t);
    if (rooted<0.02) return null;
    treeDensity*=rooted; openDensity*=rooted;
  }
  const data=new Float32Array(CELL_FLOATS);
  const words=new Uint32Array(data.buffer);
  words[3]=seed;
  dx.toArray(data,4); dy.toArray(data,8);
  corners[3].sub(origin).sub(dx).sub(dy).toArray(data,12);
  // Rainforest floor (0..1): little grass grows under it, and what does is deep green.
  const rain=!wood && !shrub && temperate ? p.rainforestAt(centre,h) : 0;
  data[7]=Math.min(1,(grass[biome]||0)/400*area)*(1-0.6*rain);
  data[11]=(shrubs[biome]||0)*area;
  if (shrub) {
    // Scrub grows in thickets with open ground between, not evenly.
    const f=p.R/70;
    const thicket=p.nC.noise(centre.x*f+41,centre.y*f-13,centre.z*f+7);
    const t=Math.min(1,Math.max(0,(thicket+0.12)/0.5));
    data[11]*=0.12+2.1*t*t*(3-2*t);
  }
  data[15]=treeDensity*area;
  centre.toArray(data,16); data[19]=cover;
  // A tree cell has no grass or shrubs: those two slots hold the grove bits.
  if (wood) { words[7]=groveLow; words[11]=groveHigh; data[20]=openDensity*area; }
  if (!wood && !shrub) {
    p.colorAt(centre,h,0.08,64,tint).lerp(p.flora.grassTint,0.44).toArray(data,20);
    data[20]*=1-0.36*rain; data[21]*=1-0.10*rain; data[22]*=1-0.38*rain;
  }
  data[23]=biome==='forest' ? 0.7 : biome==='slime' || biome==='weird' ? 0 : 0.9;
  if (wood) {
    speciesThresholds(p,centre,cover,p.landT(h),data);
    data[21]+=2*Math.round(RAIN_STEPS*jungle);
  }
  // A grass cell has no shrubs, trees or species split: those four slots
  // hold the depth of the sward (planet.swardDepth) at its corners, where
  // neighbouring cells agree. Under a forest it stays low.
  if (!wood && !shrub) for (let j=0;j<4;j++) {
    direction(face,x+(j&1),y+(j>>1),n,dir);
    const depth=p.swardDepth(dir)*(biome==='forest' ? 0.55 : 1);
    data[11+4*j]=rain>0 ? p.rainSward(depth,p.rainforestAt(dir,h)) : depth;
  }
  return {origin,data,seed,woodland:biome==='forest'};
}

export class SurfaceCells {
  // Three fields share this class: trees (wood), grass, and shrubs. A shrub
  // is seen from much further than a blade of grass, so shrubs get a coarse
  // field of their own that reaches hundreds of metres.
  constructor(wood,radius,shrub=false) {
    this.wood=wood;
    this.shrub=shrub;
    this.radius=radius;
    this.size=wood ? 96 : shrub ? 48 : 9;
    this.stride=wood ? TREE_LANES : shrub ? 5 : 20;
    this.anchor=new THREE.Vector3(Infinity,0,0);
    this.origin=new THREE.Vector3();
    this.cache=new Map();
    this.heights=new Map();
    this.velocity=new THREE.Vector3();
    this.cells=[]; this.distances=[];
    this.revision=0;
    this.soilRevision=0;
  }

  update(planet,camera,budget) {
    (this.camera??=new THREE.Vector3()).copy(camera);
    if (this.planet !== planet) {
      this.baseContact=null;
      this.planet=planet; this.cache.clear(); this.heights.clear(); this.cells=[]; this.distances=[]; this.job=null;
      this.anchor.x=Infinity; this.lastGround=null; this.velocity.set(0,0,0); this.revision++;
    }
    const margin=this.margin ?? (this.wood ? 280 : this.shrub ? 90 : 18);
    const now=performance.now();
    const ground=(this.ground??=new THREE.Vector3()).copy(camera).normalize().multiplyScalar(planet.R);
    if (this.lastGround) {
      motion.copy(ground).sub(this.lastGround).multiplyScalar(1000/Math.max(4,now-this.lastTime));
      // faster than any ship flies this low is a teleport, and says nothing
      // about where the camera will be next
      if (motion.lengthSq()>1500*1500) this.velocity.set(0,0,0);
      else this.velocity.lerp(motion,0.25);
    }
    (this.lastGround??=new THREE.Vector3()).copy(ground); this.lastTime=now;
    // In flight the field is centred ahead of the ship, where it is going to
    // be by the time the cells are on screen.
    const speed=this.velocity.length();
    if (speed>12) ground.addScaledVector(this.velocity,Math.min(0.45,this.radius*0.4/speed)).normalize().multiplyScalar(planet.R);
    // A pass that lays cells out is short and is never abandoned: restarting
    // it whenever the ship outran it left a fast flight with no grass at all.
    if (ground.distanceTo(this.anchor)>margin && (!this.job || this.job.settling)) {
      this.anchor.copy(ground);
      const plan=discover(ground.clone().normalize(),planet,this.size,this.radius+2*margin);
      this.job={plan,index:0,cells:[],distances:[],contactCells:0,contactLimit:0,published:0};
    }
    const job=this.job;
    if (!job || budget<=0) return;
    const deadline=performance.now()+budget;
    const grass=!this.wood && !this.shrub;
    let laid=false;
    if (!job.settling) {
      do {
        const cell=job.plan[job.index++];
        if (!cell) break;
        if (!this.cache.has(cell.key)) this.cache.set(cell.key,describe(planet,cell,this));
        const saved=this.cache.get(cell.key);
        if (saved) {
          if (this.shrub || (this.wood && cell.distance<=TREE_CONTACT_END+margin*2+this.size)) {
            saved.contact??=contactSamples(planet,saved,this.wood,this.stride,this.shrub,this.shrubDensity);
            job.contactCells++;
          }
          job.cells.push(saved); job.distances.push(cell.distance);
        }
      } while (job.index<job.plan.length && performance.now()<deadline);
      if (job.index<job.plan.length) {
        // a cold start shows what it has as it goes, rather than bare ground
        if ((!this.cells.length && job.cells.length) || (this.initial && job.cells.length>=this.cells.length*2)) {
          this.initial=true;
          this.publish(job);
        }
        return;
      }
      this.initial=false;
      if (this.cache.size>job.plan.length*2) {
        const keep=new Set(job.plan.map(c=>c.key));
        for (const key of this.cache.keys()) if (!keep.has(key)) this.cache.delete(key);
      }
      if (this.heights.size>job.plan.length*8) this.heights.clear();
      job.contactLimit=job.contactCells;
      if (grass) {
        // soil already sampled on an earlier pass still counts, as far as it is unbroken
        while (job.distances[job.contactLimit]<=(this.contactReach ?? GRASS_CONTACT)) job.contactLimit++;
        while (job.contactCells<job.contactLimit && job.cells[job.contactCells].contact) job.contactCells++;
      }
      job.settling=laid=true;
    }
    // Grass near the middle of the field is set on the soil itself, nearest
    // first, with whatever time laying cells out has left over.
    const before=job.contactCells;
    while (job.contactCells<job.contactLimit && performance.now()<deadline) {
      const cell=job.cells[job.contactCells];
      cell.contact??=contactSamples(planet,cell,false,this.stride,false);
      job.contactCells++;
    }
    const done=job.contactCells===job.contactLimit;
    if (laid || (job.contactCells!==before && (done || job.contactCells-job.published>=24))) this.publish(job);
    if (done) this.job=null;
  }

  publish(job) {
    const planet=this.planet;
    const grass=!this.wood && !this.shrub;
    // While settling the same grass job only the soil prefix grows.
    // Keep the cell buffer, exclusions and GPU inputs resident.
    const soilOnly=grass && job.settling && job.cellRevision===this.revision;
    if (!soilOnly) {
      this.cells=job.cells.slice(); this.distances=job.distances.slice();
      this.origin.copy(this.anchor).normalize();
      this.origin.multiplyScalar(planet.R+planet.height(this.origin,planet.fullMaxFreq));
      (this.publishedAnchor??=new THREE.Vector3()).copy(this.anchor);
      this.data=new Float32Array(Math.max(1,this.cells.length)*CELL_FLOATS);
      this.words=new Uint32Array(this.data.buffer);
      this.revision++;
      if (job.settling) job.cellRevision=this.revision;
    }
    const soilStride=this.wood || this.shrub ? this.stride**2 : (GRASS_GRID+1)**2;
    this.contact=new Float32Array(1+job.contactCells*soilStride);
    this.contact[0]=job.contactCells; job.published=job.contactCells;
    // The sampled soil ends somewhere. Its offsets ease to nothing before
    // that edge, so grass never steps where one cell has them and the next
    // does not, and settles smoothly as the sampled ground grows outward.
    const edge=job.contactCells ? Math.min(this.contactReach ?? GRASS_CONTACT,job.distances[job.contactCells-1])-0.75*this.size : 0;
    // the nearest cell with any rainforest in it, and the nearest with any
    // temperate wood: whoever draws only one kind of tree need not look nearer
    this.rainFirst=Infinity; this.temperateFirst=Infinity;
    const count=soilOnly ? job.contactCells : this.cells.length;
    for (let i=0;i<count;i++) {
      const v=this.cells[i];
      if (this.wood) {
        const steps=Math.floor(v.data[21]/2);
        if (steps>0 && i<this.rainFirst) this.rainFirst=i;
        if (steps<RAIN_STEPS && i<this.temperateFirst) this.temperateFirst=i;
      }
      const j=i*CELL_FLOATS;
      if (!soilOnly) {
        this.data.set(v.data,j);
        dir.copy(v.origin).sub(this.origin).toArray(this.data,j);
        this.words[j+3]=v.seed;
      }
      if (i>=job.contactCells) continue;
      const at=1+i*soilStride;
      this.contact.set(v.contact,at);
      if (!grass) continue;
      const d=v.data, n=GRASS_GRID+1;
      for (let k=0;k<soilStride;k++) {
        const s=(k%n)/GRASS_GRID, t=Math.floor(k/n)/GRASS_GRID;
        const reach=Math.hypot(this.data[j]+d[4]*s+d[8]*t,this.data[j+1]+d[5]*s+d[9]*t,this.data[j+2]+d[6]*s+d[10]*t);
        const f=Math.min(1,Math.max(0,(reach-0.6*edge)/Math.max(1e-3,0.4*edge)));
        this.contact[at+k]*=1-f*f*(3-2*f);
      }
    }
    this.soilRevision++;
    this.baseContact=null;
    this.alignedCells=null;
    this.stableSamples=0;
  }

  // The analytical height used for collision can be a whole short blade
  // above/below a displayed triangle. Follow that triangle (including its
  // LOD morph) on the existing shared soil grid around the walker. Never
  // write a view-dependent correction into the deterministic cell cache.
  alignGrass(camera,alt=0) {
    if (!this.cells.length || !this.contact?.[0] || !this.planet.lod?.renderedRadiusAt) return;
    if (alt>35) {
      if (this.baseContact) {
        this.contact.set(this.baseContact);
        this.baseContact=null;
        this.soilRevision++;
      }
      return;
    }
    const now=performance.now();
    const settled=this.stableSamples>=4 && this.alignedCamera.distanceToSquared(camera)<0.01;
    if (this.baseContact && now-this.alignedAt<(settled ? 300 : 40)) return;
    this.alignedAt=now;
    (this.alignedCamera??=new THREE.Vector3()).copy(camera);
    this.baseContact??=this.contact.slice();
    this.alignedCells??=new Uint8Array(this.contact[0]);
    const n=GRASS_GRID+1, extent=22;
    let changed=false;
    for (let i=0;i<this.contact[0];i++) {
      const cell=this.cells[i];
      const at=1+i*n*n;
      const close=cell.origin.distanceToSquared(camera)<(extent+this.size*2)**2;
      if (!close && !this.alignedCells[i]) continue;
      this.alignedCells[i]=Number(close);
      // The grid belongs to the cell, so a change of floating origin or a
      // streaming publish doesn't invalidate its triangle intersections.
      const samples=cell.surfaceSamples??=new Array(n*n);
      for (let k=0;k<n*n;k++) {
        let value=this.baseContact[at+k];
        if (close) {
          const point=cellPoint(cell,(k%n)/GRASS_GRID,Math.floor(k/n)/GRASS_GRID);
          const distance=point.distanceTo(camera);
          if (distance<extent) {
            const r=point.length();
            const sample=samples[k]??={track:true};
            const node=sample.node, mesh=node?.mesh;
            if (!mesh?.visible || node.splitActive || mesh.geometry.id!==sample.geometryId ||
                mesh.geometry.attributes.aLodMorph?.version!==sample.version) {
              sample.node=null;
              sample.radius=this.planet.lod.renderedRadiusAt(soilDirection.copy(point).multiplyScalar(1/r),sample);
            }
            const radius=sample.radius;
            // Ignore coarse approach tiles and their temporary landing offsets.
            if (radius!=null && sample.cellSize<=12) {
              const weight=1-THREE.MathUtils.smoothstep(distance,12,extent);
              value+=weight*THREE.MathUtils.clamp(radius-r-value,-0.5,0.5);
            }
          }
        }
        if (Math.abs(value-this.contact[at+k])<0.0005) continue;
        this.contact[at+k]=value;
        changed=true;
      }
    }
    this.stableSamples=changed ? 0 : this.stableSamples+1;
    if (changed) this.soilRevision++;
  }

  // Open country may contain a few widely spaced trees. Avoid encoding a
  // visibility pass and a draw for every absent species and age in every
  // cascade. Only prove absence inside a bounded prefix. Outside it the GPU
  // always decides. Ignore exclusions, variant and view direction here.
  hasTreeGroup(pick, cells, density, reach = Infinity) {
    if (!cells) return false;
    const limit = Math.min(192, this.cells.length);
    if (cells > limit) return true;
    if (this.treeRevision !== this.revision || this.treeDensity !== density) {
      const first = this.firstTree ??= new Uint16Array((RAIN_KIND + RAIN_TREES.names.length) * 3);
      const nearest = this.nearestTree ??= new Float64Array(first.length);
      first.fill(limit);
      nearest.fill(Infinity);
      const d = this.data, stride = this.stride;
      const words = new Uint32Array(d.buffer, d.byteOffset, d.length);
      const rate = Math.fround(density);
      for (let c = 0; c < limit; c++) {
        const base = c * CELL_FLOATS, id = this.cells[c].seed;
        for (let lane = 0; lane < stride * stride; lane++) {
          const seed = plantSeed(id,lane,1);
          const grove = groveBit(words,base,lane);
          if (randomLane(seed,0) >= Math.fround(d[base + (grove ? 15 : 20)] * rate)) continue;
          const kind = treeKind(d,base,id,lane,stride,grove,randomLane(seed,4));
          const age = randomLane(seed,8), crowd = grove ? d[base+19] : 0;
          // Lower bound from the fixed field origin. Allow the full terrain
          // correction even where it tapers away, plus a metre for rounding.
          const s = (lane % stride + randomLane(seed,1)) / stride;
          const t = (Math.floor(lane / stride) + randomLane(seed,2)) / stride;
          const offset = c < this.contact[0] ? this.contact[1 + c * stride * stride + lane] : 0;
          const distance = cellPoint(this.cells[c],s,t).distanceTo(this.origin) - Math.abs(offset) - 1;
          // WGSL mix can round either way at an age threshold.
          const last = treeStage(age + 1e-6, crowd);
          for (let stage = treeStage(age - 1e-6, crowd); stage <= last; stage++) {
            const slot = kind * 3 + stage;
            if (first[slot] > c) first[slot] = c;
            nearest[slot] = Math.min(nearest[slot], distance);
          }
        }
      }
      this.treeRevision = this.revision;
      this.treeDensity = density;
    }
    const at = (pick & 15) * 3;
    for (let s = 0; s < 3; s++) {
      if ((pick & (16 << s)) && this.firstTree[at + s] < cells && this.nearestTree[at + s] <= reach) return true;
    }
    return false;
  }

  prefix(range,camera) {
    if (!Number.isFinite(range)) return this.cells.length;
    const limit=range+this.size*2+dir.copy(camera).normalize().multiplyScalar(this.planet.R).distanceTo(this.publishedAnchor||this.anchor);
    let lo=0, hi=this.distances.length;
    while (lo<hi) { const mid=(lo+hi)>>1; if (this.distances[mid]<=limit) lo=mid+1; else hi=mid; }
    return lo;
  }

  // Only game interactions request CPU instances. Search the small sorted
  // prefix around the stream anchor, then test the actual query sphere.
  // A tree's `species` is its index in the planet's roster (treeEntries).
  nearby(position,radius,kind,density) {
    const result=[];
    const stride=kind===2 && !this.shrub ? 1 : this.stride;
    const laneCount=stride*stride;
    const point=position.clone().sub(this.origin);
    const upper=this.prefix(radius+2*this.size,position);
    const words=this.words?.buffer===this.data.buffer ? this.words : this.words=new Uint32Array(this.data.buffer);
    for (let c=0;c<upper;c++) {
      const base=c*CELL_FLOATS, d=this.data;
      if (Math.hypot(d[base]-point.x,d[base+1]-point.y,d[base+2]-point.z)>radius+2*this.size) continue;
      for (let lane=0;lane<laneCount;lane++) {
        const seed=plantSeed(this.cells[c].seed,lane,kind);
        const sample=k=>randomLane(seed,k);
        const grove=!this.wood || kind!==1 || groveBit(words,base,lane);
        if (sample(0)>=Math.fround(d[base+(kind===1 ? grove ? 15 : 20 : kind===2 ? 11 : 7)]*density)) continue;
        const s=Math.fround((lane%stride+sample(1))/stride), t=Math.fround((Math.floor(lane/stride)+sample(2))/stride);
        const root=new THREE.Vector3();
        for (let k=0;k<3;k++) {
          const a=base+k;
          root.setComponent(k,Math.fround(Math.fround(Math.fround(d[a]+Math.fround(d[a+4]*s))
            +Math.fround(d[a+8]*t))+Math.fround(d[a+12]*Math.fround(s*t))));
        }
        const up=new THREE.Vector3().fromArray(d,base+16);
        if (c<(this.contact?.[0]||0)) {
          const eye=soilPoint.copy(this.camera).sub(this.origin);
          root.addScaledVector(up,groundOffset(this,c,lane,s,t,root.distanceTo(eye)));
        }
        if (root.distanceToSquared(point)>radius*radius) continue;
        const variation=sample(3);
        const sort=kind===1 ? treeKind(d,base,this.cells[c].seed,lane,stride,grove,sample(4)) : 0;
        const jungle=sort>=RAIN_KIND;
        const scale=kind===1 ? (jungle ? RAIN_TREES.scale[0]+(RAIN_TREES.scale[1]-RAIN_TREES.scale[0])*variation : 0.74+0.46*variation)
            *(1+GROVE_GROWTH*(grove ? d[base+19] : 0))
          : kind===2 ? 0.45+0.7*variation : 0.78+0.14*variation;
        const sward=kind===0 ? swardScale(d,base,s,t,sample(10)) : null;
        const width=kind===0 ? scale*sward.width : scale;
        if (excludedRoot(this.boxData,this.boxCount,root,kind===1 ? scale : width*(kind===2 ? 1.1 : 0.75))) continue;
        const id=this.cells[c].seed.toString(16)+'/'+kind+'/'+lane;
        const species=kind===1 ? entryFor(this.planet.flora?.trees,sort,treeStage(sample(8),grove ? d[base+19] : 0),sample(11)) : 0;
        const height=kind===1 ? scale*(0.92+0.2*sample(5)) : kind===2 ? width : scale*(0.97+0.16*sample(5))*sward.height;
        result.push({id,species,root:root.add(this.origin),up,
          width,height,yaw:sample(6)*2*Math.PI,variation});
      }
    }
    return result;
  }
}
