// Each signed cube face owns a disjoint, equiangular grid. Indices survive
// origin rebases, crossing a cube edge, different quality and camera paths.
import { direction, mixBits } from './cell-grid.js';
export { direction, mixBits };
import * as THREE from 'three';
import { excludedRoot } from './plant-footprints.js';
import { TreePrefetch } from './tree-prefetch.js';
import { SCRUB_CELL, SCRUB_LANES, growsScrub, scrubDeep, scrubKindOf, scrubSize } from './scrub-country.js';
import { crowdAt, entryFor, GROVE_GROWTH, GROVE_SPREAD, individualRoll, treeAge, treeKind, treeSorts, treeStage } from './tree-lanes.js';
import { KINDS } from './tree-country.js';
import { coverIn, statureIn } from './stand-age.js';
import { treeForm } from './tree-form.js';
export { GROVE_GROWTH, GROVE_SPREAD, treeStage };
import {
  CELL_FLOATS, DROWNED, GRASS_GRID, RAIN_STEPS, TREE_LANES, cellDensity, cellPoint, contactSamples,
  describe, groveBit, plantSeed, randomLane,
} from './cell-sampling.js';
export { CELL_FLOATS, GRASS_GRID, RAIN_STEPS, plantSeed, randomLane };

const quarter = Math.PI / 4;
const dir = new THREE.Vector3();
const soilPoint=new THREE.Vector3();
const motion=new THREE.Vector3();
const soilDirection=new THREE.Vector3();
// A tree stands on its own ground this far out, and only beyond on the plane
// of its cell, which can pass tens of metres over the flank of a ridge.
export const TREE_CONTACT_FULL=1500, TREE_CONTACT_END=1900;
// Trees are counted by rings of cells, nearest first, each ring twice the last.
const RINGS=13, ringOf=(cell)=>Math.min(RINGS-1,32-Math.clz32(cell));
// Collision samples are the fallback while the display mesh streams in.
const GRASS_CONTACT=90;
// Full contact past the largest blade radius (120 m). Fade only the outer
// broad patches, by root distance rather than by streaming cell.
export const GRASS_FIT_FULL=130, GRASS_FIT_END=180;
// A cell usually touches only one terrain tile. Track its revision once
// instead of retaining a quadtree reference at every point of the 7x7 grid.
function currentGrassTile({node,geometryId,version}) {
  const mesh=node.mesh;
  return mesh?.visible && !node.splitActive && mesh.geometry.id===geometryId &&
    mesh.geometry.attributes.aLodMorph?.version===version;
}

const grassHit={track:true};
const grassSamples=(GRASS_GRID+1)**2;
function sampleGrassFit(lod,cell,fit) {
  fit.tiles.length=0;
  fit.valid=true;
  const n=GRASS_GRID+1;
  for (let k=0;k<grassSamples;k++) {
    const point=cellPoint(cell,(k%n)/GRASS_GRID,Math.floor(k/n)/GRASS_GRID);
    const r=point.length();
    const radius=lod.renderedRadiusAt(soilDirection.copy(point).multiplyScalar(1/r),grassHit);
    const {node,geometryId,version}=grassHit;
    grassHit.node=null;
    if (node && !fit.tiles.some(tile=>tile.node===node)) fit.tiles.push({node,geometryId,version});
    // Coarse approach tiles can still carry temporary landing offsets.
    if (radius==null || grassHit.cellSize>12) {
      if (radius==null) fit.tiles.length=0;
      fit.valid=false;
      return;
    }
    const base=cell.contact?.[k]??0;
    fit.values[k]=base+THREE.MathUtils.clamp(radius-r-base,-0.5,0.5);
  }
}

function groundOffset(field,c,lane,s,t,distance) {
  if (!field.wood && !field.shrub) {
    // the published grid, which eases out toward the edge of the sampled soil
    const soil=field.contact, g=GRASS_GRID, at=1+c*(g+1)*(g+1);
    const x=s*g, y=t*g, ix=Math.min(g-1,Math.floor(x)), iy=Math.min(g-1,Math.floor(y));
    const j=at+iy*(g+1)+ix, a=x-ix, b=y-iy;
    const height=(soil[j]*(1-a)+soil[j+1]*a)*(1-b)+(soil[j+g+1]*(1-a)+soil[j+g+2]*a)*b;
    return height*(1-THREE.MathUtils.smoothstep(distance,GRASS_FIT_FULL,GRASS_FIT_END));
  }
  const contact=field.cells[c].contact;
  if (!contact) return 0;
  if (field.shrub) return contact[lane];
  if (field.wood) {
    if (contact[lane]<DROWNED/2) return DROWNED;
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

function compareCells(a,b) {
  return a.distance-b.distance || a.face-b.face || a.y-b.y || a.x-b.x;
}

export function discover(up,planet,size,radius,ordered=true) {
  return scanCells(up,planet,size,radius,ordered,false).next().value;
}

function cellRange(up, face, reach, n) {
  const axis = face >> 1, major = up.getComponent(axis) * (face & 1 ? -1 : 1);
  if (major < 1 / Math.sqrt(3) - reach || major <= 0) return null;
  const uv = k => (Math.atan(up.getComponent((axis + k) % 3) / major) / quarter + 1) * n / 2;
  const cx = uv(1), cy = uv(2);
  // On the cube the angle of either projected coordinate changes by at
  // most arc length / its shortest projected radius.
  const span = Math.ceil(reach * n / (2 * quarter * Math.max(0.15, major - reach))) + 2;
  const x0 = Math.max(0, Math.floor(cx) - span), x1 = Math.min(n, Math.ceil(cx) + span);
  const y0 = Math.max(0, Math.floor(cy) - span), y1 = Math.min(n, Math.ceil(cy) + span);
  return x1 > x0 && y1 > y0 ? { x0, x1, y0, y1 } : null;
}

// A sliding footprint for streams that only need jobs for missing cells.
// The grid wraps in x and y. Overlapping scans keep their exact directions,
// while a generation number replaces rebuilding a set of every resident key.
// Keys and normalized coordinates stay in double precision across cube seams.
export class CellWindow {
  constructor() {
    this.faces = [];
    this.stamp = 0;
    this.size = 0;
  }

  clear() {
    this.size = 0;
    this.stamp++;
  }

  has(key) {
    const row = Math.floor(key / 2097152), face = this.faces[Math.floor(row / 2097152)];
    if (!face) return false;
    const { width, data } = face, mask = width - 1;
    const offset = ((row & mask) * width + (key & mask)) * 5;
    return data[offset] === key + 1 && data[offset + 4] === this.stamp;
  }

  refresh(up, planet, size, radius, cells, pending, queue) {
    this.clear();
    const n = Math.ceil(planet.R * Math.PI / (2 * size));
    const reach = (radius + size * 1.5) / planet.R;
    let count = 0;
    for (let face = 0; face < 6; face++) {
      const bounds = cellRange(up, face, reach, n);
      if (!bounds) continue;
      const { x0, x1, y0, y1 } = bounds, extent = Math.max(x1 - x0, y1 - y0);
      let grid = this.faces[face];
      if (!grid || grid.width < extent || grid.n !== n) {
        const width = 2 ** Math.ceil(Math.log2(extent));
        grid = this.faces[face] = { n, width, data: new Float64Array(5 * width * width) };
      }
      const { width, data } = grid, mask = width - 1;
      for (let y = y0; y < y1; y++) {
        const row = (y & mask) * width, base = (face * 2097152 + y) * 2097152;
        for (let x = x0; x < x1; x++) {
          const offset = (row + (x & mask)) * 5, key = base + x;
          if (data[offset] !== key + 1) {
            direction(face, x + 0.5, y + 0.5, n, dir);
            data[offset] = key + 1;
            dir.toArray(data, offset + 1);
          }
          const dx = data[offset + 1] - up.x, dy = data[offset + 2] - up.y, dz = data[offset + 3] - up.z;
          const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) * planet.R;
          if (distance > radius + size) continue;
          data[offset + 4] = this.stamp;
          this.size++;
          if (cells.has(key) || pending.has(key)) continue;
          // A dispatched job was already removed from this queue. Never
          // mutate anything the worker or the active field still owns.
          const job = queue[count++];
          if (!job) queue.push({ face, x, y, n, distance, key });
          else {
            job.face = face; job.x = x; job.y = y; job.n = n;
            job.distance = distance; job.key = key;
          }
        }
      }
    }
    queue.length = count;
  }
}

// A moving wood or wide meadow can span thousands of cells. Sort its
// concentric rings independently while the last full field stays visible.
// Each ring retains the usual tie breaks.
function* scanCells(up,planet,size,radius,ordered,sliced,spare) {
  const rings=sliced ? [] : null;
  const n = Math.ceil(planet.R * Math.PI / (2*size));
  const reach = (radius+size*1.5)/planet.R;
  const cells = [];
  for (let face=0;face<6;face++) {
    const bounds = cellRange(up, face, reach, n);
    if (!bounds) continue;
    const { x0, x1, y0, y1 } = bounds, axis = face >> 1;
    const u=(axis+1)%3, v=(axis+2)%3;
    const columns=new Float64Array(x1-x0);
    for (let x=x0;x<x1;x++) columns[x-x0]=Math.tan((2*(x+0.5)/n-1)*quarter);
    for (let y=y0;y<y1;y++) {
      const row=Math.tan((2*(y+0.5)/n-1)*quarter);
      for (let x=x0;x<x1;x++) {
        dir.setComponent(axis,face&1 ? -1 : 1).setComponent(u,columns[x-x0]).setComponent(v,row).normalize();
        const distance=dir.distanceTo(up)*planet.R;
        if (distance>radius+size) continue;
        const list=sliced ? (rings[Math.floor(distance/size)]??=[]) : cells;
        const key=(face*2097152+y)*2097152+x;
        const slot=spare?.pop();
        if (slot) {
          slot.face=face; slot.x=x; slot.y=y; slot.n=n; slot.distance=distance; slot.key=key;
          list.push(slot);
        } else list.push({face,x,y,n,distance,key});
      }
      if (sliced && (y&7)===7) yield;
    }
  }
  if (sliced) {
    for (const ring of rings) {
      if (!ring) continue;
      cells.push(...ring.sort(compareCells));
      yield;
    }
  } else if (ordered) cells.sort(compareCells);
  return cells;
}

export class SurfaceCells {
  // Three fields share this class: trees (wood), grass, and shrubs. A shrub
  // is seen from much further than a blade of grass, so shrubs get a coarse
  // field of their own that reaches hundreds of metres.
  constructor(wood,radius,shrub=false) {
    this.wood=wood;
    this.shrub=shrub;
    this.radius=radius;
    this.size=wood ? 96 : shrub ? SCRUB_CELL : 9;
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

  // How far round the eye every plant of the field stands by now.
  get standing() {
    if (!this.publishedAnchor || !this.ground) return 0;
    return Math.max(0,this.stood-this.publishedAnchor.distanceTo(this.ground));
  }

  update(planet,camera,budget,warming=false) {
    (this.camera??=new THREE.Vector3()).copy(camera);
    if (this.planet !== planet) {
      this.baseContact=null;
      this.prefetch?.stop();
      this.prefetch=null;
      if (this.shrub) this.stride=growsScrub(planet) ? SCRUB_LANES : 5;
      this.planet=planet; this.cache.clear(); this.heights.clear(); this.depths?.clear(); this.lands?.clear(); this.cells=[]; this.distances=[]; this.job=null; this.publishedAnchor=null;
      this.anchor.x=Infinity; this.lastGround=null; this.velocity.set(0,0,0); this.revision++;
    }
    const margin=this.margin ?? (this.wood ? 280 : this.shrub ? 90 : 18);
    const now=performance.now();
    const ground=(this.ground??=new THREE.Vector3()).copy(camera).normalize().multiplyScalar(planet.R);
    // A jump to a disjoint region cannot reuse any published or pending
    // trees. Resume incremental publication at the destination immediately.
    if (this.wood && this.lastGround && ground.distanceTo(this.anchor)>2*(this.radius+2*margin+this.size)) {
      this.job=null;
      this.cells=[]; this.distances=[]; this.publishedAnchor=null;
      this.lastGround=null;
      this.velocity.set(0,0,0);
      this.revision++;
    }
    const travel = planet.lod?.motion;
    if (travel?.last != null) this.velocity.copy(travel.velocity);
    else if (this.lastGround) {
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
    // A wood takes seconds, but once the trees near the eye are out nothing is
    // lost by going on from another place: every cell made so far is kept.
    if (ground.distanceTo(this.anchor)>margin && (!this.job || this.job.settling
      || (this.job.nearby && ground.distanceTo(this.anchor)>3*margin))) {
      if (this.job?.nearby) this.initial=false;
      this.anchor.copy(ground);
      const up=ground.clone().normalize(), radius=this.radius+2*margin;
      const large=this.wood || this.shrub || this.radius>24*this.size;
      // In flight the cold wide and crest fields may cover 10k cells
      // before a single one is published. Slice those scans too.
      const scan=large && (this.cells.length || warming || this.shrub) ? scanCells(up,planet,this.size,radius,true,true,this.grassPlan) : null;
      const plan=scan ? null : discover(up,planet,this.size,radius);
      this.job={scan,plan,index:0,cells:[],distances:[],contactCells:0,contactLimit:0,published:0};
    }
    const job=this.job;
    if (!job || budget<=0) return;
    const deadline=performance.now()+budget;
    while (job.scan) {
      const step=job.scan.next();
      if (step.done) {
        job.plan=step.value;
        job.scan=null;
      }
      if (performance.now()>=deadline) return;
    }
    const contactReach=this.shrub ? Infinity : TREE_CONTACT_END+margin*2+this.size;
    if (((this.wood && this.rootDensity) || (this.shrub && this.shrubDensity)) && typeof Worker!=='undefined') {
      this.prefetch??=new TreePrefetch(this,planet);
      this.prefetch.pump(job,contactReach);
    }
    const grass=!this.wood && !this.shrub;
    let laid=false;
    if (!job.settling) {
      // Build the next field cache during the already budgeted traversal.
      // Sweeping both discs, a temporary key set and thousands of deletes
      // at publication could take longer than the entire frame grant.
      if (!job.index && this.cache.size > job.plan.length * (grass ? 1.65 : 2)) job.retain=new Map();
      do {
        const cell=job.plan[job.index++];
        if (!cell) break;
        if (!this.cache.has(cell.key)) this.cache.set(cell.key,describe(planet,cell,this));
        const saved=this.cache.get(cell.key);
        job.retain?.set(cell.key,saved);
        if (saved) {
          if (this.shrub || (this.wood && cell.distance<=contactReach)) {
            saved.contact??=contactSamples(planet,saved,this.wood,this.stride,this.shrub,this.shrubDensity,this.rootDensity);
            job.contactCells++;
          }
          job.cells.push(saved); job.distances.push(cell.distance);
        }
      } while (job.index<job.plan.length && performance.now()<deadline);
      if (job.index<job.plan.length) {
        if (this.wood && !job.nearby && job.plan[job.index].distance>contactReach) {
          job.nearby=true;
          // A ship on its way down comes to ground the last field never sampled,
          // where a wood on a cape stood with its crowns in the soil. Set the
          // trees there on it now, and leave those further out as they are known.
          if (!this.initial && this.publishedAnchor && ground.distanceTo(this.publishedAnchor)>contactReach-TREE_CONTACT_END) {
            const cells=job.cells.slice(), distances=job.distances.slice(); let stood=this.radius;
            for (let i=job.index;i<job.plan.length;i++) {
              const {key,distance}=job.plan[i], saved=this.cache.get(key);
              if (saved) { cells.push(saved); distances.push(distance); }
              else if (saved===undefined) stood=Math.min(stood,distance);
            }
            this.publish({cells,distances,contactCells:job.contactCells,stood});
          }
        }
        // a cold start shows what it has as it goes, rather than bare ground
        const advance=this.wood ? Math.min(640,Math.ceil(this.cells.length*0.6)) : this.cells.length;
        if ((!this.cells.length && job.cells.length) || (this.initial && job.cells.length>=this.cells.length+advance)) {
          this.initial=true;
          this.publish(job);
        }
        return;
      }
      this.initial=false;
      if (job.retain) this.cache=job.retain;
      if (this.heights.size>job.plan.length*8) {
        this.heights.clear();
        this.depths?.clear();
        this.lands?.clear();
      }
      job.contactLimit=job.contactCells;
      if (grass) {
        // Only the discovery records are scratch. The published roots and
        // distances are independent of them. Never recycle worker requests.
        if (this.radius>24*this.size) this.grassPlan=job.plan;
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
      this.stood=job.stood ?? (this.initial ? this.distances[this.distances.length-1] ?? 0 : this.radius);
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
        const steps=v.data[23]&63;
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
  }

  // Collision includes detail filtered out of the displayed triangles.
  // A 20 cm difference can bury a whole patch of short grass. Fit all
  // blade tiers and the broad patches throughout their overlap.
  alignGrass(camera,alt=0) {
    const lod=this.planet?.lod;
    if (!this.cells.length || !this.contact || !lod?.renderedRadiusAt) return;
    if (alt>35) {
      if (this.baseContact) {
        this.contact=this.baseContact;
        this.baseContact=null;
        this.soilRevision++;
      }
      return;
    }
    const now=performance.now(), wide=!!this.inner;
    if (!this.baseContact) {
      this.baseContact=this.contact;
      // Include the travel margin so the next rebase cannot uncover a strip
      // of uncorrected ground. The wide field has no collision samples.
      const reach=Math.min(this.radius,GRASS_FIT_END)+(this.margin??18)+this.size*2;
      let count=this.cells.length;
      while (count && this.distances[count-1]>reach) count--;
      this.contact=new Float32Array(1+count*grassSamples);
      this.contact.set(this.baseContact.subarray(0,this.contact.length));
      this.contact[0]=count;
      this.fitCursor=0;
      // Republish cached roots immediately. Rechecking the terrain tiles
      // can take several frames and must never flash the old collision grid.
      for (let i=0;i<count;i++) {
        const cell=this.cells[i];
        if (cell.fit?.valid) this.contact.set(cell.fit.values,1+i*grassSamples);
      }
      this.soilRevision++;
    } else if (!this.fitCursor && now-this.alignedAt<(wide ? 150 : 60)) return;

    const deadline=now+(wide ? 0.35 : 0.6);
    let changed=false;
    while (this.fitCursor<this.contact[0]) {
      const i=this.fitCursor++, cell=this.cells[i];
      if (wide && cell.origin.distanceToSquared(camera)>(GRASS_FIT_END+2*this.size)**2) continue;
      const fit=cell.fit??={values:new Float32Array(grassSamples),tiles:[],valid:false};
      const stale=!fit.tiles.length || !fit.tiles.every(currentGrassTile);
      if (stale) {
        const wasValid=fit.valid;
        sampleGrassFit(lod,cell,fit);
        const at=1+i*grassSamples;
        if (fit.valid) this.contact.set(fit.values,at);
        else if (wasValid) {
          if (i<this.baseContact[0]) this.contact.set(this.baseContact.subarray(at,at+grassSamples),at);
          else this.contact.fill(0,at,at+grassSamples);
        }
        changed ||= fit.valid || wasValid;
      }
      if ((stale || !(i%64)) && performance.now()>=deadline) break;
    }
    if (this.fitCursor===this.contact[0]) {
      this.fitCursor=0;
      this.alignedAt=now;
    }
    if (changed) this.soilRevision++;
  }

  // The trees of the field by kind and age: in which cell stands the first of
  // each, how near it can be to the origin (for those within a bounded prefix),
  // and how many there are. Exclusions, variant and view direction are ignored.
  countTrees(density) {
    if (this.treeRevision === this.revision && this.treeDensity === density) return;
    this.treeRevision = this.revision;
    this.treeDensity = density;
    const count = this.cells.length, limit = this.treeLimit = Math.min(192, count);
    const first = this.firstTree ??= new Uint16Array(KINDS.length * 3);
    const nearest = this.nearestTree ??= new Float64Array(first.length);
    const most = this.mostTrees ??= new Uint32Array(first.length * RINGS);
    first.fill(count); nearest.fill(Infinity); most.fill(0);
    const d = this.data, stride = this.stride, rate = Math.fround(density);
    const words = new Uint32Array(d.buffer, d.byteOffset, d.length);
    for (let c = 0; c < count; c++) {
      const base = c * CELL_FLOATS, cell = this.cells[c], id = cell.seed;
      const sorts = cell.sorts ??= treeSorts(d,base,id,stride);
      const woods = Math.fround(d[base+15] * rate), open = Math.fround(d[base+20] * rate);
      for (let lane = 0; lane < stride * stride; lane++) {
        const seed = plantSeed(id,lane,1);
        if (randomLane(seed,0) >= (groveBit(words,base,lane) ? woods : open)) continue;
        const slot = (sorts[lane] & 63) * 3 + (sorts[lane] >> 6);
        most[ringOf(c) * first.length + slot]++;
        if (first[slot] > c) first[slot] = c;
        if (c >= limit) continue;
        // Lower bound from the fixed field origin. Allow the full terrain
        // correction even where it tapers away, plus a metre for rounding.
        const s = (lane % stride + randomLane(seed,1)) / stride;
        const t = (Math.floor(lane / stride) + randomLane(seed,2)) / stride;
        const offset = c < this.contact[0] ? this.contact[1 + c * stride * stride + lane] : 0;
        nearest[slot] = Math.min(nearest[slot], cellPoint(cell,s,t).distanceTo(this.origin) - Math.abs(offset) - 1);
      }
    }
  }

  // Open country may contain a few widely spaced trees, and no wood has every
  // kind there is. Avoid encoding a visibility pass and a draw for each absent
  // species and age in every cascade.
  hasTreeGroup(pick, cells, density, reach = Infinity) {
    if (!cells) return false;
    this.countTrees(density);
    const at = (pick & 63) * 3;
    for (let s = 0; s < 3; s++) {
      if (!(pick & (64 << s)) || this.firstTree[at + s] >= cells) continue;
      if (cells > this.treeLimit || this.nearestTree[at + s] <= reach) return true;
    }
    return false;
  }

  // ...and room for no more of them than there are in the first `cells`. Which
  // individual a tree is was drawn by lot: four deviations over an even share.
  treeRoom(pick, density, cells = this.cells.length) {
    // (a world just come to over its sea has no cell yet, and nothing to count)
    if (!cells) return 16;
    this.countTrees(density);
    const at = (pick & 63) * 3, slots = this.firstTree.length, individuals = pick >> 13 || 1; let sum = 0;
    for (let ring = Math.min(RINGS - 1, ringOf(cells - 1)); ring >= 0; ring--) for (let s = 0; s < 3; s++) if (pick & (64 << s)) sum += this.mostTrees[ring * slots + at + s];
    const share = sum / individuals;
    return Math.min(sum, Math.ceil(share + 4 * Math.sqrt(share))) + 16;
  }

  // prefix() measures travel along the planet. A camera kilometres above
  // that footprint can still select every near plant. Bound the very same
  // roots that placement computes, projected on the published field's up
  // axis, so hills higher than the ground directly below the ship count.
  abovePlantRange(cells,camera,range) {
    if (!cells) return true;
    const axis=this.ceilingAxis??=new THREE.Vector3();
    const heights=this.ceilings??=[];
    if (this.ceilingRevision!==this.revision || this.ceilingSoil!==this.soilRevision) {
      this.ceilingRevision=this.revision;
      this.ceilingSoil=this.soilRevision;
      axis.copy(this.origin).normalize();
      heights.length=0;
    }
    const altitude=dir.copy(camera).sub(this.origin).dot(axis);
    // Keep an extra cell for float error and early preparation on descent.
    if (altitude<=range+this.size) return false;
    // Grass interpolates a 7x7 soil grid regardless of instance count.
    const d=this.data, lanes=this.wood || this.shrub ? this.stride**2 : (GRASS_GRID+1)**2;
    const project=j=>axis.x*d[j]+axis.y*d[j+1]+axis.z*d[j+2];
    let top=heights.at(-1)??-Infinity;
    for (let i=heights.length;i<cells;i++) {
      const j=i*CELL_FLOATS, x=project(j+4), y=project(j+8);
      // A bilinear patch attains its maximum at one of the four corners.
      let lift=0;
      if (i<this.contact[0]) {
        const at=1+i*lanes;
        for (let k=at;k<at+lanes;k++) lift=Math.max(lift,Math.abs(this.contact[k]));
      }
      top=Math.max(top,project(j)+Math.max(0,x,y,x+y+project(j+12))+lift);
      heights.push(top);
    }
    return altitude>heights[cells-1]+range+this.size;
  }

  // A high summit can lift the ceiling of a whole prefix even when its
  // trees are far to one side of the flight path. Only the near meshes
  // need this second test. All ages and species share one incremental
  // lower bound. Reusing a longer prefix can only admit extra draws.
  outsideNearTrees(cells,camera,range) {
    const eye = this.boundEye ??= new THREE.Vector3();
    if (this.boundRevision !== this.revision || this.boundSoil !== this.soilRevision || !eye.equals(camera)) {
      eye.copy(camera);
      this.boundRevision = this.revision;
      this.boundSoil = this.soilRevision;
      this.boundCount = 0;
      this.closestSq = Infinity;
    }
    const margin = this.size;
    if (this.closestSq <= margin*margin) return false;
    const d = this.data, lanes = this.stride**2;
    dir.copy(eye).sub(this.origin);
    for (let c = this.boundCount; c < cells; c++) {
      const base = c*CELL_FLOATS;
      let lift = 0;
      if (c < this.contact[0]) {
        const at = 1+c*lanes;
        for (let k = 0; k < lanes; k++) lift = Math.max(lift,Math.abs(this.contact[at+k]));
      }
      // A bilinear root is a convex combination of the four corners.
      // Expand each axis by the full terrain correction in either direction.
      let squared = 0;
      for (let k = 0; k < 3; k++) {
        const j = base+k, x = d[j+4], y = d[j+8], xy = x+y+d[j+12];
        const e = dir.getComponent(k)-d[j];
        const delta = Math.max(0,Math.min(0,x,y,xy)-lift-e,e-Math.max(0,x,y,xy)-lift);
        squared += delta*delta;
      }
      this.closestSq = Math.min(this.closestSq,squared);
      if (this.closestSq <= margin*margin) return false;
    }
    this.boundCount = Math.max(cells,this.boundCount);
    return this.closestSq > (range+margin)**2;
  }

  // Project a sphere around the eye onto the planet. From distance d
  // its tangent cone has sin(angle)=range/d. Using tan(angle) bounds
  // the surface chord even below the datum. prefix adds cell padding
  // and any drift from the last published (possibly predicted) anchor.
  shadowPrefix(camera,range) {
    const tangentSq=camera.lengthSq()-range*range;
    const chord=tangentSq>0 ? this.planet.R*range/Math.sqrt(tangentSq) : Infinity;
    const cells=this.prefix(chord,camera);
    return this.abovePlantRange(cells,camera,range) ? 0 : cells;
  }

  // How many shrubs of one kind (scrub-country.js) the first so many cells hold
  scrubRoom(kind,cells) {
    const known=this.scrubCounts??={revision:-1,by:new Map()};
    if (known.revision!==this.revision) { known.revision=this.revision; known.by.clear(); }
    let sum=known.by.get(cells);
    if (!sum) {
      known.by.set(cells,sum=new Uint32Array(8));
      for (let c=0;c<cells;c++) {
        const cell=this.cells[c];
        if (!cell.kinds) { cell.kinds=new Uint8Array(8); for (const foot of cell.contact) if (foot>=DROWNED/2) cell.kinds[scrubKindOf(foot)]++; }
        for (let k=0;k<8;k++) sum[k]+=cell.kinds[k];
      }
    }
    return sum[kind];
  }

  // How many cells prefix() can come to for this range, once the field is planted.
  most(range) {
    const margin=this.margin ?? (this.wood ? 280 : this.shrub ? 90 : 18);
    const r=Math.min(range+this.size*2+margin,this.radius+2*margin+this.size);
    // (the cells of a cube's faces are as small as 0.7 of their size)
    return Math.ceil(1.46*Math.PI*(r/this.size)**2);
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
    if (!upper) return result;
    const words=this.words?.buffer===this.data.buffer ? this.words : this.words=new Uint32Array(this.data.buffer);
    for (let c=0;c<upper;c++) {
      const base=c*CELL_FLOATS, d=this.data;
      if (Math.hypot(d[base]-point.x,d[base+1]-point.y,d[base+2]-point.z)>radius+2*this.size) continue;
      for (let lane=0;lane<laneCount;lane++) {
        const seed=plantSeed(this.cells[c].seed,lane,kind);
        const sample=k=>randomLane(seed,k);
        const grove=!this.wood || kind!==1 || groveBit(words,base,lane);
        if (sample(0)>=Math.fround((kind===0 ? cellDensity(d[base+7]) : d[base+(kind===1 ? grove ? 15 : 20 : 11)])*density)) continue;
        const s=Math.fround((lane%stride+sample(1))/stride), t=Math.fround((Math.floor(lane/stride)+sample(2))/stride);
        const root=new THREE.Vector3();
        for (let k=0;k<3;k++) {
          const a=base+k;
          root.setComponent(k,Math.fround(Math.fround(Math.fround(d[a]+Math.fround(d[a+4]*s))
            +Math.fround(d[a+8]*t))+Math.fround(d[a+12]*Math.fround(s*t))));
        }
        const up=new THREE.Vector3().fromArray(d,base+16); let offset=0;
        if (c<(this.contact?.[0]||0)) {
          const eye=soilPoint.copy(this.camera).sub(this.origin);
          offset=groundOffset(this,c,lane,s,t,root.distanceTo(eye));
          if (kind!==0 && offset<DROWNED/2) continue;
          root.addScaledVector(up,offset);
        }
        if (root.distanceToSquared(point)>radius*radius) continue;
        const variation=sample(3);
        const sort=kind===1 ? treeKind(d,base,this.cells[c].seed,lane,stride,grove,seed) : 0;
        const crowd=kind===1 ? crowdAt(words,base,lane,stride,coverIn(d[base+19])) : 0;
        const form=kind===1 ? treeForm(sort,crowd,sample,statureIn(d[base+19])) : null;
        const scale=form ? form.width : kind===2 ? scrubSize(scrubKindOf(offset),variation,scrubDeep(offset)) : 0.78+0.14*variation;
        // no grass stands in running water
        if (kind===0 && (d[base+11]*(1-s)+d[base+15]*s)*(1-t)+(d[base+19]*(1-s)+d[base+23]*s)*t<0) continue;
        const sward=kind===0 ? swardScale(d,base,s,t,sample(10)) : null;
        const width=kind===0 ? scale*sward.width : scale;
        if (excludedRoot(this.boxData,this.boxCount,root,kind===1 ? scale : width*(kind===2 ? 1.1 : 0.75))) continue;
        const id=this.cells[c].seed.toString(16)+'/'+kind+'/'+lane;
        const species=kind===1 ? entryFor(this.planet.flora?.trees,sort,treeStage(treeAge(sort,this.cells[c].seed,lane,stride,seed),crowd),individualRoll(sort,sample(11),crowd)) : 0;
        const height=form ? form.height : kind===2 ? width : scale*(0.97+0.16*sample(5))*sward.height;
        const plant={id,species,scrub:kind===2 && this.shrub ? scrubKindOf(offset) : -1,root:root.add(this.origin),up,
          width,height,yaw:sample(6)*2*Math.PI,variation};
        // how the ground climbs there: what lies across the cell and up it (vegetation-cull-wgsl.js)
        if (kind===1) plant.slope=[0,1,2].map(k=>[d[base+4+k]+d[base+12+k]*t,d[base+8+k]+d[base+12+k]*s]);
        result.push(plant);
      }
    }
    return result;
  }
}
