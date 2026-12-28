// The star map by itself, over the real catalogue, without the game (tools/map-lab.mjs).
import * as THREE from 'three';
import { Universe } from '/src/galaxy.js';
import { StarMap } from '/src/starmap.js';
import { ACTIVE_GALAXY_ID, getGalaxyConfig, resolveBodyTuning } from '/src/world-config.js';
import { Charts } from '/src/atlas/charts.js';
import { ChartCard } from '/src/atlas/chart-card.js';
import { Places } from '/src/atlas/places.js';
import { SystemWorlds } from '/src/atlas/system-worlds.js';

const galaxy = getGalaxyConfig(ACTIVE_GALAXY_ID), query = new URLSearchParams(location.search);
const tuning = (systemId, bodyId) => resolveBodyTuning({ galaxyId: galaxy.id, seed: galaxy.seed, systemId, bodyId });
const universe = new Universe(galaxy.seed, new THREE.Scene(), { galaxyId: galaxy.id, blackHoleSystem: galaxy.blackHoleSystem, bodyTuning: tuning, deferSecondaryHomeBodies: true });
const adapter = query.get('card') === '0' ? null : await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }), l = adapter?.limits;
const device = await adapter?.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: l.maxStorageBufferBindingSize, maxBufferSize: l.maxBufferSize, maxStorageBuffersPerShaderStage: Math.min(10, l.maxStorageBuffersPerShaderStage) } });
const kept = new Map(), store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
universe.system.ports = [{ site: { id: 'a', name: '天阙港', type: 'orbital-port', altitude: 420000 }, planet: { name: '瑞亚星' }, bay: { id: 'A-07' } }, { site: { id: 'b', name: '镇海船坞', type: 'orbital-yard', altitude: 300000 }, planet: { name: '居里星' }, bay: { id: 'B-02' } }];
const lab = window.lab = { hours: 6, state: query.get('state') ?? 'space', here: null, universe, bound: null, places: new Places(store), charts: new Charts(device ? new ChartCard(() => device) : null) };
lab.map = new StarMap({
  getUniverse: () => universe, getNav: () => ({ pos: universe.homeStar.pos.clone(), vel: new THREE.Vector3() }), getSeed: () => galaxy.seed, getState: () => lab.state, getTime: () => lab.hours,
  onRequestClose() {}, onWarpTarget: (star, bodyId, destination) => { lab.bound = { star: star.id, bodyId, destination }; }, onPortTarget() {}, onClearCourse() {},
  charts: lab.charts, places: lab.places, worlds: new SystemWorlds({ live: () => null, tuning }), getHere: () => lab.here, onGoal: (goal) => lab.places.setGoal(goal),
});
const until = async (f, ms = 25000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) return false; await new Promise((r) => setTimeout(r, 40)); } return true; };
lab.until = until;
/** system, body: what to go to. dir, radii: where to turn the globe, and how near. */
lab.go = async ({ system, body, dir, radii, full = true }) => {
  const { map } = lab; if (!map.isOpen) map.open();
  if (system !== undefined && (map.mode !== 'system' || map.selectedStar.id !== system)) {
    if (map.mode === 'system') { map.setMode('galaxy'); await until(() => !map._viewTransition); }
    map.selectStar(universe.catalogStarById.get(system) ?? universe.homeStar, false); map.setMode('system'); await until(() => map.sysview?.bodies.length && !map._viewTransition);
  }
  const view = map.sysview;
  if (body !== undefined) { const record = [...view.bodies, ...view.moons].find((r) => r.body.bodyId === body); map.onBodySelect(record?.body ?? null); if (record?.globe) await until(() => record.chart?.n >= (full ? 256 : 48)); }
  if (dir) { const [x, y, z] = dir, k = 1 / Math.hypot(x, y, z); await until(() => !view._cameraTween); view.lookTo({ x: x * k, y: y * k, z: z * k }, radii ?? 5); }
  await until(() => !view?._cameraTween); return view?.selected ? { zoom: view.cameraDistance / view.selected.radius, sheet: view.selected.chart?.sheet?.n ?? 0 } : null;
};
window.ready = true;
