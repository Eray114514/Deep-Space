import * as THREE from 'three';
import { hash3i, hashFloat, strHash32 } from '../rng.js';
import { smoothstep } from '../noise.js';
import { THREE_LIGHTING_WGSL } from '../webgpu/world/three-chunks-wgsl.js';

export const V = THREE.Vector3;
export const tau = 2 * Math.PI;
export const ramp = smoothstep;
const dir = new V();

// groundAt reuses its result. Only keep scalars, never the sample itself.
export function habitat(p, point) {
  dir.copy(point).normalize();
  const g = p.landform ? p.groundAt(dir) : null;
  const h = g ? g.h : p.height(dir);
  const shore = h - p.seaLevel, river = g?.river ?? 1e5, marsh = g?.marsh ?? 0;
  const level = g?.level ?? -1e9, steep = g?.steep ?? 0;
  const water = Math.max(p.hasLiquid ? p.seaLevel : -1e9, river < 0 ? level : -1e9);
  const wet = marsh > 0.25 || river < 20;
  const moisture = p.landMoisture(dir);
  const wood = p.woodlandCover(dir, p.landT(h), moisture, p.fullMaxFreq);
  return { h, top: Math.max(h, water), water, shore, river, wet, marsh, wood, steep, moisture };
}

// Intersect a jittered cubic lattice with the spherical surface. No seams at
// poles, no re-seeding when the camera turns, no large coordinates in shaders.
export class Patches {
  constructor(name, step, reach, plant) {
    this.name = name;
    this.delay = ({ strand:2, birds:4, pollinators:6, meadow:8, crests:10 })[name] ?? 0;
    this.step = step;
    this.reach = reach;
    this.plant = plant;
    this.last = new V();
    this.cells = new Map();
    this.pending = [];
    this.cursor = 0;
    this.items = [];
  }

  populate(f) {
    // Defer terrain, drainage and woodland probes. Interactive frames use
    // fixed quotas so sampling order never depends on machine speed.
    const { pending, cells } = this;
    const quota = this.name==='birds' ? 1 : this.name==='strand' ? 2 : 4;
    const limit = f.probeAge<=this.delay+9 ? 1 : quota;
    // A free photo camera is interactive and must share the flight budget.
    // Only the offline capture driver needs every site on the first frame.
    const end = f.capture ? pending.length : Math.min(pending.length,this.cursor+limit);
    while (this.cursor<end) {
      const { key, axis } = pending[this.cursor++];
      const east = new V(-axis.z, 0, axis.x).normalize();
      const north = new V().crossVectors(axis, east);
      const item = this.plant(f.p, { key, axis, east, north, ...habitat(f.p, axis) }) || null;
      cells.set(key,item);
      if (item) this.items.push(item);
    }
    return this.items;
  }

  around(f) {
    if (!f.capture && f.probeAge<=this.delay) return [];
    const { p, up } = f, { step, reach } = this;
    const here = dir.copy(up).multiplyScalar(p.R);
    if (this.p !== p) {
      this.cells.clear();
      this.seed = strHash32(p.seed + ':life:' + this.name);
      this.p = p;
    } else if (this.last.distanceToSquared(here) < (step * 0.18) ** 2) return this.populate(f);
    this.last.copy(here);
    const { x, y, z } = this.last;
    const r = reach + 0.18 * step, n = Math.ceil(r / step + 0.75);
    const a = Math.round(x / step), b = Math.round(y / step), c = Math.round(z / step);
    const keep = new Map();
    this.items.length = this.pending.length = this.cursor = 0;
    for (let i = a - n; i <= a + n; i++) for (let j = b - n; j <= b + n; j++) for (let k = c - n; k <= c + n; k++) {
      const dx = i * step - x, dy = j * step - y, dz = k * step - z;
      if (dx * dx + dy * dy + dz * dz > (r + 1.16 * step) ** 2) continue;
      const key = hash3i(i, j, k, this.seed);
      const px = (i + hashFloat(key) - 0.5) * step;
      const py = (j + hashFloat(key, 1) - 0.5) * step;
      const pz = (k + hashFloat(key, 2) - 0.5) * step;
      const d = Math.sqrt(px * px + py * py + pz * pz);
      if (Math.abs(d - p.R) > step * 0.5) continue;
      const s = p.R / d;
      if ((px * s - x) ** 2 + (py * s - y) ** 2 + (pz * s - z) ** 2 > r * r) continue;
      let item = this.cells.get(key);
      if (item === undefined) {
        const axis = new V(px, py, pz).normalize();
        this.pending.push({ key, axis, d:dx*dx+dy*dy+dz*dz });
      }
      keep.set(key, item);
      if (item) this.items.push(item);
    }
    this.cells = keep;
    if (!f.capture) this.pending.sort((a,b)=>a.d-b.d);
    return this.populate(f);
  }
}

export function geometry(points, indices) {
  const shape = new THREE.InstancedBufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shape.setIndex(indices);
  return shape;
}

export const blend = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

export function meshFor(parent, name, geo, port, uniforms = {}) {
  const material = new THREE.ShaderMaterial({ uniforms, side: THREE.DoubleSide, transparent: true });
  material.name = 'life-' + name;
  material.userData.wgslWorld = {
    uniforms, textures: [], phase: 'transparent', castShadow: false,
    // (what one sees through takes nothing from the light that the ground behind it is given)
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend, decal: true }, ...port,
  };
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.visible = false;
  parent.add(mesh);
  return mesh;
}

// All positions relative to the camera in planet axes. The parent supplies
// the planet rotation. Even a millimetre survives at astronomical distances.
export class Batch {
  constructor(parent, name, shape, max, shader, write = false, finish = fragment) {
    this.streams = ['origin', 'along', 'over', 'motion', 'pigment'].map(key => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      shape.setAttribute(key, a);
      return a;
    });
    this.mesh = meshFor(parent, name, shape, {
      attributes: ['position','origin','along','over','motion','pigment',
        ...(shape.attributes.detail ? ['detail'] : [])].map(key => [key]), code: lit + shader + finish,
      layout: [['up', 'vec4f']], state: { depthTest: true, depthWrite: write, cullMode: 'none', blend, decal: !write },
    }, { up: { value: new THREE.Vector4() } });
    this.max = max;
    this.count = 0;
  }

  emit(pos, size, forward, bank, right, opacity, a, b, c, d, r, g, blue, glow = 0) {
    if (this.count >= this.max || opacity < 0.003) return;
    const i = this.count++, s = this.streams;
    s[0].setXYZW(i, pos.x, pos.y, pos.z, size);
    s[1].setXYZW(i, forward.x, forward.y, forward.z, bank);
    s[2].setXYZW(i, right.x, right.y, right.z, opacity);
    s[3].setXYZW(i, a, b, c, d);
    s[4].setXYZW(i, r, g, blue, glow);
  }

  finish(up) {
    const m = this.mesh;
    m.visible = this.count > 0;
    if (m.visible) {
      m.material.uniforms.up.value.set(up.x, up.y, up.z, 0);
      m.geometry.instanceCount = this.count;
      for (const stream of this.streams) stream.needsUpdate = true;
    }
    this.count = 0;
  }
}

const lit = THREE_LIGHTING_WGSL + /* wgsl */`
struct Field { up: vec4f }
@group(2) @binding(0) var<uniform> U: Field;
struct In {
  @location(0) p: vec3f,
  @location(1) pos: vec4f,
  @location(2) f: vec4f,
  @location(3) r: vec4f,
  @location(4) gait: vec4f,
  @location(5) color: vec4f,
}
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) eye: vec3f,
  @location(1) color: vec4f,
  @location(2) shadow: vec4f,
  @location(3) optical: vec3f,
  @location(4) uv: vec2f,
}
fn placed(at: vec3f, color: vec3f, alpha: f32, glow: f32, transmission: f32, soft: f32, uv: vec2f) -> Out {
  var o: Out;
  let world = object.modelMatrix * vec4f(at, 1.0);
  let view = object.modelViewMatrix * vec4f(at, 1.0);
  o.clip = frame.projectionMatrix * view;
  o.eye = -view.xyz;
  o.color = vec4f(color, alpha);
  if (lights.numDirectionalShadows > 0u) { o.shadow = lights.directionalShadowMatrix[0] * world; }
  o.optical = vec3f(glow, transmission, soft);
  o.uv = uv;
  return o;
}
`;

export const fragment = /* wgsl */`
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let n = cross(dpdx(i.eye), dpdy(i.eye));
  let normal = n * inverseSqrt(max(1e-20, dot(n,n))) * select(-1.0, 1.0, dot(n,i.eye) >= 0.0);
  let v = normalize(i.eye);
  var illumination = lights.ambientLightColor;
  for (var k = 0u; k < lights.numHemisphereLights; k++) {
    illumination += getHemisphereLightIrradiance(lights.hemisphereLights[k], normal);
  }
  for (var k = 0u; k < lights.numDirectionalLights; k++) {
    let sun = getDirectionalLightInfo(lights.directionalLights[k]);
    var shade = 1.0;
    if (k < lights.numDirectionalShadows && object.receiveShadow > 0.5) {
      let m = lights.directionalLightShadows[0];
      shade = getShadow(m.shadowMapSize, m.shadowIntensity, m.shadowBias, m.shadowRadius, i.shadow, fragCoordGL(i.clip));
    }
    let facing = dot(normal, sun.direction);
    illumination += sun.color * shade * (saturate(facing) + saturate(-facing) * i.optical.y * (0.25 + 0.75 * pow(saturate(dot(-v, sun.direction)),4.0)));
  }
  let color = i.color.rgb * (illumination * RECIPROCAL_PI + i.optical.x);
  let coverage = i.color.a * mix(1.0, exp(-5.0 * dot(i.uv,i.uv)), i.optical.z);
  return vec4f(applyFog(color, i.eye.z) * coverage, coverage);
}
`;
