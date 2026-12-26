import * as THREE from 'three';
import { eclipseFraction, TIME_SCALE } from '../astronomy.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { stationFinish, trimFinish } from './finish.js';
import { loadEnvelope } from './envelope.js';
import { geometryAsset, geometryPages } from '../geometry-pages.js';
import { registerRigidMesh } from '../geometry-clusters.js';
import { binaryAsset, releaseTable } from '../binary-asset.js';
import { A01, B01, OrbitalPort } from './port.js';
import { PortSun, ShellSun } from './sun.js';
import { guardExterior } from './contact.js';
import { Districts } from './districts.js';
import { Fittings } from './fittings.js';
import { FarLamps, farLit, LIT_TWICE } from './far-lamps.js';
import { fitHangar, fitCargo } from './hangar.js';
import { createOutpostProps } from '../surface/props.js';
import { TIANQUE } from './sites.js';
export { TIANQUE };

const X = new THREE.Vector3(1,0,0);
const Y = new THREE.Vector3(0,1,0);
// At 420 km the limb is ~42 degrees below the tangent. The departure
// corridor skims the high atmosphere in the view through the pressure lock.
const location = new THREE.Quaternion().setFromAxisAngle(X,-Math.PI/5)
  .multiply(new THREE.Quaternion().setFromUnitVectors(Y,X))
  .multiply(new THREE.Quaternion().setFromAxisAngle(X,.741));
const tmp = new THREE.Vector3();
const bayPoint = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const clip = new THREE.Matrix4(), localView = new THREE.Matrix4();
const instanced = ['districts','fittings'];

// Blender exports orbiting and fixed assemblies separately, in metres relative
// to their pivots. The two entrances retain small coordinates for close flight.
export const stationShell = ['crown','orbital'];
export const stationTrim = ['interchange','commercial','residential','industrial','terminals','a01','b01','districts','kit'];
function prepareStationGeometry(g, name) {
  const door = name.startsWith('Leaf'), marked = farLit.test(name);
  // Keep the four signed bytes. xyz is the chart tangent; w describes
  // the usable face width, decided before the mesh was split into pages.
  const axis = g.getAttribute('_axis');
  axis.normalized = true;
  g.setAttribute('aAxis',axis);
  g.deleteAttribute('_axis');
  const packed = g.getAttribute('_coat');
  const data = new Float32Array(packed.count*4);
  for (let i=0;i<data.length;i++) {
    data[i] = packed.array[i]/(i%4===3 ? 1024 : 32767);
  }
  if (marked) for (let i=3;i<data.length;i+=4) if (data[i]<-.5 && data[i]>-11.1) data[i] -= LIT_TWICE;
  g.setAttribute('aCoat',new THREE.BufferAttribute(data,4));
  g.deleteAttribute('_coat');
  if (door) {
    // Interior pressure plates travel with the door. Their service lights
    // are independent of the lights on the outside of the lock.
    const {aCoat,position}=g.attributes;
    for (let i=0;i<position.count;i++) {
      if (position.getZ(i)<-.54 && aCoat.getW(i)<-21.5) aCoat.setW(i,-16);
    }
  }
}

export async function decodeStation(files, material) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const glbs = await Promise.all(files.map(async asset => {
    const glb = await loader.parseAsync(asset.bytes ?? asset, '');
    if (asset.report) for (const mesh of glb.scene.children) {
      const { name } = mesh;
      geometryPages.bind(mesh, asset, g => prepareStationGeometry(g, name));
    }
    return glb;
  }));
  const objects = glbs.flatMap(({scene}) => [...scene.children]);
  return ['Shell','Trim'].map(suffix => {
    const root = new THREE.Group();
    root.name = 'Tianque / '+suffix;
    const templates=[];
    for (const mesh of objects) {
      const prototype=suffix==='Trim' && /^(District|Kit)/.test(mesh.name);
      if (!prototype && (!mesh.name.endsWith(suffix) || mesh.name.startsWith('Kit'))) continue;
      const g = mesh.geometry;
      // The port's rigid shells and service structures use their original
      // index buffers. Repeated templates have a separate cut.
      if (!prototype) registerRigidMesh(mesh, true);
      prepareStationGeometry(g, mesh.name);
      mesh.material.dispose();
      mesh.material = material;
      if (prototype) templates.push(mesh);
      else {
        // What stands on the shells of the two locks is relief on them.
        mesh.userData.minor=/^[AB]01_Trim/.test(mesh.name);
        root.add(mesh);
      }
    }
    const lookup = id => root.getObjectByName(id+'_'+suffix);
    const gates = [A01,B01].map(bay => {
      const obj = lookup(bay.id);
      if (!obj) return null;
      obj.rotation.y = bay.yaw;
      obj.position.set(bay.x,bay.y,bay.z).applyQuaternion(obj.quaternion);
      obj.userData.bay = bay;
      return obj;
    }).filter(Boolean);
    const leaves=['LeafL','LeafR'].map(lookup).filter(Boolean);
    const locks=['LeafLockL','LeafLockR'].map(lookup).filter(Boolean);
    for (const obj of [...leaves,...locks]) {
      obj.position.set(A01.x,A01.y,A01.z);
      obj.userData.bay=A01;
    }
    return {root, rotor:lookup('Residence'), gates, shuttle:lookup('Train'), templates, leaves, locks};
  });
}

// Implements the Port contract in port.js. `site` and `bay` may be replaced
// to stand the same structure up over another body: the berth keeps A01's
// geometry and takes the label of the record it is given.
export class HomePort extends OrbitalPort {
  constructor(planet, hours, { site = TIANQUE, bay = A01 } = {}) {
    super();
    this.site = site;
    this.bay = bay;
    this.planet = planet;
    this.posUniv = new THREE.Vector3();
    this.group = new THREE.Group();
    this.group.name = site === TIANQUE ? 'Tianque / Rhea orbital' : 'Tianque / '+site.id;
    this.group.userData.site = this.site;
    this.blockers = [{position: planet.posUniv, radius: planet.R}];
    this.reach = 54000;
    this.spinRate = .0185;
    this.railRate = .0074;
    this.aperture = 0;
    this.update(hours);
  }

  update(hours) {
    const p = this.planet;
    p.localPositionToWorld(tmp.copy(X).multiplyScalar(p.R + this.site.altitude),this.posUniv);
    this.group.quaternion.copy(p.frameOrientation).multiply(location);
    const now = hours * 3600 / TIME_SCALE;
    // Teleports and clock changes are not a physical sweep.
    this.elapsed = Math.abs(now-this.seconds)<.5 ? now-this.seconds : 0;
    this.seconds = now;
  }

  guardFlight(previous, nav, cockpit) {
    return guardExterior(this,previous,nav,cockpit);
  }

  gatePose(id) {
    const bay = id===this.bay.id || id==='A01' ? A01 : id==='B01' ? B01 : null;
    if (!bay) return null;
    const quaternion = new THREE.Quaternion().setFromAxisAngle(Y,bay.yaw);
    const position = new THREE.Vector3(bay.x,bay.y,bay.z).applyQuaternion(quaternion);
    return {position, quaternion};
  }

  async load(trim) {
    const packages = trim ? stationTrim : stationShell;
    const images = new THREE.ImageLoader();
    this.surfaceImage ??= Promise.all([images.loadAsync('/assets/station/halcyon-plan.png'), loadEnvelope(images)]);
    const names=trim ? [...packages,'districts.bin','kit.bin','lamps.bin'] : packages;
    const [[plan,finishImages],...files] = await Promise.all([this.surfaceImage,...names.map(name =>
      name.endsWith('.bin') ? releaseTable('/assets/station/'+name) : geometryAsset('/assets/station/'+name+'.glb'))]);
    if (this.disposed) return;
    const finish = this.finish ??= stationFinish(plan,finishImages);
    const [mounts,places,lamps]=trim ? files.splice(-3) : [];
    const surface = trim ? trimFinish(finish) : finish;
    const [structure,services] = await decodeStation(files,surface);
    if (this.disposed) {
      for (const {root} of [structure,services]) for (const mesh of root.children) mesh.geometry.dispose();
      for (const mesh of services.templates) mesh.geometry.dispose();
      finish.dispose();
      return;
    }
    if (!trim) {
      this.material = finish;
      finish.addEventListener('dispose', () => {
        this.shadows?.dispose();
        this.shellSun?.dispose();
      });
      structure.root.visible = false;
      this.structure = structure;
      this.group.add(structure.root);
    } else {
      // The detail request can finish first. Only place() publishes the pair.
      services.root.visible = false;
      this.districts=new Districts(services.templates,mounts);
      this.fittings=new Fittings(services.templates,places);
      for (const mesh of services.root.children) mesh.renderOrder=1;
      for (const key of instanced) {
        const layer=this[key];
        layer.root.visible=false;
        for (const mesh of layer.root.children) mesh.renderOrder=1;
        this.group.add(layer.root);
        finish.addEventListener('dispose',()=>layer.dispose());
      }
      this.farLamps=new FarLamps(lamps,surface);
      this.farLamps.root.visible=false;
      this.group.add(this.farLamps.root);
      finish.addEventListener('dispose',()=>this.farLamps.dispose());
      this.trimReadyAt = performance.now();
      this.services = services;
      this.trimMaterial = surface;
      this.group.add(services.root);
    }
  }

  // The pressurised deck and freight are not needed for exterior flight
  // or collision. Fetch them concurrently on an explicit entry, but give
  // the exterior decoder priority and publish the interior atomically.
  async loadHall() {
    const [,freight,...rooms] = await Promise.all([
      this.prepareExterior(),
      releaseTable('/assets/station/freight.bin'),
      binaryAsset('/assets/station/hangar.glb'),
      binaryAsset('/assets/station/hangar-store.glb'),
    ]);
    if (this.disposed || !this.structure || !this.services) return;
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const hall=await Promise.all(rooms.map(bytes=>loader.parseAsync(bytes,'')));
    if (this.disposed) {
      for (const room of hall) for (const mesh of room.scene.children) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      return;
    }
    const deck=new THREE.Group();
    deck.name='Tianque / A01 flight deck';
    for (const room of hall) for (const mesh of [...room.scene.children]) deck.add(fitHangar(mesh,this.finish));
    deck.add(fitCargo(this.finish,createOutpostProps({palette:'halcyon'}),new Uint8Array(freight)));
    deck.visible=false;
    this.group.add(deck);
    this.hall=deck;
  }

  localPoint(position, out) {
    return out.copy(position).sub(this.posUniv).applyQuaternion(inverse.copy(this.group.quaternion).invert());
  }

  primeApproach() {
    geometryPages.prime(this.services?.root, performance.now()+9000);
  }

  drawShadows(renderer, camera, world) {
    if (!this.material) return;
    const u = this.material.uniforms;
    u.farTile.value.w = 0;
    u.shellWeight.value = 0;
    if (this.inBay || !this.structure.root.visible || !this.group.visible
      || u.flux.value.lengthSq() < 0.0001) return;
    if (this.services?.root.visible) {
      this.shadows ??= new PortSun(renderer,this,world);
      this.shadows.draw(this, camera);
    }
    if (this.orbitalShade > 0 && u.shadowWeight.value < 1) {
      this.shellSun ??= new ShellSun(renderer,this,world);
      this.shellSun.draw(this,this.orbitalShade);
    }
  }

  // This is a flight proximity estimate, not the docking collision shape.
  // Leave the large arcs between the spokes available for high-speed flight.
  clearance(position) {
    if (this.posUniv.distanceToSquared(position)>140000**2) return Infinity;
    const {x,y,z} = this.localPoint(position,tmp);
    const r = Math.hypot(x,z);
    const phi = Math.atan2(x,z);
    const t = phi - Math.round(phi/(2*Math.PI/3))*2*Math.PI/3;
    const side = r*Math.abs(Math.sin(t)), forward = r*Math.cos(t);
    const core = Math.hypot(Math.max(0,r-8500), Math.max(0,Math.abs(y)-45800));
    const rim = Math.hypot(Math.max(0,Math.abs(r-34800)-3500), Math.max(0,Math.abs(y)-2700));
    const spin = Math.hypot(Math.max(0,r-26400), Math.max(0,Math.abs(y-17800)-1150));
    const works = Math.hypot(Math.max(0,r-29900), Math.max(0,Math.abs(y+16600)-1800));
    const keel = Math.hypot(Math.max(0,r-14400), Math.max(0,Math.abs(y+29700)-600));
    const spoke = Math.hypot(Math.max(0,side-2800), Math.max(0,Math.abs(y)-1500),Math.max(0,forward-33800));
    const quay = Math.hypot(Math.max(0,side-4600), Math.max(0,Math.abs(y)-2340),
      Math.max(0,Math.abs(forward-39100)-5450));
    return Math.min(core,rim,spin,spoke,quay,works,keel);
  }

  place(camPos, stars, magnification=1, camera=null, now=performance.now()) {
    const centre = this.group.position.copy(this.posUniv).sub(camPos);
    const range = centre.length();
    // Child visibility only. System publication and rift previews own the root.
    if (range > 14000000) {
      for (const key of instanced) if (this[key]) this[key].root.visible=false;
      if (this.hall) this.hall.visible=false;
      if (this.farLamps) this.farLamps.root.visible=false;
      if (this.structure) this.structure.root.visible = false;
      if (this.services) this.services.root.visible = false;
      return;
    }
    if (!this.structure) this.prepareStructure();
    // Leave time for the trim download and meshopt decode on a fast return.
    // The title path already primes both sets before handing over control.
    // Keep flight, contact and interior streaming in metres. Only the
    // projected exterior should change when looking through a long lens.
    let zoom=magnification>1.001 ? Math.min(magnification,4) : 1;
    let inView=true;
    if (camera && range>100000) {
      // Avoid drawing the entire district layer when looking elsewhere,
      // e.g. aiming at the ground beneath the station. The 80 km sphere
      // encloses the rotating exterior with room for a guard band.
      tmp.copy(centre).sub(camera.position).applyQuaternion(inverse.copy(camera.quaternion).invert());
      const m=camera.projectionMatrix.elements;
      inView=tmp.z<80000 && Math.abs(tmp.x*m[0]+tmp.z*m[8])+tmp.z<=80000*Math.hypot(m[0],1)
        && Math.abs(tmp.y*m[5]+tmp.z*m[9])+tmp.z<=80000*Math.hypot(m[5],1);
      if (!inView && range>320000) zoom=1;
    }
    const apparent=range/zoom;
    // Orbital self-shadow belongs to the primary rings, independent of
    // trim residency. Never borrow the district map on a close approach.
    this.orbitalShade=inView ? THREE.MathUtils.smoothstep(range,100000,160000)*
      (1-THREE.MathUtils.smoothstep(apparent,505000,1100000)) : 0;
    if (!this.services && apparent<580000 &&
        (range<355000 || camPos.distanceToSquared(this.planet.posUniv)>(this.planet.R+60000)**2)) this.prepareExterior();
    // On a cold approach this still leaves over 110 km before A01's
    // interior can enter view. The title sequence calls prepare() directly.
    if (this.exterior && !this.ready && range<160000) this.prepare();
    if (!this.structure) return;
    this.structure.root.visible = true;
    this.material.uniforms.shadowWeight.value=0;
    if (this.services) {
      // A late network response may arrive well past the projected-size
      // threshold. Ease in its lighting and geometry together. Never fade
      // the actual approach gates within the station's operational volume.
      const elapsed = this.trimReadyAt == null ? 600 : now-this.trimReadyAt;
      const ready = 1-THREE.MathUtils.smoothstep(range,82000,142000)*
        (1-THREE.MathUtils.smoothstep(elapsed,0,560));
      const coverage=ready*(1-THREE.MathUtils.smoothstep(apparent,320000,405000));
      this.services.root.visible = coverage>0;
      this.trimMaterial.uniforms.layerCoverage.value=coverage;
      this.material.uniforms.shadowWeight.value=coverage;
      this.localPoint(camPos,tmp);
      // The only view out of the hangar is the outward-facing A01 aperture.
      // Retain the collar and both shutters, even during departure.
      bayPoint.copy(tmp).sub(this.services.gates[0].position);
      const inside=bayPoint.z<-.6 && bayPoint.z>-222 && Math.abs(bayPoint.x)<63
        && bayPoint.y>-22.5 && bayPoint.y<31 && (bayPoint.z>-183 || Math.abs(bayPoint.x)<15);
      if (this.inBay!==inside) {
        this.inBay=inside;
        for (const layer of [this.structure,this.services]) {
          for (const mesh of layer.root.children) mesh.visible=!inside || mesh.userData.bay===A01;
        }
      }
      for (const gate of this.services.gates) gate.visible = tmp.distanceToSquared(gate.position)<28000**2;
      if (this.hall) this.hall.visible=tmp.distanceToSquared(this.services.gates[0].position)<4300**2;
    }
    const u = this.material.uniforms;
    u.up.value.copy(X).applyQuaternion(this.planet.frameOrientation);
    // First release the cross-bolts, then break the seal and run the
    // carriages. One reversible stroke also covers interrupted closures.
    const unlock=THREE.MathUtils.smoothstep(this.aperture,0,.045);
    const travel=Math.max(0,(this.aperture-.045)/.955);
    const slide=travel*THREE.MathUtils.smoothstep(travel,0,.09);
    u.flightDeck.value.set(slide,this.padZ ?? -800,this.lift || 0);
    u.warning.value=this.warning || 0;
    u.sun.value.setScalar(0);
    u.flux.value.setScalar(0);
    // The binary is a close pair. Weight the common penumbra direction by
    // true stellar flux and test each source separately against the home limb.
    let total = 0;
    for (const star of stars) {
      const d = tmp.copy(star.positionUniv).sub(this.posUniv);
      const power = star.spec.luminositySolar / d.lengthSq();
      const light = eclipseFraction(this.posUniv,star.positionUniv,star.spec.radiusRender,this.blockers);
      u.sun.value.addScaledVector(d.normalize(),power);
      const {r,g,b} = star.light.color;
      u.flux.value.addScaledVector(tmp.set(r,g,b),power*light);
      total += power;
    }
    u.sun.value.normalize();
    u.gateLight.value.copy(u.sun.value).applyQuaternion(inverse.copy(this.group.quaternion).invert());
    u.toHall.value.makeRotationFromQuaternion(inverse);
    u.flux.value.multiplyScalar(1.42 / Math.max(1e-30,total));
    u.bounce.value = THREE.MathUtils.smoothstep(u.up.value.dot(u.sun.value),-.85,.46)*.84+.16;
    u.phase.value = (this.seconds%2)*Math.PI;
    const spin = (this.seconds*this.spinRate) % (2*Math.PI);
    this.structure.rotor.rotation.y = spin;
    if (this.services) {
      this.services.rotor.rotation.y = spin;
      this.services.shuttle.rotation.y = (this.seconds * this.railRate) % (2*Math.PI);
      this.farLamps?.update(this.services.root.visible && !this.inBay,spin,this.services.shuttle.rotation.y);
      for (const [i,obj] of this.services.leaves.entries()) {
        obj.visible=this.services.gates[0].visible;
        const side=i===0?-1:1;
        obj.position.x=side*slide*50.5;
        obj.position.z=A01.z-.43*THREE.MathUtils.smoothstep(this.aperture,.045,.105);
        const lock=this.services.locks[i];
        if (lock) {
          lock.visible=obj.visible;
          lock.position.copy(obj.position);
          lock.position.x+=side*unlock*4.3;
        }
      }
      if (this.districts) {
        const visible=!this.inBay && this.services.root.visible;
        for (const key of instanced) this[key].root.visible=visible;
        if (visible) {
          if (camera) {
            localView.makeRotationFromQuaternion(this.group.quaternion).setPosition(tmp.copy(centre).sub(camera.position));
            clip.makeRotationFromQuaternion(inverse.copy(camera.quaternion).invert())
              .multiply(localView).premultiply(camera.projectionMatrix);
          }
          this.localPoint(camPos,tmp);
          // Paused, or framing a still: what was packed last still holds.
          const held=this.packed;
          if (!camera || !held || held.spin!==spin || held.zoom!==zoom || !held.eye.equals(tmp) || !held.clip.equals(clip)) {
            this.districts.update(tmp,spin,zoom,camera && clip);
            this.fittings.update(tmp,spin,zoom,camera && clip);
            this.packed=camera && {spin,zoom,eye:tmp.clone(),clip:clip.clone()};
          }
        }
      }
    }
  }
}
