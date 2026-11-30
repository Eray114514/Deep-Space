// GPU-driven instancing for the vegetation spike: a compute pass tests every
// instance against the view frustum (and optionally thins it with distance),
// appends survivors to a compact list and counts them straight into the
// indirect draw arguments. The CPU never touches per-instance data per frame.
import * as THREE from 'three/webgpu';
import {
  Fn, instanceIndex, instancedArray, storage, uniform, uniformArray, atomicAdd, atomicStore,
  If, vec3, float, uint, positionLocal, hash, smoothstep, sin, cos,
} from 'three/tsl';

const fields = [];
const planes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), 'vec4');
const camPos = uniform(new THREE.Vector3());
const frustum = new THREE.Frustum();
const projView = new THREE.Matrix4();

export function culledField(renderer, sourceGeo, sourceMat, data, yArr, { radius, lod, lodNear = 12, lodFar = 90 }) {
  const n = data.length / 4;
  const xyzs = new Float32Array(n * 4), yaws = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    xyzs[i * 4] = data[i * 4]; xyzs[i * 4 + 1] = yArr ? yArr[i] : 0; xyzs[i * 4 + 2] = data[i * 4 + 1]; xyzs[i * 4 + 3] = data[i * 4 + 3];
    yaws[i] = data[i * 4 + 2];
  }
  const inst = instancedArray(xyzs, 'vec4').toReadOnly();
  const yaw = instancedArray(yaws, 'float').toReadOnly();
  const visible = instancedArray(n, 'uint');
  const indirect = new THREE.IndirectStorageBufferAttribute(new Uint32Array([sourceGeo.index.count, 0, 0, 0, 0]), 5);
  const args = storage(indirect, 'uint', 5).toAtomic();

  const reset = Fn(() => { atomicStore(args.element(1), uint(0)); })().compute(1);
  const cull = Fn(() => {
    const d = inst.element(instanceIndex);
    const centre = vec3(d.x, d.y.add(radius * 0.5), d.z);
    const keep = float(1).toVar();
    for (let k = 0; k < 6; k++) {
      const p = planes.element(k);
      If(p.xyz.dot(centre).add(p.w).lessThan(-radius), () => { keep.assign(0); });
    }
    if (lod) {
      const dist = centre.sub(camPos).length();
      const density = float(1).sub(smoothstep(lodNear, lodFar, dist).mul(0.85));
      If(hash(instanceIndex).greaterThan(density), () => { keep.assign(0); });
    }
    If(keep.greaterThan(0.5), () => {
      const slot = atomicAdd(args.element(1), uint(1));
      visible.element(slot).assign(instanceIndex);
    });
  })().compute(n);

  const mat = new THREE.MeshStandardNodeMaterial({
    color: sourceMat.color, map: sourceMat.map, alphaTest: sourceMat.alphaTest,
    roughness: sourceMat.roughness, side: sourceMat.side,
  });
  mat.positionNode = Fn(() => {
    const id = visible.element(instanceIndex);
    const d = inst.element(id);
    const a = yaw.element(id);
    const c = cos(a), s = sin(a);
    const p = positionLocal.mul(d.w);
    return vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s))).add(d.xyz);
  })();
  const geo = sourceGeo.clone();
  geo.setIndirect(indirect);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  fields.push({ reset, cull, indirect, renderer, n });
  return mesh;
}

export function update(camera) {
  camera.updateMatrixWorld();
  projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projView, THREE.WebGPUCoordinateSystem, camera.reversedDepth);
  frustum.planes.forEach((p, k) => planes.array[k].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
  camPos.value.copy(camera.position);
  for (const f of fields) { f.renderer.compute(f.reset); f.renderer.compute(f.cull); }
}

export async function visibleCounts() {
  const out = [];
  for (const f of fields) {
    const buf = await f.renderer.getArrayBufferAsync(f.indirect);
    out.push({ total: f.n, drawn: new Uint32Array(buf)[1] });
  }
  return out;
}
