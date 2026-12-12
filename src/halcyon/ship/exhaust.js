// HALCYON VII drive exhaust: the rig that stands the plume volumes, their
// hull lights and the per-frame state on the two nacelle exits.
//
//   shape and state mapping   exhaust-shape.js
//   the integrand             exhaust-shader.js (one source for both backends)
//   WebGPU pipeline           ../../webgpu/world/materials/ship-exhaust-wgsl.js
//
// One material is shared by both nacelles; the port mesh is mirrored in x.
// Each mesh is a small frustum that only supplies the raster footprint: the
// fragment stage intersects the same frustum analytically in emitter space and
// integrates along the camera ray, so the plume is a volume from every angle,
// a camera sitting inside it included.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';
import { EXHAUST_SHAPE, PROXY_STATIONS, exhaustBounds, exhaustLook } from './exhaust-shape.js';
import { EXHAUST_CORE, EXHAUST_LAYOUT, EXHAUST_SHAPE_FN, toGLSL } from './exhaust-shader.js';

// The engine marker is on the crown of the chevron, 31 cm outboard of centre.
const NODE_TO_ORIGIN = [-0.31, 0, 0];

/* Proxy hull.  position = (lateral station -1..1, vertical -1 | 1, ring 0 near |
   0.5 widest | 1 far); the vertex stage places the near ring on the chevron of
   the slit faces and the other two on the current bounds of the plume. */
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

/* Tileable noise, four differently shaped fields in one RGBA8 texture:
     R  rays: ridged, fine across the slit and long along the flow
     G  turbulence, isotropic
     B  slow warp field
     A  fine grain
   Every channel is rank-equalised, so its values are uniform over 0..1 and a
   threshold in the shader means a known fraction of the area.  Seeded hash,
   no Math.random. */
function noiseTexture() {
  const size = 256;
  const count = size * size;
  const data = new Uint8Array(count * 4);
  const hash = (x, y, seed) => {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const value = (u, v, fx, fy, seed) => {
    const x = u * fx, y = v * fy;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const tx = fade(x - x0), ty = fade(y - y0);
    const xa = x0 % fx, xb = (x0 + 1) % fx, ya = y0 % fy, yb = (y0 + 1) % fy;
    const a = hash(xa, ya, seed), b = hash(xb, ya, seed);
    const c = hash(xa, yb, seed), d = hash(xb, yb, seed);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
  // [frequency across, frequency along, weight]; ridged folds each octave about its middle
  const fields = [
    { ridged: true, octaves: [[16, 1, 0.50], [32, 2, 0.32], [64, 3, 0.18]] },
    { ridged: false, octaves: [[5, 5, 0.50], [10, 10, 0.30], [20, 20, 0.20]] },
    { ridged: false, octaves: [[2, 2, 0.55], [4, 4, 0.30], [8, 8, 0.15]] },
    { ridged: false, octaves: [[16, 16, 0.45], [32, 32, 0.33], [64, 64, 0.22]] },
  ];
  const plane = new Float32Array(count);
  const order = new Uint32Array(count);
  fields.forEach(({ ridged, octaves }, channel) => {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        let sum = 0;
        for (let o = 0; o < octaves.length; o++) {
          const [fx, fy, weight] = octaves[o];
          const n = value(i / size, j / size, fx, fy, 101 + channel * 17 + o * 5);
          sum += weight * (ridged ? 1 - Math.abs(2 * n - 1) : n);
        }
        plane[j * size + i] = sum;
      }
    }
    for (let k = 0; k < count; k++) order[k] = k;
    order.sort((a, b) => plane[a] - plane[b]);
    for (let rank = 0; rank < count; rank++) {
      data[order[rank] * 4 + channel] = Math.round(255 * rank / (count - 1));
    }
  });
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.name = 'engine exhaust noise';
  texture.needsUpdate = true;
  return texture;
}

const UNIFORM_GLSL = EXHAUST_LAYOUT.map(([name, type]) => `uniform ${type.replace('f', '')} ${name};`).join('\n');

function exhaustMaterial(noise) {
  const uniforms = { uNoise: { value: noise } };
  for (const [name] of EXHAUST_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const material = new THREE.ShaderMaterial({
    name: 'engine exhaust',
    uniforms,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${UNIFORM_GLSL}
      varying vec3 vLocal;
      varying vec3 vCamLocal;
      varying float vSide;
      ${toGLSL(EXHAUST_SHAPE_FN)}
      void main() {
        float toMid = clamp(position.z * 2.0, 0.0, 1.0);
        float toFar = clamp(position.z * 2.0 - 1.0, 0.0, 1.0);
        float xn = position.x * BX0;
        vec3 nearP = vec3(xn, position.y * BY0, chevron(clamp(xn, -HW, HW)) - CAP_INSET);
        float zm = TAPER * uBox.z;
        float fm = (zm - Z_NEAR) / (uBox.z - Z_NEAR);
        vec3 midP = vec3(position.x * mix(BX0, uBox.x, fm), position.y * mix(BY0, uBox.y, fm), zm);
        vec3 farP = vec3(position.x * uBox.x, position.y * uBox.w, uBox.z);
        vec3 local = mix(mix(nearP, midP, toMid), farP, toFar);
        vec4 world = modelMatrix * vec4(local, 1.0);
        vec3 bx = modelMatrix[0].xyz;
        vec3 by = modelMatrix[1].xyz;
        vec3 bz = modelMatrix[2].xyz;
        vec3 delta = cameraPosition - modelMatrix[3].xyz;
        vCamLocal = vec3(dot(delta, bx), dot(delta, by), dot(delta, bz))
          / max(vec3(dot(bx, bx), dot(by, by), dot(bz, bz)), vec3(1e-8));
        vLocal = local;
        // -1 on the mirrored port nacelle: world-space bends flip with it;
        // magnitude 2 signals that the camera sits inside the frustum.
        float len = uBox.z;
        float kx = (uBox.x - BX0) / (len - Z_NEAR);
        float ky = (uBox.y - BY0) / (len - Z_NEAR);
        float kt = (BY0 + ky * (zm - Z_NEAR) - uBox.w) / (len - zm);
        float cx = BX0 + kx * (vCamLocal.z - Z_NEAR);
        float cy = min(BY0 + ky * (vCamLocal.z - Z_NEAR), uBox.w + kt * (len - vCamLocal.z));
        bool camInside = vCamLocal.z >= Z_NEAR - 0.08 && vCamLocal.z <= len + 0.08
          && abs(vCamLocal.x) <= cx + 0.08 && abs(vCamLocal.y) <= cy + 0.08;
        vSide = sign(dot(cross(bx, by), bz)) * (camInside ? 2.0 : 1.0);
        vec4 clip = projectionMatrix * viewMatrix * world;
        gl_Position = clip;
        #include <logdepthbuf_vertex>
        /* A camera inside the plume sees the bay through the near cap, which
           lies just behind the slit faces: test it a little nearer the camera,
           so the gas between the two is not lost against the hull. */
        vec3 toCamLocal = vCamLocal - local;
        float axial = abs(toCamLocal.z) / max(length(toCamLocal), 1e-4);
        float pull = (1.0 - toMid) * CAP_BIAS * smoothstep(0.35, 0.8, axial);
        vec3 toCam = cameraPosition - world.xyz;
        float camDistance = length(toCam);
        pull = min(pull, 0.5 * camDistance);
        vec4 pulled = projectionMatrix * viewMatrix
          * vec4(world.xyz + toCam / max(camDistance, 1e-4) * pull, 1.0);
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          vFragDepth = 1.0 + pulled.w;
        #else
          gl_Position.z = pulled.z / pulled.w * clip.w;
        #endif
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uNoise;
      ${UNIFORM_GLSL}
      varying vec3 vLocal;
      varying vec3 vCamLocal;
      varying float vSide;
      vec4 noiseAt(vec2 uv, float lod) {
        return textureLod(uNoise, uv, lod);
      }
      ${toGLSL(EXHAUST_SHAPE_FN + EXHAUST_CORE)}
      void main() {
        #include <logdepthbuf_fragment>
        if (!gl_FrontFacing && abs(vSide) < 1.5) discard;
        vec3 ray = vLocal - vCamLocal;
        float rayLength = length(ray);
        if (rayLength < 1e-4) discard;
        float lod = clamp(log2(max(rayLength, 1.0) * 0.025), 0.0, 5.0);
        vec4 radiance = exhaustRadiance(vCamLocal, ray / rayLength, gl_FragCoord.xy, lod, sign(vSide),
          gl_FrontFacing ? 0.0 : 1.0);
        if (max(radiance.r, max(radiance.g, radiance.b)) < 2e-4) discard;
        gl_FragColor = radiance;
      }`,
  });
  webgpuPort('ship-exhaust')?.(material);
  return material;
}

const TAU = Math.PI * 2;
// Linear RGB.  A warm white core against the hull's ice accent, cooling through
// azure to indigo in vacuum; in air the whole envelope leans toward the violet
// of ionised nitrogen, which also keeps it apart from a blue sky.
const COLOR_CORE = [1.0, 0.93, 0.84];
const COLOR_BODY = [0.08, 0.34, 1.0];
const COLOR_TAIL_VACUUM = [0.16, 0.12, 0.90];
const COLOR_BODY_AIR = [0.095, 0.48, 1.0];
const COLOR_TAIL_AIR = [0.36, 0.32, 0.95];
const COLOR_LIGHT = new THREE.Color().setRGB(0.36, 0.60, 1.0);

/**
 * Build the exhaust rig for the given `engine-N` nodes and add it to `parent`.
 * `rig.update(dt, input)` drives it; `rig.meshes` are the plume volumes.
 */
export function createExhaust(engines, parent) {
  const geometry = proxyGeometry();
  const material = exhaustMaterial(noiseTexture());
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
       the light count (and with it the WebGL light program) never changes. */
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
    meshes, lights, material, look,
    visible: false,
    thrust: 0,
    air: 0,
    slitGlow: 0,
    igniteAge: 10,
    igniteArmed: true,
    clock: 0,
    phaseCoarse: 0,
    phaseFine: 0,
    phaseStreak: 0,
    /**
     * input: { power 0.1..1.7, boost 0..1, surge 0..1, air 0..1, parked,
     *          deflectX, deflectY -0.6..0.6 }
     */
    update(dt, input) {
      const step = Math.max(0, dt);
      const visible = !input.parked || input.power > 0.032;
      if (visible !== rig.visible) {
        rig.visible = visible;
        for (const mesh of meshes) mesh.visible = visible;
      }
      const power = input.power;
      const thrust = Math.min(1, Math.max(0, (power - 0.1) / 1.5));
      rig.thrust = thrust;
      // Air density settles over a second or so: no pop crossing the edge of space.
      const airTarget = Math.min(1, Math.max(0, input.air * 1.5));
      rig.air += (airTarget - rig.air) * (1 - Math.exp(-step * 1.8));
      exhaustLook(thrust, input.boost, rig.air, look);
      // Hot standby keeps the injector lips visible without an apparent
      // eight-metre burn while braking, sliding sideways or waiting in A01.
      const spool = Math.min(1, Math.max(0, power / 0.1))
        * (0.08 + 0.92 * THREE.MathUtils.smoothstep(power, 0.1, 0.31));

      /* Ignition: one hard kick starts a pressure front that runs down the plume. */
      if (input.surge > 0.42 && rig.igniteArmed) {
        rig.igniteAge = 0;
        rig.igniteArmed = false;
      } else if (input.surge < 0.12) {
        rig.igniteArmed = true;
      }
      rig.igniteAge = Math.min(10, rig.igniteAge + step);
      const frontAmp = Math.exp(-rig.igniteAge * 3.2);
      const flash = Math.exp(-rig.igniteAge * 8.5);

      rig.clock = (rig.clock + step) % 64;
      rig.phaseCoarse = (rig.phaseCoarse + step * look.flowCoarse * 0.045) % 1;
      rig.phaseFine = (rig.phaseFine + step * look.flowFine * 0.13) % 1;
      rig.phaseStreak = (rig.phaseStreak + step * look.flowCoarse * 0.012) % 1;
      const t = rig.clock;
      // idle breathes slowly; under thrust only a faint combustion shimmer is left
      const breath = 1 + (1 - thrust) * 0.07 * Math.sin(TAU * 0.3125 * t)
        + 0.022 * Math.sin(TAU * 11.0 * t) * Math.sin(TAU * 2.6875 * t);

      const length = look.length;
      // world-space lateral and vertical drift of the far end, metres
      const bendX = input.deflectX * length * 0.22;
      const bendY = input.deflectY * length * 0.22;
      exhaustBounds(look, bendX, bendY, 0.63 * frontAmp, bounds);
      halfResBounds.minX = -bounds.farX;
      halfResBounds.maxX = bounds.farX;
      halfResBounds.minY = -bounds.farY;
      halfResBounds.maxY = bounds.farY;
      halfResBounds.minZ = EXHAUST_SHAPE.nearZ;
      halfResBounds.maxZ = length;
      u.uBox.value.set(bounds.farX, bounds.farY, length, bounds.endY);
      u.uSpread.value.set(look.spreadSheet, look.spreadBody, look.spreadSide, look.bodySigma);
      u.uDecay.value.set(1 / look.coreLength, 1 / look.bodyLength,
        look.coreGain * spool * (1 + 1.6 * flash), look.bodyGain * spool * (1 + 0.8 * flash));
      u.uFlow.value.set(rig.phaseCoarse, rig.phaseFine, look.turbulence, look.striation);
      u.uShock.value.set(look.shock, 1 / look.cellLength,
        0.3 * Math.sin(TAU * 1.171875 * t) + 0.12 * Math.sin(TAU * 4.5 * t), look.ceiling);
      u.uIgnite.value.set(1.5 + 62 * rig.igniteAge, 0.9 * frontAmp, 1.0 + 7 * rig.igniteAge, look.faceGain);
      u.uDeflect.value.set(bendX, bendY, breath, rig.phaseStreak);
      u.uColCore.value.set(COLOR_CORE[0], COLOR_CORE[1], COLOR_CORE[2], look.sheetCool);
      const a = rig.air;
      u.uColBody.value.set(
        COLOR_BODY[0] + (COLOR_BODY_AIR[0] - COLOR_BODY[0]) * a,
        COLOR_BODY[1] + (COLOR_BODY_AIR[1] - COLOR_BODY[1]) * a,
        COLOR_BODY[2] + (COLOR_BODY_AIR[2] - COLOR_BODY[2]) * a, look.veil);
      u.uColTail.value.set(
        COLOR_TAIL_VACUUM[0] + (COLOR_TAIL_AIR[0] - COLOR_TAIL_VACUUM[0]) * a,
        COLOR_TAIL_VACUUM[1] + (COLOR_TAIL_AIR[1] - COLOR_TAIL_VACUUM[1]) * a,
        COLOR_TAIL_VACUUM[2] + (COLOR_TAIL_AIR[2] - COLOR_TAIL_VACUUM[2]) * a, look.coolCeiling);

      const glow = visible ? spool * breath : 0;
      rig.slitGlow = look.slitGlow * glow * (1 + 1.2 * flash);
      const intensity = look.light * glow * (1 + 2.2 * flash);
      for (const light of lights) light.intensity = intensity;
    },
  };
  return rig;
}
