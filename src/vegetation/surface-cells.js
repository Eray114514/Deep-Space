// Each signed cube face owns a disjoint, equiangular grid. Indices survive
// origin rebases, crossing a cube edge, different quality and camera paths.
import * as THREE from 'three';
import { excludedRoot } from './plant-footprints.js';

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
const trees = { forest:0.62, grass:0.035, dryland:0.012, slime:0.16, weird:0.2 };
export const CELL_FLOATS = 24;

export function mixBits(x) {
  x = Math.imul(x ^ x >>> 16,0x7feb352d);
  x = Math.imul(x ^ x >>> 15,0x846ca68b);
  return (x ^ x >>> 16) >>> 0;
}

function plantSeed(cell,lane,kind) {
  return mixBits(cell ^ Math.imul(lane+1,0x85ebca6b) ^ Math.imul(kind,0xc2b2ae35));
}
function randomLane(seed,k) { return (mixBits((seed+Math.imul(k,0x9e3779b9))>>>0)>>>8)/16777216; }

// Trees and shrubs are few and stand where the ground may be rough: each gets
// the height under its own root. Grass reads a grid laid over its cell.
function contactSamples(planet,cell,wood,stride,shrub) {
  const d=cell.data;
  const exact=wood || shrub;
  const n=exact ? stride : GRASS_GRID+1;
  const contact=new Float32Array(n*n);
  for (let lane=0;lane<contact.length;lane++) {
    const seed=plantSeed(cell.seed,lane,shrub ? 2 : 1);
    const s=exact ? (lane%stride+randomLane(seed,1))/stride : (lane%n)/GRASS_GRID;
    const t=exact ? (Math.floor(lane/stride)+randomLane(seed,2))/stride : Math.floor(lane/n)/GRASS_GRID;
    soilPoint.copy(cell.origin);
    for (let k=0;k<3;k++) soilPoint.setComponent(k,soilPoint.getComponent(k)+d[4+k]*s+d[8+k]*t+d[12+k]*s*t);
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

// How deep the grass stands: 0 is cropped turf, 0.5 an ordinary meadow, 1 a
// prairie to the waist. Tall-grass country and short are districts a few
// kilometres across; inside one the sward still rises and falls every few
// tens of metres. Asked at cell corners, so neighbouring cells agree.
function swardDepth(p,dir) {
  const region=p.R/2600, patch=p.R/170, fine=p.R/41;
  const d=p.nD.noise(dir.x*region+71,dir.y*region-19,dir.z*region+5)*0.42
    +p.nC.noise(dir.z*patch-33,dir.x*patch+8,dir.y*patch+61)*0.3
    +p.nD.noise(dir.y*fine+3,dir.z*fine+90,dir.x*fine-47)*0.13;
  return Math.min(1,Math.max(0,0.5+d));
}

// What a plant of grass makes of that depth, at s,t inside its cell. The
// same arithmetic runs in vegetation-placement-wgsl.js.
function swardScale(d,base,s,t,own) {
  const depth=Math.min(1,Math.max(0,(d[base+11]*(1-s)+d[base+15]*s)*(1-t)+(d[base+19]*(1-s)+d[base+23]*s)*t+(own-0.5)*0.16));
  return depth<0.5 ? {height:0.42+1.16*depth,width:0.9+0.2*depth} : {height:1+2.9*(depth-0.5),width:1+0.7*(depth-0.5)};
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

function direction(face,x,y,n,out) {
  const axis = face >> 1;
  out.setComponent(axis,face & 1 ? -1 : 1);
  out.setComponent((axis+1)%3,Math.tan((2*x/n-1)*quarter));
  out.setComponent((axis+2)%3,Math.tan((2*y/n-1)*quarter));
  return out.normalize();
}

function discover(up,planet,size,radius) {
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
  return cells.sort((a,b)=>a.distance-b.distance || a.face-b.face || a.y-b.y || a.x-b.x);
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
  let treeDensity=trees[biome]||0, openDensity=0, groveLow=0xffffffff, groveHigh=0xf;
  if (wood && !treeDensity) return null;
  if (wood && temperate) {
    // A grove's edge is far finer than a cell. Each tree asks whether its
    // own root is inside one, so groves keep their shape instead of filling
    // whole cells; the cell carries one density for each side of the edge.
    const land=p.landT(h), moisture=p.landMoisture(centre);
    let inside=0, groveCover=0, openCover=0;
    groveLow=0; groveHigh=0;
    for (let lane=0;lane<36;lane++) {
      const laneSeed=plantSeed(seed,lane,1);
      direction(face,x+(lane%6+randomLane(laneSeed,1))/6,y+(Math.floor(lane/6)+randomLane(laneSeed,2))/6,n,dir);
      const c=p.woodlandCover(dir,land,moisture,p.fullMaxFreq);
      if (c<=GROVE_COVER+GROVE_EDGE*randomLane(laneSeed,9)) { openCover+=c; continue; }
      inside++; groveCover+=c;
      if (lane<32) groveLow=(groveLow|1<<lane)>>>0; else groveHigh|=1<<lane-32;
    }
    cover=inside ? groveCover/inside : 0;
    treeDensity=0.62*cover;
    openDensity=inside<36 ? 0.62*openCover/(36-inside) : 0;
  } else if (wood) openDensity=treeDensity;
  // Open country carries isolated trees. Sample their occurrence before
  // requesting four terrain heights, preserving expected coverage.
  if (wood && openDensity<0.08) openDensity=mixBits(seed^0x9a42d4c3)/4294967296<openDensity/0.08 ? 0.08 : 0;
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
  data[7]=Math.min(1,(grass[biome]||0)/400*area);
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
  if (!wood && !shrub) p.colorAt(centre,h,0.08,64,tint).lerp(p.flora.grassTint,0.44).toArray(data,20);
  data[23]=biome==='forest' ? 0.7 : biome==='slime' || biome==='weird' ? 0 : 0.9;
  // A grass cell has no shrubs, trees or species split: those four slots
  // hold the depth of the sward at its corners. Under a forest it stays low.
  if (!wood && !shrub) for (let j=0;j<4;j++) {
    direction(face,x+(j&1),y+(j>>1),n,dir);
    data[11+4*j]=swardDepth(p,dir)*(biome==='forest' ? 0.55 : 1);
  }
  return {origin,data,seed};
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
    this.stride=wood ? 6 : shrub ? 5 : 20;
    this.anchor=new THREE.Vector3(Infinity,0,0);
    this.origin=new THREE.Vector3();
    this.cache=new Map();
    this.heights=new Map();
    this.velocity=new THREE.Vector3();
    this.cells=[]; this.distances=[];
    this.revision=0;
  }

  update(planet,camera,budget) {
    (this.camera??=new THREE.Vector3()).copy(camera);
    if (this.planet !== planet) {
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
            saved.contact??=contactSamples(planet,saved,this.wood,this.stride,this.shrub);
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
    this.cells=job.cells.slice(); this.distances=job.distances.slice();
    this.origin.copy(this.anchor).normalize();
    this.origin.multiplyScalar(planet.R+planet.height(this.origin,planet.fullMaxFreq));
    (this.publishedAnchor??=new THREE.Vector3()).copy(this.anchor);
    this.data=new Float32Array(Math.max(1,this.cells.length)*CELL_FLOATS);
    const words=this.words=new Uint32Array(this.data.buffer);
    const soilStride=this.wood || this.shrub ? this.stride**2 : (GRASS_GRID+1)**2;
    this.contact=new Float32Array(1+job.contactCells*soilStride);
    this.contact[0]=job.contactCells; job.published=job.contactCells;
    // The sampled soil ends somewhere. Its offsets ease to nothing before
    // that edge, so grass never steps where one cell has them and the next
    // does not, and settles smoothly as the sampled ground grows outward.
    const edge=job.contactCells ? Math.min(this.contactReach ?? GRASS_CONTACT,job.distances[job.contactCells-1])-0.75*this.size : 0;
    this.cells.forEach((v,i)=>{
      const j=i*CELL_FLOATS;
      this.data.set(v.data,j);
      dir.copy(v.origin).sub(this.origin).toArray(this.data,j);
      words[j+3]=v.seed;
      if (i>=job.contactCells) return;
      const at=1+i*soilStride;
      this.contact.set(v.contact,at);
      if (!grass) return;
      const d=v.data, n=GRASS_GRID+1;
      for (let k=0;k<soilStride;k++) {
        const s=(k%n)/GRASS_GRID, t=Math.floor(k/n)/GRASS_GRID;
        const reach=Math.hypot(this.data[j]+d[4]*s+d[8]*t,this.data[j+1]+d[5]*s+d[9]*t,this.data[j+2]+d[6]*s+d[10]*t);
        const f=Math.min(1,Math.max(0,(reach-0.6*edge)/Math.max(1e-3,0.4*edge)));
        this.contact[at+k]*=1-f*f*(3-2*f);
      }
    });
    this.revision++;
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
  nearby(position,radius,kind,density,variants=2) {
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
        const grove=!this.wood || kind!==1 || (lane<32 ? words[base+7]>>>lane : words[base+11]>>>lane-32)&1;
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
        const scale=kind===1 ? 0.7+0.6*variation : kind===2 ? 0.45+0.7*variation : 0.78+0.14*variation;
        const sward=kind===0 ? swardScale(d,base,s,t,sample(10)) : null;
        const width=kind===1 ? scale*(1+0.85*(grove ? d[base+19] : 0)) : kind===0 ? scale*sward.width : scale;
        if (excludedRoot(this.boxData,this.boxCount,root,width*(kind===1 ? 1 : kind===2 ? 1.1 : 0.75))) continue;
        const id=this.cells[c].seed.toString(16)+'/'+kind+'/'+lane;
        const species=kind===1 ? Number(sample(4)>=d[base+23])+(variants>2 ? 2*Number(sample(8)>=0.5) : 0) : 0;
        const height=kind===1 ? scale*(0.9+0.25*sample(5)) : kind===2 ? width : scale*(0.97+0.16*sample(5))*sward.height;
        result.push({id,species,root:root.add(this.origin),up,
          width,height,yaw:sample(6)*2*Math.PI,variation});
      }
    }
    return result;
  }
}
