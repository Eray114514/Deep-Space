// HUD: system info, target card, contextual hints, land prompt,
// HUD, transitions and input affordances. Pure DOM, no dependencies.

import { wordSide } from './screen-mark.js';
import { focusEl, spatialTarget } from './gamepad.js';
import { ShipHUD } from './ship-hud.js';
import { NewsPage } from './news-page.js';
import { bindMenuList } from './menu-nav.js';
import { closePanel, openPanel } from './panel-motion.js';
import { QUALITY_PROFILES, classifyGpuTier, gpuModel } from './graphics-settings.js';
import { GraphicsMenu } from './graphics-menu.js';
import { setRemapSuspended } from './input-remap.js';
import { decorateStaticKeys, formatPrompt, inputDevice, onInputDevice, padGlyph } from './key-glyphs.js';
import { gamePrefs } from './game-prefs.js';
import { SAVES_ENABLED } from './game-save.js';
import { formatNumber, onLanguageChange, say, t, words } from './i18n/index.js';
import { localName } from './i18n/names.js';

export class UI {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.shipHud = new ShipHUD({ externalTick: true });
    const $ = (id) => document.getElementById(id);
    this.els = {
      system: $('sys-name'),
      hint: $('hint'), land: $('land-btn'), crosshair: $('crosshair'),
      zoomIndicator: $('zoom-indicator'),
      interactPrompt: $('interact-prompt'),
      fade: $('fade'), stats: $('stats'), devFps: $('dev-fps'),
      loading: $('loading'), loadingText: $('loading-text'), loadingPercent: $('loading-percent'),
      altitude: $('flight-telemetry'),
      altitudeValue: $('altitude-value'), altitudeUnit: $('altitude-unit'),
      speedValue: $('speed-value'), speedUnit: $('speed-unit'),
      headingCardinal: $('heading-cardinal'), headingDegrees: $('heading-degrees'),
      sightMarker: $('sight-marker'), destinationMarker: $('destination-marker'), destinationMarkerName: $('destination-marker-name'),
      destinationMarkerDistance: $('destination-marker-distance'),
      routeChoice: $('route-choice'), routeChoiceName: $('route-choice-name'),
      routeWarp: $('route-warp-btn'), routeRift: $('route-rift-btn'), routeCancel: $('route-cancel-btn'),
      brandSystem: $('brand-system'),
      networkNotice: $('network-notice'), performanceNotice: $('performance-notice'), hero: $('hero-overlay'), heroStart: $('hero-start-btn'),
      heroSettings: $('hero-settings-btn'), pauseSettings: $('pause-settings-btn'),
      graphicsPanel: $('graphics-settings-panel'),
      graphicsGpu: $('graphics-gpu'), graphicsBackend: $('graphics-backend'),
      graphicsGpuAlert: $('graphics-gpu-alert'), graphicsPerfBtn: $('graphics-perf-tutorial-btn'),
      graphicsRestartMask: $('graphics-restart-mask'),
      heroSplash: $('hero-splash'),
      heroPerfHint: $('hero-perf-hint'), perfTutorial: $('perf-tutorial'), perfTutorialClose: $('perf-tutorial-close'),
      arrivalTitle: $('arrival-title'), arrivalKicker: $('arrival-kicker'),
      arrivalName: $('arrival-name'), arrivalSystem: $('arrival-system'),
      heroBuild: $('hero-build'),
      driveMode: $('drive-mode'), driveSpeed: $('drive-speed'), driveBoost: $('drive-boost'), driveAtmo: $('drive-atmo'),
      driveSpeedFill: $('drive-speed-fill'), driveBoostFill: $('drive-boost-fill'), driveAtmoFill: $('drive-atmo-fill'),
      pulseFuel: $('pulse-fuel'),
      timeWarp: $('time-warp-indicator'), timeWarpLabel: $('time-warp-label'),
      timeWarpProgress: $('time-warp-progress'), timeWarpRate: $('time-warp-rate'),
    };
    const playUiSound = (name) => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
    this._playUiSound = playUiSound;
    this.els.land.addEventListener('pointerenter', () => playUiSound('ui_hover'));
    this.els.land.addEventListener('click', () => { playUiSound('ui_click'); this.cb.onLand && this.cb.onLand(); });
    this._routeSelectedIndex = 0;
    this._routeCards = [this.els.routeWarp, this.els.routeRift].filter(Boolean);
    this._selectRouteCard = (index, { sound = true, focus = false } = {}) => {
      if (!this._routeCards.length) return;
      const next = (index + this._routeCards.length) % this._routeCards.length;
      const changed = next !== this._routeSelectedIndex;
      this._routeSelectedIndex = next;
      this._routeCards.forEach((btn, i) => btn.classList.toggle('is-selected', i === next));
      if (changed && sound) playUiSound('ui_hover');
      if (focus) this._routeCards[next]?.focus({ preventScroll: true });
    };
    this._routeCards.forEach((btn, index) => {
      btn.addEventListener('pointerenter', () => this._selectRouteCard(index));
      btn.addEventListener('focus', () => this._selectRouteCard(index, { sound: false }));
    });
    this.els.routeWarp.addEventListener('click', () => { playUiSound('ui_click'); this.cb.onRouteWarp?.(); });
    this.els.routeRift.addEventListener('click', () => { playUiSound('ui_click'); this.cb.onRouteRift?.(); });
    this.els.routeCancel.addEventListener('pointerenter', () => playUiSound('ui_hover'));
    this.els.routeCancel.addEventListener('click', () => { playUiSound('ui_click'); this.cb.onRouteCancel?.(); });
    const foldNav = $('fold-nav');
    this._foldNav = ({ detail }) => {
      const open = detail.phase === 'open';
      foldNav.hidden = detail.phase === 'clear';
      foldNav.dataset.phase = detail.phase;
      if (foldNav.hidden) return;
      say($('fold-state'), () => (open ? t('fold.open') : t('fold.locating')));
      const [target, ...system] = (detail.label || '').split(' · ');
      say($('fold-target'), () => localName(target));
      say($('fold-system'), () => localName(system.join(' · ')));
    };
    this._abortFold = () => window.dispatchEvent(new Event('cancel-fold-route'));
    window.addEventListener('fold-nav', this._foldNav);
    $('fold-abort').addEventListener('click', this._abortFold);
    this.els.heroStart.addEventListener('click', () => {
      if (this.els.hero.classList.contains('hero-leaving')) return;
      this.hideHero();
      this.cb.onStart?.();
      window.dispatchEvent(new CustomEvent('game-user-start'));
    });
    this.els.heroContinue = $('hero-continue-btn');
    this.els.heroContinue?.addEventListener('click', () => {
      if (this.els.hero.classList.contains('hero-leaving') || this.els.heroContinue.disabled) return;
      this.hideHero();
      this.cb.onContinue?.();
      window.dispatchEvent(new CustomEvent('game-user-start'));
    });
    this.els.heroSettings?.addEventListener('click', () => this.showGraphicsSettings(true));
    this.els.pauseSettings?.addEventListener('click', () => this.showGraphicsSettings(true));
    // Prompts redraw their key glyphs when bindings or the input device change.
    const hudKeys = { 'ship-hud-key-lmb': '[LMB]', 'ship-hud-key-rmb': '[RMB]', 'ship-hud-key-ws': '[W/S]', 'ship-hud-key-space': '[SPACE]', 'ship-hud-key-g': '[G]' };
    const redrawPrompts = () => {
      for (const [id, token] of Object.entries(hudKeys)) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = formatPrompt(token);
      }
      this.shipHud?.captions.redraw();
      this.shipHud?.redrawDrive();
      if (this._hint) this.els.hint.innerHTML = formatPrompt(this._hintText = words(this._hint));
      if (this._interactPrompt && this.els.interactPrompt) this.els.interactPrompt.innerHTML = formatPrompt(words(this._interactPrompt));
    };
    onLanguageChange(() => {
      decorateStaticKeys();
      redrawPrompts();
      if (this._zoomIndicator) { const html = this._zoomIndicator; this._zoomIndicator = null; this.setZoomIndicator(html); }
      if (this._graphicsArgs) this.setGraphicsSettings(...this._graphicsArgs);
      if (this._perfHintArgs) this.setHeroPerfHint(...this._perfHintArgs);
    });
    decorateStaticKeys();
    onInputDevice(redrawPrompts);
    gamePrefs.subscribe(redrawPrompts);
    // Key capture and menu hotkeys read physical keys while settings are open.
    setRemapSuspended(() => this.els.graphicsPanel?.classList.contains('hidden') === false);
    if (this.els.graphicsPanel) {
      this.graphicsMenu = new GraphicsMenu(this.els.graphicsPanel, playUiSound,
        settings => this.cb.onApplyGraphics?.(settings), () => this.showGraphicsSettings(false));
    }
    if (this.els.heroPerfHint) {
      this.els.heroPerfHint.addEventListener('pointerenter', () => playUiSound('ui_hover'));
      this.els.heroPerfHint.addEventListener('click', () => {
        playUiSound('ui_click');
        this.showPerfTutorial(true, { opener: this.els.heroPerfHint });
      });
    }
    if (this.els.graphicsPerfBtn) {
      this.els.graphicsPerfBtn.addEventListener('pointerenter', () => playUiSound('ui_hover'));
      this.els.graphicsPerfBtn.addEventListener('click', () => {
        playUiSound('ui_click');
        this.showPerfTutorial(true, { opener: this.els.graphicsPerfBtn });
      });
    }
    if (this.els.perfTutorialClose) {
      this.els.perfTutorialClose.addEventListener('pointerenter', () => playUiSound('ui_hover'));
      this.els.perfTutorialClose.addEventListener('click', () => { playUiSound('ui_click'); this.showPerfTutorial(false); });
    }
    if (this.els.perfTutorial) {
      // Click on the backdrop (not the panel) closes the dialog.
      this.els.perfTutorial.addEventListener('click', (e) => {
        if (e.target === this.els.perfTutorial) this.showPerfTutorial(false);
      });
    }
    this._modalKey = (e) => {
      if (e.key === 'Escape' && this.els.perfTutorial && !this.els.perfTutorial.classList.contains('hidden')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        playUiSound('ui_click');
        this.showPerfTutorial(false);
        return;
      }
      if (this.els.graphicsPanel && !this.els.graphicsPanel.classList.contains('hidden')) {
        e.stopImmediatePropagation();
        if (this.els.perfTutorial?.classList.contains('hidden') !== false) this.graphicsMenu.key(e);
        else if (e.key === 'Tab') {
          e.preventDefault();
          this.els.perfTutorialClose?.focus();
        }
        return;
      }
      if (this._heroKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (this.els.routeChoice && !this.els.routeChoice.classList.contains('hidden')) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._selectRouteCard(0, { focus: true });
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._selectRouteCard(1, { focus: true });
        } else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._routeCards[this._routeSelectedIndex]?.click();
        }
      }
    };
    window.addEventListener('keydown', this._modalKey, true);
    // Pre-hero title card: click / Enter / Space dissolves into the hero. The
    // loading veil draws the same card above it until bootstrap finishes.
    if (this.els.heroSplash) {
      this.els.heroSplash.addEventListener('click', () => this.hideSplash());
      this.els.heroSplash.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.hideSplash(); }
      });
    }
    this.news = new NewsPage($('hero-news-btn'));
    this.heroMenu = bindMenuList(document.querySelector('.hero-menu'));
    this.pauseMenu = bindMenuList(document.querySelector('.pause-actions'));
    // A clicked link would keep focus, and the next Enter would open it again.
    for (const link of document.querySelectorAll('.repo-link')) {
      link.addEventListener('mousedown', (e) => e.preventDefault());
      link.addEventListener('click', () => playUiSound('ui_click'));
    }
  }

  setSystem(name) {
    say(this.els.system, () => localName(name));
    if (this.els.brandSystem) say(this.els.brandSystem, () => localName(name));
  }

  setAltitude(alt, speed, reference = t('hud.altitudeSurface')) {
    const label = document.getElementById('altitude-reference');
    if (label) { delete label.dataset.i18n; this._setText(label, reference); }
    if (alt == null) {
      this._setText(this.els.altitudeValue, '—');
      this._setText(this.els.altitudeUnit, '');
      return;
    }
    this._setText(this.els.altitudeValue, alt >= 1e6 ? formatNumber(Math.round(alt / 1000))
      : alt > 9999 ? (alt / 1000).toFixed(1) : alt.toFixed(0));
    this._setText(this.els.altitudeUnit, alt > 9999 ? 'km' : 'm');
  }

  setFlightTelemetry({ speed = 0, speedLimit = 1, boost = 0, atmosphere = 0,
    pulse = 0, pulseFuel = 100, pulseFuelMax = 100, pulseInfinite = false, pulseRecharging = false }) {
    const speedK = Math.max(0, Math.min(1, speed / Math.max(1, speedLimit)));
    const boostK = Math.max(0, Math.min(1, boost));
    const atmoK = Math.max(0, Math.min(1, atmosphere));
    const pulseK = Math.max(0, Math.min(1, pulse));
    this._setText(this.els.driveMode, pulseK > 0.12 ? t('drive.pulseDrive') : boostK > 0.12 ? t('drive.boost') : atmoK > 0.42 ? t('drive.inAir') : t('drive.cruising'));
    this._setText(this.els.driveSpeed, speed > 1000 ? `${(speed / 1000).toFixed(1)} km/s` : `${speed.toFixed(0)} m/s`);
    this._setText(this.els.driveBoost, pulseK > 0.12
      ? `${t('hud.pulse')} ${Math.round(pulseK * 100)}%`
      : boostK > 0.12 ? `${t('drive.boost')} ${Math.round(boostK * 100)}%` : t('drive.standby'));
    this._setText(this.els.driveAtmo, `${Math.round(atmoK * 100)}%`);
    if (this.els.driveSpeedFill) this.els.driveSpeedFill.style.width = `${Math.max(3, speedK * 100).toFixed(1)}%`;
    if (this.els.driveBoostFill) this.els.driveBoostFill.style.width = `${(Math.max(boostK, pulseK) * 100).toFixed(1)}%`;
    if (this.els.driveAtmoFill) this.els.driveAtmoFill.style.width = `${(atmoK * 100).toFixed(1)}%`;
    // ShipHUD is the single owner of the speed and pulse readouts.
    this.shipHud.setTelemetry({ speed, speedLimit, boost, pulse, pulseFuel, pulseFuelMax, pulseInfinite, pulseRecharging });
    this.shipHud.tick(performance.now());
  }

  setCockpitView(active) { this.shipHud.setCockpitView(active); }

  _setText(el, value) { if (el && el.textContent !== value) el.textContent = value; }

  setHeading(degrees) {
    const d = ((degrees % 360) + 360) % 360;
    const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    this._setText(this.els.headingCardinal, names[Math.round(d / 45) % 8]);
    this._setText(this.els.headingDegrees, `${String(Math.round(d)).padStart(3, '0')}°`);
  }

  setHudMode(mode) {
    const body = document.body;
    body.classList.toggle('ui-walk', mode === 'walk');
    body.classList.toggle('ui-shipwalk', mode === 'shipwalk');
    body.classList.toggle('ui-skydive', mode === 'skydive');
    body.classList.toggle('ui-cinematic-landing', mode === 'cinematic-landing');
    body.classList.toggle('ui-space', mode === 'space');
  }

  // Hints and prompts that stay up may be passed as functions, so that they
  // can be worded again when the language changes.
  setHint(source, persistent = false) {
    const text = words(source);
    this._hint = source;
    if (this._hintText === text) return;
    this._hintText = text;
    clearTimeout(this._hintTimer);
    this.els.hint.innerHTML = formatPrompt(text);
    this.els.hint.classList.toggle('hidden', !text);
    this.els.hint.classList.remove('hint-faded');
    if (text && !persistent) {
      this._hintTimer = setTimeout(() => this.els.hint.classList.add('hint-faded'), 8000);
    }
  }

  showLand(show, text = 'LAND') {
    if (!show) {
      this.els.land.classList.add('hidden');
      this._landHintUntil = 0;
      return;
    }
    const now = performance.now();
    if (!this._landHintUntil) this._landHintUntil = now + 5500;
    if (now > this._landHintUntil
        && !this.els.land.matches(':hover, [data-over], :focus-visible')) {
      this.els.land.classList.add('hidden');
      return;
    }
    this._landText = text;
    say(this.els.land, () => formatPrompt(text.startsWith('FLOAT') ? t('prompt.landWater')
      : text.startsWith('HOVER_RUGGED') ? t('prompt.hoverRugged')
      : text.startsWith('LAND') ? t('prompt.autoland')
      : text), 'innerHTML');
    this.els.land.classList.toggle('hidden', !show);
  }

  // Contextual F/E prompt inside the ship (sit down / ramp / exit). Empty
  // string hides it; identical consecutive strings are cheap no-ops.
  setInteractPrompt(source) {
    const el = this.els.interactPrompt;
    if (!el) return;
    const text = words(source);
    this._interactPrompt = source;
    if (this._interactText === text) return;
    this._interactText = text;
    el.innerHTML = formatPrompt(text);
    el.classList.toggle('hidden', !text);
  }

  setZoomIndicator(html) {
    const el = this.els.zoomIndicator;
    if (!el) return;
    const pad = inputDevice() === 'pad';
    if (this._zoomIndicator === html && this._zoomPad === pad) return;
    this._zoomIndicator = html;
    this._zoomPad = pad;
    // A controller resets the zoom with the map button held and R3.
    el.innerHTML = pad && html
      ? html.replace(t('zoom.reset'), t('zoom.resetPad', { view: `<span class="kg">${padGlyph('VIEW')}</span>`, stick: `<span class="kg">${padGlyph('RS')}</span>` }))
      : html;
    el.classList.toggle('hidden', !html);
  }

  showHero(show = true, { fromSplash = false } = {}) {
    const hero = this.els.hero;
    hero.classList.toggle('hidden', !show);
    hero.classList.remove('hero-leaving');
    // Hides every piece of flight chrome while the start page owns the screen.
    document.body.classList.toggle('hero-active', show);
    if (this.els.heroBuild) this.els.heroBuild.textContent = document.getElementById('version')?.textContent || '—';
    if (show && fromSplash) {
      // The splash hand-off animates the card itself; no overlay fade.
      hero.classList.add('hero-entering', 'hero-settling', 'hero-over-splash');
      queueMicrotask(() => this._heroDefault().focus({ preventScroll: true }));
    } else if (show) {
      // Fade the overlay in (used when dissolving from the splash). hero-faded
      // holds opacity 0 for one committed frame before the transition fires.
      hero.classList.add('hero-faded');
      requestAnimationFrame(() => requestAnimationFrame(() => hero.classList.remove('hero-faded')));
      queueMicrotask(() => this._heroDefault().focus());
    } else {
      hero.classList.remove('hero-faded');
    }
  }

  // Pre-hero title card. Shown behind the loading veil at init and drawn
  // identically to it, so lifting the veil is invisible apart from the status
  // line changing to "点击进入". Deliberately static.
  showSplash(show = true) {
    const splash = this.els.heroSplash;
    if (!splash || !show) return;
    document.body.classList.add('hero-active');
    document.body.classList.remove('hud-cloaked');
    splash.classList.remove('hidden', 'splash-leaving');
  }

  hideSplash() {
    const splash = this.els.heroSplash;
    if (!splash || splash.classList.contains('hidden')) return;
    const from = splash.querySelector('.title-card')?.getBoundingClientRect();
    splash.classList.add('splash-leaving');
    this.showHero(true, { fromSplash: true });
    // One object from boot to menu: the hero card starts exactly where the
    // splash card sits (FLIP), above the fading splash plate, then glides to
    // its resting place while the menu unfolds under the bar.
    const hero = this.els.hero;
    const card = hero.querySelector('.hero-card');
    const beginEntrance = () => {
      hero.classList.remove('hero-entering');
      clearTimeout(this._heroSettleTimer);
      this._heroSettleTimer = setTimeout(() => hero.classList.remove('hero-settling', 'hero-over-splash'), 1500);
    };
    if (from && card) {
      const to = card.getBoundingClientRect();
      card.style.transition = 'none';
      card.style.transform = `translate(${(from.left - to.left).toFixed(1)}px, ${(from.top - to.top).toFixed(1)}px)`;
      splash.querySelector('.title-card').style.visibility = 'hidden';
      void card.offsetWidth;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        card.style.transition = '';
        card.style.transform = '';
        beginEntrance();
      }));
    } else {
      beginEntrance();
    }
    // First user gesture — unlock audio so the hero start page has sound.
    this.cb.onEnterHero?.();
    setTimeout(() => {
      splash.classList.add('hidden');
      splash.classList.remove('splash-leaving');
      const splashCard = splash.querySelector('.title-card');
      if (splashCard) splashCard.style.visibility = '';
    }, 620);
  }

  // Lifts a chrome-hiding state (hero-active / travel-cinematic) with a fade
  // instead of a snap. Adds a one-frame opacity cloak so the display:none ->
  // display:block switch happens while opacity is 0, then removes the cloak on
  // the next frame so the .8s opacity transition fires.
  _revealChrome(hidingClass) {
    const body = document.body;
    body.classList.remove('hud-cloaked');
    if (!body.classList.contains(hidingClass)) return;
    body.classList.add('hud-cloaked');
    body.classList.remove(hidingClass);
    requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('hud-cloaked')));
  }

  // The arrow keys on the title: across to what is new and back, and down to whatever stands under
  // the list. Within the list they belong to src/menu-nav.js.
  _heroKey(e) {
    const { hero } = this.els, at = document.activeElement, dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key];
    if (!dir || !hero || hero.matches('.hidden, .hero-leaving') || document.body.classList.contains('menu-page-open') || at && at !== document.body && !hero.contains(at)) return false;
    if ([this.els.graphicsPanel, this.els.perfTutorial].some((over) => over && !over.classList.contains('hidden'))) return false;
    const held = hero.contains(at) ? at : this._heroDefault(), row = held.matches('.menu-item'), across = dir === 'left' || dir === 'right';
    if (held.matches('.hero-news') && !across) return false;
    const to = held.matches('.hero-news') && dir === 'left' ? hero.querySelector('.hero-menu .is-current') : spatialTarget(held, dir, across ? hero : hero.querySelector('.hero-card'));
    if (!to || row && to.matches('.menu-item')) return false;
    this._playUiSound('ui_hover'); focusEl(to); return true;
  }

  // Keep the HUD off until the opening camera has yielded to player input.
  revealChrome() { this._revealChrome('hero-active'); }

  _heroDefault() {
    const resume = this.els.heroContinue;
    return resume && !resume.disabled ? resume : this.els.heroStart;
  }

  // Title-screen "继续航行": enabled with a one-line summary of the save.
  setContinue(label) {
    const button = this.els.heroContinue;
    if (!button) return;
    // Saves are sealed for now: the title menu offers only a fresh voyage.
    button.classList.toggle('hidden', !SAVES_ENABLED);
    button.disabled = !label || !SAVES_ENABLED;
    button.setAttribute('aria-disabled', String(button.disabled));
    say(button.querySelector('small'), label || (() => t('menu.noSave')));
  }

  // Arrival title: where the player now stands.
  showLocation({ eyebrow = () => t('arrival.location'), title, sub = '' }) {
    const card = document.getElementById('location-card');
    if (!card || !title) return;
    this.shipHud.captions.hush(6.4);
    say(card.querySelector('.location-eyebrow span'), eyebrow);
    say(card.querySelector('strong'), title);
    say(card.querySelector('small'), sub);
    card.classList.remove('hidden', 'is-shown', 'is-leaving');
    void card.offsetWidth;
    card.classList.add('is-shown');
    clearTimeout(this._locationTimer);
    clearTimeout(this._locationHide);
    this._locationTimer = setTimeout(() => {
      card.classList.add('is-leaving');
      this._locationHide = setTimeout(() => card.classList.add('hidden'), 1200);
    }, 5200);
  }

  /** The name of the game over the first flight out of the port; the instruments come on when it has gone. */
  showFilmTitle() {
    const card = document.getElementById('film-title'), up = (on) => { this.titleUp = on; document.body.classList.toggle('title-up', on); };
    if (!card) return;
    card.classList.remove('hidden', 'is-shown'); void card.offsetWidth;
    card.classList.add('is-shown'); up(true); this.shipHud.captions.hush(5.9);
    clearTimeout(this._titleTimer);
    this._titleTimer = setTimeout(() => { up(false); this._titleTimer = setTimeout(() => card.classList.add('hidden'), 1500); }, 5900);
  }

  flashSaved() {
    const el = document.getElementById('save-indicator');
    if (!el) return;
    el.classList.remove('hidden', 'is-shown');
    void el.offsetWidth;
    el.classList.add('is-shown');
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // Start button: fade the overlay out, then hand off to the cinematic start.
  // hero-active stays until revealChrome() lifts it at the hand-off.
  hideHero() {
    const hero = this.els.hero;
    hero.classList.add('hero-leaving');
    const finish = () => {
      hero.classList.add('hidden');
      hero.classList.remove('hero-faded');
    };
    const fade = hero.getAnimations().find(animation => animation.transitionProperty === 'opacity');
    if (fade) fade.finished.then(finish, finish);
    else finish();
  }

  setTimeWarp(show, { label = '', progress = 0, scale = 60 } = {}) {
    this.els.timeWarp.classList.toggle('hidden', !show);
    if (!show) return;
    say(this.els.timeWarpLabel, label);
    this.els.timeWarpProgress.style.width = `${Math.max(0, Math.min(100, progress * 100)).toFixed(1)}%`;
    const rate = scale >= 1000 ? `${(scale / 1000).toFixed(scale >= 10000 ? 0 : 1)}k` : Math.round(scale);
    this._setText(this.els.timeWarpRate, `×${rate}`);
  }

  setNetworkNotice({ state, partial, remaining }) {
    const notice = this.els.networkNotice;
    if (state === 'ok') {
      if (notice.dataset.state) {
        notice.classList.add('hidden');
        delete notice.dataset.state;
        notice.textContent = '';
      }
      return;
    }
    const left = remaining ? t('network.left', { mb: remaining }) : '';
    const key = state === 'slow' && partial ? 'partial' : state;
    this._setText(notice, t('network.' + key, { left }));
    if (notice.dataset.state === state) return;
    notice.dataset.state = state;
    notice.classList.remove('hidden');
  }

  setPerformanceNotice(source, timeout = 8000) {
    const text = words(source);
    clearTimeout(this._performanceNoticeTimer);
    clearTimeout(this._performanceNoticeFadeTimer);
    const notice = this.els.performanceNotice;
    say(notice, source || '');
    notice.classList.toggle('hidden', !text);
    notice.classList.remove('notice-fade');
    if (!text || timeout <= 0) return;
    this._performanceNoticeTimer = setTimeout(() => {
      notice.classList.add('notice-fade');
      this._performanceNoticeFadeTimer = setTimeout(() => notice.classList.add('hidden'), 700);
    }, timeout);
  }

  // Surfaces an inline hint on the hero start page when a low-power GPU is
  // detected. The hint is clickable and opens a short Windows graphics-setup
  // tutorial so the player can switch the browser to its discrete GPU before
  // the first frame. gpuName and quality customize the subtitle copy.
  setHeroPerfHint(visible, gpuName = '', { quality = 'auto' } = {}) {
    const hint = this.els.heroPerfHint;
    if (!hint) return;
    this._perfHintArgs = [visible, gpuName, { quality }];
    if (visible) {
      const sub = hint.querySelector('.hero-perf-hint-sub');
      const isKnownGpu = !gpuName || /Intel|AMD|Radeon|UHD|HD\s*Graphics|Iris|SwiftShader|llvmpipe|softpipe|lavapipe|Basic Render|WARP/i.test(gpuName);
      if (sub) {
        delete sub.dataset.i18n;
        sub.textContent = quality === 'performance'
          ? t('perf.hintOnPerformance')
          : quality === 'balanced' || quality === 'high' || quality === 'ultra'
            ? t('perf.hintAboveAdvice')
            : isKnownGpu
              ? t('perf.hintSlow')
              : t('perf.hintLimited');
      }
    }
    hint.classList.toggle('hidden', !visible);
  }

  showPerfTutorial(show = true, { opener = null } = {}) {
    const dialog = this.els.perfTutorial;
    if (!dialog) return;
    if (show) this._perfTutorialOpener = opener || document.activeElement;
    (show ? openPanel : closePanel)(dialog, { kind: 'notice' });
    if (show) {
      queueMicrotask(() => this.els.perfTutorialClose?.focus());
    } else if (this._perfTutorialOpener?.isConnected && this._perfTutorialOpener.offsetParent !== null) {
      this._perfTutorialOpener.focus();
      this._perfTutorialOpener = null;
    } else if (this.els.heroPerfHint && !this.els.hero?.classList.contains('hidden')) {
      this.els.heroPerfHint.focus();
    }
  }

  setGraphicsSettings(settings, profile, device = {}) {
    const { gpu = '', lowPowerGpu = false, recommendedQuality = profile.id, renderScale } = device;
    const panel = this.els.graphicsPanel;
    if (!panel) return;
    this._graphicsArgs = [settings, profile, device];
    this.graphicsMenu.configure(settings, recommendedQuality, classifyGpuTier(gpu) !== 'unknown', renderScale);
    this._setText(this.els.graphicsGpu, gpuModel(gpu) || t('perf.unknownGpu'));
    this._setText(this.els.graphicsBackend, `WebGPU   /   ${t('perf.recommended', { tier: QUALITY_PROFILES[recommendedQuality].label })}`);
    if (this.els.graphicsGpuAlert) {
      this.els.graphicsGpuAlert.classList.toggle('hidden', !lowPowerGpu);
      const alertSub = document.getElementById('graphics-gpu-alert-sub');
      if (alertSub && lowPowerGpu) {
        delete alertSub.dataset.i18n;
        alertSub.textContent = t('perf.alertIntegrated');
      }
    }
  }

  showGraphicsSettings(show = true) {
    const panel = this.els.graphicsPanel;
    if (!panel) return;
    (show ? openPanel : closePanel)(panel, { kind: 'page' });
    this.els.heroSettings?.setAttribute('aria-expanded', String(show));
    this.els.pauseSettings?.setAttribute('aria-expanded', String(show));
    if (show) {
      this.graphicsMenu.open();
    } else {
      const pauseOpen = document.getElementById('pause-overlay')?.classList.contains('hidden') === false;
      (pauseOpen ? this.els.pauseSettings : this.els.heroSettings)?.focus();
    }
  }

  setWarpPreparing(preparing) {
    const button = this.els.routeWarp;
    const label = button.querySelector('.route-card-index');
    if (!label) return;
    say(label, preparing ? () => t('route.syncing') : '01 // AUTO TRANSIT');
    button.setAttribute('aria-busy', String(preparing));
  }

  showRouteChoice(show, name = '') {
    this.setWarpPreparing(false);
    document.body.classList.toggle('route-choice-active', show);
    (show ? openPanel : closePanel)(this.els.routeChoice, { kind: 'route' });
    if (show) {
      say(this.els.routeChoiceName, () => localName(name) || t('route.unnamed'));
      this._selectRouteCard(0, { sound: false });
    }
  }


  setFoldActivity(text) {
    say(document.getElementById('fold-state'), text);
  }

  beginTravel() {
    clearTimeout(this._arrivalTimer);
    clearTimeout(this._arrivalHideTimer);
    this.els.arrivalTitle.classList.add('hidden');
    this.els.arrivalTitle.classList.remove('arrival-visible');
    // Cancel any in-flight chrome reveal so the cloak does not linger across
    // the next travel cycle.
    document.body.classList.remove('hud-cloaked');
    document.body.classList.add('travel-cinematic');
  }

  /** struck: it comes with the blow of stopping dead, all at once, and is gone again soon after the helm is back. */
  showArrival(name, systemName = '', kicker = () => t('arrival.kicker'), { struck = false } = {}) {
    clearTimeout(this._arrivalTimer);
    clearTimeout(this._arrivalHideTimer);
    cancelAnimationFrame(this._arrivalRaf);
    document.body.classList.add('travel-cinematic');
    this.shipHud.captions.hush(0);
    say(this.els.arrivalKicker, kicker);
    say(this.els.arrivalName, () => localName(name || systemName) || t('arrival.unknown'));
    say(this.els.arrivalSystem, () => (systemName && systemName !== name ? localName(systemName) : t('arrival.confirmed')));
    this.els.arrivalTitle.classList.remove('hidden');
    this.els.arrivalTitle.classList.remove('arrival-visible');
    this.els.arrivalTitle.classList.toggle('is-struck', struck);
    if (struck) { this.els.arrivalTitle.classList.add('arrival-visible'); }
    else this._arrivalRaf = requestAnimationFrame(() => this.els.arrivalTitle.classList.add('arrival-visible'));
    this._arrivalTimer = setTimeout(() => {
      this.els.arrivalTitle.classList.remove('arrival-visible');
      this._arrivalHideTimer = setTimeout(() => {
        this.els.arrivalTitle.classList.add('hidden');
        // Cockpit chrome fades back in as the arrival title clears, instead
        // of snapping on at the end of the travel cinematic.
        this._revealChrome('travel-cinematic');
      }, struck ? 340 : 700);
    }, struck ? 2300 : 2800);
  }

  endTravel() {
    clearTimeout(this._arrivalTimer);
    clearTimeout(this._arrivalHideTimer);
    cancelAnimationFrame(this._arrivalRaf);
    this.els.arrivalTitle.classList.add('hidden');
    this.els.arrivalTitle.classList.remove('arrival-visible');
    this._revealChrome('travel-cinematic');
  }

  /** hidden: behind the instruments, as one sits before them. */
  setDestinationMarker({ show = false, name = '', distance = '', x = 0, y = 0, out = false, turn = 0, hidden = false } = {}) {
    const marker = this.els.destinationMarker, mark = this.shipHud?.mark;
    marker.classList.toggle('hidden', !show);
    if (mark) { mark.x = x - innerWidth / 2; mark.y = show ? y - innerHeight / 2 : -1e4; }
    if (!show) return;
    this._placeMark(marker, x, y, out, turn);
    this._setText(this.els.destinationMarkerName, name);
    this._setText(this.els.destinationMarkerDistance, distance);
    this._clearWords(marker, x, y, out, hidden);
  }

  // Out of the picture a mark is an arrow at the edge (screen-mark.js); on the right its words go inwards
  _placeMark(marker, x, y, out, turn) {
    marker.style.left = `${x}px`; marker.style.top = `${y}px`; marker.style.setProperty('--turn', `${turn}rad`);
    marker.classList.toggle('is-out', out); marker.classList.toggle('is-right', out && x > innerWidth / 2);
  }

  // The words of a mark keep off those of the instruments (wordSide). Looked at a few times a second.
  _clearWords(marker, x, y, out, hidden) {
    const now = performance.now(); marker.classList.toggle('is-behind', hidden && !out);
    if (now - (this._wordsAt ?? 0) > 120) {
      this._wordsAt = now; this._instruments ??= ['ship-hud-drive', 'ship-hud-altitude', 'ship-hud-speed', 'ship-hud-pulse', 'ship-hud-gun', 'ship-hud-boost', 'flight-drive'].map((id) => document.getElementById(id)).filter(Boolean);
      const taken = this._instruments.filter((e) => !e.classList.contains('is-out') && e.textContent && e.offsetParent).map((e) => e.getBoundingClientRect()).filter(({ width }) => width > 4);
      this._words = out ? '' : wordSide({ x, y, w: marker.offsetWidth, h: marker.offsetHeight }, taken, this._words);
    }
    marker.classList.toggle('is-left', this._words === 'left'); marker.classList.toggle('is-bare', this._words === 'bare');
  }

  /** Something come upon ahead, which is not where one is bound. */
  setSightMarker({ show = false, name = '', distance = '', x = 0, y = 0, out = false, turn = 0 } = {}) {
    const { sightMarker: marker } = this.els;
    marker.classList.toggle('hidden', !show); if (!show) return;
    this._placeMark(marker, x, y, out, turn);
    this._setText(marker.children[1], name); this._setText(marker.children[2], distance);
  }

  setCrosshair(show) { this.els.crosshair.classList.toggle('hidden', !show); }

  fadeTo(opacity, color = '#000', ms = 600) {
    const f = this.els.fade;
    f.style.transitionDuration = ms + 'ms';
    f.style.background = color;
    f.style.opacity = opacity;
  }

  setLoading(show, text) {
    this.els.loading.classList.toggle('hidden', !show);
    if (text) say(this.els.loadingText, text);
  }

  // How far the game is with its opening, 0..1 (main.js, every frame). While
  // it opens, the card in index.html has the bar and makes it move.
  setLoadingProgress(progress) {
    if (window.deepSpaceBoot?.at(progress)) return;
    const p = Math.max(0, Math.min(1, progress));
    if (this._loadingProgress === p) return;
    this._loadingProgress = p;
    this.els.loading.style.setProperty('--loading-progress', p.toFixed(4));
    if (this.els.loadingPercent) this.els.loadingPercent.textContent = `${Math.floor(p * 100)}%`;
  }

  setStats(text) { this.els.stats.textContent = text; }

  setDevFps(fps) { this.els.devFps.textContent = `${Math.max(0, Math.round(fps))} FPS`; }

  // Release every pending timer / rAF the HUD scheduled. The HUD itself is
  // a singleton for the page lifetime; dispose() is for hot-reload and
  // context-loss recovery where the universe is rebuilt but the DOM nodes
  // stick around. DOM listeners attached in the constructor are on those
  // persistent nodes and intentionally left intact — a future UI instance
  // would rebind to the same elements.
  dispose() {
    window.removeEventListener('keydown', this._modalKey, true);
    window.removeEventListener('fold-nav', this._foldNav);
    document.getElementById('fold-abort').removeEventListener('click', this._abortFold);
    clearTimeout(this._hintTimer);
    clearTimeout(this._performanceNoticeTimer);
    clearTimeout(this._performanceNoticeFadeTimer);
    clearTimeout(this._arrivalTimer);
    clearTimeout(this._arrivalHideTimer);
    cancelAnimationFrame(this._arrivalRaf);
    this._hint = null;
  }

}
