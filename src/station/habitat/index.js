// The hero's cabin, the corridor and lookout outside it, and the lift down to A01.
//
//   const home = await loadHabitat();
//   scene.add(home.root, home.lift);      // home.lift is the car with its shaft; put it where it stops
//   home.set({ shade: 1, cabinDoor: .4, lights: { cabin: { ceiling: 0 } } });
//   home.update(seconds);                 // once a frame, before drawing
//
// Frame: x to the right of someone who steps out of the lift, y up, -z ahead of
// them, origin in the middle of the lift's landing door on the floor, metres.
// Sizes, places and travel come with the packages (see plan of tools/blender/tianque/habitat).
import * as THREE from 'three';
import { textureLoader } from '../../binary-asset.js';
import { worldMaterialPort } from '../../webgpu/registry.js';
import { parseStation, stationAsset } from '../read-mesh.js';
import { code, layout } from './finish-wgsl.js';
import { SIZE, drawPage } from './page.js';
import { prints } from './prints.js';
import { jackets } from './jacket.js';
import { ABOVE, BELOW, daylight, rings, shaftAt } from './ride.js';

const ASSETS = '/assets/station/', SHEETS = '/assets/halcyon/surfacing/';
// layers of the detail maps, by the number in finish-wgsl.js
const LAYERS = ['walnut', 'linen-weave', 'wall-weave', 'leather-pad', 'carpet-loop', 'deck-coating', 'panel-satin'];
const V3 = THREE.Vector3, V4 = THREE.Vector4, vec = (n) => Array.from({ length: n }, () => new V4());
const ZONE = { Cabin: 0, Hall: 1, Car: 2, Shaft: 3 };
const OF = { Cabin: 'Cabin', CabinDoor: 'Cabin', CabinDoorOut: 'Hall', Shade: 'Cabin', LockerDoor: 'Cabin', Chair: 'Cabin', QuiltOff: 'Cabin', Hall: 'Hall', Outside: 'Hall', LandingUp: 'Hall', LandingLow: 'Hall', Car: 'Car', CarDoorUp: 'Car', CarDoorLow: 'Car', ShaftShut: 'Shaft', ShaftDoor: 'Shaft', ShaftOpen: 'Shaft' };
// a room's exposure and contrast; the strength of every group that makes the picture with all of them on
export const LOOK = {
  exposure: 1, contrast: { Cabin: .20, Hall: .26, Car: .22, Shaft: .25 },
  Cabin: { ceiling: [3.5, 3.5, 3.5], bed: [3.2, 3.2, 3.2], desk: [2.1, 2.1, 2.1], window: [26, 26, 26] }, Hall: { lamps: [2.0, 2.0, 2.0], window: [15, 15, 15] },
  Car: { lamp: [1.9, 1.9, 1.9], glass: [1, 1, 1] }, Shaft: { ring: [1.3, 1.3, 1.3], space: [4, 4, 4] },
  lens: { Cabin: [1.35, 3.6, 3.0, 0], Hall: [1.9, 0], Car: [1.5, 0], Shaft: [2.6, 0] },
};
const AIR = .011;             // of the light in the shaft, what its air takes away in a metre and gives back as haze
const names = { Cabin: ['ceiling', 'bed', 'desk', 'window'], Hall: ['lamps', 'window'], Car: ['lamp', 'glass'], Shaft: ['ring', 'space'] };
const FIRST_LENS = { Cabin: 0, Hall: 4, Car: 6, Shaft: 8 };

const port = worldMaterialPort((material, groups, glazing) => {
  material.userData.wgslWorld = {
    code: code(groups, glazing), layout: layout(groups), uniforms: material.uniforms,
    attributes: [['position'], ['normal'], ['aBase'], ['aInfo'], ['aSheet'], ...Array.from({ length: groups }, (_, i) => ['aLight' + i])],
    textures: [{ binding: 1, uniform: 'sheetMap', kind: '2d-array', sampler: { binding: 2 } }, { binding: 3, uniform: 'wearMap' }, { binding: 4, uniform: 'probeMap', sampler: { binding: 5 } },
      { binding: 6, uniform: 'pageMap', sampler: { binding: 7 } }, { binding: 8, uniform: 'grainMap' }],
    phase: glazing ? 'transparent' : 'opaque', castShadow: false, firstDrawRequired: !glazing,
    state: { depthTest: true, depthWrite: !glazing, cullMode: 'none', blend: glazing ? 'alpha' : 'none' },
  };
  return material;
});

const image = async (url) => { const answer = await fetch(url); if (!answer.ok) throw new Error(url + ' ' + answer.status); return createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); };

/** Normals and grey detail of the ship's cloths and woods, one layer each: x, y, detail with its mean at 128. */
async function sheets(size = 1024) {
  const data = new Uint8Array(size * size * 4 * LAYERS.length), canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d', { willReadFrequently: true });
  const read = async (name) => { const picture = await image(SHEETS + name + '.jpg'); g.drawImage(picture, 0, 0, size, size); picture.close(); return g.getImageData(0, 0, size, size).data; };
  for (const [i, name] of LAYERS.entries()) {
    const normal = await read(name + '-normal'), detail = await read(name + '-detail'), at = i * size * size * 4; let sum = 0;
    for (let k = 0; k < detail.length; k += 4) sum += detail[k] + detail[k + 1] + detail[k + 2];
    const even = 128 / (sum / (size * size * 3));
    for (let k = 0; k < detail.length; k += 4) { data[at + k] = normal[k]; data[at + k + 1] = normal[k + 1]; data[at + k + 2] = Math.min(255, (detail[k] + detail[k + 1] + detail[k + 2]) / 3 * even); data[at + k + 3] = 255; }
  }
  const texture = new THREE.DataArrayTexture(data, size, size, LAYERS.length);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 8; texture.needsUpdate = true;
  return texture;
}

export async function loadHabitat(options = {}) {
  const [room, lift, sheetMap, probeImage, photo] = await Promise.all([
    stationAsset(ASSETS + 'habitat.glb', options).then(parseStation), stationAsset(ASSETS + 'lift.glb', options).then(parseStation),
    sheets(), image(ASSETS + 'habitat-probe.jpg'), image(ASSETS + 'habitat-photo.jpg').catch(() => null)]);
  const loader = textureLoader(THREE.Texture, options), tile = (url, wrap = THREE.RepeatWrapping) => { const t = loader.load(url); t.wrapS = t.wrapT = wrap; t.anisotropy = 8; return t; };
  const probeMap = new THREE.Texture(probeImage); Object.assign(probeMap, { flipY: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d'); await document.fonts?.ready; const page = { floor: 'R', moving: 0, screen: true, photo }; drawPage(g, page);
  const pageMap = new THREE.CanvasTexture(canvas); pageMap.flipY = false; pageMap.anisotropy = 8;
  const maps = { sheetMap, probeMap, pageMap, wearMap: tile(ASSETS + 'room-wear.jpg'), grainMap: tile(SHEETS + 'finish-grain.jpg', THREE.MirroredRepeatWrapping) };
  const plan = room.scene.userData, car = lift.scene.userData, probe = car.probe ?? plan.probe, own = Object.fromEntries(Object.entries(maps).map(([k, value]) => [k, { value }]));

  // ---- what every mesh of a zone shares
  const boxes = vec(16), tiles = vec(3); probe.ranges.forEach((v, i) => tiles[i >> 2].setComponent(i % 4, v));
  const glow = vec(3); glow[2].set(0, 0, 1, 1);
  const eyes = { cabin: [[2.9, 0, -6.6], [8.4, 2.45, -2.7]], lobby: [[-2.6, 0, -6.6], [2.6, 2.9, 0]], corridor: [[-6.6, 0, -2.4], [12.6, 2.5, 0]], car: [[-1.05, 0, .35], [1.05, 2.45, 2.55]], shaft: [[-4, -60, 2.86], [4, 66, 11.6]] };
  const roomsOf = { Cabin: ['cabin', 'cabin'], Hall: ['lobby', 'corridor'], Car: ['car', 'car'], Shaft: probe.places.shaft ? ['shaft', 'shaft'] : ['car', 'car'] };
  const W = plan.window, frame = (r) => [new V4(...r.slice(0, 4)), new V4(r[4], -W.wall[0], -W.wall[0] - W.wall[1], -W.wall[0] - W.wall[1]), new V4(9, 1, 1, 0)];
  const zones = Object.fromEntries(Object.keys(ZONE).map((name) => {
    const groups = names[name].length, look = vec(6);
    roomsOf[name].forEach((key, i) => { const { eye, tile } = probe.places[key]; look[i * 3].set(...eyes[key][0], tile); look[i * 3 + 1].set(...eyes[key][1], 2.6); look[i * 3 + 2].set(...eye, 0); });
    return [name, {
      dials: { value: new V4(LOOK.exposure, 0, LOOK.contrast[name], ZONE[name]) }, tint: { value: vec(groups) }, source: { value: vec(groups) }, glow: { value: glow }, tiles: { value: tiles }, room: { value: look },
      pane: { value: frame(name === 'Cabin' ? W.cabin : W.look) }, sun: { value: new V4(0, 0, -1, .0047) }, flux: { value: new V4() }, bounce: { value: new V4() },
      doorA: { value: vec(3) }, doorB: { value: vec(3) }, boxes: { value: name === 'Cabin' ? boxes : vec(16) }, passing: { value: new V4(9, -9, 1, 0) }, ...own,
    }];
  }));
  zones.Cabin.pane.value[1].w = -6.74; zones.Cabin.pane.value[2].set(W.gap, 1 / (W.cabin[3] - W.cabin[1]), 1, 0);
  const SOURCES = { Cabin: [[5.72, 2.42, -4.17], [3.05, 1.24, -5.72], [7.42, 1.12, -6.28], [5.2, 1.75, -7.4]], Hall: [[0, 6, -1.4], [0, 1.6, -7.6]], Car: [[0, 3.4, 1.45], [0, 1.3, 3.6]], Shaft: [[0, 5.2, 6], [0, 3, 14]] };
  const TRUST = { Cabin: [.8, .9, .9, .85], Hall: [.55, .8], Car: [.7, .8], Shaft: [.4, .6] };
  for (const [name, rows] of Object.entries(SOURCES)) rows.forEach((p, i) => zones[name].source.value[i].set(...p, TRUST[name][i]));

  // ---- meshes
  const root = new THREE.Group(), carRoot = new THREE.Group(), shaft = new THREE.Group(), blind = new THREE.Group(), meshes = [], nodes = {}, materials = []; root.name = 'Tianque / living ring'; carRoot.name = 'Tianque / lift'; shaft.name = 'Tianque / shaft'; carRoot.add(shaft);
  const moves = { ...plan.moves, ...car.moves }, ranges = { ...plan.ranges, ...car.ranges }, models = {};
  for (const file of [room, lift]) for (const mesh of [...file.scene.children].filter((o) => o.isMesh)) {
    const { name, geometry } = mesh, glazing = name.endsWith('Glass'), node = glazing ? name.slice(0, -5) : name, zone = OF[node], groups = names[zone].length;
    for (const [from, to] of [['color', 'aBase'], ['_info', 'aInfo'], ['_sheet', 'aSheet'], ...Array.from({ length: groups }, (_, i) => ['_light' + i, 'aLight' + i])]) { geometry.setAttribute(to, geometry.getAttribute(from)); geometry.deleteAttribute(from); }
    mesh.material.dispose?.();
    const place = { value: new THREE.Matrix4() };
    const material = port(new THREE.ShaderMaterial({ name: 'Tianque / ' + name, side: THREE.DoubleSide, transparent: glazing, depthWrite: !glazing, uniforms: { ...zones[zone], place, ranges: { value: new V4(...ranges[name], ...Array(4 - groups).fill(1)) } } }), groups, glazing);
    materials.push(material); mesh.material = material; mesh.userData.hall = true; mesh.userData.node = node; if (glazing) mesh.renderOrder = 2;
    if (zone === 'Shaft') { models[name] = mesh; mesh.updateMatrix(); place.value.copy(mesh.matrix); continue; }
    const parent = file === room ? root : carRoot, pivot = moves[node]?.pivot ?? [0, 0, 0];
    const holder = nodes[node] ??= Object.assign(new THREE.Group(), { name: node }); holder.position.set(...pivot); holder.userData.home = new V3(...pivot);
    if (!holder.parent) parent.add(holder);
    mesh.position.sub(holder.userData.home); mesh.name = 'Tianque / ' + name.toLowerCase(); holder.add(mesh); mesh.userData.place = place.value; mesh.userData.under = parent; meshes.push(mesh);
  }
  // as many modules of the shaft as the glass shows, and a lid where they end; each is any of the three kinds
  const KINDS = { ShaftShut: 'shut', ShaftDoor: 'door', ShaftOpen: 'open' };
  const stack = Array.from({ length: ABOVE + 1 + BELOW }, () => { const module = new THREE.Group(); for (const [name, model] of Object.entries(models)) { const mesh = new THREE.Mesh(model.geometry, model.material); mesh.position.copy(model.position); mesh.scale.copy(model.scale); mesh.renderOrder = model.renderOrder; mesh.userData.hall = true; mesh.userData.kind = KINDS[name]; mesh.name = 'Tianque / ' + name.toLowerCase(); module.add(mesh); meshes.push(mesh); } shaft.add(module); return module; });

  // the mean of every group, by which a surface knows whether a lamp reaches it
  const mean = {}; for (const mesh of meshes) { const { node } = mesh.userData, zone = OF[node]; if (!node || node !== zone) continue; const G = mesh.geometry; mean[zone] = names[zone].map((_, i) => { const a = G.getAttribute('aLight' + i); let s = 0, n = 0; for (let k = 0; k < a.count; k += 7) { const v = (a.getX(k) * 65280 + a.getY(k) * 255) / 65520; s += v * v; n++; } return s / n * ranges[zone][i]; }); }

  // ---- state
  // trunk: whether there is room behind the glass for the shaft to be drawn
  const state = { trunk: true, shade: 0, cabinDoor: 0, landing: 0, carDoor: 0, locker: 0, chair: { slide: 0, turn: 0 }, metres: 0, exposure: LOOK.exposure,
    lights: { cabin: { ceiling: 1, bed: 1, desk: 1, window: 1 }, hall: { lamps: 1, window: 1 }, car: { lamp: 1, glass: 1 }, shaft: { ring: 1, space: 1 } },
    sun: { direction: new V3(-.59, .29, -.75).normalize(), colour: new THREE.Color(1, .93, .84), strength: 0, haze: .016 } };
  // what stands in the sun: low and high corners in the plan's frame
  const solids = [[[2.9, 0, -6.55], [5.10, .70, -5.45]], [[5.36, .70, -6.60], [7.96, .745, -5.95]], [[6.53, .84, -6.45], [7.24, 1.28, -6.34]], [[6.26, .40, -5.86], [6.74, .47, -5.38]], [[6.28, .55, -5.40], [6.72, .96, -5.36]], [[5.36, 0, -6.6], [5.86, .70, -6.0]]];
  function box(i, lo, hi) { boxes[i * 2].set(...lo, 0); boxes[i * 2 + 1].set(...hi, 1); }
  solids.forEach(([lo, hi], i) => box(i, lo, hi));
  const slide = (name, share) => { const node = nodes[name], move = moves[name]; if (!node || !move) return; node.position.copy(node.userData.home); if (move.slide) node.position.addScaledVector(new V3(...move.slide), share); };
  const turn = (name, share) => { const node = nodes[name], move = moves[name]; if (node && move?.turn) node.quaternion.setFromAxisAngle(new V3(...move.turn[0]).normalize(), THREE.MathUtils.degToRad(move.turn[1] * share)); };
  const inverse = new THREE.Matrix4(), LUMA = (c) => c[0] * .2126 + c[1] * .7152 + c[2] * .0722;

  function apply() {
    const { lights, sun } = state;
    slide('Shade', state.shade); slide('CabinDoor', state.cabinDoor); slide('CabinDoorOut', state.cabinDoor); slide('LandingUp', state.landing); slide('LandingLow', state.landing); slide('CarDoorUp', state.carDoor); slide('CarDoorLow', state.carDoor);
    turn('LockerDoor', state.locker); slide('Chair', state.chair.slide); turn('Chair', state.chair.turn);
    for (const [zone, U] of Object.entries(zones)) {
      const dial = lights[zone.toLowerCase()], base = LOOK[zone];
      U.dials.value.x = state.exposure;
      names[zone].forEach((name, i) => { const k = dial[name] ?? 1, c = base[name]; U.tint.value[i].set(c[0] * k, c[1] * k, c[2] * k, mean[zone]?.[i] ?? 1); const at = FIRST_LENS[zone] + i; glow[at >> 2].setComponent(at % 4, LOOK.lens[zone][i] * k); });
      const s = zone === 'Hall' ? lights.hall.window : lights.cabin.window; void s;
      U.sun.value.set(sun.direction.x, sun.direction.y, sun.direction.z, .0047); U.flux.value.set(sun.colour.r * sun.strength, sun.colour.g * sun.strength, sun.colour.b * sun.strength, sun.strength > 0 ? sun.haze : 0);
    }
    glow[2].z = 1; glow[2].w = state.screen ?? 1;
    // the patch of sun gives some of itself back to the room
    const into = Math.max(0, -sun.direction.z) * sun.strength, area = 4.9 * Math.min(1, W.gap + state.shade), c = sun.colour, back = into * (area * .0052 + .0011);
    // (and some of it creeps in round the shut shade)
    zones.Cabin.bounce.value.set(c.r * back, c.g * back * .86, c.b * back * .70, 0); zones.Hall.bounce.value.set(c.r, c.g * .95, c.b * .9, 0).multiplyScalar(into * .012);
    zones.Cabin.pane.value[2].x = Math.min(W.cabin[3] - W.cabin[1] + .1, W.gap + state.shade * moves.Shade.slide[1]);
    // an open door lights the room behind it with what the other room has
    const doorway = (U, slot, at, z, side, colour, open) => { const d = U[slot].value; d[0].set(...at); d[1].set(z, side, 0, 0); d[2].set(...colour, open > .001 ? 1 : 0); };
    const hall = [.62, .66, .70].map((v) => v * .42 * lights.hall.lamps), cabin = [.70, .60, .47].map((v) => v * (.40 * lights.cabin.ceiling + .10 * lights.cabin.bed + .08 * lights.cabin.desk)), box_ = [.70, .72, .72].map((v) => v * .5 * lights.car.lamp);
    const [u0, u1] = [3.925, 4.875], left = u0 + .95 * (1 - state.cabinDoor);
    // (those of the lift part up and down from the height of the handrail)
    const gap = (open) => [-.65, .9525 * (1 - open), .65, .9525 + 1.2475 * open];
    doorway(zones.Cabin, 'doorA', [u0, 0, u0 + .95 * state.cabinDoor, 2.08], -2.72, -1, hall, state.cabinDoor); void left; void u1;
    doorway(zones.Hall, 'doorA', [u0, 0, u0 + .95 * state.cabinDoor, 2.08], -2.38, 1, cabin, state.cabinDoor);
    doorway(zones.Hall, 'doorB', gap(state.landing), .02, -1, state.away ? [0, 0, 0] : box_, state.landing);
    doorway(zones.Car, 'doorA', gap(state.carDoor), .30, 1, state.facing ?? hall, state.carDoor);
    // the shaft behind the glass
    const rows = shaftAt(state.metres); stack.forEach((module, i) => { module.position.y = rows[i].y; const kind = rows[i].kind === 'door' && !models.ShaftDoor ? 'shut' : rows[i].kind; for (const mesh of module.children) mesh.visible = !mesh.userData.kind || mesh.userData.kind === kind; });
    shaft.visible = state.trunk; blind.visible = !state.trunk;
    const [a, b] = rings(state.metres), day = daylight(state.metres); zones.Car.passing.value.set(a, b, .55 * lights.shaft.ring * (1 - .7 * day), .18 * lights.shaft.ring + 2.4 * day * lights.shaft.space);
    zones.Shaft.passing.value.set(9, probe.places.shaft ? AIR : -9, 0, 1);
    for (const mesh of meshes) { const { place, under } = mesh.userData; if (!place) continue; mesh.parent.updateMatrix(); mesh.updateMatrix(); place.multiplyMatrices(mesh.parent.matrix, mesh.matrix); void under; }
  }
  const merge = (to, from) => { for (const [k, v] of Object.entries(from)) if (v && typeof v === 'object' && !Array.isArray(v) && !v.isVector3 && !v.isColor && to[k] && typeof to[k] === 'object') merge(to[k], v); else if (v?.isVector3 || v?.isColor) to[k].copy(v); else to[k] = v; };
  const redraw = (changes) => { Object.assign(page, changes); drawPage(g, page); pageMap.needsUpdate = true; };
  const cabin = meshes.find(({ name }) => name === 'Tianque / cabin'), like = (name, own = {}) => port(new THREE.ShaderMaterial({ name: 'Tianque / ' + name, side: THREE.DoubleSide, uniforms: { ...zones.Cabin, ...own, place: { value: new THREE.Matrix4() }, ranges: { value: new V4(...ranges.Cabin) } } }), names.Cabin.length, false);
  const wall = prints({ cabin, anchors: plan.anchors, groups: names.Cabin.length, material: (map) => like('photographs', { pageMap: { value: map } }) }); root.add(wall.root);
  const dark = like('jacket'); materials.push(dark); for (const [name, geometry] of Object.entries(jackets(W, names.Cabin.length))) { const mesh = new THREE.Mesh(geometry, dark); mesh.name = 'Tianque / jacket of the ' + name; mesh.userData.hall = true; (name === 'rooms' ? root : name === 'car' ? carRoot : name === 'top' ? stack[0] : name === 'foot' ? stack.at(-1) : blind).add(mesh); }
  carRoot.add(blind); apply(); void inverse; void LUMA;
  return {
    root, lift: carRoot, shaft, nodes, meshes, moves, state, plan: { ...plan, car }, anchors: { ...plan.anchors, ...car.anchors }, walk: { ...plan.walk, ...car.walk }, bent: plan.bent, blocks: plan.blocks, zones, page: { canvas, context: g, texture: pageMap, redraw }, box, photographs: wall,
    /** Any part of the state (see above); the rest stays. Doors, shade: 0 shut .. 1 open. */
    set(changes) { merge(state, changes); apply(); },
    update(seconds) { for (const U of Object.values(zones)) U.dials.value.y = seconds; },
    dispose() { wall.dispose(); for (const mesh of meshes) mesh.geometry.dispose(); for (const material of materials) material.dispose(); for (const texture of Object.values(maps)) texture.dispose(); },
  };
}
