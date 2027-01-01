import { QUALITY_PROFILES } from './graphics-settings.js';
import { closePanel, openPanel } from './panel-motion.js';
import { t, onLanguageChange } from './i18n/index.js';

// One pair of registered captures. Swap the pair together, including labels,
// so a slow load cannot mix two viewpoints or mislabel the previous frame.
const scenes = ['canopy', 'grove', 'grass', 'ridge', 'sky', 'marsh'];
const sceneName = scene => t('compare.scene.' + scene);
const levels = Object.keys(QUALITY_PROFILES);
const next = (choices, item, step = 1) => choices[(choices.indexOf(item) + step + choices.length) % choices.length];
const source = (scene, tier) => 'assets/graphics/presets/' + scene + '-' + tier + '.webp';

export class GraphicsComparison {
  constructor(panel, sound) {
    this.dialog = panel.querySelector('.gfx-compare');
    this.sound = sound;
    this.serial = 0;
    const find = query => this.dialog.querySelector(query);
    this.leftButton = find('[data-side=left]');
    this.rightButton = find('[data-side=right]');
    this.sceneButton = find('[data-scene]');
    this.status = find('[role=status]');
    this.slider = find('input');
    this.slider.oninput = () => this.dialog.style.setProperty('--split', this.slider.value + '%');
    panel.querySelector('.gfx-compare-open').onclick = () => this.open();
    find('.gfx-compare-close').onclick = () => this.close();
    this.leftButton.onclick = () => this.cycle('left', 'right');
    this.rightButton.onclick = () => this.cycle('right', 'left');
    this.sceneButton.onclick = () => this.move(1);
    this.dialog.oncancel = e => { e.preventDefault(); this.close(); };
    onLanguageChange(() => {
      if (this.figure) this.caption(this.figure);
      if (this.dialog.open) this.labels();
    });
  }

  preview(figure, scene, tier) {
    this.startScene = scene;
    this.startTier = tier;
    this.figure = figure;
    const image = figure.querySelector('img');
    const url = source(scene, tier);
    if (image.getAttribute('src') === url) return;
    image.src = url;
    this.caption(figure);
  }

  caption(figure) {
    figure.querySelector('figcaption').textContent = t('compare.caption', { scene: sceneName(this.startScene), tier: QUALITY_PROFILES[this.startTier].label });
  }

  labels() {
    this.sceneButton.querySelector('strong').textContent = sceneName(this.scene);
    this.leftButton.textContent = t('compare.leftSide', { tier: QUALITY_PROFILES[this.left].label });
    this.rightButton.textContent = t('compare.rightSide', { tier: QUALITY_PROFILES[this.right].label });
  }

  open() {
    this.scene = this.startScene;
    this.right = this.startTier;
    this.left = this.right === 'performance' ? 'ultra' : 'performance';
    this.slider.value = 50;
    this.slider.oninput();
    openPanel(this.dialog, { kind: 'compare' });
    this.slider.focus();
    this.paint();
  }

  close() {
    this.serial++;
    closePanel(this.dialog, { kind: 'compare' });
    this.sound('ui_click');
  }

  cycle(side, other) {
    this[side] = next(levels, this[side]);
    if (this[side] === this[other]) this[side] = next(levels, this[side]);
    this.paint();
  }

  move(step) {
    this.scene = next(scenes, this.scene, step);
    this.paint();
  }

  async paint() {
    this.sound('ui_click');
    const serial = ++this.serial;
    this.status.textContent = t('compare.loading');
    const images = [this.right, this.left].map(tier => {
      const img = new Image();
      img.src = source(this.scene, tier);
      return img;
    });
    try {
      await Promise.all(images.map(img => img.decode()));
    } catch {
      if (serial === this.serial) this.status.textContent = t('compare.failed');
      return;
    }
    if (serial !== this.serial) return;
    this.dialog.querySelectorAll('img').forEach((el, i) => { el.src = images[i].src; });
    this.labels();
    this.status.textContent = '';
  }

  key(e) {
    if (e.key === 'Escape' || e.code === 'KeyV') {
      if (!e.repeat) this.close();
    } else if (e.code === 'KeyE' || e.code === 'KeyQ') {
      this.move(e.code === 'KeyE' ? 1 : -1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      this.slider.stepUp(e.key === 'ArrowRight' ? 3 : -3);
      this.slider.oninput();
    } else return;
    e.preventDefault();
  }
}
