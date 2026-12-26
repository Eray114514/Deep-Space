// Interactive UI controller for HALCYON VII's onboard Ship Radio:
// - HUD entry button (#ship-radio-btn) & floating top-right now-playing deck (#ship-radio-mini)
// - Full left-docked console drawer (#ship-radio-panel) with cover art read directly
//   from each MP3's embedded ID3v2 APIC tag, timeline scrubbing, shuffle/sequential/
//   repeat-one modes, volume/mute, hi-fi/cabin EQ, live spectrum, playlist & lyrics.

import { formatRadioTime } from './radio.js';
import { inputDevice, onInputDevice, padGlyph } from './key-glyphs.js';
import { BUTTON_INDEX as I, buttonLabel } from './pad-bindings.js';
import { pad as padState, registerPadSurface } from './pad-state.js';
import { applyDom, onLanguageChange, say, t } from './i18n/index.js';

// Controller buttons the drawer answers itself (src/gamepad.js hands it the
// pad while it is the topmost menu). MENU stays with the generic layer, which
// sends Escape and so closes the drawer like the keyboard does.
const PAD_OWNED = [I.A, I.B, I.X, I.Y, I.LB, I.RB, I.LT, I.RT, I.VIEW, I.LS, I.RS, I.UP, I.DOWN, I.LEFT, I.RIGHT];
const STICK_ON = 0.55;
const STICK_OFF = 0.38;

// One step on press, then a repeat that speeds up while held.
function padRepeater() {
  let dir = 0, next = 0, count = 0;
  return (d, now) => {
    if (!d) { dir = 0; return 0; }
    if (d !== dir) { dir = d; next = now + 340; count = 0; return d; }
    if (now < next) return 0;
    count++;
    next = now + Math.max(55, 120 - count * 10);
    return d;
  };
}

const MODE_META = {
  shuffle: { get label() { return t('radio.mode.shuffle'); }, get hint() { return t('radio.modeHint.shuffle'); } },
  sequential: { get label() { return t('radio.mode.sequential'); }, get hint() { return t('radio.modeHint.sequential'); } },
  'repeat-one': { get label() { return t('radio.mode.one'); }, get hint() { return t('radio.modeHint.one'); } },
};

const ICON_DISC = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
  <circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3"/>
</svg>`;

const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon class="fill-part" points="7,5 19,12 7,19"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="fill-part" x="6" y="5" width="4" height="14"/><rect class="fill-part" x="14" y="5" width="4" height="14"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="fill-part" x="5" y="5" width="2.4" height="14"/><polygon class="fill-part" points="19,5 9,12 19,19"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon class="fill-part" points="5,5 15,12 5,19"/><rect class="fill-part" x="16.6" y="5" width="2.4" height="14"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4h4v4M4 19l5.5-5.5M14.5 8.5L20 4M16 20h4v-4M4 5l16 15"/></svg>',
  sequential: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/></svg>',
  'repeat-one': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4M12 9.5v5M10.8 10.6L12 9.5"/></svg>',
  volOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon class="fill-part" points="4,9 9,9 14,5 14,19 9,15 4,15"/><path d="M17.5 8.5a5 5 0 0 1 0 7M20 6a8.5 8.5 0 0 1 0 12"/></svg>',
  volOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon class="fill-part" points="4,9 9,9 14,5 14,19 9,15 4,15"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
  acoustic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13v-2M7 16V8M11 19V5M15 15V9M19 17V7M22 13v-2"/></svg>',
  lyrics: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 11h12M4 16h14M4 20h9"/></svg>',
};

function playUiSound(name) {
  window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
}

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class ShipRadioUI {
  constructor({ radio, onOpen = null, onClose = null, onUserGesture = null } = {}) {
    this.radio = radio;
    this.onOpen = onOpen;
    this.onClose = onClose;
    this.onUserGesture = onUserGesture;

    this.isOpen = false;
    this.showLyrics = false;
    this.available = false;
    this.inRover = false;
    this.quiet = false;       // the dash in front of the driver shows what is on
    this.cursorIndex = Math.max(0, radio.tracks.findIndex((t) => t.id === radio.currentId));
    this._draggingSeek = false;
    this._dragRatio = 0;
    this._miniToastUntil = 0;
    this._miniToastTimer = null;
    this._specRaf = 0;
    this._lastSpecTick = 0;
    this._lastRenderedCoverId = null;
    this._lastRenderedLyricsKey = null;
    this._disposed = false;

    this._padV = padRepeater();
    this._padH = padRepeater();
    this._padStickY = 0;
    this._padScroll = 0;
    this._padVolume = null;

    this._mountDom();
    document.body.classList.add('radio-unavailable');
    this._bindEvents();
    this._unsubscribe = this.radio.subscribe((state, kind, detail) => this._onRadioUpdate(state, kind, detail));
    this._renderPadLegend();
    this._unsubscribeDevice = onInputDevice(() => {
      this._renderPadLegend();
      this.render(this.radio.getState());
    });
    registerPadSurface('radio', {
      panelElement: () => (this.isOpen ? this.els.panel : null),
      padFrame: (s, dt, now) => this.padFrame(s, dt, now),
    });
    this.render(this.radio.getState());
  }

  _mountDom() {
    // 1. HUD Entry Button (under #star-map-btn)
    const btn = document.createElement('button');
    btn.id = 'ship-radio-btn';
    btn.type = 'button';
    btn.dataset.i18nAria = 'radio.open';
    btn.innerHTML = '<span data-i18n="radio.title">舰载电台</span><kbd>N</kbd><i class="radio-btn-dot" aria-hidden="true"></i>';
    document.body.appendChild(btn);

    // 2. Floating Top-Right HUD Mini Now-Playing Deck
    const mini = document.createElement('button');
    mini.id = 'ship-radio-mini';
    mini.type = 'button';
    mini.className = 'is-hidden';
    mini.dataset.i18nAria = 'radio.mini';
    mini.innerHTML = `
      <div class="radio-mini-meta">
        <div class="radio-mini-kicker">
          <span class="radio-mini-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
          <span data-mini-kicker>RADIO // 101.3 MHz</span>
        </div>
        <div class="radio-mini-title" data-mini-title>—</div>
        <div class="radio-mini-sub">
          <span class="radio-mini-rail"><b data-mini-fill></b></span>
          <span data-mini-time>00:00 / 00:00</span>
        </div>
      </div>
      <div class="radio-mini-cover">
        ${ICON_DISC}
        <img data-mini-cover alt="" decoding="async" />
      </div>
    `;
    document.body.appendChild(mini);

    // 3. Backdrop Scrim
    const backdrop = document.createElement('div');
    backdrop.id = 'ship-radio-backdrop';
    backdrop.className = 'hidden';
    document.body.appendChild(backdrop);

    // 4. Left-Docked Console Panel (MENU language)
    const panel = document.createElement('section');
    panel.id = 'ship-radio-panel';
    panel.className = 'hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'ship-radio-title');

    const specBars = '<i></i>'.repeat(20);
    const rowsHtml = this.radio.tracks.map((track, i) => `
      <button type="button" class="radio-track-row" data-track-id="${escapeHtml(track.id)}" data-index="${i}">
        <span class="radio-track-index" data-row-index>${String(i + 1).padStart(2, '0')}</span>
        <span class="radio-row-thumb"><img data-row-cover="${escapeHtml(track.id)}" alt="" decoding="async" /></span>
        <span class="radio-row-meta">
          <span class="radio-row-title">${escapeHtml(track.title)}</span>
          <span class="radio-row-sub" data-row-sub="${i}"></span>
        </span>
        <span class="radio-row-dur">${formatRadioTime(track.duration)}</span>
      </button>
    `).join('');

    panel.innerHTML = `
      <header class="radio-header">
        <div class="radio-titleblock">
          <div class="radio-eyebrow">
            <span data-vessel>HALCYON VII // RADIO</span>
            <span class="radio-freq-badge" data-channel>CH 01</span>
            <span class="radio-freq-badge" data-freq>101.3 MHz</span>
          </div>
          <div class="radio-heading-row">
            <h2 id="ship-radio-title" data-i18n="radio.title">舰载电台</h2>
            <span class="radio-status-tag" data-status data-i18n="radio.standby">待机 · 场景配乐</span>
          </div>
        </div>
        <div class="radio-header-actions">
          <button type="button" class="radio-power-btn" data-action="power" aria-pressed="false" aria-label="开启或关闭电台（关闭恢复场景配乐）" data-i18n-aria="radio.powerAria">
            <i aria-hidden="true"></i><span data-power-label data-i18n="radio.powerOn">开启电台</span>
          </button>
          <button type="button" class="radio-close-btn" data-action="close" aria-label="关闭电台面板" data-i18n-aria="radio.closeAria">×</button>
        </div>
      </header>

      <div class="radio-deck">
        <div class="radio-now">
          <div class="radio-cover-frame">
            <div class="radio-cover-fallback">${ICON_DISC}</div>
            <img data-cover alt="歌曲封面" data-i18n-alt="radio.cover" decoding="async" />
          </div>
          <div class="radio-now-info">
            <div class="radio-now-top">
              <div class="radio-track-title" data-title>—</div>
              <div class="radio-track-sub" data-sub>—</div>
              <div class="radio-track-tags">
                <span class="radio-tag" data-genre>—</span>
                <span class="radio-tag" data-bpm>— BPM</span>
              </div>
            </div>
            <div class="radio-spectrum" data-spectrum aria-hidden="true">${specBars}</div>
          </div>
        </div>

        <div class="radio-progress-wrap">
          <div class="radio-scrubber" data-scrubber role="slider" tabindex="0"
               aria-label="播放进度" data-i18n-aria="radio.progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="radio-scrubber-rail">
              <div class="radio-scrubber-fill" data-scrub-fill></div>
              <div class="radio-scrubber-thumb" data-scrub-thumb></div>
            </div>
          </div>
          <div class="radio-time-row">
            <span data-elapsed>00:00</span>
            <span class="radio-bgm-hint" data-bgm-hint data-i18n="radio.takeover">开启电台后将接管场景 BGM</span>
            <span data-duration>00:00</span>
          </div>
        </div>

        <div class="radio-controls">
          <div class="radio-ctrl-group">
            <button type="button" class="radio-btn" data-action="mode" aria-label="切换播放模式 (R)" data-i18n-aria="radio.modeAria">
              <span data-mode-icon>${ICONS.shuffle}</span><span data-mode-label data-i18n="radio.mode.shuffle">随机</span>
            </button>
          </div>
          <div class="radio-ctrl-group is-center">
            <button type="button" class="radio-btn is-icon" data-action="prev" aria-label="上一首" data-i18n-aria="radio.prev">${ICONS.prev}</button>
            <button type="button" class="radio-btn is-play" data-action="play" aria-label="播放或暂停" data-i18n-aria="radio.playPause">${ICONS.play}</button>
            <button type="button" class="radio-btn is-icon" data-action="next" aria-label="下一首" data-i18n-aria="radio.next">${ICONS.next}</button>
          </div>
          <div class="radio-ctrl-group is-right">
            <button type="button" class="radio-btn" data-action="acoustic" aria-pressed="false" aria-label="切换高保真 / 座舱扬声器声场" data-i18n-aria="radio.acousticAria">
              ${ICONS.acoustic}<span data-acoustic-label data-i18n="radio.hifi">高保真</span>
            </button>
            <button type="button" class="radio-btn" data-action="lyrics" aria-pressed="false" aria-label="查看歌词 (L)" data-i18n-aria="radio.lyricsAria">
              ${ICONS.lyrics}<span data-i18n="radio.lyrics">歌词</span>
            </button>
          </div>
        </div>

        <div class="radio-volume-row">
          <button type="button" class="radio-btn is-icon" data-action="mute" aria-label="静音切换" data-i18n-aria="radio.mute">${ICONS.volOn}</button>
          <input type="range" class="radio-vol-slider" data-volume min="0" max="100" step="1" value="72" aria-label="电台音量" data-i18n-aria="radio.volume" />
          <span class="radio-vol-value" data-vol-value>72%</span>
        </div>
      </div>

      <div class="radio-body">
        <div class="radio-section-bar">
          <span data-body-title></span>
          <small data-body-hint></small>
        </div>
        <div class="radio-tracklist" data-tracklist role="listbox" aria-label="电台曲目列表" data-i18n-aria="radio.list">
          ${rowsHtml}
        </div>
        <div class="radio-lyrics hidden" data-lyrics aria-label="歌曲歌词" data-i18n-aria="radio.lyricsText"></div>
      </div>

      <footer class="radio-footer">
        <span class="radio-kbm-legend" data-i18n-html="radio.keysSelect"></span>
        <span class="radio-kbm-legend" data-i18n-html="radio.keysSkip"></span>
        <span class="radio-pad-legend" data-radio-pad></span>
      </footer>
    `;
    document.body.appendChild(panel);
    for (const sub of panel.querySelectorAll('[data-row-sub]')) {
      const track = this.radio.tracks[sub.dataset.rowSub];
      say(sub, () => `${track.subtitle} · ${track.genre}`);
    }
    for (const root of [btn, mini, panel]) applyDom(root);
    for (const el of [btn, mini]) el.setAttribute('aria-label', t(el.dataset.i18nAria));
    onLanguageChange(() => {
      if (this._disposed) return;
      this._lastRenderedLyricsKey = null;
      this._renderPadLegend();
      const state = this.radio.getState();
      this.render(state);
      this._renderBodyHeader(state);
      this._renderLyrics(state);
    });

    const q = (sel) => panel.querySelector(sel);
    this.els = {
      btn,
      mini,
      miniKicker: mini.querySelector('[data-mini-kicker]'),
      miniTitle: mini.querySelector('[data-mini-title]'),
      miniTime: mini.querySelector('[data-mini-time]'),
      miniFill: mini.querySelector('[data-mini-fill]'),
      miniCover: mini.querySelector('[data-mini-cover]'),
      miniBars: [...mini.querySelectorAll('.radio-mini-bars i')],
      backdrop,
      panel,
      freq: q('[data-freq]'),
      status: q('[data-status]'),
      powerBtn: q('[data-action="power"]'),
      powerLabel: q('[data-power-label]'),
      closeBtn: q('[data-action="close"]'),
      cover: q('[data-cover]'),
      channel: q('[data-channel]'),
      title: q('[data-title]'),
      sub: q('[data-sub]'),
      genre: q('[data-genre]'),
      bpm: q('[data-bpm]'),
      spectrumBars: [...q('[data-spectrum]').querySelectorAll('i')],
      scrubber: q('[data-scrubber]'),
      scrubFill: q('[data-scrub-fill]'),
      scrubThumb: q('[data-scrub-thumb]'),
      elapsed: q('[data-elapsed]'),
      duration: q('[data-duration]'),
      bgmHint: q('[data-bgm-hint]'),
      modeBtn: q('[data-action="mode"]'),
      modeIcon: q('[data-mode-icon]'),
      modeLabel: q('[data-mode-label]'),
      prevBtn: q('[data-action="prev"]'),
      playBtn: q('[data-action="play"]'),
      nextBtn: q('[data-action="next"]'),
      acousticBtn: q('[data-action="acoustic"]'),
      acousticLabel: q('[data-acoustic-label]'),
      lyricsBtn: q('[data-action="lyrics"]'),
      muteBtn: q('[data-action="mute"]'),
      volSlider: q('[data-volume]'),
      volValue: q('[data-vol-value]'),
      bodyTitle: q('[data-body-title]'),
      bodyHint: q('[data-body-hint]'),
      tracklist: q('[data-tracklist]'),
      lyrics: q('[data-lyrics]'),
      padLegend: q('[data-radio-pad]'),
      rows: [...panel.querySelectorAll('.radio-track-row')],
      rowCovers: new Map([...panel.querySelectorAll('[data-row-cover]')].map((img) => [img.dataset.rowCover, img])),
    };
  }

  _bindEvents() {
    const { btn, mini, backdrop, panel, scrubber, volSlider } = this.els;

    btn.addEventListener('pointerenter', () => playUiSound('ui_hover'));
    btn.addEventListener('click', () => {
      playUiSound('ui_click');
      this.onUserGesture?.();
      this.toggle();
    });

    mini.addEventListener('pointerenter', () => playUiSound('ui_hover'));
    mini.addEventListener('click', () => {
      playUiSound('ui_click');
      this.onUserGesture?.();
      this.open();
    });

    backdrop.addEventListener('click', () => {
      playUiSound('ui_click');
      this.close();
    });

    panel.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        this.onUserGesture?.();
        playUiSound('ui_click');
        const action = actionEl.dataset.action;
        if (action === 'close') this.close();
        else if (action === 'power') this.radio.togglePower();
        else if (action === 'play') this.radio.togglePlay();
        else if (action === 'prev') this.radio.prev();
        else if (action === 'next') this.radio.next();
        else if (action === 'mode') this.radio.cycleMode();
        else if (action === 'acoustic') this.radio.toggleAcousticMode();
        else if (action === 'lyrics') this.setLyricsVisible(!this.showLyrics);
        else if (action === 'mute') this.radio.toggleMute();
        return;
      }

      const row = e.target.closest('.radio-track-row');
      if (row) {
        this.onUserGesture?.();
        playUiSound('ui_click');
        const idx = Number(row.dataset.index);
        if (Number.isInteger(idx)) this.cursorIndex = idx;
        this.radio.playTrack(row.dataset.trackId, { autoPower: true });
      }
    });

    // Subtle hover SFX on control buttons
    panel.querySelectorAll('.radio-btn, .radio-power-btn, .radio-close-btn').forEach((el) => {
      el.addEventListener('pointerenter', () => playUiSound('ui_hover'));
    });

    // Interactive timeline scrubber (pointer drag + keyboard arrows)
    const ratioFromEvent = (e) => {
      const rect = scrubber.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    };
    const applyPreview = (ratio) => {
      this._dragRatio = ratio;
      const pct = `${(ratio * 100).toFixed(2)}%`;
      this.els.scrubFill.style.width = pct;
      this.els.scrubThumb.style.left = pct;
      const dur = this.radio.getDuration();
      this.els.elapsed.textContent = formatRadioTime(ratio * dur);
    };
    scrubber.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.onUserGesture?.();
      this._draggingSeek = true;
      scrubber.classList.add('is-dragging');
      try { scrubber.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      applyPreview(ratioFromEvent(e));
    });
    scrubber.addEventListener('pointermove', (e) => {
      if (!this._draggingSeek) return;
      applyPreview(ratioFromEvent(e));
    });
    const endScrub = (e) => {
      if (!this._draggingSeek) return;
      this._draggingSeek = false;
      scrubber.classList.remove('is-dragging');
      if (e.type !== 'pointercancel') {
        const ratio = ratioFromEvent(e);
        if (!this.radio.powerOn) this.radio.setPower(true);
        this.radio.seekRatio(ratio);
      }
    };
    scrubber.addEventListener('pointerup', endScrub);
    scrubber.addEventListener('pointercancel', endScrub);

    // Volume slider + wheel support
    volSlider.addEventListener('input', () => {
      this.onUserGesture?.();
      this.radio.setVolume(Number(volSlider.value) / 100);
    });
    volSlider.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.onUserGesture?.();
      const delta = e.deltaY < 0 ? 0.05 : -0.05;
      this.radio.setVolume(this.radio.volume + delta);
    }, { passive: false });
  }

  setAvailable(available) {
    const next = Boolean(available);
    if (next === this.available) return;
    this.available = next;
    document.body.classList.toggle('radio-unavailable', !next);
    if (!next && this.isOpen) this.close({ restoreInput: false });
    this._syncMiniVisibility(this.radio.getState());
  }

  /** Whose set it is: the ship's, or the rover's; `quiet` where the dash itself says what is on. */
  setPlace(inRover, quiet = false) {
    if (inRover === this.inRover && quiet === this.quiet) return;
    this.quiet = quiet;
    if (inRover !== this.inRover) {
      this.inRover = inRover;
      const { btn, panel } = this.els, key = inRover ? 'radio.titleRover' : 'radio.title';
      for (const el of [btn.querySelector('span'), panel.querySelector('#ship-radio-title')]) el.dataset.i18n = key;
      for (const root of [btn, panel]) applyDom(root);
      panel.querySelector('[data-vessel]').textContent = inRover ? 'ARGALI // RADIO' : 'HALCYON VII // RADIO';
    }
    this._syncMiniVisibility(this.radio.getState());
  }

  setLyricsVisible(visible) {
    const next = Boolean(visible);
    if (next === this.showLyrics) return;
    this.showLyrics = next;
    this.els.lyricsBtn.setAttribute('aria-pressed', String(next));
    this.els.tracklist.classList.toggle('hidden', next);
    this.els.lyrics.classList.toggle('hidden', !next);
    if (next) {
      void this.radio.loadMeta(this.radio.currentId);
    }
    this._renderBodyHeader(this.radio.getState());
    this._renderLyrics(this.radio.getState());
  }

  flashMiniDeck(durationMs = 4500) {
    this._miniToastUntil = performance.now() + durationMs;
    clearTimeout(this._miniToastTimer);
    this._syncMiniVisibility(this.radio.getState());
    this._miniToastTimer = setTimeout(() => {
      this._miniToastTimer = null;
      this._syncMiniVisibility(this.radio.getState());
    }, durationMs + 40);
  }

  open() {
    if (this._disposed || this.isOpen || !this.available) return false;
    this.isOpen = true;
    document.body.classList.add('radio-open');
    this.els.backdrop.classList.remove('hidden');
    this.els.panel.classList.remove('hidden');
    const activeIdx = this.radio.tracks.findIndex((t) => t.id === this.radio.currentId);
    if (activeIdx >= 0) this.cursorIndex = activeIdx;
    this.radio.preloadAllCovers();
    this.render(this.radio.getState());
    this._startVisualizerLoop();
    this.onOpen?.();
    return true;
  }

  close({ restoreInput = true } = {}) {
    if (!this.isOpen) return false;
    this.isOpen = false;
    document.body.classList.remove('radio-open');
    this.els.backdrop.classList.add('hidden');
    this.els.panel.classList.add('hidden');
    this._syncMiniVisibility(this.radio.getState());
    if (!this.radio.isAudible()) this._stopVisualizerLoop();
    this.onClose?.({ restoreInput });
    return true;
  }

  toggle() {
    return this.isOpen ? this.close() : this.open();
  }

  handleKey(e) {
    if (!this.isOpen) return false;
    const { code } = e;

    if (code === 'Escape' || code === 'KeyN') {
      if (!e.repeat) {
        e.preventDefault();
        playUiSound('ui_click');
        this.close();
      }
      return true;
    }

    if (code === 'ArrowDown' || code === 'KeyS') {
      e.preventDefault();
      if (!this.showLyrics) {
        this.cursorIndex = (this.cursorIndex + 1) % this.radio.tracks.length;
        playUiSound('ui_hover');
        this._syncTrackCursor(true);
      } else {
        this.els.lyrics.scrollBy({ top: 48, behavior: 'smooth' });
      }
      return true;
    }

    if (code === 'ArrowUp' || code === 'KeyW') {
      e.preventDefault();
      if (!this.showLyrics) {
        this.cursorIndex = (this.cursorIndex - 1 + this.radio.tracks.length) % this.radio.tracks.length;
        playUiSound('ui_hover');
        this._syncTrackCursor(true);
      } else {
        this.els.lyrics.scrollBy({ top: -48, behavior: 'smooth' });
      }
      return true;
    }

    if (code === 'Enter' && !e.repeat) {
      e.preventDefault();
      this.onUserGesture?.();
      playUiSound('ui_click');
      const track = this.radio.tracks[this.cursorIndex];
      if (track) this.radio.playTrack(track.id, { autoPower: true });
      return true;
    }

    if (code === 'Space' && !e.repeat) {
      e.preventDefault();
      this.onUserGesture?.();
      playUiSound('ui_click');
      this.radio.togglePlay();
      return true;
    }

    if (code === 'ArrowLeft') {
      e.preventDefault();
      this.radio.seek(this.radio.getCurrentTime() - 5);
      return true;
    }

    if (code === 'ArrowRight') {
      e.preventDefault();
      this.radio.seek(this.radio.getCurrentTime() + 5);
      return true;
    }

    if (code === 'BracketLeft' && !e.repeat) {
      e.preventDefault();
      this.onUserGesture?.();
      playUiSound('ui_click');
      this.radio.prev();
      return true;
    }

    if (code === 'BracketRight' && !e.repeat) {
      e.preventDefault();
      this.onUserGesture?.();
      playUiSound('ui_click');
      this.radio.next();
      return true;
    }

    if (code === 'KeyK' && !e.repeat) {
      e.preventDefault();
      this.onUserGesture?.();
      playUiSound('ui_click');
      this.radio.togglePower();
      return true;
    }

    if (code === 'KeyR' && !e.repeat) {
      e.preventDefault();
      playUiSound('ui_click');
      this.radio.cycleMode();
      return true;
    }

    if (code === 'KeyL' && !e.repeat) {
      e.preventDefault();
      playUiSound('ui_click');
      this.setLyricsVisible(!this.showLyrics);
      return true;
    }

    if (code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      playUiSound('ui_click');
      this.radio.toggleMute();
      return true;
    }

    // Swallow other gameplay keys while the radio drawer owns keyboard focus.
    e.preventDefault();
    return true;
  }

  // Controller, every frame the drawer is the topmost menu. Each control has
  // a button of its own, so nothing waits on a focus walk:
  //   ↑↓ / left stick  track cursor (lyrics: scroll)   A  play the cursor track
  //   ←→  seek ∓5 s     X  play / pause     LB RB  previous / next track
  //   LT RT  volume (analog)   Y  play mode   RS  lyrics   LS  hi-fi / cabin
  //   VIEW  power      right stick  scroll the list     B  close
  padFrame(s, dt, now) {
    const used = new Set(PAD_OWNED);
    if (!this.isOpen) return used;
    const act = (el, fn) => {
      this.onUserGesture?.();
      playUiSound('ui_click');
      fn();
      if (el) this._padFlash(el);
    };

    if (s.edge(I.B)) {
      playUiSound('ui_click');
      this.close();
      return used;
    }

    // Track cursor (or lyric scroll), d-pad or left stick, with repeat.
    const was = this._padStickY;
    this._padStickY = Math.abs(s.ly) > (was && Math.sign(s.ly) === was ? STICK_OFF : STICK_ON) ? Math.sign(s.ly) : 0;
    const vertical = s.pressed[I.UP] ? -1 : s.pressed[I.DOWN] ? 1 : this._padStickY;
    const step = this._padV(vertical, now);
    if (step) {
      if (this.showLyrics) this.els.lyrics.scrollBy({ top: 48 * step, behavior: 'smooth' });
      else this._moveCursor(step);
    }

    const seek = this._padH(s.pressed[I.LEFT] ? -1 : s.pressed[I.RIGHT] ? 1 : 0, now);
    if (seek) {
      this.radio.seek(this.radio.getCurrentTime() + 5 * seek);
      this._padFlash(this.els.scrubber);
    }

    if (s.edge(I.A)) {
      if (this.showLyrics) act(this.els.playBtn, () => this.radio.togglePlay());
      else {
        const track = this.radio.tracks[this.cursorIndex];
        const row = this.els.rows[this.cursorIndex];
        if (track) act(row, () => this.radio.playTrack(track.id, { autoPower: true }));
      }
    }
    if (s.edge(I.X)) act(this.els.playBtn, () => this.radio.togglePlay());
    if (s.edge(I.LB)) act(this.els.prevBtn, () => this.radio.prev());
    if (s.edge(I.RB)) act(this.els.nextBtn, () => this.radio.next());
    if (s.edge(I.Y)) act(this.els.modeBtn, () => this.radio.cycleMode());
    if (s.edge(I.RS)) act(this.els.lyricsBtn, () => this.setLyricsVisible(!this.showLyrics));
    if (s.edge(I.LS)) act(this.els.acousticBtn, () => this.radio.toggleAcousticMode());
    if (s.edge(I.VIEW)) act(this.els.powerBtn, () => this.radio.togglePower());

    // Volume: the triggers ride it like a fader, about two seconds end to end.
    const fade = s.rt - s.lt;
    if (Math.abs(fade) > 0.02 && !(fade < 0 && this.radio.muted)) {
      this._padVolume ??= this.radio.volume;
      this._padVolume = Math.max(0, Math.min(1, this._padVolume + fade * 0.55 * dt));
      const level = Math.round(this._padVolume * 100) / 100;
      if (level !== Math.round(this.radio.volume * 100) / 100) {
        this.onUserGesture?.();
        this.radio.setVolume(level);
      }
    } else {
      this._padVolume = null;
    }

    // Right stick: free scroll through whichever list is showing.
    if (s.ry) {
      const list = this.showLyrics ? this.els.lyrics : this.els.tracklist;
      this._padScroll += Math.sign(s.ry) * Math.abs(s.ry) ** 1.6 * 900 * dt;
      const px = Math.trunc(this._padScroll);
      this._padScroll -= px;
      if (px) list.scrollBy(0, px);
    } else {
      this._padScroll = 0;
    }
    return used;
  }

  _moveCursor(step) {
    const n = this.radio.tracks.length;
    if (!n) return;
    this.cursorIndex = (this.cursorIndex + step + n) % n;
    playUiSound('ui_hover');
    this._syncTrackCursor(true);
  }

  _padFlash(el) {
    el.classList.remove('is-pad-press');
    void el.offsetWidth;
    el.classList.add('is-pad-press');
    clearTimeout(el._padFlashTimer);
    el._padFlashTimer = setTimeout(() => el.classList.remove('is-pad-press'), 170);
  }

  // Footer legend while a controller is in hand (CSS shows one of the two).
  _renderPadLegend() {
    const el = this.els.padLegend;
    if (!el) return;
    if (inputDevice() !== 'pad') { el.innerHTML = ''; return; }
    const item = (glyphs, label) => `<span>${glyphs.join('')}${label}</span>`;
    el.innerHTML = [
      item([padGlyph(null, { stick: 'L' }), padGlyph('UP'), padGlyph('DOWN')], t('radio.pad.select')),
      item([padGlyph('A')], t('radio.pad.play')),
      item([padGlyph('X')], t('radio.pad.pause')),
      item([padGlyph('LB'), padGlyph('RB')], t('radio.pad.skip')),
      item([padGlyph('LEFT'), padGlyph('RIGHT')], t('radio.pad.seek')),
      item([padGlyph('LT'), padGlyph('RT')], t('radio.pad.volume')),
      item([padGlyph('Y')], t('radio.pad.mode')),
      item([padGlyph('RS')], t('radio.pad.lyrics')),
      item([padGlyph('LS')], t('radio.pad.sound')),
      item([padGlyph('VIEW')], t('radio.pad.power')),
      item([padGlyph('B')], t('radio.pad.back')),
    ].join('');
  }

  _onRadioUpdate(state, kind, detail) {
    if (this._disposed) return;
    if (kind === 'time') {
      this._renderTime(state);
      return;
    }
    if (kind === 'meta') {
      this._applyTrackCover(detail);
      if (detail === state.currentId) {
        this._renderMainCover(state);
        this._renderLyrics(state);
      }
      return;
    }
    if (kind === 'track' || kind === 'power') {
      const idx = state.tracks.findIndex((t) => t.id === state.currentId);
      if (idx >= 0) this.cursorIndex = idx;
      if (!this.isOpen && state.powerOn) this.flashMiniDeck(4500);
    }
    this.render(state);
  }

  _syncMiniVisibility(state) {
    const show = this.available && !this.isOpen && (
      (state.powerOn && !this.quiet) || performance.now() < this._miniToastUntil
    );
    this.els.mini.classList.toggle('is-hidden', !show);
    this.els.mini.classList.toggle('is-playing', state.audible);
  }

  _applyTrackCover(trackId) {
    if (!trackId) return;
    const meta = this.radio.getCachedMeta(trackId);
    const img = this.els.rowCovers.get(trackId);
    if (img && meta?.coverUrl && img.src !== meta.coverUrl) {
      img.onload = () => img.classList.add('is-loaded');
      img.src = meta.coverUrl;
      if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
    }
  }

  _renderMainCover(state) {
    const coverUrl = state.coverUrl;
    const setImg = (img) => {
      if (!img) return;
      if (!coverUrl) {
        img.classList.remove('is-loaded');
        return;
      }
      if (img.src === coverUrl) {
        if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
        return;
      }
      img.classList.remove('is-loaded');
      img.onload = () => img.classList.add('is-loaded');
      img.src = coverUrl;
      if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
    };
    setImg(this.els.cover);
    setImg(this.els.miniCover);
    this._lastRenderedCoverId = coverUrl ? state.currentId : null;
  }

  _renderBodyHeader(state) {
    const modeInfo = MODE_META[state.mode] || MODE_META.shuffle;
    if (this.showLyrics) {
      this.els.bodyTitle.textContent = `LYRICS // ${state.track?.title || '—'}`;
      this.els.bodyHint.textContent = state.track?.subtitle || '';
    } else {
      this.els.bodyTitle.textContent = t('radio.tracklist', { n: state.tracks.length });
      this.els.bodyHint.textContent = modeInfo.hint;
    }
  }

  _renderLyrics(state) {
    if (!this.showLyrics) return;
    const key = `${state.currentId}:${state.lyrics.length}`;
    if (key === this._lastRenderedLyricsKey) return;
    this._lastRenderedLyricsKey = key;

    if (!state.lyrics) {
      const meta = this.radio.getCachedMeta(state.currentId);
      this.els.lyrics.innerHTML = `<div class="radio-lyrics-empty">${
        meta?.loaded ? t('radio.noLyrics') : t('radio.readingLyrics')
      }</div>`;
      return;
    }
    const html = state.lyrics.split('\n').map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '<div class="radio-lyrics-gap"></div>';
      const isSection = /^\[.+\]$/.test(trimmed);
      return `<div class="radio-lyrics-line${isSection ? ' is-section' : ''}">${escapeHtml(trimmed)}</div>`;
    }).join('');
    this.els.lyrics.innerHTML = html;
    this.els.lyrics.scrollTop = 0;
  }

  _renderTime(state) {
    const ratio = this._draggingSeek ? this._dragRatio : state.progress;
    const pct = `${(ratio * 100).toFixed(2)}%`;
    this.els.scrubFill.style.width = pct;
    this.els.scrubThumb.style.left = pct;
    this.els.scrubber.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    const elapsedText = formatRadioTime(this._draggingSeek ? ratio * state.duration : state.currentTime);
    const durText = formatRadioTime(state.duration);
    this.els.elapsed.textContent = elapsedText;
    this.els.duration.textContent = durText;
    this.els.miniFill.style.width = pct;
    this.els.miniTime.textContent = `${elapsedText} / ${durText}`;
  }

  _syncTrackCursor(scrollIntoView = false) {
    this.els.rows.forEach((row, idx) => {
      const isCursor = idx === this.cursorIndex;
      row.classList.toggle('is-cursor', isCursor);
      if (isCursor && scrollIntoView) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  render(state) {
    const track = state.track || state.tracks[0];
    const trackIdx = track ? state.tracks.findIndex((t) => t.id === track.id) : 0;
    const modeInfo = MODE_META[state.mode] || MODE_META.shuffle;

    // HUD button live dot
    this.els.btn.classList.toggle('is-live', state.powerOn && state.playing && state.inShip);
    this.els.btn.classList.toggle('is-standby', state.powerOn && (!state.playing || !state.inShip));

    // Console playing class
    this.els.panel.classList.toggle('is-playing', state.audible);

    // Header status & power
    const freqText = `${track?.freq || '101.3'} MHz`;
    this.els.freq.textContent = freqText;
    this.els.powerBtn.setAttribute('aria-pressed', String(state.powerOn));
    say(this.els.powerLabel, state.powerOn ? t('radio.powerOff') : t('radio.powerOn'));

    this.els.status.classList.remove('is-live', 'is-warn');
    if (!state.powerOn) {
      say(this.els.status, t('radio.standby'));
      say(this.els.bgmHint, t('radio.takeover'));
    } else if (!state.inShip) {
      say(this.els.status, t('radio.away'));
      this.els.status.classList.add('is-warn');
      say(this.els.bgmHint, t('radio.resumeAboard'));
    } else if (state.playing) {
      say(this.els.status, t('radio.onAir'));
      this.els.status.classList.add('is-live');
      say(this.els.bgmHint, t('radio.playing'));
    } else {
      say(this.els.status, t('radio.paused'));
      const resume = inputDevice() === 'pad' ? buttonLabel('X', padState.family) : 'SPACE';
      say(this.els.bgmHint, t('radio.resumeKey', { key: resume }));
    }

    // Now-playing info
    this.els.channel.textContent = `CH ${String(trackIdx + 1).padStart(2, '0')}`;
    this.els.title.textContent = track?.title || '—';
    this.els.sub.textContent = track ? `${track.subtitle} · ${track.mood}` : '—';
    this.els.genre.textContent = track?.genre || '—';
    this.els.bpm.textContent = track ? `${track.bpm} BPM` : '— BPM';

    // Mini HUD strip
    this.els.miniKicker.textContent = state.powerOn
      ? `RADIO // ${freqText} · ${modeInfo.label}`
      : 'RADIO // OFF';
    this.els.miniTitle.textContent = track ? track.title : '—';
    this._syncMiniVisibility(state);

    // Controls state
    this.els.playBtn.innerHTML = state.powerOn && state.playing ? ICONS.pause : ICONS.play;
    this.els.modeIcon.innerHTML = ICONS[state.mode] || ICONS.shuffle;
    say(this.els.modeLabel, modeInfo.label);
    this.els.acousticBtn.setAttribute('aria-pressed', String(state.acousticMode === 'cabin'));
    say(this.els.acousticLabel, state.acousticMode === 'cabin' ? t('radio.cabin') : t('radio.hifi'));
    this.els.muteBtn.innerHTML = state.muted || state.volume <= 0.001 ? ICONS.volOff : ICONS.volOn;
    this.els.muteBtn.setAttribute('aria-pressed', String(state.muted));

    const volPct = Math.round((state.muted ? 0 : state.volume) * 100);
    if (document.activeElement !== this.els.volSlider) {
      this.els.volSlider.value = String(Math.round(state.volume * 100));
    }
    this.els.volValue.textContent = state.muted ? 'MUTE' : `${volPct}%`;

    // Tracklist rows
    this.els.rows.forEach((row, idx) => {
      const id = row.dataset.trackId;
      const isActive = id === state.currentId;
      row.classList.toggle('is-active', isActive);
      row.classList.toggle('is-cursor', idx === this.cursorIndex);
      row.setAttribute('aria-selected', String(isActive));
      const idxCell = row.querySelector('[data-row-index]');
      if (idxCell) {
        idxCell.innerHTML = isActive && state.powerOn
          ? '<span class="radio-row-eq" aria-hidden="true"><i></i><i></i><i></i></span>'
          : String(idx + 1).padStart(2, '0');
      }
      this._applyTrackCover(id);
    });

    // Cover & lyrics
    if (track && !this.radio.getCachedMeta(track.id) && (this.isOpen || state.powerOn)) {
      void this.radio.loadMeta(track.id);
    }
    this._renderMainCover(state);
    this._renderBodyHeader(state);
    this._renderLyrics(state);
    this._renderTime(state);

    // Manage spectrum animation loop
    if (state.audible && (this.isOpen || !this.els.mini.classList.contains('is-hidden'))) {
      this._startVisualizerLoop();
    } else if (!this.isOpen) {
      this._stopVisualizerLoop();
    }
  }

  _startVisualizerLoop() {
    if (this._specRaf || this._disposed) return;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const tick = (now) => {
      this._specRaf = 0;
      if (this._disposed) return;
      const audible = this.radio.isAudible();
      const miniShown = !this.els.mini.classList.contains('is-hidden');
      if (!this.isOpen && (!audible || !miniShown)) return;

      if (now - this._lastSpecTick >= 48) {
        this._lastSpecTick = now;
        const spec = this.radio.getSpectrum(20);
        if (this.isOpen) {
          for (let i = 0; i < this.els.spectrumBars.length; i++) {
            const h = audible ? Math.max(2, Math.round(2 + spec[i] * 15)) : 2;
            this.els.spectrumBars[i].style.height = `${h}px`;
          }
        }
        if (miniShown) {
          for (let i = 0; i < this.els.miniBars.length; i++) {
            const v = spec[Math.min(spec.length - 1, i * 3 + 1)] || 0;
            const h = audible ? Math.max(2, Math.round(2 + v * 7)) : 2;
            this.els.miniBars[i].style.height = `${h}px`;
          }
        }
      }
      this._specRaf = requestAnimationFrame(tick);
    };
    this._specRaf = requestAnimationFrame(tick);
  }

  _stopVisualizerLoop() {
    if (this._specRaf) {
      cancelAnimationFrame(this._specRaf);
      this._specRaf = 0;
    }
    for (const bar of this.els.spectrumBars) bar.style.height = '2px';
    for (const bar of this.els.miniBars) bar.style.height = '2px';
  }

  dispose() {
    this._disposed = true;
    this._stopVisualizerLoop();
    clearTimeout(this._miniToastTimer);
    this._unsubscribe?.();
    this._unsubscribeDevice?.();
    registerPadSurface('radio', null);
    document.body.classList.remove('radio-open', 'radio-unavailable');
    this.els.btn.remove();
    this.els.mini.remove();
    this.els.backdrop.remove();
    this.els.panel.remove();
  }
}
