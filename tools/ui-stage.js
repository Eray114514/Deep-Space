// The page side of tools/ui-shots.js: stands where src/main.js stands, drives
// the game's own UI class with made-up readings and builds no world.
import { UI } from '../src/ui.js';
import { installGamepad } from '../src/gamepad.js';
import { installGameShell } from '../src/game-shell.js';
import { QUALITY_PROFILES, resolveGraphicsSettings } from '../src/graphics-settings.js';
import { setInputDevice } from '../src/key-glyphs.js';
import { VERSION } from '../src/version.js';

const $ = id => document.getElementById(id);
$('version').textContent = 'v' + VERSION;
// As at boot: HUD opacity, and the controller style sheets.
installGameShell();
installGamepad();
const ui = new UI({ galaxyName: '银河系' });
ui.setGraphicsSettings(resolveGraphicsSettings({}), QUALITY_PROFILES.ultra,
  { gpu: '示例显卡', recommendedQuality: 'ultra', actualBackend: 'webgpu' });

const DOSSIER = { catalog: 'MW-0038', name: '示例行星', system: '示例星系', type: '繁茂类地',
  gravity: '0.98 g', temperature: '17 °C', atmosphere: '氮氧 · 可呼吸', moons: '2' };

// Flight readings keep coming, as they do in play, so the instruments draw.
function fly(readings) {
  ui.setHudMode('space');
  ui.setSystem('示例星系', 6, 'MILKY-038');
  ui.setAltitude(12400, readings.speed);
  ui.setCosmicTime(10, 14.5);
  ui.setHeading(72);
  ui.setHint('[L] 自动着陆　[M] 银河星图', true);
  const tick = () => {
    ui.setFlightTelemetry({ speedLimit: 1200, pulseFuelMax: 140, ...readings });
    requestAnimationFrame(tick);
  };
  tick();
}
const CRUISE = { speed: 420, pulseFuel: 96, shield: 88, hull: 100, gun: 70 };

function hero() {
  ui.showHero(true);
  ui.setHeroDossier(DOSSIER);
  // As main.js does when the title backdrop is the home port: the small card.
  $('hero-dossier').classList.add('orbital');
  $('hero-dossier').querySelector('.hero-port').hidden = false;
}

function pause() {
  fly(CRUISE);
  $('pause-status').textContent = '示例星系  ·  示例行星';
  $('pause-overlay').classList.remove('hidden');
  $('resume-btn').focus();
}

function settings(tab) {
  hero();
  ui.showGraphicsSettings(true);
  ui.graphicsMenu.selectTab(tab, false);
}

const tabs = [...document.querySelectorAll('#graphics-settings-panel [data-tab]')].map(b => b.dataset.tab);
const states = {
  loading: () => { ui.setLoading(true, '加载中'); ui.setLoadingProgress(0.62); },
  splash: () => ui.showSplash(true),
  hero,
  'hero-slow-gpu': () => { hero(); ui.setHeroPerfHint(true, '示例核显'); },
  'perf-tutorial': () => { hero(); ui.showPerfTutorial(true); },
  hud: () => fly(CRUISE),
  'hud-damaged': () => fly({ ...CRUISE, shield: 6, hull: 18, gun: 8, pulseFuel: 20 }),
  pause,
  ...Object.fromEntries(tabs.map(tab => ['settings-' + tab, () => settings(tab)])),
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
