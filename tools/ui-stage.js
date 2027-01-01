// The page side of tools/ui-shots.js: stands where src/main.js stands, drives
// the game's own UI class with made-up readings and builds no world.
import { showGraphicsNotice } from '../src/graphics-notice.js';
import { Color, Group, Quaternion, Vector3 } from 'three';
import { UI } from '../src/ui.js';
import { installGamepad } from '../src/gamepad.js';
import { installGameShell } from '../src/game-shell.js';
import { DriveTeller } from '../src/drive-call.js';
import { FlightCourse } from '../src/flight-guidance.js';
import { coursePlace, groundPlace, landingPlace, systemPlace, voyagePlace, worldPlace } from '../src/hud-readings.js';
import { QUALITY_PROFILES, chooseAutomaticQuality, isLowPowerGpu, resolveGraphicsSettings } from '../src/graphics-settings.js';
import { setInputDevice, setPromptContext } from '../src/key-glyphs.js';
import { WalkHud } from '../src/walk-hud.js';
import { CombatHud } from '../src/surface/combat-hud.js';
import { VERSION } from '../src/version.js';
import { isChinese, t } from '../src/i18n/index.js';
import { localName } from '../src/i18n/names.js';
import { StarMap } from '../src/starmap.js';
import { PhotoMode } from '../src/photo-mode.js';
import { Album } from '../src/album.js';
import { AccountPage } from '../src/account/page.js';
import { Account } from '../src/account/sync.js';
import { OpeningHint, SavesPage } from '../src/saves-page.js';
import { Surveyor } from '../src/survey/surveyor.js';
import { Forum } from '../src/farshore/forum.js';
import { Record as Farshore } from '../src/farshore/record.js';
import { ForumView } from '../src/farshore/forum-view.js';
import { subjectName } from '../src/survey/surveyor.js';
import { Survey } from '../src/survey/record.js';
import { ShipRadio } from '../src/radio.js';
import { ShipRadioUI } from '../src/radio-ui.js';
import { FleetViewer } from '../src/station/fleet.js';
import { HALCYON } from '../src/halcyon/ship/ships/halcyon.js';

const $ = id => document.getElementById(id);
// What has been put up, for a tool that opens and closes it itself (motion-shots.js, panelmotiontest.js).
const made = {};
// The made-up readings are written here rather than in the language files.
const said = (zh, en) => (isChinese() ? zh : en);
$('version').textContent = 'v' + VERSION;
// As at boot: HUD opacity, and the controller style sheets.
installGameShell();
installGamepad();
const ui = new UI({ galaxyName: localName('银河系') });
ui.setGraphicsSettings(resolveGraphicsSettings({}), QUALITY_PROFILES.ultra,
  { gpu: said('示例显卡', 'Sample GPU'), recommendedQuality: 'ultra' });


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
  'lock-left': { place: () => worldPlace(HOME, here(14.6)), course: () => coursePlace(GOAL, { distance: 3.11e8, seconds: 19.4 }), after: 20, settled: true, altitude: 293813, speed: 540, marker: { at: () => ({ x: innerWidth * .09, y: innerHeight * .45, out: true, turn: Math.PI - .1 }), distance: said('31.1 万 km', '311,000 km') } },
  'lock-right': { place: () => worldPlace(HOME, here(14.6)), course: () => coursePlace(GOAL, { distance: 3.11e8, seconds: 19.4 }), after: 20, settled: true, altitude: 293813, speed: 540, marker: { at: () => ({ x: innerWidth * .91, y: innerHeight * .45, out: true, turn: .1 }), distance: said('31.1 万 km', '311,000 km') } },
  'lock-rest': { place: () => worldPlace(HOME, here(14.6)), course: () => coursePlace(GOAL, { distance: 3.11e8, seconds: 19.4 }), after: 20, settled: true, altitude: 293813, speed: 540, marker: { distance: said('31.1 万 km', '311,000 km') } },
  voyage: { voyage: () => voyagePlace(voyage(.52)), altitude: 1e6, speed: 540, marker: { distance: said('29.3 万 km', '293,000 km') } },
  spool: { place: () => worldPlace(HOME, here(14.6)), after: 20, voyage: () => voyagePlace(voyage(0, { flying: false, phase: 'align', charge: .43, off: 0, shown: 540 })), altitude: 293813, speed: 540 },
  land: { place: () => groundPlace(HOME, here(8.47, { ...AIR, temperatureK: 287, sustained: 8, coverage: .5 })), after: 20, ground: () => landingPlace(slope, { pad: pad(slope, .094), weather: AIR }), altitude: 95, speed: 38 },
  steep: { place: () => groundPlace(HOME, here(8.47)), after: 20, ground: () => landingPlace(crag, straightDown), altitude: 95, speed: 38 },
  sea: { place: () => groundPlace(HOME, { ...here(8.47), height: -38 }), after: 20, ground: () => landingPlace(sea, { pad: { ...pad(HOME, 0), afloat: true }, weather: AIR }), altitude: 95, speed: 38 },
};

// The drive key: `uses` past three and it only gives its name; `drive` is what
// the flight controls read. A goal is taken from the corner that names it.
const IDLE = { cruise: false, charge: 0, fieldSpeed: 0, voyage: null };
const FAST = { ...IDLE, cruise: true, charge: 1, fieldSpeed: 32000, fieldTime: 9, setSpeed: 32000, targetSpeed: 32000, stopDistance: 71200,
  requestedSpeed: 32000, nav: { vel: new Vector3(0, 0, -900) }, course: Object.assign(new FlightCourse(), { solidName: '瑞亚星', solid: 2.94e6 }) };
Object.assign(CORNERS, {
  'drive-low': { ...CORNERS.low, after: 20, uses: 0, altitude: 7400, speed: 480 },
  'drive-ready': { ...CORNERS.cruise, uses: 0, altitude: 12600, speed: 900 },
  'drive-charge': { ...CORNERS.cruise, altitude: 293813, speed: 900, drive: { ...FAST, charge: .56, fieldSpeed: 0 } },
  'drive-on': { ...CORNERS.cruise, uses: 0, altitude: 2.94e6, speed: 32000, drive: FAST },
  'drive-off': { ...CORNERS.cruise, altitude: 2.94e6, speed: 14000, drive: { ...IDLE, fieldSpeed: 13000 } },
});

// Flight readings keep coming, as they do in play, so the instruments draw.
function fly(readings, corner = CORNERS.cruise, deck = false, name = '') {
  ui.setHudMode('space');
  ui.setCockpitView(deck);
  ui.setSystem(said('示例星系', 'Sample System'));
  ui.setAltitude(corner.altitude, readings.speed);
  ui.setHeading(72);
  ui.setHint(said('<b>W/S</b> 推进/反推 · <b>A/D</b> 侧推 · <b>R/C</b> 升降 · <b>Q/E</b> 滚转 · <b>M</b> 星图',
    '<b>W/S</b> Thrust/Reverse · <b>A/D</b> Strafe · <b>R/C</b> Up/Down · <b>Q/E</b> Roll · <b>M</b> Map'), true);
  if (corner.marker) ui.setDestinationMarker({ show: true, name: localName('居里星'), distance: corner.marker.distance, x: innerWidth * .6, y: innerHeight * .4, ...corner.marker.at?.() });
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
  const teller = new DriveTeller(corner.uses ?? 3, () => {});
  const drive = { ctl: corner.drive ?? { ...IDLE, voyage: corner.voyage ? { flying: name !== 'spool', charge: .43 } : null },
    clearance: corner.altitude ?? Infinity, deck, goal: corner.course ? localName('居里星') : '', speed: 0 };
  const lens = { projectionMatrix: { elements: [0, 0, 0, 0, 0, 1.81] } }, bow = new Vector3(0, 0, -readings.speed);
  const tick = now => {
    ui.shipHud.setDriveCall(teller.update((now - last) / 1000, drive));
    if (corner.drive?.course) ui.shipHud.setFlightPath(true, bow, lens, corner.drive, false);
    ui.setFlightTelemetry({ speedLimit: 1200, pulseFuelMax: 140, ...readings });
    if (captions.due((now - last) / 1000, !deck)) captions.update(words(), .7);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const CRUISE = { speed: 420, pulseFuel: 96 };

// On foot: the walking HUD's own module, fed the way main.js feeds it.
const GUNS = ['PAC-9', 'KR-7', 'VANTAGE', 'VESPER 9', 'M12', 'STRIX 9'];
const WRIST = { key: 'Tab', say: said('手环地图', 'Wrist map') };
const CALL = { rover: { key: 'Y', say: said('呼叫全地形车', 'Call the rover') }, bring: { key: 'Y', say: said('叫全地形车过来', 'Bring the rover here') },
  roverComing: { say: said('全地形车正在过来', 'Rover on its way'), coming: true }, ship: { key: 'T', say: said('呼叫飞船', 'Call the ship') },
  shipComing: { say: said('飞船正在飞来', 'Ship on its way'), coming: true }, gun: { key: 'G', say: said('取出武器', 'Draw weapon') },
  lift: { key: 'R', say: said('吊上坡顶', 'Lift up the hill') }, lifted: { say: said('吊运艇正来接你', 'The hoist is coming for you'), coming: true } };
const mark = (x, y, distance, act = '') => ({ eye: { x, y, z: -1 }, distance, act });
const PISTOL = { index: 0, names: GUNS, ammo: 24, size: 30, load: null, frags: 3, maxFrags: 3, key: 'Q' };
const country = (hours, weather = AIR, biome = 'grass') => groundPlace(world('瑞亚星', 'lush', { biomeAt: () => biome }), here(hours, weather));
const WALKS = {
  out: { place: country(10.4), calls: { rover: CALL.rover, gun: CALL.gun } },
  afar: { calls: { rover: CALL.rover, ship: { ...CALL.ship, far: 320 } }, marks: { ship: mark(.5, -.02, 320) } },
  quiet: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, marks: { ship: mark(.5, -.02, 953) } },
  look: { used: true, after: 30, calls: { rover: CALL.bring, ship: CALL.ship }, marks: { ship: mark(.02, .01, 480, `[T] ${CALL.ship.say}`), rover: mark(-.55, -.06, 86) } },
  bound: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, marks: { ship: mark(.5, -.02, 953), goal: mark(-.02, .03, 48300, said('瀑布', 'Waterfall')) } },
  behind: { used: true, after: 30, calls: { rover: CALL.bring, ship: CALL.ship }, marks: { ship: { ...mark(1, 0, 1240), eye: { x: 1, y: 0, z: 1 } }, rover: { ...mark(1, 0, 210), eye: { x: 1, y: 0, z: .2 } } } },
  coming: { used: true, after: 30, calls: { rover: CALL.roverComing, ship: CALL.shipComing } },
  board: { used: true, calls: { wrist: null, lift: { ...CALL.lift, far: 90 }, ship: { ...CALL.ship, far: 900 } } },
  ridden: { used: true, after: 30, calls: { wrist: null, lift: CALL.lift, ship: { ...CALL.ship, far: 900 } } },
  lifted: { used: true, after: 2, calls: { wrist: null, lift: CALL.lifted, ship: CALL.ship } },
  dawn: { used: true, place: country(7.05), dawn: true, calls: { rover: CALL.rover, ship: CALL.ship, lamp: { key: 'L', say: said('打开头灯', 'Helmet lamp on') } }, marks: { ship: { ...mark(-1, 0, 1240), eye: { x: -1, y: 0, z: .3 } } } },
  gun: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: PISTOL, sights: {} },
  low: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: { ...PISTOL, ammo: 5, frags: 1, key: '' }, sights: {} },
  reload: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: { ...PISTOL, ammo: 5, load: .62, key: '' }, sights: { reloading: true } },
  pick: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: { ...PISTOL, key: '' }, pick: { ...PISTOL, index: 3, size: 36, ammo: 36, key: '' }, sights: {} },
  shells: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: { ...PISTOL, index: 4, size: 8, ammo: 5, key: '' }, sights: { isShotgun: true, spread: .05 } },
  hurt: { used: true, after: 30, calls: { rover: CALL.rover, ship: CALL.ship }, gun: { ...PISTOL, ammo: 17, frags: 1, key: '' }, sights: { shield: .62, spread: .03 }, blow: 2.05 },
};

function walk({ used, after = 2, place = country(10.4), calls, marks = {}, gun = null, pick, dawn, sights, blow }) {
  document.body.classList.toggle('weapon-out', !!gun);
  setPromptContext('foot');
  ui.setHudMode('walk');
  ui.setCrosshair(true);
  const hud = new WalkHud(undefined, { used: new Set(used ? ['wrist', 'ship', 'rover', 'gun'] : []), keep() {} });
  const combat = new CombatHud(), lens = [1.02, 1.81];
  const view = { place, light: .8, calls: { wrist: WRIST, ...calls }, marks, lens, gun, hold: false };
  hud.update(.2, dawn ? { ...view, place: country(6.6) } : view);
  // Let its clock run ahead to the moment the state is about.
  for (let at = 0; at < (dawn ? 70 : after); at += .5) hud.update(.5, dawn ? { ...view, place: country(6.6) } : view);
  let last = performance.now(), told = false;
  if (dawn) for (let at = 0; at < 1; at += .5) hud.update(.5, view);
  const tick = now => {
    const dt = (now - last) / 1000;
    hud.update(dt, pick ? { ...view, gun: pick } : view);
    if (blow && !told) { told = true; combat.triggerDamage(blow, .3); combat.damageArcs[0].life = combat.damageArcs[0].max = 60; combat.vignette = 1; }
    if (blow) combat.vignette = .6;
    combat.update(dt, { active: true, holstered: !gun, ...sights });
    if (pick) hud.gun.picked = 1;
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function hero() {
  ui.showHero(true);
}

function pause() {
  fly(CRUISE);
  $('pause-status').textContent = said('示例星系  ·  示例行星', 'Sample System  ·  Sample Planet');
  $('pause-overlay').classList.remove('hidden');
  $('resume-btn').focus();
}

// On foot the map, the radio and the rest are on the wrist.
function pauseFoot() {
  pause();
  for (const id of ['pause-map-btn', 'pause-radio-btn', 'pause-photo-btn', 'pause-album-btn']) $(id).classList.add('hidden');
  document.querySelector('.pause-time').hidden = true;
  $('pause-wrist-note').hidden = false;
}

// Somebody who was last here some releases ago.
// Where the cloud save stands: what its server would say, and nobody asked.
const BY = { mail: 'no***@example.com', github: 'nova-reed' };
async function cloud({ on = false, sent = false, trouble = null, shut = false } = {}) {
  hero(); const ways = { mail: true, github: true }, answer = (path) => (path === '/api/me' ? { in: on, id: 'x', ways, by: BY } : path === '/api/code' ? { wait: 50 } : { error: trouble ?? 'broken' });
  const account = new Account({ store: null, fetch: async (path) => { if (shut) throw new TypeError(); const a = answer(path); return new Response(JSON.stringify(a), { status: a.error ? 400 : 200 }); } });
  const page = made.cloud = new AccountPage(account); page.open(); await new Promise((r) => setTimeout(r, 120));
  if (on) { account.kept.at = Date.UTC(2027, 0, 1, 5, 20); account.kept.by = BY; account.state = trouble ? 'trouble' : 'idle'; account.trouble = trouble; account.changed(); }
  if (sent) { page.body.querySelector('input').value = 'nova.reed@example.com'; page.body.querySelector('.cloud-act.is-main').click(); await new Promise((r) => setTimeout(r, 120)); page.body.querySelector('input').value = '4071'; if (trouble) { const input = page.body.querySelector('input'); input.value = '407136'; input.dispatchEvent(new Event('input')); } }
}
// Two games that have been played and room for a third.
function kept({ full = false, sure = false, synced = false } = {}) {
  hero(); const about = { 1: { name: isChinese() ? '小满' : 'Rowan', hours: 58, standing: 340, worlds: 9, medals: 4 }, 2: { name: '', hours: 2.4, standing: 20, worlds: 1, medals: 0 }, ...(full && { 3: { name: 'A name of sixteen', hours: 400, standing: 2210, worlds: 61, medals: 22 } }) };
  const g = { saves: { active: 1 }, about: (n) => about[n] ?? null, picture: async (n) => (n === 2 ? null : (await fetch(`/assets/news/${n === 1 ? 'wake' : 'bike'}.webp`)).blob()), begin() {}, drop(n) { delete about[n]; }, synced: () => synced, cloud: { standing: () => said('已同步', 'Up to date'), open() {} }, full() {} };
  const page = made.saves = new SavesPage($('hero-saves-btn'), g, $('hero-start-btn')); new OpeningHint($('hero-opening-hint'), g, { getItem: () => null, setItem() {} }); if (sure) { page.open(); page.body.querySelectorAll('.is-quiet')[1].click(); } return page;
}
function news() { hero(); ui.news.read.read = '0.119.0'; ui.news.tell(); }

function settings(tab) {
  hero();
  ui.showGraphicsSettings(true);
  ui.graphicsMenu.selectTab(tab, false);
}

// More asked of a computer than it was advised.
function settingsOver(gpu, chosen, tab = 'display') {
  ui.setGraphicsSettings(chosen, QUALITY_PROFILES.balanced,
    { gpu, lowPowerGpu: isLowPowerGpu(gpu), recommendedQuality: chooseAutomaticQuality(gpu) });
  settings(tab);
}

// The screens that need no game running behind them.
function starMap(systemView) {
  const star = { id: '0,0,0', pos: new Vector3(3, 0, 0), color: new Color(0xfff2d0) };
  const universe = { galaxyId: 'milky-way', specialDestinations: [], civilizationSites: [],
    system: { star: { id: 'elsewhere' }, ports: [], spec: { properName: '' } } };
  const map = made.map = new StarMap({ getUniverse: () => universe, getNav: () => ({ pos: new Vector3() }),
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
  const mode = made.photo = new PhotoMode({ host: {
    context: () => ({ system: localName('法拉第星系'), body: localName('瑞亚星'), timeLabel: said('当地 10:24', 'Local 10:24') }),
    timeAvailable: () => true, hasPlayer: () => true, hasShip: () => true,
  } });
  made.photoFrom = { position: new Vector3(), quaternion: new Quaternion(), up: new Vector3(0, 1, 0) };
  mode.open(made.photoFrom);
  mode.selectTab(tab);
}

// A roll of the pictures the README shows, and the survey they would have made.
const PICTURES = ['reeds', 'sunsea', 'halo', 'range', 'moon', 'cloudsea', 'shafts', 'ringrise', 'hero'];
async function album(tab, { empty = false, one = false } = {}) {
  const survey = new Survey(null), sheet = ['whole*', 'falls*', 'flowers*', 'rings*', 'lowsun*', 'peak', 'rainforest', 'moon', 'falling', 'birds', 'stars'].map(line => ({ line: line.replace('*', ''), stated: line.endsWith('*') }));
  const shots = [['falls', 61], ['sunset'], ['whole'], ['stars'], ['peak', 3120], ['moon'], ['marsh'], ['birds']], roll = [];
  const seen = kinds => kinds.map(([kind, figure]) => ({ kind, figure, dir: { x: 1, y: 0, z: 0 } }));
  if (!empty) for (const [i, name] of PICTURES.entries()) {
    const reply = await fetch(`/.github/readme/${name}.webp`); if (!reply.ok) continue;
    const blob = await reply.blob(), map = await createImageBitmap(blob), far = i > 5, things = far ? [] : seen([shots[i], ...(i ? [] : [shots[1]])]);
    if (far) survey.enter('b', seen([shots[i - 4]]), sheet.slice(0, 8), '居里星'); else survey.enter('a', things, sheet, '瑞亚星');
    roll.push({ id: i + 1, blob, thumb: blob, width: map.width, height: map.height, key: far ? 'b' : 'a', world: far ? '居里星' : '瑞亚星', place: '河岸', hours: 9 + i, at: 1.79e12 + i * 4e6, things, gained: i % 3 ? 0 : 20, fileName: 'x.png' });
  }
  const book = made.album = new Album({ closed() {}, canGo: () => true, go() {}, canPost: () => true, posted: () => false, post() {} }, { surveyor: Object.assign(new Surveyor({ world: () => null }, { survey, roll: { list: async () => [...roll].reverse(), original: async id => roll.find(p => p.id === id)?.blob, remove: async () => {} } }),
    { page: () => ({ key: 'a', name: '瑞亚星', sheet }) }) });
  await book.open(tab); if (one) book.look(book.roll[3]);
}

// Farshore as a reader finds it. at: how far they have come with it.
async function farshore(leaf, { id = null, name = said('阿树', 'Ash'), done = [], hours = 0, pressed = null } = {}) {
  const roll = []; for (const [i, name] of PICTURES.slice(0, 4).entries()) { const reply = await fetch(`/.github/readme/${name}.webp`); if (reply.ok) { const thumb = await reply.blob(); roll.push({ id: i + 1, thumb, key: '0,0,0/planet-0', world: '瑞亚星', things: [{ kind: i ? 'sunset' : 'falls' }] }); } }
  const marks = ['falls', 'cliff', 'marsh', 'slope'].map((kind, i) => ({ kind, dir: { x: i & 1, y: i & 2, z: 1 } })), body = (id, name, type, more = {}) => ({ body: id, name, type, giant: false, landable: true, air: true, wet: type === 'lush', moon: false, marks: null, touched: false, near: false, ...more });
  const home = { star: '0,0,0', starName: '法拉第星系', worlds: [body('planet-0', '瑞亚星', 'lush', { marks, near: true }), body('planet-0-moon-0', '萨莫斯', 'exotic', { moon: true }), body('planet-1', '居里星', 'lush'), body('planet-3', '开尔文星', 'ice')] };
  const around = [{ star: 'MW-0903', starName: '比邻星系', worlds: [body('planet-0', '贝格尔星', 'ocean', { locked: true }), body('planet-2', '前进星', 'gasGiant', { giant: true, landable: false, rings: true })] }, { star: 'MW-0925', starName: '天苑四星系', worlds: [body('planet-2', '维斯塔星', 'lush')] }];
  const forum = new Forum({ i: () => (isChinese() ? 0 : 1), say: subjectName, name: localName, here: () => home, around: () => around }, new Farshore(null)); forum.sign(name);
  const live = (n) => { for (let t = 0; t < n; t += .05) forum.tick(.05); };
  for (const job of done) { forum.take(job); const about = forum.about(job); for (let n = 0; n < 3 && forum.state(job) === 'taken'; n++) { const key = `${about.star}/${about.body}`; for (const want of about.want) { if (want.shot) forum.jobs.photo(key, [{ kind: want.shot[0] ?? 'falls' }], { photo: 1 }); if (want.land) forum.jobs.land(key); if (want.name) forum.jobs.named(key, { name: said('第一个', 'The First One') }); if (want.race) forum.jobs.raced(key, { place: 2 }); if (want.stay) forum.jobs.stay(200, key, { grass: 1, falling: 'rain', night: 1, low: 1, still: 1, up: 1, homeward: 1, lamp: want.lamp }); } } if (forum.state(job) === 'seen') forum.answer(job, 0); live(9); }
  live(hours);
  const view = made.farshore = new ForumView({ closed() {}, standing: () => 340, film: { list: async () => roll }, place: (at) => ({ text: [at.named ? said(...at.named) : said({ falls: '瀑布', slope: '雪坡' }[at.kind], { falls: 'Falls', slope: 'Snow run' }[at.kind]), localName(at.world ?? (at.star === '0,0,0' ? null : { 'planet-1': '坚忍星', 'planet-2-moon-0': '基维乌克', 'planet-2-moon-1': '阿南刻', 'planet-6-moon-1': '德斯庇娜' }[at.body]) ?? { 'planet-4': '安培星', 'planet-3-moon-0': '焦耳', 'planet-0': '瑞亚星', 'planet-2': '维斯塔星', 'planet-0-moon-0': '萨莫斯' }[at.body] ?? at.body)].filter(Boolean).join(' · '), away: at.star === '0,0,0' ? t('farshore.sameStar') : t('farshore.lightYears', { n: 11 }) }), canGo: () => true, isBound: (at) => view.bound === at, go(at) { view.bound = at; view.redraw(); } }, { forum });
  if (pressed === 'take') forum.take(id); if (pressed === 'stay') { forum.take(id); forum.jobs.stay(200, 'x', { grass: 1, falling: 'rain', night: 1, low: 1, still: 1, up: 1, homeward: 1, lamp: false }); }
  if (pressed === 'place') { view.openName({ was: '', where: localName('萨莫斯'), named() {} }); return; }
  if (pressed === 'notes') { const { Notes } = await import('/src/farshore/notes.js'), notes = window.stageNotes = new Notes(); for (const text of isChinese() ? ['早。今天起，你就是踏勘员了。', '轨道上测过的星球有几千颗，真有人站上去看过的没几颗。踏勘员就是先到的那个人。'] : ['Good morning. As of today, you are a surveyor.', 'Thousands of worlds have been measured from orbit. Hardly any have been stood on.']) notes.push({ by: 'survey', text }); notes.push({ by: 'bantang', text: said('{name}！！！第一天！！！', '{name}!!! FIRST DAY!!!').replace('{name}', name) }); const go = () => { notes.update(1 / 60); requestAnimationFrame(go); }; if (!window.stageHeld) go(); await new Promise((done) => setTimeout(done, 5200)); return; }
  if (pressed === 'name' || pressed === 'licence') { await view.open(leaf, id); view.field.value = name === '2291' ? said('山雀', 'Wren') : name; view.send.click(); if (pressed === 'name') { for (let n = 0; n < 9; n++) { forum.tick(.01); view.pulse(); } } else view.shell.querySelector('.fs-me').click(); return; }
  if (pressed === 'watch') { await view.open(leaf, id); window.stageForum = forum; window.stageView = view; return; }
  if (pressed === 'say') { await view.open(leaf, id); await new Promise((done) => setTimeout(done, 300)); view.says?.[0]?.click(); live(.06); view.pulse(); return; }
  if (pressed === 'aim') { await view.open(leaf, id); await new Promise((done) => setTimeout(done, 300)); view.goes[0].focus(); view.goes[0].click(); return; }
  if (pressed === 'post') { view.post(roll[0]); return; } await view.open(leaf, id);
}

function radio() {
  const radioUI = made.radio = new ShipRadioUI({ radio: new ShipRadio() });
  radioUI.setAvailable(true);
  radioUI.open();
}

const tabs = [...document.querySelectorAll('#graphics-settings-panel [data-tab]')].map(b => b.dataset.tab);
const states = {
  'notice-missing': () => showGraphicsNotice('webgpu-missing'),
  'notice-failed': () => showGraphicsNotice('webgpu-failed', 'no WebGPU adapter'),
  'notice-lost': () => showGraphicsNotice('webgpu-lost', 'device removed'),
  'notice-integrated': () => showGraphicsNotice('graphics-integrated', 'Intel Iris Xe Graphics', { gpu: 'Intel Iris Xe Graphics' }),
  'notice-integrated-mac': () => showGraphicsNotice('graphics-integrated-elsewhere', 'Intel Iris Plus Graphics', { gpu: 'Intel Iris Plus Graphics' }),
  'notice-narrow': () => showGraphicsNotice('memory-narrow'),
  'notice-low': () => showGraphicsNotice('memory-low', '', { memory: 4 }),
  'notice-loading': () => showGraphicsNotice('memory-loading', 'loading balanced'),
  'notice-playing': () => showGraphicsNotice('memory-playing', 'playing performance', { light: false }),
  'loading-wait': () => { ui.setLoading(true, () => t('loading.wait')); ui.setLoadingProgress(0.37); },
  'loading-stuck': () => {
    ui.setLoading(true, () => t('loading.wait')); ui.setLoadingProgress(0.37);
    const help = document.getElementById('loading-help'), [words, button, code] = help.children;
    words.textContent = t('loading.stuck'); button.textContent = t('loading.tryAgain'); code.textContent = '37% · 0.91.3 · ' + navigator.userAgent;
    help.classList.remove('hidden');
  },
  loading: () => { ui.setLoading(true, said('加载中', 'Loading')); ui.setLoadingProgress(0.62); },
  splash: () => ui.showSplash(true),
  hero,
  'hero-slow-gpu': () => { hero(); ui.setHeroPerfHint(true, said('示例核显', 'Sample iGPU')); },
  news: () => { news(); ui.news.open(); }, 'hero-news': news,
  'hero-saves': () => kept(), 'hero-synced': () => { kept({ synced: true }); $('hero-opening-hint').hidden = true; }, saves: () => kept().open(), 'saves-full': () => kept({ full: true }).open(), 'saves-sure': () => kept({ sure: true }),
  'hero-cloud': async () => { await cloud({ on: true }); document.querySelector('#cloud footer button').click(); },
  cloud: () => cloud(), 'cloud-code': () => cloud({ sent: true }), 'cloud-wrong': () => cloud({ sent: true, trouble: 'code' }), 'cloud-on': () => cloud({ on: true }), 'cloud-trouble': () => cloud({ on: true, trouble: 'offline' }), 'cloud-shut': () => cloud({ shut: true }),
  'perf-tutorial': () => { hero(); ui.showPerfTutorial(true); },
  'network-slow': () => {
    fly(CRUISE);
    ui.setPerformanceNotice(() => t('perf.hintSlow'), 0);
    ui.setNetworkNotice({ state: 'slow', remaining: 12 });
  },
  'network-partial': () => { fly(CRUISE); ui.setNetworkNotice({ state: 'slow', partial: true }); },
  'network-offline': () => {
    fly(CRUISE);
    document.body.classList.add('travel-cinematic');
    ui.setNetworkNotice({ state: 'offline' });
  },
  'network-back': () => { fly(CRUISE); ui.setNetworkNotice({ state: 'back' }); },
  hud: () => fly(CRUISE),
  'hud-low-pulse': () => fly({ ...CRUISE, pulseFuel: 20 }),
  'hud-deck': () => fly(CRUISE, CORNERS.cruise, true),
  ...Object.fromEntries(Object.entries(CORNERS).map(([name, corner]) => ['hud-' + name, () => fly({ speed: corner.speed, pulseFuel: 140 }, corner, false, name)])),
  ...Object.fromEntries(['low', 'ready', 'on', 'charge'].map(name => ['hud-deck-' + name, () => fly({ speed: CORNERS['drive-' + name].speed, pulseFuel: 140 }, CORNERS['drive-' + name], true)])),
  ...Object.fromEntries(Object.entries(WALKS).map(([name, scene]) => ['walk-' + name, () => walk(scene)])),
  pause,
  'pause-foot': pauseFoot,
  ...Object.fromEntries(tabs.map(tab => ['settings-' + tab, () => settings(tab)])),
  'settings-over': () => settingsOver('NVIDIA GeForce RTX 5070 Ti Laptop GPU', { quality: 'ultra' }),
  'settings-over-details': () => settingsOver('NVIDIA GeForce RTX 3060', { overrides: { trees: 'ultra', grass: 'high' } }, 'flora'),
  'settings-over-unknown': () => settingsOver('', { quality: 'ultra' }, 'flora'),
  'settings-over-slow': () => settingsOver('Intel(R) UHD Graphics 620', { quality: 'balanced' }),
  starmap: () => starMap(false),
  'starmap-body': () => starMap(true),
  ...Object.fromEntries(['lens', 'color', 'frame', 'director'].map(tab => ['photo-' + tab, () => photo(tab)])),
  'farshore-name': () => farshore('dm', { id: 'survey', name: '2291', hours: .5 }), 'farshore-named': () => farshore('dm', { id: 'survey', name: '2291', hours: .5, pressed: 'name' }), 'farshore-watching': () => farshore('dm', { id: 'survey', name: '2291', hours: .3, pressed: 'watch' }), 'farshore-licence': () => farshore('dm', { id: 'survey', name: '2291', hours: .5, pressed: 'licence' }), 'farshore-talk': () => farshore('talk', { id: 'marsh-dawn' }), 'farshore-hills': () => farshore('talk', { id: 'hills' }), 'farshore-trails': () => farshore('talk', { id: 'trails' }), 'farshore-aimed': () => farshore('talk', { id: 'trails', pressed: 'aim' }), 'farshore-work': () => farshore('work'), 'farshore-taken': () => farshore('work', { id: 'first-wall', pressed: 'take' }),
  'farshore-letter': () => farshore('dm', { id: 'thirdwatch', done: ['first-wall', 'watch-1'], hours: 30 }), 'farshore-chat': () => farshore('dm', { id: 'bantang', done: ['first-race', 'watch-1'], hours: 12 }), 'farshore-said': () => farshore('dm', { id: 'bantang', done: ['first-race', 'watch-1'], hours: 12, pressed: 'say' }), 'farshore-place': () => farshore('talk', { pressed: 'place' }), 'farshore-notes': () => farshore('dm', { pressed: 'notes' }), 'farshore-watch': () => farshore('dm', { id: 'thirdwatch', done: ['first-wall', 'watch-1', 'watch-2'], hours: 30 }), 'farshore-tell': () => farshore('talk', { id: 'watch-1', done: ['first-wall'], pressed: 'stay' }), 'farshore-mine': () => farshore('mine', { done: ['first-wall', 'first-name', 'watch-1'], hours: 3 }), 'farshore-post': () => farshore('talk', { pressed: 'post' }),
  'album-photos': () => album('photos'), 'album-photo': () => album('photos', { one: true }), 'album-survey': () => album('survey'), 'album-empty': () => album('photos', { empty: true }),
  radio,
  'ship-file': () => (made.fleet = new FleetViewer({ ship: { def: HALCYON } })).open(),
  'mobile-gate': () => $('mobile-gate').classList.remove('hidden'),
};

window.deepSpaceBoot?.done();   // (nothing is loading: a state says for itself how full the bar is)
window.uiStage = {
  states: Object.keys(states), made, ui,
  show(name, { pad = false } = {}) {
    if (pad) setInputDevice('pad', 'xbox');
    if (!name.startsWith('loading')) ui.setLoading(false);
    const ready = states[name]();
    return name.startsWith('notice') ? null : ready;   // (a notice is there until it is answered)
  },
};
