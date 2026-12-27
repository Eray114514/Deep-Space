// Asked before anything of the world is made: will this browser hold it? A page
// that runs out of memory is closed without a word, so three signs are looked
// for: a 32-bit browser, a computer short of memory, and a last visit that broke
// off. The player is told, and may go on, or go on with the lightest preset.
import { readGraphicsSettings, writeGraphicsSettings } from './graphics-settings.js';
import { showGraphicsNotice } from './graphics-notice.js';

const RUN = 'deep-space.run.v1', ASKED = 'deep-space.memory-asked';
const lockName = id => `deep-space run ${id}`;

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage is shut */ }
}

// A visit leaves its note behind only when the page was taken away: leaving,
// loading again and going to the background all clear it (see startRun). One
// that is still open in another tab holds its lock.
async function brokenOff() {
  const last = read(RUN);
  if (!last || document.wasDiscarded || Date.now() - last.at > 864e5 || !navigator.locks?.query) return null;
  const { held } = await navigator.locks.query();
  return held.some(({ name }) => name === lockName(last.id)) ? null : last;
}

// Browsers call themselves 64-bit in the old user agent string whatever they are.
async function narrowBrowser() {
  if (/WOW64/.test(navigator.userAgent)) return true;
  const is = await navigator.userAgentData?.getHighEntropyValues?.(['bitness', 'wow64']);
  return is?.bitness === '32' || is?.wow64 === true;
}

// The game takes some nine gigabytes in all. "8" used to stand for eight and
// everything above; Chromium has told 16 and 32 apart from it since about 147.
function shortOfMemory() {
  const engine = navigator.userAgentData?.brands?.find(({ brand }) => brand === 'Chromium');
  return navigator.deviceMemory <= (Number(engine?.version) >= 150 ? 8 : 4);
}

function startRun() {
  const id = `${Date.now()}-${performance.now()}`, run = { id, phase: 'loading', quality: '' };
  navigator.locks?.request(lockName(id), () => new Promise(() => {})).catch(() => {});
  let over = false;
  const note = () => {
    if (!over && !document.hidden) write(RUN, { ...run, at: Date.now() });
    else if (read(RUN)?.id === id) write(RUN, null);
  };
  document.addEventListener('visibilitychange', note);
  window.addEventListener('pagehide', () => { over = true; note(); });
  window.addEventListener('pageshow', () => { over = false; note(); });
  note();
  // main.js tells how far it has come and with which preset.
  window.deepSpaceRun = (now) => { Object.assign(run, now); note(); };
}

/** Resolves when the game may start. `before` is the gate for phones, if it is up. */
export async function startGuard(before) {
  try {
    const last = await brokenOff(), narrow = await narrowBrowser();
    await before;
    const asked = read(ASKED);
    const settings = readGraphicsSettings();
    const lightest = (last?.quality || settings.quality) === 'performance';
    const code = narrow ? (last || !asked) && 'memory-narrow'
      : last ? `memory-${last.phase === 'playing' ? 'playing' : 'loading'}`
        : !before && !asked && shortOfMemory() && 'memory-low';
    if (code) {
      const choice = await showGraphicsNotice(code, last ? `${last.phase} ${last.quality}`.trim() : '',
        { memory: navigator.deviceMemory, light: !lightest });
      if (choice === 'light') writeGraphicsSettings({ ...settings, quality: 'performance', overrides: {} });
      write(ASKED, true);
    }
  } catch (error) { console.warn('start guard:', error); }
  startRun();
}
