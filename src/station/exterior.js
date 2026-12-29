// What the exteriors of the orbital ports have in common: decoding the packed
// assemblies, the light that falls on them and the repeated works that are
// packed for every view. The ports themselves are tianque.js and zhenhai.js.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { eclipseFraction } from '../astronomy.js';
import { geometryAsset, geometryPages } from '../geometry-pages.js';
import { registerRigidMesh } from '../geometry-clusters.js';
import { farLit, LIT_TWICE } from './far-lamps.js';

const X = new THREE.Vector3(1,0,0);
const tmp = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const clip = new THREE.Matrix4(), localView = new THREE.Matrix4();
const instanced = ['districts','fittings'];

class StationNormal extends THREE.BufferAttribute {
  getX(i) { return this.array[4 * i] / 1024; }
  getY(i) { return this.array[4 * i + 1] / 1024; }
  getZ(i) { return this.array[4 * i + 2] / 1024; }
}

// The panel splitter and the lamp catalogue also read the finish on the CPU.
// The fourth lane is a signed fixed-point number, not a colour.
class StationCoat extends THREE.BufferAttribute {
  constructor(array, marked) {
    super(array, 4, true);
    this.marked = marked;
  }

  getW(i) {
    const w = this.array[4 * i + 3] / 1024;
    return this.marked && w < -.5 && w > -11.1 ? w - LIT_TWICE : w;
  }
}

export function prepareStationGeometry(g, name) {
  const door = name.startsWith('Leaf'), marked = farLit.test(name);
  // Keep the four signed bytes. xyz is the chart tangent; w describes
  // the usable face width, decided before the mesh was split into pages.
  const axis = g.getAttribute('_axis');
  axis.normalized = true;
  g.setAttribute('aAxis',axis);
  g.deleteAttribute('_axis');
  // Both packers round normals to a grid of 1/1024 or coarser. Keep those
  // exact integers and use the fourth lane to distinguish the two exterior
  // finishes from the float normals of the flight deck (implicit w = 1).
  const { normal, position, _coat } = g.attributes;
  const normals = new Int16Array(normal.count * 4);
  const mark = marked ? -32767 : 0;
  for (let i = 0, j = 0; i < normal.count; i++, j += 4) {
    normals[j] = normal.getX(i) * 1024;
    normals[j + 1] = normal.getY(i) * 1024;
    normals[j + 2] = normal.getZ(i) * 1024;
    normals[j + 3] = mark;
  }
  g.setAttribute('normal', new StationNormal(normals, 4, true));
  // Refinement pages can still depend on the unmodified root.
  const paint = door ? _coat.array.slice() : _coat.array;
  if (door) {
    for (let i = 0; i < position.count; i++) {
      if (position.getZ(i) < -.54 && paint[4 * i + 3] < -21.5 * 1024) paint[4 * i + 3] = -16 * 1024;
    }
  }
  g.setAttribute('aCoat', new StationCoat(paint, marked));
  g.deleteAttribute('_coat');
}

async function decode(asset) {
  const glb = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(asset.bytes ?? asset, '');
  if (asset.report) for (const mesh of glb.scene.children) {
    const { name } = mesh;
    geometryPages.bind(mesh, asset, g => prepareStationGeometry(g, name));
  }
  return [...glb.scene.children];
}

const template = name => /^(District|Kit)/.test(name);

/** Assemblies in station metres, those that carry the outline first, then the
 * ones that come in with the approach. `minor(name)`: relief on a shell that
 * stands by itself, too small for the outer shadow map. */
export async function decodeAssemblies(files, material, title, minor = () => false) {
  const objects = (await Promise.all(files.map(decode))).flat();
  return ['Shell','Trim'].map(suffix => {
    const root = new THREE.Group();
    root.name = title+' / '+suffix;
    const templates=[];
    for (const mesh of objects) {
      const prototype=suffix==='Trim' && template(mesh.name);
      if (!prototype && (!mesh.name.endsWith(suffix) || mesh.name.startsWith('Kit'))) continue;
      // The port's rigid shells and service structures use their original
      // index buffers. Repeated templates have a separate cut.
      if (!prototype) registerRigidMesh(mesh, true);
      prepareStationGeometry(mesh.geometry, mesh.name);
      // Private rigid finishes have no CPU reader after assembly.
      // Keep position and index for contact and shadows, and leave the
      // shared district templates and refinement inputs intact.
      if (!prototype && !mesh.userData.geometryPage && !files.some(file => file.report)) {
        const { normal, uv, aAxis, aCoat } = mesh.geometry.attributes;
        for (const stream of [normal, uv, aAxis, aCoat]) {
          if (stream && !stream.isInterleavedBufferAttribute) stream.dropAfterUpload = true;
        }
      }
      mesh.material.dispose();
      mesh.material = material;
      if (prototype) templates.push(mesh);
      else {
        mesh.userData.minor=minor(mesh.name);
        root.add(mesh);
      }
    }
    return {root, templates, lookup:id=>root.getObjectByName(id+'_'+suffix)};
  });
}

// Both ports orbit the same star and build from one catalogue of bays and
// small works. Hold its geometry once, for as long as either port stands.
let catalogue = null, holders = 0;
export async function stationCatalogue(material) {
  holders++;
  material.addEventListener('dispose',()=>{ if (!--holders) catalogue=null; });
  catalogue ??= (async () => {
    const files = await Promise.all(['districts','kit'].map(name => geometryAsset('/assets/station/'+name+'.glb')));
    const meshes = (await Promise.all(files.map(decode))).flat();
    for (const mesh of meshes) prepareStationGeometry(mesh.geometry, mesh.name);
    return meshes;
  })().catch(error => { catalogue=null; throw error; });
  return (await catalogue).map(({name,geometry}) => Object.assign(new THREE.Mesh(geometry,material),{name}));
}

/** Sun, planet and clock for the finish of a port. */
export function lightExterior(port, stars) {
  const u = port.material.uniforms;
  u.up.value.copy(X).applyQuaternion(port.planet.frameOrientation);
  u.warning.value=port.warning || 0;
  u.sun.value.setScalar(0);
  u.flux.value.setScalar(0);
  // The binary is a close pair. Weight the common penumbra direction by
  // true stellar flux and test each source separately against the limb.
  let total = 0;
  for (const star of stars) {
    const d = tmp.copy(star.positionUniv).sub(port.posUniv);
    const power = star.spec.luminositySolar / d.lengthSq();
    const light = eclipseFraction(port.posUniv,star.positionUniv,star.spec.radiusRender,port.blockers);
    u.sun.value.addScaledVector(d.normalize(),power);
    const {r,g,b} = star.light.color;
    u.flux.value.addScaledVector(tmp.set(r,g,b),power*light);
    total += power;
  }
  u.sun.value.normalize();
  u.gateLight.value.copy(u.sun.value).applyQuaternion(inverse.copy(port.group.quaternion).invert());
  u.toHall.value.makeRotationFromQuaternion(inverse);
  u.flux.value.multiplyScalar(1.42 / Math.max(1e-30,total));
  // Sunlit ocean and cloud below fill the shadows; the night side does not.
  u.bounce.value = THREE.MathUtils.smoothstep(u.up.value.dot(u.sun.value),-.85,.46)*.84+.16;
  u.bounce.value *= port.shine ?? 1;
  u.phase.value = (port.seconds%2)*Math.PI;
}

/** Whether any of a sphere round the port can be in the picture. */
export function inPicture(centre, camera, radius) {
  tmp.copy(centre).sub(camera.position).applyQuaternion(inverse.copy(camera.quaternion).invert());
  const m=camera.projectionMatrix.elements;
  return tmp.z<radius && Math.abs(tmp.x*m[0]+tmp.z*m[8])+tmp.z<=radius*Math.hypot(m[0],1)
    && Math.abs(tmp.y*m[5]+tmp.z*m[9])+tmp.z<=radius*Math.hypot(m[5],1);
}

/** Pack the bays and small works that this view needs. */
export function placeWorks(port, visible, camPos, camera, spin, zoom) {
  if (!port.districts) return;
  for (const key of instanced) port[key].root.visible=visible;
  if (!visible) return;
  if (camera) {
    localView.makeRotationFromQuaternion(port.group.quaternion).setPosition(tmp.copy(port.group.position).sub(camera.position));
    clip.makeRotationFromQuaternion(inverse.copy(camera.quaternion).invert())
      .multiply(localView).premultiply(camera.projectionMatrix);
  }
  port.localPoint(camPos,tmp);
  // Paused, or framing a still: what was packed last still holds.
  const held=port.packed;
  if (camera && held && held.spin===spin && held.zoom===zoom && held.eye.equals(tmp) && held.clip.equals(clip)) return;
  for (const key of instanced) port[key].update(tmp,spin,zoom,camera && clip);
  port.packed=camera && {spin,zoom,eye:tmp.clone(),clip:clip.clone()};
}

/** Put the instanced layers of a port under its group, hidden until placed. */
export function addWorks(port, districts, fittings, finish) {
  Object.assign(port,{districts,fittings});
  for (const layer of [districts,fittings]) {
    layer.root.visible=false;
    for (const mesh of layer.root.children) mesh.renderOrder=1;
    port.group.add(layer.root);
    finish.addEventListener('dispose',()=>layer.dispose());
  }
}

export function hideWorks(port) {
  for (const key of instanced) if (port[key]) port[key].root.visible=false;
}
