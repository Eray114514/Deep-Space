// Translates the loading card and the rest of the static page before the game's
// own module graph has arrived.
import { applyDom, t } from './index.js';
import { showGraphicsNotice } from '../graphics-notice.js';

applyDom();
document.documentElement.classList.remove('i18n-pending');
// The phone gate is a classic script and cannot import.
window.deepSpaceText = t;
// Said at once, not after the whole game has been fetched.
if (!navigator.gpu) showGraphicsNotice('webgpu-missing');
