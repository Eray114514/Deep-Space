// Zhenhai orbital dockyard over Curie: a crown city with three 70 km
// building arms closed round a twin launch rail that points at the sea.
// Geometry comes from tools/blender/zhenhai. Implements the Port contract
// in port.js. Station frame: +Z nadir, +Y up in berth D04, +X starboard.
import * as THREE from 'three';
import { TIME_SCALE } from '../astronomy.js';
import { geometryAsset } from '../geometry-pages.js';
import { lazyModule, releaseTable } from '../binary-asset.js';
import { D04, OrbitalPort } from './port.js';
import { PortSun, ShellSun } from './sun.js';
import { guardExterior, readyContacts } from './contact.js';
import { stationFinish, trimFinish } from './finish.js';
import { loadEnvelope } from './envelope.js';
import { Districts } from './districts.js';
import { Fittings } from './fittings.js';
import { FarLamps } from './far-lamps.js';
import { yardSigns } from './zhenhai-surfaces.js';
import { addWorks, decodeAssemblies, hideWorks, inPicture, lightExterior, placeWorks, stationCatalogue } from './exterior.js';
import { ZHENHAI } from './sites.js';
export { ZHENHAI };

// D04 opens at the head of the harbour basin opposite arm 0.
// Keep in step with GX, GY, GZ in tools/blender/zhenhai/layout.py.
const GATE = new THREE.Vector3(210, -5700, 1910);
// Each leaf of the berth door clears half the portal and its own seal.
const LEAF_TRAVEL = 16.3;
const X = new THREE.Vector3(1, 0, 0);
// The yard hangs on the gravity gradient: the rail and the three arms
// point at Curie, so a pilot leaving the harbour flies down the claw with the
// sea framed between the tines.
const attitude = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)));
const tmp = new THREE.Vector3(), bayPoint = new THREE.Vector3(), sunLocal = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const { smoothstep } = THREE.MathUtils;

// The outline of everything, hulls in the cradles included, then what stands
// on it. tools/blender/zhenhai/pack.mjs writes both.
export const yardShell = ['frame', 'arms', 'harbour'];
export const yardTrim = ['city', 'rail', 'ways', 'ships', 'berths'];
const BERTH = /^(Gate|Door)/;

export async function decodeYard(files, material) {
  const layers = await decodeAssemblies(files, material, 'Zhenhai', name => BERTH.test(name));
  for (const { root } of layers) for (const mesh of root.children) if (BERTH.test(mesh.name)) mesh.position.copy(GATE);
  return layers;
}

export class ZhenhaiYard extends OrbitalPort {
  constructor(planet, hours) {
    super();
    this.site = ZHENHAI;
    this.bay = D04;
    this.planet = planet;
    this.posUniv = new THREE.Vector3();
    this.group = new THREE.Group();
    this.group.name = 'Zhenhai / Curie orbital yard';
    this.group.userData.site = this.site;
    this.blockers = [{ position: planet.posUniv, radius: planet.R }];
    // Sail tip to rail tip, with a guard band.
    this.reach = 88000;
    // Cloud and open sea fill the sky under this port.
    this.shine = 1.4;
    this.shadowExtent = 88000;
    this.framing = [90000, 220000];
    this.spinRate = 0;
    this.railRate = 0;
    this.aperture = 0;
    this.update(hours);
  }

  update(hours) {
    const p = this.planet;
    p.localPositionToWorld(tmp.copy(X).multiplyScalar(p.R + this.site.altitude), this.posUniv);
    this.group.quaternion.copy(p.frameOrientation).multiply(attitude);
    const now = hours * 3600 / TIME_SCALE;
    // Teleports and clock changes are not a physical sweep.
    this.elapsed = Math.abs(now - this.seconds) < .5 ? now - this.seconds : 0;
    this.seconds = now;
  }

  guardFlight(previous, nav, cockpit) {
    return guardExterior(this, previous, nav, cockpit);
  }

  gatePose(id) {
    return id === this.bay.id ? { position: GATE.clone(), quaternion: new THREE.Quaternion() } : null;
  }

  async load(trim) {
    const options = this.assets(trim ? 300000 : 3000000);
    this.surfaceImage ??= loadEnvelope(options);
    const tables = trim ? ['districts', 'kit', 'lamps'] : ['bounds'];
    const [finishImages, bytes, files] = await Promise.all([
      this.surfaceImage,
      Promise.all(tables.map(name => releaseTable('/assets/zhenhai/zhenhai-' + name + '.bin', options))),
      Promise.all((trim ? yardTrim : yardShell).map(name => geometryAsset('/assets/zhenhai/zhenhai-' + name + '.glb', options))),
    ]);
    if (this.disposed) return;
    const finish = this.material ??= stationFinish(yardSigns(), finishImages);
    const surface = trim ? trimFinish(finish) : finish;
    const [[structure, services], templates] = await Promise.all([decodeYard(files, surface), trim && stationCatalogue(surface)]);
    if (this.disposed) {
      for (const mesh of [...structure.root.children, ...services.root.children, ...templates || []]) mesh.geometry.dispose();
      finish.dispose();
      return;
    }
    if (!trim) {
      finish.addEventListener('dispose', () => { this.shadows?.dispose(); this.shellSun?.dispose(); });
      this.bounds = new Float32Array(bytes[0]);
      structure.root.visible = false;
      this.structure = { root: structure.root };
      this.group.add(structure.root);
      return;
    }
    const { root } = services, [mounts, places, lamps] = bytes;
    root.visible = false;
    for (const mesh of root.children) mesh.renderOrder = 1;
    addWorks(this, new Districts(templates, mounts), new Fittings(templates, places), finish);
    this.lampCoverage = { value: 1 };
    this.farLamps = new FarLamps(lamps, { uniforms: { ...surface.uniforms, layerCoverage: this.lampCoverage } });
    this.farLamps.root.visible = false;
    this.group.add(this.farLamps.root);
    finish.addEventListener('dispose', () => this.farLamps.dispose());
    const find = name => root.getObjectByName(name + '_Trim');
    this.trimReadyAt = performance.now();
    this.trimMaterial = surface;
    this.services = { root, gates: [find('Gate')], leaves: [find('DoorUpper'), find('DoorLower')] };
    this.group.add(root);
  }

  // The berth interior is not needed for exterior flight or contact. Fetch
  // it on an explicit entry and publish it whole.
  async loadHall() {
    await this.prepareExterior();
    if (this.disposed || !this.structure || !this.services) return;
    const options = this.assets(35000);
    const { loadZhenhaiHall } = await lazyModule(import.meta.resolve('./zhenhai-hall.js'), options);
    if (this.disposed) return;
    const interior = await loadZhenhaiHall({ options });
    if (this.disposed) {
      interior.dispose();
      return;
    }
    interior.group.position.copy(GATE);
    interior.group.visible = false;
    const { spawn, ...walk } = interior.walk;
    this.bay = Object.freeze({ ...D04, spawn, walk });
    this.group.add(interior.group);
    this.interior = interior;
    this.hall = interior.group;
  }

  localPoint(position, out) {
    return out.copy(position).sub(this.posUniv).applyQuaternion(inverse.copy(this.group.quaternion).invert());
  }

  primeApproach() {
    this.prepareExterior();
  }

  drawShadows(renderer, camera, world) {
    if (!this.material) return;
    const u = this.material.uniforms;
    u.farTile.value.w = 0;
    u.shellWeight.value = 0;
    if (!this.structure?.root.visible || !this.group.visible || u.flux.value.lengthSq() < 0.0001) return;
    if (this.services?.root.visible) {
      this.shadows ??= new PortSun(renderer, this, world);
      this.shadows.draw(this, camera);
    }
    if (this.orbitalShade > 0 && u.shadowWeight.value < 1) {
      this.shellSun ??= new ShellSun(renderer, this, world);
      this.shellSun.draw(this, this.orbitalShade);
    }
  }

  // A flight proximity estimate from the kilometre cells of the model, not
  // the contact shape. The open slips and the water between the moored
  // freighters stay available to fast traffic.
  clearance(position) {
    if (this.posUniv.distanceToSquared(position) > 120000 ** 2) return Infinity;
    const { x, y, z } = this.localPoint(position, tmp), b = this.bounds;
    if (!b) return Math.max(0, tmp.length() - 86000);
    let best = Infinity;
    for (let i = 0; i < b.length; i += 6) {
      const dx = Math.max(b[i] - x, 0, x - b[i + 3]), dy = Math.max(b[i + 1] - y, 0, y - b[i + 4]), dz = Math.max(b[i + 2] - z, 0, z - b[i + 5]);
      best = Math.min(best, dx * dx + dy * dy + dz * dz);
    }
    return Math.sqrt(best);
  }

  place(camPos, stars, magnification = 1, camera = null, now = performance.now()) {
    const centre = this.group.position.copy(this.posUniv).sub(camPos);
    const range = centre.length();
    this.pictureRange = Infinity;
    // Child visibility only. System publication and rift previews own the root.
    if (range > 14000000) {
      hideWorks(this);
      for (const layer of [this.structure?.root, this.services?.root, this.farLamps?.root, this.hall]) if (layer) layer.visible = false;
      return;
    }
    if (!this.structure) this.prepareStructure();
    let zoom = magnification > 1.001 ? Math.min(magnification, 4) : 1;
    // Do not draw the whole district layer when looking elsewhere.
    const inView = !camera || range < 120000 || inPicture(centre, camera, 100000);
    if (!inView && range > 320000) zoom = 1;
    const apparent = range / zoom;
    if (inView) this.pictureRange = apparent;
    // Shade of the whole yard on itself, before any district map is there.
    this.orbitalShade = inView ? smoothstep(range, 100000, 160000) * (1 - smoothstep(apparent, 505000, 1100000)) : 0;
    if (!this.services && apparent < 620000) this.prepareExterior();
    if (this.exterior && !this.ready && range < 35000) this.prepare();
    if (!this.structure) return;
    if (!this.contactsReady && range < 200000) this.contactsReady = readyContacts(this, 1.5);
    const u = this.material.uniforms;
    let sealed = false;
    u.shadowWeight.value = 0;
    if (this.services) {
      // Ease in a late arrival's lighting and geometry together. Never fade
      // the harbour once a ship is within the yard's working volume.
      const arrived = 1 - smoothstep(range, 82000, 142000) * (1 - smoothstep(now - this.trimReadyAt, 0, 560));
      const coverage = arrived * (1 - smoothstep(apparent, 340000, 430000));
      // Pipes, windows and rails are far below a pixel from here on, and as dear
      // as all the plating under them. The lamps among them have their own points.
      const fine = coverage * (1 - smoothstep(apparent, 42000, 58000));
      this.trimMaterial.uniforms.layerCoverage.value = fine;
      this.lampCoverage.value = coverage;
      u.shadowWeight.value = coverage;
      // Only a sealed lock can occlude the yard. Keep the arms, lights and
      // their shadows visible from the first crack until the leaves meet.
      bayPoint.copy(this.localPoint(camPos, tmp)).sub(GATE);
      const { min, max } = D04.reserve;
      this.inBay = bayPoint.z < -.6 && bayPoint.z > min[2] && Math.abs(bayPoint.x) < max[0]
        && bayPoint.y > min[1] && bayPoint.y < max[1];
      sealed = this.inBay && !!this.hall && this.aperture === 0;
      this.services.root.visible = !sealed && coverage > 0;
      for (const mesh of this.services.root.children) mesh.visible = fine > 0;
      for (const mesh of [...this.services.gates, ...this.services.leaves]) mesh.visible = bayPoint.lengthSq() < 28000 ** 2;
      if (this.hall) this.hall.visible = this.inBay || (this.aperture > 0 && bayPoint.lengthSq() < 5200 ** 2);
      // Release the seal, then run both leaves. One reversible stroke also
      // covers an interrupted closure.
      const travel = Math.max(0, (this.aperture - .045) / .955);
      const slide = travel * smoothstep(travel, 0, .09) * LEAF_TRAVEL;
      const seat = .22 * smoothstep(this.aperture, 0, .045);
      for (const [i, leaf] of this.services.leaves.entries()) leaf.position.set(GATE.x, GATE.y + (i ? -slide : slide), GATE.z - seat);
      this.interior?.doors.upper?.position.set(0, slide, -seat);
      this.interior?.doors.lower?.position.set(0, -slide, -seat);
    }
    this.structure.root.visible = !sealed;
    lightExterior(this, stars);
    if (this.services) {
      const shown = this.services.root.visible;
      this.farLamps.update(shown, 0, 0);
      placeWorks(this, shown, camPos, camera, 0, zoom);
    }
    if (this.interior && this.hall.visible) {
      sunLocal.copy(u.sun.value).applyQuaternion(inverse.copy(this.group.quaternion).invert());
      this.interior.update({ aperture: this.aperture, sunLocal, flux: u.flux.value, warning: this.warning || 0,
        seconds: this.seconds, padZ: this.padZ, lift: this.lift });
    }
  }
}
