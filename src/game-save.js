// Voyage save. The universe is deterministic, so a save is only where the
// player is: the canonical system id, the body, a body-local direction and an
// altitude factor. main.js captures and restores it; the title screen reads it.

const KEY = 'deepspace.save.v1';

export function readSave() {
  try {
    const save = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!save || save.v !== 1 || typeof save.systemId !== 'string') return null;
    if (!Array.isArray(save.dir) || save.dir.length !== 3 || !save.dir.every(Number.isFinite)) save.dir = null;
    if (!Number.isFinite(save.alt)) save.alt = 2.5;
    if (!Number.isInteger(save.bodyIndex) || save.bodyIndex < 0) save.bodyIndex = 0;
    return save;
  } catch {
    return null;
  }
}

export function writeSave(save) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, savedAt: Date.now(), ...save }));
    return true;
  } catch {
    return false;
  }
}

function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + ' 小时前';
  return Math.round(hours / 24) + ' 天前';
}

// "NOVA-7 · 地表 · 3 分钟前"
export function describeSave(save, now = Date.now()) {
  if (!save) return '暂无存档';
  const where = save.bodyName ? save.bodyName + (save.mode === 'surface' ? ' · 地表' : ' · 轨道') : save.systemName;
  return [where || '未知位置', ago(Math.max(0, now - (save.savedAt || now)))].join(' · ');
}
