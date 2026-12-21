import * as THREE from 'three';

// Native colour, depth and motion use just nine endpoint weights. Do not
// expand thousands of floats on every morph tick for a tile nobody reads.
// A CPU probe or WebGL may keep a reference to .array, so after the first
// read update that exact array eagerly for the rest of the tile's life.
export class TerrainMorphAttribute extends THREE.BufferAttribute {
  constructor(count, cells, skirt, initial) {
    super(undefined, 1);
    this.count = count;
    this.isTerrainMorph = true;
    this.cells = cells;
    this.skirt = skirt;
    this.pending = new Array(9).fill(initial);
  }

  set array(value) {
    this.mirror = value;
    this.pending = null;
  }

  get array() {
    if (this.pending) {
      this.mirror = new Float32Array(this.count);
      expandMorph(this.mirror, this.cells, this.skirt, this.pending);
      this.pending = null;
    }
    return this.mirror;
  }

  setShape(weights) {
    if (!this.pending) {
      expandMorph(this.mirror, this.cells, this.skirt, weights);
      return;
    }
    // Preserve the mirror's epsilon rules. A corner is independently
    // locked only when at least one of the eight endpoints needs work.
    const base = this.pending[0] = weights[0];
    let changed = false;
    for (let i = 1; i < 9; i++) {
      const different = Math.abs(weights[i] - base) > 1e-6;
      this.pending[i] = different || i > 4 ? weights[i] : base;
      if (different) changed = true;
    }
    if (!changed) this.pending.fill(base);
  }

  clone() {
    return new THREE.BufferAttribute().copy(this);
  }
}

// Match the shader's row-then-column order, including all skirt vertices.
export function expandMorph(arr, N, skirt, weights) {
  const [base, e0, e1, e2, e3, c00, c10, c01, c11] = weights;
  const stride = N + 1;
  arr.fill(base);
  const needEdges = Math.abs(e0 - base) > 1e-6 || Math.abs(e1 - base) > 1e-6
    || Math.abs(e2 - base) > 1e-6 || Math.abs(e3 - base) > 1e-6
    || Math.abs(c00 - base) > 1e-6 || Math.abs(c10 - base) > 1e-6
    || Math.abs(c01 - base) > 1e-6 || Math.abs(c11 - base) > 1e-6;
  if (needEdges) {
    const feather = Math.min(4, Math.floor(N / 4));
    const blendInterior = (i, j, edgeVal) => {
      const idx = j * stride + i;
      if (edgeVal > base) {
        if (edgeVal > arr[idx]) arr[idx] = edgeVal;
      } else if (edgeVal < arr[idx]) {
        arr[idx] = edgeVal;
      }
    };
    if (Math.abs(e0 - base) > 1e-6) {
      for (let i = 1; i < N; i++) arr[i] = e0;
      for (let k = 1; k < feather && k < N; k++) {
        const w = base + (e0 - base) * (1 - k / feather);
        for (let i = 1; i < N; i++) blendInterior(i, k, w);
      }
    }
    if (Math.abs(e1 - base) > 1e-6) {
      for (let i = 1; i < N; i++) arr[N * stride + i] = e1;
      for (let k = 1; k < feather && k < N; k++) {
        const w = base + (e1 - base) * (1 - k / feather);
        for (let i = 1; i < N; i++) blendInterior(i, N - k, w);
      }
    }
    if (Math.abs(e2 - base) > 1e-6) {
      for (let j = 1; j < N; j++) arr[j * stride] = e2;
      for (let k = 1; k < feather && k < N; k++) {
        const w = base + (e2 - base) * (1 - k / feather);
        for (let j = 1; j < N; j++) blendInterior(k, j, w);
      }
    }
    if (Math.abs(e3 - base) > 1e-6) {
      for (let j = 1; j < N; j++) arr[j * stride + N] = e3;
      for (let k = 1; k < feather && k < N; k++) {
        const w = base + (e3 - base) * (1 - k / feather);
        for (let j = 1; j < N; j++) blendInterior(N - k, j, w);
      }
    }
    arr[0] = c00;
    arr[N] = c10;
    arr[N * stride] = c01;
    arr[N * stride + N] = c11;
    if (skirt?.length) {
      const gridVerts = stride * stride;
      for (let s = 0; s < skirt.length; s++) {
        arr[gridVerts + s] = arr[skirt[s]];
      }
    }
  }
}
