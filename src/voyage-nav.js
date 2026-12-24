// The locked destination and the voyage to it. Flight itself is voyage.js,
// geometry is voyage-route.js; the game supplies everything it can see or say.
import { Voyage } from './voyage.js';
import { createRoute } from './voyage-route.js';

const READY_LIMIT = 20;
const REFUSED = {
  structure: '航路受阻 · 请先驶离附近构件',
  blocked: '当前航路受阻 · 请调整位置后重试',
  gone: '目的地暂不可用 · 请在星图重新选择',
  near: '已在目的地附近',
};

const PHASES = {
  align: v => v.waiting ? '等待目的地数据' : v.off > .25 ? '对准航向' : '远航蓄能 ' + Math.floor(100 * v.charge) + '%',
  climb: () => '离场爬升',
  run: v => v.closing ? '减速进近' : '远航',
  drop: () => '脱离远航',
};
export const voyagePhase = voyage => PHASES[voyage.phase]?.(voyage) ?? '';

export function etaText(seconds) {
  const s = Math.max(1, Math.ceil(seconds));
  return s < 100 ? s + ' s' : Math.ceil(s / 60) + ' min';
}

/**
 * game: { ctl, nav, world(), hint(text), prepare(goal), failed(goal), near(port),
 *         dock(port, velocity), cue(kind), arrived(goal) }
 */
export class Navigator {
  constructor(game) {
    this.game = game;
    this.goal = null;
    this.stage = 0;
    this.waited = 0;
    game.ctl.onVoyageEnd = voyage => this.finish(voyage);
  }

  get voyage() { return this.game.ctl.voyage; }

  /** goal: { body | hole | port, label, destination?, … }, see voyage-route.js */
  lock(goal) {
    this.voyage?.leave();
    goal.system = this.game.world().system;
    this.goal = goal;
    this.game.prepare(goal);
  }

  clear() {
    this.goal = null;
    this.voyage?.leave();
  }

  /** The drive key. False when there is nowhere to go. */
  toggle() {
    if (!this.voyage) return !!this.goal && this.engage();
    this.voyage.leave();
    return true;
  }

  engage() {
    const { goal, game } = this, { ctl, nav } = game;
    if (!goal || ctl.voyage) return false;
    if (goal.port && game.near(goal.port)) {
      this.goal = null;
      game.dock(goal.port, ctl.travelVelocity.clone());
      return true;
    }
    const voyage = new Voyage(createRoute(game.world(), goal), nav);
    if (!voyage.plan) return this.refuse(voyage.route.reason);
    voyage.goal = goal;
    this.waited = 0;
    ctl.startVoyage(voyage);
    game.prepare(goal);
    game.hint('');
    return true;
  }

  // The key did its work even when the answer is no.
  refuse(reason) {
    if (reason === 'near' || reason === 'gone') this.goal = null;
    this.game.hint(REFUSED[reason] || REFUSED.blocked);
    return true;
  }

  finish(voyage) {
    const { game } = this;
    if (voyage.blocked) return void this.refuse(voyage.route.reason);
    if (!voyage.arrived) return void game.hint('');
    if (this.goal === voyage.goal) this.goal = null;
    if (voyage.goal.port) game.dock(voyage.goal.port, voyage.axis.clone().multiplyScalar(voyage.speed));
    else game.arrived(voyage.goal);
  }

  update(dt) {
    const { game, goal, voyage } = this;
    const { system } = game.world();
    if (goal && goal.system !== system) this.goal = null;
    if (voyage && voyage.goal.system !== system) game.ctl.voyage = null;
    else if (voyage?.waiting) {
      this.waited += dt;
      if (this.waited > READY_LIMIT || game.failed(voyage.goal)) {
        voyage.leave();
        game.hint('目的地尚未就绪 · 请稍后再试');
      }
    }
    // Three sounds: the bow gathering, the jump, and letting go.
    const lit = this.voyage;
    const stage = !lit ? 0 : lit.released ? 3 : lit.phase === 'run' ? 2 : lit.phase !== 'drop' && lit.glow > .004 ? 1 : 0;
    if (stage !== this.stage) {
      if (stage) game.cue(['', 'voyage-charge', 'voyage-enter', 'voyage-exit'][stage]);
      this.stage = stage;
    }
  }
}
