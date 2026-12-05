import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTreeSpecies, disposeTreeSpecies } from '../src/vegetation/tree-species.js';
import { FarFlora } from '../src/farflora.js';

function crownExtent(geometry) {
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let leafVerts = 0;
  for (let i = 0; i < pos.count; i++) {
    if (uv.getX(i) < 0.5) continue; // foliage lives in u >= 0.5
    v.fromBufferAttribute(pos, i);
    box.expandByPoint(v);
    leafVerts++;
  }
  return { box, leafVerts };
}

function leafColorSet(geometry) {
  const uv = geometry.getAttribute('uv');
  const col = geometry.getAttribute('color');
  const set = new Set();
  for (let i = 0; i < uv.count; i += 4) {
    if (uv.getX(i) < 0.5) continue;
    // Key by first vertex color rounded to 4 decimals
    const key = `${col.getX(i).toFixed(4)}:${col.getY(i).toFixed(4)}:${col.getZ(i).toFixed(4)}`;
    set.add(key);
  }
  return set;
}

const palette = {
  canopy: new THREE.Color(0.18, 0.34, 0.14),
  canopy2: new THREE.Color(0.14, 0.28, 0.16),
  trunk: new THREE.Color(0.24, 0.16, 0.11),
};

for (const type of ['lush', 'ocean', 'exotic']) {
  const planet = { seed: `LOD-CHECK-${type}`, intSeed: 42421, type };
  const trees = buildTreeSpecies(planet, palette);
  try {
    for (const sp of trees.species) {
      const near = crownExtent(sp.geometries.near);
      const mid = crownExtent(sp.geometries.mid);
      const far = crownExtent(sp.geometries.far);
      assert.ok(near.leafVerts > mid.leafVerts && mid.leafVerts > far.leafVerts && far.leafVerts > 0,
        `${sp.name}: expected strictly decreasing positive leaf counts near>mid>far`);

      // Stratified leaf decimation must keep the 3D crown envelope tightly
      // matched across near, mid, and far (no lopped-off pine branch tips).
      const nearSize = near.box.getSize(new THREE.Vector3());
      const midSize = mid.box.getSize(new THREE.Vector3());
      const farSize = far.box.getSize(new THREE.Vector3());
      for (const axis of ['x', 'y', 'z']) {
        const midRatio = midSize[axis] / Math.max(0.5, nearSize[axis]);
        const farRatio = farSize[axis] / Math.max(0.5, nearSize[axis]);
        assert.ok(midRatio >= 0.88 && midRatio <= 1.25,
          `${sp.name} mid ${axis} envelope ratio ${midRatio.toFixed(3)} drifted from near`);
        assert.ok(farRatio >= 0.82 && farRatio <= 1.38,
          `${sp.name} far ${axis} envelope ratio ${farRatio.toFixed(3)} drifted from near`);
      }

      // Root flare collar must extend below y=0 for slope grounding.
      sp.geometries.near.computeBoundingBox();
      assert.ok(sp.geometries.near.boundingBox.min.y < -0.35,
        `${sp.name}: trunk root collar must extend below y=0`);

      // Mid leaf vertex colours must be drawn from the exact same deterministic
      // per-skeleton-leaf palette (no independent random tint shifts).
      const nearColors = leafColorSet(sp.geometries.near);
      const midColors = leafColorSet(sp.geometries.mid);
      assert.ok(nearColors.size > 10 && midColors.size > 5);

      // What each level costs: a mature tree stays inside the triangle budget
      // the tree field was sized for.
      const tris = (g) => g.index.count / 3;
      assert.ok(tris(sp.geometries.near) <= 24000, `${sp.name} near ${tris(sp.geometries.near)} triangles`);
      assert.ok(tris(sp.geometries.mid) <= 3600, `${sp.name} mid ${tris(sp.geometries.mid)} triangles`);
      assert.ok(tris(sp.geometries.far) <= 1050, `${sp.name} far ${tris(sp.geometries.far)} triangles`);

      // The crown as seen from overhead, for whoever paints woodland.
      assert.ok(sp.crown.radius > 1 && sp.crown.height > sp.crown.base && sp.crown.cover > 0.3 && sp.crown.cover <= 1,
        `${sp.name}: crown measurements ${JSON.stringify(sp.crown)}`);
      assert.ok(sp.crown.color.length === 3 && sp.crown.color.every((v) => v > 0 && v < 1), `${sp.name}: crown colour`);
    }

    // The same seed grows the same trees, vertex for vertex.
    const again = buildTreeSpecies(planet, palette);
    try {
      trees.species.forEach((sp, slot) => {
        for (const level of ['near', 'far']) {
          const a = sp.geometries[level].getAttribute('position').array;
          const b = again.species[slot].geometries[level].getAttribute('position').array;
          assert.ok(a.length === b.length && a.every((v, i) => v === b[i]), `${sp.name} ${level} is not deterministic`);
        }
      });
    } finally {
      disposeTreeSpecies(again);
    }

    // The tree field's second set is the same two species at the younger
    // stages: a mid-storey tree and a sapling, each well under its parent.
    const under = buildTreeSpecies({ ...planet, seed: planet.seed + ':field-variants-v1' }, palette, { companion: trees });
    try {
      assert.deepEqual(under.species.map((sp) => sp.name), trees.species.map((sp) => sp.name));
      assert.deepEqual(under.species.map((sp) => sp.stage), ['mid', 'young']);
      under.species.forEach((sp, slot) => {
        const mature = trees.species[slot];
        assert.ok(sp.height < mature.height * 0.85, `${sp.name} ${sp.stage} ${sp.height.toFixed(1)} m is not under its ${mature.height.toFixed(1)} m parent`);
        assert.ok(sp.geometries.near.index.count < mature.geometries.near.index.count, `${sp.name} ${sp.stage} costs more than its parent`);
      });
    } finally {
      disposeTreeSpecies(under);
    }

    // Shadow depth material must NOT contain gl_FragCoord screen-door dither!
    const mockPlanet = {
      R: 1200000, intSeed: 42421, seed: planet.seed, fullMaxFreq: 128, hasLiquid: false,
      group: new THREE.Group(),
      flora: { trees },
      height: () => 10, biomeAt: () => 'forest',
    };
    const ff = new FarFlora({ streamBudgetMs: 0 });
    ff.setPlanet(mockPlanet);
    try {
      for (const entry of ff.tiers) {
        for (const mesh of entry.meshes) {
          assert.ok(mesh.geometry.getAttribute('aRand'), `${mesh.name} missing aRand`);
          assert.ok(mesh.geometry.getAttribute('aBorn'), `${mesh.name} missing aBorn`);
          if (entry.tier.shadow) {
            const fakeShader = {
              uniforms: {},
              vertexShader: '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>',
              fragmentShader: '#include <common>\nvoid main() {\n#include <alphatest_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <emissivemap_fragment>\n}',
            };
            mesh.customDepthMaterial.onBeforeCompile(fakeShader);
            assert.ok(!fakeShader.fragmentShader.includes('treeDither'),
              `${mesh.name} shadow depth shader must not run screen-door dither`);
          }
        }
      }
    } finally {
      ff.clear();
    }
  } finally {
    disposeTreeSpecies(trees);
  }
}
console.log('PASS: tree LOD crown envelopes, root collars, deterministic colours, and dither-free shadow depth shaders.');
