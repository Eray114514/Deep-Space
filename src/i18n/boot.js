// Translates the loading card and the rest of the static page before the game's
// own module graph has arrived.
import { applyDom, t } from './index.js';

applyDom();
document.documentElement.classList.remove('i18n-pending');
// The phone gate is a classic script and cannot import.
window.deepSpaceText = t;
