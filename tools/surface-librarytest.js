import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { RockField } from '../src/rock-field.js';
import { topAt } from '../src/rock-surface.js';
import { PlantField } from '../src/plant-field.js';
import { holdScan, retireScans, withinLanding } from '../src/surface-scan-library.js';
import { plantSnapshot } from '../src/plant-placement.js';

const { spec, tuning } = canonicalHomeBody();
const planet = new Planet({ ...spec, posUniv: new THREE.Vector3(), tuning, streamWeather: true });
planet.group = new THREE.Group();
const rocks = new RockField();
const set = { stone: ['granite_rock', 'sharp_granite'], boulder: ['icelandic_boulder'], ledge: ['desert_ledge'],
  log: ['mossy_log'] };
let previous;
for (let visit = 0; visit < 2; visit++) {
  rocks.set = set;
  rocks.planet = planet;
  await rocks.beginScans({ rocks: {} }, () => { throw Error('missing library'); });
  assert.equal(rocks.roles.log.length, 0);
  assert.equal(rocks.roles.stone.length, 2);
  assert.equal(rocks.pendingScans, 4);
  while (rocks.decoded.length) rocks.publishRock(rocks.decoded.shift());
  const points = [];
  let disposed = 0;
  for (const rock of rocks.assets) {
    const { grid, size } = rock.about;
    assert.ok(rock.procedural && topAt(grid, 0, 0) > .27 * size[1]);
    assert.equal(topAt(grid, size[0], size[2]), -Infinity);
    assert.equal(rock.geometries.length, 4);
    for (const mesh of rock.geometries) {
      mesh.addEventListener('dispose', () => disposed++);
      assert.ok(mesh.getAttribute('normal').array.every(Number.isFinite));
      if (mesh === rock.geometries.at(-1)) continue;   // (the farthest form has its shadow in it, and only a sphere)
      const span = mesh.boundingBox.getSize(new THREE.Vector3());
      assert.ok(span.distanceTo(new THREE.Vector3(...size)) < .00001);
    }
    points.push(grid.top);
  }
  if (previous) assert.deepEqual(previous, points);
  previous = points;
  rocks.clear();
  assert.equal(disposed, 16);
}

let release;
const delayed = new Promise(resolve => { release = resolve; });
rocks.planet = planet;
rocks.set = { stone: ['granite_rock'] };
await rocks.beginScans({ rocks: { granite_rock: { size: [1, 1, 1], mean: [.3, .24, .17], role: 'stone' } } },
  () => withinLanding(delayed, 2));
await new Promise(resolve => setTimeout(resolve, 12));
rocks.publishRock(rocks.decoded.shift());
const fixed = rocks.assets[0].about.grid;
release({ about: { size: [5, 5, 5] } });
await Promise.resolve();
assert.equal(rocks.decoded.length, 0);
assert.equal(rocks.assets[0].about.grid, fixed);
rocks.clear();

const plants = new PlantField();
plants.planet = planet;
const asset = { leaf: new THREE.Texture(), far: new THREE.Texture(), variants: [[new THREE.BoxGeometry(), new THREE.BoxGeometry()]], about: { mean: [.3, .24, .17] } };
const slow = new Promise(resolve => { release = resolve; });
plants.beginPlants({ plants: { lady_fern: { variants: 1 }, bracken_fern: { variants: 1 } } },
  (_, id) => id === 'lady_fern' ? slow : Promise.resolve(asset));
assert.equal(plants.kinds.length, 2);
const snap = plantSnapshot(planet, plants.kinds);
await Promise.resolve();
assert.equal(plants.incoming.length, 1);
plants.publishPlant(plants.incoming.shift());
assert.ok(plants.debugStats().lit.bracken_fern);
assert.deepEqual(plantSnapshot(planet, plants.kinds), snap);
plants.clear();
release(asset);
await Promise.resolve();
assert.equal(plants.incoming.length, 0);
assert.equal(plants.meshes.length, 0);
// What two landings in a row did not ask for leaves the graphics card; a world gone back to keeps its own.
const lib = { loaded: new Map() }, gone = [];
const fetchScan = (id) => { if (lib.loaded.has(id)) return; lib.loaded.set(id, Promise.resolve(id)); holdScan(lib, id, [{ dispose: () => gone.push(id) }, null]); };
const land = (...ids) => { ids.forEach(fetchScan); retireScans(lib, ids); };
land('home', 'both'); land('desert', 'both'); land('desert', 'both');
assert.deepEqual(gone, []);
land('home', 'both');
assert.deepEqual(gone, []);
land('ice');
assert.deepEqual(gone, ['desert']);
land('lava');
assert.deepEqual(gone.sort(), ['both', 'desert', 'home']);
assert.deepEqual([...lib.loaded.keys()], ['ice', 'lava']);
land('home');
assert.ok(lib.loaded.has('home') && !lib.loaded.has('ice'));
console.log('PASS offline rocky landing, contact grid, four LODs, return, late scans and out-of-order understory, scans let go after two landings.');
