// HALCYON VII drive exhaust: the rig that stands the plume volumes, their hull
// lights and the per-frame state on the two nacelle exits.
//
//   what each cell burns      exhaust-cells.js
//   shape and state mapping   exhaust-shape.js
//   the gas and the hot metal exhaust-shader.js
//   WebGPU pipeline           ../../webgpu/world/materials/ship-exhaust-wgsl.js
//
// One material is shared by both nacelles; the port mesh is mirrored in x.
// Each mesh is a small frustum that only supplies the raster footprint: the
// fragment stage intersects the same frustum analytically in emitter space and
// integrates along the camera ray, so the plume is a volume from every angle,
// a camera sitting inside it included.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';
import { DEPTH, DriveCells, WIDTH } from './exhaust-cells.js';
import { EXHAUST_SHAPE, PROXY_STATIONS, exhaustBounds, exhaustLook } from './exhaust-shape.js';
import { EXHAUST_LAYOUT } from './exhaust-shader.js';

// The engine marker is on the crown of the chevron, 31 cm outboard of centre.
const NODE_TO_ORIGIN = [-0.31, 0, 0];

/* Proxy hull.  position = (lateral station -1..1, vertical -1 | 1, ring 0 near |
   0.5 widest | 1 far); the vertex stage places the rings on the current bounds
   of the plume. */
function proxyGeometry() {
  const n = PROXY_STATIONS.length;
  const positions = [];
  const rings = [0, 0.5, 1];
  for (const ring of rings) {
    for (const v of [-1, 1]) {
      for (const u of PROXY_STATIONS) positions.push(u, v, ring);
    }
  }
  const last = rings.length - 1;
  const at = (ring, top, i) => ring * 2 * n + top * n + i;
  const indices = [];
  const quad = (a, b, c, d) => indices.push(a, c, b, a, d, c);   // outward faces wind counter-clockwise
  for (let k = 0; k < last; k++) {
    for (let i = 0; i < n - 1; i++) {
      quad(at(k, 1, i), at(k, 1, i + 1), at(k + 1, 1, i + 1), at(k + 1, 1, i));   // top
      quad(at(k, 0, i + 1), at(k, 0, i), at(k + 1, 0, i), at(k + 1, 0, i + 1));   // bottom
    }
    quad(at(k, 0, 0), at(k, 1, 0), at(k + 1, 1, 0), at(k + 1, 0, 0));                 // inboard
    quad(at(k, 1, n - 1), at(k, 0, n - 1), at(k + 1, 0, n - 1), at(k + 1, 1, n - 1)); // outboard
  }
  for (let i = 0; i < n - 1; i++) {
    quad(at(0, 0, i), at(0, 0, i + 1), at(0, 1, i + 1), at(0, 1, i));                 // near cap
    quad(at(last, 0, i + 1), at(last, 0, i), at(last, 1, i), at(last, 1, i + 1));     // far cap
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  // The real extent is set in the vertex stage; never cull on these numbers.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 20), 60);
  geometry.name = 'engine exhaust frustum';
  return geometry;
}

function exhaustMaterial(cells) {
  const uniforms = { uCells: { value: cells } };
  for (const [name] of EXHAUST_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const material = new THREE.ShaderMaterial({
    name: 'engine exhaust',
    uniforms,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
    side: THREE.BackSide,
    forceSinglePass: true,
  });
  webgpuPort('ship-exhaust')?.(material);
  return material;
}

const COLOR_LIGHT = new THREE.Color().setRGB(0.36, 0.60, 1.0);
const COLOR_RICH = new THREE.Color().setRGB(0.95, 0.72, 0.62);
const TAU = Math.PI * 2;
const SHIMMER = 24;      // metres: as far as the plume is worked out pixel by pixel (fullResWithin)
const _at = new THREE.Vector3();

/**
 * Build the exhaust rig for the given `engine-N` nodes and add it to `parent`.
 * `rig.update(dt, input)` drives it; `rig.meshes` are the plume volumes.
 */
export function createExhaust(engines, parent) {
  const cells = new DriveCells(7, THREE.DataUtils.toHalfFloat, Uint16Array);
  const history = new THREE.DataTexture(cells.flow, WIDTH, DEPTH, THREE.RGBAFormat, THREE.HalfFloatType);
  history.magFilter = history.minFilter = THREE.LinearFilter;
  history.name = 'what the drives burned';
  history.needsUpdate = true;
  const geometry = proxyGeometry();
  const material = exhaustMaterial(history);
  const meshes = [];
  const lights = [];
  for (const engine of engines) {
    const side = engine.x < 0 ? -1 : 1;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'engine-exhaust-volume';
    mesh.position.set(engine.x + side * NODE_TO_ORIGIN[0], engine.y + NODE_TO_ORIGIN[1], engine.z + NODE_TO_ORIGIN[2]);
    mesh.scale.set(side, 1, 1);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    mesh.visible = false;
    parent.add(mesh);
    meshes.push(mesh);
    /* One lamp per nacelle, always present: its intensity follows the drive, so
       the light count (and with it the light program) never changes. */
    const light = new THREE.PointLight(COLOR_LIGHT, 0, 26, 2);
    light.name = 'engine-exhaust-light';
    light.position.set(mesh.position.x, mesh.position.y + 0.05, mesh.position.z + 1.35);
    parent.add(light);
    lights.push(light);
  }

  const u = material.uniforms;
  const look = {};
  const bounds = {};
  const halfResBounds = material.userData.halfResBounds = {
    minX: -EXHAUST_SHAPE.nearHalfX, maxX: EXHAUST_SHAPE.nearHalfX,
    minY: -EXHAUST_SHAPE.nearHalfY, maxY: EXHAUST_SHAPE.nearHalfY,
    minZ: EXHAUST_SHAPE.nearZ, maxZ: 8,
  };
  const rig = {
    meshes, lights, material, look, cells,
    visible: false,
    thrust: 0,
    air: 0,
    clock: 0,
    frame: 0,
    drift: [0, 0, 0],
    fresh: true,
    /** Whether hot gas stands before this eye, close enough to see the air shake over it. */
    shimmers(eye) {
      const near = rig.visible && rig.air > 0.05 && cells.mean > 0.01
        && meshes.some((mesh) => mesh.getWorldPosition(_at).distanceTo(eye) < SHIMMER);
      u.uMetal.value.w = near ? 1 : 0;
      return near;
    },
    /** Cold and dark, as after a long time on the pad. */
    reset() {
      cells.reset();
      rig.air = 0; rig.clock = 0; rig.fresh = true;
      rig.drift.fill(0);
    },
    /**
     * input: { power 0.1..1.7, boost 0..1, air 0..1, kick 0..1, parked,
     *          deflectX, deflectY -0.6..0.6 }
     */
    update(dt, input) {
      const step = Math.max(0, dt);
      const lit = !input.parked;
      const thrust = Math.min(1, Math.max(0, (input.power - 0.1) / 1.5));
      rig.thrust = thrust;
      const airTarget = Math.min(1, Math.max(0, input.air * 1.5));
      // The first state she is seen in has been going on for a while.
      if (rig.fresh) {
        rig.fresh = false; rig.air = airTarget;
        if (lit && step < 0.2) cells.settle(thrust);
      }
      // Air density settles over a second or so: no pop crossing the edge of space.
      rig.air += (airTarget - rig.air) * (1 - Math.exp(-step * 1.8));
      cells.step(step, lit, thrust);
      history.needsUpdate = true;

      const visible = lit || cells.mean > 0.002 || cells.metal > 0.03;
      if (visible !== rig.visible) {
        rig.visible = visible;
        for (const mesh of meshes) mesh.visible = visible;
      }
      if (!visible) {
        for (const light of lights) light.intensity = 0;
        return;
      }
      exhaustLook(thrust, input.boost, rig.air, look, input.kick);
      rig.clock = (rig.clock + step) % 64;
      const drift = rig.drift;
      drift[0] = (drift[0] + step * look.drift * 0.115 * 0.6) % 1;
      drift[1] = (drift[1] + step * look.drift * 0.30) % 1;
      drift[2] = (drift[2] + step * look.drift * 0.02) % 1;
      const t = rig.clock;

      const length = look.length;
      // world-space lateral and vertical drift of the far end, metres
      const bendX = input.deflectX * length * 0.22;
      const bendY = input.deflectY * length * 0.22;
      exhaustBounds(look, bendX, bendY, 0, bounds);
      halfResBounds.minX = -bounds.farX;
      halfResBounds.maxX = bounds.farX;
      halfResBounds.minY = -bounds.farY;
      halfResBounds.maxY = bounds.farY;
      halfResBounds.maxZ = length;
      u.uBox.value.set(bounds.farX, bounds.farY, length, bounds.endY);
      u.uFlow.value.set(1 / look.speed, cells.behind / cells.rate, rig.air, thrust);
      u.uJet.value.set(1 / look.jetLength, look.fan, look.soft, look.lattice);
      u.uBody.value.set(1 / look.bodyLength, look.spreadBody, look.spreadSide, look.bodyGain);
      u.uShock.value.set(look.shock, 1 / look.cellLength,
        0.3 * Math.sin(TAU * 1.171875 * t) + 0.12 * Math.sin(TAU * 4.5 * t), look.turbulence);
      u.uDrift.value.set(drift[0], drift[1], drift[2], look.faceGain);
      u.uBend.value.set(bendX, bendY, look.veil, 1);
      u.uMetal.value.set(cells.metal * (1 - .3 * Math.min(1, cells.mean * 2)), rig.frame = (rig.frame + 1) % 16, rig.air * Math.min(1, cells.mean * 5), u.uMetal.value.w);

      const fire = cells.glow, flash = cells.spark;
      for (const light of lights) {
        light.color.lerpColors(COLOR_LIGHT, COLOR_RICH, Math.min(1, cells.rich));
        light.intensity = look.light * fire + 5 * flash;
      }
    },
  };
  return rig;
}
