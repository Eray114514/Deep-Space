// The key that crosses real distances (G), kept in sight for the whole flight:
// what it would do now, how near it is to being of use, and when to say so
// louder. Drawn by ship-hud.js on the crown of the ring, which is its gauge.
import { DRIVE } from './flight-drive.js';
import { WORLD_FLIGHT } from './world-flight.js';
import { t } from './i18n/index.js';

const LOUD = 9;            // s the reading beside the name stays
const LEARNT = 3;          // times used before it is only for reminders
const SLOW = 12;           // s of crossing space the slow way before a reminder
const SLOW_SPEED = 400;    // m/s
const STORE = 'deepspace.cruised.v1';

function remembered() {
  try { return Number(localStorage.getItem(STORE)) || 0; } catch { return 0; }
}
function remember(uses) {
  try { localStorage.setItem(STORE, String(uses)); } catch { /* private mode */ }
}
const share = v => Math.max(0, Math.min(1, v));

/**
 * What the key does now: { tone, say, note, level }, or null when it does nothing.
 * `note` is a reading, { key?, text?, value?, unit? }, never a sentence. Seen
 * from outside the ring names the boost key itself; on the `deck` nothing does.
 */
export function driveCall({ ctl, clearance = Infinity, goal = '', deck = false }) {
  const { voyage, world } = ctl, name = t('flight.cruise');
  if (voyage) return voyage.flying ? null : { tone: 'charge', say: t('drive.callCancel'), note: null, level: share(voyage.charge) };
  if (ctl.cruise) {
    return ctl.charge < 1 ? { tone: 'charge', say: t('drive.callCancel'), note: null, level: share(ctl.charge) }
      // Over a world the gauge is of how fast she goes, and that is a matter of height.
      : world ? { tone: 'on', over: true, say: t('drive.callLeave'), note: { text: t('drive.higher') }, level: Math.sqrt(share((ctl.speed || 0) / WORLD_FLIGHT.most)) }
      : { tone: 'on', say: t('drive.callLeave'), note: deck && !ctl.fast ? { key: '[SHIFT]', text: t('hud.fast') } : null, level: 1 };
  }
  // A voyage climbs out by itself, from any height.
  if (goal) return { tone: 'ready', say: t('drive.callGoal', { name: goal }), note: null, level: 1 };
  if (ctl.fieldSpeed > 0) return { tone: 'off', say: name, note: null, level: share(ctl.fieldSpeed / DRIVE.cruiseLimit) };
  if (world) return { tone: 'ready', say: name, note: { text: t('drive.higher') }, level: 1 };
  if (clearance < DRIVE.takeover) {
    return { tone: 'low', say: name, note: { text: t('drive.needClear'), value: String(DRIVE.takeover / 1000), unit: 'km' }, level: share(clearance / DRIVE.takeover) };
  }
  return { tone: 'ready', say: name, note: { value: String(DRIVE.cruiseLimit / 1000), unit: 'km/s' }, level: 1 };
}

/**
 * The name and the key are always there. The reading beside them, what it
 * gives or what it waits for, comes each time that changes until the key has
 * been used a few times, when it was pressed in vain, and when a long way is
 * being flown without it. `news` goes up by one whenever the instrument should
 * draw the eye.
 */
export class DriveTeller {
  constructor(uses = remembered(), keep = remember) {
    this.uses = uses;
    this.keep = keep;
    this.time = this.until = this.news = 0;
    this.rest();
  }

  rest() {
    this.tone = this.goal = null;
    this.slow = 0;
    this.patience = SLOW;
  }

  /** Pressed, and it could not. */
  refused() { this.until = this.time + LOUD; }

  update(dt, reading) {
    const now = this.time += dt, call = reading && driveCall(reading);
    if (!call) { this.rest(); return null; }
    const { tone } = call, goal = reading.goal || '';
    if (tone !== this.tone || goal !== this.goal) {
      if (tone === 'on') this.keep(++this.uses);
      if (tone === 'on' || goal) { this.slow = 0; this.patience = SLOW; }
      this.until = this.uses < LEARNT || tone === 'on' && this.uses === LEARNT ? now + LOUD : 0;
      if (tone === 'ready' && (goal || this.tone === 'low' || this.until) || tone === 'on' && this.until) this.news++;
      this.tone = tone;
      this.goal = goal;
    }
    if (tone === 'ready' && !goal && reading.speed > SLOW_SPEED) {
      if ((this.slow += dt) > this.patience) {
        this.slow = 0;
        this.patience *= 3;
        this.until = now + LOUD;
        this.news++;
      }
    }
    return { ...call, note: now < this.until ? call.note : null, news: this.news };
  }
}
