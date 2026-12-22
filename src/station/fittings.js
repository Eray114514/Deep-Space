import * as THREE from 'three';

const up = new THREE.Vector3(0,1,0);
const CELL = 2400;
const levels = ['Body','Trim','Fine'];
// Most instances one view has needed, with room to spare.
const slots = [2600,1500,260];
const pose = new THREE.Object3D();
const basis = new THREE.Matrix4();
const segment = new THREE.Line3();
const closest = new THREE.Vector3();
const middle = new THREE.Vector3(), half = new THREE.Vector3();

// Bodies carry from ten kilometres or more, by the size of the part. What
// breaks them up joins within a few kilometres, handrails within one.
function ranges(across,height) {
  const size = Math.sqrt(Math.max(across,6)*Math.max(height,8));
  return [Math.min(30000,1500+520*size),Math.min(9000,1400+130*size),Math.min(2600,700+40*size)];
}

// The small works on every hull: some eighty parts, set down three hundred
// thousand times. Each frame packs the ones in reach into one batch per part
// and layer. The spare row of a matrix carries what tells copies apart:
// shade, a chart offset, baked work light and coverage.
export class Fittings {
  constructor(templates, bytes, spans) {
    this.root = new THREE.Group();
    this.root.name = 'Tianque / fittings';
    this.slots = slots;
    this.batches = [];
    this.near = [];
    this.angle = 0;
    this.kinds = [];
    this.eyes = [new THREE.Vector3(),new THREE.Vector3()];
    this.lenses = [new THREE.Frustum(),new THREE.Frustum()];
    this.spread(bytes,spans);
    const used = new Uint32Array(256);
    for (const kind of this.kind) used[kind]++;
    for (const [k,count] of used.entries()) if (count) this.stock(k,count,templates);
    this.sort();
  }

  // One matrix per part. A ring length lends its parts to all its copies.
  spread(bytes,spans) {
    const n = new Uint32Array(bytes,0,1)[0];
    const place = new Float32Array(bytes,4,n*3), turn = new Int16Array(bytes,4+n*12,n*4), look = new Uint8Array(bytes,4+n*20,n*4);
    const copies = [];
    for (const {type,rotor,matrix} of spans) (copies[type+2] ??= []).push({rotor,matrix});
    const fixed = [[{rotor:0,matrix:basis.clone().identity()}],[{rotor:1,matrix:new THREE.Matrix4()}]];
    const frames = i => fixed[look[i*4+1]] ?? copies[look[i*4+1]] ?? [];
    let total = 0;
    for (let i=0;i<n;i++) total += frames(i).length;
    this.matrices = new Float32Array(total*16);
    this.kind = new Uint8Array(total);
    this.rotor = new Uint8Array(total);
    const m = this.matrices, local = new Float32Array(9);
    let t = 0;
    for (let i=0;i<n;i++) {
      const x=turn[i*4]/32767, y=turn[i*4+1]/32767, z=turn[i*4+2]/32767, w=turn[i*4+3]/32767;
      local.set([1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y), 2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x), 2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)]);
      const shade = look[i*4+2]/100;
      for (const {rotor,matrix:{elements:e}} of frames(i)) {
        for (let c=0;c<3;c++) for (let r=0;r<3;r++) {
          m[t+c*4+r] = e[r]*local[c*3]+e[r+4]*local[c*3+1]+e[r+8]*local[c*3+2];
        }
        for (let r=0;r<3;r++) m[t+12+r] = e[r]*place[i*3]+e[r+4]*place[i*3+1]+e[r+8]*place[i*3+2]+e[r+12];
        m[t+3] = shade-1;
        m[t+7] = ((i*.618034+t*.0221)%.98)+.01;
        m[t+11] = look[i*4+3]/50;
        m[t+15] = 1;
        this.kind[t/16] = look[i*4];
        this.rotor[t/16] = rotor;
        t += 16;
      }
    }
  }

  stock(k,count,templates) {
    const meshes = levels.map(level => templates.find(t => t.name===`Kit${k}_${level}`));
    const box = new THREE.Box3();
    for (const mesh of meshes) if (mesh) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox);
    }
    box.getSize(half).multiplyScalar(.5);
    box.getCenter(middle);
    // Wall parts are drawn facing +Z, all others facing +Y.
    const axis = box.min.z>-1.2 ? 2 : 1;
    const height = box.max.getComponent(axis), across = 2*Math.min(half.x,half.getComponent(3-axis));
    const far = ranges(across,height);
    const batches = meshes.map((mesh,level) => {
      if (!mesh || !count) return null;
      const batch = new THREE.InstancedMesh(mesh.geometry,mesh.material,Math.min(count,slots[level]));
      batch.name = mesh.name;
      batch.userData.minor = true;
      batch.userData.level = level;
      batch.userData.cast = 0;
      batch.frustumCulled = false;
      batch.instanceMatrix.setUsage(THREE.StreamDrawUsage);
      batch.count = 0;
      batch.visible = false;
      this.batches.push(batch);
      this.root.add(batch);
      return batch;
    });
    const shown = far.filter((end,level) => batches[level]);
    this.kinds[k] = {
      batches, far, height, axis:axis*4,
      radius:middle.length()+half.length(), reach:Math.max(0,...shown)+half.length(),
      // Hidden behind its own hull from below, unless it towers over the edge.
      slope:height>.8*across ? .64 : .06,
      shape:meshes[0]?.geometry,
    };
  }

  sort() {
    const { matrices:m, kind, rotor } = this;
    const total = kind.length, index = new Map(), cell = new Uint32Array(total);
    this.cells = [];
    for (let i=0;i<total;i++) {
      const [x,y,z] = [12,13,14].map(j => Math.floor(m[i*16+j]/CELL));
      const key = `${rotor[i]} ${x} ${y} ${z}`;
      let id = index.get(key);
      if (id===undefined) {
        id = this.cells.push({rotor:rotor[i],count:0,radius:0,reach:0,
          center:new THREE.Vector3(x+.5,y+.5,z+.5).multiplyScalar(CELL)})-1;
        index.set(key,id);
      }
      cell[i] = id;
      this.cells[id].count++;
    }
    let start = 0;
    for (const c of this.cells) {
      c.start = c.end = start;
      start += c.count;
    }
    const sorted = new Float32Array(m.length), kinds = new Uint8Array(total);
    for (let i=0;i<total;i++) {
      const c = this.cells[cell[i]], k = this.kinds[kind[i]], slot = c.end++;
      sorted.set(m.subarray(i*16,i*16+16),slot*16);
      kinds[slot] = kind[i];
      const d = Math.hypot(m[i*16+12]-c.center.x,m[i*16+13]-c.center.y,m[i*16+14]-c.center.z);
      c.radius = Math.max(c.radius,d+k.radius);
      c.reach = Math.max(c.reach,k.reach);
    }
    this.matrices = sorted;
    this.kind = kinds;
    this.rotor = null;
  }

  update(eye,spin,zoom=1,clip=null) {
    this.angle = spin;
    this.eyes[0].copy(eye);
    this.eyes[1].copy(eye).applyAxisAngle(up,-spin);
    if (clip) {
      this.lenses[0].setFromProjectionMatrix(clip);
      this.lenses[1].setFromProjectionMatrix(basis.makeRotationY(spin).premultiply(clip));
    }
    for (const batch of this.batches) batch.count = 0;
    this.near.length = 0;
    const far = [];
    for (const cell of this.cells) {
      const metres = this.eyes[cell.rotor].distanceTo(cell.center)-cell.radius;
      if (metres>=cell.reach*zoom) continue;
      if (metres<185) this.near.push(cell);
      // Everything close by may throw a shadow into the picture.
      if (metres<1400) this.pack(cell,1);
      else if (!clip || inLens(this.lenses[cell.rotor],cell)) far.push(cell);
    }
    for (const batch of this.batches) batch.userData.cast = batch.count;
    far.sort((a,b) => this.eyes[a.rotor].distanceToSquared(a.center)-this.eyes[b.rotor].distanceToSquared(b.center));
    for (const cell of far) this.pack(cell,zoom);
    for (const batch of this.batches) {
      batch.visible = batch.count>0;
      if (!batch.visible) continue;
      batch.instanceMatrix.clearUpdateRanges();
      batch.instanceMatrix.addUpdateRange(0,batch.count*16);
      batch.instanceMatrix.needsUpdate = true;
    }
  }

  pack({start,end,rotor},zoom) {
    const m = this.matrices, {x,y,z} = this.eyes[rotor];
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    for (let i=start;i<end;i++) {
      const t = i*16, kind = this.kinds[this.kind[i]];
      const dx = x-m[t+12], dy = y-m[t+13], dz = z-m[t+14];
      const d2 = dx*dx+dy*dy+dz*dz;
      if (d2>(kind.reach*zoom)**2) continue;
      const a = t+kind.axis, facing = dx*m[a]+dy*m[a+1]+dz*m[a+2];
      if (facing<0 && facing*facing>kind.slope*d2 && d2>90000) continue;
      const range = Math.sqrt(d2)/zoom;
      for (let level=0;level<3;level++) {
        const batch = kind.batches[level];
        if (!batch) continue;
        const fade = (kind.far[level]-range)/(kind.far[level]*.34);
        if (fade<=0) break;
        if (batch.count>=batch.instanceMatrix.count) continue;
        const out = batch.instanceMatrix.array, o = batch.count++*16;
        for (let j=0;j<15;j++) out[o+j] = m[t+j];
        if (rotor) for (let j=0;j<16;j+=4) {
          out[o+j] = c*m[t+j]+s*m[t+j+2];
          out[o+j+2] = c*m[t+j+2]-s*m[t+j];
        }
        out[o+15] = fade>=1 ? 1 : fade*fade*(3-2*fade);
      }
    }
  }

  // Bodies near the ship, for the sphere sweep.
  contacts(visit) {
    for (const cell of this.near) {
      const {x,y,z} = this.eyes[cell.rotor];
      for (let i=cell.start;i<cell.end;i++) {
        const t = i*16, kind = this.kinds[this.kind[i]], m = this.matrices;
        if (!kind.shape || (x-m[t+12])**2+(y-m[t+13])**2+(z-m[t+14])**2>(kind.radius+185)**2) continue;
        this.visitPart(t,kind,cell.rotor,this.angle,visit);
      }
    }
  }

  // The long probe of the pulse drive already keeps farther off a hull than
  // the low works stand. Only masts, booms and tall houses reach past that.
  along(from,to,spin,visit) {
    for (let rotor=0;rotor<2;rotor++) {
      segment.set(from,to);
      if (rotor) for (const end of [segment.start,segment.end]) end.applyAxisAngle(up,-spin);
      for (const cell of this.cells) {
        if (cell.rotor!==rotor || segment.closestPointToPoint(cell.center,true,closest).distanceTo(cell.center)>cell.radius+185) continue;
        for (let i=cell.start;i<cell.end;i++) {
          const kind = this.kinds[this.kind[i]];
          if (!kind.shape || kind.height<45) continue;
          middle.fromArray(this.matrices,i*16+12);
          if (segment.closestPointToPoint(middle,true,closest).distanceTo(middle)<=kind.radius+185) this.visitPart(i*16,kind,rotor,spin,visit);
        }
      }
    }
  }

  visitPart(t,kind,rotor,spin,visit) {
    basis.fromArray(this.matrices,t);
    const e = basis.elements;
    e[3] = e[7] = e[11] = 0;
    e[15] = 1;
    if (rotor) basis.premultiply(turned.makeRotationY(spin));
    basis.decompose(pose.position,pose.quaternion,pose.scale);
    pose.geometry = kind.shape;
    visit(pose,rotor);
  }

  dispose() {
    for (const batch of this.batches) batch.dispose();
  }
}

const turned = new THREE.Matrix4();

// Only the four lateral planes, with a border for a turning view.
function inLens(lens,cell) {
  for (let i=0;i<4;i++) if (lens.planes[i].distanceToPoint(cell.center)<-cell.radius-240) return false;
  return true;
}
