// The jets in the pack and at the calves. A second press of the jump key, off
// the ground, is one hard kick; holding it burns steadily and climbs until the
// charge is gone. On foot again they fill by themselves. Metres, seconds.
export const JETS = Object.freeze({
  kick: 4.6,          // how high one kick carries, on the ground's own pull
  kickTime: 0.13,     // it is a push, not a step in the speed
  kickCost: 0.17,
  climb: 8.6,         // the steady climb a held key settles at
  lasts: 4.4,         // seconds of holding in one charge
  after: 0.27,        // a key held from the ground lights them this long after the jump
  ahead: 9.6, dash: 12.4,   // the pace over the ground while they burn, and with the run key
  fills: 3.1, rests: 0.45,  // seconds on foot to be full, and before it begins
  catches: 4.2,       // a hard fall is braked to this just over the ground,
  keeps: 0.10,        // on what a climb is never given
});

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class SuitJets {
  constructor() { this.reset(); }

  reset() {
    this.charge = 1;     // 0..1
    this.power = 0;      // how hard they burn now, eased, 0..1.5: for the flame and the sound
    this.flown = false;  // off the ground by them: what is carried in the air is kept
    this.lit = 0;        // seconds since the last kick
    this.push = 0;       // of a kick, still to be given
    this.aloft = 0; this.rest = 0; this.dry = false; this.braking = false; this.time = 0;
    this.kicks = 0;      // counted up at each, for whoever sounds and draws it
  }

  /** 0..1: what is left to climb with. */
  get left() { return Math.max(0, (this.charge - JETS.keeps) / (1 - JETS.keeps)); }

  /** What they add to the climb in this step, m/s.
      pressed, held: the jump key. free: neither feet nor hull hold the walker up. climb: m/s up. height: over the ground. pull: gravity. */
  step({ dt, pressed, held, free, afloat = false, climb, height, pull }) {
    this.time += dt; this.lit += dt; let gain = 0, want = 0;
    if (!free && !afloat) {
      this.aloft = 0; this.push = 0; this.dry = false; this.braking = false; this.rest += dt; this.flown = false;
      if (this.rest > JETS.rests) this.charge = Math.min(1, this.charge + dt / JETS.fills);
    } else {
      this.aloft += dt; if (!afloat || pressed) this.rest = 0;
      if (afloat && !pressed && this.push <= 0) { this.aloft = 0; this.dry = false; this.rest += dt; if (this.rest > JETS.rests) this.charge = Math.min(1, this.charge + dt / (2 * JETS.fills)); }
      if (pressed && (this.aloft > 0.05 || afloat) && this.charge > JETS.keeps + 0.03 && this.lit > 0.18) {
        // (a kick against a fall first stops the fall; on a small world it is no less a kick)
        const up = Math.sqrt(2 * JETS.kick * Math.max(pull, 4)), share = clamp((this.charge - JETS.keeps) / JETS.kickCost, 0.35, 1);
        this.push = Math.max(0, up * share - Math.max(climb, -14) * (climb > 0 ? 0.45 : 1)); this.pushed = this.push;
        this.charge = Math.max(JETS.keeps, this.charge - JETS.kickCost); this.lit = 0; this.kicks++; this.flown = true;
      }
      if (this.push > 0) { const now = Math.min(this.push, this.pushed * dt / JETS.kickTime); this.push -= now; if (this.push < 1e-6) this.push = 0; gain += now + pull * dt; want = 1.5; }
      else if (held && !afloat && !this.dry && this.charge > JETS.keeps && (this.flown ? this.lit > 0.16 : this.aloft > JETS.after)) {
        // the last of it comes in coughs
        const low = clamp((this.charge - JETS.keeps) / 0.12, 0, 1), cough = low < 1 ? 0.55 + 0.45 * low - 0.45 * (1 - low) * Math.max(0, Math.sin(this.time * 47) + Math.sin(this.time * 31)) : 1;
        gain += clamp(pull + (JETS.climb - climb) * 2.3, 0, pull + 15) * Math.max(cough, 0) * dt; want = Math.max(0.12, cough); this.flown = true;
        this.charge -= dt / JETS.lasts; if (this.charge <= JETS.keeps) { this.charge = JETS.keeps; this.dry = true; }
      } else {
        // left alone, they still break a hard fall at the last moment
        const slow = climb * climb - JETS.catches * JETS.catches, need = height > 0.05 ? slow / (2 * height) : 0;
        if (climb < -JETS.catches - (this.braking ? 0 : 2.5) && this.charge > 0 && (this.braking || need > 24)) {
          this.braking = true; gain += pull * dt + Math.min(need * 1.08, 60) * dt; want = clamp(need / 30, 0.5, 1.3); this.charge = Math.max(0, this.charge - dt * 0.06); this.flown = true;
        } else this.braking = false;
      }
    }
    this.power += (want - this.power) * (1 - Math.exp(-dt * (want > this.power ? 26 : 9))); if (this.power < 1e-3 && !want) this.power = 0;
    return gain;
  }
}
