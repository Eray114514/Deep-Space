// HALCYON VII, as authored in Blender (tools/blender/build_halcyon.py).
//
// The hull, flight deck and cabin are modelled, bevelled and baked offline and
// arrive as one meshopt-compressed GLB.  This module turns that file into the
// same { ext, int } contract the procedural builders used to return, so the
// flight model, ship view, ramp, engine FX and radiance zones are untouched:
//
//   ext.group / ext.rampPivot / ext.plumes / ext.glowRings / ext.strobes / ext.gear
//   int.group / int.barrier / int.lights / int.cockpit { group, seat, cassette, glass, screens }
//
// Node contract with the exporter is documented in tools/blender/halcyon/export.py.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { displayTexture } from './displays.js';
import { getSharedPmremGenerator } from '../../shared-pmrem.js';
import { makeCanopyGlass, bindGlass, reflectDisplay } from './cockpit/glass.js';
import {
  barrierMaterial, haloMaterial, nozzleGlowGeometry, plumeGeometry, plumeMaterial,
} from './fx.js';
import { createSurfaceLibrary, shipAmbient } from './surfaces.js';

/* `?shipassets=/some/dir/` on the dev server loads halcyon.glb and the probe
   panoramas from another folder, so a build in progress can be judged in the
   real renderer before it replaces the shipped file. */
const devAssets = globalThis.__NMS_DEV_SERVER__
  ? new URLSearchParams(globalThis.location?.search ?? '').get('shipassets') : null;
export const SHIP_ASSET_BASE = devAssets && /^\/[\w\-./]+\/$/.test(devAssets) ? devAssets : '/assets/halcyon/';
export const SHIP_MODEL_URL = SHIP_ASSET_BASE + 'halcyon.glb';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

export function loadShipModel(url = SHIP_MODEL_URL) {
  return loader.loadAsync(url);
}

/**
 * Reflection probes rendered in Blender from each zone's own lamps
 * (tools/blender/halcyon/probe.py), prefiltered for PBR lookup.
 * They are in SHIP space: Ship turns them with the hull every frame.
 */
export async function loadShipProbes(renderer, base = SHIP_ASSET_BASE) {
  const pmrem = getSharedPmremGenerator(renderer);
  if (!pmrem) return null;
  const hdr = new HDRLoader();
  const load = async (zone) => {
    const equirect = await hdr.loadAsync(`${base}probe-${zone}.hdr`);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    const target = pmrem.fromEquirectangular(equirect);
    equirect.wrapS = THREE.RepeatWrapping;
    target.texture.name = `halcyon-${zone}-probe`;
    return { filtered: target.texture, panorama: equirect };
  };
  const [cockpit, cabin] = await Promise.all([load('cockpit'), load('cabin')]);
  return { cockpit: cockpit.filtered, cabin: cabin.filtered, cockpitPanorama: cockpit.panorama, cabinPanorama: cabin.panorama };
}

/* Cabin fixtures.  Positions follow the lamps modelled in Blender, so the
   dynamic highlights land where the emissive strips are. */
const CABIN_LIGHTS = [
  [0, 3.12, -7.6, 0xffd9b0, 2.6, 4.2],
  [0, 2.52, -8.85, 0x8fd0ff, 1.5, 3.0],
  [0, 2.02, -4.1, 0xffdcb4, 5.2, 6.0],
  [0, 2.02, -2.3, 0xffdcb4, 5.2, 6.0],
  [0, 2.7, 8.7, 0xdfeaff, 6.0, 7.0],
  [0, 2.7, 13.3, 0xdfeaff, 6.0, 7.0],
  [0, 1.3, 6.7, 0x66aaff, 6.0, 5.0],
];

/* Baked cabin light arrives as sqrt(E / 8) in 8 bits (tools/blender/halcyon/bake.py). */
const IRRADIANCE_RANGE = 8;
const IRRADIANCE_GAIN = 0.34;

function prepareBakedLight(geometry) {
  const baked = geometry.getAttribute('_irradiance');
  if (!baked) return false;
  const values = new Float32Array(baked.count * 3);
  for (let i = 0; i < baked.count; i++) {
    const r = baked.getX(i), g = baked.getY(i), b = baked.getZ(i);
    values[i * 3] = r * r * IRRADIANCE_RANGE * IRRADIANCE_GAIN;
    values[i * 3 + 1] = g * g * IRRADIANCE_RANGE * IRRADIANCE_GAIN;
    values[i * 3 + 2] = b * b * IRRADIANCE_RANGE * IRRADIANCE_GAIN;
  }
  geometry.setAttribute('aCabinIrradiance', new THREE.BufferAttribute(values, 3));
  geometry.deleteAttribute('_irradiance');
  return true;
}

function preparePaint(geometry) {
  const color = geometry.getAttribute('color');
  if (color) {
    geometry.setAttribute('aPaint', color);
    geometry.deleteAttribute('color');
  } else if (!geometry.getAttribute('aPaint')) {
    const count = geometry.getAttribute('position').count;
    const data = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) data.set([128, 0, 0, 255], i * 4);
    geometry.setAttribute('aPaint', new THREE.BufferAttribute(data, 4, true));
  }
}

export function assembleShip(gltf, def, probes = null) {
  const surface = createSurfaceLibrary();
  const root = gltf.scene;
  const take = (name) => {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`halcyon.glb is missing node "${name}"`);
    return node;
  };

  const strobes = [];
  const glassPanes = [];
  let glass = null;
  let bakedLight = false;
  const glassMaterial = makeCanopyGlass(probes);
  /* the head-up combiner: a faint cyan-coated plate */
  const hudGlass = new THREE.MeshBasicMaterial({
    name: 'hud-glass', color: 0x6fd8f0, transparent: true, opacity: 0.085,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  root.traverse((object) => {
    if (!object.isMesh) return;
    const name = object.material?.name || '';
    if (name === 'glass') {
      object.material = glassMaterial;
      object.renderOrder = 6;
      bindGlass(object, glassMaterial);
      glassPanes.push(object);
      if (!glass || object.geometry.getAttribute('position').count
        > glass.geometry.getAttribute('position').count) glass = object;
      return;
    }
    if (name === 'hudGlass') {
      object.material = hudGlass;
      object.renderOrder = 5;
      object.castShadow = false;
      return;
    }
    preparePaint(object.geometry);
    if (prepareBakedLight(object.geometry)) bakedLight = true;
    if (object.material?.isMeshStandardMaterial) {
      const part = object.parent?.name;
      object.material = surface(object.material, part === 'wing-port' || part === 'wing-stbd');
    }
    const emissive = object.material.userData.lampBase !== undefined;
    object.castShadow = !emissive;
    object.receiveShadow = !emissive;
    if (name === 'strobe') strobes.push(object);
  });
  if (glass) glass.name = 'canopy-glazing';
  /* Seen from the seat the canopy must stay out of the way; seen from outside
     it is a dark, coated, reflective shell.  So the pane is drawn twice: the
     cockpit shader on its inner face only, and a tinted coat on the outer. */
  glassMaterial.side = THREE.BackSide;
  const glassCoat = new THREE.MeshPhysicalMaterial({
    name: 'glass-coat', color: 0x0b1a20, metalness: 0, roughness: 0.04,
    transparent: true, opacity: 0.82, depthWrite: true, side: THREE.FrontSide,
    envMapIntensity: 1.6, clearcoat: 1, clearcoatRoughness: 0.02,
  });
  glassCoat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shipAmbient);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uShipHemiUp;
        uniform vec3 uShipHemiSky;
        uniform vec3 uShipHemiGround;
        uniform vec3 uShipPlanetDirWorld;
        uniform vec3 uShipPlanetColor;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec3 V = normalize(vViewPosition);
        float NdotV = saturate(dot(normal, V));
        vec3 hemiUp = normalize((viewMatrix * vec4(uShipHemiUp, 0.0)).xyz);
        vec3 planetV = normalize((viewMatrix * vec4(uShipPlanetDirWorld, 0.0)).xyz);
        vec3 reflection = reflect(-V, normal);
        float skyWeight = smoothstep(-0.25, 0.35, dot(reflection, hemiUp));
        // Glass: F0 4%, and a faint warm cast from the solar-control film.
        float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 5.0);
        vec3 env = mix(uShipHemiGround, uShipHemiSky, skyWeight)
          + uShipPlanetColor * pow(saturate(dot(reflection, planetV) * 0.5 + 0.5), 5.0) * 0.65;
        reflectedLight.indirectSpecular += env * fresnel * vec3(1.0, 0.96, 0.9) * 1.25;
      `);
  };
  webgpuPort('ship-surface')?.(glassCoat, null, null, true);
  for (const pane of glassPanes) {
    const coat = new THREE.Mesh(pane.geometry, glassCoat);
    coat.name = 'canopy-coat';
    coat.renderOrder = 7;
    pane.parent.add(coat);
  }

  /* ------------------------------------------------------------ exterior */
  const extGroup = new THREE.Group();
  extGroup.name = 'exterior';
  const hull = take('exterior');
  const farHull = take('exterior-far');
  farHull.visible = false;
  extGroup.add(hull, farHull);
  for (const side of [-1, 1]) {
    const lamp = new THREE.PointLight(0xffdfb8, 12, 4.5, 2);
    lamp.name = 'aft-boarding-light';
    lamp.position.set(side * 1.18, 2.47, 18.74);
    extGroup.add(lamp);
  }
  const rampPivot = take('ramp');
  extGroup.add(rampPivot);
  const pressurePlug = take('pressure-plug');
  // The plug is lit as part of the cabin (its hold face is baked with it); added to the interior below.
  const optional = (name) => root.getObjectByName(name) || null;
  const sideOf = (name) => (name.endsWith('stbd') ? 1 : -1);
  const moving = (name) => {
    const node = take(name);
    extGroup.add(node);
    return node;
  };
  const wings = ['port', 'stbd'].map(side => moving('wing-' + side));
  const louvers = [...root.children].filter(node => node.name.startsWith('louver-'));
  for (const shutter of louvers) {
    shutter.userData.openDelay = Number(shutter.name.split('-').at(-1)) * 0.024;
  }
  extGroup.add(...louvers);
  const lifts = ['fore-port', 'fore-stbd', 'aft-port', 'aft-stbd'].map(name => {
    const node = moving('lift-' + name);
    node.userData.stowedY = node.position.y;
    node.userData.covers = ['left', 'right'].map(side => {
      const door = moving('cover-' + name + '-' + side);
      door.userData.closedX = door.position.x;
      return door;
    });
    return node;
  });
  const gear = ['gear-nose', 'gear-main-stbd', 'gear-main-port'].map((name) => {
    const node = take(name);
    node.userData.deployedY = node.position.y;
    node.userData.nose = name === 'gear-nose';
    node.userData.side = name === 'gear-nose' ? 0 : sideOf(name);
    node.userData.doors = ['port', 'stbd'].map((side) => optional(`${name}-door-${side}`)).filter(Boolean);
    /* the lower leg folds at the knee: parent it to the strut so it rides along */
    const lower = optional(`${name}-lower`);
    if (lower) {
      root.updateMatrixWorld(true);
      node.attach(lower);
      lower.userData.baseQuat = lower.quaternion.clone();
      lower.userData.baseY = lower.position.y;
      node.userData.lower = lower;
    }
    for (const door of node.userData.doors) {
      door.userData.side = sideOf(door.name);
      door.userData.baseQuat = door.quaternion.clone();
      extGroup.add(door);
    }
    extGroup.add(node);
    return node;
  });
  const engines = [];
  for (let i = 0; ; i++) {
    const node = root.getObjectByName(`engine-${i}`);
    if (!node) break;
    engines.push({ x: node.position.x, y: node.position.y, z: node.position.z, r: node.scale.x });
  }
  const plumeRoot = (engine) => new THREE.Vector3(
    engine.x, engine.y, engine.z + engine.r * 0.325);
  const plumeRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const instanceMatrix = new THREE.Matrix4();
  const instanceScale = new THREE.Vector3();
  const addInstances = (geometry, material, name, order, inThroat = false) => {
    const mesh = new THREE.InstancedMesh(geometry, material, engines.length);
    mesh.name = name;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    engines.forEach((engine, index) => {
      const origin = inThroat
        ? new THREE.Vector3(engine.x, engine.y, engine.z - engine.r * 0.18)
        : plumeRoot(engine);
      // The jet travels along local Y, the throat dish faces local +Z.
      if (inThroat) instanceScale.set(2.15, 0.30, 0.38);
      else instanceScale.set(2.15, 0.90, 0.30);
      instanceScale.multiplyScalar(engine.r);
      instanceMatrix.compose(origin, inThroat ? new THREE.Quaternion() : plumeRotation, instanceScale);
      mesh.setMatrixAt(index, instanceMatrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.userData.nozzleRoots = engines.map((engine) => plumeRoot(engine).toArray());
    mesh.userData.engineRadii = engines.map((engine) => engine.r);
    extGroup.add(mesh);
    return mesh;
  };
  /* ---- lamp glows: a soft additive halo at every navigation lamp --------- */
  const glowTexture = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const g = canvas.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.12, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.4, 'rgba(255,255,255,0.10)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(canvas);
  })();
  const GLOW = { green: [0x30ff70, 1.5, 0.9], red: [0xff2a18, 1.5, 0.9], white: [0xfff2dc, 0.7, 0.6],
    strobe: [0xffffff, 3.2, 0], landing: [0xfff4e0, 1.1, 0.55] };
  const strobeGlows = [];
  const approachLamps = [];
  for (const child of [...root.children]) {
    const match = /^glow-([a-z]+)/.exec(child.name);
    if (!match || !GLOW[match[1]]) continue;
    const [color, size, opacity] = GLOW[match[1]];
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color, transparent: true, opacity, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    webgpuPort('sprite-material')?.(sprite.material);
    sprite.name = child.name;
    sprite.position.copy(child.position);
    sprite.scale.setScalar(size);
    sprite.renderOrder = 9;
    extGroup.add(sprite);
    if (match[1] === 'strobe') strobeGlows.push(sprite);
    if (match[1] === 'landing') {
      const pool = new THREE.PointLight(0xffefd7, 0, 15, 2);
      pool.position.copy(child.position);
      pool.position.y -= 0.4;
      pool.position.z -= 0.7;
      extGroup.add(pool);
      approachLamps.push({ pool, sprite });
    }
  }
  const plumes = [addInstances(plumeGeometry(), plumeMaterial(), 'engine-plume-volume', 3)];
  const glowRings = [addInstances(nozzleGlowGeometry(), haloMaterial(), 'engine-plume-throat', 2, true)];

  /* ------------------------------------------------------------ interior */
  const intGroup = new THREE.Group();
  intGroup.name = 'interior';
  intGroup.add(take('interior'), pressurePlug);
  const cabinDoors = ['door-1-port', 'door-1-stbd', 'door-2-port', 'door-2-stbd'].map(optional).filter(Boolean);
  for (const door of cabinDoors) {
    door.userData.closedX = door.position.x;
    door.userData.side = sideOf(door.name);
    door.userData.travel = door.name.startsWith('door-1') ? 0.77 : 1.01;
    intGroup.add(door);
  }
  const fans = [];
  for (let i = 0; ; i++) {
    const node = optional(`fan-${i}`);
    if (!node) break;
    fans.push(node);
    intGroup.add(node);
  }
  const lockers = ['stbd-0', 'stbd-1', 'port-0', 'port-1'].map((tag) => optional(`locker-${tag}`)).filter(Boolean);
  for (const leaf of lockers) {
    leaf.userData.side = leaf.name.includes('stbd') ? 1 : -1;
    leaf.userData.leaf = leaf.name.endsWith('-0') ? 0 : 1;
    intGroup.add(leaf);
  }
  /* bunk reading lamps: own material each, plus a small light, so they switch */
  const bunkLamps = [0, 1].map((i) => optional(`bunk-lamp-${i}`)).filter(Boolean);
  for (const lamp of bunkLamps) {
    lamp.traverse((object) => {
      if (object.isMesh) object.material = object.material.clone();
    });
    const light = new THREE.PointLight(0xffc68a, 0, 1.6, 2);
    light.position.set(-0.08, 0, 0);
    lamp.add(light);
    lamp.userData.light = light;
    intGroup.add(lamp);
  }
  const hook = optional('crane-hook');
  if (hook) intGroup.add(hook);
  const lightSwitch = optional('light-switch');
  if (lightSwitch) intGroup.add(lightSwitch);

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'cockpit';
  cockpitGroup.add(take('cockpit'));
  const stick = optional('stick'), throttle = optional('throttle');
  const seat = take('pilot-seat');
  const cassette = take('flight-cassette');
  cockpitGroup.add(seat, cassette);
  seat.userData.drivingZ = seat.position.z;
  if (stick) seat.attach(stick);
  if (throttle) cockpitGroup.add(throttle);
  // Sealed cabin bulkheads, bunks, lockers and fans sit completely inside the
  // exterior hull (cabin lighting is baked per-vertex + frozen spot shadow maps);
  // excluding them from directional sun shadow maps removes ~250k occluded
  // shadow triangles per frame while keeping cockpit & exterior shadows intact.
  intGroup.traverse((object) => {
    if (object.isMesh) object.castShadow = false;
  });
  intGroup.add(cockpitGroup);

  const screenMaterials = [];
  const screenMaterial = (page, aspect) => {
    const texture = displayTexture(page, aspect);
    const material = new THREE.MeshStandardMaterial({
      name: `screen-${page}`,
      map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: 2.2,
      color: 0x000000, metalness: 0, roughness: 0.35,
    });
    webgpuPort('ship-surface')?.(material);
    screenMaterials.push(material);
    return material;
  };
  const screens = [];
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  for (const child of [...root.children]) {
    const match = /^mfd-(\d+)-(\w+)$/.exec(child.name);
    if (!match) continue;
    const kind = Number(match[1]);
    child.updateMatrix();
    child.matrix.decompose(position, quaternion, scale);
    const page = screenMaterial(match[2], scale.x / scale.z);
    child.traverse((object) => {
      if (!object.isMesh) return;
      object.material = page;
      if (match[2] === 'attitude') reflectDisplay(glassMaterial, object);
      object.castShadow = false;
      object.receiveShadow = false;
    });
    screens.push({
      m: new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1)),
      w: scale.x, h: scale.z, kind,
      role: match[2] === 'radar' ? 'mfd-centre' : match[2] === 'systems' ? 'pedestal' : `mfd-${match[2]}`,
    });
    if (match[2] === 'attitude') cassette.attach(child);
    else cockpitGroup.add(child);
  }


  const lights = [];
  const fixtureGain = bakedLight ? 0.12 : 1;
  for (const [x, y, z, color, intensity, distance] of CABIN_LIGHTS) {
    const light = new THREE.PointLight(color, intensity * fixtureGain, distance, 2);
    light.position.set(x, y, z);
    intGroup.add(light);
    lights.push(light);
  }
  /* two downward casters put the seat, consoles and crates ON the deck */
  for (const [x, y, z, color, intensity, distance, angle] of [
    [0, 2.20, -7.30, 0xffe6c8, 9.0, 4.4, 0.95],
    [0, 2.44, 2.60, 0xdfeaff, 12.0, 5.2, 1.05],
  ]) {
    if (bakedLight) break;
    const light = new THREE.SpotLight(color, intensity, distance, angle, 0.55, 2);
    light.position.set(x, y, z);
    light.target.position.set(x, 0, z);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.near = 0.3;
    light.shadow.camera.far = distance;
    light.shadow.bias = -0.0009;
    light.shadow.normalBias = 0.022;
    intGroup.add(light, light.target);
  }

  const dims = def.dims;
  const barrier = new THREE.Mesh(
    new THREE.PlaneGeometry(dims.rampHalfW * 2 - 0.10, dims.rampTopY - 0.10, 1, 1),
    barrierMaterial(),
  );
  barrier.position.set(0, dims.rampTopY / 2, dims.holdEndZ - 0.07);
  barrier.renderOrder = 8;
  barrier.frustumCulled = false;
  intGroup.add(barrier);

  return {
    ext: { group: extGroup, hull, farHull, rampPivot, pressurePlug, wings, louvers, lifts, plumes, glowRings, strobes, strobeGlows, approachLamps, gear, engines },
    bakedLight,
    int: {
      group: intGroup, barrier, lights, doors: cabinDoors, fans, hook, lightSwitch, lockers, bunkLamps,
      cockpit: { group: cockpitGroup, seat, cassette, glass, screens, lights: [], stick, throttle },
    },
    mats: { ...Object.fromEntries(surface.materials), screens: screenMaterials, glass: glassMaterial, glassCoat },
  };
}
