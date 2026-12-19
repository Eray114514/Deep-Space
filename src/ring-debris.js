import * as THREE from 'three';
import { makeRng } from './rng.js';
import { webgpuPort } from './webgpu/registry.js';
import { dustVertex, dustFragment, debrisVertex, debrisFragment } from './ring-debris-shaders.js';

// Independent populations, in metres. The long radii carry distant parallax,
// not enlarged copies of the foreground rocks. Periods deliberately differ.
//             count   half-width   scale   depth  subdivisions
const BELTS = [
  ['wake',    58000,     74000,     38.0,   245,     0],
  ['drift',   36000,     22600,     17.0,   230,     0],
  ['rubble',  17800,      4830,      5.7,   165,     1],
  ['blocks',   1560,      2190,     11.0,   142,     4],
  ['shards',   7000,      1010,      1.8,   128,     2],
  ['gravel',  14500,       346,      0.48,   96,     2],
];

function debrisGeometry(spec, [name, count, extent, scale, depth, detail]) {
  const rand = makeRng(spec.seed + ':belt:' + name);
  const base = new THREE.IcosahedronGeometry(1, detail);
  const src = base.attributes.position;
  // Weld corners before upload. Faces get their cut normals in the fragment
  // shader. Each instance distorts this hull again, without opening seams.
  const index = [], vertices = [], ids = new Map();
  for (let i = 0; i < src.count; i++) {
    const x = src.getX(i), y = src.getY(i), z = src.getZ(i);
    const key = [x, y, z].join(',');
    if (!ids.has(key)) {
      ids.set(key, ids.size);
      const r = 0.88 + 0.12 * rand();
      vertices.push(x * r, y * r, z * r);
    }
    index.push(ids.get(key));
  }
  base.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const cell = new Float32Array(count * 4);
  const spin = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // A dense core with sparse ejecta above and below the mid-plane.
    const y = (rand() + rand() + rand() - 1.5) * depth;
    cell.set([rand(), y, rand(), scale * (0.32 + 2.35 * rand() ** 3)], i * 4);
    spin.set([rand() * 6.283, rand() * 6.283, rand(), rand()], i * 4);
  }
  geometry.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 4));
  geometry.setAttribute('spin', new THREE.InstancedBufferAttribute(spin, 4));
  geometry.instanceCount = count;
  return geometry;
}

export class RingDebrisField {
  constructor(spec, { axisQuat, uniforms }) {
    this.spec = spec;
    this.uniforms = uniforms;
    this.layers = [];
    this.dust = null;
    this.mesh = new THREE.Group();
    this.mesh.name = 'Orbital debris';
    this.mesh.visible = false;
    if (axisQuat) this.mesh.quaternion.copy(axisQuat);
    this.inverse = this.mesh.quaternion.clone().invert();
    this.camera = new THREE.Vector3();
  }

  addBelt(belt) {
    const uniforms = {
      ...this.uniforms,
      uCell: { value: new THREE.Vector3(0, 0, belt[2]) },
      uBeltEye: { value: this.camera },
    };
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader: debrisVertex, fragmentShader: debrisFragment,
    });
    webgpuPort('ring-debris')?.(material);
    const part = new THREE.Mesh(debrisGeometry(this.spec, belt), material);
    part.name = 'Ring ' + belt[0];
    part.frustumCulled = false;
    this.mesh.add(part);
    return part;
  }

  addDust(uniforms) {
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader: dustVertex, fragmentShader: dustFragment,
      transparent: true, depthWrite: false, side: THREE.BackSide,
    });
    webgpuPort('ring-dust')?.(material);
    const dust = new THREE.Mesh(new THREE.BoxGeometry(110000, 110000, 110000), material);
    dust.name = 'Ring dust';
    dust.frustumCulled = false;
    dust.renderOrder = 3;
    this.mesh.add(dust);
    return dust;
  }

  update(eye) {
    const { innerR, outerR } = this.spec;
    const c = this.camera.copy(eye).applyQuaternion(this.inverse);
    const r = Math.hypot(c.x, c.z);
    const range = Math.max(Math.abs(c.y), innerR - r, r - outerR);
    this.mesh.visible = range < BELTS[0][2] && this.uniforms.uOpacity.value > 0;
    if (!this.mesh.visible) return;
    // Keep metre-scale geometry camera-relative. The double precision
    // remainder below pins every cell to the planet even at large radii.
    this.mesh.position.copy(eye);
    for (let i = 0; i < BELTS.length; i++) {
      const extent = BELTS[i][2];
      let part = this.layers[i];
      if (range >= extent) {
        if (part) part.visible = false;
        continue;
      }
      if (!part) {
        part = this.addBelt(BELTS[i]);
        this.layers[i] = part;
      }
      part.visible = true;
      const period = 2 * extent;
      part.material.uniforms.uCell.value.set(c.x % period / period, c.z % period / period, extent);
    }
    this.dust ??= this.addDust(this.layers[0].material.uniforms);
    this.dust.visible = range < 54000;
  }

  dispose() {
    for (const part of this.mesh.children) {
      part.geometry.dispose();
      part.material.dispose();
    }
    this.layers.length = 0;
    this.dust = null;
    this.mesh.clear();
    this.mesh.visible = false;
  }
}
