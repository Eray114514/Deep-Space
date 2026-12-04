// Plant generator statistics: triangle counts per LOD and build time of
// buildFlora() for the home planet and a few other world types. Node only.
//   node tools/plantstats.js [--json out.json]
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { buildFlora } from '../src/flora.js';

const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

function makePlanet(spec, tuning = {}) {
  return new Planet({
    seed: spec.seed, name: spec.name, posUniv: new THREE.Vector3(), type: spec.type,
    isMoon: spec.isMoon, radius: spec.radius, atmosphere: spec.atmosphere, clouds: spec.clouds,
    formation: spec.formation, ringSystem: spec.ringSystem, tuning,
  });
}

const home = canonicalHomeBody();
const worlds = [['home', makePlanet(home.spec, home.tuning)]];
for (const type of ['lush', 'ocean', 'toxic', 'exotic']) {
  worlds.push([type, makePlanet({ ...home.spec, seed: `PLANTSTATS-${type}`, type }, {})]);
}

const out = {};
for (const [label, planet] of worlds) {
  buildFlora(planet); // warm JIT once per world type is unfair; measure the first build
  const t0 = performance.now();
  const flora = buildFlora(planet);
  const ms = performance.now() - t0;
  const row = { ms: Math.round(ms), species: [], grass: {} };
  for (const sp of [...flora.trees.species, flora.trees.shrub]) {
    const g = sp.geometries;
    row.species.push({
      name: sp.name, height: +sp.height.toFixed(2), width: +sp.width.toFixed(2),
      near: tris(g.near), mid: tris(g.mid), far: tris(g.far), horizon: tris(g.horizon),
    });
  }
  for (const k of ['grass', 'grassMid', 'grassFar']) {
    flora[k].computeBoundingBox();
    const b = flora[k].boundingBox;
    row.grass[k] = { tris: tris(flora[k]), h: +b.max.y.toFixed(2), r: +Math.max(b.max.x, b.max.z).toFixed(2) };
  }
  row.shrubDrawn = tris(flora.shrub);
  out[label] = row;
  console.log(`${label} (${planet.type}) build ${row.ms} ms`);
  for (const s of row.species) {
    console.log(`  ${s.name.padEnd(10)} h ${String(s.height).padStart(5)} w ${String(s.width).padStart(5)}  near ${s.near}  mid ${s.mid}  far ${s.far}  horizon ${s.horizon}`);
  }
  console.log(`  grass ${JSON.stringify(row.grass)}  shrub(drawn) ${row.shrubDrawn}`);
  flora.trees.dispose();
  planet.dispose?.();
}
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 2));
