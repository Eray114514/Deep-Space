// Voyage save. The universe is deterministic, so a save is only where the
// player is: the canonical system id, the body, a body-local direction and an
// altitude factor. main.js captures and restores it; the title screen reads it.

import { giantFactor } from './universe-scale.js';

const KEY = 'deepspace.save.v1';
const LEGACY_KEY = KEY + '.before-giants';

// Older dives are metre vectors in the previous weather sphere. Preserve
// direction and fractional depth, including the zero vector at the centre.
export function restoredGiantPosition(save, body, local) {
  const radius = save.radiusMeters ?? body.R / giantFactor(body.type);
  if (!Number.isFinite(radius) || radius <= 0 || !Array.isArray(save.local)
      || save.local.length !== 3 || !save.local.every(Number.isFinite)) return false;
  local.fromArray(save.local).multiplyScalar(body.R / radius);
  return local.length() <= body.R * 1.02;
}

export function restoredAltitude(save, body, dir) {
  const radius = body.R;
  if (body.isGasGiant) return Math.max(.001, save.alt);
  // Surface heights can change with the seed's sampling radius. Recheck
  // the actual terrain and sea at the saved direction before resuming.
  const ground = Math.max(body.surfaceRadius(dir), body.seaRadius || 0);
  const oldRadius = save.radiusMeters ?? body.spec?.seedRadius ??
    (giantFactor(body.parentPlanet?.type) > 1 ? radius / 9 : radius);
  const clearance = save.mode === 'surface' ? 6000 : Number.isFinite(save.clearanceMeters)
    ? save.clearanceMeters : save.alt * oldRadius;
  return (ground + Math.max(100, clearance) - radius) / radius;
}

// Sealed (2026-12-17): a free "resume anywhere" save stranded players far from
// Tianque, the one hand-built station, and the homeworld. Every launch now opens
// at the station; the design for anchored saves is in docs/save-system.md.
// `?save=1` re-enables the old path for development. Stored saves are kept.
export const SAVES_ENABLED = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('save') === '1';

export function readSave() {
  if (!SAVES_ENABLED) return null;
  return readSlot(KEY) ?? readSlot(LEGACY_KEY);
}

function readSlot(key) {
  try {
    const save = JSON.parse(localStorage.getItem(key) || 'null');
    if (!save || save.v !== 1 || typeof save.systemId !== 'string') return null;
    if (!Array.isArray(save.dir) || save.dir.length !== 3 || !save.dir.every(Number.isFinite)) save.dir = null;
    if (save.mode === 'giant' && (typeof save.bodyId !== 'string'
      || !Array.isArray(save.local) || save.local.length !== 3 || !save.local.every(Number.isFinite))) {
      save.mode = 'orbit';
      save.dir = null;
      save.alt = 2.5;
    }
    if (!Number.isFinite(save.alt)) save.alt = 2.5;
    if (!Number.isInteger(save.bodyIndex) || save.bodyIndex < 0) save.bodyIndex = 0;
    return save;
  } catch {
    return null;
  }
}

export function writeSave(save) {
  if (!SAVES_ENABLED) return false;
  try {
    const old = localStorage.getItem(KEY);
    if (old && !localStorage.getItem(LEGACY_KEY)) {
      const previous = readSlot(KEY);
      // If the backup cannot be stored, leave the original intact.
      if (previous && !previous.scaleVersion) localStorage.setItem(LEGACY_KEY, old);
    }
    localStorage.setItem(KEY, JSON.stringify({ v: 1, savedAt: Date.now(), ...save, scaleVersion: 1 }));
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
  const where = save.bodyName ? save.bodyName + (save.mode === 'surface' ? ' · 地表' : save.mode === 'giant' ? ' · 云内' : ' · 轨道') : save.systemName;
  return [where || '未知位置', ago(Math.max(0, now - (save.savedAt || now)))].join(' · ');
}
