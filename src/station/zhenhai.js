// Zhenhai orbital dockyard over Curie: a crown city with three 70 km
// building arms closed round a twin launch rail that points at the sea.
// Geometry comes from tools/blender/zhenhai. Implements the Port contract
// in port.js. Station frame: +Z nadir, +Y up in berth D04, +X starboard.
import * as THREE from 'three';
import { eclipseFraction, TIME_SCALE } from '../astronomy.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset } from '../binary-asset.js';
import { D04, OrbitalPort } from './port.js';
import { PortSun } from './sun.js';
import { guardExterior } from './contact.js';
import { yardFinish } from './zhenhai-finish.js';
import { loadEnvelope } from './envelope.js';
import { yardLights } from './zhenhai-lights.js';

export const ZHENHAI = Object.freeze({
  id: 'CURIE-ZH', name: '镇海船坞', type: 'orbital-yard', bodyId: 'planet-1',
  altitude: 340000, anchor: 'orbit', systemId: '0,0,0', callsign: 'ZHENHAI',
});

// D04 opens on the nadir face of the harbour keep opposite arm 0.
// Keep in step with GATE in tools/blender/zhenhai/yard.py.
const GATE = new THREE.Vector3(210, -5700, 1910);
// Each leaf of the berth door clears half the portal and its own seal.
const LEAF_TRAVEL = 16.3;
const X = new THREE.Vector3(1, 0, 0);
// The yard hangs on the gravity gradient: the rail and the three arms
// point at Curie, so a pilot leaving the keeps flies down the claw with the
// sea framed between the tines.
const attitude = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)));
const tmp = new THREE.Vector3(), bayPoint = new THREE.Vector3(), sunLocal = new THREE.Vector3();
const inverse = new THREE.Quaternion();
// The capital ships silhouette against the sky even at several hundred
// kilometres. Keep them with the arms so their cradles never appear empty.
const packages = [['crown', 'arms', 'hulls'], ['keeps', 'gate']];

// Meshopt pads every vertex stream to four bytes, so the loader may hand a
// stream back interleaved. Returns its array and the step between vertices.
function stream(attribute) {
  return attribute.isInterleavedBufferAttribute
    ? [attribute.data.array, attribute.data.stride, attribute.offset] : [attribute.array, attribute.itemSize, 0];
}

function copy(target, at, attribute, count) {
  const [array, step, offset] = stream(attribute);
  if (step === 4 && !offset) target.set(array.subarray(0, count * 4), at * 4);
  else for (let i = 0; i < count; i++) for (let j = 0; j < 4; j++) target[(at + i) * 4 + j] = array[i * step + offset + j];
}

// The packer stores each assembly as cells of 16-bit positions. Flight
// contact, shadows and drawing all want one float mesh in station metres.
function assemble(scenes, material, boxes) {
  const parts = new Map();
  for (const scene of scenes) for (const mesh of [...scene.children]) {
    if (!mesh.isMesh) continue;
    const name = mesh.userData.assembly ?? mesh.name;
    if (!parts.has(name)) parts.set(name, []);
    parts.get(name).push(mesh);
  }
  const meshes = [];
  for (const [name, cells] of parts) {
    let vertices = 0, indices = 0;
    for (const { geometry } of cells) {
      vertices += geometry.attributes.position.count;
      indices += geometry.index.count;
    }
    const position = new Float32Array(vertices * 3), uv = new Float32Array(vertices * 2);
    const normal = new Int8Array(vertices * 4), axis = new Int8Array(vertices * 4);
    const coat = new Int16Array(vertices * 4), light = new Uint8Array(vertices * 4);
    const index = new Uint32Array(indices);
    // Berth parts keep their own frame and move as rigid leaves.
    const fixed = !/^(Gate|Door)/.test(name);
    let v = 0, t = 0;
    for (const cell of cells) {
      const g = cell.geometry, n = g.attributes.position.count;
      const [p, step, first] = stream(g.attributes.position);
      copy(coat, v, g.attributes._coat, n);
      const [sheet, sheetStep, sheetFirst] = stream(g.attributes._sheet);
      const k = cell.scale.x, { x, y, z } = cell.position;
      const box = new THREE.Box3();
      for (let i = 0; i < n; i++) {
        const o = (v + i) * 3;
        const q = i * step + first;
        position[o] = p[q] * k + x;
        position[o + 1] = p[q + 1] * k + y;
        position[o + 2] = p[q + 2] * k + z;
        box.expandByPoint(tmp.fromArray(position, o));
        // Stencil charts are 0..1; plate coordinates are metres.
        const chart = coat[(v + i) * 4 + 3] > 3584;
        const c = i * sheetStep + sheetFirst;
        uv[(v + i) * 2] = chart ? sheet[c + 2] / 16384 : sheet[c] * 512 + sheet[c + 2] / 32;
        uv[(v + i) * 2 + 1] = chart ? sheet[c + 3] / 16384 : sheet[c + 1] * 512 + sheet[c + 3] / 32;
      }
      copy(normal, v, g.attributes._normal, n);
      copy(axis, v, g.attributes._axis, n);
      copy(light, v, g.attributes._light, n);
      const source = g.index.array;
      for (let i = 0; i < source.length; i++) index[t + i] = source[i] + v;
      // Long members span the yard. Their box says nothing about clearance.
      if (fixed && boxes && !cell.name.endsWith('_span')) boxes.push(box);
      v += n;
      t += source.length;
      g.dispose();
      cell.material.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
    geometry.setAttribute('aAxis', new THREE.BufferAttribute(axis, 4, true));
    geometry.setAttribute('aCoat', new THREE.BufferAttribute(coat, 4, true));
    geometry.setAttribute('aLight', new THREE.BufferAttribute(light, 4, true));
    // Stencils float clear of the plating. Drawn as a child, they neither
    // shade it nor stop a hull: shadows and contact read the parents only.
    const solid = new Uint32Array(indices), marks = new Uint32Array(indices);
    let s = 0, m = 0;
    for (let i = 0; i < indices; i += 3) {
      const stencil = coat[index[i] * 4 + 3] > 3584;
      const list = stencil ? marks : solid, at = stencil ? m : s;
      list[at] = index[i];
      list[at + 1] = index[i + 1];
      list[at + 2] = index[i + 2];
      if (stencil) m += 3;
      else s += 3;
    }
    geometry.setIndex(new THREE.BufferAttribute(solid.slice(0, s), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    if (m) {
      const stencils = new THREE.BufferGeometry();
      for (const [key, attribute] of Object.entries(geometry.attributes)) stencils.setAttribute(key, attribute);
      stencils.setIndex(new THREE.BufferAttribute(marks.slice(0, m), 1));
      stencils.boundingBox = geometry.boundingBox;
      stencils.boundingSphere = geometry.boundingSphere;
      const legends = new THREE.Mesh(stencils, material);
      legends.name = name + ' / stencils';
      mesh.add(legends);
    }
    if (!fixed) {
      mesh.position.copy(GATE);
    }
    meshes.push(mesh);
  }
  return meshes;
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
    this.shadowExtent = 88000;
    this.framing = [90000, 220000];
    this.spinRate = 0;
    this.railRate = 0;
    this.aperture = 0;
    this.boxes = [];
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

  async load(detail) {
    const names = packages[Number(detail)];
    const images = new THREE.ImageLoader();
    this.surfaceImage ??= loadEnvelope(images);
    const [finishImages, files, lamps, apronImage, deckImage] = await Promise.all([
      this.surfaceImage,
      Promise.all(names.map(name => binaryAsset('/assets/zhenhai/zhenhai-' + name + '.glb'))),
      detail && binaryAsset('/assets/zhenhai/zhenhai-lights.bin'),
      detail && images.loadAsync('/assets/zhenhai/apron.png'),
      detail && images.loadAsync('/assets/zhenhai/deck.jpg'),
    ]);
    if (this.disposed) return;
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const scenes = (await Promise.all(files.map(bytes => loader.parseAsync(bytes, '')))).map(glb => glb.scene);
    if (this.disposed) return; // still CPU-only, no textures or GPU uploads
    const finish = this.material ??= yardFinish(finishImages);
    const root = new THREE.Group();
    root.name = detail ? 'Zhenhai / harbour keeps' : 'Zhenhai / crown, arms and hulls';
    const boxes = [];
    root.add(...assemble(scenes, finish, boxes));
    root.visible = false;
    this.boxes.push(...boxes);
    if (!detail) {
      finish.addEventListener('dispose', () => this.shadows?.dispose());
      this.structure = { root };
    } else {
      const find = name => root.getObjectByName(name);
      const apron = new THREE.Texture(apronImage), deck = new THREE.Texture(deckImage);
      apron.flipY = false;
      deck.wrapS = deck.wrapT = THREE.RepeatWrapping;
      apron.anisotropy = deck.anisotropy = 8;
      apron.needsUpdate = deck.needsUpdate = true;
      finish.uniforms.apronTex.value = apron;
      finish.uniforms.deckTex.value = deck;
      finish.addEventListener('dispose', () => { apron.dispose(); deck.dispose(); });
      this.lights = yardLights(lamps);
      this.lights.visible = false;
      this.group.add(this.lights);
      this.services = { root, gates: [find('Gate')].filter(Boolean), leaves: [find('DoorUpper'), find('DoorLower')] };
    }
    this.group.add(root);
  }

  // The berth interior is not needed for exterior flight or contact. Fetch
  // it on an explicit entry and publish it whole.
  async loadHall() {
    await this.prepareExterior();
    if (this.disposed || !this.structure || !this.services) return;
    const { loadZhenhaiHall } = await import('./zhenhai-hall.js');
    if (this.disposed) return;
    const interior = await loadZhenhaiHall({ deckMap: this.material.uniforms.deckTex.value });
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

  drawShadows(renderer, camera) {
    if (!this.material) return;
    const u = this.material.uniforms;
    u.farTile.value.w = 0;
    if (!u.shadowWeight.value || !this.services?.root.visible || !this.structure?.root.visible || !this.group.visible
      || !this.services.gates.length || u.flux.value.lengthSq() < 0.0001) return;
    this.shadows ??= new PortSun(renderer, this);
    this.shadows.draw(this, camera);
  }

  // A flight proximity estimate from the kilometre cells of the model, not
  // the contact shape. The open slips and the water between the moored
  // freighters stay available to fast traffic.
  clearance(position) {
    if (this.posUniv.distanceToSquared(position) > 120000 ** 2) return Infinity;
    this.localPoint(position, tmp);
    if (!this.boxes.length) return Math.max(0, tmp.length() - 86000);
    let best = Infinity;
    for (const box of this.boxes) best = Math.min(best, box.distanceToPoint(tmp));
    return best;
  }

  place(camPos, stars, magnification = 1, camera = null) {
    const centre = this.group.position.copy(this.posUniv).sub(camPos);
    const range = centre.length();
    // Child visibility only. System publication and rift previews own the root.
    if (range > 9000000) {
      if (this.hall) this.hall.visible = false;
      if (this.lights) this.lights.visible = false;
      if (this.structure) this.structure.root.visible = false;
      if (this.services) this.services.root.visible = false;
      return;
    }
    if (!this.structure) this.prepareStructure();
    const apparent = range / (magnification > 1.001 ? Math.min(magnification, 4) : 1);
    if (!this.services && apparent < 620000) this.prepareExterior();
    if (this.exterior && !this.ready && range < 35000) this.prepare();
    if (!this.structure) return;
    this.structure.root.visible = true;
    const u = this.material.uniforms;
    u.shadowWeight.value = this.services ? 1 - THREE.MathUtils.smoothstep(apparent, 230000, 360000) : 0;
    const local = this.localPoint(camPos, tmp);
    if (this.services) {
      // Only a sealed lock can occlude the yard. Keep the arms, lights and
      // their shadows visible from the first crack until the leaves meet.
      bayPoint.copy(local).sub(GATE);
      const { min, max } = D04.reserve;
      this.inBay = bayPoint.z < -.6 && bayPoint.z > min[2] && Math.abs(bayPoint.x) < max[0]
        && bayPoint.y > min[1] && bayPoint.y < max[1];
      const sealed = this.inBay && this.hall && this.aperture === 0;
      this.structure.root.visible = !sealed;
      this.services.root.visible = !sealed && apparent < 620000;
      this.lights.visible = !sealed && apparent < 340000;
      if (this.hall) this.hall.visible = this.inBay || (this.aperture > 0 && bayPoint.lengthSq() < 5200 ** 2);
      // Release the seal, then run both leaves. One reversible stroke also
      // covers an interrupted closure.
      const travel = Math.max(0, (this.aperture - .045) / .955);
      const slide = travel * THREE.MathUtils.smoothstep(travel, 0, .09) * LEAF_TRAVEL;
      const seat = .22 * THREE.MathUtils.smoothstep(this.aperture, 0, .045);
      for (const [i, leaf] of this.services.leaves.entries()) {
        if (leaf) leaf.position.set(GATE.x, GATE.y + (i ? -slide : slide), GATE.z - seat);
      }
      this.interior?.doors.upper?.position.set(0, slide, -seat);
      this.interior?.doors.lower?.position.set(0, -slide, -seat);
    }
    u.up.value.copy(X).applyQuaternion(this.planet.frameOrientation);
    u.sun.value.setScalar(0);
    u.flux.value.setScalar(0);
    // The binary is a close pair. Weight the common penumbra direction by
    // true stellar flux and test each source separately against Curie's limb.
    let total = 0;
    for (const star of stars) {
      const d = tmp.copy(star.positionUniv).sub(this.posUniv);
      const power = star.spec.luminositySolar / d.lengthSq();
      const light = eclipseFraction(this.posUniv, star.positionUniv, star.spec.radiusRender, this.blockers);
      u.sun.value.addScaledVector(d.normalize(), power);
      const { r, g, b } = star.light.color;
      u.flux.value.addScaledVector(tmp.set(r, g, b), power * light);
      total += power;
    }
    u.sun.value.normalize();
    u.flux.value.multiplyScalar(1.42 / Math.max(1e-30, total));
    // Sunlit ocean and cloud below fill the shadows; the night side does not.
    u.bounce.value = THREE.MathUtils.smoothstep(u.up.value.dot(u.sun.value), -.85, .46) * .84 + .16;
    u.phase.value = (this.seconds % 2) * Math.PI;
    if (this.lights) {
      const l = this.lights.material.uniforms;
      l.tick.value = this.seconds % 3600;
      l.night.value = 1 - THREE.MathUtils.smoothstep(u.flux.value.y, .03, 1.2);
      l.gain.value = 1 - THREE.MathUtils.smoothstep(apparent, 140000, 340000);
    }
    if (this.interior && this.hall.visible) {
      sunLocal.copy(u.sun.value).applyQuaternion(inverse.copy(this.group.quaternion).invert());
      this.interior.update({ aperture: this.aperture, sunLocal, flux: u.flux.value, warning: this.warning || 0,
        seconds: this.seconds, padZ: this.padZ, lift: this.lift });
    }
  }
}
