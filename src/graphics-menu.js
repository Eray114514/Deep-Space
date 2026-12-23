import { GraphicsComparison } from './graphics-comparison.js';
import {
  QUALITY_PROFILES, DETAIL_GROUPS, SWITCHES, defaultAdaptation, graphicsRestartNeeded,
  sanitizeGraphicsSettings, needsGraphicsRebuild,
} from './graphics-settings.js';
import { gamePrefs } from './game-prefs.js';
import { SAVES_ENABLED } from './game-save.js';
import { ACTIONS, BINDABLE, keyLabel, rebind } from './input-remap.js';
import { BUTTONS, CONTEXT_NAMES, FAMILY_NAMES, PAD_ACTIONS, PAD_PRESETS, actionLabel, buttonLabel, defaultPadLayout, padLayout, presetOf, rebindPad } from './pad-bindings.js';
import { inputDevice, onInputDevice, padFamily, padGlyph } from './key-glyphs.js';
import { padReadout, setPadCapture } from './gamepad.js';

// The settings page. Graphics keep their own draft (a change there may need
// a pipeline rebuild); player preferences preview live while the page is
// open and fall back to the saved values on Esc.

const tiers = Object.keys(QUALITY_PROFILES);
const tierNames = tiers.map(id => QUALITY_PROFILES[id].label);
const tabs = ['game', 'display', 'world', 'flora', 'light', 'audio', 'controls'];
const GRAPHICS_TABS = new Set(['display', 'world', 'flora', 'light']);
const sections = {
  game: [
    ['游戏性', 'game.hints', 'game.cameraShake', 'game.dimLightning', 'game.giantExit', ...(SAVES_ENABLED ? ['game.autosave'] : [])],
    ['画面', 'display.fullscreen', 'display.fov', 'display.brightness', 'display.hudOpacity'],
  ],
  display: [
    ['画质方案', 'quality', 'adaptive', 'target'],
    ['抗锯齿与超分辨率', 'method', 'fsr', 'sharpness'],
  ],
  world: [
    ['地表', 'terrain', 'rocks'],
    ['大气与镜头', 'clouds', 'bloom'],
  ],
  flora: [
    ['林木', 'trees', 'treeReach', 'lod'],
    ['地被', 'grass', 'shrubs', 'reach'],
  ],
  light: [
    ['日光', 'shadows', 'shadowRange', 'ao'],
    ['屏幕空间', 'lighting', 'reflections'],
  ],
  audio: [
    ['音量', 'audio.master', 'audio.music', 'audio.sfx', 'audio.radio', 'audio.ui'],
    ['行为', 'audio.muteUnfocused'],
  ],
  controls: [],
};
// Controls lead with the device in the player's hands.
const MOUSE_SECTIONS = [
  ['鼠标', 'controls.sensitivity', 'controls.invertFlightY', 'controls.invertWalkY'],
  ...ACTIONS.map(([title, rows]) => ['按键 · ' + title, ...rows.map(([code]) => 'bind.' + code)]),
];
const PAD_SECTIONS = [
  ['手柄', 'controls.padPreset', 'controls.gamepadLook', 'controls.padSteer', 'controls.padFlightStickX', 'controls.padAimScale', 'controls.padAimAssist',
    'controls.padDeadzone', 'controls.padSprint', 'controls.padInteractReload', 'controls.vibration'],
  ...Object.keys(PAD_ACTIONS).map((context) => ['手柄 · ' + CONTEXT_NAMES[context],
    ...PAD_ACTIONS[context].map(([action]) => 'padbind.' + context + '.' + action)]),
];
function controlSections() {
  return inputDevice() === 'pad' ? [...PAD_SECTIONS, ...MOUSE_SECTIONS] : [...MOUSE_SECTIONS, ...PAD_SECTIONS];
}

const help = {
  quality: ['画质预设', 'canopy', 3, '自动推荐会根据图形设备选择起始画质。单独调整地形、植被或光照后，当前方案会标为自定义。'],
  adaptive: ['自适应画质', 'sky', 3, '持续低于目标帧率时，全自动可降低云、阴影、光照和植被细节。关闭后保持所选画质。'],
  target: ['目标帧率', 'sky', 2, '自适应画质尝试维持的帧率。目标越高，负载较重时越容易降低画质。此项不会限制最高帧率。'],
  method: ['抗锯齿技术', 'canopy', 2, 'FSR 3.1 利用前几帧的画面重建细节。SMAA 只处理当前帧的边缘，适合对运动残影敏感的玩家。'],
  fsr: ['FSR 模式', 'sky', 3, '原生抗锯齿保留完整分辨率。质量、均衡和性能模式分别以约 67%、59% 和 50% 的宽高渲染，再重建至屏幕分辨率。'],
  sharpness: ['FSR 锐化', 'ridge', 1, '增强重建后画面的边缘反差。若树梢或岩石边缘出现亮边，可适当调低。设为 0 关闭锐化。'],
  terrain: ['地形细节', 'ridge', 3, '提高远处地形的网格精度，让下降途中的山脊和海岸轮廓更连贯。近处地面保留完整精度。'],
  rocks: ['岩石绘制距离', 'ridge', 2, '控制山坡与滩岸上岩块的可见范围。较远的距离让低空飞行时的岩群更早出现。'],
  trees: ['树木密度', 'canopy', 3, '改变森林内的树木数量和树冠覆盖程度。提高密度会增加穿越密林时的渲染负担。'],
  treeReach: ['树木绘制距离', 'canopy', 3, '控制远景树林的覆盖范围。提高后可以更早看见远处的树冠，低飞时也要准备更大范围的树林。'],
  grass: ['草地密度', 'grass', 2, '改变草丛的覆盖程度，贴地行走时差异最明显。'],
  shrubs: ['灌木密度', 'grove', 2, '改变林缘和低地灌丛的丰度，保留草甸与乔木的密度。'],
  reach: ['地被绘制距离', 'grass', 2, '调整近景草叶、远景草甸和灌丛的可见距离。'],
  lod: ['植被模型细节', 'grove', 3, '让远处的树冠和草叶更久地保留精细形态，不改变植被覆盖范围。'],
  shadows: ['日光阴影质量', 'grove', 3, '调整阴影分辨率和级联层数。较高档位能保留更细的枝叶与岩壁投影。'],
  shadowRange: ['日光阴影距离', 'canopy', 3, '延长树影和山影的覆盖距离。若近处阴影变软，可同时提高阴影质量。'],
  ao: ['环境光遮蔽', 'grove', 2, '加深岩缝、墙角及物体与地面的接触阴影，使近距离的形体更清晰。'],
  lighting: ['间接光照', 'grove', 3, '利用画面内的光线估算漫反射补光。提高采样质量能改善林下和舱内的暗部层次。'],
  reflections: ['屏幕空间反射', 'sky', 3, '提高光线追踪步数，改善光滑表面的反射细节。屏幕之外的景物仍由环境贴图提供。'],
  clouds: ['体积云质量', 'sky', 3, '提高云层的采样精度与渲染分辨率，改善云缘和云塔的层次。云量和天气分布保持不变。'],
  bloom: ['泛光', 'sky', 1, '让恒星、舷灯和引擎等明亮区域的光线柔和地向周围扩散。'],
};

const onOff = { values: [false, true], labels: ['关闭', '开启'] };
const percent = (v) => v + '%';
const volume = { min: 0, max: 100, step: 5, format: percent };
// Player preferences: [label, kind, spec, description, tip].
const PREFS = {
  'game.hints': ['操作提示', 'cycle', { values: ['auto', 'always', 'off'], labels: ['前三次启动', '始终显示', '关闭'] },
    '整套控制图例只在前三次启动时出现。登船、开舱门这类交互提示始终显示。'],
  'game.cameraShake': ['驾驶舱震动', 'cycle', onOff,
    '加力推进和穿越大气时驾驶舱视角的抖动。关闭后画面保持平稳。'],
  'game.dimLightning': ['减弱闪电', 'cycle', onOff,
    '降低雷暴时云层、船身与地面的闪光亮度，保留雷声。'],
  'game.giantExit': ['巨行星出口指引', 'cycle', onOff,
    '在巨行星内部标出最近的出云方向。指引随视角转动，不改变飞船航向。'],
  'game.autosave': ['自动存档', 'cycle', onOff,
    '着陆、起飞、跃迁到达和返回主菜单时记录航行进度。主菜单的“继续航行”从最近的存档开始。'],
  'display.fullscreen': ['全屏', 'cycle', onOff,
    '开始游戏时进入全屏。全屏中短按 Esc 打开菜单，长按 Esc 退出全屏。'],
  'display.fov': ['视野', 'slider', { min: -8, max: 16, step: 1, format: v => 62 + v + '°' },
    '驾驶舱、外视角与步行时的基础视野。加力、巡航等速度效果在此基础上叠加。', '默认 62°'],
  'display.brightness': ['亮度', 'slider', { min: -10, max: 10, step: 1, format: v => (v > 0 ? '+' : '') + v },
    '整体画面的曝光补偿。夜面与深空过暗时可以适当调高。', '默认 0'],
  'display.hudOpacity': ['界面不透明度', 'slider', { min: 40, max: 100, step: 5, format: percent },
    '降低飞行与地表界面的不透明度，让画面更开阔。菜单与星图不受影响。'],
  'audio.master': ['主音量', 'slider', volume, '所有声音的总音量。'],
  'audio.music': ['音乐', 'slider', volume, '场景配乐的音量。'],
  'audio.sfx': ['音效', 'slider', volume, '引擎、武器、环境与脚步声的音量。'],
  'audio.radio': ['舰载电台', 'slider', volume, '舰载电台播放的音量。'],
  'audio.ui': ['界面音效', 'slider', volume, '菜单选择与确认的提示音。'],
  'audio.muteUnfocused': ['后台静音', 'cycle', onOff, '切换到其他窗口或标签页时静音，回来后恢复。'],
  'controls.sensitivity': ['鼠标灵敏度', 'slider', { min: 25, max: 300, step: 5, format: percent },
    '飞行转向、驾驶舱自由视角与步行视角共用此灵敏度。', '默认 100%'],
  'controls.invertFlightY': ['飞行反转 Y 轴', 'cycle', onOff, '开启后，鼠标前推时机头上仰，与飞行摇杆一致。'],
  'controls.invertWalkY': ['步行反转 Y 轴', 'cycle', onOff, '开启后，鼠标前推时视角向上。'],
  'controls.gamepadLook': ['视角灵敏度', 'slider', { min: 25, max: 300, step: 5, format: percent },
    '右摇杆转动步行视角、驾驶舱自由视角与拍照镜头的速度。摇杆推到底并保持时，水平转向会逐渐加快。', '默认 100%'],
  'controls.padSteer': ['飞行转向灵敏度', 'slider', { min: 25, max: 300, step: 5, format: percent },
    '右摇杆偏转多少，飞船就以多快的角速度俯仰和偏航；松开即停止转动。调高后不必推到底也能全速转向。', '默认 100%'],
  'controls.padAimScale': ['瞄准灵敏度', 'slider', { min: 25, max: 100, step: 5, format: percent },
    '步行时按住瞄准，视角转动速度降为此比例，便于精确瞄准。', '默认 60%'],
  'controls.padDeadzone': ['摇杆死区', 'slider', { min: 4, max: 30, step: 1, format: percent },
    '忽略摇杆中心附近的微小偏移。旧手柄出现视角或飞船自行漂移时调高；调低能让轻推更灵敏。', '默认 10%'],
  'controls.padSprint': ['奔跑方式', 'cycle', { values: ['toggle', 'hold'], labels: ['按一下', '按住'] },
    '按一下：按下左摇杆开始奔跑，停下时自动结束。按住：只在按住时奔跑。'],
  'controls.vibration': ['手柄震动', 'slider', { min: 0, max: 100, step: 10, format: v => (v ? v + '%' : '关闭') },
    '开火、脉冲冲刺、着陆与跃迁时的震动强度。', '默认 80%'],
  'controls.padPreset': ['按键预设', 'cycle', { values: Object.keys(PAD_PRESETS), labels: Object.values(PAD_PRESETS).map(p => p.label) },
    'A 交互 · Y 跳跃：A 永远是确认，也是“按 F 交互”的那个键；Y 跳跃，驾驶时 Y 脉冲冲刺。\nA 跳跃 · X 交互：习惯 A 跳跃的布局，X 交互，没有可交互对象时 X 换弹；驾驶时 A 脉冲冲刺、Y 交互。\n切换预设会替换下方全部自定义手柄按键。'],
  'controls.padFlightStickX': ['驾驶左摇杆左右', 'cycle', { values: ['roll', 'strafe'], labels: ['滚转', '平移'] },
    '驾驶时左摇杆上下控制升降，左右可选滚转或横向平移。油门在右扳机，左扳机刹车和倒车。'],
  'controls.padAimAssist': ['瞄准辅助', 'slider', { min: 0, max: 100, step: 10, format: v => (v ? v + '%' : '关闭') },
    '步行时准星靠近敌方机器人会放慢转动，举枪瞄准的瞬间会向最近的目标靠拢。只对手柄生效。', '默认 60%'],
  'controls.padInteractReload': ['交互键兼换弹', 'cycle', onOff,
    '步行时附近没有可交互对象，按交互键就换弹。选择“A 跳跃 · X 交互”预设时自动开启。'],
};
const ACTION_LABELS = Object.fromEntries(ACTIONS.flatMap(([, rows]) => rows));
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
  }

  configure(settings, recommended, webgpu) {
    this.saved = sanitizeGraphicsSettings(settings);
    this.recommended = recommended;
    this.webgpu = webgpu;
    this.copy = webgpu ? help : {
      ...help,
      reach: ['草地绘制距离', 'grass', 2, '调整地表草丛的可见范围。'],
      shadows: ['日光阴影质量', 'grove', 3, '提高日光阴影贴图的精度。'],
    };
  }

  // Reopening returns to the page the player last used this session.
  open(tab = this.tab || 'game') {
    this.draft = structuredClone(this.saved);
    this.prefsSaved = structuredClone(gamePrefs.get());
    this.prefs = structuredClone(this.prefsSaved);
    this.capturing = null;
    this.selectTab(tab, false);
  }

  get isOpen() { return !this.panel.classList.contains('hidden'); }

  get base() {
    return this.draft.quality === 'auto' ? this.recommended : this.draft.quality;
  }

  choices(key) {
    if (key === 'controls.padPreset') {
      const current = presetOf(this.prefs.controls.padBindings);
      const values = Object.keys(PAD_PRESETS);
      return current === 'custom' ? [values, PREFS[key][2].labels, values[0], '自定义'] : [values, PREFS[key][2].labels, current];
    }
    if (isPref(key)) {
      const { values, labels } = PREFS[key][2];
      return [values, labels, getPath(this.prefs, key)];
    }
    const d = this.draft;
    const custom = Object.keys(d.overrides).length > 0;
    switch (key) {
      case 'quality':
        return [['auto', ...tiers], ['自动推荐', ...tierNames], d.quality, custom ? '自定义 · ' + QUALITY_PROFILES[this.base].label : null];
      case 'adaptive':
        return this.webgpu
          ? [['off', 'resolution', 'full'], ['关闭', '仅分辨率', '全自动'], d.adaptive]
          : [['off', 'full'], ['关闭', '全自动'], d.adaptive === 'resolution' ? 'off' : d.adaptive];
      case 'target':
        return [[0, 30, 45, 60], ['跟随预设', '30 FPS', '45 FPS', '60 FPS'], d.target];
      case 'method':
        return [['off', 'auto'], ['SMAA', 'FSR 3.1'], d.fsr === 'off' ? 'off' : 'auto'];
      case 'fsr':
        return [['auto', 'native', 'quality', 'balanced', 'performance'],
          ['自动', '原生抗锯齿', '质量', '均衡', '性能'], d.fsr === 'off' ? 'auto' : d.fsr];
      default:
        if (SWITCHES.includes(key)) return [[false, true], ['关闭', '开启'], d.overrides[key] ?? this.base !== 'performance'];
        return [tiers, [['lighting', 'reflections'].includes(key) ? '关闭' : '低', '中', '高', '极致'], d.overrides[key] ?? this.base];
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
      d.adaptive = defaultAdaptation(value, this.webgpu ? d.fsr : 'off');
    } else if (key === 'method' || key === 'fsr') {
      d.fsr = value;
      if (value !== 'auto' && d.adaptive === 'resolution') d.adaptive = 'off';
      if (value === 'auto' && d.adaptive === 'off') d.adaptive = 'resolution';
    } else if (key === 'adaptive') {
      d.adaptive = value;
      if (value === 'resolution') d.fsr = 'auto';
      if (value === 'off' && d.fsr === 'auto' && this.webgpu) d.fsr = 'native';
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
    return key === 'sharpness' ? { min: 0, max: 100, step: 5, format: percent } : PREFS[key][2];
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
    this.tab = tab;
    if (play) this.sound('ui_click');
    for (const button of this.panel.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    }
    this.panel.classList.toggle('gfx-graphics-tab', GRAPHICS_TABS.has(tab));
    this.list.replaceChildren();
    let index = 0;
    if (tab === 'controls') {
      this.padStatus = document.createElement('p');
      this.padStatus.className = 'gfx-pad-status';
      this.padStatus.innerHTML = '<i></i><span></span><b class="gfx-pad-live"></b>';
      this.list.append(this.padStatus);
      this.updatePadStatus();
    }
    for (const [title, ...keys] of tab === 'controls' ? controlSections() : sections[tab]) {
      const shown = keys.filter(key => this.webgpu || !['fsr', 'method', 'sharpness', 'lighting', 'reflections', 'lod', 'treeReach', 'shrubs'].includes(key));
      if (!shown.length) continue;
      const heading = document.createElement('h3');
      heading.textContent = title;
      this.list.append(heading);
      for (const key of shown) {
        const kind = isBind(key) ? 'bind' : isPadBind(key) ? 'padbind'
          : (key === 'sharpness' || PREFS[key]?.[1] === 'slider') ? 'slider' : 'cycle';
        const row = document.createElement(kind === 'slider' ? 'label' : 'button');
        row.dataset.setting = key;
        row.dataset.kind = kind;
        row.className = 'gfx-row';
        row.style.animationDelay = Math.min(index++, 14) * 14 + 'ms';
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
  }

  label(key) {
    if (isBind(key)) return ACTION_LABELS[key.slice(5)];
    if (isPadBind(key)) return actionLabel(...padKey(key));
    if (isPref(key)) return PREFS[key][0];
    return this.copy[key][0];
  }

  boundCode(code) {
    return this.prefs.controls.bindings[code] || code;
  }

  beginCapture(row) {
    this.endCapture();
    this.capturing = row.dataset.setting.slice(5);
    row.classList.add('capturing');
    row.querySelector('kbd').textContent = '按下新按键';
    this.note.textContent = 'Esc 取消';
    this.sound('ui_click');
  }

  updatePadStatus() {
    const el = this.padStatus;
    if (!el?.isConnected) return;
    const pads = [...(navigator.getGamepads?.() || [])].filter(p => p?.connected);
    el.classList.toggle('is-connected', pads.length > 0);
    const standard = pads.every((p) => p.mapping === 'standard');
    el.querySelector('span').textContent = pads.length
      ? '手柄已连接 · ' + FAMILY_NAMES[padFamily()] + (inputDevice() === 'pad' ? ' · 正在使用' : ' · 按任意按键切换')
        + (standard ? '' : ' · 浏览器未识别为标准布局，按键可能错位')
      : '未检测到手柄 · 连接后按任意按键';
    // Live trigger readout: what the game counts as pulled, and the raw
    // value when the driver reports a released trigger as pulled.
    if (!this._padTick) {
      this._padTick = setInterval(() => {
        const live = this.padStatus?.isConnected && this.padStatus.querySelector('.gfx-pad-live');
        if (!live) { clearInterval(this._padTick); this._padTick = 0; return; }
        const r = padReadout();
        const pct = (v) => Math.round(v * 100) + '%';
        const one = (name, v, raw) => name + ' ' + pct(v) + (raw - v > 0.05 && v < 0.02 ? '（原始 ' + pct(raw) + '，已校准为松开）' : '');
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
    row.querySelector('.gfx-bind').textContent = '按下手柄按键';
    this.note.textContent = '菜单键或 Esc 取消';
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
      this.note.textContent = `已与「${actionLabel(context, swapped)}」互换为 ${buttonLabel(before, padFamily())}`;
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
      this.note.textContent = keyLabel(e.code) + ' 保留给菜单，不能绑定';
      return;
    }
    const code = this.capturing;
    const before = this.boundCode(code);
    const holder = Object.keys(ACTION_LABELS).find(d => d !== code && this.boundCode(d) === e.code);
    this.prefs.controls.bindings = rebind(this.prefs.controls.bindings, code, e.code);
    this.capturing = null;
    this.sound('ui_click');
    this.refresh();
    if (holder && before !== e.code) {
      this.note.textContent = `已与「${ACTION_LABELS[holder]}」互换为 ${keyLabel(before)}`;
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
        description = `${CONTEXT_NAMES[context]}时生效。选中后按 ${buttonLabel('A', family)}，再按下新的手柄按键；若该按键已被${CONTEXT_NAMES[context]}的其他动作使用，两项会互换。菜单键保留给暂停。`;
        tip = '默认按键   /   ' + buttonLabel(fallback, family) + (bound !== fallback ? '\n当前按键   /   ' + buttonLabel(bound, family) : '');
      } else if (isBind(key)) {
        const code = key.slice(5);
        title = ACTION_LABELS[code];
        description = 'Enter 或点击后按下新按键。若新按键已被占用，两项会互换，不会留下空位。';
        tip = '默认按键   /   ' + keyLabel(code) + (this.boundCode(code) !== code ? '\n当前按键   /   ' + keyLabel(this.boundCode(code)) : '');
      } else {
        [title, , , description, tip] = PREFS[key];
      }
      guide.querySelector('h3').textContent = title;
      guide.querySelector('p').textContent = description;
      guide.querySelector('.gfx-tip').textContent = tip || '调整时立即预览，应用后保存。';
      return;
    }
    const [label, scene, impact, description] = this.copy[key];
    const value = this.draft.overrides[key] ?? this.base;
    const previewTier = typeof value === 'boolean' ? (value ? 'ultra' : 'performance') : value;
    this.comparison.preview(guide.querySelector('figure'), scene, previewTier);
    guide.querySelector('h3').textContent = label;
    guide.querySelector('p').textContent = description;
    guide.querySelector('.gfx-impact strong').textContent = ['', '低', '中', '高'][impact];
    guide.querySelector('.gfx-impact i').style.setProperty('--level', impact);
    const tier = QUALITY_PROFILES[previewTier];
    const field = tier.gpuVegetation;
    const tips = {
      // (a full wood to four kilometres and thinning from there: DISTANT in distant-trees-wgsl.js, SCRUB in distant-scrub-wgsl.js)
      treeReach: this.webgpu ? '茂密 ' + (field.treeReach / 1100).toFixed(1) + ' km   /   最远 ' + Math.round(field.treeReach / 4400 * 17) + ' km' : '树木覆盖半径   /   ' + field.treeReach.toLocaleString('zh-CN') + ' m',
      reach: this.webgpu ? '草叶 ' + field.grassReach + ' m   /   草甸 ' + Math.round(field.grassWideReach * 2.08) + ' m   /   灌丛 ' + (field.shrubReach / 520 * 2.2).toFixed(1) + ' km' : '',
      shadowRange: this.webgpu ? '树影 ' + tier.sunCascades.splits.at(-1) + ' m   /   山影 ' + tier.sunCascades.terrainRange / 1000 + ' km' : '',
      shadows: this.webgpu ? '日光阴影   /   ' + tier.sunCascades.splits.length + ' 级 · ' + tier.sunCascades.resolution + ' px' : '',
      target: '目标帧率只在自适应画质开启时生效。',
      quality: this.webgpu ? '切换预设将重置各项细节与自适应策略。' : '当前使用 WebGL 2，FSR 需要 WebGPU。',
      method: '切换抗锯齿技术需要重新启动游戏。',
      adaptive: this.webgpu ? '仅分辨率会启用自动 FSR，并保持植被与阴影细节。' : '当前使用 WebGL 2，FSR 需要 WebGPU。',
      fsr: '自动模式会在原生与质量模式之间调整。',
    };
    guide.querySelector('.gfx-tip').textContent = tips[key] ||
      (needsGraphicsRebuild(key, this.webgpu) ? '修改后需要重新启动游戏。' : '应用后立即生效。');
  }

  refresh() {
    const d = this.draft;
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
      const disabled = (key === 'target' && (d.adaptive === 'off' || (!this.webgpu && d.adaptive === 'resolution')))
        || (['fsr', 'sharpness'].includes(key) && d.fsr === 'off');
      row.classList.toggle('unavailable', disabled);
      row.toggleAttribute('data-custom', key in d.overrides);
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
    this.restart = graphicsChanged && graphicsRestartNeeded(this.saved, d, this.webgpu);
    this.submit.disabled = !graphicsChanged && !prefsChanged;
    this.submit.querySelector('span').textContent = this.restart ? '应用并重启' : '应用';
    const custom = Object.keys(d.overrides).length;
    this.panel.querySelector('.gfx-summary').textContent = GRAPHICS_TABS.has(this.tab)
      ? (custom ? '自定义   /   ' : d.quality === 'auto' ? '自动推荐   /   ' : '预设   /   ') + QUALITY_PROFILES[this.base].label
      : '';
    this.panel.querySelector('#graphics-settings-default span').textContent =
      GRAPHICS_TABS.has(this.tab) ? '恢复画质默认' : '恢复本页默认';
    this.note.textContent = this.submit.disabled ? '↑ ↓  选择　　← →  调整' : this.restart ? '重启将返回主菜单' : '无需重新启动';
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
      this.note.textContent = '无法保存设置，请检查浏览器存储权限';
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
