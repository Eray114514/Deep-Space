import * as THREE from 'three';
import { TIME_SCALE } from '../astronomy.js';
import { stationAsset, parseStation } from './read-mesh.js';
import { stationFinish, trimFinish } from './finish.js';
import { signs } from './surfaces.js';
import { loadEnvelope } from './envelope.js';
import { geometryPages } from '../geometry-pages.js';
import { loadImage, releaseTable } from '../binary-asset.js';
import { A01, B01, OrbitalPort } from './port.js';
import { PortSun, ShellSun } from './sun.js';
import { guardExterior, readyContacts } from './contact.js';
import { Districts } from './districts.js';
import { Fittings } from './fittings.js';
import { FarLamps } from './far-lamps.js';
import { materialBudget } from '../webgpu/world/material-budget.js';
import { addWorks, decodeAssemblies, hideWorks, inPicture, lightExterior, placeWorks, stationCatalogue } from './exterior.js';
import { fitHangar, loadCargo } from './hangar.js';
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

// Blender exports orbiting and fixed assemblies separately, in metres relative
// to their pivots. The two entrances retain small coordinates for close flight.
export const stationShell = ['crown','orbital'];
export const stationTrim = ['interchange','commercial','residential','industrial','terminals','a01','b01'];
export async function decodeStation(files, material) {
  // What stands on the shells of the two locks is relief on them.
  const layers = await decodeAssemblies(files, material, 'Tianque', name => /^[AB]01_Trim/.test(name));
  return layers.map(({root, lookup}) => {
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
    return {root, rotor:lookup('Residence'), gates, shuttle:lookup('Train'), leaves, locks};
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
    const options = this.assets(trim ? 300000 : 3000000);
    this.surfaceImage ??= Promise.all([loadImage('/assets/station/halcyon-plan.png', options), loadEnvelope(options)]);
    const names=trim ? [...packages,'districts.bin','kit.bin','lamps.bin'] : packages;
    const [[plan,finishImages],...files] = await Promise.all([this.surfaceImage,...names.map(name =>
      name.endsWith('.bin') ? releaseTable('/assets/station/'+name, options) : stationAsset('/assets/station/'+name+'.glb', options))]);
    if (this.disposed) return;
    const finish = this.finish ??= stationFinish(signs(plan),finishImages);
    const [mounts,places,lamps]=trim ? files.splice(-3) : [];
    const surface = trim ? trimFinish(finish) : finish;
    const [[structure,services],templates] = await Promise.all([decodeStation(files,surface),trim && stationCatalogue(surface)]);
    const districts = trim && !this.disposed ? await Districts.prepare(templates,mounts) : null;
    if (this.disposed) {
      districts?.dispose();
      for (const {root} of [structure,services]) for (const mesh of root.children) mesh.geometry.dispose();
      for (const mesh of templates || []) mesh.geometry.dispose();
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
      for (const mesh of services.root.children) mesh.renderOrder=1;
      addWorks(this,districts,new Fittings(templates,places),finish);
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
    const options = this.assets(55000);
    const [,freight,...rooms] = await Promise.all([
      this.prepareExterior(),
      releaseTable('/assets/station/freight.bin', options),
      stationAsset('/assets/station/hangar.glb', options),
      stationAsset('/assets/station/hangar-store.glb', options),
    ]);
    if (this.disposed || !this.structure || !this.services) return;
    const hall=await Promise.all(rooms.map(parseStation));
    const cargo = !this.disposed && await loadCargo(this.finish,createOutpostProps({palette:'halcyon'}),new Uint8Array(freight));
    if (this.disposed) {
      if (cargo) cargo.geometry.dispose();
      for (const room of hall) for (const mesh of room.scene.children) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      return;
    }
    const deck=new THREE.Group();
    deck.name='Tianque / A01 flight deck';
    for (const room of hall) for (const mesh of [...room.scene.children]) deck.add(fitHangar(mesh,this.finish));
    deck.add(cargo);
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
    if (materialBudget.compact || this.inBay || !this.structure.root.visible || !this.group.visible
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
    this.pictureRange = Infinity;
    // Child visibility only. System publication and rift previews own the root.
    if (range > 14000000) {
      hideWorks(this);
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
      inView=inPicture(centre,camera,80000);
      if (!inView && range>320000) zoom=1;
    }
    // The orbital shell carries the silhouette. Fade the separate district
    // geometry when its fittings cover too few pixels at this preset.
    const apparent=range/zoom/(this.detailPixels ?? 1);
    if (inView) this.pictureRange = apparent;
    // Orbital self-shadow belongs to the primary rings, independent of
    // trim residency. Never borrow the district map on a close approach.
    this.orbitalShade=inView ? THREE.MathUtils.smoothstep(range,100000,160000)*
      (1-THREE.MathUtils.smoothstep(range/zoom,505000,1100000)) : 0;
    if (!this.services && apparent<580000 &&
        (range<355000 || camPos.distanceToSquared(this.planet.posUniv)>(this.planet.R+60000)**2)) this.prepareExterior();
    // On a cold approach this still leaves over 110 km before A01's
    // interior can enter view. The title sequence calls prepare() directly.
    if (this.exterior && !this.ready && range<160000) this.prepare();
    if (!this.structure) return;
    if (!this.contactsReady && range<200000) this.contactsReady=readyContacts(this,1.5);
    this.structure.root.visible = true;
    this.material.uniforms.shadowWeight.value=0;
    if (this.services) {
      // A late network response may arrive well past the projected-size
      // threshold. Ease in its lighting and geometry together. Never fade
      // the actual approach gates within the station's operational volume.
      const elapsed = this.trimReadyAt == null ? 600 : now-this.trimReadyAt;
      const ready = 1-THREE.MathUtils.smoothstep(range,82000,142000)*
        (1-THREE.MathUtils.smoothstep(elapsed,0,560));
      // At integrated resolution the small fittings disappear before the primary
      // hull. Keep them throughout the port volume and fade them on approach.
      const trim = (this.detailPixels ?? 1) <= 0.42
        ? 1 - THREE.MathUtils.smoothstep(range / zoom, 60000, 92000)
        : 1 - THREE.MathUtils.smoothstep(apparent,320000,405000);
      const coverage = ready * trim;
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
    // First release the cross-bolts, then break the seal and run the
    // carriages. One reversible stroke also covers interrupted closures.
    const unlock=THREE.MathUtils.smoothstep(this.aperture,0,.045);
    const travel=Math.max(0,(this.aperture-.045)/.955);
    const slide=travel*THREE.MathUtils.smoothstep(travel,0,.09);
    u.flightDeck.value.set(slide,this.padZ ?? -800,this.lift || 0);
    lightExterior(this,stars);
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
      placeWorks(this,!this.inBay && this.services.root.visible,camPos,camera,spin,zoom);
    }
  }
}
