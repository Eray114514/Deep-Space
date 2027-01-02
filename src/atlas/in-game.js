// The wrist's map and the marks on it, tied to the game: which keys raise it, what the
// mouse does while it is up, what is come upon on the way, and where one is bound.
// `g` is what the game shows of itself (main.js).
import { Vector3 } from 'three';
import { angleTo } from './places.js';
import { remember, trueFall } from './falls.js';
import { WristMap, goalName, placeName } from './wrist.js';
import { distanceText } from '../hud-readings.js';
import { pad, registerPadSurface } from '../pad-state.js';
import { inputDevice } from '../key-glyphs.js';
import { buttonLabel } from '../pad-bindings.js';
import { tutorialHintsEnabled } from '../game-prefs.js';
import { t } from '../i18n/index.js';

const COUNTRY = 6000, MOVED = 9000;      // m up, below which the country about one is looked over, and how far one goes before it is another
const LOOK_ABOUT = 2.6, LOW = 2600, FALLS_HIGH = 25, QUIET = 24, PRESSED = 10;
// How near is there: a place that was only pointed at on a globe is not looked for to the metre,
// and from the air it is reached when it lies before one. [with a name, without], in metres.
const RUNS_EVERY = 500;       // metres from one look for a run down the snow to the next
// What is looked at from one spot is reached when it fills some of the view, and its mark stays till one
// has walked up to it, has it in a picture, or has gone off again.
const THERE = { ground: [600, 1000], air: [3000, 5000], seen: 750 }, LOOK_GOAL = 0.4, AT_IT = 130, OFF = 9000;
/** away: metres over the ground to where one is bound, from: what they were when it was picked; seen: metres through the air to what is to be seen there. */
export const reached = ({ away, high, foot, named, from = Infinity, seen = null }) => (seen !== null ? seen < Math.min(THERE.seen, Math.max(80, from * 0.7)) : Math.hypot(away, high) < Math.min(THERE[foot ? 'ground' : 'air'][named ? 0 : 1], Math.max(80, from * 0.4)));
const _dir = new Vector3(), _place = new Vector3();

export class WristInGame {
  constructor(g, { camera, canvas }) {
    this.g = g; this.places = g.places; this.charts = g.charts;
    this.map = new WristMap({ camera, charts: this.charts, places: this.places, game: this.#answers() });
    this.look = LOOK_ABOUT; this.near = 0; this.quiet = 0; this.offered = null; this.then = null; this.suitRadio = false; this.esc = false;
    this.#listen(canvas);
    registerPadSurface('wrist', {
      up: () => this.map.wanted, press: (on) => (on ? this.map.down() : this.map.up()), close: () => this.map.close(), nearer: (n) => this.map.nearer(n),
      turn: (x, y) => this.map.turn(x, y), hop: (x, y) => this.map.hop(x, y), browse: (by) => this.map.browse(by), course: () => this.map.course(),
    });
  }

  // What the map asks of the game, with what is the wrist's own answered here.
  #answers() {
    const { g } = this;
    return { ...g.wrist,
      // what the hands do here: for the mouse only while hints are on, for a pad always
      hints: () => {
        if (inputDevice() !== 'pad') return tutorialHintsEnabled() ? t(g.wrist.place() === 'seat' ? 'wrist.hintSeat' : 'wrist.hint') : null;
        const key = (name) => buttonLabel(name, pad.family);
        return t('wrist.hintPad', { turn: key('L'), out: key('LT'), in: key('RT'), pick: key('A'), course: key('X') });
      },
      bound: (c) => { this.offered = null; this.word = () => (c ? t(g.wrist.place() === 'seat' ? 'wrist.boundSeat' : 'wrist.boundFor', { name: goalName(c.kind, c.name) }) : t('wrist.unbound')); },
      // (aboard it is the ship's own set that is worked from here)
      radio: () => { const s = g.radio.getState(); return { on: (this.suitRadio || g.aboard()) && s.powerOn, title: s.track?.title ?? '' }; },
      do: {
        shore: (id) => { const goes = g.shore.press(id); return goes; }, name: () => { this.then = g.name; },
        map: () => g.starMap(), photo: () => { this.then = g.photo; }, album: () => { this.then = g.album; }, ship: () => g.callShip(), gear: (id) => g.callGear(id), wait: (kind) => g.wait(kind),
        radio: (id) => {
          const { radio } = g;
          if (id === 'list') { if (!g.aboard()) this.suitRadio = true; return g.radioPanel(); }
          if (id === 'power' && g.aboard()) { g.hearRadio(); return radio.setPower(!radio.getState().powerOn); }
          if (id === 'power') { const on = this.suitRadio && radio.getState().powerOn; this.suitRadio = !on; if (!on) { g.hearRadio(); radio.setPower(true); radio.play(); } return; }
          radio[id]();
        },
      } };
  }

  #listen(canvas) {
    const { map } = this, on = (name, fn) => window.addEventListener(name, (e) => { if (map.wanted && !this.g.wrist.stopped() && fn(e) !== false) { e.stopImmediatePropagation(); e.preventDefault(); } }, { capture: true, passive: false });
    const free = (e) => { const r = canvas.getBoundingClientRect(); map.aim((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); };
    // Held down, the right button is for looking round; only pressed, it puts the map away. (In the seat one does not turn round.)
    let turning = null;
    on('pointermove', (e) => { if (turning) { turning.far += Math.abs(e.movementX) + Math.abs(e.movementY); this.g.wrist.look(e.movementX, e.movementY); } else if (document.pointerLockElement) map.move(e.movementX, e.movementY); else free(e); });
    on('mousemove', () => {});
    on('mousedown', (e) => { if (e.button === 2) { if (this.g.wrist.place() === 'seat') map.close(); else turning = { far: 0 }; } else if (e.button === 0) map.down(); });
    on('wheel', (e) => map.nearer(-e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1) / 100));
    window.addEventListener('mouseup', (e) => { if (e.button === 2) { if (turning && turning.far < PRESSED) map.close(); turning = null; } else map.up(); }, true);
    window.addEventListener('blur', () => { turning = null; });
    on('keydown', (e) => {
      if (e === this.raisedBy) return false;      // the press that raised it is not also the one that puts it away
      if (e.code === 'Tab' || e.code === 'Escape') { if (!e.repeat) { this.esc = e.code === 'Escape'; map.close(); } return true; }
      if (e.repeat) return ['KeyM', 'KeyN', 'KeyP'].includes(e.code);
      if (e.code === 'KeyM') { map.close(); this.g.starMap(); return true; }
      if (e.code === 'KeyN') { map.mode = map.mode === 'radio' ? null : 'radio'; map.model = null; return true; }
      if (e.code === 'KeyP') { map.close(); this.then = this.g.photo; return true; }
      // These want the hands, or the ground: the arm goes down and they do their work.
      if (/^(Digit|Numpad)\d$|^Key[GRQTYFE]$|^Shift/.test(e.code)) map.close();
      return false;
    });
    // The Escape that puts the map away does not also stop the game.
    window.addEventListener('keyup', (e) => { if (e.code === 'Escape' && this.esc) { this.esc = false; this.g.holdMouse(); } }, true);
  }

  /** The key of the map, on foot. True when it is answered here. */
  key(mode = null, event = null) { if (!this.map.wanted && !this.map.raise()) return false; this.raisedBy = event; if (mode) this.map.mode = mode; return true; }

  /** Done once the arm is down again. False if it is not up, and there is nothing to wait for. */
  after(go) { if (!this.map.awake) return false; this.map.close(); this.then = go; return true; }

  /** The mouse was let go: with the map up that only puts it away. Unless the reader has gone to
      another window: then the game stops with the map as it is. Which it was shows a moment later. */
  released() {
    if (this.g.wrist.stopped() || !this.map.wanted && !this.esc) return false;
    this.esc = true;
    if (this.map.wanted) setTimeout(() => {
      if (document.hidden || !document.hasFocus()) { this.esc = false; this.g.stop(); } else this.map.close();
    }, 80);
    return true;
  }

  /** Ahead of the walker's step: the eyes stay where the arm can follow them. `of` is whose: what has the angle, by the name `as`. */
  steady(of, dt, as = 'pitch') {
    if (!this.map.wanted) return;
    const p = of[as], to = Math.max(-0.5, Math.min(0.4, p)); of[as] = p + (to - p) * (1 - Math.exp(-9 * dt));
  }

  /** After the body has moved. `real` seconds on the wall. */
  update(real) {
    this.map.update(real);
    if (!this.ready && !this.map.awake && this.g.wrist.ready() && this.map.rehearse()) { this.ready = true; this.g.shown(this.map.scene); }
    if (this.then && !this.map.awake) { const go = this.then; this.then = null; go(); }
    if (this.word && !this.map.wanted) { this.g.say(this.word); this.word = null; }     // once it can be read
    this.#places(real);
  }

  /** Where the traveller, the ship and the rover are, for the star map: { key, self, facing, ship, rover }, or null. */
  standing() {
    const at = this.g.standing(); if (!at) return null;
    const { wrist } = this.g, beside = at.foot ? { ship: wrist.ship().dir, rover: wrist.gear(false).find(({ id }) => id === 'rover')?.dir } : null;
    return { key: wrist.key(at.planet), self: at.up, facing: at.facing, ...beside };
  }

  /** Bound for a place, or for none. flown: the drive has been given the course already. */
  goal(goal, flown = false) {
    this.places.setGoal(goal); this.offered = flown ? this.places.goal : null; this.map.model = null;
    const here = goal && this.g.standing()?.planet;
    if (!flown) this.g.say(() => (goal ? t(here && this.g.wrist.key(here) !== goal.key ? 'wrist.boundAbroad' : 'wrist.boundFor', { name: goalName(goal.kind, goal.name) }) : t('wrist.unbound')));
  }

  /**
   * The fall one is bound for, on the world it is on: where its water is, and the spot to see it from (falls.js). Null for any other goal.
   * A goal that leads to none, out of an old save, is changed here for the nearest that runs, and that is said.
   */
  sight(planet) {
    const { places } = this, { goal } = places; if (goal?.kind !== 'falls' || !planet?.landform) return null; if (this.asked?.goal === goal) return this.asked.site;
    const key = this.g.wrist.key(planet), dir = places.goalOn(key); if (!dir) return null;
    const near = places.of(key).filter(({ kind }) => kind === 'falls').map((p) => p.dir).sort((a, b) => angleTo(a, dir) - angleTo(b, dir)), found = trueFall(planet, dir, near);
    if (!found || found.moved) {
      const words = found ? 'wrist.fallMoved' : 'wrist.fallNone', { name } = goal; places.setGoal(found && { key, kind: 'falls', dir: found.site.dir, ...(name && { name }) }); this.map.model = null;
      if (this.offered === goal) this.offered = places.goal; if (this.abroad === goal) this.abroad = places.goal; this.g.say(() => t(words));
    }
    this.asked = { goal: places.goal, site: found?.site ?? null }; return this.asked.site;
  }

  /** Bound for a place on this world or another of its system, and what is to be said of it. */
  bind(goal, words) { this.places.setGoal(goal); this.offered = null; this.abroad = this.places.goal; this.map.model = null; this.word = words; }

  // ---- places ------------------------------------------------------------------------

  #places(dt) {
    this.quiet -= dt; this.look -= dt; const { places } = this;
    if (this.look > 0 && (!places.goal || (this.near -= dt) > 0)) return;
    const at = this.g.where(); if (!at) return;
    this.near = LOOK_GOAL;
    const { planet, up, high, foot, flying } = at, key = this.g.wrist.key(planet), goal = places.goalOn(key);
    if (goal) {
      const site = this.sight(planet), away = angleTo(site?.dir ?? goal, up) * planet.R, seen = site && this.bound(planet, this.g.eye()).metres;
      if (this.set !== places.goal) { this.set = places.goal; this.from = away; }      // (set from close by, it is not reached at once)
      if (this.before) { if (foot && seen < AT_IT || away > OFF) this.done(); }
      // (the ship's program says itself when it is there)
      else if (places.goal && !this.g.flown() && reached({ away, high, foot, named: !!places.goal.kind, from: this.from, seen })) this.arrive();
    }
    // One that was picked on another world: the way there is flown first.
    else if (flying && places.goal && this.abroad === places.goal && this.offered !== places.goal) {
      const world = this.g.world(places.goal.key); if (world) { this.offered = places.goal; this.g.course(world, places.goalOn(places.goal.key), placeName(places.goal.kind, places.goal.name)); }
    }
    if (this.look > 0) return;
    this.look = LOOK_ABOUT;
    if (foot) places.visit(key);
    this.charts.of(key, planet, true, true);        // (so that a map opened here is there at once)
    const old = places.doubtful(key); if (old.length) this.charts.seek('mend', key, planet, { marks: old }, (found) => { for (const { site } of found) remember(planet, site); if (places.mend(key, old, found)) this.map.model = null; });
    // What there is for a day's outing from here, looked over again once one has gone some way
    if (high < COUNTRY && !this.g.flown() && !(this.about?.key === key && angleTo(this.about.at, up) * planet.R < MOVED)) {
      const spot = { x: up.x, y: up.y, z: up.z }, keep = places.of(key).filter(({ sort }) => sort !== 'near').map(({ dir }) => ({ x: dir.x, y: dir.y, z: dir.z }));
      if (this.charts.seek('around', key, planet, { dir: spot, keep }, (found) => { for (const { site } of found) remember(planet, site); places.about(key, spot, found); this.map.model = null; })) this.about = { key, at: spot };
    }
    if (high > LOW || this.quiet > 0) return;
    const spot = { x: up.x, y: up.y, z: up.z };
    const run = foot && !(this.ran?.key === key && angleTo(this.ran.at, spot) * planet.R < RUNS_EVERY);
    if (this.charts.ask(key, planet, spot, ({ falls, place, run }) => {
      remember(planet, falls);
      if (falls?.high > FALLS_HIGH && this.#met(key, { kind: 'falls', figure: falls.high }, falls.dir)) return;
      if (place && this.#met(key, place, spot)) return;
      if (run) this.#met(key, { kind: 'slope', figure: run.long }, run.dir);
    }, run) && run) this.ran = { key, at: spot };
  }

  /** There. ahead: the ship's program has brought one, and turned her to it. */
  arrive(ahead = false) {
    const { goal } = this.places; if (!goal) return;
    const dir = this.places.goalOn(goal.key), stays = this.asked?.goal === goal && !!this.asked.site;
    if (stays) this.there = goal; else this.places.setGoal(null);
    this.map.model = null; this.g.say(() => t(stays ? ahead ? 'wrist.ahead' : 'wrist.atMark' : 'wrist.arrived', { name: goalName(goal.kind, goal.name) })); this.quiet = QUIET;
    // (one that was only suggested is on the map from now on; a storm moves on)
    if (goal.kind && goal.kind !== 'storm' && dir) this.places.meet(goal.key, { kind: goal.kind }, dir);
  }

  /** True while one is before what one came to see, and only its mark is left to show. */
  get before() { return !!this.there && this.there === this.places.goal; }

  /** What one came to see has been seen: nothing more needs to point at it. */
  done(kind = null) { if (!this.before || kind && this.there.kind !== kind) return; this.there = null; this.places.setGoal(null); this.map.model = null; }

  #met(key, place, dir) {
    if (!this.places.meet(key, place, dir)) return false;
    this.quiet = QUIET; this.map.model = null; this.g.say(() => t('wrist.found', { name: placeName(place.kind) })); return true;
  }

  /** The place one is bound for on this world: { name, at (universe), metres }, or null. */
  bound(planet, from) {
    if (!planet || planet.isGasGiant || !this.places.goal) return null;
    const site = this.sight(planet), { goal } = this.places, dir = this.places.goalOn(this.g.wrist.key(planet)); if (!dir) return null;
    if (this.stood !== goal) { this.stood = goal; this.ground = planet.surfaceRadius(_dir.set(dir.x, dir.y, dir.z)); }
    // (of a fall it is the water that is pointed at, and not the ground over it)
    planet.localPositionToWorld(site ? _dir.set(site.water.x, site.water.y, site.water.z) : _dir.set(dir.x, dir.y, dir.z).multiplyScalar(this.ground), _place);
    const metres = _place.distanceTo(from); return { name: goalName(goal.kind, goal.name), at: _place, metres, text: distanceText(metres) };
  }
}
