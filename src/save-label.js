// The one line that says where a save is and how old it is. Apart from
// game-save.js because preferences import that, and words need preferences.
import { t } from './i18n/index.js';
import { localName } from './i18n/names.js';

function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return t('save.justNow');
  if (minutes < 60) return t('save.minutesAgo', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('save.hoursAgo', { n: hours });
  return t('save.daysAgo', { n: Math.round(hours / 24) });
}

// "NOVA-7 · 地表 · 3 分钟前"
export function describeSave(save, now = Date.now()) {
  if (!save) return t('menu.noSave');
  const mode = save.mode === 'surface' ? t('save.surface') : save.mode === 'giant' ? t('save.clouds') : t('save.orbit');
  const where = save.bodyName ? localName(save.bodyName) + ' · ' + mode : localName(save.systemName);
  return [where || t('save.unknown'), ago(Math.max(0, now - (save.savedAt || now)))].join(' · ');
}
