// Player volume mix. Every sound in the game shares one AudioContext; each
// source chain ends in a named bus here (sfx, ui, music, radio), and the buses
// meet in one player master before the destination. Volumes come from
// gamePrefs and follow a perceptual (squared) curve.

import { gamePrefs } from './game-prefs.js';

const mixes = new WeakMap();
const known = new Set();
let focusMuted = false;

const curve = (percent) => Math.pow(Math.max(0, Math.min(100, percent)) / 100, 2);

function mixFor(ctx) {
  let mix = mixes.get(ctx);
  if (mix) return mix;
  const master = ctx.createGain();
  master.connect(ctx.destination);
  mix = { ctx, master, buses: {} };
  mixes.set(ctx, mix);
  known.add(ctx);
  apply(mix, true);
  return mix;
}

function apply(mix, immediate = false) {
  const audio = gamePrefs.get().audio;
  const now = mix.ctx.currentTime;
  const set = (param, value) => {
    if (immediate) param.value = value;
    else param.setTargetAtTime(value, now, 0.03);
  };
  set(mix.master.gain, focusMuted ? 0 : curve(audio.master));
  for (const [name, bus] of Object.entries(mix.buses)) set(bus.gain, curve(audio[name] ?? 100));
}

// Returns the input node of a bus; connect a source chain's tail to it.
export function mixBus(ctx, name) {
  const mix = mixFor(ctx);
  if (!mix.buses[name]) {
    const bus = ctx.createGain();
    bus.connect(mix.master);
    mix.buses[name] = bus;
    apply(mix, true);
  }
  return mix.buses[name];
}


gamePrefs.subscribe(() => { for (const ctx of known) { const mix = mixes.get(ctx); if (mix) apply(mix); } });

function updateFocus() {
  const shouldMute = gamePrefs.get().audio.muteUnfocused && (document.hidden || !document.hasFocus());
  if (shouldMute === focusMuted) return;
  focusMuted = shouldMute;
  for (const ctx of known) { const mix = mixes.get(ctx); if (mix) apply(mix); }
}
if (typeof window !== 'undefined') {
  window.addEventListener('blur', updateFocus);
  window.addEventListener('focus', updateFocus);
  document.addEventListener('visibilitychange', updateFocus);
}
