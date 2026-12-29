import * as THREE from 'three';
import { panelMetrics } from '../geometry-clusters.js';
import { deckRanges } from './sun.js';
import { finishAssembly, stageAssembly } from './assembly.js';

const up = new THREE.Vector3(0,1,0);
// Buildings, streets and girder lines, then the second skin of broad faces.
const skin = 23, types = 43;
const perFrame = types*3;
const here = new THREE.Vector3();
const basis = new THREE.Matrix4();
const pose = new THREE.Object3D();
const segment = new THREE.Line3();
const closest = new THREE.Vector3();
const middle = new THREE.Vector3(), half = new THREE.Vector3();
const lens = new THREE.Frustum(), rotatedClip = new THREE.Matrix4();
function inLens(x,y,z,radius) {
  // Only test the four lateral planes. Retain the original shadow casters
  // outside the lens and allow a guard band at the edge for camera jitter.
  for (let i=0;i<4;i++) {
    const {normal:n,constant}=lens.planes[i];
    if (n.x*x+n.y*y+n.z*z+constant<-radius-185) return false;
  }
  return true;
}
// Neighbours in space stay neighbours in the row, along every axis.
function weave(...cell) {
  let key=0;
  for (let bit=5;bit>=0;bit--) for (const i of cell) key=key*2+(i+32>>bit&1);
  return key;
}
function withinPath(p,radius) {
  segment.closestPointToPoint(p,true,closest);
  return closest.distanceToSquared(p)<=radius*radius;
}
// First copy and number of copies of every stretch of a deck in view.
function spansInLens(ranges,eye) {
  const spans=[];
  for (const {start:from,end,box} of ranges) {
    box.getCenter(middle);
    box.getSize(half).multiplyScalar(.5);
    const guard=185+.03*middle.distanceTo(eye);
    let seen=true;
    for (let i=0;i<4 && seen;i++) {
      const {normal:n,constant}=lens.planes[i];
      seen=n.dot(middle)+constant>=-guard-Math.abs(n.x)*half.x-Math.abs(n.y)*half.y-Math.abs(n.z)*half.z;
    }
    if (!seen) continue;
    const last=spans.length-2;
    if (last>=0 && spans[last]+spans[last+1]===from) spans[last+1]=end-spans[last];
    else spans.push(from,end-from);
  }
  return spans;
}
// Bring the machinery up while individual fittings are still subpixel.
// Keep a long overlap even for a scaled-down service bay.
const full = [21800,6850,2420];
const start = [31700,11800,4800];
const horizon = 39000;
const { smoothstep } = THREE.MathUtils;
const COLUMNS = 10, STREET = 1, WIDE = 2;

// Keep the large faces of the actual decks and rail bridges from orbit
// down to docking range. The complementary index buffer adds the return
// edges and trim without overlapping any of the permanent triangles.
function splitDeck(geometry,threshold) {
  const { panels,area,top }=panelMetrics(geometry);
  const coat=geometry.attributes.aCoat;
  const indices=geometry.index.array;
  const orbital=[],local=[];
  for (let i=0;i<indices.length;i+=3) {
    // Local Y follows the mounting normal. The tapered shafts of relay
    // towers and hoists above the roofline matter even at grazing angles.
    const id=panels[i/3];
    const glass=coat.getW(indices[i])===1;
    const limit=top[id]>185 ? 1850 : glass ? 4800 : threshold;
    const target=area[id]>=limit ? orbital : local;
    target.push(indices[i],indices[i+1],indices[i+2]);
  }
  if (!orbital.length) return {local:geometry};
  const detail=new THREE.BufferGeometry();
  for (const [name,attr] of Object.entries(geometry.attributes)) detail.setAttribute(name,attr);
  detail.setIndex(local);
  // Compact the static draw. The full template has many unused vertices
  // and a sparse index range would defeat the vertex cache on every bay.
  const far=new THREE.BufferGeometry();
  const ids=[...new Set(orbital)];
  const remap=new Map(ids.map((index,i)=>[index,i]));
  far.setIndex(orbital.map(index=>remap.get(index)));
  for (const [name,attr] of Object.entries(geometry.attributes)) {
    const packed=new THREE.BufferAttribute(new attr.array.constructor(ids.length*attr.itemSize),attr.itemSize,attr.normalized);
    ids.forEach((index,i)=>packed.copyAt(i,attr,index));
    far.setAttribute(name,packed);
  }
  return {local:detail,far};
}

// The fixed and rotating frames share all template geometries.
// The catalogue is tiled in the local frame. Most of it is never touched
// during a frame and no transform has galactic coordinates.
export class Districts {
  constructor(templates, bytes) {
    if (templates) finishAssembly(this.build(templates, bytes));
  }

  static async prepare(templates, bytes) {
    const districts = new Districts();
    await stageAssembly(districts.build(templates, bytes));
    return districts;
  }

  *build(templates, bytes) {
    this.root = new THREE.Group();
    this.root.name = 'Tianque / service levels';
    this.batches = [];
    this.decks = [];
    this.contactGeometry = [];
    const mounts=Array.from({length:2*types},()=>[]);
    const deckParts=new Map();
    this.cells = [new Map(),new Map()];
    const a = new Float32Array(bytes);
    for (let i=0;i<a.length;i+=14) {
      if (i % (14 * 2048) === 0) yield;
      const type = a[i], rotor = a[i+1];
      const x=a[i+11], y=a[i+12], z=a[i+13];
      const sx=Math.hypot(a[i+2],a[i+3],a[i+4]);
      const sy=Math.hypot(a[i+5],a[i+6],a[i+7]);
      const sz=Math.hypot(a[i+8],a[i+9],a[i+10]);
      const matrix = new THREE.Matrix4().set(
        a[i+2],a[i+5],a[i+8],x, a[i+3],a[i+6],a[i+9],y, a[i+4],a[i+7],a[i+10],z, 0,0,0,1);
      const ix=Math.round(x/3000), iy=Math.round(y/3000), iz=Math.round(z/3000);
      const key=ix+iy*100+iz*10000, grid=this.cells[rotor];
      let cell=grid.get(key);
      if (!cell) grid.set(key,cell={x:ix*3000,y:iy*3000,z:iz*3000,parts:[]});
      // The guide rails of a long narrow plant are readable far beyond
      // the distance indicated by its footprint area. Keep their length.
      const scale=Math.min(1.3,Math.max(Math.sqrt(sx*sz),.68*sx,.42*sz));
      // The same anchor always gets the same lead independent of draw
      // order and speed. Adjacent spans do not dissolve as a single row.
      const lead=1+.12*THREE.MathUtils.euclideanModulo(.001793*x+.00237*y+.00491*z,1);
      // Keep neighbouring mounts together for static shadow ranges. The
      // unsorted contact catalogue and dynamic coverage order stay intact.
      mounts[rotor*types+type].push({key:weave(ix,iy,iz),matrix});
      const radius=Math.hypot(sx*510,sy*(type>=8 && type<12?1000:350),sz*(type<skin ? 230 : 255));
      cell.radius=Math.max(cell.radius||0,Math.hypot(x-cell.x,y-cell.y,z-cell.z)+radius+185);
      cell.parts.push({x,y,z,matrix,offset:rotor*perFrame+type*3,rotor,street:type>=8 && type<skin,
        scale:(type>=skin ? .8*scale : type>=8 ? Math.max(1.1,scale*1.6) : scale)*lead,
        // Hatches and pipes of the skins are half the size of a service bay's.
        fine:Math.max(.5,type>=8 && type<skin ? Math.max(1.1,scale*1.6)*lead : scale*lead)*(type<skin ? 1 : .62),
        wide:type>=skin,
        radius,
        normal:new THREE.Vector3(a[i+5],a[i+6],a[i+7]).normalize()});
    }
    for (let i=0;i<2*perFrame;i++) {
      if (i%3===0) yield;
      const src=templates.find(t=>t.name==='District'+Math.floor(i%perFrame/3)+'BMF'[i%3]);
      this.contactGeometry.push(src.geometry);
      let geometry=src.geometry;
      if (i%3===0) {
        if (!deckParts.has(src)) deckParts.set(src,splitDeck(geometry,i%perFrame<24 ? 19000 : 9400));
        const {local,far}=deckParts.get(src);
        geometry=local;
        const transforms=mounts[i/3];
        if (far && transforms.length) {
          const deck=new THREE.InstancedMesh(far,src.material,transforms.length);
          transforms.sort((a,b)=>a.key-b.key);
          transforms.forEach(({matrix},j)=>deck.setMatrixAt(j,matrix));
          deck.name=src.name+' / primary';
          deck.userData.rotor=i>=perFrame;
          deck.userData.minor=i%perFrame>=skin*3;
          deck.userData.ranges=deckRanges(deck);
          deck.frustumCulled=false;
          this.decks.push(deck);
          this.root.add(deck);
        }
      }
      const type=Math.floor(i%perFrame/3);
      const capacity=(type>=skin ? [3400,760,310] : type>=8 ? [1600,760,310] : [5200,2200,640])[i%3];
      const batch = new THREE.InstancedMesh(geometry,src.material,capacity);
      batch.name=src.name+(i>=perFrame?' / residence':' / fixed');
      // Only whole buildings fill a texel of the outer shadow map.
      batch.userData.detailLevel=type<skin && i%3===0 ? 0 : 2;
      batch.frustumCulled=false;
      // Repacked slots have no persistent identity for motion vectors.
      batch.instanceMatrix.setUsage(THREE.StreamDrawUsage);
      batch.count=0;
      batch.visible=false;
      this.batches.push(batch);
      this.root.add(batch);
    }
    this.near=[];
    this.last = new THREE.Vector3(Infinity,0,0);
    yield* this.pack();
  }

  // The frame loop walks a hundred thousand mounts. Keep what it reads of
  // them in line, one cell after the other.
  *pack() {
    const cells=this.cells.flatMap(grid=>[...grid.values()]);
    const total=cells.reduce((n,cell)=>n+cell.parts.length,0);
    this.table=new Float32Array(total*COLUMNS);
    this.placed=new Float32Array(total*16);
    this.offsets=new Uint16Array(total);
    let i=0;
    for (const cell of cells) {
      if ((i & 2047) < cell.parts.length) yield;
      cell.start=i;
      cell.reach=0;
      for (const part of cell.parts) {
        const {x,y,z,normal:n,radius,scale,fine,street,wide}=part;
        this.table.set([x,y,z,n.x,n.y,n.z,radius,scale,fine,street ? STREET : wide ? WIDE : 0],i*COLUMNS);
        part.matrix.toArray(this.placed,i*16);
        this.offsets[i++]=part.offset;
        cell.reach=Math.max(cell.reach,Math.min(horizon,start[0]*scale));
      }
      cell.end=i;
    }
  }

  update(eye,spin,zoom=1,clip=null) {
    const turn=Math.abs(spin-this.angle)*26300;
    this.angle=spin;
    for (const deck of this.decks) if (deck.userData.rotor) deck.rotation.y=spin;
    for (let i=perFrame;i<this.batches.length;i++) this.batches[i].rotation.y=spin;
    if (!clip && !this.focused && eye.distanceToSquared(this.last)<2 && turn<.01 && zoom===this.lastZoom) return;
    this.focused=!!clip;
    this.lastZoom=zoom;
    this.last.copy(eye);
    const {table,placed}=this;
    this.near.length=0;
    for (const batch of this.batches) batch.count=batch.userData.cast=0;
    for (let rotor=0;rotor<2;rotor++) {
      const p=here.copy(eye);
      if (rotor) p.applyAxisAngle(up,-spin);
      if (clip) lens.setFromProjectionMatrix(rotor ? rotatedClip.makeRotationY(spin).premultiply(clip) : clip);
      for (const deck of this.decks) if (deck.userData.rotor===!!rotor) deck.userData.spans=clip ? spansInLens(deck.userData.ranges,p) : null;
      for (const cell of this.cells[rotor].values()) {
        const distanceSq=(cell.x-p.x)**2+(cell.y-p.y)**2+(cell.z-p.z)**2;
        const extended=distanceSq>(horizon+cell.radius)**2;
        if (extended && (zoom===1 || distanceSq>(horizon*zoom+cell.radius)**2 || (clip && !inLens(cell.x,cell.y,cell.z,cell.radius)))) continue;
        if (zoom===1 && distanceSq>(cell.reach+cell.radius)**2) continue;
        for (let k=cell.start;k<cell.end;k++) {
          const t=k*COLUMNS, kind=table[t+9], street=kind===STREET;
          if (extended && !street) continue;
          const x=table[t], y=table[t+1], z=table[t+2], radius=table[t+6];
          const dx=p.x-x, dy=p.y-y, dz=p.z-z;
          const dist=Math.sqrt(dx*dx+dy*dy+dz*dz);
          if (dist<radius+185) this.near.push(cell.parts[k-cell.start]);
          // Resolve the major buildings and spans through a long lens.
          // Leave the dense service fittings and contact probes in metres.
          const metres=dist-radius;
          const range=zoom>1 && street && (!clip || inLens(x,y,z,radius)) ? metres/zoom : metres;
          if (range>=Math.min(horizon,start[0]*table[t+7])) continue;
          // On a grazing pass even the back of a small mounting plane
          // can be exposed for kilometres. Don't erase an entire row as
          // the eye crosses the tangent plane.
          const h=dx*table[t+3]+dy*table[t+4]+dz*table[t+5];
          const side=street ? 1 : smoothstep(h,-radius-1850,-radius*.63);
          if (!side) continue;
          // What the lens does not see still shades what it does. All but
          // the buildings only shade the local maps: past those, leave it out.
          const fine=table[t+8];
          const aside=clip && !inLens(x,y,z,radius);
          const first=kind===WIDE ? 0 : 1;
          for (let i=0;i<3;i++) {
            const scale=i===0 ? table[t+7] : fine;
            const end=Math.min(start[i]*scale,horizon);
            const distance=i===2 ? metres : range;
            if (distance>=end || (aside && metres>2600 && i>=first)) break;
            const batch=this.batches[this.offsets[k]+i];
            const out=batch.instanceMatrix.array, data=batch.userData;
            if (data.cast*16>=out.length) break;
            // Casters out of sight fill the row from its far end.
            data.cast++;
            const o=aside ? out.length-(data.cast-batch.count)*16 : batch.count++*16;
            for (let j=0;j<15;j++) out[o+j]=placed[k*16+j];
            // GPU-only payload in the unused homogeneous row. The collision
            // matrix stays affine. Both depth passes restore w before projection.
            out[o+15]=side*(1-smoothstep(distance,Math.min(full[i]*scale,26900),end));
          }
        }
      }
    }
    for (const b of this.batches) {
      const {cast}=b.userData, out=b.instanceMatrix.array;
      b.visible=cast>0;
      if (!b.visible) continue;
      // Close the gap: the view draws the front of the row, the sun all of it.
      if (cast>b.count) out.copyWithin(b.count*16,out.length-(cast-b.count)*16);
      b.instanceMatrix.clearUpdateRanges();
      b.instanceMatrix.addUpdateRange(0,cast*16);
      b.instanceMatrix.needsUpdate=true;
    }
  }

  // Local candidates for the sphere sweep. The orthogonal scale is kept on
  // the mesh rather than changing the ship's radius on different axes.
  contacts(visit) {
    for (const part of this.near) this.visitPart(part,this.angle,visit);
  }

  along(from,to,spin,visit) {
    for (let rotor=0;rotor<2;rotor++) {
      segment.set(from,to);
      if (rotor) {
        segment.start.applyAxisAngle(up,-spin);
        segment.end.applyAxisAngle(up,-spin);
      }
      for (const cell of this.cells[rotor].values()) {
        if (!withinPath(cell,cell.radius)) continue;
        for (const part of cell.parts) {
          if (withinPath(part,part.radius+185)) this.visitPart(part,spin,visit);
        }
      }
    }
  }
  visitPart(part,spin,visit) {
    if (part.rotor) basis.makeRotationY(spin).multiply(part.matrix);
    else basis.copy(part.matrix);
    basis.decompose(pose.position,pose.quaternion,pose.scale);
    for (let j=0;j<3;j++) {
      pose.geometry=this.contactGeometry[part.offset+j];
      visit(pose,part.rotor);
    }
  }
  dispose() {
    for (const b of this.batches) b.dispose();
    for (const deck of this.decks) deck.dispose();
  }
}
