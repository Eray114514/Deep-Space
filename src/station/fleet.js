import * as THREE from 'three';
import { inputDevice, onInputDevice, padGlyph } from '../key-glyphs.js';
import { BUTTON_INDEX as I } from '../pad-bindings.js';
import { registerPadSurface } from '../pad-state.js';
import { applyDom, onLanguageChange, say, t } from '../i18n/index.js';
import { LIVERIES, coatOf, wear } from '../halcyon/ship/livery.js';
import { closePanel, openPanel, turnPage } from '../panel-motion.js';

const { clamp, degToRad } = THREE.MathUtils;
const presets = [
  ['overview', -50, 25], ['side', -90, 0], ['top', -90, 90], ['rear', 180, 0], ['belly', -90, -90],
];
const pad = n => String(n).padStart(2, '0');
const sound = name => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
// Every controller button but MENU belongs to the viewer while it is open
// (src/gamepad.js); MENU sends Escape, which closes it like the keyboard.
const PAD_OWNED = [I.A, I.B, I.X, I.Y, I.LB, I.RB, I.LT, I.RT, I.VIEW, I.LS, I.RS, I.UP, I.DOWN, I.LEFT, I.RIGHT];
const curve = (v, power) => Math.sign(v) * Math.abs(v) ** power;

// A studio softbox rig reflected in the canopy and bare metal. Kept in
// this renderer only, independent of the planet probe and cockpit lights.
function studio() {
  const width = 256, height = width / 2;
  const pixels = new Uint16Array(width * height * 4);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const u = i / width, v = j / height;
    const strip = (x, y, w, h) => Math.abs(u - x) < w && Math.abs(v - y) < h;
    const key = strip(.16,.76,.14,.07) || strip(.73,.59,.08,.024);
    const rim = strip(.52,.67,.026,.13) || strip(.87,.75,.03,.17);
    const light = key ? 2.8 : rim ? 5 : .02 + .20 * v ** 3;
    const k = (j * width + i) * 4;
    pixels[k] = THREE.DataUtils.toHalfFloat(light * (rim ? .66 : 1));
    pixels[k+1] = THREE.DataUtils.toHalfFloat(light);
    pixels[k+2] = THREE.DataUtils.toHalfFloat(light * (key ? .87 : 1.24));
    pixels[k+3] = THREE.DataUtils.toHalfFloat(1);
  }
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.needsUpdate = true;
  return map;
}

// One shader family for the inspection light rig. Read the actual airframe
// finish, baked paint, panel grooves, occlusion and wear from the ship.
function finish(source) {
  const glass = source.name === 'glass-coat';
  const map = source.map ? new THREE.Texture(source.map.image, source.map.mapping,
    source.map.wrapS, source.map.wrapT, source.map.magFilter, source.map.minFilter,
    source.map.format, source.map.type, source.map.anisotropy, source.map.colorSpace) : null;
  if (map) {
    map.flipY = source.map.flipY;
    map.repeat.copy(source.map.repeat);
    map.needsUpdate = true;
  }
  const material = new THREE.MeshStandardMaterial({
    color: glass ? 0x243849 : source.color,
    metalness: glass ? .87 : source.metalness,
    roughness: glass ? .13 : source.roughness,
    map,
    polygonOffset: source.polygonOffset,
    polygonOffsetFactor: source.polygonOffsetFactor,
    polygonOffsetUnits: source.polygonOffsetUnits,
    side: source.side,
    emissive: source.emissive,
    emissiveIntensity: source.userData.lampBase ?? source.emissiveIntensity,
  });
  if (!glass) material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 aPaint; varying vec4 vFinish;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vFinish = aPaint;');
    shader.fragmentShader = 'varying vec4 vFinish;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= (.82 + .36 * vFinish.r) * (1. - .8 * vFinish.g) * (1. - .5 * vFinish.b);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.54,.56,.58), .14 * smoothstep(.3,.88,vFinish.a));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float cavity = 1. - .81 * vFinish.b;
        reflectedLight.indirectDiffuse *= cavity;
        reflectedLight.indirectSpecular *= cavity;
        reflectedLight.directSpecular *= 1. - .72 * vFinish.g;`);
  };
  return material;
}

// Copy local poses only. Hull LOD, ramp position, moving parts, materials
// and lights in the live ship must remain completely untouched by inspection.
function inspectionModel(ext) {
  const root = new THREE.Group(), paints = new Map(), geometries = new Map();
  const skip = new Set([ext.farHull, ...ext.plumes]);
  function visit(node, parent) {
    if (skip.has(node) || node.isLight || node.isSprite || (!node.visible && node !== ext.hull)) return;
    let copy;
    if (node.isMesh) {
      const m = node.material;
      if (!m.isMeshStandardMaterial || m.name === 'glass-back') return;
      if (!paints.has(m)) paints.set(m, finish(m));
      // Separate buffer wrappers so a preview teardown cannot dispose
      // geometry held by the world renderer or leave listeners on it.
      if (!geometries.has(node.geometry)) {
        const g = new THREE.BufferGeometry();
        g.setIndex(node.geometry.index);
        for (const [name, attr] of Object.entries(node.geometry.attributes)) g.setAttribute(name, attr);
        geometries.set(node.geometry, g);
      }
      copy = new THREE.Mesh(geometries.get(node.geometry), paints.get(m));
      copy.castShadow = copy.receiveShadow = true;
    } else copy = new THREE.Group();
    copy.position.copy(node.position);
    copy.scale.copy(node.scale);
    if (node !== ext.rampPivot) copy.quaternion.copy(node.quaternion);
    parent.add(copy);
    for (const child of node.children) visit(child, copy);
  }
  visit(ext.group, root);
  const bounds = new THREE.Box3().setFromObject(root, true);
  root.position.sub(bounds.getCenter(new THREE.Vector3()));
  return {
    root, size: bounds.getSize(new THREE.Vector3()),
    // (she can be seen in a coat that is not to be had yet; the ship itself does not wear it)
    paint(id) { for (const [from, copy] of paints) { const hex = coatOf(from.name, id); if (hex) copy.color.set('#' + hex); else copy.color.copy(from.userData.works ?? from.color); } },
    dispose() {
      root.removeFromParent();
      for (const g of geometries.values()) g.dispose();
      for (const m of paints.values()) {
        m.map?.dispose();
        m.dispose();
      }
    },
  };
}

function inspectionStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene();
  scene.environment = studio();
  const camera = new THREE.PerspectiveCamera(22, 1, .5, 800);
  function light(color, power, x, y, z) {
    const lamp = new THREE.DirectionalLight(color, power);
    lamp.position.set(x, y, z);
    scene.add(lamp);
    return lamp;
  }
  const key = light(0xffeed9, 3.8, -9, 38, -43);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = .018;
  key.shadow.bias = -.00012;
  key.shadow.radius = 2.4;
  light(0xcde3ff, 5.2, 17, 8, 24);
  light(0xd0dfff, 1.6, -13, -17, 1);
  let ship, model, span;
  return {
    select(next) {
      if (next === ship) return model.size;
      model?.dispose();
      model = inspectionModel(next.ext);
      ship = next;
      scene.add(model.root);
      span = Math.max(model.size.x, model.size.z, model.size.y);
      const r = span * .61;
      Object.assign(key.shadow.camera, { left: -r, right: r, top: r, bottom: -r, far: span * 3 });
      key.shadow.camera.updateProjectionMatrix();
      renderer.shadowMap.needsUpdate = true;
      return model.size;
    },
    paint(id) { model?.paint(id); },
    resize(w, h) {
      if (!w || !h) return;
      const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 1.6), 2, Math.sqrt(4200000 / (w * h)));
      renderer.setSize(Math.round(w * ratio), Math.round(h * ratio), false);
      camera.aspect = w / h;
    },
    draw(yaw, pitch, zoom, panX, panY) {
      const a = degToRad(yaw), b = degToRad(pitch);
      const distance = span * 2.68;
      camera.position.set(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)).multiplyScalar(distance);
      camera.up.set(-Math.sin(a) * Math.sin(b), Math.cos(b), Math.cos(a) * Math.sin(b));
      camera.lookAt(0, 0, 0);
      const upright = Math.abs(Math.sin(b));
      const profile = Math.abs(Math.sin(a));
      const scale = 1.6 - .35 * upright;
      camera.zoom = Math.min(scale, camera.aspect * (.93 + .22 * (1-profile))) * zoom;
      camera.updateProjectionMatrix();
      if (panX || panY) camera.setViewOffset(camera.aspect, 1, -panX * camera.aspect, -panY, camera.aspect, 1);
      else if (camera.view?.enabled) camera.clearViewOffset();
      renderer.render(scene, camera);
    },
    dispose() {
      model?.dispose();
      scene.environment.dispose();
      key.shadow.dispose();
      renderer.dispose();
    },
  };
}

const icon = d => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" aria-hidden="true"><path d="${d}"/></svg>`;
const markup = `
<header>
  <div class="fleet-id">
    ${icon('M2 19V8L12 3 22 8V19H17V11L12 8.5 7 11V19ZM2 22H22')}
    <span data-i18n="fleet.title">飞船档案</span> <small data-berth>TIANQUE &nbsp; / &nbsp; A01</small>
  </div>
  <button data-close aria-label="关闭飞船档案" data-i18n-aria="fleet.closeAria"><span data-i18n="fleet.exit">退出</span> <kbd class="fleet-kbm">ESC</kbd><span class="fleet-pad" data-glyph="B"></span> ${icon('M5 5L19 19M5 19L19 5')}</button>
</header>
<section class="fleet-stage">
  <canvas tabindex="0" aria-label="飞船三维模型。方向键旋转，加减键缩放，Q 复位" data-i18n-aria="fleet.canvas"></canvas>
  <div class="fleet-title" aria-live="polite">
    <small data-class></small>
    <h1 id="fleet-name"></h1>
    <span data-reg></span>
  </div>
  <div class="fleet-index">
    <span class="fleet-pad" data-glyph="LB"></span>
    <button data-prev aria-label="上一艘" data-i18n-aria="fleet.prev">${icon('M15 4L7 12L15 20')}</button>
    <span data-count></span>
    <button data-next aria-label="下一艘" data-i18n-aria="fleet.next">${icon('M9 4L17 12L9 20')}</button>
    <span class="fleet-pad" data-glyph="RB"></span>
  </div>
  <dl>${['length','span','height'].map(id => `<div><dt data-i18n="fleet.${id}"></dt><dd></dd></div>`).join('')}</dl>
  <div class="fleet-paint"><p><small data-i18n="fleet.paint">涂装</small><kbd class="fleet-kbm">C</kbd><span class="fleet-pad" data-glyph="X"></span></p><div role="group" data-i18n-aria="fleet.paint">${LIVERIES.map(({ id, coats }) => `<button data-livery="${id}"><i style="--a:#${coats?.['basalt-lacquer'] ?? '494d4f'};--b:#${coats?.['thermal-bronze'] ?? '936847'}"></i><span data-i18n="livery.${id}"></span><em></em></button>`).join('')}</div></div>
  <div class="fleet-zoom">
    <span class="fleet-pad" data-glyph="LT"></span>
    <button data-minus aria-label="缩小" data-i18n-aria="fleet.zoomOut">${icon('M5 12H19')}</button>
    <output>100%</output>
    <button data-plus aria-label="放大" data-i18n-aria="fleet.zoomIn">${icon('M5 12H19M12 5V19')}</button>
    <span class="fleet-pad" data-glyph="RT"></span>
  </div>
  <div data-status role="status" data-i18n="fleet.loading">正在载入模型</div>
</section>
<footer>
  <nav aria-label="查看角度" data-i18n-aria="fleet.angles"><span class="fleet-pad" data-glyph="LEFT"></span>${presets.map(([label],i) =>
    `<button data-view="${i}"><kbd class="fleet-kbm">${i+1}</kbd><span data-i18n="fleet.view.${label}"></span></button>`).join('')}<span class="fleet-pad" data-glyph="RIGHT"></span>
  </nav>
  <span class="fleet-input fleet-kbm" data-i18n="fleet.mouse">拖动旋转　右键平移　滚轮缩放</span>
  <span class="fleet-input fleet-pad" data-pad-input></span>
  <button data-reset>${icon('M3 11A9 9 0 1 1 6 19M3 4V11H10')}<span data-i18n="fleet.reset">复位</span> <kbd class="fleet-kbm">Q</kbd><span class="fleet-pad" data-glyph="Y"></span></button>
</footer>`;

export class FleetViewer {
  /** paints: { worn(), can(livery), why(livery): what it takes, wear(id) } */
  constructor({ ship, ships = [ship], onClose, paints = null }) {
    this.paints = paints;
    this.zoom = 1;
    this.yaw = this.pitch = this.panX = this.panY = 0;
    this.ships = ships;
    this.index = Math.max(0, ships.indexOf(ship));
    this.onClose = onClose;
    this.pointers = new Map();
    const dialog = this.dialog = document.createElement('dialog');
    dialog.className = 'fleet';
    dialog.setAttribute('aria-labelledby', 'fleet-name');
    dialog.innerHTML = markup;
    document.body.append(dialog);
    applyDom(dialog);
    onLanguageChange(() => this.legend());
    this.find = selector => dialog.querySelector(selector);
    const canvas = this.canvas = this.find('canvas');
    const on = (selector, action) => this.find(selector).addEventListener('click', action);
    on('[data-close]', () => this.close());
    on('[data-reset]', () => this.preset(0));
    on('[data-minus]', () => this.magnify(1 / 1.18));
    on('[data-plus]', () => this.magnify(1.18));
    on('[data-prev]', () => this.select(-1));
    on('[data-next]', () => this.select(1));
    this.coats = [...dialog.querySelectorAll('[data-livery]')];
    this.coats.forEach((button, i) => button.addEventListener('click', () => this.dress(i)));
    this.views = [...dialog.querySelectorAll('[data-view]')];
    this.views.forEach((button, i) => button.addEventListener('click', () => this.preset(i)));
    dialog.querySelectorAll('button').forEach(button => {
      button.addEventListener('pointerenter', e => {
        if (!button.disabled && e.pointerType === 'mouse') sound('ui_hover');
      });
      button.addEventListener('click', () => sound('ui_click'));
    });
    dialog.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    dialog.addEventListener('keydown', e => this.key(e));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      this.magnify(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -200, 200) * .0016));
    }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      if (![0, 2].includes(e.button) || this.pointers.size) return;
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, e);
      canvas.focus({ preventScroll: true });
    });
    canvas.addEventListener('lostpointercapture', e => this.pointers.delete(e.pointerId));
    canvas.addEventListener('pointermove', e => {
      const last = this.pointers.get(e.pointerId);
      if (!last) return;
      this.pointers.set(e.pointerId, e);
      if (e.buttons & 2) {
        this.panX += (e.clientX - last.clientX) / canvas.clientWidth;
        this.panY += (e.clientY - last.clientY) / canvas.clientHeight;
        this.scheduleDraw();
      } else {
        const scale = 200 / Math.max(320, Math.min(canvas.clientWidth, canvas.clientHeight));
        this.rotate((e.clientX - last.clientX) * scale, (e.clientY - last.clientY) * scale);
      }
    });
    this.resize = new ResizeObserver(() => {
      if (this.isOpen && this.stage) {
        this.stage.resize(canvas.clientWidth, canvas.clientHeight);
        this.draw();
      }
    });
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.padTurn = { dir: 0, next: 0 };
    this.legend();
    onInputDevice(() => this.legend());
    registerPadSurface('fleet', {
      viewer: this,
      panelElement: () => (this.isOpen ? this.dialog : null),
      padFrame: (s, dt, now) => this.padFrame(s, dt, now),
    });
  }

  // Controller legends: the button of the pad in hand beside each control.
  legend() {
    const pad = inputDevice() === 'pad';
    for (const el of this.dialog.querySelectorAll('[data-glyph]')) {
      el.innerHTML = pad ? padGlyph(el.dataset.glyph) : '';
    }
    this.find('[data-pad-input]').innerHTML = pad
      ? `<span>${padGlyph(null, { stick: 'L' })}${t('fleet.rotate')}</span><span>${padGlyph(null, { stick: 'R' })}${t('fleet.pan')}</span>`
      : '';
  }

  // Controller, every frame the viewer is the topmost menu. The sticks hold
  // the ship like a turntable, so nothing needs the mouse:
  //   left stick  turn (analog)   right stick  pan   LT RT  zoom out / in
  //   LB RB  previous / next ship   ←→  view presets   ↑↓  zoom a step
  //   Y / RS  reset to the overview   B  close
  padFrame(s, dt, now) {
    const used = new Set(PAD_OWNED);
    if (!this.isOpen) return used;
    if (s.edge(I.B)) {
      sound('ui_click');
      this.close();
      return used;
    }
    if (!this.stage) return used;
    const press = (selector, fn) => {
      const button = this.find(selector);
      if (button?.disabled) return;
      sound('ui_click');
      fn();
      if (button) {
        button.classList.remove('is-pad-press');
        void button.offsetWidth;
        button.classList.add('is-pad-press');
        clearTimeout(button.padFlash);
        button.padFlash = setTimeout(() => button.classList.remove('is-pad-press'), 170);
      }
    };
    if (s.edge(I.LB) && this.ships.length > 1) press('[data-prev]', () => this.select(-1));
    if (s.edge(I.RB) && this.ships.length > 1) press('[data-next]', () => this.select(1));
    if (s.edge(I.Y) || s.edge(I.RS)) press('[data-reset]', () => this.preset(0));
    if (s.edge(I.X)) press(`[data-livery="${LIVERIES[(this.dressed + 1) % LIVERIES.length].id}"]`, () => this.dress((this.dressed + 1) % LIVERIES.length));
    if (s.edge(I.UP)) press('[data-plus]', () => this.magnify(1.18));
    if (s.edge(I.DOWN)) press('[data-minus]', () => this.magnify(1 / 1.18));

    // View presets: one step per press, repeating slowly while held.
    const dir = s.pressed[I.LEFT] ? -1 : s.pressed[I.RIGHT] ? 1 : 0;
    const turn = this.padTurn;
    let step = 0;
    if (dir && dir !== turn.dir) { step = dir; turn.next = now + 420; }
    else if (dir && now >= turn.next) { step = dir; turn.next = now + 260; }
    turn.dir = dir;
    if (step) {
      const n = presets.length;
      const next = this.active >= 0 ? (this.active + step + n) % n : (step > 0 ? 0 : n - 1);
      press(`[data-view="${next}"]`, () => this.preset(next));
    }

    // Left stick turns the ship the way a drag does; full deflection is
    // about a half turn a second, gentle near the centre for fine framing.
    if (s.lx || s.ly) this.rotate(curve(s.lx, 1.6) * 170 * dt, curve(s.ly, 1.6) * 120 * dt);
    if (s.rx || s.ry) {
      this.panX += curve(s.rx, 1.5) * .55 * dt;
      this.panY += curve(s.ry, 1.5) * .55 * dt;
      this.scheduleDraw();
    }
    const zoom = s.rt - s.lt;
    if (Math.abs(zoom) > .02) this.magnify(Math.exp(zoom * 1.2 * dt));
    return used;
  }

  get isOpen() { return this.dialog.open; }

  // She is seen in it at once, and wears it from then on where it has been come by.
  dress(i) {
    const livery = LIVERIES[i], { paints } = this; this.dressed = i; if (paints?.can(livery)) { paints.wear(livery.id); wear(this.ships[this.index], livery.id); }
    this.stage?.paint(livery.id); this.#coats(); this.scheduleDraw();
  }
  #coats() {
    const worn = this.paints?.worn() ?? 'works';
    this.coats.forEach((button, i) => { const livery = LIVERIES[i], can = this.paints?.can(livery) ?? !livery.needs; button.setAttribute('aria-pressed', String(i === this.dressed)); button.classList.toggle('is-locked', !can); button.classList.toggle('is-worn', livery.id === worn); button.lastChild.textContent = can ? '' : this.paints?.why(livery) ?? ''; });
  }

  // `port` is the station whose desk was opened. It signs the dossier.
  open(port = null) {
    if (this.isOpen) return;
    if (port) {
      this.find('[data-berth]').textContent =
        `${port.site.callsign || port.site.id}   /   ${port.bay.id}`;
    }
    clearTimeout(this.release);
    openPanel(this.dialog, { kind: 'terminal' });
    this.canvas.focus({ preventScroll: true });
    this.resize.observe(this.canvas);
    this.select(0);
    sound('ui_click');
  }

  close() {
    if (!this.isOpen) return;
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.pointers.clear();
    closePanel(this.dialog, { kind: 'terminal' });
    // Allow rapid close/reopen without a second shader warmup.
    this.release = setTimeout(() => {
      this.stage?.dispose();
      this.stage = null;
    }, 10000);
    this.onClose?.();
  }

  select(delta) {
    const count = this.ships.length;
    this.index = (this.index + delta + count) % count;
    const ship = this.ships[this.index];
    this.find('[data-class]').textContent = ship.def.klass;
    this.find('h1').textContent = ship.def.name;
    this.find('[data-reg]').textContent = ship.def.reg;
    this.find('[data-count]').innerHTML = `${pad(this.index+1)} <span>/</span> ${pad(count)}`;
    this.find('[data-prev]').disabled = this.find('[data-next]').disabled = count <= 1;
    const status = this.find('[data-status]');
    status.hidden = false;
    this.canvas.style.visibility = 'hidden';
    this.find('dl').hidden = true;
    try {
      this.stage ??= inspectionStage(this.canvas);
      this.stage.resize(this.canvas.clientWidth, this.canvas.clientHeight);
      const { x, y, z } = this.stage.select(ship);
      this.dialog.querySelectorAll('dd').forEach((el, i) => {
        el.innerHTML = `${[z, x, y][i].toFixed(2)} <small>m</small>`;
      });
      this.dressed = Math.max(0, LIVERIES.findIndex(({ id }) => id === (this.paints?.worn() ?? 'works'))); this.stage.paint(LIVERIES[this.dressed].id); this.#coats();
      this.preset(0, true);
      this.canvas.style.visibility = '';
      this.find('dl').hidden = false;
      status.hidden = true;
    } catch (error) {
      console.error('Fleet preview unavailable', error);
      say(status, () => t('fleet.unavailable'));
    }
    if (delta) { turnPage(this.find('.fleet-title'), { by: delta }); turnPage(this.canvas, { of: '&', by: delta }); turnPage(this.find('dl'), { by: delta }); }
  }

  preset(index, immediate = false) {
    const [, yaw, pitch] = presets[index];
    this.active = index;
    const start = performance.now(), x = this.yaw, y = this.pitch, z = this.zoom;
    const panX = this.panX, panY = this.panY;
    const dx = THREE.MathUtils.euclideanModulo(yaw - x + 180, 360) - 180;
    cancelAnimationFrame(this.frame);
    const animate = () => {
      const t = immediate || this.reduce.matches ? 1 : THREE.MathUtils.smootherstep(performance.now()-start, 0, 460);
      this.yaw = t === 1 ? yaw : x + dx * t;
      this.pitch = t === 1 ? pitch : y + (pitch-y) * t;
      this.zoom = t === 1 ? 1 : z + (1-z) * t;
      this.panX = panX * (1-t);
      this.panY = panY * (1-t);
      this.draw();
      if (t < 1) this.frame = requestAnimationFrame(animate);
    };
    animate();
  }

  rotate(x, y) {
    this.active = -1;
    this.yaw = (this.yaw + x) % 360;
    this.pitch = clamp(this.pitch + y, -90, 90);
    this.scheduleDraw();
  }

  magnify(factor) {
    this.zoom = clamp(this.zoom * factor, .65, 3.5);
    this.scheduleDraw();
  }

  scheduleDraw() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  draw() {
    if (!this.isOpen || !this.stage) return;
    const limit = Math.max(.31, .31 * this.zoom);
    this.panX = clamp(this.panX, -limit, limit);
    this.panY = clamp(this.panY, -limit, limit);
    this.dialog.classList.toggle('is-inspecting', this.zoom > 1.12 || Math.abs(this.panX) + Math.abs(this.panY) > .05);
    this.views.forEach((button, i) => button.setAttribute('aria-pressed', String(i === this.active)));
    this.find('output').value = Math.round(this.zoom * 100) + '%';
    this.stage.draw(this.yaw, this.pitch, this.zoom, this.panX, this.panY);
  }

  key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const action = {
      ArrowLeft: () => this.rotate(-6, 0), ArrowRight: () => this.rotate(6, 0),
      ArrowDown: () => this.rotate(0,-6), ArrowUp: () => this.rotate(0,6),
      Equal: () => this.magnify(1.12), Minus: () => this.magnify(1 / 1.12),
      KeyQ: () => this.preset(0),
      KeyC: () => this.dress((this.dressed + 1) % LIVERIES.length),
      PageUp: () => { if (this.ships.length > 1) this.select(-1); },
      PageDown: () => { if (this.ships.length > 1) this.select(1); },
    }[e.code];
    if (action) action();
    else if (/^Digit[1-5]$/.test(e.code)) this.preset(Number(e.code.slice(-1)) - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
