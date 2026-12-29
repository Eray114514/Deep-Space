import { textureLoader } from './binary-asset.js';
import * as THREE from 'three';
import { CloseChips, refineHull, shapeHull } from './ring-chip-hull.js';
import { makeRng } from './rng.js';
import { webgpuPort } from './webgpu/registry.js';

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

// The terrain library ships these CC0 scans as linear channel data.
// Use neutral texels until the optional images are decoded.
function scan(name, neutral, owner) {
  const tile = new THREE.DataTexture(new Uint8Array([...neutral, 255]), 1, 1);
  tile.needsUpdate = true;
  const uniform = { value: tile };
  if (typeof document !== 'undefined') {
    const path = '/assets/surfaces/scan/rock_face_03_' + name + '.webp';
    const loader = textureLoader(THREE.Texture, { show: () => owner.mesh.visible });
    const incoming = loader.load(path, texture => {
      if (!uniform.value) return texture.dispose();
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 4;
      tile.removeEventListener('dispose', cancel);
      uniform.value = texture;
      tile.dispose();
    });
    const cancel = () => incoming.dispose();
    tile.addEventListener('dispose', cancel);
  }
  return uniform;
}

function debrisGeometry(spec, [name, count, extent, scale, depth, detail]) {
  const rand = makeRng(spec.seed + ':belt:' + name);
  const base = new THREE.IcosahedronGeometry(1, detail);
  const src = base.attributes.position;
  // Weld shared corners before evaluating the two continuous profiles.
  const index = [], vertices = [], ids = new Map();
  for (let i = 0; i < src.count; i++) {
    const x = src.getX(i), y = src.getY(i), z = src.getZ(i);
    const key = [x, y, z].join(',');
    if (!ids.has(key)) {
      ids.set(key, ids.size);
      rand(); // Keep the existing orbital sequence for this seed.
      vertices.push(x, y, z);
    }
    index.push(ids.get(key));
  }
  base.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(index);
  shapeHull(geometry, vertices, spec.seed + ':' + name);
  const cell = new Float32Array(count * 4);
  const spin = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    // A dense core with sparse ejecta above and below the mid-plane.
    const y = (rand() + rand() + rand() - 1.5) * depth;
    cell[offset] = rand();
    cell[offset + 1] = y;
    cell[offset + 2] = rand();
    const size = rand();
    cell[offset + 3] = scale * (0.32 + 2.35 * size * size * size);
    spin[offset] = rand() * 6.283;
    spin[offset + 1] = rand() * 6.283;
    spin[offset + 2] = rand();
    spin[offset + 3] = rand();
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
    this.close = new Map();
    this.pending = null;
    this.scans = null;
    this.dust = null;
    this.mesh = new THREE.Group();
    this.mesh.name = 'Orbital debris';
    this.mesh.visible = false;
    if (axisQuat) this.mesh.quaternion.copy(axisQuat);
    this.inverse = this.mesh.quaternion.clone().invert();
    this.camera = new THREE.Vector3();
  }

  addBelt(belt, base = null) {
    const distant = belt[2] >= 10000;
    if (!distant) {
      this.scans ??= {
        rockColor: scan('color', [114, 114, 114], this),
        rockNormal: scan('nrm', [128, 128, 220], this),
      };
    }
    const uniforms = {
      ...this.uniforms, ...(!distant && this.scans),
      uCell: { value: new THREE.Vector3(0, 0, belt[2]) },
      uBeltEye: { value: this.camera },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
    });
    webgpuPort('ring-debris')?.(material, !!base, distant);
    const geometry = base
      ? refineHull(base.geometry, belt[5] === 4 ? 2 : 3, this.spec.seed + ':' + belt[0])
      : debrisGeometry(this.spec, belt);
    const part = new THREE.Mesh(geometry, material);
    part.name = 'Ring ' + belt[0] + (base ? ' close' : '');
    part.frustumCulled = false;
    this.mesh.add(part);
    return part;
  }

  prepareClose(i, part) {
    const belt = BELTS[i];
    const mesh = this.addBelt(belt, part);
    mesh.visible = false;
    const cache = new CloseChips(part.geometry, mesh.geometry, belt[2] * 0.007);
    const near = { mesh, cache };
    this.close.set(i, near);
    return near;
  }

  // A fast approach can cross several distance thresholds in one frame.
  // Build one future hull per idle slice before the inner populations come into view.
  prepareNext() {
    if (this.pending !== null || !globalThis.requestIdleCallback) return;
    const i = BELTS.findIndex((belt, index) => belt[2] < 10000 && !this.close.has(index));
    if (i < 0) return;
    this.pending = requestIdleCallback(() => {
      this.pending = null;
      if (!this.mesh.visible) return;
      if (!this.layers[i]) {
        this.layers[i] = this.addBelt(BELTS[i]);
        this.layers[i].visible = false;
      } else if (!this.close.has(i)) {
        this.prepareClose(i, this.layers[i]);
      }
      this.prepareNext();
    }, { timeout: 80 }); // Continuous RAF can starve idle callbacks for the whole crossing.
  }

  // Only immutable belt streams are eligible. The close caches rewrite
  // instance data during flight, so prime their shader but never their buffers.
  stageApproach(prepare, stage) {
    if (!this.mesh.visible || !this.scans) return false;
    if (!this.close.size || !prepare(this.mesh)) return false;
    if (this.scans.rockColor.value.isDataTexture || this.scans.rockNormal.value.isDataTexture) return false;
    for (const [i] of this.close) {
      const part = this.layers[i];
      if (!part.visible && !stage(part)) return true;
    }
    return false;
  }

  addDust(uniforms) {
    const material = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, side: THREE.BackSide,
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
      let near = this.close.get(i);
      if (range >= extent) {
        if (part) part.visible = false;
        if (near) near.mesh.visible = false;
        continue;
      }
      if (!part) {
        part = this.addBelt(BELTS[i]);
        this.layers[i] = part;
      }
      part.visible = true;
      const period = 2 * extent;
      const cell = part.material.uniforms.uCell.value;
      cell.set(c.x % period / period, c.z % period / period, extent);
      if (extent >= 10000) continue;
      near ??= this.prepareClose(i, part);
      near.cache.update(c, extent);
      near.mesh.visible = near.mesh.geometry.instanceCount > 0;
      near.mesh.material.uniforms.uCell.value.copy(cell);
    }
    if (range < 40000) this.prepareNext();
    this.dust ??= this.addDust(this.layers[0].material.uniforms);
    this.dust.visible = range < 54000;
  }

  dispose() {
    if (this.pending !== null) cancelIdleCallback(this.pending);
    this.pending = null;
    for (const part of this.mesh.children) {
      part.geometry.dispose();
      part.material.dispose();
    }
    for (const uniform of Object.values(this.scans ?? {})) {
      uniform.value.dispose();
      uniform.value = null;
    }
    this.scans = null;
    this.close.clear();
    this.layers.length = 0;
    this.dust = null;
    this.mesh.clear();
    this.mesh.visible = false;
  }
}
