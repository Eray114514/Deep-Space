// The locked destination and the voyage to it. Flight itself is voyage.js,
// geometry is voyage-route.js; the game supplies everything it can see or say.
import { VOYAGE, Voyage } from './voyage.js';
import { createRoute } from './voyage-route.js';
import { t } from './i18n/index.js';

const READY_LIMIT = 20, FAR_LIMIT = 25;
const REFUSED = {
  get structure() { return t('voyage.structure'); },
  get blocked() { return t('voyage.blocked'); },
  get gone() { return t('voyage.gone'); },
  get near() { return t('voyage.near'); },
};

const PHASES = {
  align: v => v.waiting ? t('voyage.waiting') : v.off > .25 ? t('voyage.align') : t('voyage.charging', { percent: Math.floor(100 * v.charge) }),
  climb: () => t('voyage.climb'),
  run: v => v.goal?.port && v.released && !(v.held && v.hold < .7) ? t('port.docking') : v.held && v.hold < .7 ? t('voyage.waiting') : v.between ? t('voyage.interstellar') : v.closing ? t('voyage.closing') : t('voyage.cruising'),
  drop: () => t('voyage.drop'),
};
export const voyagePhase = voyage => PHASES[voyage.phase]?.(voyage) ?? '';

export function etaText(seconds) {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 100 ? s + ' s' : Math.ceil(s / 60) + ' min';
}

/**
 * game: { ctl, nav, world(), hint(text), prepare(goal), failed(goal),
 *         cue(kind), standing(goal), arrived(goal), release(goal) }
 */
export class Navigator {
  constructor(game) {
    this.game = game;
    this.goal = null;
    this.stage = 0;
    this.waited = 0;
    this.deep = false;
    game.ctl.onVoyageEnd = voyage => this.finish(voyage);
  }

  get voyage() { return this.game.ctl.voyage; }

  // No stopping and no turning between two systems.
  get committed() {
    if (!this.voyage?.between) return false;
    this.game.hint(t('voyage.noExit'));
    return true;
  }

  /** goal: { body | hole | port | star, label, destination?, … }, see voyage-route.js */
  lock(goal) {
    if (this.committed) return false;
    this.drop();
    this.voyage?.leave();
    goal.system = this.game.world().system;
    this.goal = goal;
    this.game.prepare(goal);
    return true;
  }

  clear() {
    if (this.committed) return;
    this.drop();
    this.voyage?.leave();
  }

  drop() {
    const { goal } = this;
    this.goal = null;
    if (goal?.star) this.game.release(goal);
  }

  /** The drive key. False when there is nowhere to go. */
  toggle() {
    if (!this.voyage) return !!this.goal && this.engage();
    if (!this.committed) this.voyage.leave();
    return true;
  }

  engage() {
    const { goal, game } = this, { ctl, nav } = game;
    if (!goal || ctl.voyage) return false;
    if (goal.star) game.prepare(goal);
    const voyage = new Voyage(createRoute(game.world(), goal), nav);
    if (!voyage.plan) return this.refuse(voyage.route.reason);
    voyage.goal = goal;
    this.waited = 0;
    ctl.startVoyage(voyage);
    game.prepare(goal);
    game.hint('');
    return true;
  }

  /** Seconds the voyage to the locked destination would take from here, or null. */
  estimate() {
    const { goal, game } = this;
    if (!goal || goal.star && !goal.far) return null;
    const plan = createRoute(game.world(), goal).plan(game.nav);
    return plan ? plan.seconds + VOYAGE.spool : null;
  }

  // The key did its work even when the answer is no.
  refuse(reason) {
    if (reason === 'near' || reason === 'gone') this.drop();
    this.game.hint(REFUSED[reason] || REFUSED.blocked);
    return true;
  }

  finish(voyage) {
    const { game } = this;
    if (voyage.blocked) return void this.refuse(voyage.route.reason);
    if (!voyage.arrived) return void game.hint('');
    if (this.goal === voyage.goal) this.goal = null;
    game.arrived(voyage.goal);
  }

  update(dt) {
    const { game, goal, voyage } = this;
    const { system } = game.world();
    if (goal && goal.system !== system) this.drop();
    if (voyage && voyage.goal.system !== system) game.ctl.voyage = null;
    else if (voyage?.waiting) {
      this.waited += dt;
      if (this.waited > READY_LIMIT || game.failed(voyage.goal)) {
        voyage.leave();
        game.hint(t('voyage.notReady'));
      }
    }
    // What one has come to is named as she stops dead before it, with the light and the sound of
    // that, and not when the helm is given back a second later.
    if (voyage?.plan?.dash && voyage.released && !voyage.left && this.named !== voyage.goal) { this.named = voyage.goal; game.standing?.(voyage.goal); }
    if (voyage?.held) {
      this.waited += dt;
      if (this.waited > FAR_LIMIT) voyage.goal.overdue = true;
    }
    if (voyage?.plan?.cross && voyage.between !== this.deep) {
      this.deep = voyage.between;
      game.hint('');
      if (this.deep) game.cue('voyage-shift');
      else if (voyage.crossed) game.cue('voyage-ease');
    }
    // Three sounds: the bow gathering, the jump, and letting go. A short way, below
    // where the drive is lit, has none of them.
    const v = this.voyage;
    const stage = !v ? 0 : v.lit ? 2 : this.stage >= 2 ? 3 : v.phase !== 'drop' && !v.released && v.glow > .004 ? 1 : 0;
    if (stage !== this.stage) {
      if (stage) game.cue(['', 'voyage-charge', 'voyage-enter', 'voyage-exit'][stage]);
      this.stage = stage;
    }
  }
}
