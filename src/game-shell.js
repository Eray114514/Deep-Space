// The browser is the platform, not the frame. This module takes the page
// fullscreen (and keeps Esc for the game through the Keyboard Lock API, so a
// tap pauses and only a held Esc leaves fullscreen), suppresses page
// behaviours a game never shows (context menu, page zoom, drag ghosts) and
// applies display preferences that live in CSS (UI scale, HUD opacity).

import { gamePrefs } from './game-prefs.js';

const doc = globalThis.document;      // (none where the rules alone are tested)

function isFullscreen() { return !!doc.fullscreenElement; }

let escHeld = false;
/** Whether a tap of Esc is the game's own; if so, Chrome speaks up whenever the mouse is locked or let go (soft-pointer.js). */
export function escIsOurs() { return escHeld && isFullscreen(); }

async function lockKeys() {
  if (!navigator.keyboard?.lock) return;
  try { await navigator.keyboard.lock(['Escape', 'Tab', 'F1', 'KeyW']); escHeld = true; } catch { escHeld = false; }
}

export async function enterFullscreen({ force = false } = {}) {
  if (!force && !gamePrefs.get().display.fullscreen) return false;
  if (isFullscreen() || !doc.documentElement.requestFullscreen) return isFullscreen();
  try {
    await doc.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await lockKeys();
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen() {
  escHeld = false;
  try { navigator.keyboard?.unlock?.(); } catch { /* */ }
  if (isFullscreen()) { try { await doc.exitFullscreen(); } catch { /* */ } }
}

export function installGameShell() {
  const editable = (target) => target?.closest?.('input[type="text"], input[type="search"], textarea, [contenteditable="true"]');
  window.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault(); }, true);
  window.addEventListener('dragstart', (e) => { if (!editable(e.target)) e.preventDefault(); }, true);
  // Page zoom would scale the HUD off its design grid; the game owns scale.
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract', 'Digit0', 'Numpad0', 'KeyS', 'KeyP', 'KeyF', 'KeyG'].includes(e.code)) {
      e.preventDefault();
    }
    // F1 opens browser help; F3/F7 are find/caret browsing. None belong here.
    if (['F1', 'F3', 'F7'].includes(e.code)) e.preventDefault();
  }, true);
  doc.addEventListener('fullscreenchange', () => {
    doc.body.classList.toggle('is-fullscreen', isFullscreen());
    if (isFullscreen()) lockKeys();
  });

  const root = doc.documentElement;
  gamePrefs.subscribe((prefs) => {
    root.style.setProperty('--hud-opacity', String(prefs.display.hudOpacity / 100));
    root.classList.toggle('hud-dimmed', prefs.display.hudOpacity < 100);
    if (!prefs.display.fullscreen && isFullscreen()) exitFullscreen();
    // Turning it on in Settings is a click, which may enter fullscreen now.
    else if (prefs.display.fullscreen && !isFullscreen() && navigator.userActivation?.isActive) enterFullscreen();
  });
}
