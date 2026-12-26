// Onboard starship radio receiver & playlist engine.
// Streams cover-embedded vocal MP3 tracks from /assets/audio/radio/ lazily
// (0 bytes at startup), routes through FlightAudio's shared AudioContext with
// optional cockpit-speaker acoustic shaping and a live AnalyserNode, and
// coordinates cleanly with BackgroundMusic so turning the radio on fades out
// scene BGM while turning it off (or stepping outside) restores BGM. The rover
// has the same set in its dash: `inShip` is true in either.

import { mixBus } from './audio-mix.js';
import { loadEmbeddedTrackMeta } from './audio/id3-cover.js';
import { t } from './i18n/index.js';

export const RADIO_AUDIO_BASE = '/assets/audio/radio/';
export const RADIO_MODES = Object.freeze(['shuffle', 'sequential', 'repeat-one']);
export const RADIO_ACOUSTIC_MODES = Object.freeze(['hifi', 'cabin']);

export const RADIO_TRACKS = Object.freeze([
  Object.freeze({
    id: 'one-more-drink-before-the-jump',
    file: 'one-more-drink-before-the-jump.mp3',
    title: 'One More Drink Before The Jump',
    get subtitle() { return t('radio.track.one-more-drink-before-the-jump.subtitle'); },
    genre: 'Downtempo Neo-Soul',
    get mood() { return t('radio.track.one-more-drink-before-the-jump.mood'); },
    bpm: 88,
    duration: 164.4,
    freq: '101.3',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'freighter-mindset',
    file: 'freighter-mindset.mp3',
    title: 'Freighter Mindset',
    get subtitle() { return t('radio.track.freighter-mindset.subtitle'); },
    genre: 'Indie Electronic',
    get mood() { return t('radio.track.freighter-mindset.mood'); },
    bpm: 100,
    duration: 194.9,
    freq: '103.5',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'solar-waves',
    file: 'solar-waves.mp3',
    title: 'Solar Waves',
    get subtitle() { return t('radio.track.solar-waves.subtitle'); },
    genre: 'Art Pop',
    get mood() { return t('radio.track.solar-waves.mood'); },
    bpm: 102,
    duration: 117.8,
    freq: '104.7',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'static-drift',
    file: 'static-drift.mp3',
    title: 'Static Drift',
    get subtitle() { return t('radio.track.static-drift.subtitle'); },
    genre: 'Minimalist Art Rock',
    get mood() { return t('radio.track.static-drift.mood'); },
    bpm: 94,
    duration: 226.2,
    freq: '106.1',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'moving-on',
    file: 'moving-on.mp3',
    title: 'Moving On',
    get subtitle() { return t('radio.track.moving-on.subtitle'); },
    genre: 'Experimental Indie',
    get mood() { return t('radio.track.moving-on.mood'); },
    bpm: 96,
    duration: 145.8,
    freq: '107.3',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'unchanging-scenery',
    file: 'unchanging-scenery.mp3',
    title: 'Unchanging Scenery',
    get subtitle() { return t('radio.track.unchanging-scenery.subtitle'); },
    genre: 'Minimalist Slowcore',
    get mood() { return t('radio.track.unchanging-scenery.mood'); },
    bpm: 92,
    duration: 260.3,
    freq: '108.9',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'cold-habit',
    file: 'cold-habit.mp3',
    title: 'Cold Habit',
    get subtitle() { return t('radio.track.cold-habit.subtitle'); },
    genre: 'Dark Trip-Hop',
    get mood() { return t('radio.track.cold-habit.mood'); },
    bpm: 96,
    duration: 184.7,
    freq: '110.5',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'the-smallest-bag',
    file: 'the-smallest-bag.mp3',
    title: 'The Smallest Bag',
    get subtitle() { return t('radio.track.the-smallest-bag.subtitle'); },
    genre: 'Folktronica',
    get mood() { return t('radio.track.the-smallest-bag.mood'); },
    bpm: 103,
    duration: 227.6,
    freq: '112.1',
    source: 'lyria-3.5-agent',
  }),
  Object.freeze({
    id: 'leaving-quietly',
    file: 'leaving-quietly.mp3',
    title: 'Leaving Quietly',
    get subtitle() { return t('radio.track.leaving-quietly.subtitle'); },
    genre: 'Folktronica',
    get mood() { return t('radio.track.leaving-quietly.mood'); },
    bpm: 102,
    duration: 175.9,
    freq: '113.5',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'space-shoreline',
    file: 'space-shoreline.mp3',
    title: 'Space Shoreline',
    get subtitle() { return t('radio.track.space-shoreline.subtitle'); },
    genre: 'Indie Electronic',
    get mood() { return t('radio.track.space-shoreline.mood'); },
    bpm: 100,
    duration: 215.8,
    freq: '114.9',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'fading-light',
    file: 'fading-light.mp3',
    title: 'Fading Light',
    get subtitle() { return t('radio.track.fading-light.subtitle'); },
    genre: 'Minimalist Art Rock',
    get mood() { return t('radio.track.fading-light.mood'); },
    bpm: 94,
    duration: 178.3,
    freq: '116.3',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'hollow-rotation',
    file: 'hollow-rotation.mp3',
    title: 'Hollow Rotation',
    get subtitle() { return t('radio.track.hollow-rotation.subtitle'); },
    genre: 'Minimalist Art Rock',
    get mood() { return t('radio.track.hollow-rotation.mood'); },
    bpm: 95,
    duration: 207.6,
    freq: '117.7',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'black-shape',
    file: 'black-shape.mp3',
    title: 'Black Shape',
    get subtitle() { return t('radio.track.black-shape.subtitle'); },
    genre: 'Minimalist Art Rock',
    get mood() { return t('radio.track.black-shape.mood'); },
    bpm: 94,
    duration: 188.2,
    freq: '119.1',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'mother-tongue',
    file: 'mother-tongue.mp3',
    title: 'Mother Tongue',
    get subtitle() { return t('radio.track.mother-tongue.subtitle'); },
    genre: 'Experimental Indie',
    get mood() { return t('radio.track.mother-tongue.mood'); },
    bpm: 92,
    duration: 175.7,
    freq: '120.5',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'wild-intruder',
    file: 'wild-intruder.mp3',
    title: 'Wild Intruder',
    get subtitle() { return t('radio.track.wild-intruder.subtitle'); },
    genre: 'Dark Trip-Hop',
    get mood() { return t('radio.track.wild-intruder.mood'); },
    bpm: 96,
    duration: 184.6,
    freq: '121.9',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'dream-recipe',
    file: 'dream-recipe.mp3',
    title: 'Dream Recipe',
    get subtitle() { return t('radio.track.dream-recipe.subtitle'); },
    genre: 'Psychedelic Art Pop',
    get mood() { return t('radio.track.dream-recipe.mood'); },
    bpm: 100,
    duration: 165.8,
    freq: '123.3',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'mint-man',
    file: 'mint-man.mp3',
    title: 'Mint Man',
    get subtitle() { return t('radio.track.mint-man.subtitle'); },
    genre: 'Experimental Alt-R&B',
    get mood() { return t('radio.track.mint-man.mood'); },
    bpm: 98,
    duration: 157.4,
    freq: '124.7',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'glass-clockwork',
    file: 'glass-clockwork.mp3',
    title: 'Glass Clockwork',
    get subtitle() { return t('radio.track.glass-clockwork.subtitle'); },
    genre: 'Leftfield Electronic R&B',
    get mood() { return t('radio.track.glass-clockwork.mood'); },
    bpm: 100,
    duration: 205.9,
    freq: '126.1',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'glass-clock',
    file: 'glass-clock.mp3',
    title: 'Glass Clock',
    get subtitle() { return t('radio.track.glass-clock.subtitle'); },
    genre: 'Glitch-Pop / IDM',
    get mood() { return t('radio.track.glass-clock.mood'); },
    bpm: 108,
    duration: 160.2,
    freq: '127.5',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'glass-clock-alt',
    file: 'glass-clock-alt.mp3',
    title: 'Glass Clock (Alt. Version)',
    get subtitle() { return t('radio.track.glass-clock-alt.subtitle'); },
    genre: 'Glitch-Pop / IDM',
    get mood() { return t('radio.track.glass-clock-alt.mood'); },
    bpm: 108,
    duration: 100.8,
    freq: '128.9',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'door-with-ten-fingers',
    file: 'door-with-ten-fingers.mp3',
    title: 'Door With Ten Fingers',
    get subtitle() { return t('radio.track.door-with-ten-fingers.subtitle'); },
    genre: 'Leftfield Electronica',
    get mood() { return t('radio.track.door-with-ten-fingers.mood'); },
    bpm: 104,
    duration: 175.9,
    freq: '130.3',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'geometric-shadows',
    file: 'geometric-shadows.mp3',
    title: 'Geometric Shadows',
    get subtitle() { return t('radio.track.geometric-shadows.subtitle'); },
    genre: 'Chamber Electronica',
    get mood() { return t('radio.track.geometric-shadows.mood'); },
    bpm: 111,
    duration: 102.6,
    freq: '131.7',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'still-pendulum',
    file: 'still-pendulum.mp3',
    title: 'Still Pendulum',
    get subtitle() { return t('radio.track.still-pendulum.subtitle'); },
    genre: 'Post-Math-Rock',
    get mood() { return t('radio.track.still-pendulum.mood'); },
    bpm: 110,
    duration: 123.8,
    freq: '133.1',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'desert-mirage',
    file: 'desert-mirage.mp3',
    title: 'Desert Mirage',
    get subtitle() { return t('radio.track.desert-mirage.subtitle'); },
    genre: 'Desert Synth-Funk',
    get mood() { return t('radio.track.desert-mirage.mood'); },
    bpm: 101,
    duration: 143.4,
    freq: '134.5',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'first-snow',
    file: 'first-snow.mp3',
    title: 'First Snow',
    get subtitle() { return t('radio.track.first-snow.subtitle'); },
    genre: 'Post-Classical Electronica',
    get mood() { return t('radio.track.first-snow.mood'); },
    bpm: 126,
    duration: 85.9,
    freq: '135.9',
    source: 'lyria-4-agent',
  }),
  Object.freeze({
    id: 'winter-melting',
    file: 'winter-melting.mp3',
    title: 'Winter Melting',
    get subtitle() { return t('radio.track.winter-melting.subtitle'); },
    genre: 'Liquid Micro-Breakbeat',
    get mood() { return t('radio.track.winter-melting.mood'); },
    bpm: 128,
    duration: 195.6,
    freq: '137.3',
    source: 'lyria-4-agent',
  }),
]);

const STORAGE_KEY = 'deep-space:ship-radio:v1';
const BASE_OUTPUT_GAIN = 0.48;
const CROSSFADE_SECONDS = 0.85;
const QUICK_FADE_SECONDS = 0.32;
const PREV_RESTART_THRESHOLD = 3.5;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function readPersistedPrefs(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistedPrefs(storage, prefs) {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* quota or private mode */ }
}

export function formatRadioTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class ShipRadio {
  constructor({
    tracks = RADIO_TRACKS,
    random = Math.random,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    audioBase = RADIO_AUDIO_BASE,
    metaLoader = loadEmbeddedTrackMeta,
  } = {}) {
    this.tracks = tracks;
    this.trackMap = new Map(tracks.map((t) => [t.id, t]));
    this.random = random;
    this.storage = storage;
    this.audioBase = audioBase;
    this.metaLoader = metaLoader;

    const saved = readPersistedPrefs(storage);
    this.mode = RADIO_MODES.includes(saved.mode) ? saved.mode : 'shuffle';
    this.acousticMode = RADIO_ACOUSTIC_MODES.includes(saved.acousticMode) ? saved.acousticMode : 'hifi';
    this.volume = typeof saved.volume === 'number' && Number.isFinite(saved.volume)
      ? clamp(saved.volume, 0, 1)
      : 0.72;
    this.muted = Boolean(saved.muted);

    // Always start powered OFF on a fresh session so the game's BGM leads
    // until the pilot intentionally switches the onboard radio on.
    this.powerOn = false;
    this.playing = false;
    this.inShip = true;
    this.heroActive = false;
    this.gamePaused = false;
    this.currentId = this.trackMap.has(saved.lastTrackId) ? saved.lastTrackId : (tracks[0]?.id || null);

    this._shuffleQueue = [];
    this._history = [];
    this._listeners = new Set();
    this._metaMap = new Map(); // id -> { coverUrl, lyrics, loading }
    this._freqBuf = null;

    this.ctx = null;
    this.ready = false;
    this.disposed = false;
    this.decks = [];
    this.activeDeckIndex = 0;
    this.hpFilter = null;
    this.midFilter = null;
    this.lpFilter = null;
    this.analyser = null;
    this.masterGain = null;
    this._standbyTimer = null;
  }

  attach(ctx) {
    if (this.disposed || this.ctx || !ctx) return;
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this._effectiveMasterGain();
    this.masterGain.connect(mixBus(ctx, 'radio'));

    let chainTail = this.masterGain;
    if (typeof ctx.createAnalyser === 'function') {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.78;
      this.analyser.connect(chainTail);
      this._freqBuf = new Uint8Array(this.analyser.frequencyBinCount);
      chainTail = this.analyser;
    }

    if (typeof ctx.createBiquadFilter === 'function') {
      this.lpFilter = ctx.createBiquadFilter();
      this.lpFilter.type = 'lowpass';
      this.lpFilter.Q.value = 0.7;
      this.lpFilter.connect(chainTail);

      this.midFilter = ctx.createBiquadFilter();
      this.midFilter.type = 'peaking';
      this.midFilter.frequency.value = 1750;
      this.midFilter.Q.value = 0.9;
      this.midFilter.connect(this.lpFilter);

      this.hpFilter = ctx.createBiquadFilter();
      this.hpFilter.type = 'highpass';
      this.hpFilter.Q.value = 0.7;
      this.hpFilter.connect(this.midFilter);

      chainTail = this.hpFilter;
    }

    for (let i = 0; i < 2; i++) {
      const el = new Audio();
      el.preload = 'none';
      el.loop = false;
      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(chainTail);
      const deck = {
        index: i,
        el,
        source,
        gain,
        trackId: null,
        stopTimer: null,
        endedHandler: null,
        timeHandler: null,
        metaHandler: null,
        errorHandler: null,
      };
      deck.endedHandler = () => this._onDeckEnded(i);
      deck.timeHandler = () => {
        if (i === this.activeDeckIndex) this._emit('time');
      };
      deck.metaHandler = () => {
        if (i === this.activeDeckIndex) this._emit('state');
      };
      deck.errorHandler = () => {
        if (i === this.activeDeckIndex && this.powerOn && this.playing) {
          this._emit('state');
        }
      };
      el.addEventListener('ended', deck.endedHandler);
      el.addEventListener('timeupdate', deck.timeHandler);
      el.addEventListener('loadedmetadata', deck.metaHandler);
      el.addEventListener('error', deck.errorHandler);
      this.decks.push(deck);
    }

    this._applyAcousticFilters(true);
    this.ready = true;
    this._syncPlaybackAudio(QUICK_FADE_SECONDS);
    this._emit('state');
  }

  _persist() {
    writePersistedPrefs(this.storage, {
      mode: this.mode,
      acousticMode: this.acousticMode,
      volume: this.volume,
      muted: this.muted,
      lastTrackId: this.currentId,
    });
  }

  _effectiveMasterGain() {
    if (this.muted || !this.powerOn || !this.inShip || this.heroActive || this.gamePaused) {
      return 0.0001;
    }
    return Math.max(0.0001, this.volume * BASE_OUTPUT_GAIN);
  }

  _canSoundPlay() {
    return this.ready && this.powerOn && this.playing && this.inShip && !this.heroActive && !this.gamePaused;
  }

  isOverridingBgm() {
    return Boolean(this.powerOn && this.inShip && !this.heroActive);
  }

  isAudible() {
    return Boolean(this.powerOn && this.playing && this.inShip && !this.heroActive && !this.gamePaused);
  }

  getTrack(id = this.currentId) {
    return id ? (this.trackMap.get(id) || null) : null;
  }

  getTrackUrl(trackOrId) {
    const track = typeof trackOrId === 'string' ? this.trackMap.get(trackOrId) : trackOrId;
    if (!track) return '';
    return this.audioBase + track.file;
  }

  getCurrentDeck() {
    return this.decks[this.activeDeckIndex] || null;
  }

  getCurrentTime() {
    const deck = this.getCurrentDeck();
    if (!deck || deck.trackId !== this.currentId) return 0;
    const t = deck.el.currentTime;
    return Number.isFinite(t) ? t : 0;
  }

  getDuration() {
    const deck = this.getCurrentDeck();
    const elDur = deck && deck.trackId === this.currentId ? deck.el.duration : NaN;
    if (Number.isFinite(elDur) && elDur > 0) return elDur;
    return this.getTrack()?.duration || 0;
  }

  getCachedMeta(trackId = this.currentId) {
    return trackId ? (this._metaMap.get(trackId) || null) : null;
  }

  loadMeta(trackId = this.currentId) {
    const track = this.getTrack(trackId);
    if (!track) return Promise.resolve(null);
    const existing = this._metaMap.get(track.id);
    if (existing?.loaded) return Promise.resolve(existing);
    if (existing?.promise) return existing.promise;

    const url = this.getTrackUrl(track);
    const entry = { coverUrl: null, lyrics: '', loaded: false, promise: null };
    entry.promise = Promise.resolve(this.metaLoader(url)).then((meta) => {
      entry.coverUrl = meta?.coverUrl || null;
      entry.lyrics = meta?.lyrics || '';
      entry.loaded = true;
      entry.promise = null;
      this._emit('meta', track.id);
      return entry;
    }).catch(() => {
      entry.loaded = true;
      entry.promise = null;
      return entry;
    });
    this._metaMap.set(track.id, entry);
    return entry.promise;
  }

  preloadAllCovers() {
    for (const track of this.tracks) {
      void this.loadMeta(track.id);
    }
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(kind = 'state', detail = null) {
    if (this.disposed) return;
    const state = this.getState();
    for (const fn of this._listeners) {
      try { fn(state, kind, detail); } catch { /* listener error isolated */ }
    }
  }

  getState() {
    const track = this.getTrack();
    const meta = this.getCachedMeta();
    const duration = this.getDuration();
    const currentTime = clamp(this.getCurrentTime(), 0, Math.max(duration, 0));
    return {
      powerOn: this.powerOn,
      playing: this.playing,
      audible: this.isAudible(),
      overridingBgm: this.isOverridingBgm(),
      inShip: this.inShip,
      mode: this.mode,
      acousticMode: this.acousticMode,
      volume: this.volume,
      muted: this.muted,
      currentId: this.currentId,
      track,
      coverUrl: meta?.coverUrl || null,
      lyrics: meta?.lyrics || '',
      currentTime,
      duration,
      progress: duration > 0 ? clamp(currentTime / duration, 0, 1) : 0,
      tracks: this.tracks,
    };
  }

  getSpectrum(bars = 20) {
    const out = new Float32Array(bars);
    if (!this.analyser || !this._freqBuf || !this.isAudible() || this.muted) return out;
    this.analyser.getByteFrequencyData(this._freqBuf);
    const usable = Math.min(this._freqBuf.length, 24);
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(usable - 1, Math.floor((i / bars) * usable));
      out[i] = this._freqBuf[idx] / 255;
    }
    return out;
  }

  _applyAcousticFilters(immediate = false) {
    if (!this.ctx || !this.hpFilter || !this.midFilter || !this.lpFilter) return;
    const cabin = this.acousticMode === 'cabin';
    const now = this.ctx.currentTime;
    const dur = immediate ? 0.01 : 0.28;
    const ramp = (param, target, exp = false) => {
      param.cancelScheduledValues(now);
      param.setValueAtTime(exp ? Math.max(20, param.value) : param.value, now);
      if (exp && typeof param.exponentialRampToValueAtTime === 'function') {
        param.exponentialRampToValueAtTime(target, now + dur);
      } else {
        param.linearRampToValueAtTime(target, now + dur);
      }
    };
    ramp(this.hpFilter.frequency, cabin ? 92 : 20, true);
    ramp(this.midFilter.gain, cabin ? 2.4 : 0, false);
    ramp(this.lpFilter.frequency, cabin ? 9200 : 20000, true);
  }

  _rampMasterGain(fade = QUICK_FADE_SECONDS) {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this._effectiveMasterGain();
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
    this.masterGain.gain.linearRampToValueAtTime(target, now + Math.max(0.02, fade));
  }

  _syncPlaybackAudio(fade = QUICK_FADE_SECONDS) {
    if (!this.ready) return;
    if (this._standbyTimer) {
      clearTimeout(this._standbyTimer);
      this._standbyTimer = null;
    }
    this._rampMasterGain(fade);

    const active = this.getCurrentDeck();
    if (!active) return;

    if (this._canSoundPlay()) {
      if (active.trackId !== this.currentId && this.currentId) {
        this._loadTrackOnDeck(active, this.currentId, { fade, crossfade: false });
        return;
      }
      const now = this.ctx.currentTime;
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setValueAtTime(Math.max(0.0001, active.gain.gain.value), now);
      active.gain.gain.linearRampToValueAtTime(1, now + Math.max(0.04, fade));
      const p = active.el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else {
      const pauseDecks = () => {
        if (this.disposed || this._canSoundPlay()) return;
        for (const deck of this.decks) {
          try { deck.el.pause(); } catch { /* already paused */ }
        }
      };
      if (fade <= 0.05) {
        pauseDecks();
      } else {
        this._standbyTimer = setTimeout(() => {
          this._standbyTimer = null;
          pauseDecks();
        }, fade * 1000 + 50);
      }
    }
  }

  _loadTrackOnDeck(deck, trackId, { fade = CROSSFADE_SECONDS, crossfade = true } = {}) {
    if (!this.ready || !deck) return;
    const track = this.trackMap.get(trackId);
    if (!track) return;

    const now = this.ctx.currentTime;
    const outgoing = crossfade ? this.decks[1 - deck.index] : null;
    if (outgoing && outgoing !== deck) {
      if (outgoing.stopTimer) {
        clearTimeout(outgoing.stopTimer);
        outgoing.stopTimer = null;
      }
      outgoing.gain.gain.cancelScheduledValues(now);
      outgoing.gain.gain.setValueAtTime(Math.max(0.0001, outgoing.gain.gain.value), now);
      outgoing.gain.gain.linearRampToValueAtTime(0.0001, now + Math.max(0.04, fade));
      const stopEl = outgoing.el;
      outgoing.stopTimer = setTimeout(() => {
        outgoing.stopTimer = null;
        if (this.disposed || this.activeDeckIndex === outgoing.index) return;
        try { stopEl.pause(); } catch { /* noop */ }
        stopEl.currentTime = 0;
      }, fade * 1000 + 60);
    }

    if (deck.stopTimer) {
      clearTimeout(deck.stopTimer);
      deck.stopTimer = null;
    }

    const url = this.getTrackUrl(track);
    deck.trackId = track.id;
    deck.el.loop = this.mode === 'repeat-one';
    if (!deck.el.src || !deck.el.src.endsWith(track.file)) {
      deck.el.src = url;
      deck.el.load();
    } else {
      deck.el.currentTime = 0;
    }

    this.activeDeckIndex = deck.index;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(0.0001, now);
    deck.gain.gain.linearRampToValueAtTime(1, now + Math.max(0.04, fade));
    this._rampMasterGain(Math.min(fade, 0.35));

    if (this._canSoundPlay()) {
      const p = deck.el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  }

  _refillShuffleQueue(excludeId = null) {
    const ids = this.tracks.map((t) => t.id).filter((id) => id !== excludeId);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    this._shuffleQueue = ids;
  }

  _pickNextId(manual = false) {
    if (!this.tracks.length) return null;
    if (this.tracks.length === 1) return this.tracks[0].id;

    if (!manual && this.mode === 'repeat-one' && this.currentId) {
      return this.currentId;
    }

    if (this.mode === 'shuffle') {
      this._shuffleQueue = this._shuffleQueue.filter((id) => id !== this.currentId && this.trackMap.has(id));
      if (!this._shuffleQueue.length) this._refillShuffleQueue(this.currentId);
      return this._shuffleQueue.shift() || this.tracks[0].id;
    }

    const idx = this.tracks.findIndex((t) => t.id === this.currentId);
    const nextIdx = (idx + 1) % this.tracks.length;
    return this.tracks[nextIdx].id;
  }

  _pickPrevId() {
    if (!this.tracks.length) return null;
    while (this._history.length) {
      const prev = this._history.pop();
      if (prev && prev !== this.currentId && this.trackMap.has(prev)) return prev;
    }
    const idx = this.tracks.findIndex((t) => t.id === this.currentId);
    const prevIdx = (idx - 1 + this.tracks.length) % this.tracks.length;
    return this.tracks[prevIdx].id;
  }

  _onDeckEnded(deckIndex) {
    if (this.disposed || deckIndex !== this.activeDeckIndex) return;
    if (!this.powerOn || !this.playing) return;
    if (this.mode === 'repeat-one') {
      const deck = this.decks[deckIndex];
      deck.el.currentTime = 0;
      if (this._canSoundPlay()) deck.el.play().catch(() => {});
      this._emit('time');
      return;
    }
    this.next({ manual: false });
  }

  setPower(on) {
    const next = Boolean(on);
    if (next === this.powerOn) return;
    this.powerOn = next;
    if (next) {
      if (!this.currentId && this.tracks.length) {
        this.currentId = this.mode === 'shuffle'
          ? this._pickNextId(true)
          : this.tracks[0].id;
      }
      this.playing = true;
      void this.loadMeta(this.currentId);
      if (this.ready) {
        const active = this.getCurrentDeck();
        if (active && active.trackId === this.currentId) {
          this._syncPlaybackAudio(0.6);
        } else if (active) {
          this._loadTrackOnDeck(active, this.currentId, { fade: 0.6, crossfade: false });
        }
      }
    } else {
      this.playing = false;
      this._syncPlaybackAudio(0.65);
    }
    this._persist();
    this._emit('power');
  }

  togglePower() {
    this.setPower(!this.powerOn);
    return this.powerOn;
  }

  playTrack(trackId, { fade = CROSSFADE_SECONDS, autoPower = true, recordHistory = true } = {}) {
    if (!this.trackMap.has(trackId)) return false;
    const prevId = this.currentId;
    if (recordHistory && prevId && prevId !== trackId) {
      this._history.push(prevId);
      if (this._history.length > 32) this._history.shift();
    }
    this.currentId = trackId;
    if (autoPower) this.powerOn = true;
    this.playing = true;
    void this.loadMeta(trackId);

    if (this.ready) {
      const active = this.getCurrentDeck();
      if (active && active.trackId === trackId && prevId === trackId) {
        active.el.currentTime = 0;
        this._syncPlaybackAudio(QUICK_FADE_SECONDS);
      } else {
        const nextDeck = this.decks[1 - this.activeDeckIndex] || active;
        this._loadTrackOnDeck(nextDeck, trackId, { fade, crossfade: Boolean(prevId) });
      }
    }
    this._persist();
    this._emit('track', trackId);
    return true;
  }

  play() {
    if (!this.powerOn) {
      this.setPower(true);
      return;
    }
    if (this.playing) return;
    this.playing = true;
    this._syncPlaybackAudio(QUICK_FADE_SECONDS);
    this._emit('state');
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this._syncPlaybackAudio(0.22);
    this._emit('state');
  }

  togglePlay() {
    if (!this.powerOn) {
      this.setPower(true);
      return true;
    }
    if (this.playing) this.pause();
    else this.play();
    return this.playing;
  }

  next({ manual = true } = {}) {
    const nextId = this._pickNextId(manual);
    if (!nextId) return null;
    this.playTrack(nextId, { fade: manual ? 0.45 : CROSSFADE_SECONDS, autoPower: true, recordHistory: true });
    return nextId;
  }

  prev() {
    const elapsed = this.getCurrentTime();
    if (this.powerOn && elapsed > PREV_RESTART_THRESHOLD) {
      this.seek(0);
      if (!this.playing) this.play();
      return this.currentId;
    }
    const prevId = this._pickPrevId();
    if (!prevId) return null;
    this.playTrack(prevId, { fade: 0.45, autoPower: true, recordHistory: false });
    return prevId;
  }

  seek(seconds) {
    const deck = this.getCurrentDeck();
    const dur = this.getDuration();
    if (!deck || deck.trackId !== this.currentId || dur <= 0) return;
    const clamped = clamp(seconds, 0, Math.max(0, dur - 0.1));
    try { deck.el.currentTime = clamped; } catch { /* unbuffered */ }
    this._emit('time');
  }

  seekRatio(ratio) {
    const dur = this.getDuration();
    if (dur <= 0) return;
    this.seek(clamp(ratio, 0, 1) * dur);
  }

  setMode(mode) {
    if (!RADIO_MODES.includes(mode) || mode === this.mode) return;
    this.mode = mode;
    const active = this.getCurrentDeck();
    if (active) active.el.loop = mode === 'repeat-one';
    if (mode === 'shuffle') this._shuffleQueue = [];
    this._persist();
    this._emit('state');
  }

  cycleMode() {
    const idx = RADIO_MODES.indexOf(this.mode);
    const next = RADIO_MODES[(idx + 1) % RADIO_MODES.length];
    this.setMode(next);
    return next;
  }

  setVolume(value) {
    const next = clamp(Number(value), 0, 1);
    if (!Number.isFinite(next)) return;
    this.volume = next;
    if (next > 0 && this.muted) this.muted = false;
    this._rampMasterGain(0.06);
    this._persist();
    this._emit('state');
  }

  setMuted(muted) {
    const next = Boolean(muted);
    if (next === this.muted) return;
    this.muted = next;
    this._rampMasterGain(0.08);
    this._persist();
    this._emit('state');
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setAcousticMode(mode) {
    if (!RADIO_ACOUSTIC_MODES.includes(mode) || mode === this.acousticMode) return;
    this.acousticMode = mode;
    this._applyAcousticFilters(false);
    this._persist();
    this._emit('state');
  }

  toggleAcousticMode() {
    const next = this.acousticMode === 'hifi' ? 'cabin' : 'hifi';
    this.setAcousticMode(next);
    return next;
  }

  setInShip(inShip) {
    const next = Boolean(inShip);
    if (next === this.inShip) return;
    this.inShip = next;
    this._syncPlaybackAudio(0.8);
    this._emit('context');
  }

  setHeroActive(active) {
    const next = Boolean(active);
    if (next === this.heroActive) return;
    this.heroActive = next;
    this._syncPlaybackAudio(0.45);
    this._emit('context');
  }

  setGamePaused(paused) {
    const next = Boolean(paused);
    if (next === this.gamePaused) return;
    this.gamePaused = next;
    this._syncPlaybackAudio(0.25);
    this._emit('context');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    if (this._standbyTimer) {
      clearTimeout(this._standbyTimer);
      this._standbyTimer = null;
    }
    for (const deck of this.decks) {
      if (deck.stopTimer) clearTimeout(deck.stopTimer);
      if (deck.endedHandler) deck.el.removeEventListener('ended', deck.endedHandler);
      if (deck.timeHandler) deck.el.removeEventListener('timeupdate', deck.timeHandler);
      if (deck.metaHandler) deck.el.removeEventListener('loadedmetadata', deck.metaHandler);
      if (deck.errorHandler) deck.el.removeEventListener('error', deck.errorHandler);
      try { deck.el.pause(); } catch { /* noop */ }
      try { deck.el.src = ''; } catch { /* noop */ }
      try { deck.source.disconnect(); } catch { /* noop */ }
      try { deck.gain.disconnect(); } catch { /* noop */ }
    }
    this.decks.length = 0;
    for (const node of [this.hpFilter, this.midFilter, this.lpFilter, this.analyser, this.masterGain]) {
      if (node) {
        try { node.disconnect(); } catch { /* noop */ }
      }
    }
    this.hpFilter = this.midFilter = this.lpFilter = this.analyser = this.masterGain = null;
    this.ctx = null;
    this._listeners.clear();
  }
}
