import * as THREE from 'three';
import { BLOCK_WORDS, BLOCK_INDICES } from './ground-blocks.js';

// The horizon is rebuilt from the current view, in planet coordinates.
// A nearer connected patch spans every bearing between its extreme
// corners. At those bearings, the solid terrain hides anything below
// the patch's lowest elevation and beyond its farthest point.
const slices = 512, scale = slices / (2 * Math.PI);
const rim = new Float64Array(slices), range = new Float64Array(slices);
const eye = new THREE.Vector3(), up = new THREE.Vector3(), east = new THREE.Vector3(), north = new THREE.Vector3();
const view = new THREE.Matrix4(), clip = new THREE.Matrix4(), frustum = new THREE.Frustum();
const whole = 0xffff, all = 0xfffff;
export function visibleGround(items, camera) {
  let kept = 0, parent, material, rise, pad;
  const planes = frustum.planes;
  for (const mesh of items) {
    const geometry = mesh.geometry, data = geometry.groundBlocks;
    mesh.groundMask = 0;
    if (!data || !mesh.parent || !camera.isPerspectiveCamera || !mesh.material.userData.wgslWorld.uniforms.uWoodRise
        || geometry.drawRange.start || geometry.drawRange.count < geometry.index.count) {
      items[kept++] = mesh;
      continue;
    }
    if (parent !== mesh.parent || material !== mesh.material) {
      parent = mesh.parent;
      material = mesh.material;
      const desc = material.userData.wgslWorld;
      rise = desc.uniforms.uWoodRise.value;
      pad = Math.abs(desc.uniforms.uLandingPad.value.w);
      view.multiplyMatrices(camera.matrixWorldInverse, parent.matrixWorld);
      clip.multiplyMatrices(camera.projectionMatrix, view);
      frustum.setFromProjectionMatrix(clip);
      eye.setFromMatrixPosition(view.invert());
      up.copy(eye).normalize();
      east.set(0, 0, 1);
      if (Math.abs(up.z) > 0.9) east.set(1, 0, 0);
      east.cross(up).normalize();
      north.crossVectors(up, east);
      rim.fill(-Infinity);
      range.fill(0);
    }
    const p = mesh.position;
    const dx = p.x - eye.x, dy = p.y - eye.y, dz = p.z - eye.z;
    const len = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
    const cos = Math.min(1, (p.x * up.x + p.y * up.y + p.z * up.z) / len);
    const sin = Math.sqrt(1 - cos * cos);
    const weights = geometry.attributes.aLodMorph.pending;
    let still = !!weights;
    if (still) for (let j = 0; j < 9; j++) if (weights[j] !== 0) { still = false; break; }
    let mask = 0;
    next: for (let k = 0, base = 0; k < 16; k++, base += BLOCK_WORDS) {
      const x = dx + data[base], y = dy + data[base + 1], z = dz + data[base + 2];
      const distance = Math.sqrt(x*x + y*y + z*z);
      const margin = 0.03 + 0.000002 * distance;
      const lo = data[base + 3], hi = data[base + 4];
      const extent = Math.max(-lo, hi), outer = data[base + 5];
      let radius = Math.sqrt(outer * outer + extent * extent) + pad + margin;
      const canopy = data[base + 7] > 0 && distance + radius >= rise.x && distance - radius <= rise.w ? 64 : 0;
      radius += canopy;
      for (let i = 0; i < 4; i++) {
        const plane = planes[i], n = plane.normal;
        if (n.x * (x + eye.x) + n.y * (y + eye.y) + n.z * (z + eye.z) + plane.constant < -radius) continue next;
      }
      if (still && !pad && !canopy) {
        const support = data[base + 14] - x * data[base + (x > 0 ? 8 : 11)]
          - y * data[base + (y > 0 ? 9 : 12)] - z * data[base + (z > 0 ? 10 : 13)];
        if (support < -margin) continue;
      }
      if (cos > 0.95 && distance > radius + 1) {
        const h = x * up.x + y * up.y + z * up.z;
        const d = Math.sqrt(Math.max(0, distance * distance - h * h));
        const reach = outer + sin * extent + pad + margin + canopy;
        if (d > reach + 1) {
          const start = d - reach, end = d + reach;
          const min = h + lo * cos - outer * sin - pad - margin;
          const max = h + hi * cos + outer * sin + pad + margin + canopy;
          const top = max / (max < 0 ? end : start);
          const bottom = min / (min < 0 ? start : end);
          const bearing = scale * Math.atan2(x*east.x + y*east.y + z*east.z, x*north.x + y*north.y + z*north.z);
          const width = Math.asin(reach / d) * scale;
          let hidden = true;
          for (let i = Math.floor(bearing - width); i <= Math.floor(bearing + width); i++) {
            const j = i & (slices - 1);
            if (top >= rim[j] || start <= range[j]) { hidden = false; break; }
          }
          if (hidden) continue;
          const inner = data[base + 6] * cos - sin * extent - margin - pad - canopy;
          const span = inner / d * scale;
          for (let i = Math.ceil(bearing - span); i < Math.floor(bearing + span); i++) {
            const j = i & (slices - 1);
            if (bottom > rim[j]) { rim[j] = bottom; range[j] = end; }
          }
        }
      }
      mask |= 1 << k;
    }
    mask |= geometry.groundSkirts << 16;
    if (!mask) continue;
    mesh.groundMask = mask;
    items[kept++] = mesh;
  }
  items.length = kept;
}

export function drawGround(pass, mask, count) {
  if (!mask || mask === all || (mask === whole && count === 16 * BLOCK_INDICES)) {
    pass.drawIndexed(count);
    return;
  }
  // One range per contiguous run, including any consecutive skirt edges.
  const at = i => i <= 16 ? i * BLOCK_INDICES : 16 * BLOCK_INDICES + (i - 16) * 64 * 12;
  for (let i = 0; i < 20;) {
    if (!(mask & (1 << i))) { i++; continue; }
    const start = at(i);
    do { i++; } while (mask & (1 << i));
    const end = Math.min(count, at(i));
    if (end > start) pass.drawIndexed(end - start, 1, start);
  }
}
