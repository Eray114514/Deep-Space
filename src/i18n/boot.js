// Translates the loading card and the rest of the static page before the game's
// own module graph has arrived.
import { applyDom, t } from './index.js';
import { showGraphicsNotice } from '../graphics-notice.js';
import { startGuard } from '../start-guard.js';

applyDom();
document.documentElement.classList.remove('i18n-pending');
// The phone gate is a classic script and cannot import.
window.deepSpaceText = t;
// A phone already has its "use a computer" page up (deepSpaceGate): nothing more
// to say or ask there.
if (!window.deepSpaceGate) {
  // Said at once, not after the whole game has been fetched.
  if (!navigator.gpu) showGraphicsNotice('webgpu-missing');
  // main.js waits for this before it makes anything.
  else window.deepSpaceGate = startGuard();
}
