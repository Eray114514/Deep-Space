// Flight contact uses the same exterior triangles as the visible port.
// Groups of neighbouring panels share a box. The boxes of a port are made a
// little at a time while a craft is still some way off (readyContacts); a part
// that is met before its turn makes its own on the spot.
import * as THREE from 'three';
import { contactGeometry } from '../geometry-pages.js';
import { stoppingDistance } from '../flight-drive.js';
import { HALCYON, CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../halcyon/ship/ships/halcyon.js';

const chunks = new WeakMap();
const stride = 48 * 3;
const vertex = new THREE.Vector3();
const triangle = new THREE.Triangle();
const sweep = new THREE.Box3();
const from = new THREE.Vector3();
const delta = new THREE.Vector3();
const at = new THREE.Vector3();
const near = new THREE.Vector3();
const push = new THREE.Vector3();
const impact = new THREE.Vector3();
const oldEye = new THREE.Vector3();
const newEye = new THREE.Vector3();
const mount = new THREE.Vector3();
const local = new THREE.Quaternion();
const inverse = new THREE.Quaternion();
const spin = new THREE.Quaternion();
const up = new THREE.Vector3(0,1,0);

function panelBoxes(geometry, until = Infinity) {
  let boxes = chunks.get(geometry);
  if (!boxes) chunks.set(geometry,boxes=[]);
  const indices = geometry.index.array;
  const pos = geometry.attributes.position;
  for (let i=boxes.length*stride;i<indices.length;i+=stride) {
    if (until<Infinity && !(boxes.length&15) && performance.now()>until) return null;
    const box = new THREE.Box3();
    const end = Math.min(indices.length,i+stride);
    for (let j=i;j<end;j++) box.expandByPoint(vertex.fromBufferAttribute(pos,indices[j]));
    boxes.push(box);
  }
  return boxes;
}

/** Make the boxes of a port's parts, for `ms` at a time. True when all of them are there. */
export function readyContacts(port, ms) {
  if (!port.structure || !port.services || !port.districts || !port.fittings) return false;
  const until = performance.now()+ms;
  const ready = (g) => {
    if (!g?.index) return true;
    if (!g.boundingBox) g.computeBoundingBox();
    return !!panelBoxes(g,until);
  };
  return [port.structure,port.services].every(layer => layer.root.children.every(obj => !obj.isMesh || ready(contactGeometry(obj))))
    && port.districts.contactGeometry.every(ready)
    && port.fittings.kinds.every(kind => ready(kind.shape));
}

// Advance by the distance to the triangle's supporting plane at its nearest
// point. This handles faces, edges and corners even for a long frame step.
function sweepTriangle(radius, hit, rotation) {
  let t = 0;
  for (let i=0;i<8;i++) {
    at.copy(from).addScaledVector(delta,t);
    triangle.closestPointToPoint(at,near);
    const length = push.subVectors(at,near).length();
    if (length<1e-7) triangle.getNormal(push);
    else push.multiplyScalar(1/length);
    const closing = -delta.dot(push);
    const gap = length-radius;
    if (gap<.01) {
      if (hit.fold) {
        if (closing>0) hit.fraction=Math.min(hit.fraction,t);
        return;
      }
      // Include any motion of the platform after impact. A receding surface
      // must not arrest the craft as it accelerates away.
      const distance = closing*(1-t)-gap;
      if (distance>hit.distance) {
        hit.distance = distance;
        impact.copy(push).applyQuaternion(rotation);
      }
      return;
    }
    if (closing<=0) return;
    t += gap/closing;
    if (t>hit.fraction) return;
  }
  // Conservatively stop at the lower bound in a grazing edge case.
  if (hit.fold) hit.fraction=Math.min(hit.fraction,t);
}

const query=new THREE.Box3();
const expanded=new THREE.Box3();
const ray=new THREE.Ray();
function sweepAssembly(obj, offset, radius, angle, step, hit, scale=null) {
  const g = contactGeometry(obj);
  if (angle == null) local.copy(obj.quaternion);
  else local.setFromAxisAngle(up,angle);
  inverse.copy(local).invert();
  from.copy(oldEye).add(offset);
  // In the moving mesh frame even a hovering craft has relative velocity.
  if (step) from.applyQuaternion(spin.setFromAxisAngle(up,step));
  from.sub(obj.position).applyQuaternion(inverse);
  delta.copy(newEye).add(offset).sub(obj.position).applyQuaternion(inverse);
  sweep.makeEmpty().expandByPoint(from).expandByPoint(delta).expandByScalar(radius);
  if (!g.boundingBox) g.computeBoundingBox();
  query.copy(sweep);
  if (scale) {
    query.min.divide(scale);
    query.max.divide(scale);
  }
  if (!query.intersectsBox(g.boundingBox)) return;
  delta.sub(from);
  if (hit.fold) {
    ray.origin.copy(from);
    ray.direction.copy(delta);
    if (scale) {
      ray.origin.divide(scale);
      ray.direction.divide(scale);
    }
    ray.direction.normalize();
  }
  const boxes = panelBoxes(g);
  const indices = g.index.array;
  for (let i=0;i<boxes.length;i++) {
    if (!query.intersectsBox(boxes[i])) continue;
    if (hit.fold && !ray.intersectsBox(expanded.copy(boxes[i]).expandByScalar(
      scale ? radius/Math.min(scale.x,scale.y,scale.z) : radius))) continue;
    const end = Math.min(indices.length,(i+1)*stride);
    for (let j=i*stride;j<end;j+=3) {
      triangle.setFromAttributeAndIndices(g.attributes.position,indices[j],indices[j+1],indices[j+2]);
      if (scale) {
        triangle.a.multiply(scale);
        triangle.b.multiply(scale);
        triangle.c.multiply(scale);
      }
      if (sweep.intersectsTriangle(triangle)) sweepTriangle(radius,hit,local);
    }
  }
}

const camera = new THREE.Vector3();
const hit = { distance: 0, fraction: 1, fold: false };
const fold = { fraction: 1, fold: true };
const relative = new THREE.Vector3();
const endpoint = new THREE.Vector3();
// Radius that encloses a port's solid parts when it does not state its own
// `reach`: Tianque's rim and piers, with a guard band.
const REACH = 54000;

// The bounding sphere only rejects distant queries. Sweep the entire
// forward corridor against both meshes and the physical district catalogue,
// independently of the visible LODs, even for jumps spanning the whole port.
export function portPulseRange(port,nav,direction,distance,cockpit,mode = 'plan') {
  const planning = mode === 'plan';
  const hullOnly = mode === 'forecast';
  if (!port || distance<=0) return distance;
  // Include runout in the query, even if a wall is just past the requested
  // endpoint. The actual displacement must never exceed the paid distance.
  const closing = Math.max(0, nav.vel.dot(direction));
  const reserve = planning ? 115 + closing + stoppingDistance(closing) : 12;
  const probe=distance+reserve;
  const reach=port.reach ?? REACH;
  relative.subVectors(port.posUniv,nav.pos);
  const along=relative.dot(direction);
  if (relative.addScaledVector(direction,-THREE.MathUtils.clamp(along,0,probe)).lengthSq()>reach**2) return distance;
  if (!port.structure || !port.services) {
    // A cold interplanetary arrival can outrun the asset fetch.
    const lateral=relative.subVectors(port.posUniv,nav.pos).addScaledVector(direction,-along).lengthSq();
    return THREE.MathUtils.clamp(along-Math.sqrt(Math.max(0,reach**2-lateral)),0,distance);
  }
  port.localPoint(nav.pos,oldEye);
  port.localPoint(endpoint.copy(nav.pos).addScaledVector(direction,probe),newEye);
  offsetMount(port,nav,cockpit);
  fold.fraction=1;
  const inspect=(obj,rate,scale=null)=>{
    const angle=rate && !scale ? port.seconds*rate : null;
    const step=planning ? 0 : rate*port.elapsed;
    sweepAssembly(obj,mount,cockpit ? 25 : 30,angle,step,fold,scale);
    if (!cockpit && !hullOnly) sweepAssembly(obj,camera,5,angle,step,fold,scale);
  };
  for (const layer of [port.structure,port.services]) {
    for (const obj of layer.root.children) {
      inspect(obj,turnRate(port,layer,obj));
    }
  }
  for (const layer of [port.districts,port.fittings]) {
    layer?.along(oldEye,newEye,port.seconds*port.spinRate,(obj,rotor)=>inspect(obj,rotor ? port.spinRate : 0,obj.scale));
  }
  if (fold.fraction===1) return distance;
  return Math.max(0,probe*fold.fraction-reserve);
}

// A port without a rotating ring or a shuttle simply omits those members.
function turnRate(port,layer,obj) {
  return obj===layer.rotor ? port.spinRate || 0 : obj===layer.shuttle ? port.railRate || 0 : 0;
}

function offsetMount(port,nav,cockpit) {
  const d=HALCYON.dims;
  if (cockpit) mount.set(0,-d.eyeY,-d.eyeZ);
  else mount.set(0,-CHASE_MOUNT_Y,-CHASE_MOUNT_Z);
  mount.applyQuaternion(nav.quat).applyQuaternion(inverse.copy(port.group.quaternion).invert());
}

export function guardExterior(port, previous, nav, cockpit) {
  if (!port.structure || !port.services || !port.group.visible) return false;
  // Contact itself needs no guard band.
  const reach=(port.reach ?? REACH)-1000;
  if (port.posUniv.distanceToSquared(nav.pos)>reach**2
    && port.posUniv.distanceToSquared(previous)>reach**2) return false;
  port.localPoint(previous,oldEye);
  port.localPoint(nav.pos,newEye);
  offsetMount(port,nav,cockpit);
  hit.distance = 0;
  for (const layer of [port.structure,port.services]) {
    for (const obj of layer.root.children) {
      const rate = turnRate(port,layer,obj);
      const angle = rate ? port.seconds*rate : null;
      const step = rate*port.elapsed;
      // The chase ship banks and slides relative to its neutral mount.
      sweepAssembly(obj,mount,cockpit ? 22 : 26,angle,step,hit);
      if (!cockpit) sweepAssembly(obj,camera,3,angle,step,hit);
    }
  }
  for (const layer of [port.districts,port.fittings]) layer?.contacts((obj,turning)=>{
    const step=turning ? port.spinRate*port.elapsed : 0;
    sweepAssembly(obj,mount,cockpit?22:26,null,step,hit,obj.scale);
    if (!cockpit) sweepAssembly(obj,camera,3,null,step,hit,obj.scale);
  });
  if (!hit.distance) return false;
  impact.applyQuaternion(port.group.quaternion);
  nav.pos.addScaledVector(impact,hit.distance+.025);
  const approach = -nav.vel.dot(impact);
  // A central hit on the seam between two door leaves must not kick the
  // player sideways because the first surface was a handle or a rivet.
  if (approach>.99*nav.vel.length()) nav.vel.setScalar(0);
  else if (approach>0) nav.vel.addScaledVector(impact,approach);
  return true;
}
