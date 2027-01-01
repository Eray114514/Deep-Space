// The first morning, up to where the player has it: the shade goes up on the world below, whose
// name and hour are written over it; the alarm; black; and the eyes open in bed (src/waking.js).
// Afterwards, on any other morning, only the eyes.
import { FILM } from './home.js';
import { Waking } from '../waking.js';

// Seconds from the cut into the cabin. The clock on the desk turns over at TICK, and that is what rings.
const SHADE = .5, NAME = 1.9, TICK = 4.9, GONE = 6.3, CUT = FILM.seconds, AWAKE = .5, RINGS = 26;
const el = (tag, name, text) => { const e = document.createElement(tag); e.className = name; if (text) e.textContent = text; return e; };

export class Opening {
  /** g: { waking, sounds, ready(), cloak(hidden), cut(), lines() -> { name, latin, place } } */
  constructor(g) { this.g = g; this.stage = null; this.pressed = () => this.skip(); }
  /** The player has nothing to do yet but watch. */
  get film() { return this.stage === 'film'; }
  /** Neither what is on the glass nor what may be done is shown. */
  get hushed() { return this.film || this.stage === 'waking' && !this.g.waking.open; }

  /** One picture is cut to the next: nothing may be seen to go over from it. */
  get sudden() { return this.film || this.stage === 'waking' && this.t < 1; }

  /** From here on it goes by itself, as soon as g.ready(). first: with the picture of the world. */
  start(stay, crew, first) {
    this.end(); this.stay = stay; this.crew = crew; this.first = first; this.t = 0; this.rung = false; this.ring = 0; const { waking } = this.g;
    if (first) { this.stage = 'film'; waking.end(); stay.picture(crew, 461); this.#title(); for (const type of ['keydown', 'pointerdown']) addEventListener(type, this.#any, true); this.pads = null; }
    else { this.stage = 'waking'; waking.shut('light'); stay.liedown(crew, { night: .9 }); }
    this.g.cloak(true);
  }

  update(dt) {
    const { g, stay } = this; if (!this.stage) return;
    if (!stay.inside) return this.end(); if (!g.ready() || !(dt > 0)) return;
    this.t += dt;
    if (this.film) {
      const { t } = this; if (t > SHADE && !stay.wants.shade) { stay.wants.shade = 1; g.sounds.play('shade'); }
      if (t > NAME) this.title?.classList.add('is-shown'); if (t > TICK && !this.rung) { this.rung = true; stay.hour(462); if (this.time) this.time.textContent = '07:42'; g.sounds.alarm(true); } if (t > GONE) this.title?.classList.remove('is-shown');
      if (this.#padPressed()) this.skip(); if (this.film && t >= CUT) this.#shut();
    } else if (this.stage === 'waking') {
      if (!g.waking.going && this.t > (this.first ? AWAKE : .05)) { g.waking.begin(this.first ? 'deep' : 'light'); if (this.first) g.sounds.play('breath'); } g.waking.update(g.waking.going ? dt : 0);
      if (!this.hushed && this.cloaked !== false) { this.cloaked = false; g.cloak(false); } if (!g.waking.on) this.stage = 'awake';
    } else if (!this.rung) return this.end();
    // (up is up; and nobody lets it ring for ever)
    if (this.rung && !this.film) { this.ring += dt; if (!stay.bed || stay.bed.stage !== 'lying' || this.ring > RINGS) { this.rung = false; g.sounds.alarm(false); } }
    g.sounds.hears = this.film ? 1 : g.waking.hears;
  }

  // Lids down, in the middle of it
  #shut() {
    const { g, stay, crew } = this; this.#off(); if (!this.rung) { this.rung = true; g.sounds.alarm(true); } this.stage = 'waking'; this.t = 0; this.cloaked = true; g.waking.shut('deep');
    stay.wants.shade = 1; stay.liedown(crew, { night: 0, morning: true }); stay.hour(462); g.cut();
  }
  #any = (e) => { if (this.film && this.g.ready() && e.code !== 'Escape' && this.t > .3) { e.stopPropagation(); this.skip(); } };
  // (a button that was let go of and is down again)
  #padPressed() { const down = (navigator.getGamepads?.() ?? []).some((pad) => pad?.buttons.some(({ pressed }) => pressed)), fresh = down && this.pads === false; this.pads = down; return fresh; }
  /** What is being shown may be passed over; it is not passed over to nothing, but to the eyes. */
  skip() { if (this.film) this.#shut(); }

  #title() {
    const { name, latin, place } = this.g.lines(), box = this.title = el('section', 'opening-title'), where = el('p', 'ot-where'); where.append(el('span', '', place), this.time = el('time', '', '07:41'));
    box.append(el('h1', 'ot-name', name), ...(latin && latin !== name ? [el('p', 'ot-latin', latin)] : []), where); document.body.append(box);
  }
  #off() { for (const type of ['keydown', 'pointerdown']) removeEventListener(type, this.#any, true); const { title } = this; if (title) { title.classList.add('is-cut'); setTimeout(() => title.remove(), 60); } this.title = this.time = null; }
  /** Whatever it was at, it is over, and the picture is clear. */
  end() { if (!this.stage) return; const { g } = this; this.#off(); this.stage = null; this.rung = false; g.sounds.alarm(false); g.sounds.hears = 1; g.waking.end(); g.cloak(false); }
}
export { Waking };
