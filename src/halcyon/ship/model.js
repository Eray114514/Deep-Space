// HALCYON VII, as authored in Blender (tools/blender/build_halcyon.py).
//
// The hull, flight deck and cabin are modelled, bevelled and baked offline and
// arrive as one meshopt-compressed GLB.  This module turns that file into the
// same { ext, int } contract the procedural builders used to return, so the
// flight model, ship view, ramp, engine FX and radiance zones are untouched:
//
//   ext.group / ext.rampPivot / ext.rampLiner / ext.rampStruts / ext.plumes / ext.glowRings / ext.strobes / ext.gear
//   int.group / int.barrier / int.lights / int.cockpit { group, seat, cassette, glass, screens }
//
// Node contract with the exporter is documented in tools/blender/halcyon/export.py.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { geometryAsset, geometryPages } from '../../geometry-pages.js';
import { registerRigidMesh } from '../../geometry-clusters.js';
import { displayTexture } from './displays.js';
import { binaryAsset } from '../../binary-asset.js';
import { assetParts } from '../../asset-parts.js';
import { getSharedPmremGenerator } from '../../shared-pmrem.js';
import { makeCanopyGlass, bindGlass, reflectDisplay } from './cockpit/glass.js';
import { makeScreenMaterial, bindScreen } from './cockpit/screen.js';
import { barrierMaterial } from './fx.js';
import { createExhaust } from './exhaust.js';
import { createReactionJets } from './reaction-jets.js';
import { createSurfaceLibrary, shipAmbient } from './surfaces.js';
import { berthGLSL, berthFunctions } from './exterior-light.js';

/* `?shipassets=/some/dir/` on the dev server loads halcyon.glb and the probe
   panoramas from another folder, so a build in progress can be judged in the
   real renderer before it replaces the shipped file. */
/* The canopy seen from outside, for the WebGL 2 renderer. It mirrors GLASS_COAT
   in src/webgpu/world/materials/ship-finish-chunks.js line for line; the
   reasoning lives there. */
const GLASS_COAT_GLSL = /* glsl */ `
  vec3 glassV = normalize(vViewPosition);
  vec3 glassRipple = vec3(sin(vGlassPos.z * 2.3 + vGlassPos.y * 1.7), sin(vGlassPos.x * 2.9 - vGlassPos.z * 1.3), sin(vGlassPos.y * 3.1 + vGlassPos.x * 1.9)) * 0.007;
  vec3 glassN = normalize(normal + glassRipple);
  float glassNdotV = saturate(dot(glassN, glassV));
  vec3 glassRWorld = inverseTransformDirection(reflect(-glassV, glassN), viewMatrix);
  vec3 glassNWorld = inverseTransformDirection(glassN, viewMatrix);
  float glassEdge = pow(1.0 - glassNdotV, 5.0);
  float glassF = 0.075 + 0.925 * glassEdge;
  vec3 glassFilm = mix(vec3(1.0, 0.88, 0.70), vec3(0.93, 0.97, 1.0), smoothstep(0.0, 0.55, 1.0 - glassNdotV));
  vec3 glassEnv = vec3(0.0);
  #ifdef USE_ENVMAP
    glassEnv = getIBLRadiance(geometryViewDir, glassN, 0.035);
  #endif
  float glassUp = dot(glassRWorld, uShipHemiUp);
  glassEnv = max(glassEnv, mix(uShipHemiGround, uShipWinSky, smoothstep(-0.08, 0.10, glassUp)) * 0.85);
  if (uShipPlanetCos < 1.0) {
    float cosT = dot(glassRWorld, uShipPlanetDirWorld);
    float disc = smoothstep(uShipPlanetCos - 0.006, uShipPlanetCos + 0.006, cosT);
    if (disc > 0.0) {
      float sinA = sqrt(max(1.0 - uShipPlanetCos * uShipPlanetCos, 1e-6));
      float dist = 1.0 / sinA;
      float sin2 = max(1.0 - cosT * cosT, 0.0);
      float t = dist * cosT - sqrt(max(1.0 - dist * dist * sin2, 0.0));
      vec3 hitN = normalize(glassRWorld * t - uShipPlanetDirWorld * dist);
      float day = smoothstep(-0.12, 0.35, dot(hitN, uShipSunDirWorld));
      float limb = pow(1.0 - saturate(dot(hitN, -glassRWorld)), 3.0);
      float sunLum = dot(uShipSunColor, vec3(0.3333));
      vec3 albedo = normalize(uShipPlanetColor + vec3(0.02, 0.025, 0.035)) * 1.732;
      vec3 surface = albedo * sunLum * (0.42 * day + 0.012) + vec3(0.35, 0.55, 1.0) * sunLum * limb * (0.25 + 0.75 * day) * 0.5;
      glassEnv = mix(glassEnv, max(surface, uShipPlanetColor * 0.6), disc);
    }
  }
  float glassNdotL = saturate(dot(glassNWorld, uShipSunDirWorld));
  vec3 glassH = normalize(uShipSunDirWorld + inverseTransformDirection(glassV, viewMatrix));
  float glassNdotH = saturate(dot(glassNWorld, glassH));
  vec2 glassLobe = vec2(0.0036, 0.09) / (PI * pow(vec2(glassNdotH * glassNdotH) * (vec2(0.0036, 0.09) - 1.0) + 1.0, vec2(2.0)));
  vec3 glassSun = uShipSunColor * step(1e-4, glassNdotL)
    * (min(glassLobe.x, 60.0) * glassF * 0.25 + glassLobe.y * 0.012 + glassNdotL * 0.006);
  if (uBerthLight.x > 0.0) {
    vec3 p = uBerthOrigin + berthLocal(cameraPosition - vViewPosition * mat3(viewMatrix));
    glassEnv = mix(glassEnv, berthRadiance(p, glassRWorld, 0.075) * uBerthLight.z, uBerthLight.x);
    glassSun *= 1.0 - uBerthLight.x;
  }
  vec3 glassMirror = (glassEnv * glassF + glassSun) * glassFilm;
  vec3 glassT = pow(vec3(0.42, 0.45, 0.46), vec3(1.0 / max(glassNdotV, 0.30)));
  vec3 glassRoom = vec3(0.0);
  if (uGlassInterior > 0.001 && uGlassBack < 0.5) {
    vec3 glassRay = normalize(vGlassPos - vGlassEye);
    vec3 roomLo = vec3(-3.2, 1.04, -11.7);
    vec3 roomHi = vec3(3.2, 3.95, -4.8);
    vec3 roomP = clamp(vGlassPos, roomLo + 0.001, roomHi - 0.001);
    vec3 roomAhead = step(vec3(0.0), glassRay);
    vec3 roomT = (mix(roomLo, roomHi, roomAhead) - roomP) / ((roomAhead * 2.0 - 1.0) * max(abs(glassRay), vec3(1e-4)));
    vec3 roomDir = normalize(roomP + glassRay * min(roomT.x, min(roomT.y, roomT.z)) - vec3(0.0, 2.54, -7.42));
    vec3 roomSide = normalize(cross(roomDir, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
    vec3 roomUpV = cross(roomDir, roomSide);
    for (int tap = 0; tap < 6; tap++) {
      float a = float(tap) * 1.0471976;
      vec3 d = normalize(roomDir + (roomSide * cos(a) + roomUpV * sin(a)) * (0.016 + 0.014 * float(tap % 2)));
      vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      vec3 tapColor = textureLod(uCockpitPano, uv, 0.0).rgb;
      glassRoom += tapColor / (vec3(1.0) + tapColor * 0.9);
    }
    glassRoom *= 0.1667 * 0.30 * uGlassInterior;
  }
  float glassFade = saturate(opacity / 0.8);
  float glassThrough = dot(glassT, vec3(0.3333)) * (1.0 - glassF) * (1.0 - uGlassInterior);
  vec4 glassOut = vec4((glassMirror + glassRoom * glassT * (1.0 - glassF)) * glassFade, glassFade * (1.0 - glassThrough));
  if (uGlassBack > 0.5) {
    vec3 backT = pow(vec3(0.42, 0.45, 0.46), vec3(1.0 / max(abs(dot(normal, glassV)), 0.30)));
    glassOut = vec4(vec3(0.0), glassFade * (1.0 - uGlassInterior) * (1.0 - dot(backT, vec3(0.3333))));
  }
`;

const devAssets = globalThis.__NMS_DEV_SERVER__
  ? new URLSearchParams(globalThis.location?.search ?? '').get('shipassets') : null;
export const SHIP_ASSET_BASE = devAssets && /^\/[\w\-./]+\/$/.test(devAssets) ? devAssets : '/assets/halcyon/';
export const SHIP_MODEL_URL = SHIP_ASSET_BASE + 'halcyon.glb';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

export function loadShipModel(url = SHIP_MODEL_URL) {
  if (url === '/assets/halcyon/halcyon.glb') {
    return geometryAsset(url).then(async asset => {
      const model = await loader.parseAsync(asset.bytes, SHIP_ASSET_BASE);
      if (asset.report) {
        model.pageAsset = { report: asset.report };
        model.scene.getObjectByName('exterior').userData.contactGrid = asset.grid;
      }
      return model;
    });
  }
  if (assetParts[url]) return binaryAsset(url).then(data => loader.parseAsync(data, SHIP_ASSET_BASE));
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
    // The pilot focuses through the windscreen. Reflections should resolve
    // the shapes of the console and lamps, never a second set of legends.
    if (zone === 'cockpit') {
      equirect.generateMipmaps = true;
      equirect.minFilter = THREE.LinearMipmapLinearFilter;
    }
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
  [0, 3.08, -4.1, 0xffe6ca, 4.7, 5.0],
  [0, 2.68, -2.3, 0xffe2bf, 4.2, 5.0],
  [0, 2.7, 8.7, 0xdfeaff, 6.0, 7.0],
  [0, 2.7, 13.3, 0xdfeaff, 6.0, 7.0],
  [0, 1.3, 6.7, 0x66aaff, 6.0, 5.0],
];

/* Baked cabin light arrives as sqrt(E / 8) in 8 bits (tools/blender/halcyon/bake.py). */
const IRRADIANCE_RANGE = 8;
const IRRADIANCE_GAIN = 0.34;

// The overall exposure is set for the flight deck. Restore some of the
// brighter fixture pools on the fixed work surfaces without raising the
// black level of the aisle. Preserve the baked shadowing and lamp colour.
function pool(dx, dy, dz) {
  return Math.max(0, 1 - dx * dx - dy * dy - dz * dz) ** 2;
}

function taskLightGain(position, i) {
  const y = position.getY(i);
  if (y < .42 || y > 2.12) return 1;
  const x = position.getX(i), z = position.getZ(i);
  if (z > 5.5 && z < 9.1) {
    const end = Math.max(0, Math.abs(z - 7.29) - .70);
    return 1 + 1.65 * pool((Math.abs(x) - 2) / .95, (y - 1.27) / .82, end / .96);
  }
  if (x > 1.75) {
    return 1 + 1.25 * pool((x - 2.62) / .87, (y - 1.13) / .71, (z - 3.32) / 1.44);
  }
  if (x < -1.5) {
    return 1 + .68 * pool((x + 2.52) / 1.02, (y - 1.03) / 1.08, (z + .34) / 1.66);
  }
  return 1;
}

function prepareBakedLight(geometry, fixedCabin) {
  const baked = geometry.getAttribute('_irradiance');
  if (!baked) return false;
  const position = geometry.getAttribute('position');
  const values = new Float32Array(baked.count * 3);
  for (let i = 0; i < baked.count; i++) {
    const r = baked.getX(i), g = baked.getY(i), b = baked.getZ(i);
    const gain = IRRADIANCE_RANGE * IRRADIANCE_GAIN * (fixedCabin ? taskLightGain(position, i) : 1);
    values[i * 3] = r * r * gain;
    values[i * 3 + 1] = g * g * gain;
    values[i * 3 + 2] = b * b * gain;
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

/* The field's sheet: the portal outline (dims.rampPortal, half of it from the
   sill to the apex) as a fan, with UVs across its bounding box for the shader. */
function barrierGeometry(dims) {
  const half = dims.rampPortal;
  if (!half) return new THREE.PlaneGeometry(dims.rampHalfW * 2 - 0.10, dims.rampTopY - 0.10, 1, 1);
  const inset = 0.012;
  const outline = [...half.map(([x, y]) => [x - inset, y]), ...half.slice(0, -1).reverse().map(([x, y]) => [inset - x, y])];
  const width = Math.max(...half.map(([x]) => x)) - inset, top = Math.max(...half.map(([, y]) => y)) - inset;
  const position = [0, top / 2, 0], uv = [0.5, 0.5], index = [];
  outline.forEach(([x, y], i) => {
    const py = Math.min(y, top);
    position.push(x, py, 0);
    uv.push(x / (2 * width) + 0.5, py / top);
    index.push(0, 1 + i, 1 + (i + 1) % outline.length);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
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
  // The door shares a glass export slot with the combiner. A neutral
  // pane transmits the cabin lighting without adding cyan to the shadows.
  const sightGlass = new THREE.MeshBasicMaterial({
    name: 'pressure-door-glass', color: 0xb9bec6, transparent: true, opacity: .048,
    depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
  root.traverse((object) => {
    if (!object.isMesh) return;
    const hull = object.parent?.name === 'exterior';
    const fixedCabin = object.parent?.name === 'interior';
    const streamed = gltf.pageAsset && geometryPages.bind(object, gltf.pageAsset, (geometry) => {
      preparePaint(geometry);
      prepareBakedLight(geometry, fixedCabin);
      if (hull) registerRigidMesh({ isMesh: true, geometry });
    });
    if (hull && !streamed) registerRigidMesh(object);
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
      object.material = object.parent?.name.startsWith('door-2-') ? sightGlass : hudGlass;
      object.renderOrder = 5;
      object.castShadow = false;
      return;
    }
    preparePaint(object.geometry);
    if (prepareBakedLight(object.geometry, object.parent?.name === 'interior')) bakedLight = true;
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
  const standIn = { value: 1 };
  const canopyMaterial = (back) => {
    const material = new THREE.MeshPhysicalMaterial({
      name: back ? 'glass-back' : 'glass-coat', color: 0x000000, metalness: 0, roughness: 0.03,
      transparent: true, opacity: 0.8, depthWrite: !back, side: back ? THREE.BackSide : THREE.FrontSide,
      envMapIntensity: 1.0, premultipliedAlpha: true,
    });
    /* glassInterior weighs the baked stand-in for the flight deck (its
       panorama from the pilot's eye) against the real one drawn behind the
       pane; the frame sets it (main.js). glassBack marks the far panes, which
       only dim what is seen through the canopy a second time. */
    material.userData.cockpitPanorama = probes?.cockpitPanorama ?? null;
    material.userData.glassInterior = standIn;
    material.userData.glassBack = { value: back ? 1 : 0 };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shipAmbient, {
        uGlassInterior: standIn, uGlassBack: material.userData.glassBack,
        uCockpitPano: { value: material.userData.cockpitPanorama },
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGlassPos;\nvarying vec3 vGlassEye;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vGlassPos = position;
          vGlassEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vGlassPos;
          varying vec3 vGlassEye;
          ${berthGLSL}
          ${berthFunctions(false)}
          uniform vec3 uShipHemiUp;
          uniform vec3 uShipHemiGround;
          uniform vec3 uShipWinSky;
          uniform vec3 uShipSunDirWorld;
          uniform vec3 uShipSunColor;
          uniform vec3 uShipPlanetDirWorld;
          uniform vec3 uShipPlanetColor;
          uniform float uShipPlanetCos;
          uniform float uGlassInterior;
          uniform float uGlassBack;
          uniform sampler2D uCockpitPano;`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          ${GLASS_COAT_GLSL}`)
        .replace('#include <opaque_fragment>', 'gl_FragColor = glassOut;')
        .replace('#include <premultiplied_alpha_fragment>', '');
    };
    webgpuPort('ship-surface')?.(material, null, null, true);
    return material;
  };
  const glassCoat = canopyMaterial(false), glassBack = canopyMaterial(true);
  for (const pane of glassPanes) {
    const back = new THREE.Mesh(pane.geometry, glassBack);
    back.name = 'canopy-back';
    back.renderOrder = 6;
    const coat = new THREE.Mesh(pane.geometry, glassCoat);
    coat.name = 'canopy-coat';
    coat.renderOrder = 7;
    pane.parent.add(back, coat);
  }

  /* ------------------------------------------------------------ exterior */
  const extGroup = new THREE.Group();
  extGroup.name = 'exterior';
  const hull = take('exterior');
  const farHull = take('exterior-far');
  farHull.visible = false;
  extGroup.add(hull, farHull);
  /* Two lamps in the header light the door and the sill; the flood reaches
     past the end of the lowered ramp, onto the ground one steps down to. */
  const boardingLights = [];
  for (const [name, x, y, z, power, reach] of [
    ['aft-boarding-light', -1.18, 2.38, 18.84, 11, 6.4], ['aft-boarding-light', 1.18, 2.38, 18.84, 11, 6.4],
    ['aft-ramp-flood', 0, 2.55, 20.90, 42, 15],
  ]) {
    const lamp = new THREE.PointLight(0xffead0, 0, reach, 2);
    lamp.name = name;
    lamp.position.set(x, y, z);
    lamp.userData.power = power;
    boardingLights.push(lamp);
    extGroup.add(lamp);
  }
  const rampPivot = take('ramp');
  extGroup.add(rampPivot);
  const optional = (name) => root.getObjectByName(name) || null;
  /* The ramp is the pressure door. Its inner face and the two actuators are
     lit as part of the hold (baked with it, ramp closed), so they join the
     interior below and ShipView turns them with the ramp (driveRamp). */
  const rampLiner = optional('ramp-liner');
  const rampStruts = ['port', 'stbd']
    .map((side) => ({ body: optional('ramp-strut-' + side), rod: optional('ramp-rod-' + side) }))
    .filter((strut) => strut.body && strut.rod);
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
  // Depth-tested scattering around each actual source. Keep all sprites on
  // the hull layer. Their materials are invisible in clear air.
  const mistLights = [];
  function scatter(pos, color, size, source, gain, z = 0, y = 0) {
    const mat = new THREE.SpriteMaterial({ map: glowTexture, color, transparent: true,
      opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    webgpuPort('sprite-material')?.(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'air-scatter';
    sprite.position.copy(pos);
    sprite.position.z += z;
    sprite.position.y += y;
    sprite.scale.setScalar(size);
    sprite.visible = false;
    sprite.renderOrder = 8;
    extGroup.add(sprite);
    mistLights.push({ sprite, source, gain });
  }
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
    scatter(sprite.position, color, 5 + size * 3.6, sprite, 0.83);
    if (match[1] === 'strobe') strobeGlows.push(sprite);
    if (match[1] === 'landing') {
      const pool = new THREE.PointLight(0xffefd7, 0, 15, 2);
      pool.position.copy(child.position);
      pool.position.y -= 0.4;
      pool.position.z -= 0.7;
      extGroup.add(pool);
      approachLamps.push({ pool, sprite });
      for (let i = 0; i < 10; i++) {
        const d = 0.7 * Math.pow(1.43, i);
        scatter(sprite.position, color, 0.7 + d * 1.03, sprite, 0.58 / (1 + d * 0.16), -d, -0.46 * d);
      }
    }
  }
  /* Drive exhaust: plume volumes and hull lights on both nacelle exits (exhaust.js).
     ext.plumes keeps its old meaning, the meshes that show while the drive runs. */
  const exhaust = createExhaust(engines, extGroup);
  const jets = createReactionJets(root, extGroup);
  for (const mesh of exhaust.meshes) scatter(mesh.position, 0x84baff, 12, null, 0.56, 2.6);
  const plumes = jets ? [...exhaust.meshes, jets.mesh] : exhaust.meshes;
  const glowRings = [];

  /* ------------------------------------------------------------ interior */
  const intGroup = new THREE.Group();
  intGroup.name = 'interior';
  intGroup.add(take('interior'));
  if (rampLiner) intGroup.add(rampLiner);
  for (const strut of rampStruts) intGroup.add(strut.body, strut.rod);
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
    // under the shade, where the lens is: the pool falls on the pillow, not on the wall plate
    light.position.set(0, -0.16, 0.08);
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
  // Everything above the turntable turns with it, the stick on its armrest included.
  seat.userData.swivel = seat.getObjectByName('pilot-seat-swivel') || null;
  if (stick) (seat.userData.swivel || seat).attach(stick);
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
  const screenMaterial = (page, width, height, seed) => {
    const material = makeScreenMaterial(displayTexture(page, width / height), { x: width, y: height }, {
      name: `screen-${page}`, probes, cabinLight: glassMaterial.uniforms.uCabinLight, seed,
    });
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
    const page = screenMaterial(match[2], scale.x, scale.z, kind + 1);
    child.traverse((object) => {
      if (!object.isMesh) return;
      object.material = page;
      bindScreen(object, page, cockpitGroup);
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
  /* The containment field fills the portal the ramp bay opens through. */
  const barrier = new THREE.Mesh(barrierGeometry(dims), barrierMaterial());
  if (dims.rampPortal) barrier.position.set(0, 0, dims.holdEndZ - 0.07);
  else barrier.position.set(0, dims.rampTopY / 2, dims.holdEndZ - 0.07);
  barrier.renderOrder = 8;
  barrier.frustumCulled = false;
  intGroup.add(barrier);

  return {
    ext: { group: extGroup, hull, farHull, rampPivot, rampLiner, rampStruts, wings, louvers, lifts, plumes, glowRings, exhaust, jets, strobes, strobeGlows, mistLights, approachLamps, boardingLights, gear, engines },
    bakedLight,
    int: {
      group: intGroup, barrier, lights, doors: cabinDoors, fans, hook, lightSwitch, lockers, bunkLamps,
      cockpit: { group: cockpitGroup, seat, cassette, glass, screens, lights: [], stick, throttle },
    },
    mats: { ...Object.fromEntries(surface.materials), screens: screenMaterials, glass: glassMaterial, glassCoat, glassBack },
  };
}
