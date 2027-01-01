// Player preferences that are not graphics: gameplay, display, audio and
// controls. Graphics keep their own store (graphics-settings.js) because a
// change there can rebuild the render pipeline; everything here applies live.

import { SAVES_ENABLED } from './game-save.js';

const KEY = 'deepspace.prefs.v1';

export const PREF_DEFAULTS = Object.freeze({
  game: Object.freeze({
    language: 'auto',       // auto follows the browser; otherwise a language code
    hints: 'auto',          // auto: tutorial lines fade after a few sessions; always; off
    cameraShake: true,      // cockpit throttle and atmosphere shake
    dimLightning: false,
    giantExit: true,
    asks: true,             // somebody may ask for something on the way
    autosave: true,
  }),
  display: Object.freeze({
    fullscreen: true,
    fov: 0,                 // degrees added to the native lenses (-8 .. +16)
    hudOpacity: 100,        // percent
    brightness: 0,          // exposure stops * 10 (-10 .. +10)
  }),
  audio: Object.freeze({
    master: 100, music: 100, sfx: 100, radio: 100, ui: 100,
    muteUnfocused: true,
  }),
  controls: Object.freeze({
    sensitivity: 100,       // percent of the native mouse look rate
    rawMouse: true,         // movement as the mouse counts it, without the system's pointer speed and acceleration
    invertFlightY: false,
    invertWalkY: false,
    gamepadLook: 100,       // percent: on-foot and camera look with the right stick
    padSteer: 100,          // percent: flight turn rate per stick deflection
    padDeadzone: 10,        // percent of stick travel ignored around the centre
    padAimScale: 60,        // percent of look speed while aiming on foot
    padSprint: 'toggle',    // toggle: click the stick once; hold: keep it pressed
    padFlightStickX: 'roll', // left stick sideways in the ship: roll | strafe
    padInteractReload: false, // interact reloads when there is nothing to use
    padAimAssist: 60,       // percent: on-foot aim slowdown and pull near enemies
    vibration: 80,          // percent rumble strength (0 = off)
    bindings: Object.freeze({}), // default code -> player code (a permutation)
    padBindings: Object.freeze({}), // 'context.action' -> button name, a diff from the defaults
  }),
});

const RANGES = {
  'display.fov': [-8, 16], 'display.hudOpacity': [40, 100],
  'display.brightness': [-10, 10],
  'audio.master': [0, 100], 'audio.music': [0, 100], 'audio.sfx': [0, 100], 'audio.radio': [0, 100], 'audio.ui': [0, 100],
  'controls.sensitivity': [25, 300], 'controls.gamepadLook': [25, 300],
  'controls.padSteer': [25, 300], 'controls.padDeadzone': [4, 30], 'controls.padAimScale': [25, 100],
  'controls.padAimAssist': [0, 100], 'controls.vibration': [0, 100],
};

function sanitize(raw) {
  const out = {};
  for (const [group, defaults] of Object.entries(PREF_DEFAULTS)) {
    const src = raw && typeof raw[group] === 'object' ? raw[group] : {};
    out[group] = {};
    for (const [key, fallback] of Object.entries(defaults)) {
      let value = src[key];
      if (key === 'vibration' && typeof value === 'boolean') value = value ? fallback : 0; // was on / off
      if (key === 'bindings' || key === 'padBindings') {
        value = value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
          .filter(([a, b]) => typeof a === 'string' && typeof b === 'string' && a !== b)) : {};
      } else if (typeof fallback === 'number') {
        value = Number.isFinite(value) ? value : fallback;
        const range = RANGES[group + '.' + key];
        if (range) value = Math.max(range[0], Math.min(range[1], Math.round(value)));
      } else if (key === 'autosave' && !SAVES_ENABLED) {
        value = false; // saves are sealed: nothing may write one
      } else if (typeof fallback === 'boolean') {
        value = typeof value === 'boolean' ? value : fallback;
      } else if (key === 'language') {
        value = typeof value === 'string' && /^(auto|[a-z]{2,3}(-\w+)*)$/i.test(value) ? value : fallback;
      } else if (key === 'hints') {
        value = ['auto', 'always', 'off'].includes(value) ? value : fallback;
      } else if (key === 'padSprint') {
        value = ['toggle', 'hold'].includes(value) ? value : fallback;
      } else if (key === 'padFlightStickX') {
        value = ['roll', 'strafe'].includes(value) ? value : fallback;
      } else value = fallback;
      out[group][key] = value;
    }
  }
  return out;
}

function load() {
  try { return sanitize(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return sanitize(null); }
}

let prefs = load();
const listeners = new Set();

export const gamePrefs = {
  get() { return prefs; },
  defaults() { return sanitize(null); },
  sanitize,
  range: (path) => RANGES[path],
  set(next, { persist = true } = {}) {
    prefs = sanitize(next);
    if (persist) {
      try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
    }
    for (const fn of listeners) fn(prefs);
    return prefs;
  },
  subscribe(fn) { listeners.add(fn); fn(prefs); return () => listeners.delete(fn); },
};

// Tutorial lines (full control legends) are shown for the first few sessions
// only under the default "auto" setting; contextual prompts always show.
const SESSIONS_KEY = 'deepspace.sessions';
let sessions = 0;
try { sessions = Number(localStorage.getItem(SESSIONS_KEY)) || 0; localStorage.setItem(SESSIONS_KEY, String(sessions + 1)); } catch { /* */ }
/** This browser has had the game open before. */
export const playedBefore = sessions > 0;
export function tutorialHintsEnabled() {
  const mode = prefs.game.hints;
  return mode === 'always' || (mode === 'auto' && sessions < 3);
}
