import { GraphicsComparison } from './graphics-comparison.js';
import {
  QUALITY_PROFILES, DETAIL_GROUPS, SWITCHES, defaultAdaptation, graphicsRestartNeeded,
  sanitizeGraphicsSettings, needsGraphicsRebuild,
} from './graphics-settings.js';

const tiers = Object.keys(QUALITY_PROFILES);
const tierNames = tiers.map(id => QUALITY_PROFILES[id].label);
const tabs = ['display', 'world', 'flora', 'light'];
const sections = {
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
};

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

  open() {
    this.draft = structuredClone(this.saved);
    this.selectTab('display', false);
  }

  get base() {
    return this.draft.quality === 'auto' ? this.recommended : this.draft.quality;
  }

  choices(key) {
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

  change(key, value) {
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

  step(row, direction) {
    const key = row.dataset.setting;
    if (key === 'sharpness') {
      this.change(key, Math.max(0, Math.min(100, this.draft.sharpness + direction * 5)));
    } else {
      const [values, , current, custom] = this.choices(key);
      // The first step out of a custom preset restores its base.
      this.change(key, custom ? current : values[wrap(values.indexOf(current) + direction, values.length)]);
    }
    this.sound('ui_click');
  }

  selectTab(tab, play = true) {
    this.tab = tab;
    if (play) this.sound('ui_click');
    for (const button of this.panel.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    }
    this.list.replaceChildren();
    for (const [title, ...keys] of sections[tab]) {
      const shown = keys.filter(key => this.webgpu || !['fsr', 'method', 'sharpness', 'lighting', 'reflections', 'lod', 'treeReach', 'shrubs'].includes(key));
      if (!shown.length) continue;
      const heading = document.createElement('h3');
      heading.textContent = title;
      this.list.append(heading);
      for (const key of shown) {
        const slider = key === 'sharpness';
        const row = document.createElement(slider ? 'label' : 'button');
        row.dataset.setting = key;
        row.className = 'gfx-row';
        row.innerHTML = '<span></span>' + (slider
          ? '<input type="range" min="0" max="100" step="5"><output></output>'
          : '<i></i><strong></strong><i></i>');
        row.firstChild.textContent = this.copy[key][0];
        if (slider) {
          const input = row.querySelector('input');
          input.oninput = () => this.change(key, input.valueAsNumber);
          input.onchange = () => this.sound('ui_click');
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

  focusRow(row) {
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
    const key = this.current.dataset.setting;
    const [label, scene, impact, description] = this.copy[key];
    for (const row of this.list.querySelectorAll('.gfx-row')) row.classList.toggle('selected', row === this.current);
    const guide = this.guide;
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
      treeReach: '树木覆盖半径   /   ' + field.treeReach.toLocaleString('zh-CN') + ' m',
      reach: this.webgpu ? '草叶 ' + field.grassReach + ' m   /   草甸 ' + field.grassWideReach + ' m   /   灌丛 ' + field.shrubReach + ' m' : '',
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
    guide.scrollTop = 0;
  }

  refresh() {
    const d = this.draft;
    for (const row of this.list.querySelectorAll('.gfx-row')) {
      const key = row.dataset.setting;
      const disabled = (key === 'target' && (d.adaptive === 'off' || (!this.webgpu && d.adaptive === 'resolution')))
        || (['fsr', 'sharpness'].includes(key) && d.fsr === 'off');
      row.classList.toggle('unavailable', disabled);
      row.toggleAttribute('data-custom', key in d.overrides);
      if (key === 'sharpness') {
        const input = row.querySelector('input');
        input.value = d.sharpness;
        input.disabled = disabled;
        row.querySelector('output').textContent = d.sharpness + '%';
      } else {
        const [values, labels, value, custom] = this.choices(key);
        row.disabled = disabled;
        row.querySelector('strong').textContent = disabled ? '—' : custom || labels[values.indexOf(value)];
      }
    }
    this.describe();
    this.restart = graphicsRestartNeeded(this.saved, d, this.webgpu);
    this.submit.disabled = same(this.saved, d);
    this.submit.querySelector('span').textContent = this.restart ? '应用并重启' : '应用';
    const custom = Object.keys(d.overrides).length;
    this.panel.querySelector('.gfx-summary').textContent =
      (custom ? '自定义   /   ' : d.quality === 'auto' ? '自动推荐   /   ' : '预设   /   ') + QUALITY_PROFILES[this.base].label;
    this.note.textContent = this.submit.disabled ? '↑ ↓  选择　　← →  调整' : this.restart ? '重启将返回主菜单' : '无需重新启动';
  }

  cancel() {
    this.sound('ui_click');
    this.close();
  }

  reset() {
    this.sound('ui_click');
    this.draft = sanitizeGraphicsSettings();
    this.refresh();
    this.focusRow(this.list.querySelector('.gfx-row'));
  }

  save() {
    if (this.submit.disabled) return;
    this.sound('ui_click');
    try {
      this.apply(this.draft);
    } catch (error) {
      this.note.textContent = '无法保存设置，请检查浏览器存储权限';
      console.error(error);
      return;
    }
    this.saved = this.draft;
    if (this.restart) document.getElementById('graphics-restart-mask').classList.remove('hidden');
    else this.close();
  }

  key(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (this.comparison.dialog.open) return this.comparison.key(e);
    if (e.code === 'KeyV' && !e.repeat) {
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
