import * as THREE from 'three';

const up = new THREE.Vector3(0,1,0);
// Outline, paint and lit windows of every ring length belong to the
// permanent shell. Joints and decks fade in over it between these two
// ranges, while they are about a pixel wide.
const FULL = 15000, END = 24000;
const pose = new THREE.Object3D();
const basis = new THREE.Matrix4();
const segment = new THREE.Line3();
const closest = new THREE.Vector3();
const { smoothstep } = THREE.MathUtils;

// Lengths of the fixed and the rotating rings, drawn from one set of
// templates. Each record holds the template, the frame of reference and
// the columns of an affine matrix in metres from the station's centre.
export class Districts {
  constructor(templates, bytes) {
    this.root = new THREE.Group();
    this.root.name = 'Tianque / ring lengths';
    this.batches = [];
    this.parts = [];
    this.near = [];
    this.last = new THREE.Vector3(Infinity,0,0);
    this.angle = 0;
    const rows = new Float32Array(bytes);
    const groups = new Map();
    for (let i=0;i<rows.length;i+=14) {
      const [type,rotor,ax,ay,az,bx,by,bz,cx,cy,cz,x,y,z] = rows.subarray(i,i+14);
      const matrix = new THREE.Matrix4().set(ax,bx,cx,x, ay,by,cy,y, az,bz,cz,z, 0,0,0,1);
      const id = type*2+rotor;
      if (!groups.has(id)) groups.set(id,{type,rotor,parts:[]});
      groups.get(id).parts.push({type,rotor,matrix});
    }
    for (const {type,rotor,parts} of groups.values()) {
      const { name, geometry, material } = templates.find(t => t.name===`District${type}_Trim`);
      const batch = new THREE.InstancedMesh(geometry,material,parts.length);
      batch.name = name+(rotor ? ' / residence' : ' / fixed');
      batch.userData.minor = true;
      batch.userData.rotor = rotor;
      batch.frustumCulled = false;
      // Repacked slots have no persistent identity for motion vectors.
      batch.instanceMatrix.setUsage(THREE.StreamDrawUsage);
      batch.count = 0;
      batch.visible = false;
      this.batches.push(batch);
      this.root.add(batch);
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      for (const part of parts) {
        this.parts.push(Object.assign(part,geometry.boundingSphere.clone().applyMatrix4(part.matrix),{batch,shape:geometry}));
      }
    }
    this.eyes = [new THREE.Vector3(),new THREE.Vector3()];
    this.lenses = [new THREE.Frustum(),new THREE.Frustum()];
  }

  update(eye,spin,zoom=1,clip=null) {
    const turn = Math.abs(spin-this.angle)*26300;
    this.angle = spin;
    for (const batch of this.batches) if (batch.userData.rotor) batch.rotation.y = spin;
    if (!clip && !this.focused && eye.distanceToSquared(this.last)<2 && turn<.01 && zoom===this.lastZoom) return;
    this.focused = !!clip;
    this.lastZoom = zoom;
    this.last.copy(eye);
    this.near.length = 0;
    this.eyes[0].copy(eye);
    this.eyes[1].copy(eye).applyAxisAngle(up,-spin);
    if (clip) {
      this.lenses[0].setFromProjectionMatrix(clip);
      this.lenses[1].setFromProjectionMatrix(basis.makeRotationY(spin).premultiply(clip));
    }
    for (const batch of this.batches) batch.count = 0;
    for (const part of this.parts) {
      const metres = this.eyes[part.rotor].distanceTo(part.center)-part.radius;
      if (metres<185) this.near.push(part);
      // A long lens resolves the joints from farther out. The contact
      // candidates always go by the distance in metres.
      const range = zoom>1 && (!clip || inLens(this.lenses[part.rotor],part)) ? metres/zoom : metres;
      if (range>=END) continue;
      const { batch } = part;
      batch.setMatrixAt(batch.count++,part.matrix);
      // GPU-only payload in the unused homogeneous row. The collision
      // matrix stays affine. Both depth passes restore w before projection.
      batch.instanceMatrix.array[batch.count*16-1] = 1-smoothstep(range,FULL,END);
    }
    for (const batch of this.batches) {
      batch.visible = batch.count>0;
      if (!batch.visible) continue;
      batch.instanceMatrix.clearUpdateRanges();
      batch.instanceMatrix.addUpdateRange(0,batch.count*16);
      batch.instanceMatrix.needsUpdate = true;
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
      if (rotor) for (const end of [segment.start,segment.end]) end.applyAxisAngle(up,-spin);
      for (const part of this.parts) {
        if (part.rotor!==rotor) continue;
        segment.closestPointToPoint(part.center,true,closest);
        if (closest.distanceTo(part.center)<=part.radius+185) this.visitPart(part,spin,visit);
      }
    }
  }

  visitPart(part,spin,visit) {
    if (part.rotor) basis.makeRotationY(spin).multiply(part.matrix);
    else basis.copy(part.matrix);
    basis.decompose(pose.position,pose.quaternion,pose.scale);
    pose.geometry = part.shape;
    visit(pose,part.rotor);
  }

  dispose() {
    for (const batch of this.batches) batch.dispose();
  }
}

// Only the four lateral planes, so that casters behind the lens stay in.
function inLens(lens,part) {
  return lens.planes.slice(0,4).every(plane => plane.distanceToPoint(part.center)>=-part.radius-185);
}
