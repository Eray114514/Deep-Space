import { GraphicsComparison } from './graphics-comparison.js';
import {
  QUALITY_PROFILES, DETAIL_GROUPS, SWITCHES, aboveAdvice, defaultAdaptation, graphicsRestartNeeded,
  sanitizeGraphicsSettings, needsGraphicsRebuild,
} from './graphics-settings.js';
import { gamePrefs } from './game-prefs.js';
import { SAVES_ENABLED } from './game-save.js';
import { ACTIONS, BINDABLE, actionText as keyActionLabel, keyLabel, rebind } from './input-remap.js';
import { BUTTONS, PAD_ACTIONS, PAD_PRESETS, actionLabel, familyName, buttonLabel, defaultPadLayout, padLayout, presetOf, rebindPad } from './pad-bindings.js';
import { inputDevice, onInputDevice, padFamily, padGlyph } from './key-glyphs.js';
import { padReadout, setPadCapture } from './gamepad.js';
import { LANGUAGES, onLanguageChange, t } from './i18n/index.js';
import { turnPage } from './panel-motion.js';

// The settings page. Graphics keep their own draft (a change there may need
// a pipeline rebuild); player preferences preview live while the page is
// open and fall back to the saved values on Esc.

const tiers = Object.keys(QUALITY_PROFILES);
const tierNames = () => tiers.map(id => QUALITY_PROFILES[id].label);
const tabs = ['game', 'display', 'world', 'flora', 'light', 'audio', 'controls'];
const GRAPHICS_TABS = new Set(['display', 'world', 'flora', 'light']);
const sections = {
  game: [
    ['settings.section.gameplay', 'game.language', 'game.hints', 'game.cameraShake', 'game.dimLightning', 'game.giantExit', 'game.asks', ...(SAVES_ENABLED ? ['game.autosave'] : [])],
    ['settings.section.picture', 'display.fullscreen', 'display.fov', 'display.brightness', 'display.hudOpacity'],
  ],
  display: [
    ['settings.section.quality', 'quality', 'adaptive', 'target'],
    ['settings.section.upscaling', 'method', 'fsr', 'sharpness'],
  ],
  world: [
    ['settings.section.surface', 'terrain', 'rocks'],
    ['settings.section.atmosphere', 'clouds', 'bloom'],
  ],
  flora: [
    ['settings.section.trees', 'trees', 'treeReach', 'lod'],
    ['settings.section.groundCover', 'grass', 'shrubs', 'reach'],
  ],
  light: [
    ['settings.section.sunlight', 'shadows', 'shadowRange', 'ao'],
    ['settings.section.screenSpace', 'lighting', 'reflections'],
  ],
  audio: [
    ['settings.section.volume', 'audio.master', 'audio.music', 'audio.sfx', 'audio.radio', 'audio.ui'],
    ['settings.section.behaviour', 'audio.muteUnfocused'],
  ],
  controls: [],
};
// Controls lead with the device in the player's hands.
const MOUSE_SECTIONS = [
  ['settings.section.mouse', 'controls.sensitivity', 'controls.rawMouse', 'controls.invertFlightY', 'controls.invertWalkY'],
  ...ACTIONS.map(([group, rows]) => ['settings.keys.' + group, ...rows.map((code) => 'bind.' + code)]),
];
const PAD_SECTIONS = [
  ['settings.section.gamepad', 'controls.padPreset', 'controls.gamepadLook', 'controls.padSteer', 'controls.padFlightStickX', 'controls.padAimScale', 'controls.padAimAssist',
    'controls.padDeadzone', 'controls.padSprint', 'controls.padInteractReload', 'controls.vibration'],
  ...Object.keys(PAD_ACTIONS).map((context) => ['settings.padKeys.' + context,
    ...PAD_ACTIONS[context].map(([action]) => 'padbind.' + context + '.' + action)]),
];
function controlSections() {
  return inputDevice() === 'pad' ? [...PAD_SECTIONS, ...MOUSE_SECTIONS] : [...MOUSE_SECTIONS, ...PAD_SECTIONS];
}

const help = {
  quality: ['canopy', 3],
  adaptive: ['sky', 3],
  target: ['sky', 2],
  method: ['canopy', 2],
  fsr: ['sky', 3],
  sharpness: ['ridge', 1],
  terrain: ['ridge', 3],
  rocks: ['ridge', 2],
  trees: ['canopy', 3],
  treeReach: ['canopy', 3],
  grass: ['grass', 2],
  shrubs: ['grove', 2],
  reach: ['grass', 2],
  lod: ['grove', 3],
  shadows: ['grove', 3],
  shadowRange: ['canopy', 3],
  ao: ['grove', 2],
  lighting: ['grove', 3],
  reflections: ['marsh', 3],
  clouds: ['sky', 3],
  bloom: ['marsh', 1],
};
// [label, scene, cost, description]
const helpFor = (key) => [t('settings.' + key + '.label'), ...help[key], t('settings.' + key + '.desc')];

const onOff = { values: [false, true], get labels() { return [t('common.off'), t('common.on')]; } };
const percent = (v) => v + '%';
const offAtZero = (v) => (v ? v + '%' : t('common.off'));
const volume = { min: 0, max: 100, step: 5, format: percent };
// Player preferences: [label, kind, spec, description, tip].
const PREFS = {
  'game.language': ['cycle', { values: ['auto', ...LANGUAGES.map(l => l.code)], get labels() { return [t('settings.language.auto'), ...LANGUAGES.map(l => l.name)]; } }],
  'game.hints': ['cycle', { values: ['auto', 'always', 'off'], get labels() { return [t('settings.hints.auto'), t('settings.hints.always'), t('common.off')]; } }],
  'game.cameraShake': ['cycle', onOff],
  'game.dimLightning': ['cycle', onOff],
  'game.giantExit': ['cycle', onOff],
  'game.asks': ['cycle', onOff],
  'game.autosave': ['cycle', onOff],
  'display.fullscreen': ['cycle', onOff],
  'display.fov': ['slider', { min: -8, max: 16, step: 1, format: v => 62 + v + '°' }, true],
  'display.brightness': ['slider', { min: -10, max: 10, step: 1, format: v => (v > 0 ? '+' : '') + v }, true],
  'display.hudOpacity': ['slider', { min: 40, max: 100, step: 5, format: percent }],
  'audio.master': ['slider', volume],
  'audio.music': ['slider', volume],
  'audio.sfx': ['slider', volume],
  'audio.radio': ['slider', volume],
  'audio.ui': ['slider', volume],
  'audio.muteUnfocused': ['cycle', onOff],
  'controls.sensitivity': ['slider', { min: 25, max: 300, step: 5, format: percent }, true],
  'controls.rawMouse': ['cycle', onOff],
  'controls.invertFlightY': ['cycle', onOff],
  'controls.invertWalkY': ['cycle', onOff],
  'controls.gamepadLook': ['slider', { min: 25, max: 300, step: 5, format: percent }, true],
  'controls.padSteer': ['slider', { min: 25, max: 300, step: 5, format: percent }, true],
  'controls.padAimScale': ['slider', { min: 25, max: 100, step: 5, format: percent }, true],
  'controls.padDeadzone': ['slider', { min: 4, max: 30, step: 1, format: percent }, true],
  'controls.padSprint': ['cycle', { values: ['toggle', 'hold'], get labels() { return [t('settings.sprint.toggle'), t('settings.sprint.hold')]; } }],
  'controls.vibration': ['slider', { min: 0, max: 100, step: 10, format: offAtZero }, true],
  'controls.padPreset': ['cycle', { values: Object.keys(PAD_PRESETS), get labels() { return Object.values(PAD_PRESETS).map(p => p.label); } }],
  'controls.padFlightStickX': ['cycle', { values: ['roll', 'strafe'], get labels() { return [t('settings.stickX.roll'), t('settings.stickX.strafe')]; } }],
  'controls.padAimAssist': ['slider', { min: 0, max: 100, step: 10, format: offAtZero }, true],
  'controls.padInteractReload': ['cycle', onOff],
};
// [label, kind, spec, description, tip]
const prefFor = (key) => {
  const [kind, spec, tip] = PREFS[key];
  return [t('settings.' + key + '.label'), kind, spec, t('settings.' + key + '.desc'), tip && t('settings.' + key + '.tip')];
};
const ACTION_CODES = ACTIONS.flatMap(([, rows]) => rows);
const actionText = (code) => keyActionLabel(code);
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const setPath = (obj, path, value) => {
  const keys = path.split('.');
  keys.slice(0, -1).reduce((o, k) => o[k], obj)[keys.at(-1)] = value;
};
const isPref = (key) => key in PREFS;
const isBind = (key) => key.startsWith('bind.');
const isPadBind = (key) => key.startsWith('padbind.');
const padKey = (key) => key.split('.').slice(1);
const PREF_GROUPS = { game: ['game', 'display'], audio: ['audio'], controls: ['controls'] };

const wrap = (index, length) => (index + length) % length;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class GraphicsMenu {
  constructor(panel, sound, apply, close) {
    this.panel = panel;
    this.sound = sound;
    this.comparison = new GraphicsComparison(panel, sound);
    this.apply = apply;
    this.close = close;
    this.list = panel.querySelector('.gfx-list');
    this.note = panel.querySelector('#graphics-settings-note');
    this.warning = panel.querySelector('.gfx-over');
    this.submit = panel.querySelector('#graphics-settings-apply');
    this.guide = panel.querySelector('.gfx-guide');
    this.capturing = null;
    this.padCapturing = null;
    panel.querySelector('#graphics-settings-close').onclick = () => this.cancel();
    panel.querySelector('#graphics-settings-default').onclick = () => this.reset();
    this.submit.onclick = () => this.save();
    for (const button of panel.querySelectorAll('[data-tab]')) {
      button.onclick = () => this.selectTab(button.dataset.tab);
    }
    panel.addEventListener('pointermove', e => {
      if (!e.movementX && !e.movementY) return;
      const row = e.target.closest('[data-setting]');
      if (row && this.current !== row) this.highlight(row);
    });
    panel.addEventListener('pointerdown', e => {
      if ((this.capturing || this.padCapturing) && !e.target.closest('.gfx-row.capturing')) this.endCapture();
    });
    // The controller in hand changes how the controls page is ordered and
    // what its controller rows say.
    const repaintControls = () => {
      if (!this.isOpen || this.tab !== 'controls') return;
      this.updatePadStatus();
      this.refresh();
    };
    window.addEventListener('pad-connection', repaintControls);
    onInputDevice(repaintControls);
    this.list.addEventListener('focusin', e => this.highlight(e.target.closest('[data-setting]')));
    onLanguageChange(() => {
      if (!this.isOpen) return;
      const key = this.current?.dataset.setting;
      this.selectTab(this.tab, false);
      this.focusRow(this.list.querySelector(`[data-setting="${key}"]`));
    });
  }

  // `known`: the advice comes from the graphics card and is no mere guess.
  // `renderScale` gives the render scale of a draft on this screen, 0..1.
  configure(settings, recommended, known = true, renderScale = null) {
    this.renderScale = renderScale;
    this.saved = sanitizeGraphicsSettings(settings);
    this.recommended = recommended;
    this.known = known;
  }

  // Reopening returns to the page the player last used this session.
  open(tab = this.tab || 'game') {
    this.draft = structuredClone(this.saved);
    this.prefsSaved = structuredClone(gamePrefs.get());
    this.prefs = structuredClone(this.prefsSaved);
    this.capturing = null;
    this.selectTab(tab, false);
    turnPage(this.list);
  }

  get isOpen() { return !this.panel.classList.contains('hidden'); }

  get base() {
    return this.draft.quality === 'auto' ? this.recommended : this.draft.quality;
  }

  // What the automatic scale comes to, which nothing changes while playing.
  autoScale() {
    const { draft: d } = this, scale = d.adaptive === 'off' && this.renderScale?.({ ...d, fsr: 'auto' });
    return scale ? t('settings.fsr.autoAt', { percent: Math.round(scale * 100) }) : t('settings.fsr.auto');
  }

  choices(key) {
    if (key === 'controls.padPreset') {
      const current = presetOf(this.prefs.controls.padBindings);
      const values = Object.keys(PAD_PRESETS);
      return current === 'custom' ? [values, PREFS[key][1].labels, values[0], t('common.custom')] : [values, PREFS[key][1].labels, current];
    }
    if (isPref(key)) {
      const { values, labels } = PREFS[key][1];
      return [values, labels, getPath(this.prefs, key)];
    }
    const d = this.draft;
    const custom = Object.keys(d.overrides).length > 0;
    switch (key) {
      case 'quality':
        return [['auto', ...tiers], [t('settings.quality.auto'), ...tierNames()], d.quality, custom ? t('settings.quality.custom', { tier: QUALITY_PROFILES[this.base].label }) : null];
      case 'adaptive':
        return [['off', 'resolution', 'full'], [t('common.off'), t('settings.adaptive.resolution'), t('settings.adaptive.full')], d.adaptive];
      case 'target':
        return [[0, 30, 45, 60], [t('settings.target.preset'), '30 FPS', '45 FPS', '60 FPS'], d.target];
      case 'method':
        return [['off', 'auto'], ['SMAA', 'FSR 3.1'], d.fsr === 'off' ? 'off' : 'auto'];
      case 'fsr':
        return [['auto', 'native', 'quality', 'balanced', 'performance'],
          [this.autoScale(), t('settings.fsr.native'), t('settings.fsr.quality'), t('settings.fsr.balanced'), t('settings.fsr.performance')], d.fsr === 'off' ? 'auto' : d.fsr];
      default:
        if (SWITCHES.includes(key)) return [[false, true], [t('common.off'), t('common.on')], d.overrides[key] ?? this.base !== 'performance'];
        return [tiers, [['lighting', 'reflections'].includes(key) ? t('common.off') : t('level.low'), t('level.medium'), t('level.high'), t('quality.ultra')], d.overrides[key] ?? this.base];
    }
  }

  // Preferences apply at once (and revert on cancel), so the player hears a
  // volume or sees a field of view while choosing it.
  changePref(key, value) {
    setPath(this.prefs, key, value);
    this.prefs = gamePrefs.set(this.prefs, { persist: false });
    this.prefs = structuredClone(this.prefs);
    if (key.startsWith('audio.') && key !== 'audio.muteUnfocused') this.sound('ui_hover');
    this.refresh();
  }

  change(key, value) {
    if (key === 'controls.padPreset') {
      const preset = PAD_PRESETS[value];
      this.prefs.controls.padBindings = { ...preset.bindings };
      this.prefs.controls.padInteractReload = preset.interactReload;
      this.prefs = structuredClone(gamePrefs.set(this.prefs, { persist: false }));
      this.refresh();
      return;
    }
    if (isPref(key)) return this.changePref(key, value);
    const d = this.draft;
    if (key === 'quality') {
      d.quality = value;
      d.overrides = {};
      d.adaptive = defaultAdaptation();
    } else if (key === 'method' || key === 'fsr') {
      d.fsr = value;
      if (value !== 'auto' && d.adaptive === 'resolution') d.adaptive = 'off';
    } else if (key === 'adaptive') {
      d.adaptive = value;
      if (value === 'resolution') d.fsr = 'auto';
    } else if (DETAIL_GROUPS.includes(key) || SWITCHES.includes(key)) {
      d.overrides[key] = value;
      if (value === (SWITCHES.includes(key) ? this.base !== 'performance' : this.base)) delete d.overrides[key];
    } else {
      d[key] = value;
    }
    this.draft = sanitizeGraphicsSettings(d);
    this.refresh();
  }

  sliderSpec(key) {
    return key === 'sharpness' ? { min: 0, max: 100, step: 5, format: percent } : PREFS[key][1];
  }

  sliderValue(key) {
    return key === 'sharpness' ? this.draft.sharpness : getPath(this.prefs, key);
  }

  step(row, direction) {
    const key = row.dataset.setting;
    if (isBind(key) || isPadBind(key)) return;
    if (row.dataset.kind === 'slider') {
      const { min, max, step } = this.sliderSpec(key);
      this.change(key, Math.max(min, Math.min(max, this.sliderValue(key) + direction * step)));
    } else {
      const [values, , current, custom] = this.choices(key);
      // The first step out of a custom preset restores its base.
      this.change(key, custom ? current : values[wrap(values.indexOf(current) + direction, values.length)]);
    }
    this.sound('ui_click');
  }

  selectTab(tab, play = true) {
    this.endCapture();
    const by = Math.sign(tabs.indexOf(tab) - tabs.indexOf(this.tab));
    this.tab = tab;
    if (play) this.sound('ui_click');
    for (const button of this.panel.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    }
    this.panel.classList.toggle('gfx-graphics-tab', GRAPHICS_TABS.has(tab));
    this.list.replaceChildren();
    if (tab === 'controls') {
      this.padStatus = document.createElement('p');
      this.padStatus.className = 'gfx-pad-status';
      this.padStatus.innerHTML = '<i></i><span></span><b class="gfx-pad-live"></b>';
      this.list.append(this.padStatus);
      this.updatePadStatus();
    }
    for (const [title, ...keys] of tab === 'controls' ? controlSections() : sections[tab]) {
      const heading = document.createElement('h3');
      heading.textContent = t(title);
      this.list.append(heading);
      for (const key of keys) {
        const kind = isBind(key) ? 'bind' : isPadBind(key) ? 'padbind'
          : (key === 'sharpness' || PREFS[key]?.[0] === 'slider') ? 'slider' : 'cycle';
        const row = document.createElement(kind === 'slider' ? 'label' : 'button');
        row.dataset.setting = key;
        row.dataset.kind = kind;
        row.className = 'gfx-row';
        row.innerHTML = '<span></span>' + (kind === 'slider'
          ? '<input type="range"><output></output>'
          : kind === 'bind' ? '<b class="gfx-bind"><kbd></kbd></b>'
            : kind === 'padbind' ? '<b class="gfx-bind"></b>'
            : '<i></i><strong></strong><i></i>');
        row.firstChild.textContent = this.label(key);
        if (kind === 'slider') {
          const input = row.querySelector('input');
          const { min, max, step } = this.sliderSpec(key);
          Object.assign(input, { min, max, step });
          input.setAttribute('aria-label', this.label(key));
          input.oninput = () => this.change(key, input.valueAsNumber);
          input.onchange = () => this.sound('ui_click');
        } else if (kind === 'bind') {
          row.type = 'button';
          row.onclick = () => this.beginCapture(row);
        } else if (kind === 'padbind') {
          row.type = 'button';
          row.onclick = () => this.beginPadCapture(row);
        } else {
          row.type = 'button';
          row.onclick = e => this.step(row, e.target === row.children[1] ? -1 : 1);
        }
        this.list.append(row);
      }
    }
    this.list.scrollTop = 0;
    this.current = this.list.querySelector('.gfx-row');
    this.refresh();
    this.focusRow(this.current);
    if (play && by) turnPage(this.list, { by });
  }

  label(key) {
    if (isBind(key)) return actionText(key.slice(5));
    if (isPadBind(key)) return actionLabel(...padKey(key));
    if (isPref(key)) return prefFor(key)[0];
    return helpFor(key)[0];
  }

  boundCode(code) {
    return this.prefs.controls.bindings[code] || code;
  }

  beginCapture(row) {
    this.endCapture();
    this.capturing = row.dataset.setting.slice(5);
    row.classList.add('capturing');
    row.querySelector('kbd').textContent = t('settings.pressKey');
    this.note.textContent = t('settings.escCancel');
    this.sound('ui_click');
  }

  updatePadStatus() {
    const el = this.padStatus;
    if (!el?.isConnected) return;
    const pads = [...(navigator.getGamepads?.() || [])].filter(p => p?.connected);
    el.classList.toggle('is-connected', pads.length > 0);
    const standard = pads.every((p) => p.mapping === 'standard');
    el.querySelector('span').textContent = pads.length
      ? t('pad.connected', { family: familyName(padFamily()) }) + ' · ' + (inputDevice() === 'pad' ? t('pad.inUse') : t('pad.pressToSwitch'))
        + (standard ? '' : ' · ' + t('pad.nonStandard'))
      : t('pad.none');
    // Live trigger readout: what the game counts as pulled, and the raw
    // value when the driver reports a released trigger as pulled.
    if (!this._padTick) {
      this._padTick = setInterval(() => {
        const live = this.padStatus?.isConnected && this.padStatus.querySelector('.gfx-pad-live');
        if (!live) { clearInterval(this._padTick); this._padTick = 0; return; }
        const r = padReadout();
        const pct = (v) => Math.round(v * 100) + '%';
        const one = (name, v, raw) => name + ' ' + pct(v) + (raw - v > 0.05 && v < 0.02 ? t('pad.rawTrigger', { raw: pct(raw) }) : '');
        const connected = [...(navigator.getGamepads?.() || [])].some((p) => p?.connected);
        const text = r.id && connected ? one('LT', r.lt, r.rawLt) + '  ·  ' + one('RT', r.rt, r.rawRt) : '';
        if (live.textContent !== text) live.textContent = text;
      }, 100);
    }
  }

  padBound(context, action) {
    return padLayout(this.prefs.controls.padBindings, context)[action];
  }

  beginPadCapture(row) {
    this.endCapture();
    const [context, action] = padKey(row.dataset.setting);
    this.padCapturing = { context, action };
    row.classList.add('capturing');
    row.querySelector('.gfx-bind').textContent = t('settings.pressButton');
    this.note.textContent = t('settings.menuCancel');
    this.sound('ui_click');
    setPadCapture(index => this.padCapture(index));
  }

  padCapture(index) {
    const button = BUTTONS[index];
    if (!this.padCapturing || button === 'HOME') return;
    if (button === 'MENU') { this.sound('ui_click'); this.endCapture(); return; }
    const { context, action } = this.padCapturing;
    const before = this.padBound(context, action);
    const { bindings, swapped } = rebindPad(this.prefs.controls.padBindings, context, action, button);
    this.prefs.controls.padBindings = bindings;
    this.endCapture();
    this.sound('ui_click');
    if (swapped && before !== button) {
      this.note.textContent = t('settings.swapped', { action: actionLabel(context, swapped), key: buttonLabel(before, padFamily()) });
    }
  }

  endCapture() {
    if (this.padCapturing) {
      this.padCapturing = null;
      setPadCapture(null);
      for (const row of this.list.querySelectorAll('.capturing')) row.classList.remove('capturing');
      this.refresh();
    }
    if (!this.capturing) return;
    this.capturing = null;
    for (const row of this.list.querySelectorAll('.capturing')) row.classList.remove('capturing');
    this.refresh();
  }

  capture(e) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Escape') { this.sound('ui_click'); this.endCapture(); return; }
    if (!BINDABLE.has(e.code)) {
      this.note.textContent = t('settings.reserved', { key: keyLabel(e.code) });
      return;
    }
    const code = this.capturing;
    const before = this.boundCode(code);
    const holder = ACTION_CODES.find(d => d !== code && this.boundCode(d) === e.code);
    this.prefs.controls.bindings = rebind(this.prefs.controls.bindings, code, e.code);
    this.capturing = null;
    this.sound('ui_click');
    this.refresh();
    if (holder && before !== e.code) {
      this.note.textContent = t('settings.swapped', { action: actionText(holder), key: keyLabel(before) });
    }
  }

  focusRow(row) {
    if (!row) return;
    this.highlight(row);
    (row.querySelector('input') || row).focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }

  highlight(row) {
    if (!row || row === this.current || row.classList.contains('unavailable')) return;
    this.current = row;
    this.sound('ui_hover');
    this.describe();
    turnPage(this.guide.querySelector('.gfx-info'), { soft: true });
  }

  describe() {
    if (!this.current) return;
    const key = this.current.dataset.setting;
    for (const row of this.list.querySelectorAll('.gfx-row')) row.classList.toggle('selected', row === this.current);
    const guide = this.guide;
    guide.scrollTop = 0;
    if (isPref(key) || isBind(key) || isPadBind(key)) {
      let title, description, tip;
      if (isPadBind(key)) {
        const [context, action] = padKey(key);
        const family = padFamily();
        const fallback = defaultPadLayout(context)[action];
        const bound = this.padBound(context, action);
        title = actionLabel(context, action);
        description = t('settings.padBindHelp.' + context, { confirm: buttonLabel('A', family) });
        tip = t('settings.defaultKey', { key: buttonLabel(fallback, family) }) + (bound !== fallback ? '\n' + t('settings.currentKey', { key: buttonLabel(bound, family) }) : '');
      } else if (isBind(key)) {
        const code = key.slice(5);
        title = actionText(code);
        description = t('settings.bindHelp');
        tip = t('settings.defaultKey', { key: keyLabel(code) }) + (this.boundCode(code) !== code ? '\n' + t('settings.currentKey', { key: keyLabel(this.boundCode(code)) }) : '');
      } else {
        [title, , , description, tip] = prefFor(key);
      }
      guide.querySelector('h3').textContent = title;
      guide.querySelector('p').textContent = description;
      guide.querySelector('.gfx-tip').textContent = tip || t('settings.previewTip');
      return;
    }
    const [label, scene, impact, description] = helpFor(key);
    const value = this.draft.overrides[key] ?? this.base;
    const previewTier = typeof value === 'boolean' ? (value ? 'ultra' : 'performance') : value;
    this.comparison.preview(guide.querySelector('figure'), scene, previewTier);
    guide.querySelector('h3').textContent = label;
    guide.querySelector('p').textContent = description;
    guide.querySelector('.gfx-impact strong').textContent = ['', t('level.low'), t('level.medium'), t('level.high')][impact];
    guide.querySelector('.gfx-impact i').style.setProperty('--level', impact);
    const tier = QUALITY_PROFILES[previewTier];
    const field = tier.gpuVegetation;
    const tips = {
      // (a full wood to four kilometres and thinning from there: DISTANT in distant-trees-wgsl.js, SCRUB in distant-scrub-wgsl.js)
      treeReach: t('settings.tips.treeReach', { dense: (field.treeReach / 1100).toFixed(1), far: Math.round(field.treeReach / 4400 * 17) }),
      reach: t('settings.tips.reach', { blades: field.grassReach, meadow: Math.round(field.grassWideReach * 2.08), shrubs: (field.shrubReach / 520 * 2.2).toFixed(1) }),
      shadowRange: t('settings.tips.shadowRange', { trees: tier.sunCascades.splits.at(-1), mountains: tier.sunCascades.terrainRange / 1000 }),
      shadows: t('settings.tips.shadows', { n: tier.sunCascades.splits.length, px: tier.sunCascades.resolution }),
      target: t('settings.tips.target'),
      quality: t('settings.tips.hardware.' + this.base),
      method: t('settings.tips.method'),
      adaptive: t('settings.tips.adaptive'),
      fsr: t('settings.tips.fsr'),
    };
    guide.querySelector('.gfx-tip').textContent = tips[key] ||
      (needsGraphicsRebuild(key) ? t('settings.tips.restart') : t('settings.tips.immediate'));
  }

  // Said and marked, never forbidden: the player may still take it.
  warn({ preset, details }) {
    const shown = GRAPHICS_TABS.has(this.tab) && (preset || details.length > 0);
    this.warning.classList.toggle('hidden', !shown);
    if (!shown) return;
    const words = { advice: QUALITY_PROFILES[this.recommended].label, tier: QUALITY_PROFILES[this.base].label, n: details.length };
    this.warning.querySelector('b').textContent = t(this.known ? 'settings.over.title' : 'settings.over.unknownTitle');
    this.warning.querySelector('span').textContent = t(preset ? 'settings.over.preset' : 'settings.over.details', words) + t('settings.over.risk');
  }

  refresh() {
    const d = this.draft;
    const above = aboveAdvice(d, this.recommended);
    this.warn(above);
    for (const row of this.list.querySelectorAll('.gfx-row')) {
      const key = row.dataset.setting;
      if (isBind(key)) {
        const code = key.slice(5);
        if (this.capturing !== code) row.querySelector('kbd').textContent = keyLabel(this.boundCode(code));
        row.toggleAttribute('data-custom', this.boundCode(code) !== code);
        continue;
      }
      if (isPadBind(key)) {
        const [context, action] = padKey(key);
        const bound = this.padBound(context, action);
        if (!row.classList.contains('capturing')) row.querySelector('.gfx-bind').innerHTML = padGlyph(bound);
        row.toggleAttribute('data-custom', bound !== defaultPadLayout(context)[action]);
        continue;
      }
      const disabled = (key === 'target' && (d.adaptive === 'off'))
        || (['fsr', 'sharpness'].includes(key) && d.fsr === 'off');
      row.classList.toggle('unavailable', disabled);
      row.toggleAttribute('data-custom', key in d.overrides);
      row.toggleAttribute('data-over', key === 'quality' ? above.preset : above.details.includes(key));
      if (row.dataset.kind === 'slider') {
        const input = row.querySelector('input');
        const value = this.sliderValue(key);
        input.value = value;
        input.disabled = disabled;
        const { min, max, format } = this.sliderSpec(key);
        row.style.setProperty('--fill', ((value - min) / (max - min) * 100) + '%');
        row.querySelector('output').textContent = format(value);
      } else {
        const [values, labels, value, custom] = this.choices(key);
        row.disabled = disabled;
        row.querySelector('strong').textContent = disabled ? '—' : custom || labels[values.indexOf(value)];
      }
    }
    this.describe();
    const graphicsChanged = !same(this.saved, d);
    const prefsChanged = !same(this.prefsSaved, this.prefs);
    this.restart = graphicsChanged && graphicsRestartNeeded(this.saved, d, this.recommended);
    this.submit.disabled = !graphicsChanged && !prefsChanged;
    this.submit.querySelector('span').textContent = this.restart ? t('settings.applyRestart') : t('settings.apply');
    const custom = Object.keys(d.overrides).length;
    this.panel.querySelector('.gfx-summary').textContent = GRAPHICS_TABS.has(this.tab)
      ? (custom ? t('common.custom') : d.quality === 'auto' ? t('settings.quality.auto') : t('settings.preset')) + '   /   ' + QUALITY_PROFILES[this.base].label
      : '';
    this.panel.querySelector('#graphics-settings-default span').textContent =
      GRAPHICS_TABS.has(this.tab) ? t('settings.restoreQuality') : t('settings.restorePage');
    this.note.textContent = this.submit.disabled ? t('settings.footerKeys') : this.restart ? t('settings.willRestart') : t('settings.noRestart');
  }

  cancel() {
    this.sound('ui_click');
    this.endCapture();
    if (this.prefsSaved && !same(this.prefsSaved, gamePrefs.get())) gamePrefs.set(this.prefsSaved, { persist: false });
    this.close();
  }

  reset() {
    this.sound('ui_click');
    this.endCapture();
    if (GRAPHICS_TABS.has(this.tab)) {
      this.draft = sanitizeGraphicsSettings();
    } else {
      const defaults = gamePrefs.defaults();
      for (const group of PREF_GROUPS[this.tab]) this.prefs[group] = structuredClone(defaults[group]);
      this.prefs = structuredClone(gamePrefs.set(this.prefs, { persist: false }));
    }
    this.refresh();
    this.focusRow(this.list.querySelector('.gfx-row'));
  }

  save() {
    if (this.submit.disabled) return;
    this.sound('ui_click');
    this.endCapture();
    try {
      gamePrefs.set(this.prefs);
      if (!same(this.saved, this.draft)) this.apply(this.draft);
    } catch (error) {
      this.note.textContent = t('settings.saveFailed');
      console.error(error);
      return;
    }
    this.prefsSaved = structuredClone(this.prefs);
    this.saved = this.draft;
    if (this.restart) document.getElementById('graphics-restart-mask').classList.remove('hidden');
    else this.close();
  }

  key(e) {
    if (this.capturing) return this.capture(e);
    if (this.padCapturing) {
      e.preventDefault();
      if (e.code === 'Escape' && !e.repeat) { this.sound('ui_click'); this.endCapture(); }
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (this.comparison.dialog.open) return this.comparison.key(e);
    if (e.code === 'KeyV' && !e.repeat && GRAPHICS_TABS.has(this.tab)) {
      e.preventDefault();
      this.comparison.open();
      return;
    }
    const rows = [...this.list.querySelectorAll('.gfx-row:not(.unavailable)')];
    const row = e.target.closest?.('[data-setting]');
    if (e.key === 'Tab') {
      const controls = [...this.panel.querySelectorAll('button:enabled,input:enabled')].filter(el => el.getClientRects().length);
      controls[wrap(controls.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1), controls.length)].focus();
    } else if (e.key === 'Escape') this.cancel();
    else if (e.code === 'KeyF' && !e.repeat) this.save();
    else if (e.code === 'KeyR' && !e.repeat) this.reset();
    else if (e.code === 'KeyQ' || e.code === 'KeyE') {
      this.selectTab(tabs[wrap(tabs.indexOf(this.tab) + (e.code === 'KeyE' ? 1 : -1), tabs.length)]);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      this.focusRow(rows[wrap(rows.indexOf(this.current) + (e.key === 'ArrowDown' ? 1 : -1), rows.length)]);
    } else if (row && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      this.focusRow(this.current);
      this.step(this.current, e.key === 'ArrowLeft' ? -1 : 1);
    } else return;
    e.preventDefault();
  }
}
