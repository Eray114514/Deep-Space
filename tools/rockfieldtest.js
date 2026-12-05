// The rock field without a browser or the scanned assets: where rocks are put
// is a pure function of the planet, none lie under the sea, and a walker steps
// onto a low rock and is turned aside by a tall one.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { RockField } from '../src/rock-field.js';
import { discover } from '../src/vegetation/surface-cells.js';

const home = canonicalHomeBody();
const planet = new Planet({ seed: home.spec.seed, name: home.spec.name, posUniv: new THREE.Vector3(), type: home.spec.type,
  isMoon: home.spec.isMoon, radius: home.spec.radius, atmosphere: home.spec.atmosphere, clouds: home.spec.clouds,
  formation: home.spec.formation, ringSystem: home.spec.ringSystem, tuning: home.tuning });

// a block one metre high and two across, and a slab a quarter of a metre high
function standIn(id, role, height) {
  const n = 8, cell = 0.25;
  return { id, role, reach: 1.5, footprint: 1, longest: 2, flat: role === 'scatter', mean: new THREE.Color(0.1, 0.1, 0.1),
    about: { size: [2, height, 2], grid: { cell, nx: n, nz: n, x0: -1, z0: -1, top: new Array(n * n).fill(Math.round(height * 100)) } } };
}
function field() {
  const rocks = new RockField();
  rocks.planet = planet;
  const block = standIn('block', 'boulder', 1), slab = standIn('slab', 'stone', 0.25), pebbles = standIn('pebbles', 'scatter', 0.1);
  rocks.roles = { stone: [slab], woodStone: [slab], shoreStone: [slab], boulder: [block], shore: [block], ledge: [], outcrop: [block],
    snow: [block], cobble: [slab], pebbles: [pebbles], rubble: [pebbles] };
  return rocks;
}

// placement
const up = planet.scenicDir().clone().normalize();
const a = field(), b = field();
let count = 0, loose = 0;
for (const tier of a.tiers) {
  const cells = discover(up, planet, tier.cell, Math.min(tier.radius, 900)).slice(0, 160);
  for (const cell of cells) {
    const first = a.build(tier, cell), again = b.build(tier, cell);
    assert.equal(first.length, again.length, 'a cell holds the same rocks every time it is built');
    first.forEach((rock, i) => {
      assert.ok(rock.root.distanceTo(again[i].root) < 1e-6 && rock.scale === again[i].scale, 'the same rock in the same place');
      assert.ok(Number.isFinite(rock.root.x + rock.root.y + rock.root.z) && rock.scale > 0);
      assert.ok(rock.scale >= 0.14 && rock.scale <= 3.2, 'no scan is stretched out of recognition');
      if (rock.asset.flat || rock.scale * rock.asset.longest < 0.45) loose++;
      if (planet.hasLiquid) assert.ok(rock.ground - planet.R > planet.seaLevel - 0.5, 'no rock lies under the sea');
      const ground = planet.R + planet.height(rock.up, planet.fullMaxFreq);
      assert.ok(Math.abs(rock.ground - ground) < 1e-6, 'a rock stands on the ground a walker stands on');
    });
    count += first.length;
  }
}
assert.ok(count > 0, 'the home world has rocks near its landing place');
assert.ok(loose > 0, 'and small loose stones among them');

// walking
const rocks = field();
const root = up.clone().multiplyScalar(planet.R + 100);
const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
const rock = (asset) => ({ asset, root, quaternion, inverse: quaternion.clone().invert(), scale: 1, tall: 1, reach: 2, up });
const east = new THREE.Vector3(-up.y, up.x, 0).addScaledVector(up, 0).normalize();
east.addScaledVector(up, -east.dot(up)).normalize();
const walker = (along, above) => ({ planet, eyeHeight: 1.7, vR: 0, grounded: false,
  posLocal: root.clone().addScaledVector(east, along).addScaledVector(up, above + 1.7) });

rocks.close = [rock(rocks.roles.boulder[0])];
let walk = walker(0.4, 0);
rocks.resolveWalk(walk);
const out = walk.posLocal.clone().sub(root);
out.addScaledVector(up, -out.dot(up));
assert.ok(out.length() > 1.25, `a walker inside a block a metre high is put outside it (${out.length().toFixed(2)} m from its middle)`);
assert.equal(walk.grounded, false, 'and is not lifted onto it');

walk = walker(0.4, 0.9);
rocks.resolveWalk(walk);
assert.ok(Math.abs(walk.posLocal.clone().sub(root).dot(up) - 2.7) < 1e-6 && walk.grounded, 'a walker coming down on the block stands on its top');

rocks.close = [rock(rocks.roles.stone[0])];
walk = walker(0.4, 0);
rocks.resolveWalk(walk);
assert.ok(Math.abs(walk.posLocal.clone().sub(root).dot(up) - 1.95) < 1e-6 && walk.grounded, 'a walker steps up onto a low slab');

walk = walker(3, 0);
const before = walk.posLocal.clone();
rocks.resolveWalk(walk);
assert.ok(walk.posLocal.equals(before), 'a walker beside a rock is left alone');

console.log(`PASS: rock field places ${count} rocks (${loose} of them loose stones) the same way twice, none under the sea, and walkers step onto, stand on and go round them.`);
