// node tools/galactic-skytest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import sharp from 'sharp';
import { getGalaxyConfig } from '../src/world-config.js';
import { GalaxyCatalog, flightCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { Universe } from '../src/galaxy.js';
import { SpaceRadiance } from '../src/space-radiance.js';
import { setSharedPbrEnvironment, createPbrMaterial } from '../src/pbr-materials.js';
import { galacticStars, skyTransmission, GalacticSky } from '../src/galactic-sky.js';

import { stellarDisc, projectStarlight } from '../src/galactic-light.js';

const { seed, blackHoleSystem } = getGalaxyConfig();
const catalog = flightCatalog(new GalaxyCatalog(seed));
const home = catalog.getSystem(HOME_SYSTEM_ID);
const [hx, , hz] = home.positionCells;
const { data, info: { width, height } } = await sharp('assets/sky/home.webp').raw().toBuffer({ resolveWithObject: true });
assert.equal(height / width, 3 / 16);
const centre = Math.floor((Math.atan2(-hz, -hx) / (2 * Math.PI) + .5) * width);
const mid = height / 2;
const at = (x, y, c) => data[(y * width + (x + width) % width) * 3 + c];
function energy(x, y) {
  let sum = 0;
  for (let i = x - 120; i < x + 120; i++) {
    for (let j = y - 120; j < y + 120; j++) sum += at(i, j, 1) ** 2;
  }
  return sum;
}
assert.ok(energy(centre, mid) > energy(centre + width / 2, mid) * 3, 'bulge misses the galactic centre');
assert.ok(energy(centre, mid) > energy(centre, mid + 600) * 8, 'diffuse light fills the black sky');
let seam = 0, interior = 0;
for (let y = 0; y < height; y++) {
  for (let c = 0; c < 3; c++) {
    seam += Math.abs(at(0, y, c) - at(-1, y, c));
    interior += Math.abs(at(4, y, c) - at(3, y, c));
    interior += Math.abs(at(-3, y, c) - at(-4, y, c));
  }
}
assert.ok(seam < .8 * interior, 'visible colour discontinuity across longitude wrap');
const stars = galacticStars(seed, home);
const repeat = galacticStars(seed, home);
assert.deepEqual(stars.attributes.aStar.array, repeat.attributes.aStar.array);
assert.deepEqual(stars.attributes.aAlpha.array, repeat.attributes.aAlpha.array);
assert.ok(stars.instanceCount < 40000);
stars.dispose();
repeat.dispose();

const camera = new THREE.PerspectiveCamera(60, 16 / 9, .1, 1000);
const origin = new THREE.Vector3();
const v = (x, y, z) => new THREE.Vector3(x, y, z);
const world = { R: 1, posUniv: v(0, 0, -2.6), sunDirWorld: v(0, 0, 1) };
const system = { planets: [world], starViews: [] };
const light = () => skyTransmission(camera, origin, system);
assert.ok(light() < .25, 'bright disc must suppress faint starlight');
world.posUniv.set(0, -1.02, -.12);
world.sunDirWorld.set(0, 1, 0);
assert.ok(light() < .35, 'lit horizon missed because the disc centre is offscreen');
camera.lookAt(0, 1, 0);
assert.equal(light(), 1);
camera.lookAt(0, 0, -1);
world.posUniv.set(0, 0, -2.6);
world.sunDirWorld.set(0, 0, -1);
system.starViews.push({ positionUniv: v(0, 0, -100), spec: { radiusRender: 1 } });
assert.equal(light(), 1, 'eclipsed sun still closes the iris');
system.planets.length = 0;
assert.ok(light() < .025);
const state = { gain: 1 };
const tick = () => GalacticSky.prototype.adapt.call(state, camera, origin, system, 1 / 60);
const closed = tick();
assert.ok(closed > light() && closed < 1);
system.starViews.length = 0;
assert.ok(tick() > closed && state.gain < 1, 'dark adaptation must take time');

// Sweep every published observer, including the origin (no privileged
// longitude there). The brightest region must follow the actual sightline
// for observers well outside the bulge and bar.
const disc = stellarDisc(catalog);
const seen = new Set();
const dust = await sharp('assets/sky/dust.webp').metadata();
const cap = await sharp('assets/sky/cap.webp').metadata();
assert.deepEqual([cap.width, cap.height], [2048, 2048]);
assert.deepEqual([dust.width, dust.height], [width, height]);
for (const star of [...catalog.records, blackHoleSystem]) {
  const { data: field, width: w, height: h } = projectStarlight(disc, star.positionCells);
  let peak = 0, index = 0;
  for (let i = 0; i < field.length; i += 4) {
    if (!Number.isFinite(field[i] + field[i + 1] + field[i + 2] + field[i + 3])) assert.fail(star.id);
    if (field[i + 1] > peak) { peak = field[i + 1]; index = i / 4; }
  }
  assert.ok(peak > .01 && peak < .5, star.id + ' peak ' + peak);
  seen.add(peak + ':' + index + ':' + field[0]);
  const pos = new THREE.Vector3(...star.positionCells);
  if (Math.hypot(pos.x, pos.z) < 18) continue;
  const lon = ((index % w + .5) / w - .5) * 2 * Math.PI;
  const lat = ((Math.floor(index / w) + .5) / h - .5) * Math.PI;
  const direction = v(Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat));
  const error = direction.angleTo(pos.negate()) * 180 / Math.PI;
  assert.ok(error < 15, star.id + ' off axis by ' + error);
}
assert.equal(seen.size, catalog.records.length + 1);

// A clock set back by seconds leaves the eye as it was: it once threw the gain far below
// nothing, and every star punched a black square into the rings behind it.
{
  const eye = Object.assign(Object.create(GalacticSky.prototype), { gain: .36 }), deep = { planets: [], starViews: [] };
  for (const dt of [-7.4, 0, .016, 4]) { const gain = eye.adapt(camera, origin, deep, dt); assert.ok(gain >= .36 && gain <= 1, `the eye after ${dt} s: ${gain}`); }
}

// Simulate delayed loading, rerouting and return. Geometry and diffuse
// light must switch together and retain atmospheric and transit masking.
const scene = new THREE.Scene();
const maps = new Map(['home', 'dust', 'cap'].map(key => [key, new THREE.Texture()]));
const sky = Object.assign(Object.create(GalacticSky.prototype), { catalog, maps, adapt: () => 1, downloads: new AbortController() });
const universe = Object.assign(Object.create(Universe.prototype), {
  galacticSky: sky, system: { star: home }, nebulas: { visible: true },
  backdropMesh: {}, catalogBackdrop: {},
  spaceRadiance: {
    setSkyView(view) { this.view = view; },
    setDimming(dim) { this.dim = dim; },
  },
});
const draw = () => {
  universe.setStarDimming(.75);
  assert.equal(universe.updateSky(camera, origin, .1, .5), .5);
};
draw();
assert.equal(universe.backdropMesh.geometry, universe.catalogBackdrop);
maps.get('home').userData.ready = true;
draw();
sky.prepare(catalog.records[4]);
const discarded = sky.incoming.stars;
let released = false;
discarded.addEventListener('dispose', () => { released = true; });
sky.prepare(catalog.records[312]);
assert.ok(released);
draw();
assert.equal(sky.active.id, home.id);
universe.system.star = catalog.records[312];
draw();
assert.equal(universe.backdropMesh.geometry, universe.catalogBackdrop);
maps.get('dust').userData.ready = true;
draw();
assert.equal(universe.backdropMesh.geometry, universe.catalogBackdrop);
assert.equal(sky.preview(catalog.records[312]), null);
maps.get('cap').userData.ready = true;
for (const star of [catalog.records[312], catalog.records[1012], blackHoleSystem, home]) {
  universe.system.star = star;
  draw();
  assert.equal(universe.nebulas.visible, false);
  assert.equal(sky.active.id, star.id);
  assert.equal(universe.backdropMesh.geometry, sky.active.stars);
  assert.equal(universe.spaceRadiance.view, sky.active);
  assert.equal(!!sky.active.light, star !== home);
  assert.equal(universe.spaceRadiance.dim, .875);
}
// A portal borrows the destination's geometry and light field for its draw
// without consuming the route, changing the main probe or uploading it twice.
const uniforms = Object.fromEntries(['uMap', 'uDim', 'uSkyMode', 'uLight', 'uCap', 'uPhase', 'uHalo']
  .map(name => [name, { value: null }]));
const radiance = universe.spaceRadiance = Object.assign(Object.create(SpaceRadiance.prototype),
  { texture: new THREE.Texture(), material: { uniforms } });
const source = sky.active;
radiance.setSkyView(source);
radiance.setDimming(.75);
const target = { star: catalog.records[312], planets: [], starViews: [] };
sky.prepare(target.star);
const incoming = sky.incoming;
const restore = universe.borrowArrivalSky(camera, origin, target);
assert.equal(universe.backdropMesh.geometry, incoming.stars);
assert.equal(uniforms.uLight.value, incoming.columns);
assert.equal(uniforms.uDim.value, 0);
assert.equal(radiance.view, source);
assert.equal(sky.active, source);
assert.equal(sky.incoming, incoming);
restore();
assert.equal(universe.backdropMesh.geometry, source.stars);
assert.equal(uniforms.uMap.value, source.map);
assert.equal(uniforms.uLight.value, radiance.texture);
assert.equal(uniforms.uDim.value, .75);
const columns = incoming.columns, version = columns.version;
let retirements = 0;
columns.addEventListener('dispose', () => retirements++);
universe.borrowArrivalSky(camera, origin, target)();
assert.equal(incoming.columns, columns);
assert.equal(columns.version, version);
assert.equal(sky.select(target.star), incoming);
assert.equal(retirements, 0);
sky.dispose();
assert.equal(retirements, 1);
const shared = new THREE.Texture(), local = new THREE.Texture(), next = new THREE.Texture();
setSharedPbrEnvironment(shared);
const hull = createPbrMaterial('alloy'), cabin = createPbrMaterial('alloy', { envMap: local });
scene.add(new THREE.Mesh(new THREE.BufferGeometry(), [hull, cabin]));
setSharedPbrEnvironment(next, scene, shared);
assert.equal(hull.envMap, next);
assert.equal(cabin.envMap, local);

// Changing observer for a third time must release stale WebGL targets.
// The WebGPU bind group should continue to reference the same texture.
for (const isWebGPURenderer of [false, true]) {
  let bakes = 0, released = 0;
  const renderer = {
    isWebGPURenderer,
    PMREMGeneratorClass: class {
      compileEquirectangularShader() {}
      fromEquirectangular(source, reusable) {
        bakes++;
        if (!isWebGPURenderer) assert.ok(!reusable);
        return reusable || { texture: {}, dispose() { released++; } };
      }
    },
  };
  const sky = Object.create(SpaceRadiance.prototype);
  const light = projectStarlight(disc, home.positionCells, 64);
  const probes = new Set();
  for (const id of ['A', 'A', 'B', 'C']) {
    sky.view = { id, light };
    probes.add(sky.prepareEnvironment(renderer));
  }
  assert.equal(bakes, 3);
  assert.equal(probes.size, isWebGPURenderer ? 1 : 3);
  assert.equal(released, isWebGPURenderer ? 0 : 1);
}
console.log('PASS galactic sky: 1024 systems plus central black hole, wrap, seed, exposure, rerouting and probe ownership');
