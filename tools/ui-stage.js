// The page side of tools/ui-shots.js: stands where src/main.js stands, drives
// the game's own UI class with made-up readings and builds no world.
import { showGraphicsNotice } from '../src/graphics-notice.js';
import { Color, Group, Quaternion, Vector3 } from 'three';
import { UI } from '../src/ui.js';
import { installGamepad } from '../src/gamepad.js';
import { installGameShell } from '../src/game-shell.js';
import { coursePlace, groundPlace, landingPlace, systemPlace, voyagePlace, worldPlace } from '../src/hud-readings.js';
import { QUALITY_PROFILES, resolveGraphicsSettings } from '../src/graphics-settings.js';
import { setInputDevice } from '../src/key-glyphs.js';
import { VERSION } from '../src/version.js';
import { isChinese } from '../src/i18n/index.js';
import { localName } from '../src/i18n/names.js';
import { StarMap } from '../src/starmap.js';
import { PhotoMode } from '../src/photo-mode.js';
import { ShipRadio } from '../src/radio.js';
import { ShipRadioUI } from '../src/radio-ui.js';
import { FleetViewer } from '../src/station/fleet.js';
import { HALCYON } from '../src/halcyon/ship/ships/halcyon.js';

const $ = id => document.getElementById(id);
// The made-up readings are written here rather than in the language files.
const said = (zh, en) => (isChinese() ? zh : en);
$('version').textContent = 'v' + VERSION;
// As at boot: HUD opacity, and the controller style sheets.
installGameShell();
installGamepad();
const ui = new UI({ galaxyName: localName('银河系') });
ui.setGraphicsSettings(resolveGraphicsSettings({}), QUALITY_PROFILES.ultra,
  { gpu: said('示例显卡', 'Sample GPU'), recommendedQuality: 'ultra', actualBackend: 'webgpu' });

const DOSSIER = { catalog: 'MW-0038', name: said('示例行星', 'Sample Planet'), system: said('示例星系', 'Sample System'), type: said('繁茂类地', 'Lush world'),
  gravity: '0.98 g', temperature: '17 °C', atmosphere: said('氮氧 · 可呼吸', 'N₂ / O₂ · Breathable'), moons: '2' };

// A world, a star system and a voyage with just enough about them to be read.
const SUN = new Vector3(.86, -.28, .42).normalize();
const world = (name, type, more = {}) => ({
  bodyId: name, name, type, isMoon: false, gravity: 9.81, R: 2.5e6, atmosphere: { composition: ['N₂', 'O₂'], pressureBar: .49 },
  equilibriumK: 290, sunDirLocal: SUN, hasLiquid: true, liquid: 'water', seaLevel: 0, seaRadius: 2.5e6,
  biomeAt: () => 'dryland', height: () => 40, surfaceRadius(d) { return this.R + this.height(d); }, ...more,
});
const HERE = new Vector3(.62, .5, -.6).normalize();
const hill = (steep, rough) => d => {
  const m = d.x * 2.5e6, n = d.z * 2.5e6;
  return 60 + steep * m + rough * (Math.sin(m / 9) + .5 * Math.sin(m / 3.7 + 1) + .3 * Math.sin(n / 5));
};
const HOME = world('瑞亚星', 'lush'), THERE = world('居里星', 'ocean', { equilibriumK: 252 });
const AIR = { temperatureK: 288, coverage: .3, sustained: 7, precipitation: 0, precipitationKind: 'none', storm: 0 };
const GOAL = { body: THERE, label: '居里星' };
const here = (hours, weather = AIR) => ({ direction: HERE, height: 40, hours, weather, home: '法拉第星系' });
const voyage = (share, more) => ({ goal: GOAL, flying: true, phase: 'run', plan: {}, remaining: 24 * (1 - share), total: 24, distance: 2.93e8, shown: 6139000, ...more });
const orbit = (id, d) => ({ body: { bodyId: id }, frame: { position: new Vector3(d, 0, 0) } });
const planets = [6e8, 9e8, 1.4e9, 2.1e9, 3e9, 4.4e9].map((d, i) => orbit('p' + i, d));
const SYSTEM = { name: '法拉第星系', starViews: [{ positionUniv: new Vector3() }], frames: new Map(planets.map(p => [p.body.bodyId, p.frame])),
  spec: { systemId: 'a', stars: [{ spectralClass: 'G8V' }], bodies: planets.map(p => p.body), compactObjects: [] } };

function pad(planet, pitch) {
  const up = new Vector3(0, 1, 0), quat = new Quaternion().setFromAxisAngle(up, -Math.PI / 2);
  const parkedLocalQuat = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), pitch).multiply(quat);
  return { padLocal: up.clone().multiplyScalar(planet.surfaceRadius(up) + 2.26), parkedLocalQuat, slopeDeg: Math.abs(pitch) * 180 / Math.PI };
}
const slope = world('瑞亚星', 'lush', { height: hill(.094, .16) }), crag = world('瑞亚星', 'lush', { height: hill(.36, 1.1) });
const sea = world('瑞亚星', 'lush', { height: () => -38 });
const straightDown = { pad: null, below: new Vector3(0, 2.5e6, 0), ahead: new Vector3(1, 0, 0), weather: AIR };

// What the corners say; `after` seconds in they have shrunk to one line.
const CORNERS = {
  arrive: { place: () => worldPlace(HOME, here(13.2)), altitude: 5250000, speed: 0 },
  cruise: { place: () => worldPlace(HOME, here(10.4)), after: 20, altitude: 49018, speed: 612 },
  low: { place: () => groundPlace(HOME, { ...here(9.2, { ...AIR, coverage: .9 }), height: -20 }), altitude: 2883, speed: 246 },
  dusk: { place: () => groundPlace(world('瑞亚星', 'lush', { biomeAt: () => 'grass' }), here(17.05, { ...AIR, coverage: .9 })), altitude: 420, speed: 96 },
  night: { place: () => worldPlace(world('居里星', 'ice', { atmosphere: { composition: ['N₂', 'CH₄'], pressureBar: .03 }, equilibriumK: 205 }), here(23.4)), altitude: 5250000, speed: 0 },
  giant: { place: () => worldPlace(world('巴塔哥尼亚星', 'gasGiant', { isGasGiant: true, gravity: 21.5, atmosphere: { composition: ['H₂', 'He'], pressureBar: null }, equilibriumK: 124 }), here(8.1)), altitude: 9.2e7, speed: 900 },
  deep: { place: () => systemPlace(SYSTEM, new Vector3(1.8e9, 0, 0)), altitude: null, speed: 8200 },
  lock: { place: () => worldPlace(HOME, here(14.6)), after: 20, course: () => coursePlace(GOAL, { distance: 3.11e8, seconds: 19.4 }), altitude: 293813, speed: 540, marker: { distance: said('31.1 万 km', '311,000 km') } },
  'lock-rest': { place: () => worldPlace(HOME, here(14.6)), course: () => coursePlace(GOAL, { distance: 3.11e8, seconds: 19.4 }), after: 20, settled: true, altitude: 293813, speed: 540, marker: { distance: said('31.1 万 km', '311,000 km') } },
  voyage: { voyage: () => voyagePlace(voyage(.52)), altitude: 1e6, speed: 540, marker: { distance: said('29.3 万 km', '293,000 km') } },
  spool: { place: () => worldPlace(HOME, here(14.6)), after: 20, voyage: () => voyagePlace(voyage(0, { flying: false, phase: 'align', charge: .43, off: 0, shown: 540 })), altitude: 293813, speed: 540 },
  land: { place: () => groundPlace(HOME, here(8.47, { ...AIR, temperatureK: 287, sustained: 8, coverage: .5 })), after: 20, ground: () => landingPlace(slope, { pad: pad(slope, .094), weather: AIR }), altitude: 95, speed: 38 },
  steep: { place: () => groundPlace(HOME, here(8.47)), after: 20, ground: () => landingPlace(crag, straightDown), altitude: 95, speed: 38 },
  sea: { place: () => groundPlace(HOME, { ...here(8.47), height: -38 }), after: 20, ground: () => landingPlace(sea, { pad: { ...pad(HOME, 0), afloat: true }, weather: AIR }), altitude: 95, speed: 38 },
};

// Flight readings keep coming, as they do in play, so the instruments draw.
function fly(readings, corner = CORNERS.cruise, deck = false) {
  ui.setHudMode('space');
  ui.setCockpitView(deck);
  ui.setSystem(said('示例星系', 'Sample System'));
  ui.setAltitude(corner.altitude, readings.speed);
  ui.setHeading(72);
  ui.setHint(said('<b>W/S</b> 推进/反推 · <b>A/D</b> 侧推 · <b>R/C</b> 升降 · <b>Q/E</b> 滚转 · <b>M</b> 星图',
    '<b>W/S</b> Thrust/Reverse · <b>A/D</b> Strafe · <b>R/C</b> Up/Down · <b>Q/E</b> Roll · <b>M</b> Map'), true);
  if (corner.marker) ui.setDestinationMarker({ show: true, name: localName('居里星'), distance: corner.marker.distance, x: innerWidth * .6, y: innerHeight * .4 });
  const { captions } = ui.shipHud;
  const words = () => Object.fromEntries(['place', 'course', 'voyage', 'ground'].map(k => [k, corner[k]?.() ?? null]));
  // Let the clock of the corners run ahead to the moment the state is about.
  if (corner.after) {
    const { place, course, ...rest } = words();
    captions.director.update(0, { place, course: corner.settled ? course : null });
    captions.director.update(corner.after, { place, course: corner.settled ? course : null });
    if (rest.ground) for (let i = 0; i < 2; i++) captions.director.update(1.3, { place, ground: rest.ground });
  }
  let last = performance.now();
  const tick = now => {
    ui.setFlightTelemetry({ speedLimit: 1200, pulseFuelMax: 140, ...readings });
    if (captions.due((now - last) / 1000, !deck)) captions.update(words(), .7);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const CRUISE = { speed: 420, pulseFuel: 96 };

function hero() {
  ui.showHero(true);
  ui.setHeroDossier(DOSSIER);
  // As main.js does when the title backdrop is the home port: the small card.
  $('hero-dossier').classList.add('orbital');
  $('hero-dossier').querySelector('.hero-port').hidden = false;
}

function pause() {
  fly(CRUISE);
  $('pause-status').textContent = said('示例星系  ·  示例行星', 'Sample System  ·  Sample Planet');
  $('pause-overlay').classList.remove('hidden');
  $('resume-btn').focus();
}

function settings(tab) {
  hero();
  ui.showGraphicsSettings(true);
  ui.graphicsMenu.selectTab(tab, false);
}

// The screens that need no game running behind them.
function starMap(systemView) {
  const star = { id: '0,0,0', pos: new Vector3(3, 0, 0), color: new Color(0xfff2d0) };
  const universe = { galaxyId: 'milky-way', specialDestinations: [], civilizationSites: [],
    system: { star: { id: 'elsewhere' }, ports: [], spec: { properName: '' } } };
  const map = new StarMap({ getUniverse: () => universe, getNav: () => ({ pos: new Vector3() }),
    getSeed: () => 'MILKY-038', getState: () => 'space' });
  map.isOpen = true;
  map.world = new Group();
  map.root.classList.remove('hidden');
  document.body.classList.add('starmap-open');
  map.els.loading.classList.add('done');
  if (systemView) {
    map.mode = 'system';
    map.root.classList.replace('mode-galaxy', 'mode-system');
  }
  map.updateRail();
  map.updateHints();
  map.updateResponsiveLayout();
  map.selectStar(star, false);
  if (systemView) map.onBodySelect(map.systemPreview(star).bodies[1]);
}

function photo(tab) {
  const mode = new PhotoMode({ host: {
    context: () => ({ system: localName('法拉第星系'), body: localName('瑞亚星'), timeLabel: said('当地 10:24', 'Local 10:24') }),
    timeAvailable: () => true, hasPlayer: () => true, hasShip: () => true,
  } });
  mode.open({ position: new Vector3(), quaternion: new Quaternion(), up: new Vector3(0, 1, 0) });
  mode.selectTab(tab);
}

function radio() {
  const radioUI = new ShipRadioUI({ radio: new ShipRadio() });
  radioUI.setAvailable(true);
  radioUI.open();
}

const tabs = [...document.querySelectorAll('#graphics-settings-panel [data-tab]')].map(b => b.dataset.tab);
const states = {
  'notice-missing': () => showGraphicsNotice('webgpu-missing'),
  'notice-failed': () => showGraphicsNotice('webgpu-failed', 'no WebGPU adapter'),
  'notice-lost': () => showGraphicsNotice('webgpu-lost', 'device removed'),
  loading: () => { ui.setLoading(true, said('加载中', 'Loading')); ui.setLoadingProgress(0.62); },
  splash: () => ui.showSplash(true),
  hero,
  'hero-slow-gpu': () => { hero(); ui.setHeroPerfHint(true, said('示例核显', 'Sample iGPU')); },
  'perf-tutorial': () => { hero(); ui.showPerfTutorial(true); },
  hud: () => fly(CRUISE),
  'hud-low-pulse': () => fly({ ...CRUISE, pulseFuel: 20 }),
  'hud-deck': () => fly(CRUISE, CORNERS.cruise, true),
  ...Object.fromEntries(Object.entries(CORNERS).map(([name, corner]) => ['hud-' + name, () => fly({ speed: corner.speed, pulseFuel: 140 }, corner)])),
  pause,
  ...Object.fromEntries(tabs.map(tab => ['settings-' + tab, () => settings(tab)])),
  starmap: () => starMap(false),
  'starmap-body': () => starMap(true),
  ...Object.fromEntries(['lens', 'color', 'frame', 'director'].map(tab => ['photo-' + tab, () => photo(tab)])),
  radio,
  'ship-file': () => new FleetViewer({ ship: { def: HALCYON } }).open(),
  'mobile-gate': () => $('mobile-gate').classList.remove('hidden'),
};

window.uiStage = {
  states: Object.keys(states),
  show(name, { pad = false } = {}) {
    if (pad) setInputDevice('pad', 'xbox');
    if (name !== 'loading') ui.setLoading(false);
    states[name]();
  },
};
