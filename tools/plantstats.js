// Plant generator statistics: triangle counts per LOD and build time of
// buildFlora() for the home planet and a few other world types. Node only.
//   node tools/plantstats.js [--json out.json]
//   node tools/plantstats.js --catalog [--json out.json]
// Each world lists its roster: every species at every stage and in every
// individual the tree field draws at full detail (the first mature tree of
// its two commonest species comes first), with what the crown measures from
// overhead: height, lowest leaf, radius, leaf cover and mean albedo.
// --catalog grows every species at every stage on one neutral palette.
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { buildFlora } from '../src/flora.js';
import { fieldSpecies } from '../src/vegetation/field-species.js';
import { buildTreeSpecies, disposeTreeSpecies, entryFor, treeEntries } from '../src/vegetation/tree-species.js';
import { SPECIES, STAGES } from '../src/vegetation/procgen/species.js';

const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const toSrgb = (c) => '#' + c.map((v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))
  .toString(16).padStart(2, '0')).join('');

function describe(sp) {
  const g = sp.geometries;
  return {
    name: sp.name, stage: sp.stage, height: +sp.height.toFixed(2), width: +sp.width.toFixed(2),
    trunkRadius: +sp.trunkRadius.toFixed(3), cards: sp.cards,
    near: tris(g.near), mid: tris(g.mid), far: tris(g.far), horizon: g.horizon ? tris(g.horizon) : 0,
    crown: { ...sp.crown, tint: sp.crown.tint.map((v) => +v.toFixed(4)), srgb: toSrgb(sp.crown.color) },
  };
}
function print(s) {
  const c = s.crown;
  console.log(`  ${s.name.padEnd(7)}${s.stage.padEnd(6)} h ${String(s.height).padStart(5)}  crown r ${String(c.radius).padStart(5)} (reach ${String(c.reach).padStart(5)}) from ${String(c.base).padStart(5)} m`
    + `  cover ${c.cover.toFixed(2)}  top ${c.srgb}  trunk r ${s.trunkRadius.toFixed(2)}  cards ${String(s.cards).padStart(4)}`
    + `  near ${String(s.near).padStart(5)}  mid ${String(s.mid).padStart(4)}  far ${String(s.far).padStart(4)}  horizon ${s.horizon}`);
}

const out = {};
if (process.argv.includes('--catalog')) {
  const palette = {
    canopy: new THREE.Color(0.18, 0.34, 0.14), canopy2: new THREE.Color(0.14, 0.28, 0.16), trunk: new THREE.Color(0.24, 0.16, 0.11),
  };
  const names = Object.keys(SPECIES).filter((name) => name !== 'bush');
  for (const name of names) {
    out[name] = {};
    for (const stage of Object.keys(STAGES)) {
      const t0 = performance.now();
      const set = buildTreeSpecies({ seed: 'CATALOG', intSeed: 7, type: 'lush' }, palette, { names: [name] });
      const row = describe(treeEntries(set)[entryFor(set, 0, Object.keys(STAGES).indexOf(stage), 0)]);
      row.setMs = Math.round(performance.now() - t0);
      out[name][stage] = row;
      print(row);
      disposeTreeSpecies(set);
    }
  }
} else {
  const makePlanet = (spec, tuning = {}) => new Planet({
    seed: spec.seed, name: spec.name, posUniv: new THREE.Vector3(), type: spec.type,
    isMoon: spec.isMoon, radius: spec.radius, atmosphere: spec.atmosphere, clouds: spec.clouds,
    formation: spec.formation, ringSystem: spec.ringSystem, tuning,
  });
  const home = canonicalHomeBody();
  const worlds = [['home', makePlanet(home.spec, home.tuning)]];
  for (const type of ['lush', 'ocean', 'toxic', 'exotic']) {
    worlds.push([type, makePlanet({ ...home.spec, seed: `PLANTSTATS-${type}`, type }, {})]);
  }
  for (const [label, planet] of worlds) {
    buildFlora(planet).trees.dispose(); // the first build pays for the JIT; measure the second
    const t0 = performance.now();
    const flora = planet.flora = buildFlora(planet);
    const ms = performance.now() - t0;
    const t1 = performance.now();
    const field = fieldSpecies(planet, 4);
    const fieldMs = performance.now() - t1;
    const row = { ms: Math.round(ms), fieldMs: Math.round(fieldMs), species: [], field: [], grass: {} };
    for (const sp of [...flora.trees.species, flora.trees.shrub]) row.species.push(describe(sp));
    for (const sp of field) if (!flora.trees.species.includes(sp)) row.field.push(describe(sp));
    for (const k of ['grass', 'grassMid', 'grassFar']) {
      flora[k].computeBoundingBox();
      const b = flora[k].boundingBox;
      row.grass[k] = { tris: tris(flora[k]), h: +b.max.y.toFixed(2), r: +Math.max(b.max.x, b.max.z).toFixed(2) };
    }
    row.shrubDrawn = tris(flora.shrub);
    out[label] = row;
    console.log(`${label} (${planet.type}) build ${row.ms} ms, the rest of the roster ${row.fieldMs} ms`);
    for (const s of [...row.species, ...row.field]) print(s);
    console.log(`  grass ${JSON.stringify(row.grass)}  shrub(drawn) ${row.shrubDrawn}`);
    flora.trees.dispose();
    planet.dispose?.();
  }
}
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 2));
