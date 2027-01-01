import { lazyModule } from './binary-asset.js';
import { buildDirector } from './flight-album.js';
import { saveAs } from './survey/film.js';
import { subjectName } from './survey/surveyor.js';
import { registerPadSurface } from './pad-state.js';
import { inputDevice, onInputDevice, padGlyph } from './key-glyphs.js';
import {
  FOV_MAX,
  FOV_MIN,
  PhotoCameraRig,
  cropRect,
  focalLengthFromFov,
  photoFileName,
} from './photo-camera.js';
import { onLanguageChange, say, t } from './i18n/index.js';
import { closePanel, openPanel, turnPage } from './panel-motion.js';

const TABS = [
  { id: 'lens', get label() { return t('photo.tab.lens'); }, key: '1' },
  { id: 'light', get label() { return t('photo.tab.light'); }, key: '2' },
  { id: 'color', get label() { return t('photo.tab.color'); }, key: '3' },
  { id: 'frame', get label() { return t('photo.tab.frame'); }, key: '4' },
  { id: 'director', get label() { return t('photo.tab.director'); }, key: '5' },
];

export const ASPECT_OPTIONS = [
  { key: 'native', get label() { return t('photo.aspect.native'); }, ratio: null },
  { key: '16:9', label: '16:9', ratio: 16 / 9 },
  { key: '2.39:1', label: '2.39:1', ratio: 2.39 },
  { key: '4:3', label: '4:3', ratio: 4 / 3 },
  { key: '1:1', label: '1:1', ratio: 1 },
  { key: '4:5', label: '4:5', ratio: 4 / 5 },
  { key: '9:16', label: '9:16', ratio: 9 / 16 },
];

export const GRID_OPTIONS = [
  { key: 'none', get label() { return t('photo.grid.none'); } },
  { key: 'thirds', get label() { return t('photo.grid.thirds'); } },
  { key: 'center', get label() { return t('photo.grid.center'); } },
  { key: 'diagonal', get label() { return t('photo.grid.diagonal'); } },
];

const SPEED_OPTIONS = [
  { value: 0.4, get label() { return t('photo.speed.slow'); } },
  { value: 1, get label() { return t('photo.speed.normal'); } },
  { value: 2.5, get label() { return t('photo.speed.fast'); } },
];

export const PRESETS = [
  {
    id: 'original',
    get label() { return t('photo.preset.original'); },
    swatch: 'linear-gradient(90deg, #1f2428, #7b8790, #e6ebee)',
    values: {},
  },
  {
    id: 'cinema',
    get label() { return t('photo.preset.cinema'); },
    swatch: 'linear-gradient(90deg, #0d1d26, #3c6b78, #d89b5e)',
    values: { contrast: 0.30, saturation: -0.08, temperature: 0.10, tint: 0.02, fade: 0.06, vignette: 0.55, grain: 0.03 },
  },
  {
    id: 'warm',
    get label() { return t('photo.preset.warm'); },
    swatch: 'linear-gradient(90deg, #3b2313, #b56c2a, #f2cf8d)',
    values: { temperature: 0.45, tint: 0.06, saturation: 0.12, contrast: 0.15, vignette: 0.4 },
  },
  {
    id: 'night',
    get label() { return t('photo.preset.cold'); },
    swatch: 'linear-gradient(90deg, #0b1627, #2c4c70, #8cb3d9)',
    values: { temperature: -0.42, tint: -0.03, saturation: -0.15, contrast: 0.22, fade: 0.08 },
  },
  {
    id: 'film',
    get label() { return t('photo.preset.film'); },
    swatch: 'linear-gradient(90deg, #27221d, #8a7c66, #dcd1b8)',
    values: { fade: 0.28, saturation: -0.18, temperature: 0.12, grain: 0.07, contrast: 0.1, vignette: 0.5 },
  },
  {
    id: 'vivid',
    get label() { return t('photo.preset.vivid'); },
    swatch: 'linear-gradient(90deg, #1b4f72, #28b463, #f39c12)',
    values: { saturation: 0.35, contrast: 0.25 },
  },
  {
    id: 'mono',
    get label() { return t('photo.preset.mono'); },
    swatch: 'linear-gradient(90deg, #111111, #777777, #f0f0f0)',
    values: { mono: 1, contrast: 0.40, grain: 0.05, vignette: 0.6 },
  },
  {
    id: 'faded',
    get label() { return t('photo.preset.faded'); },
    swatch: 'linear-gradient(90deg, #323437, #797e82, #bfc4c7)',
    values: { fade: 0.45, saturation: -0.30, contrast: 0.05 },
  },
];

const PRESET_KEYS = [
  'contrast',
  'vignette',
  'grain',
  'aberration',
  'saturation',
  'temperature',
  'tint',
  'fade',
  'mono',
];

export const SETTING_DEFS = [
  {
    key: 'fov',
    get label() { return t('photo.setting.fov'); },
    tab: 'lens',
    kind: 'range',
    range: [FOV_MIN, FOV_MAX],
    step: 0.5,
    default: 62,
    format: (v) => `${Math.round(focalLengthFromFov(v))} mm · ${Math.round(v)}°`,
  },
  {
    key: 'roll',
    get label() { return t('photo.setting.roll'); },
    tab: 'lens',
    kind: 'range',
    range: [-45, 45],
    step: 0.5,
    default: 0,
    format: (v) => `${v > 0.25 ? '+' : ''}${Math.round(v)}°`,
  },
  {
    key: 'speed',
    get label() { return t('photo.setting.speed'); },
    tab: 'lens',
    kind: 'segment',
    options: SPEED_OPTIONS,
    default: 1,
    format: (v) => SPEED_OPTIONS.find((o) => Math.abs(o.value - v) < 0.01)?.label || t('photo.speed.normal'),
  },
  {
    key: 'exposure',
    get label() { return t('photo.setting.exposure'); },
    tab: 'light',
    kind: 'range',
    range: [-3, 3],
    step: 0.1,
    default: 0,
    format: (v) => `EV ${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}`,
  },
  {
    key: 'time',
    get label() { return t('photo.setting.time'); },
    tab: 'light',
    kind: 'range',
    range: [-0.5, 0.5],
    step: 0.002,
    default: 0,
    format: (_v, state) => state.timeLabel || '—',
  },
  {
    key: 'contrast',
    get label() { return t('photo.setting.contrast'); },
    tab: 'light',
    kind: 'range',
    range: [0, 0.8],
    step: 0.01,
    default: 0,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'vignette',
    get label() { return t('photo.setting.vignette'); },
    tab: 'light',
    kind: 'range',
    range: [0, 1.2],
    step: 0.01,
    default: 0,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'grain',
    get label() { return t('photo.setting.grain'); },
    tab: 'light',
    kind: 'range',
    range: [0, 0.12],
    step: 0.002,
    default: 0,
    format: (v) => `${Math.round((v / 0.12) * 100)}%`,
  },
  {
    key: 'aberration',
    get label() { return t('photo.setting.aberration'); },
    tab: 'light',
    kind: 'range',
    range: [0, 0.008],
    step: 0.0002,
    default: 0,
    format: (v) => `${Math.round((v / 0.008) * 100)}%`,
  },
  {
    key: 'saturation',
    get label() { return t('photo.setting.saturation'); },
    tab: 'color',
    kind: 'range',
    range: [-1, 1],
    step: 0.02,
    default: 0,
    format: (v) => `${v > 0.005 ? '+' : ''}${Math.round(v * 100)}%`,
  },
  {
    key: 'temperature',
    get label() { return t('photo.setting.temperature'); },
    tab: 'color',
    kind: 'range',
    range: [-1, 1],
    step: 0.02,
    default: 0,
    format: (v) => (Math.abs(v) < 0.01 ? '0' : v > 0 ? t('photo.warmBy', { n: Math.round(v * 100) }) : t('photo.coolBy', { n: Math.round(v * 100) })),
  },
  {
    key: 'tint',
    get label() { return t('photo.setting.tint'); },
    tab: 'color',
    kind: 'range',
    range: [-1, 1],
    step: 0.02,
    default: 0,
    format: (v) => `${v > 0.005 ? '+' : ''}${Math.round(v * 100)}`,
  },
  {
    key: 'fade',
    get label() { return t('photo.setting.fade'); },
    tab: 'color',
    kind: 'range',
    range: [0, 1],
    step: 0.02,
    default: 0,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'mono',
    get label() { return t('photo.setting.mono'); },
    tab: 'color',
    kind: 'range',
    range: [0, 1],
    step: 0.02,
    default: 0,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'aspect',
    get label() { return t('photo.setting.aspect'); },
    tab: 'frame',
    kind: 'segment',
    options: ASPECT_OPTIONS.map((o) => ({ value: o.key, get label() { return o.label; } })),
    default: 'native',
    format: (v) => ASPECT_OPTIONS.find((o) => o.key === v)?.label || t('photo.aspect.native'),
  },
  {
    key: 'grid',
    get label() { return t('photo.setting.grid'); },
    tab: 'frame',
    kind: 'segment',
    options: GRID_OPTIONS.map((o) => ({ value: o.key, get label() { return o.label; } })),
    default: 'none',
    format: (v) => GRID_OPTIONS.find((o) => o.key === v)?.label || t('photo.grid.none'),
  },
  {
    key: 'showPlayer',
    get label() { return t('photo.setting.showPlayer'); },
    tab: 'frame',
    kind: 'toggle',
    default: true,
    format: (v) => (v ? t('photo.on') : t('photo.off')),
  },
  {
    key: 'showShip',
    get label() { return t('photo.setting.showShip'); },
    tab: 'frame',
    kind: 'toggle',
    default: true,
    format: (v) => (v ? t('photo.on') : t('photo.off')),
  },
  {
    key: 'stamp',
    get label() { return t('photo.setting.stamp'); },
    tab: 'frame',
    kind: 'toggle',
    default: true,
    format: (v) => (v ? t('photo.on') : t('photo.off')),
  },
];

const DEF_BY_KEY = new Map(SETTING_DEFS.map((d) => [d.key, d]));

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function playUi(name) {
  window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
}

function normalizeAspect(val) {
  if (val == null || val === 'native' || val === '') return 'native';
  if (typeof val === 'number') {
    const match = ASPECT_OPTIONS.find((o) => o.ratio != null && Math.abs(o.ratio - val) < 0.02);
    return match ? match.key : 'native';
  }
  const s = String(val).trim();
  if (s === '2.39') return '2.39:1';
  const match = ASPECT_OPTIONS.find((o) => o.key === s || o.label === s);
  return match ? match.key : 'native';
}

function aspectRatioValue(key) {
  return ASPECT_OPTIONS.find((o) => o.key === key)?.ratio ?? null;
}

function createEl(tag, className, text = null) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  // A function is worded again when the language changes.
  if (typeof text === 'function') say(el, text);
  else if (text != null) el.textContent = text;
  return el;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function buildGridSvg(svg, mode) {
  svg.replaceChildren();
  const lines = [];
  if (mode === 'thirds') {
    lines.push([333.33, 0, 333.33, 1000], [666.67, 0, 666.67, 1000], [0, 333.33, 1000, 333.33], [0, 666.67, 1000, 666.67]);
  } else if (mode === 'center') {
    lines.push([500, 0, 500, 1000], [0, 500, 1000, 500]);
  } else if (mode === 'diagonal') {
    lines.push([0, 0, 1000, 1000], [1000, 0, 0, 1000]);
  }
  for (const [x1, y1, x2, y2] of lines) {
    svg.appendChild(svgEl('line', { class: 'pm-grid-line-halo', x1, y1, x2, y2 }));
  }
  for (const [x1, y1, x2, y2] of lines) {
    svg.appendChild(svgEl('line', { class: 'pm-grid-line', x1, y1, x2, y2 }));
  }
}

export class PhotoMode {
  constructor({ host = {} } = {}) {
    this.host = host;
    this.rig = new PhotoCameraRig();
    this.active = false;
    this.uiHidden = false;
    this.activeTab = 'lens';
    this.preset = 'original';
    this.captures = [];
    this.totalCaptured = 0;

    this._entryFov = 62;
    this._gradeBase = { contrast: 0, vignette: 0, grain: 0, aberration: 0 };
    this._timeLabel = t('save.orbit');
    this._boundaryUntil = 0;
    this._toastTimer = 0;
    this._peekTimer = 0;
    this._captureBusy = false;
    this._pendingCapture = null;
    this._lightboxOpen = false;
    this._lightboxEntry = null;
    this._keys = Object.create(null);
    this._debugInput = { forward: 0, right: 0, up: 0, boost: false, fine: false, rollDir: 0 };
    this._pointers = new Map();
    this._controls = new Map();
    this._presetBtns = new Map();

    this.settings = {};
    this._resetSettingsToDefaults();

    this._buildDom();
    this._bindEvents();

    // Controller: sticks fly and turn the camera, triggers lower and raise it,
    // the d-pad works the panel (gamepad.js photoFrame).
    this._pad = { forward: 0, right: 0, up: 0, boost: false, at: -1 };
    registerPadSurface('photo', this);
    onInputDevice(() => this._updateInputHints());
  }

  padCamera(input, dt) {
    if (!this.active || this._lightboxOpen) return;
    Object.assign(this._pad, input, { at: performance.now() });
    const m = Math.hypot(input.lookX, input.lookY);
    if (m > 0) {
      // Same response as on-foot look: fine near the centre, quick at the edge.
      const k = (m ** 1.8 / m) * 620 * dt;
      this.rig.look(input.lookX * k, input.lookY * k, window.innerHeight);
    }
  }

  padTab(step) {
    if (!this.active || this._lightboxOpen) return;
    const ids = [...this._tabButtons.keys()];
    const next = ids[(ids.indexOf(this.activeTab) + step + ids.length) % ids.length];
    this.selectTab(next, { sound: true });
  }

  // The part of the interface the d-pad moves through.
  padScope() {
    if (!this.active || this.uiHidden) return null;
    if (this._lightboxOpen) return this.root.querySelector('.pm-lightbox') || this.root;
    return this.root.querySelector('.pm-panel') || this.root;
  }

  _defaultFor(key) {
    if (key === 'fov') return this._entryFov;
    if (key === 'contrast' || key === 'vignette' || key === 'grain' || key === 'aberration') {
      return this._gradeBase[key] ?? 0;
    }
    return DEF_BY_KEY.get(key)?.default ?? 0;
  }

  _resetSettingsToDefaults() {
    for (const def of SETTING_DEFS) {
      this.settings[def.key] = this._defaultFor(def.key);
    }
    this.preset = 'original';
  }

  _buildDom() {
    const root = createEl('div', 'hidden');
    root.id = 'photo-mode';
    root.setAttribute('role', 'region');
    say(root, () => t('photo.title'), 'ariaLabel');

    // Input stage
    const stage = createEl('div', 'pm-stage');

    // Crop masks (4 blocks)
    const masks = createEl('div', 'pm-masks');
    const maskTop = createEl('div', 'pm-mask');
    const maskBottom = createEl('div', 'pm-mask');
    const maskLeft = createEl('div', 'pm-mask');
    const maskRight = createEl('div', 'pm-mask');
    masks.append(maskTop, maskBottom, maskLeft, maskRight);

    // Frame overlay (HUD line art)
    const frame = createEl('div', 'pm-frame');
    const gridSvg = svgEl('svg', { class: 'pm-grid-svg', viewBox: '0 0 1000 1000', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const corners = createEl('div', 'pm-corners');
    for (const pos of ['tl', 'tr', 'bl', 'br']) corners.appendChild(createEl('i', `pm-corner pm-corner-${pos}`));
    const centerCross = createEl('i', 'pm-center-cross');
    const readout = createEl('div', 'pm-readout');
    const readoutFocal = createEl('div', 'pm-readout-focal');
    const focalValue = createEl('strong', null, '20 mm');
    const fovValue = createEl('span', null, t('photo.fov', { n: 62 }));
    readoutFocal.append(focalValue, fovValue);
    const readoutOptics = createEl('div', 'pm-readout-optics', t('photo.optics', { ev: '+0.0', roll: 0 }));
    const readoutRange = createEl('div', 'pm-readout-range');
    const rangeLabel = createEl('span', null, () => t('photo.range'));
    const rangeBar = createEl('i', 'pm-range-bar');
    const rangeFill = createEl('b', 'pm-range-fill');
    rangeBar.appendChild(rangeFill);
    const rangeText = createEl('span', null, '0 / 160 m');
    readoutRange.append(rangeLabel, rangeBar, rangeText);
    const boundaryNote = createEl('div', 'pm-boundary-note', () => t('photo.boundary'));
    readout.append(readoutFocal, readoutOptics, readoutRange, boundaryNote);
    frame.append(gridSvg, corners, centerCross, readout);

    // Left menu panel
    const panel = createEl('aside', 'pm-panel');
    say(panel, () => t('photo.panel'), 'ariaLabel');
    const header = createEl('header', 'pm-header');
    const eyebrow = createEl('span', 'pm-eyebrow');
    const stripe = createEl('i', 'brand-stripe');
    stripe.setAttribute('aria-hidden', 'true');
    eyebrow.append(stripe, createEl('span', null, () => t('photo.eyebrow')));
    const title = createEl('h2', null, () => t('photo.title'));
    const meta = createEl('div', 'pm-meta', '—');
    header.append(eyebrow, title, meta);

    const tabsEl = createEl('div', 'pm-tabs');
    tabsEl.setAttribute('role', 'tablist');
    this._tabButtons = new Map();
    this._tabPanes = new Map();
    const body = createEl('div', 'pm-body');

    for (const tab of TABS) {
      const btn = createEl('button', 'pm-tab');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.tab = tab.id;
      const lbl = createEl('span', null, () => tab.label);
      const kbd = createEl('kbd', null, tab.key);
      btn.append(lbl, kbd);
      btn.addEventListener('pointerenter', () => playUi('ui_hover'));
      btn.addEventListener('click', () => {
        playUi('ui_click');
        this.selectTab(tab.id);
      });
      tabsEl.appendChild(btn);
      this._tabButtons.set(tab.id, btn);

      const pane = createEl('div', 'pm-tab-pane hidden');
      pane.dataset.tabPane = tab.id;
      body.appendChild(pane);
      this._tabPanes.set(tab.id, pane);
    }

    // Color preset grid sits at top of color pane
    const colorPane = this._tabPanes.get('color');
    const presetHead = createEl('div', 'pm-preset-head');
    presetHead.appendChild(createEl('span', null, () => t('photo.presets')));
    const presetBadge = createEl('strong', null, t('photo.preset.original'));
    presetHead.appendChild(presetBadge);
    const presetGrid = createEl('div', 'pm-presets');
    for (const preset of PRESETS) {
      const pBtn = createEl('button', 'pm-preset-btn');
      pBtn.type = 'button';
      pBtn.dataset.preset = preset.id;
      const sw = createEl('i', 'pm-preset-swatch');
      sw.style.background = preset.swatch;
      const nm = createEl('span', null, () => preset.label);
      pBtn.append(sw, nm);
      pBtn.addEventListener('pointerenter', () => playUi('ui_hover'));
      pBtn.addEventListener('click', () => {
        playUi('ui_click');
        this.applyPreset(preset.id);
      });
      presetGrid.appendChild(pBtn);
      this._presetBtns.set(preset.id, pBtn);
    }
    colorPane.append(presetHead, presetGrid);

    // Populate setting controls from SETTING_DEFS
    for (const def of SETTING_DEFS) {
      const pane = this._tabPanes.get(def.tab);
      const row = this._createControlRow(def);
      pane.appendChild(row);
    }

    // Footer
    const footer = createEl('footer', 'pm-footer');
    const quality = createEl('button', 'pm-quality');
    quality.type = 'button';
    say(quality, () => t('photo.hiRes'), 'ariaLabel');
    quality.setAttribute('aria-pressed', 'false');
    quality.disabled = !this.host.preview;
    const qualityState = createEl('span', 'pm-quality-state', () => t('common.off'));
    qualityState.setAttribute('role', 'status');
    quality.append(createEl('span', null, () => t('photo.hiRes')), qualityState);
    quality.addEventListener('click', event => {
      if (event.detail) quality.blur();
      playUi('ui_click');
      if (this._preview) this._stopPreview();
      else void this._startPreview();
    });
    const captureBtn = createEl('button', 'pm-capture-btn');
    captureBtn.type = 'button';
    captureBtn.append(createEl('span', null, () => t('photo.shoot')), createEl('kbd', null, 'ENTER'));
    captureBtn.addEventListener('pointerenter', () => playUi('ui_hover'));
    captureBtn.addEventListener('click', () => void this.requestCapture().catch(() => {}));

    const footerActions = createEl('div', 'pm-footer-actions');
    const hideBtn = this._makeGhostButton(() => t('photo.hideUi'), 'H', () => this.toggleUiHidden());
    const resetBtn = this._makeGhostButton(() => t('photo.resetCamera'), 'R', () => this.resetCamera());
    const exitBtn = this._makeGhostButton(() => t('photo.exit'), 'ESC', () => this.host.onExit?.());
    this._inHandBtn = this._makeGhostButton(() => t('photo.inHand'), 'V', () => this._takeInHand());
    footerActions.append(this._inHandBtn, hideBtn, resetBtn, exitBtn);
    footer.append(quality, captureBtn, footerActions);

    panel.append(header, tabsEl, body, footer);

    // Hints bar
    const hints = createEl('div', 'pm-hints');

    // Filmstrip
    const strip = createEl('div', 'pm-strip hidden');
    const stripLabel = createEl('div', 'pm-strip-label', () => t('photo.taken'));
    const stripList = createEl('div', 'pm-strip-list');
    strip.append(stripLabel, stripList);

    // Peek prompt when UI hidden
    const peek = createEl('div', 'pm-peek');

    // Flash & Toast
    const flash = createEl('div', 'pm-flash');
    const toast = createEl('div', 'pm-toast');

    // Lightbox
    const lightbox = createEl('div', 'pm-lightbox hidden');
    lightbox.setAttribute('role', 'dialog');
    lightbox.setAttribute('aria-modal', 'true');
    say(lightbox, () => t('photo.preview'), 'ariaLabel');
    const lbImg = createEl('img');
    say(lbImg, () => t('photo.previewAlt'), 'alt');
    const lbBar = createEl('div', 'pm-lightbox-bar');
    const lbName = createEl('span', 'pm-lightbox-name');
    const lbDownload = createEl('button', 'pm-lightbox-btn is-primary', () => t('photo.download'));
    lbDownload.type = 'button';
    lbDownload.addEventListener('click', async () => {
      const entry = this._lightboxEntry;
      if (!entry) return;
      playUi('ui_click');
      const blob = await this.director.original(entry);
      if (blob) saveAs(blob, entry.fileName);
    });
    const lbDelete = createEl('button', 'pm-lightbox-btn', () => t('photo.delete'));
    lbDelete.type = 'button';
    lbDelete.addEventListener('click', () => {
      const entry = this._lightboxEntry;
      if (!entry) return;
      playUi('ui_click');
      this._closeLightbox();
      this._dropCaptureEntry(entry);
      this.director.remove(entry);
    });
    const lbClose = createEl('button', 'pm-lightbox-btn', () => t('photo.close'));
    lbClose.type = 'button';
    lbClose.addEventListener('click', () => {
      playUi('ui_click');
      this._closeLightbox();
    });
    lbBar.append(lbName, lbDownload, lbDelete, lbClose);
    this.director = buildDirector(this, this._tabPanes.get('director'), lbBar);
    lightbox.append(lbImg, lbBar);
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) this._closeLightbox();
    });

    root.append(stage, masks, frame, panel, hints, strip, peek, flash, toast, lightbox);
    document.body.appendChild(root);
    onLanguageChange(() => {
      this._timeLabel = this.host.context?.()?.timeLabel || t('save.orbit');
      this._syncAllControls();
      this._syncPresetUi();
      this._updateInputHints();
      this._updateMeta();
      if (this.rig) this._updateReadout();
    });

    this.root = root;
    this._els = {
      stage,
      maskTop,
      maskBottom,
      maskLeft,
      maskRight,
      frame,
      gridSvg,
      focalValue,
      fovValue,
      readoutOptics,
      readoutRange,
      rangeFill,
      rangeText,
      boundaryNote,
      meta,
      presetBadge,
      quality,
      qualityState,
      captureBtn,
      strip,
      stripLabel,
      stripList,
      hints,
      peek,
      flash,
      toast,
      lightbox,
      lbImg,
      lbName,
    };
    this._updateInputHints();
    this.selectTab(this.activeTab, { sound: false });
  }

  _updateInputHints() {
    if (!this._els) return;
    if (inputDevice() === 'pad') {
      const g = (button) => padGlyph(button);
      this._els.hints.innerHTML = [
        [padGlyph(null, { stick: 'L' }), 'move'], [padGlyph(null, { stick: 'R' }), 'look'],
        [g('LT') + g('RT'), 'height'], [g('LS'), 'fast'], [g('LB') + g('RB'), 'page'],
        [g('UP') + g('DOWN'), 'choose'], [g('LEFT') + g('RIGHT'), 'adjust'], [g('X'), 'shoot'],
        [g('RS'), 'reset'], [g('VIEW'), 'grid'], [g('Y'), 'hide'], [g('B'), 'exit'],
      ].map(([keys, id]) => `<span class="kg">${keys}</span>${t(`photo.pad.${id}`)}`).join(' · ');
      this._els.peek.innerHTML = t('photo.padPeek', { key: g('Y') });
      return;
    }
    this._els.hints.innerHTML = t('photo.keyHints');
    this._els.peek.textContent = t('photo.keyPeek');
  }

  _makeGhostButton(label, keyText, onClick) {
    const btn = createEl('button', 'pm-ghost-btn');
    btn.type = 'button';
    btn.append(createEl('span', null, label), createEl('kbd', null, keyText));
    btn.addEventListener('pointerenter', () => playUi('ui_hover'));
    btn.addEventListener('click', () => {
      playUi('ui_click');
      onClick();
    });
    return btn;
  }

  _createControlRow(def) {
    const row = createEl('div', 'pm-row');
    row.dataset.setting = def.key;

    if (def.kind === 'toggle') {
      row.classList.add('pm-toggle-row');
      const label = createEl('span', 'pm-row-label', () => def.label);
      const btn = createEl('button', 'pm-toggle-btn');
      btn.type = 'button';
      btn.addEventListener('pointerenter', () => playUi('ui_hover'));
      btn.addEventListener('click', () => {
        playUi('ui_click');
        this.setSettings({ [def.key]: !this.settings[def.key] });
      });
      row.append(label, btn);
      this._controls.set(def.key, { def, row, toggleBtn: btn });
      return row;
    }

    const head = createEl('div', 'pm-row-head');
    const label = createEl('span', 'pm-row-label', () => def.label);
    const valueEl = createEl('span', 'pm-row-value');
    head.append(label, valueEl);
    row.appendChild(head);

    if (def.kind === 'segment') {
      const segs = createEl('div', 'pm-segments');
      const buttons = def.options.map((opt) => {
        const btn = createEl('button', 'pm-seg-btn', () => def.options.find(o => o.value === opt.value).label);
        btn.type = 'button';
        btn.addEventListener('pointerenter', () => playUi('ui_hover'));
        btn.addEventListener('click', () => {
          playUi('ui_click');
          this.setSettings({ [def.key]: opt.value });
        });
        segs.appendChild(btn);
        return { value: opt.value, btn };
      });
      row.appendChild(segs);
      this._controls.set(def.key, { def, row, valueEl, segButtons: buttons });
      return row;
    }

    const wrap = createEl('div', 'pm-slider-wrap');
    const track = createEl('div', 'pm-slider-track');
    const fill = createEl('div', 'pm-slider-fill');
    track.appendChild(fill);
    const input = createEl('input', 'pm-slider');
    input.type = 'range';
    input.min = String(def.range[0]);
    input.max = String(def.range[1]);
    input.step = String(def.step);
    say(input, () => def.label, 'ariaLabel');
    input.addEventListener('input', () => {
      this.setSettings({ [def.key]: Number(input.value) });
    });
    row.addEventListener('dblclick', () => {
      if (input.disabled) return;
      const resetVal = this._defaultFor(def.key);
      this.setSettings({ [def.key]: resetVal });
      playUi('ui_click');
      valueEl.classList.add('is-flash');
      setTimeout(() => valueEl.classList.remove('is-flash'), 360);
    });
    wrap.append(track, input);
    row.appendChild(wrap);

    let noteEl = null;
    if (def.key === 'time') {
      noteEl = createEl('div', 'pm-row-note hidden', t('photo.timeOnSurface'));
      row.appendChild(noteEl);
    }

    this._controls.set(def.key, { def, row, valueEl, input, fill, noteEl });
    return row;
  }

  _bindEvents() {
    window.addEventListener('keydown', (event) => this._onKeyDown(event), true);
    window.addEventListener('keyup', (event) => this._onKeyUp(event), true);
    window.addEventListener('blur', () => {
      for (const k in this._keys) delete this._keys[k];
      this._pointers.clear();
      this._els?.stage.classList.remove('is-dragging');
    });
    window.addEventListener('resize', () => {
      if (this.active) this._updateLayout();
    });

    const stage = this._els.stage;
    stage.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });
    stage.addEventListener('pointerdown', (e) => {
      if (!this.active || this._lightboxOpen) return;
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch { /* noop */ }
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.classList.add('is-dragging');
    });
    stage.addEventListener('pointermove', (e) => {
      if (!this.active || !this._pointers.has(e.pointerId)) return;
      const cur = this._pointers.get(e.pointerId);
      const dx = e.clientX - cur.x;
      const dy = e.clientY - cur.y;
      if (dx || dy) this.rig.look(dx, dy, window.innerHeight);
      cur.x = e.clientX;
      cur.y = e.clientY;
    });
    const endPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size === 0) stage.classList.remove('is-dragging');
    };
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', endPointer);
    stage.addEventListener('lostpointercapture', (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size === 0) stage.classList.remove('is-dragging');
    });

    stage.addEventListener('wheel', (e) => {
      if (!this.active || this._lightboxOpen) return;
      e.preventDefault();
      e.stopPropagation();
      this.rig.zoomBy(Math.pow(2, e.deltaY * 0.0015));
      this.settings.fov = this.rig.fov;
      this._syncControl('fov');
      this._updateReadout();
    }, { passive: false });
  }

  _onKeyDown(event) {
    if (!this.active) return;
    event.stopImmediatePropagation();

    if (this._lightboxOpen) {
      if (event.code === 'Escape' && !event.repeat) {
        event.preventDefault();
        this._closeLightbox();
      }
      return;
    }

    const activeEl = document.activeElement;
    if (activeEl?.matches('textarea,select') && this.root.contains(activeEl)) {
      if (event.code === 'Escape') activeEl.blur();
      return;
    }
    const isRange = activeEl instanceof HTMLInputElement && activeEl.type === 'range' && this.root.contains(activeEl);
    const isButton = activeEl instanceof HTMLButtonElement && this.root.contains(activeEl);

    if (isRange && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
      return;
    }
    if (isButton && (event.code === 'Enter' || event.code === 'Space')) {
      return;
    }

    if (event.code === 'Escape' && !event.repeat) {
      event.preventDefault();
      this.host.onExit?.();
      return;
    }
    if (event.code === 'KeyH' && !event.repeat) {
      event.preventDefault();
      this.toggleUiHidden();
      return;
    }
    if (event.code === 'KeyV' && !event.repeat) {
      event.preventDefault();
      this._takeInHand();
      return;
    }
    if (event.code === 'KeyG' && !event.repeat) {
      event.preventDefault();
      this.cycleGrid();
      return;
    }
    if (event.code === 'KeyR' && !event.repeat) {
      event.preventDefault();
      this.resetCamera();
      return;
    }
    if ((event.code === 'Enter' || event.code === 'KeyF') && !event.repeat) {
      event.preventDefault();
      void this.requestCapture().catch(() => {});
      return;
    }
    if (!event.repeat && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(event.code)) {
      event.preventDefault();
      const idx = Number(event.code.slice(5)) - 1;
      if (TABS[idx]) {
        playUi('ui_click');
        this.selectTab(TABS[idx].id);
      }
      return;
    }
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
      event.preventDefault();
      this.setSettings({ fov: this.rig.fov + 3 });
      return;
    }
    if (event.code === 'Equal' || event.code === 'NumpadAdd') {
      event.preventDefault();
      this.setSettings({ fov: this.rig.fov - 3 });
      return;
    }

    if (
      event.code === 'Tab'
      || event.code === 'Space'
      || event.code === 'AltLeft'
      || event.code === 'AltRight'
      || [
        'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
        'ShiftLeft', 'ShiftRight', 'KeyZ', 'KeyC',
      ].includes(event.code)
    ) {
      event.preventDefault();
    }
    this._keys[event.code] = true;
  }

  _onKeyUp(event) {
    if (!this.active) return;
    event.stopImmediatePropagation();
    delete this._keys[event.code];
  }

  /** Down on the ground again, to take pictures as one walks (src/field-camera.js). */
  _takeInHand() { if (this.host.inHand?.()) { playUi('ui_click'); this.host.takeInHand(); } }

  open(snapshot = {}) {
    this._inHandBtn.hidden = !this.host.inHand?.();
    this.director.reset();
    this.director.load();
    this._entryFov = clamp(Number(snapshot.fov) || 62, FOV_MIN, FOV_MAX);
    const grade = snapshot.grade || {};
    this._gradeBase = {
      contrast: clamp(Number(grade.contrast) || 0, 0, 0.8),
      vignette: clamp(Number(grade.vignette) || 0, 0, 1.2),
      grain: clamp(Number(grade.grain) || 0, 0, 0.12),
      aberration: clamp(Number(grade.aberration) || 0, 0, 0.008),
    };
    this.rig.begin({
      position: snapshot.position,
      quaternion: snapshot.quaternion,
      up: snapshot.up,
      center: snapshot.center,
      radius: snapshot.radius,
      fov: this._entryFov,
      speed: snapshot.speed,
    });

    this._resetSettingsToDefaults();
    const initialRollDeg = (this.rig.roll * 180) / Math.PI;
    this.settings.roll = Math.abs(initialRollDeg) < 0.25 ? 0 : clamp(initialRollDeg, -45, 45);
    this._timeLabel = this.host.context?.()?.timeLabel || t('save.orbit');

    for (const k in this._keys) delete this._keys[k];
    this._debugInput = { forward: 0, right: 0, up: 0, boost: false, fine: false, rollDir: 0 };
    this._pointers.clear();
    this._boundaryUntil = 0;

    this.active = true;
    this.uiHidden = false;
    this.root.classList.remove('ui-hidden');
    openPanel(this.root, { kind: 'photo' });
    this._els.peek.classList.remove('is-visible');
    this._refreshVisibility();
    this.selectTab('lens', { sound: false });
    this._syncAllControls();
    this._updateLayout();
    this._updateReadout();
    this._updateMeta();
  }

  close() {
    this._stopPreview();
    this.armed = false;
    this.active = false;
    for (const k in this._keys) delete this._keys[k];
    this._debugInput = { forward: 0, right: 0, up: 0, boost: false, fine: false, rollDir: 0 };
    this._pointers.clear();
    this._els.stage.classList.remove('is-dragging');
    this._closeLightbox();
    if (this._pendingCapture) {
      clearTimeout(this._pendingCapture.timer);
      this._pendingCapture.reject(new Error('Photo mode closed before capture completed'));
      this._pendingCapture = null;
    }
    this._captureBusy = false;
    this._els.captureBtn.disabled = false;
    clearTimeout(this._toastTimer);
    clearTimeout(this._peekTimer);
    this._els.toast.classList.remove('is-visible');
    this._els.peek.classList.remove('is-visible');
    closePanel(this.root, { kind: 'photo' });
  }

  selectTab(tabId, { sound = false } = {}) {
    if (!this._tabButtons.has(tabId)) return;
    const order = [...this._tabButtons.keys()], by = Math.sign(order.indexOf(tabId) - order.indexOf(this.activeTab));
    this.activeTab = tabId;
    for (const [id, btn] of this._tabButtons) {
      const on = id === tabId;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    for (const [id, pane] of this._tabPanes) {
      pane.classList.toggle('hidden', id !== tabId);
    }
    if (by) turnPage(this._tabPanes.get(tabId), { by });
    if (sound) playUi('ui_click');
  }

  toggleUiHidden(force = null) {
    this.uiHidden = force == null ? !this.uiHidden : Boolean(force);
    this.root.classList.toggle('ui-hidden', this.uiHidden);
    clearTimeout(this._peekTimer);
    if (this.uiHidden) {
      this._els.peek.classList.add('is-visible');
      this._peekTimer = setTimeout(() => {
        this._els.peek.classList.remove('is-visible');
      }, 1800);
    } else {
      this._els.peek.classList.remove('is-visible');
    }
  }

  cycleGrid() {
    const idx = GRID_OPTIONS.findIndex((o) => o.key === this.settings.grid);
    const next = GRID_OPTIONS[(idx + 1) % GRID_OPTIONS.length];
    this.setSettings({ grid: next.key });
  }

  resetCamera() {
    this.director.reset();
    this.setSettings({ showShip: this.host.hasShip?.() ?? true });
    this.rig.reset();
    this.settings.fov = this.rig.fov;
    const rollDeg = (this.rig.roll * 180) / Math.PI;
    this.settings.roll = Math.abs(rollDeg) < 0.25 ? 0 : clamp(rollDeg, -45, 45);
    this._syncControl('fov');
    this._syncControl('roll');
    this._updateReadout();
  }

  applyPreset(presetId) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    for (const key of PRESET_KEYS) {
      this.settings[key] = key in preset.values ? preset.values[key] : this._defaultFor(key);
      this._syncControl(key);
    }
    this.preset = preset.id;
    this._syncPresetUi();
  }

  setSettings(patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    if (typeof patch.preset === 'string') {
      this.applyPreset(patch.preset);
    }
    let presetTouched = false;
    let layoutDirty = false;

    for (const [key, rawVal] of Object.entries(patch)) {
      if (key === 'preset') continue;
      const def = DEF_BY_KEY.get(key);
      if (!def) continue;

      if (key === 'aspect') {
        this.settings.aspect = normalizeAspect(rawVal);
        layoutDirty = true;
      } else if (key === 'grid') {
        this.settings.grid = GRID_OPTIONS.some((o) => o.key === rawVal) ? rawVal : 'none';
        layoutDirty = true;
      } else if (key === 'showPlayer' || key === 'showShip' || key === 'stamp') {
        this.settings[key] = Boolean(rawVal);
      } else if (key === 'speed') {
        this.settings.speed = Number(rawVal) || 1;
      } else if (def.kind === 'range') {
        const val = clamp(Number(rawVal) || 0, def.range[0], def.range[1]);
        this.settings[key] = val;
        if (key === 'fov') this.rig.setFov(val);
        else if (key === 'roll') this.rig.setRoll(val);
        else if (key === 'time' && this.host.timeAvailable?.()) {
          this._timeLabel = this.host.setTimeFraction?.(val) || this._timeLabel;
          this._updateMeta();
        }
      }

      if (PRESET_KEYS.includes(key)) presetTouched = true;
      this._syncControl(key);
    }

    if (presetTouched) {
      this.preset = this._detectPreset();
      this._syncPresetUi();
    }
    if (layoutDirty) this._updateLayout();
    this._updateReadout();
  }

  _detectPreset() {
    for (const preset of PRESETS) {
      const match = PRESET_KEYS.every((k) => {
        const target = k in preset.values ? preset.values[k] : this._defaultFor(k);
        return Math.abs((this.settings[k] ?? 0) - target) < 0.005;
      });
      if (match) return preset.id;
    }
    return 'custom';
  }

  _syncPresetUi() {
    const current = PRESETS.find((p) => p.id === this.preset);
    this._els.presetBadge.textContent = current ? current.label : t('photo.custom');
    for (const [id, btn] of this._presetBtns) {
      btn.classList.toggle('is-active', id === this.preset);
    }
  }

  _refreshVisibility() {
    const hasPlayer = Boolean(this.host.hasPlayer?.());
    const hasShip = Boolean(this.host.hasShip?.());
    this._controls.get('showPlayer')?.row.classList.toggle('hidden', !hasPlayer);
    this._controls.get('showShip')?.row.classList.toggle('hidden', !hasShip);

    const timeCtrl = this._controls.get('time');
    if (timeCtrl) {
      const avail = Boolean(this.host.timeAvailable?.());
      timeCtrl.row.classList.toggle('is-disabled', !avail);
      timeCtrl.input.disabled = !avail;
      if (timeCtrl.noteEl) {
        timeCtrl.noteEl.textContent = avail ? '' : (this.host.timeDisabledReason?.() || t('photo.timeOnSurface'));
        timeCtrl.noteEl.classList.toggle('hidden', avail);
      }
    }
  }

  _syncAllControls() {
    for (const def of SETTING_DEFS) this._syncControl(def.key);
    this._syncPresetUi();
  }

  _syncControl(key) {
    const ctrl = this._controls.get(key);
    if (!ctrl) return;
    const { def } = ctrl;
    const val = this.settings[key];

    if (def.kind === 'toggle') {
      ctrl.toggleBtn.classList.toggle('is-on', Boolean(val));
      ctrl.toggleBtn.textContent = val ? t('photo.on') : t('photo.off');
      return;
    }

    if (ctrl.valueEl) {
      if (key === 'time' && !this.host.timeAvailable?.()) {
        ctrl.valueEl.textContent = t('photo.unavailableValue');
      } else {
        ctrl.valueEl.textContent = def.format(val, { timeLabel: this._timeLabel });
      }
    }

    if (def.kind === 'segment') {
      for (const item of ctrl.segButtons) {
        const active = typeof val === 'number'
          ? Math.abs(item.value - val) < 0.01
          : item.value === val;
        item.btn.classList.toggle('is-active', active);
      }
      return;
    }

    if (ctrl.input) {
      ctrl.input.value = String(val);
      const [min, max] = def.range;
      const span = Math.max(1e-6, max - min);
      if (min < 0 && max > 0) {
        const zeroPct = ((0 - min) / span) * 100;
        const valPct = ((clamp(val, min, max) - min) / span) * 100;
        ctrl.fill.style.left = `${Math.min(zeroPct, valPct)}%`;
        ctrl.fill.style.width = `${Math.abs(valPct - zeroPct)}%`;
      } else {
        ctrl.fill.style.left = '0%';
        ctrl.fill.style.width = `${((clamp(val, min, max) - min) / span) * 100}%`;
      }
    }
  }

  _updateMeta() {
    const ctx = this.host.context?.() || {};
    const parts = [ctx.system, ctx.body, this._timeLabel || ctx.timeLabel].filter(Boolean);
    this._els.meta.textContent = parts.join(' · ') || t('photo.record');
  }

  _updateLayout() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ratio = aspectRatioValue(this.settings.aspect);
    const rect = cropRect(vw, vh, ratio);

    const { maskTop, maskBottom, maskLeft, maskRight, frame, gridSvg } = this._els;
    maskTop.style.cssText = `top:0;left:0;width:${vw}px;height:${rect.y}px;`;
    maskBottom.style.cssText = `top:${rect.y + rect.h}px;left:0;width:${vw}px;height:${Math.max(0, vh - rect.y - rect.h)}px;`;
    maskLeft.style.cssText = `top:${rect.y}px;left:0;width:${rect.x}px;height:${rect.h}px;`;
    maskRight.style.cssText = `top:${rect.y}px;left:${rect.x + rect.w}px;width:${Math.max(0, vw - rect.x - rect.w)}px;height:${rect.h}px;`;

    frame.style.left = `${rect.x}px`;
    frame.style.top = `${rect.y}px`;
    frame.style.width = `${rect.w}px`;
    frame.style.height = `${rect.h}px`;

    buildGridSvg(gridSvg, this.settings.grid);
  }

  _updateReadout() {
    const focal = Math.round(focalLengthFromFov(this.rig.fov));
    const fov = Math.round(this.rig.fov);
    const rollDeg = Math.round((this.rig.roll * 180) / Math.PI);
    const ev = this.settings.exposure;
    const dist = this.rig.distance;
    const radius = this.rig.radius;
    const ratio = radius > 0 ? clamp(dist / radius, 0, 1) : 0;

    this._els.focalValue.textContent = `${focal} mm`;
    this._els.fovValue.textContent = t('photo.fov', { n: fov });
    this._els.readoutOptics.textContent = t('photo.optics', { ev: `${ev >= 0 ? '+' : ''}${ev.toFixed(1)}`, roll: `${rollDeg > 0 ? '+' : ''}${rollDeg}` });
    this._els.rangeFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    this._els.rangeText.textContent = `${Math.round(dist)} / ${Math.round(radius)} m`;
    this._els.readoutRange.classList.toggle('is-near-limit', ratio >= 0.85);
    this._els.boundaryNote.classList.toggle('is-visible', performance.now() < this._boundaryUntil);
  }

  debugInput(patch = {}) {
    Object.assign(this._debugInput, patch);
  }

  update(dt) {
    if (!this.active) return null;
    const k = this._keys;
    const dbg = this._debugInput;
    const forward = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0) + (dbg.forward || 0);
    const right = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0) + (dbg.right || 0);
    const up = (k.KeyE || k.Space ? 1 : 0) - (k.KeyQ ? 1 : 0) + (dbg.up || 0);
    const boost = Boolean(k.ShiftLeft || k.ShiftRight || dbg.boost);
    const fine = Boolean(k.AltLeft || k.AltRight || dbg.fine);
    const rollDir = (k.KeyZ ? 1 : 0) - (k.KeyC ? 1 : 0) + (dbg.rollDir || 0);

    const step = clamp(Number(dt) || 0, 0, 0.1);
    if (rollDir !== 0 && step > 0) {
      this.rig.nudgeRoll(rollDir * 30 * step);
      this.settings.roll = clamp((this.rig.targetRoll * 180) / Math.PI, -45, 45);
      this._syncControl('roll');
    }

    const pad = performance.now() - this._pad.at < 200 ? this._pad : null;
    const res = this.rig.update(step, {
      forward: clamp(forward + (pad?.forward || 0), -1, 1),
      right: clamp(right + (pad?.right || 0), -1, 1),
      up: clamp(up + (pad?.up || 0), -1, 1),
      boost: boost || Boolean(pad?.boost),
      fine,
      speedMul: this.settings.speed,
    });

    if (res.clamped) {
      this._boundaryUntil = performance.now() + 900;
    }
    this._updateReadout();
    return res;
  }

  exposureScale() {
    return Math.pow(2, Number(this.settings.exposure) || 0);
  }

  applyGrade(uniforms) {
    if (!uniforms) return;
    if (uniforms.uContrast) uniforms.uContrast.value = this.settings.contrast;
    if (uniforms.uVignette) uniforms.uVignette.value = this.settings.vignette;
    if (uniforms.uGrain) uniforms.uGrain.value = this.settings.grain;
    if (uniforms.uAberration) uniforms.uAberration.value = this.settings.aberration;
    if (uniforms.uPhotoTemperature) uniforms.uPhotoTemperature.value = this.settings.temperature;
    if (uniforms.uPhotoTint) uniforms.uPhotoTint.value = this.settings.tint;
    if (uniforms.uPhotoSaturation) uniforms.uPhotoSaturation.value = this.settings.saturation;
    if (uniforms.uPhotoMono) uniforms.uPhotoMono.value = this.settings.mono;
    if (uniforms.uPhotoFade) uniforms.uPhotoFade.value = this.settings.fade;
  }

  restoreGrade(uniforms) {
    if (!uniforms) return;
    if (uniforms.uContrast) uniforms.uContrast.value = this._gradeBase.contrast;
    if (uniforms.uVignette) uniforms.uVignette.value = this._gradeBase.vignette;
    if (uniforms.uGrain) uniforms.uGrain.value = this._gradeBase.grain;
    if (uniforms.uAberration) uniforms.uAberration.value = this._gradeBase.aberration;
    if (uniforms.uPhotoTemperature) uniforms.uPhotoTemperature.value = 0;
    if (uniforms.uPhotoTint) uniforms.uPhotoTint.value = 0;
    if (uniforms.uPhotoSaturation) uniforms.uPhotoSaturation.value = 0;
    if (uniforms.uPhotoMono) uniforms.uPhotoMono.value = 0;
    if (uniforms.uPhotoFade) uniforms.uPhotoFade.value = 0;
  }

  get preparingGpu() {
    return !!this._preview?.controller?.compiling;
  }

  get previewing() {
    return !!this._preview?.controller?.fields;
  }

  get holdingPreview() {
    return !!(this._preview && this._pendingCapture);
  }

  async _startPreview() {
    const preview = this._preview = { abort: new AbortController() };
    this._els.quality.setAttribute('aria-pressed', 'true');
    say(this._els.qualityState, () => t('photo.raising'));
    // Make the state visible before even a cached module can change GPU resources.
    await new Promise(requestAnimationFrame);
    if (this._preview !== preview) return;
    try {
      const { PhotoPreview } = await lazyModule(import.meta.resolve('./photo-preview.js'), { signal: preview.abort.signal });
      if (this._preview !== preview) return;
      preview.controller = new PhotoPreview(this.host.preview());
      await preview.controller.prepare();
    } catch (error) {
      if (this._preview === preview) this._stopPreview(error);
    }
  }

  _stopPreview(error = null) {
    const preview = this._preview;
    if (!preview) return;
    this._preview = null;
    preview.abort?.abort();
    preview.cover?.remove();
    preview.controller?.close();
    this._els.quality.setAttribute('aria-pressed', 'false');
    say(this._els.qualityState, () => t('common.off'));
    if (this._pendingCapture) {
      clearTimeout(this._pendingCapture.timer);
      this._pendingCapture.reject(error || new Error('Preview cancelled'));
      this._pendingCapture = null;
    }
    if (error) this._showToast(error.message || t('photo.cannotRaise'));
  }

  _drawPreview(canvas) {
    const preview = this._preview;
    const p = preview.controller;
    if (!p?.prepared) return false;
    const now = performance.now();
    if (!p.fields) {
      if (!p.context.available()) return false;
      // WebGPU only guarantees the old canvas contents during this draw.
      // Keep that view over the live canvas while fields are repopulated.
      const cover = preview.cover = createEl('canvas', 'pm-quality-cover');
      cover.width = canvas.width;
      cover.height = canvas.height;
      cover.getContext('2d').drawImage(canvas, 0, 0);
      this.root.prepend(cover);
      preview.started = now;
      p.start();
      return false;
    }
    p.draw(now, this.settings);
    if (preview.cover && (p.ready || (!p.compiling && now - preview.started > 3500))) {
      preview.cover.remove();
      preview.cover = null;
    }
    if (p.ready) preview.shown = true;
    const label = this._pendingCapture && !p.ready ? t('photo.settling')
      : !preview.shown ? t('photo.raising') : p.profile.label + (p.reductions ? t('photo.reduced') : t('photo.isOn'));
    if (this._els.qualityState.textContent !== label) this._els.qualityState.textContent = label;
    return p.ready;
  }

  // It goes into the album. Whether it is to be a file as well is for the player to say, there.
  requestCapture({ download = false, clean = false } = {}) {
    if (!this.active) return Promise.reject(new Error('Photo mode is not active'));
    // The encoder can still be writing a PNG after the draw is consumed.
    // Rapid repeat requests should all see the same finished frame.
    if (this._captureBusy) return this._capturePromise;

    this._captureBusy = true;
    this._els.captureBtn.disabled = true;

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    this._capturePromise = promise;
    const release = () => {
      if (this._capturePromise !== promise) return;
      this._capturePromise = null;
      this._captureBusy = false;
      this._els.captureBtn.disabled = false;
    };
    promise.then(release, release);

    const timer = setTimeout(() => {
      if (this._pendingCapture?.promise !== promise) return;
      this._pendingCapture = null;
      this._showToast(t('photo.notReady'));
      rejectFn(new Error('Scene not ready'));
    }, this._preview ? 120000 : 14000);

    this._pendingCapture = {
      download: Boolean(download), clean,
      resolve: resolveFn,
      reject: rejectFn,
      timer,
      promise,
    };
    return promise;
  }

  afterDraw(canvas) {
    if (!this.active) return;
    if (this._preview) {
      try {
        if (!this._drawPreview(canvas)) return;
      } catch (error) {
        this._stopPreview(error);
        return;
      }
    }
    if (this._pendingCapture && this.host.ready?.() !== false) this._finishCapture(canvas);
  }

  _finishCapture(canvas) {
    const pending = this._pendingCapture;
    if (!pending) return;
    this._pendingCapture = null;
    clearTimeout(pending.timer);

    const fail = (message) => {
      this._showToast(t('photo.failed'));
      pending.reject(new Error(message));
    };

    if (!canvas || !canvas.width || !canvas.height) {
      fail('Capture canvas is empty');
      return;
    }

    const rect = cropRect(canvas.width, canvas.height, aspectRatioValue(this.settings.aspect));
    const out = document.createElement('canvas');
    out.width = rect.w;
    out.height = rect.h;
    const ctx = out.getContext('2d');
    if (!ctx) {
      fail('2D capture context unavailable');
      return;
    }
    ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);

    const meta = {
      stamp: !pending.clean && this.settings.stamp,
      view: this.host.share?.(true),
      context: this.host.context?.() || {},
      fov: this.rig.fov,
      ev: this.settings.exposure,
    };
    const fileName = photoFileName(meta.context, new Date());

    // What is in it is told from where the lens stands now, before anything moves.
    const half = Math.tan((meta.fov * Math.PI) / 360) * (rect.h / canvas.height);
    const seen = this.host.seen?.([half * (rect.w / rect.h), half]) ?? [];

    const fontReady = document.fonts?.ready
      ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 120))])
      : Promise.resolve();

    fontReady.then(() => {
      if (meta.stamp) this._drawStamp(ctx, rect.w, rect.h, meta);
      out.toBlob((blob) => {
        if (!blob) {
          fail('Failed to encode PNG');
          return;
        }
        this._triggerShutterFeedback();
        const entry = { url: URL.createObjectURL(blob), fileName, width: rect.w, height: rect.h, blob, view: meta.view };
        this.totalCaptured += 1;
        this._addCaptureEntry(entry);
        this.host.keep?.({ canvas: out, blob, fileName, view: meta.view, seen }).then(({ id, kept: stored, items, gain, sent = [] }) => {
          entry.id = id;
          this._showToast([
            ...sent.map((title) => t('camera.sent', { title })),
            ...items.filter(({ fresh }) => fresh).map(({ kind }) => subjectName(kind)),
            gain ? t('camera.gain', { n: gain }) : '', t(stored ? 'photo.saved' : 'camera.full'),
          ].filter(Boolean).join(' · '));
        }, () => this._showToast(t('photo.failed')));
        if (pending.download) saveAs(blob, fileName);

        pending.resolve({ blob, width: rect.w, height: rect.h, fileName });
      }, 'image/png');
    }).catch((err) => fail(err?.message || 'Capture failed'));
  }

  _drawStamp(ctx, _w, h, meta) {
    const cs = getComputedStyle(document.documentElement);
    const colors = [
      cs.getPropertyValue('--brand-1').trim() || '#d8492f',
      cs.getPropertyValue('--brand-2').trim() || '#e8902f',
      cs.getPropertyValue('--brand-3').trim() || '#ecd9a4',
      cs.getPropertyValue('--brand-4').trim() || '#5f93ab',
    ];
    const margin = Math.round(h * 0.035);
    const barW = Math.max(24, Math.round(h * 0.06));
    const barH = Math.max(2, Math.round(h * 0.0075));
    const titleSize = Math.max(12, Math.round(h * 0.022));
    const metaSize = Math.max(10, Math.round(h * 0.015));
    const opticSize = Math.max(9, Math.round(h * 0.013));

    const ctxMeta = meta.context || {};
    const infoLine = [ctxMeta.system, ctxMeta.body, ctxMeta.timeLabel].filter(Boolean).join(' · ');
    const focal = Math.round(focalLengthFromFov(meta.fov));
    const opticLine = `${focal} mm · EV ${meta.ev >= 0 ? '+' : ''}${Number(meta.ev).toFixed(1)}`;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = Math.max(2, Math.round(h * 0.008));
    ctx.shadowOffsetY = 1;

    let y = h - margin;
    ctx.font = `500 ${opticSize}px "Barlow Semi Condensed", Barlow, "Microsoft YaHei UI", sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.fillText(opticLine, margin, y);

    if (infoLine) {
      y -= Math.round(opticSize * 1.45);
      ctx.font = `500 ${metaSize}px Barlow, "Microsoft YaHei UI", "PingFang SC", sans-serif`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.fillText(infoLine, margin, y);
    }

    y -= Math.round(metaSize * 1.55);
    ctx.font = `600 ${titleSize}px Barlow, system-ui, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('DEEP SPACE', margin, y);

    const barY = y - titleSize - Math.round(barH * 1.25);
    const segW = barW / 4;
    colors.forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.fillRect(margin + idx * segW, barY, Math.ceil(segW), barH);
    });
    ctx.restore();
  }

  _triggerShutterFeedback() {
    playUi('shutter');
    const flash = this._els.flash;
    flash.classList.remove('is-firing');
    void flash.offsetWidth;
    flash.classList.add('is-firing');
  }

  _showToast(message) {
    clearTimeout(this._toastTimer);
    this._els.toast.textContent = message;
    this._els.toast.classList.add('is-visible');
    this._toastTimer = setTimeout(() => {
      this._els.toast.classList.remove('is-visible');
    }, 2400);
  }

  _addCaptureEntry(entry) {
    this.captures.push(entry);
    while (this.captures.length > 6) {
      const removed = this.captures.shift();
      if (removed?.url) URL.revokeObjectURL(removed.url);
    }
    this._renderStrip();
  }

  _dropCaptureEntry(entry) {
    this.captures = this.captures.filter((other) => other !== entry);
    URL.revokeObjectURL(entry.url);
    this._renderStrip();
  }

  _renderStrip() {
    const { strip, stripLabel, stripList } = this._els;
    strip.classList.toggle('hidden', this.captures.length === 0);
    say(stripLabel, () => t('photo.album', { n: this.captures.length }));
    stripList.replaceChildren();
    for (const entry of this.captures) {
      const btn = createEl('button', 'pm-thumb');
      btn.type = 'button';
      btn.setAttribute('aria-label', entry.fileName);
      const img = createEl('img');
      img.src = entry.url;
      img.alt = entry.fileName;
      btn.appendChild(img);
      btn.addEventListener('click', () => {
        playUi('ui_click');
        this._openLightbox(entry);
      });
      stripList.appendChild(btn);
    }
  }

  _openLightbox(entry) {
    this._lightboxEntry = entry;
    this._lightboxOpen = true;
    this._els.lbImg.src = entry.url;
    // (what is kept in memory of older ones is small)
    if (!entry.blob) {
      void this.director.original(entry).then((blob) => {
        if (!blob) return;
        entry.blob = blob;
        URL.revokeObjectURL(entry.url);
        entry.url = URL.createObjectURL(blob);
        if (this._lightboxEntry === entry) this._els.lbImg.src = entry.url;
        this._renderStrip();
      });
    }
    this._els.lbName.textContent = `${entry.fileName} (${entry.width}×${entry.height})`;
    openPanel(this._els.lightbox, { kind: 'print' });
  }

  _closeLightbox() {
    if (!this._lightboxOpen) return;
    this._lightboxOpen = false;
    this._lightboxEntry = null;
    closePanel(this._els.lightbox, { kind: 'print' });
  }

  debugState() {
    return {
      active: this.active,
      preview: this._preview ? {
        label: this._preview.controller?.profile.label,
        preparingGpu: this.preparingGpu,
        waiting: this._preview.controller?.waiting,
        ready: !!this._preview.controller?.ready,
        frames: this._preview.controller?.frames ?? 0,
        reductions: this._preview.controller?.reductions ?? 0,
      } : null,
      preset: this.preset,
      settings: { ...this.settings },
      distance: this.rig.distance,
      radius: this.rig.radius,
      fov: this.rig.fov,
      uiHidden: this.uiHidden,
      captures: this.captures.length,
      totalCaptured: this.totalCaptured,
      lightboxOpen: this._lightboxOpen,
    };
  }
}
