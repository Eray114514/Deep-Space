import { download } from '../../binary-asset.js';
// Fine props placed inside HALCYON's cabin at runtime (assets/props/halcyon/).
//
// The cabin has no general lighting: its light is baked into the ship's own
// vertices (aCabinIrradiance) and its reflections come from two baked probes.
// A GLB dropped into the cabin as-is therefore renders black. This module puts
// a prop through the same treatment the cabin's own materials get in
// Ship.configureMaterialZones: per-vertex cabin irradiance, the zone probe with
// parallax correction, the night-lighting scale and the interior render layer.
//
// Irradiance for the prop is estimated from the cabin's light fixtures (shape:
// distance falloff and facing) and then levelled to the Blender bake of the
// cabin surfaces around it, so a prop sits at the same brightness as the desk
// or wall it is mounted on.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { webgpuPort } from '../../webgpu/registry.js';
import { applyInteriorIrradiance } from '../gfx/interior-irradiance.js';
import { applyProbeParallax } from '../gfx/probe-parallax.js';
import { displayTexture } from './displays.js';
import { createBerthCurtain } from './berth-curtain.js';

export const CABIN_PROP_ROOT = '/assets/props/halcyon/';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _l = new THREE.Vector3();
const _inv = new THREE.Matrix4();
const _normal = new THREE.Matrix3();

/** Ship-space fixtures (cabin lamps, not the red night fill). */
function cabinFixtures(intGroup) {
  intGroup.updateWorldMatrix(true, true);
  _inv.copy(intGroup.matrixWorld).invert();
  const fixtures = [];
  intGroup.traverse((object) => {
    if ((!object.isPointLight && !object.isSpotLight) || object.userData.night) return;
    const intensity = object.userData.radianceBaseIntensity ?? object.intensity ?? 0;
    if (intensity <= 0) return;
    fixtures.push({
      position: object.getWorldPosition(new THREE.Vector3()).applyMatrix4(_inv),
      color: object.color.clone(),
      intensity,
      distance: Math.max(1.5, object.distance || 6),
    });
  });
  return fixtures;
}

/** Mean baked irradiance of cabin vertices within `radius` of a ship-space point. */
function bakedLevelNear(intGroup, centre, radius, exclude) {
  _inv.copy(intGroup.matrixWorld).invert();
  const r2 = radius * radius;
  let sum = 0, count = 0;
  intGroup.traverse((object) => {
    if (!object.isMesh || exclude.has(object)) return;
    const irr = object.geometry?.getAttribute?.('aCabinIrradiance');
    const pos = object.geometry?.getAttribute?.('position');
    if (!irr || !pos) return;
    object.updateWorldMatrix(true, false);
    const toShip = new THREE.Matrix4().multiplyMatrices(_inv, object.matrixWorld);
    // Bounding-sphere reject keeps the scan to the few meshes near the prop.
    if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    const bs = object.geometry.boundingSphere;
    _p.copy(bs.center).applyMatrix4(toShip);
    const scale = toShip.getMaxScaleOnAxis();
    if (_p.distanceTo(centre) > radius + bs.radius * scale) return;
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) {
      _p.fromBufferAttribute(pos, i).applyMatrix4(toShip);
      if (_p.distanceToSquared(centre) > r2) continue;
      sum += (irr.getX(i) + irr.getY(i) + irr.getZ(i)) / 3;
      count++;
    }
  });
  return count > 8 ? sum / count : null;
}

function estimateIrradiance(root, intGroup, fixtures) {
  _inv.copy(intGroup.matrixWorld).invert();
  const meshes = [];
  root.traverse((object) => { if (object.isMesh && object.geometry?.attributes?.position) meshes.push(object); });
  let total = 0, samples = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const pos = geometry.attributes.position;
    const nor = geometry.attributes.normal;
    mesh.updateWorldMatrix(true, false);
    const toShip = new THREE.Matrix4().multiplyMatrices(_inv, mesh.matrixWorld);
    _normal.getNormalMatrix(toShip);
    const values = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      _p.fromBufferAttribute(pos, i).applyMatrix4(toShip);
      _n.fromBufferAttribute(nor, i).applyMatrix3(_normal).normalize();
      // Floor of bounce light, a little stronger on up-facing surfaces.
      let r = 0.25 + 0.1 * _n.y, g = r, b = r * 1.05;
      for (const f of fixtures) {
        _l.copy(f.position).sub(_p);
        const d = _l.length();
        const fall = Math.max(0, 1 - d / f.distance);
        // Wrapped Lambert: the cabin's light is broad, not a point.
        const facing = Math.max(0, (_n.dot(_l.divideScalar(Math.max(d, 1e-3))) + 0.5) / 1.5);
        const e = fall * fall * Math.sqrt(f.intensity) * facing;
        r += f.color.r * e; g += f.color.g * e; b += f.color.b * e;
      }
      values[i * 3] = r; values[i * 3 + 1] = g; values[i * 3 + 2] = b;
      total += (r + g + b) / 3; samples++;
    }
    geometry.setAttribute('aCabinIrradiance', new THREE.BufferAttribute(values, 3));
  }
  return { meshes, mean: samples ? total / samples : 0 };
}

/** The ship surface shader reads uv and aPaint on every mesh; give props neutral ones. */
function shipSurfaceAttributes(geometry) {
  const count = geometry.getAttribute('position').count;
  if (!geometry.getAttribute('uv')) geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  if (!geometry.getAttribute('aPaint')) {
    const data = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) data.set([128, 0, 0, 255], i * 4);
    geometry.setAttribute('aPaint', new THREE.BufferAttribute(data, 4, true));
  }
}

function zoneEnvironment(ship, zone) {
  const set = zone === 'cockpit' ? ship.cockpitMaterials : ship.cabinMaterials;
  for (const material of set || []) if (material.envMap) return material.envMap;
  return ship.probes?.[zone] ?? null;
}

/**
 * Light and register an already-loaded prop object as part of the cabin.
 * `position` is in ship space (metres, +Y up, −Z forward, deck at 0);
 * `rotationY` turns the prop's −Z front about the vertical.
 */
export function addCabinProp(ship, object, { zone = 'cabin', position = [0, 0, 0], rotationY = 0, name, screenPage = 'nav', pose = null, tint = null } = {}) {
  const intGroup = ship.int?.group;
  if (!intGroup) return null;
  const parent = zone === 'cockpit' ? ship.int.cockpit?.group ?? intGroup : ship.int.fittings ?? intGroup;
  object.name = name || object.name || 'cabin-prop';
  object.position.fromArray(position);
  object.rotation.set(0, rotationY, 0);
  // Moving nodes are set before the light estimate, which reads final positions.
  for (const [nodeName, { turn, shift }] of Object.entries(pose || {})) {
    const node = object.getObjectByName(nodeName);
    if (!node) continue;
    if (turn) { node.rotateX(turn[0]); node.rotateY(turn[1]); node.rotateZ(turn[2]); }
    if (shift) node.position.add(_p.fromArray(shift));
  }
  parent.add(object);
  object.updateWorldMatrix(true, true);

  const { meshes, mean } = estimateIrradiance(object, intGroup, cabinFixtures(intGroup));
  const centre = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3())
    .applyMatrix4(_inv.copy(intGroup.matrixWorld).invert());
  const target = bakedLevelNear(intGroup, centre, 1.4, new Set(meshes)) ?? bakedLevelNear(intGroup, centre, 3, new Set(meshes));
  const level = target && mean > 0 ? target / mean : 0.1;
  for (const mesh of meshes) {
    const attr = mesh.geometry.getAttribute('aCabinIrradiance');
    for (let i = 0; i < attr.array.length; i++) attr.array[i] *= level;
    attr.needsUpdate = true;
  }

  const environment = zoneEnvironment(ship, zone);
  const zoneSet = zone === 'cockpit' ? ship.cockpitMaterials : ship.cabinMaterials;
  const clones = new Map();
  const treat = (source) => {
    if (!source?.isMeshStandardMaterial) return source;
    if (clones.has(source)) return clones.get(source);
    const material = source.clone();
    // Re-dye a trim to the cabin it stands in (linear multiplier on the baked colour).
    if (tint?.[material.name]) material.color.multiply(new THREE.Color(...tint[material.name]));
    if (/^screen/.test(material.name) && !material.map) {
      // A prop screen shows a live ship page (redrawn with the cockpit's).
      const texture = displayTexture(screenPage, 1.6);
      material.map = texture;
      material.emissiveMap = texture;
      material.color.set(0x000000);
      material.emissive.set(0xffffff);
      material.emissiveIntensity = 2.2;
      ship.mats?.screens?.push(material);
    }
    material.envMap = environment;
    material.userData.baseEnvMapIntensity = material.envMapIntensity ?? 1;
    applyInteriorIrradiance(material);
    if (ship.probes) applyProbeParallax(material, zone === 'cockpit' ? 'cockpit' : 'cabin');
    // Same WGSL path as the cabin's own surfaces (baked irradiance + probe box).
    // Glass panes keep their alpha (same flag the canopy glass passes in model.js).
    webgpuPort('ship-surface')?.(material, null, null, /glass/i.test(material.name));
    zoneSet?.add(material);
    ship.zoneMaterials?.add(material);
    clones.set(source, material);
    return material;
  };
  const mask = intGroup.layers.mask;
  for (const mesh of meshes) shipSurfaceAttributes(mesh.geometry);
  object.traverse((child) => {
    child.layers.mask = mask;
    if (child.isMesh) child.material = Array.isArray(child.material) ? child.material.map(treat) : treat(child.material);
  });
  object.userData.cabinProp = { zone, irradianceLevel: level, bakedTarget: target, meshes: meshes.length };
  return object;
}

/**
 * Load `assets/props/halcyon/<name>.glb` and add it to the cabin. Resolves to
 * null when the file is missing so a checkout without the prop still runs.
 */
export async function loadCabinProp(ship, name, options = {}) {
  let gltf;
  try {
    const bytes = await download(`${CABIN_PROP_ROOT}${name}.glb`, { show: false });
    gltf = await loader.parseAsync(bytes, CABIN_PROP_ROOT);
  } catch (error) {
    console.warn(`[cabin-props] ${name} not loaded:`, error?.message || error);
    return null;
  }
  return addCabinProp(ship, gltf.scene, { name, ...options });
}

/**
 * What the living cabin is fitted with (ship space, metres). `pose` turns
 * (radians, about the node's own axes) or shifts a prop's moving nodes.
 */
export const CABIN_FITOUT = [
  // Wall plate on the starboard frame behind the survey desk; the arm carries
  // the screen 0.52 m forward of it, over the keyboard.
  {
    prop: 'workstation-display', position: [3.294, 1.16, 0.40], rotationY: Math.PI / 2, screenPage: 'systems',
    pose: { 'arm-1': { turn: [0, 0.16, 0] }, 'arm-2': { turn: [0, -0.30, 0] }, display: { turn: [-0.07, 0, 0] } },
  },
  // Seat tracks run athwartships toward the desk; the seat is left swung
  // toward the aisle, as someone getting up leaves it.
  {
    prop: 'task-chair', position: [1.42, 0.008, -0.12], rotationY: -Math.PI / 2,
    pose: { slide: { shift: [0, 0, 0.06] }, swivel: { turn: [0, -0.55, 0] } },
    // charcoal wool to sit with the habitation deck, not the pale blue-grey it was baked in
    tint: { 'prop-fabric': [0.34, 0.33, 0.33] },
  },
];

/** Load every fitted prop; a missing file just leaves that spot empty. */
export function installCabinFitout(ship) {
  // The berth curtain is cloth made here, not a file: it is there at once.
  try { ship.berthCurtain = createBerthCurtain(ship); } catch (error) { console.warn('[cabin-props] berth curtain:', error?.message || error); }
  return Promise.all(CABIN_FITOUT.map(({ prop, ...options }) => loadCabinProp(ship, prop, options)));
}
