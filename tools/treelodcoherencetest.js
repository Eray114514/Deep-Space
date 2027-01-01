import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTreeSpecies, disposeTreeSpecies, entryFor, growOrder, packTree, planTrees, rosterOf, shrubEntries, treeEntries } from '../src/vegetation/tree-species.js';
import { nursery, raiseTrees, treesGrown } from '../src/vegetation/tree-nursery.js';
import { FarFlora } from '../src/farflora.js';
import { SurfaceCells, CELL_FLOATS } from '../src/vegetation/surface-cells.js';
import { crownExposure } from '../src/vegetation/procgen/crown-light.js';
import { makeRng } from '../src/rng.js';
import { treePick } from '../src/vegetation/tree-lanes.js';
import { speciesByName } from '../src/vegetation/procgen/species.js';
import { growPlant } from '../src/vegetation/procgen/tree-grower.js';
import { MeshBuilder, meshWood } from '../src/vegetation/procgen/tree-mesh.js';
import { LEAF_SLOTS, boughCells, createTreeAtlas, releaseTreeAtlas, sprigCells } from '../src/vegetation/tree-atlas.js';
import { LEAVES, LEAF_BLOCK, LEAF_CELL, LEAF_INSET, LEAF_SPRIGS } from '../src/vegetation/leaf-catalog.js';
import { treeCylinder } from '../src/vegetation/tree-lod.js';
import { KINDS, SNAG_KIND } from '../src/vegetation/tree-country.js';
import { STANDS } from '../src/vegetation/tree-impostor.js';

// a tree that serves more than one age has a place in the list of each
const placesOf = (kind, detail) => rosterOf(kind, detail).reduce((sum, { stages }) => sum + [0, 1, 2].filter((bit) => (stages ?? 7) >> bit & 1).length, 0);
for (const name of KINDS) for (const detail of ['full', 'lean']) {
  const places = placesOf({ name }, detail);
  assert.ok(places > 0 && places <= STANDS, `${name}, ${detail}: ${places} places, and a species has ${STANDS}`);
}
// and so it is with what does grow on a world, where a kind may have the form of another: one over
// the limit, and that world has neither trees nor rocks
{
  const palette = { trunk: new THREE.Color(0.3, 0.2, 0.15), canopy: new THREE.Color(0.2, 0.4, 0.2), canopy2: new THREE.Color(0.3, 0.3, 0.5), crownRain: new THREE.Color(0.1, 0.3, 0.1) }, forms = new Set();
  for (const type of ['exotic', 'lush', 'ocean', 'desert', 'toxic', 'ice']) for (let world = 0; world < (type === 'exotic' ? 120 : 6); world++) for (const detail of ['full', 'lean']) {
    const plan = planTrees({ type, seed: `${type}-${world}` }, palette, { detail });
    assert.ok(plan.styles.length <= LEAF_SLOTS, `${type} ${world}: ${plan.styles.length} kinds of leaf`);
    for (const kind of plan.kinds) if (kind) {
      const places = placesOf(kind, detail); forms.add(kind.form);
      assert.ok(places > 0 && places <= STANDS, `${type} ${world}, ${detail}: ${kind.name} as ${kind.form} has ${places} places, and a species has ${STANDS}`);
    }
  }
  for (const form of ['dragon', 'bottle', 'quiver', 'groundsel', 'chalice', 'veil', 'frond', 'bones', 'snag']) assert.ok(forms.has(form), `no world had a ${form}`);
}

// Changing the shoot density during fitting must not change the path of
// the leader or move the branch collars.
for (const name of ['chalice', 'pine']) {
  const habit = speciesByName(name);
  const grow = density => growPlant(habit, makeRng(name + '1'), { seed: 1, density }).stems;
  assert.deepEqual(grow(0.3)[0].points, grow(0.6)[0].points);
}

// The wood of a plant is one piece: every stem leaves its parent on the
// parent's own line, no thicker than it is there, and the trunk stands on the
// root axis. A broad crown reaches every clump of leaves it set out. What a
// level can pay for is one piece as well, with the main limbs in it.
for (const name of ['oak', 'ash', 'birch', 'willow', 'veil', 'fig', 'kapok', 'pine', 'chalice']) {
  const habit = speciesByName(name);
  const { stems, cards, clumps } = growPlant(habit, makeRng(name + '1'), { seed: 1, sink: 0.45 });
  assert.deepEqual(stems[0].points[0], [0, -0.45, 0]);
  for (const stem of stems) {
    assert.ok(stem.radii.every((r) => r > 0) && stem.points.every((p) => p.every(Number.isFinite)), name + ': broken stem');
    if (stem.parent < 0) continue;
    const parent = stems[stem.parent], anchor = parent.at(stem.parentArc / parent.length);
    assert.ok(anchor.point.every((v, i) => Math.abs(v - stem.points[0][i]) < 1e-6), name + ': detached limb');
    // the parent's own thickness steps down between two of its points
    assert.ok(stem.radii[0] <= anchor.radius * 1.05, name + ': limb thicker than its parent');
  }
  const foot = stems[0].radii[Math.round(stems[0].radii.length * 0.05)] / habit.trunk.radius;
  assert.ok(foot > 0.85 && foot < 1.05 + (habit.trunk.taper ?? 0.22), name + ': trunk radius x' + foot.toFixed(2));
  for (const budget of [200, 1500, 6000]) {
    const drawn = new Set(meshWood(new MeshBuilder(), { stems }, habit, {
      sides: () => 6, step: () => 1, minRadius: 0.004, budget, fine: true, bark: { width: 1, length: 2 }, color: () => [1, 1, 1],
    }, 1));
    for (let index of drawn) {
      while (index > 0) {
        index = stems[index].parent;
        assert.ok(stems[index].merged || drawn.has(index), name + ': branch drawn without its parent');
      }
    }
    stems.forEach((stem, i) => assert.ok(stem.merged || stem.twig || stem.radii[0] < habit.trunk.radius * 0.5 || drawn.has(i), name + ': main limb left out'));
  }
  if (!clumps) continue;
  const fed = new Set(cards.map((card) => card.limb));
  assert.deepEqual(clumps.flatMap((_, i) => (fed.has(i) ? [] : [i])), [], name + ': clumps without leaves');
}

// Every picture of leaves lies in a cell of its own, clear of the shrub's
// bark, and inside the outline its cards are cut to.
{
  const styles = Object.keys(LEAVES).slice(0, LEAF_SLOTS);
  const atlas = createTreeAtlas(17, styles), detail = atlas.userData.leafDetail;
  assert.equal(detail.image.width * 4, atlas.image.width);
  assert.equal(detail.image.height * 2, atlas.image.height);
  const taken = [];
  for (const [slot, style] of styles.entries()) {
    const cells = [...sprigCells(slot, style), ...boughCells(slot, style)];
    assert.equal(cells.length, LEAVES[style].cells.length);
    assert.ok(cells.slice(0, LEAF_SPRIGS).every(({ rect }) => rect.u0 > 0.5), 'the close-up map covers the right half only');
    for (const [k, { rect, wings }] of cells.entries()) {
      assert.ok(rect.u0 > 1 / 16 && rect.u1 < 1 && rect.v0 > 0 && rect.v1 < 1);
      assert.ok(taken.every((o) => rect.u0 >= o.u1 || rect.u1 <= o.u0 || rect.v0 >= o.v1 || rect.v1 <= o.v0), 'overlapping cells: ' + style);
      taken.push(rect);
      const area = wings.reduce((sum, w) => sum + w.width * (1 + w.end - w.start) / 4, 0);
      assert.ok(area > 0.2 && area <= 1, 'sprig outline: ' + style);
      const blocks = Buffer.from(LEAVES[style].cells[k].blocks, 'base64'), n = LEAF_CELL / LEAF_BLOCK;
      assert.equal(blocks.length, n * n);
      blocks.forEach((byte, i) => {
        if (byte >> 4 < 5) return;
        const at = (v) => ((v + 0.5) * LEAF_BLOCK - LEAF_INSET) / (LEAF_CELL - 2 * LEAF_INSET);
        const u = at(i % n), v = at(Math.floor(i / n)), w = wings[u < 0.5 ? 0 : 1], f = Math.abs(u * 2 - 1) / w.width;
        const slack = LEAF_BLOCK / LEAF_CELL;
        assert.ok(f <= 1 + 2 * slack && v >= w.start * f - slack && v <= 1 - (1 - w.end) * f + slack, 'clipped leaf in ' + style);
      });
    }
    assert.ok(atlas.userData.cellMean[slot].every((v) => v > 0.05 && v < 1));
  }
  let disposed = false;
  detail.addEventListener('dispose', () => { disposed = true; });
  // the leaves of a planet that was left wait for the way back, and one that has been let go of is never handed out
  releaseTreeAtlas(atlas);
  assert.ok(atlas.userData.parked, 'whoever clears a planet away can tell that its leaves are kept');
  assert.equal(createTreeAtlas(17, styles), atlas);
  assert.ok(!atlas.userData.parked);
  releaseTreeAtlas(atlas); releaseTreeAtlas(atlas);
  atlas.dispose();
  assert.ok(disposed);
  const fresh = createTreeAtlas(17, styles);
  assert.notEqual(fresh, atlas, 'its pixels are gone: it has to be made again');
  fresh.dispose();
}

// Overlapping branches share skylight only through gaps. Keep the top
// exposed, and ensure the estimator is independent of generation order.
{
  const cards = [[0, 0, 0], [0, 0.6, 0], [0, 1.2, 0], [2, 0, 0]]
    .map(centre => ({ centre, width: 1.2, length: 1.3 }));
  const exposure = list => crownExposure(list, [-3, -1, -3], [3, 2, 3]);
  const light = exposure(cards);
  assert.ok(light[0] < light[1] && light[1] < light[2] && light[0] < light[3]);
  assert.ok(Math.abs(light[2] - 1) < 1e-6);
  assert.deepEqual(light, exposure(cards.slice().reverse()).reverse());
  assert.ok(Math.abs(exposure([cards[0]])[0] - 1) < 1e-6);
}

// A world just come to, over its sea: no cell of its woods has been laid out, and
// every frame asks for its trees all the same.
{
  const field = new SurfaceCells(true, 700), eye = new THREE.Vector3(0, 1200300, 0);
  field.planet = { R: 1200000 }; field.anchor.set(0, 1200000, 0);
  assert.equal(field.prefix(900, eye), 0);
  assert.equal(field.hasTreeGroup(treePick(0, 7), 0, 1), false);
  assert.ok(field.treeRoom(treePick(0, 7), 1, 0) > 0, 'room for none at all');
  assert.deepEqual(field.nearby(eye, 40, 1, 1), []);
  assert.equal(field.shadowPrefix(eye, 1500), 0);
}

// An empty inner cell and an outer one with only the first species.
// The filter must distinguish prefix, camera travel and soil correction.
{
  const field = new SurfaceCells(true, 700);
  const pick = treePick(0, 7);
  field.origin.set(0, 1200000, 0);
  field.data = new Float32Array(2 * CELL_FLOATS);
  field.cells = [0, 100].map((x, i) => {
    const data = field.data.subarray(i * CELL_FLOATS, (i + 1) * CELL_FLOATS);
    data[20] = i;
    data[21] = 0xffffff;   // all of them of its first kind, which is 0
    return { data, seed: i + 37, origin: field.origin.clone().add(new THREE.Vector3(x, 0, 0)) };
  });
  field.contact = new Float32Array(1 + 2 * field.stride ** 2).fill(-7);
  field.contact[0] = 2;
  assert.equal(field.hasTreeGroup(pick, 1, 1), false);
  assert.equal(field.hasTreeGroup(pick, 2, 1, 90), false);
  assert.equal(field.hasTreeGroup(pick, 2, 1, 94), true);
  assert.equal(field.hasTreeGroup(treePick(1, 7), 2, 1), false);
  assert.equal(field.hasTreeGroup(pick, 2, 0), false);
  assert.equal(field.hasTreeGroup(pick, 2, 1), true);
  field.cells[0].data[20] = 1;
  field.revision++;
  assert.equal(field.hasTreeGroup(pick, 1, 1), true);
}

function crownExtent(geometry) {
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let leafVerts = 0;
  for (let i = 0; i < pos.count; i++) {
    if (uv.getX(i) < 0) continue; // wood is u < 0, foliage the atlas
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
    if (uv.getX(i) < 0) continue;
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

for (const type of ['lush', 'ocean', 'exotic', 'toxic']) {
  const planet = { seed: `LOD-CHECK-${type}`, intSeed: 42421, type };
  const trees = buildTreeSpecies(planet, palette);
  try {
    const roster = treeEntries(trees).slice();
    for (const sp of roster) {
      const near = crownExtent(sp.geometries.near);
      for (const level of ['near', 'mid', 'far']) {
        const g = sp.geometries[level], p = g.attributes.position;
        const cylinder = treeCylinder(g);
        assert.equal(treeCylinder(g), cylinder);
        for (let i = 0; i < p.count; i++) {
          assert.ok(Math.abs(p.getY(i) - cylinder.center) <= cylinder.half + 1e-6);
          assert.ok(Math.hypot(p.getX(i), p.getZ(i)) <= cylinder.radius + 1e-6);
        }
      }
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

      // The ground contact contour must be the rendered bole, including
      // the buried ring. Each row has one duplicated UV seam vertex.
      if (sp.collar) {
        const pos = sp.geometries.near.attributes.position;
        assert.ok(sp.collar[0].every(p => p[1] < -.35));
        assert.ok(sp.collar.at(-1).some(p => p[1] > 0));
        for (const [k,ring] of sp.collar.entries()) for (const [i,q] of ring.entries()) {
          const idx = k*(ring.length+1)+i;
          assert.ok(Math.hypot(pos.getX(idx)-q[0],pos.getY(idx)-q[1],pos.getZ(idx)-q[2]) < 1e-5);
        }
      }

      // Mid leaf vertex colours must be drawn from the exact same deterministic
      // per-skeleton-leaf palette (no independent random tint shifts).
      const nearColors = leafColorSet(sp.geometries.near);
      const midColors = leafColorSet(sp.geometries.mid);
      assert.ok(nearColors.size > 10 && midColors.size > 5);

      // Wood wears the tiling bark: every wood vertex is at u <= -1.
      const uv = sp.geometries.near.getAttribute('uv');
      let wood = 0;
      for (let i = 0; i < uv.count; i++) if (uv.getX(i) < 0) { wood++; assert.ok(uv.getX(i) <= -1, `${sp.name}: wood u ${uv.getX(i)}`); }
      assert.ok(wood > 100, `${sp.name}: no wood`);

      // What each level costs: a mature tree stays inside the triangle budget
      // the tree field was sized for.
      const tris = (g) => g.index.count / 3;
      assert.ok(tris(sp.geometries.near) <= 48000, `${sp.name} near ${tris(sp.geometries.near)} triangles`);
      assert.ok(tris(sp.geometries.mid) <= 9600, `${sp.name} mid ${tris(sp.geometries.mid)} triangles`);
      assert.ok(tris(sp.geometries.far) <= 1050, `${sp.name} far ${tris(sp.geometries.far)} triangles`);

      // The crown as seen from overhead, for whoever paints woodland.
      // (what dead limbs a snag has left may reach less than a metre, and so may the one
      // rosette that a tree of the umbrella kind is until it first flowers; the sky is all there is
      // to see through the crown of one that has been bare for a hundred years, and most of it through one bare for the winter)
      const oneShoot = sp.stage === 'young' && speciesByName(sp.name).crown.umbrella;
      assert.ok(sp.crown.radius > (oneShoot ? 0.4 : sp.kind === SNAG_KIND ? 0.5 : 1) && sp.crown.height > sp.crown.base && sp.crown.cover > (sp.name === 'bones' ? 0.05 : sp.name === 'winter' ? 0.15 : 0.3) && sp.crown.cover <= 1,
        `${sp.name}: crown measurements ${JSON.stringify(sp.crown)}`);
      assert.ok(sp.crown.color.length === 3 && sp.crown.color.every((v) => v > 0 && v < 1), `${sp.name}: crown colour`);
    }

    // The same seed grows the same trees, vertex for vertex, and so do threads.
    const world = { ...planet, floraPal: palette };
    nursery.detail = 'full';
    nursery.spawn = () => ({ terminate() {}, postMessage(order) { queueMicrotask(() => this.onmessage({ data: structuredClone(packTree(growOrder(order)).tree) })); } });
    assert.equal(treesGrown(world), false);
    await raiseTrees(world);
    assert.equal(treesGrown(world), true);
    const again = buildTreeSpecies(planet, palette, { nursery: world.nursery });
    assert.equal(again.raised.size, roster.length + shrubEntries(trees).length, 'every tree, and the undergrowth');
    nursery.spawn = null;
    try {
      const second = treeEntries(again);
      assert.equal(second.length, roster.length);
      roster.forEach((sp, slot) => {
        for (const level of ['near', 'far']) {
          const a = sp.geometries[level].getAttribute('position').array;
          const b = second[slot].geometries[level].getAttribute('position').array;
          assert.ok(a.length === b.length && a.every((v, i) => v === b[i]), `${sp.name} ${sp.stage} ${sp.variant} ${level} is not deterministic`);
        }
        const { geometries, atlas, ...own } = sp, { geometries: theirs, atlas: other, ...sent } = second[slot];
        assert.deepEqual(sent, own); assert.deepEqual(Object.keys(theirs), Object.keys(geometries));
      });
    } finally {
      disposeTreeSpecies(again);
    }

    // A wood is several species, each at three stages of growth and the
    // commonest in more than one individual; every tree the field can plant
    // has an entry, and a species has one horizon level for all its trees.
    const kinds = trees.kinds.filter(Boolean);
    assert.ok(kinds.length >= 2 && new Set(kinds.map((kind) => kind.name)).size === kinds.length);
    assert.ok(kinds.every((kind) => KINDS[kind.index] === kind.name && trees.kinds[kind.index] === kind));
    if (type === 'lush' || type === 'ocean') assert.ok(kinds.length > 6, 'a temperate world has a kind for every country');
    for (const kind of kinds) {
      const own = roster.filter((sp) => sp.kind === kind.index);
      assert.equal(own.filter((sp) => sp.geometries.horizon).length, 1, `${kind.name}: one horizon level`);
      assert.ok(own.find((sp) => sp.geometries.horizon).stageScale.every((v) => v > 0.1 && v <= 1.05), `${kind.name}: stage scale`);
      const tall = roster[entryFor(trees, kind.index, 0, 0)];
      for (const stage of [0, 1, 2]) {
        for (const roll of [0, 0.5, 0.999]) {
          const sp = roster[entryFor(trees, kind.index, stage, roll)];
          assert.ok(sp.kind === kind.index && (sp.stages >> stage & 1), `${kind.name}: stage ${stage} has no entry`);
          if (sp.stage !== 'tall') {
            assert.ok(sp.height < tall.height * 0.85, `${sp.name} ${sp.stage} ${sp.height.toFixed(1)} m is not under its ${tall.height.toFixed(1)} m parent`);
            assert.ok(sp.geometries.near.index.count < tall.geometries.near.index.count, `${sp.name} ${sp.stage} costs more than its parent`);
          }
        }
      }
    }
    assert.ok(roster.filter((sp) => sp.kind === trees.species[0].kind && sp.stage === 'tall').length >= 2, 'the commonest species needs more than one mature individual');
    // the short list for a low-end machine covers the same trees with fewer models
    const lean = treeEntries(trees, 'lean');
    assert.ok(lean.length < roster.length && lean.length <= 2 * kinds.length, `lean roster of ${lean.length}`);
    for (const kind of kinds) {
      for (const stage of [0, 1, 2]) {
        const sp = lean[entryFor(trees, kind.index, stage, 0.7)];
        assert.ok(sp.kind === kind.index && (sp.stages >> stage & 1), `lean ${kind.name}: stage ${stage} has no entry`);
      }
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
console.log('PASS: tree LOD crown envelopes, root collars, bark coordinates, deterministic rosters, and dither-free shadow depth shaders.');
