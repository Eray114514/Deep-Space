// The map on the wrist, as it is used: the arm comes up, the globe is turned, brought
// nearer and pointed at, and the few things a traveller does on foot hang beside it.
// What it shows is WristView, where it stands HoloScene; the game is asked and told
// through `game` (main.js).
import { Matrix4, Vector3 } from 'three';
import { HoloScene, GLOBE, TABLE } from './holo-scene.js';
import { BEND, SHEET, WristView } from './wrist-view.js';
import { angleTo, FIRST } from './places.js';
import { compass } from './chart-tiles.js';
import { hardness, runFrom } from './slopes.js';
import { clock, daylight, distanceFigure, groundName } from '../hud-readings.js';
import { t } from '../i18n/index.js';

const { min, max, PI, exp, hypot, atan2, asin, abs } = Math;
const clamp = (v, a, b) => max(a, min(b, v)), ease = (from, to, rate, dt) => from + (to - from) * (1 - exp(-rate * dt));
const REACH = { x: 0.318, up: 0.165, down: 0.166 }, SPEED = 0.00050, NEAREST = 500, FOV = 0.84, REST = 1.5, LISTED = 9;
const PUSH = 70;      // pixels the hand goes on beyond the edge of the picture before whoever wears it turns with it
const NEAR = 0.80, LEFT = -0.11;   // the finger is on the line of sight to a point, so far along it; and it stays out of the list on the left
const _at = new Vector3(), AS_IT_IS = new Matrix4(), AHEAD = new Matrix4().makeTranslation(0, 0, -1);

/** Hours by the sun, 0 to 24, at a direction of a planet; both in the planet's frame. */
export function hourAt(dir, sun) {
  if (hypot(dir.x, dir.z) < 1e-4 || hypot(sun.x, sun.z) < 1e-4) return sun.y * dir.y >= 0 ? 12 : 0;
  const a = atan2(sun.z * dir.x - sun.x * dir.z, sun.x * dir.x + sun.z * dir.z); return ((12 + a * 12 / PI) % 24 + 24) % 24;
}
/** How far and which way, over the ground. */
export function wayTo(from, to, R) {
  const { east, north } = compass(from), e = to.x * east.x + to.y * east.y + to.z * east.z, n = to.x * north.x + to.y * north.y + to.z * north.z;
  return { metres: angleTo(from, to) * R, way: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'][Math.round(atan2(e, n) / PI * 4 + 8) % 8] };
}
const inWords = (metres) => { const { value, unit } = distanceFigure(metres); return `${value} ${unit}`; };
export function whereabouts(dir) {
  const lat = asin(clamp(dir.y, -1, 1)) * 180 / PI, lon = atan2(-dir.z, dir.x) * 180 / PI;
  return t('wrist.where', { lat: abs(lat).toFixed(1), ns: t(lat < 0 ? 'wrist.south' : 'wrist.north'), lon: abs(lon).toFixed(1), ew: t(lon < 0 ? 'wrist.west' : 'wrist.east') });
}
export const placeName = (kind, name = null) => name ?? (kind ? t('place.' + kind) : t('place.spot'));
/** The same of where one is bound: a spot picked on the globe is not "here". */
export const goalName = (kind, name = null) => name ?? (kind ? t('place.' + kind) : t('wrist.goal'));

export class WristMap {
  constructor({ game, camera, charts, places }) {
    this.game = game; this.camera = camera; this.charts = charts; this.places = places;
    this.wanted = false; this.open = 0; this.press = 0; this.held = null; this.pointer = { x: 0, y: 0.02 }; this.past = 0; this.still = 0; this.mode = null; this.chosen = 'self'; this.warned = 0;
    this.touch = new Vector3();
  }

  /** Something of it is in the picture. */
  get active() { return this.open > 0.002; }
  get awake() { return this.wanted || this.open > 0.002 || (this.game.arm()?.amount ?? 0) > 0.002; }

  toggle() { if (this.wanted) this.close(); else this.raise(); }

  raise() {
    if (this.wanted || !this.game.ready()) return false;
    this.scene ??= new HoloScene(); this.view ??= new WristView(this.scene);
    const planet = this.game.planet(), here = this.game.here();
    if (this.planet !== planet) { this.scene.zoom = this.zoom = 1; this.scene.sheet = null; this.scene.sheetShare = 0; }
    this.planet = planet; this.key = this.game.key(planet); this.zoom = max(1, min(this.zoom ?? 1, 30)); this.scene.zoom = this.zoom;
    this.scene.here = { ...here }; this.going = null; this.chosen = 'self'; this.mode = this.game.shore.first() ? 'shore' : null; this.model = null; this.since = 0;
    this.pointer.x = 0; this.pointer.y = 0.01; this.wanted = true; this.free = false; this.idle = REST; this.game.raised(); this.game.cue('open'); return true;
  }

  /** Ahead of the first time: what it will show is written out, a piece at a frame. True once all of it is. */
  rehearse() {
    const planet = this.game.planet(); if (!planet || this.awake) return false;
    this.scene ??= new HoloScene(); const { scene } = this; this.view ??= new WristView(scene);
    if (!this.lines) {
      this.planet = planet; this.key = this.game.key(planet); this.charts.of(this.key, planet);
      const here = this.game.here(); scene.here = { ...here }; this.lines = this.#compose({ ...here });
    }
    scene.begin(this.camera, AS_IT_IS, AHEAD); const { view } = this;
    view.allow = 1; view.owed = 0; view.lay(this.lines, { open: 1, hot: null, pointer: null }, 0); view.allow = Infinity; scene.count = 0;
    if (!view.owed) this.lines = null; return !view.owed;
  }

  close() {
    if (!this.wanted) return;
    this.wanted = false; this.held = null; this.game.cue('close');
  }

  // ---- what the hands do ---------------------------------------------------------

  /** The reader's hand moved by so many pixels of the mouse. Pushed on beyond the edge at the side, it turns the reader. */
  move(dx, dy) {
    if (!this.wanted) return false;
    const to = this.pointer.x + dx * SPEED;
    this.idle = 0; this.pointer.x = clamp(to, -REACH.x, REACH.x); this.#pushed((to - this.pointer.x) / SPEED); this.pointer.y = clamp(this.pointer.y - dy * SPEED, -REACH.down, REACH.up); this.#dragged(); return true;
  }

  #pushed(past) {
    if (!past || this.held || this.open < 0.6) { this.past = 0; return; }
    const was = Math.max(0, abs(this.past) - PUSH); this.past = this.past * past < 0 ? past : this.past + past;
    const now = Math.max(0, abs(this.past) - PUSH); if (now > was) this.game.look(Math.sign(past) * (now - was), 0);
  }

  /** The stick of a pad turns the globe itself, by so much of the picture. */
  turn(right, up) {
    if (!this.wanted || this.open < 0.6 || !(right || up)) return;
    const middle = this.scene.groundAt(0, 0); this.going = null; if (middle) this.scene.carry(middle, -right, -up);
  }

  /** From one thing that can be pressed to the next, on the side the pad's cross is pushed to. */
  hop(right, up) {
    if (!this.wanted || this.open < 0.6) return;
    const { scene: s, pointer: p } = this, on = s.hitAt(p.x, p.y); let best = null, least = Infinity;
    for (const { hit, at } of s.hits) {
      if (hit === 'card' || hit === on) continue;
      _at.copy(at).multiplyScalar(s.centre.dot(s.z) / at.dot(s.z)).sub(s.centre); const x = _at.dot(s.x), y = _at.dot(s.y);
      if (hit.startsWith('mark:') && x > -0.11) continue;      // (what stands on the globe is for the finger)
      const dx = x - p.x, dy = y - p.y, along = dx * right + dy * up, across = abs(dx * up - dy * right);
      if (along > 0.004 && along + 2.2 * across < least) { least = along + 2.2 * across; best = { x, y }; }
    }
    if (!best) return;
    p.x = clamp(best.x, -REACH.x, REACH.x); p.y = clamp(best.y, -REACH.down, REACH.up); this.idle = 0;
  }

  /** The next of the places in the list, or the one before; the globe goes there. */
  browse(by) {
    if (!this.wanted || !this.model) return;
    const ids = ['self', ...(this.model.list?.rows ?? []).map((row) => row.id)], i = ids.indexOf(this.chosen);
    this.chosen = ids[(max(0, i) + by + ids.length) % ids.length]; this.mode = null; this.model = null; this.game.cue('pick');
    this.going = { ...(this.#choice()?.dir ?? this.game.here()) };
  }

  /** Bound for what is chosen; or no longer bound. */
  course() { if (this.wanted) this.#do(this.#choice() && this.#choice().dir && !this.#craft(this.chosen) ? 'act:go' : 'act:drop'); }

  /** With a free cursor: a place of the window, each from -1 to 1. */
  aim(nx, ny) {
    if (!this.wanted || !this.scene?.wide) return false;
    const s = this.scene, d = _at.copy(s.ahead).addScaledVector(s.right, nx * s.wide).addScaledVector(s.up, ny * s.high), k = s.centre.dot(s.z) / d.dot(s.z);
    d.multiplyScalar(k).sub(s.centre); this.idle = 0; this.pointer.x = clamp(d.dot(s.x), -REACH.x, REACH.x); this.pointer.y = clamp(d.dot(s.y), -REACH.down, REACH.up); this.#dragged(); return true;
  }

  #dragged() {
    const h = this.held; if (!h) return;
    h.far = max(h.far, hypot(this.pointer.x - h.x, this.pointer.y - h.y));
    if (h.ground && h.far > 0.004) { this.going = null; this.scene.carry(h.ground, this.pointer.x, this.pointer.y); }
  }

  down() {
    if (!this.wanted || this.open < 0.6) return;
    const { x, y } = this.pointer, hit = this.scene.hitAt(x, y); this.press = 1; this.idle = 0;
    this.held = { x, y, hit, far: 0, ground: hit && !hit.startsWith('mark:') ? null : this.scene.groundAt(x, y) };
    if (hit && !hit.startsWith('mark:') && hit !== 'card') { this.held = null; this.#do(hit); }
  }

  up() {
    const h = this.held; this.held = null; if (!h || h.far > 0.004) return;
    if (h.hit?.startsWith('mark:')) { this.chosen = h.hit.slice(5); this.mode = null; this.model = null; this.game.cue('pick'); if (h.x < -0.11) { const c = this.#choice(); if (c?.dir) this.going = { ...c.dir }; } }
    else if (h.ground) { this.spot = this.scene.groundAt(h.x, h.y, (d) => this.planet.height(d, 1024)) ?? h.ground; this.chosen = 'spot'; this.mode = null; this.model = null; this.game.cue('pick'); }
  }

  /** Nearer or farther by so many notches, about where the reader points. */
  nearer(notches) { if (this.wanted) { this.zoom = clamp((this.zoom ?? 1) * 1.32 ** notches, 1, NEAREST); this.about = this.scene.groundAt(this.pointer.x, this.pointer.y); } }

  #do(what) {
    const { game } = this, cut = what.indexOf(':'), sort = what.slice(0, cut), id = what.slice(cut + 1); this.game.cue('press'); this.model = null;
    if (sort === 'tile') {
      if (id === 'map' || id === 'photo') { this.close(); return game.do[id](); }
      if (id === 'radio' || id === 'wait' || id === 'gear' || id === 'book' || id === 'shore') { const more = id === 'shore' && this.game.shore.turn?.(); this.mode = this.mode === id && !more ? null : id; return; }
      if (id === 'ship') { if (game.do[id]() !== false) this.close(); return; }
    }
    if (sort === 'row') {
      if (this.mode === 'radio') { if (id === 'list') this.close(); return game.do.radio(id); }
      if (this.mode === 'shore') { if (game.do.shore(id)) this.close(); return; }
      if (this.mode === 'gear') { if (game.do.gear(id) !== false) this.close(); return; }
      if (this.mode === 'wait') {
        const done = game.do.wait(id);
        // (to be seen from somewhere else on this world: that is shown)
        if (done === 'goal') { this.mode = null; this.chosen = 'goal'; this.going = { ...this.places.goalOn(this.key) }; } else if (done !== false) this.close();
        return;
      }
    }
    if (sort === 'act') {
      if (id === 'album') { this.close(); return game.do.album(); }
      if (this.mode === 'shore') { if (game.do.shore(id)) this.close(); return; }
      if (id === 'name') { this.close(); return game.do.name(); }
      if (id === 'drop') { if (this.places.goal) { this.places.setGoal(null); game.bound(null); } return; }
      const c = this.#choice(); if (!c) { if (id === 'keep') this.places.toggle(this.key, null, null, game.here()); return; }
      if (id === 'go') { const bound = this.places.goalOn(this.key); const same = bound && angleTo(bound, c.dir) < 2e-4; this.places.setGoal(same ? null : { key: this.key, kind: c.kind, name: c.name, dir: c.dir }); game.bound(same ? null : c); }
      if (id === 'keep') this.places.toggle(this.key, c.kind, c.figure, c.dir);
      if (id === 'back') { this.going = { ...game.here() }; this.chosen = 'self'; }
    }
  }

  // ---- what it shows ---------------------------------------------------------------

  // What stands on this world and is the traveller's: the ship, and what has been sent down
  #craft(id) {
    if (id === 'ship') { const at = this.game.ship(); return at?.dir ? { dir: at.dir, sort: 'craft', label: t('wrist.ship') } : null; }
    const at = this.game.gear(false).find((one) => one.id === id && one.dir); return at ? { dir: at.dir, sort: 'craft', label: at.name } : null;
  }

  // The place that is chosen: { kind, figure, dir, sort }
  #choice() {
    if (this.chosen === 'spot') return { dir: this.spot, kind: null, figure: null, sort: 'spot' };
    if (this.chosen === 'goal') { const dir = this.places.goalOn(this.key); return dir && { dir, kind: this.places.goal.kind, name: this.places.goal.name, figure: null, sort: 'goal' }; }
    return this.chosen === 'self' ? null : this.places.of(this.key).find((p) => p.id === this.chosen) ?? this.#craft(this.chosen);
  }

  // How the run at a place goes: slid down once, and kept
  #run({ id, dir }) { const key = `${this.key}|${id}`; if (this.slid?.key !== key) this.slid = { key, run: runFrom(this.planet, dir) }; return this.slid.run; }

  #facts(dir, here, { self = false, run = null, event = null } = {}) {
    const { planet, game } = this, hour = hourAt(dir, planet.sunDirLocal), facts = [];
    if (!self) { const { metres, way } = wayTo(here, dir, planet.R); facts.push({ label: t('wrist.distance'), value: `${inWords(metres)} · ${t('way.' + way)}` }); }
    if (event) { const { when, much } = event; facts.push({ label: t('wrist.eclipseBegins'), value: when }, { label: t('wrist.eclipseHides'), value: much }); }
    if (run) facts.push({ label: t('wrist.drop'), value: `${Math.round(run.drop)} m · ${t('wrist.run.' + ['easy', 'middling', 'steep'][hardness(run)])}` });
    if (!event) facts.push({ label: t('wrist.localTime'), value: clock(hour) });
    const air = game.weather(dir); if (air) facts.push({ label: t('wrist.weather'), value: air });
    return facts;
  }

  #card(here) {
    const { planet, game, mode } = this, foot = game.place() === 'ground';
    if (mode === 'shore') return game.shore.card();
    if (mode === 'radio') { const r = game.radio(); return { eyebrow: t('wrist.radio'), title: r.on ? r.title : t('wrist.radioOff'),
      rows: r.on ? [{ id: 'next', label: t('wrist.next') }, { id: 'prev', label: t('wrist.previous') }, { id: 'list', label: t('wrist.allTracks') }, { id: 'power', label: t('wrist.turnOff') }] : [{ id: 'power', label: t('wrist.turnOn') }, { id: 'list', label: t('wrist.allTracks') }] }; }
    if (mode === 'wait') return { eyebrow: t('wrist.now', { time: clock(hourAt(here, planet.sunDirLocal)) }), title: t('wrist.waitUntil'), rows: game.waits().map((row) => ({ ...row, label: t('warp.' + row.id) })) };
    if (mode === 'gear') return { eyebrow: t('wrist.gear'), title: t('wrist.gearSend'), rows: game.gear(true).map(({ id, label, note, can }) => ({ id, label, note, dim: !can })) };
    if (mode === 'book') {
      const { name, got, all, lines, standing } = game.book();
      return { eyebrow: `${t('album.survey')}  ·  ${t('album.standing')} ${standing}`, title: name, figure: all ? String(got) : null, unit: all ? `/ ${all}` : null,
        facts: lines.slice(0, 5).map(({ name: label, got: is }) => ({ label, value: t(is ? 'wrist.shot' : 'wrist.unshot') })), actions: [{ id: 'album', label: t('wrist.openAlbum'), main: true }] };
    }
    const c = this.#choice(), dir = c?.dir ?? here, h = planet.height(dir, min(planet.fullMaxFreq ?? 4096, 4096)), over = h - (planet.hasLiquid ? planet.seaLevel : 0);
    const country = groundName(planet, dir, h) ?? game.kind(planet);
    // (from a dock or the ship it is what lies below, and how far)
    if (!c && !foot) return { eyebrow: t('wrist.below'), title: country, facts: [{ label: t('wrist.high'), value: inWords(game.high()) }, ...this.#facts(dir, here, { self: true })], actions: this.places.goal ? [{ id: 'drop', label: t('wrist.unsetGoal') }] : [] };
    if (!c) return { eyebrow: t('wrist.youAreHere'), title: this.places.nameAt(this.key, here) ?? country, figure: String(Math.round(over)), unit: 'm', facts: this.#facts(dir, here, { self: true }), actions: [{ id: 'name', label: t('wrist.name') }, ...(this.places.goal ? [{ id: 'drop', label: t('wrist.unsetGoal') }] : []), { id: 'keep', label: t(this.places.isKept(this.key, here) ? 'wrist.kept' : 'wrist.keep'), on: this.places.isKept(this.key, here) }] };
    if (c.sort === 'craft') return { eyebrow: t('wrist.yours'), title: c.label, facts: this.#facts(dir, here), actions: [{ id: 'back', label: t('wrist.backToMe') }] };
    const bound = this.places.goalOn(this.key), going = !!bound && angleTo(bound, dir) < 2e-4, kept = this.places.isKept(this.key, dir);
    const eyebrow = c.sort === 'first' ? t('wrist.sight') : c.sort === 'met' ? t('wrist.met') : c.sort === 'near' ? t('wrist.nearby') : c.sort === 'kept' ? t('wrist.keptPlace') : c.sort === 'named' ? t('wrist.namedPlace') : c.sort === 'goal' ? t('wrist.goal') : whereabouts(dir);
    return { eyebrow, title: c.kind || c.name ? placeName(c.kind, c.name) : country, figure: c.figure ? String(Math.round(c.figure)) : over > 0 ? String(Math.round(over)) : null, unit: c.figure || over > 0 ? 'm' : null, facts: this.#facts(dir, here, { run: c.kind === 'slope' ? this.#run(c) : null, event: going && this.places.goal.event ? game.eclipse(this.places.goal.event) : null }),
      actions: [{ id: 'go', label: t(going ? 'wrist.unsetGoal' : 'wrist.setGoal'), main: true, on: going }, { id: 'keep', label: t(kept ? 'wrist.kept' : 'wrist.keep'), on: kept }] };
  }

  // The nearest of the places on this world, and always the one that is chosen
  #list(here, marks) {
    const rows = marks.filter((m) => m.kind === 'place' || m.kind === 'goal').map((m) => ({ id: m.id, label: m.label, warm: m.warm, on: m.chosen, sort: m.small || m.warm ? 'met' : 'first', first: m.kind === 'goal', far: angleTo(here, m.dir) * this.planet.R }));
    rows.sort((a, b) => (b.first - a.first) || a.far - b.far); const on = rows.findIndex((r) => r.on); if (on >= LISTED) rows.splice(LISTED - 1, 0, ...rows.splice(on, 1));
    return { title: t('map.sights'), rows: rows.slice(0, LISTED).map((r) => ({ ...r, note: inWords(r.far) })) };
  }

  // In port it keeps the hours of the port, as every other clock there does
  #clock(hour) { const port = this.game.portHour?.() ?? null; return { clock: clock(port ?? hour), clockName: t(port === null ? 'wrist.localTime' : 'wrist.portTime') }; }

  #compose(here) {
    const at = this.game.place(), foot = at === 'ground', { game, planet, places, key } = this, sun = planet.sunDirLocal, hour = hourAt(here, sun), ship = game.ship(), gear = game.gear(false), radio = game.radio(), book = game.book(), out = gear.find((one) => one.dir) ?? null;
    const { rise, set } = daylight(new Vector3(here.x, here.y, here.z), sun), day = hour > rise && hour < set, height = (d) => planet.height(d, 512), marks = [];
    const bound = places.goalOn(key);
    for (const p of places.of(key)) {
      if (bound && angleTo(bound, p.dir) < 2e-4) continue;
      marks.push({ id: p.id, kind: 'place', dir: p.dir, height: max(0, height(p.dir)), label: placeName(p.kind, p.name), warm: p.sort === 'kept' || p.sort === 'named', small: p.sort === 'met' || p.sort === 'near', chosen: this.chosen === p.id });
    }
    if (this.chosen === 'spot' && this.spot) marks.push({ id: 'spot', kind: 'pick', dir: this.spot, height: max(0, height(this.spot)), chosen: true });
    if (bound) marks.push({ id: 'goal', kind: 'goal', dir: bound, height: max(0, height(bound)), warm: true, always: true, label: goalName(places.goal.kind, places.goal.name), chosen: this.chosen === 'goal' });
    for (const at of [{ id: 'ship', name: t('wrist.ship'), dir: ship?.dir }, ...gear]) if (at.dir) marks.push({ id: at.id, kind: 'craft', dir: at.dir, height: max(0, height(at.dir)), label: at.name, chosen: this.chosen === at.id });
    marks.push({ id: 'self', kind: 'self', dir: here, height: max(0, height(here)), label: t(foot ? 'wrist.youAreHere' : 'wrist.below'), always: true, way: null });
    return {
      name: game.name(planet), kind: game.kind(planet), ...this.#clock(hour), where: foot ? whereabouts(here) : t('wrist.over', { far: inWords(game.high()) }), marks, card: this.#card(here), list: this.#list(here, marks),
      day: this.mode === 'wait' ? { hour, rise, set, to: this.hot === 'row:sunrise' ? rise : this.hot === 'row:sunset' ? set : null } : null,
      tiles: [
        { id: 'map', icon: 'map', label: t('wrist.starMap') }, { id: 'shore', icon: 'shore', label: t('farshore.name'), note: game.shore.tile(), on: this.mode === 'shore' }, ...(foot ? [{ id: 'photo', icon: 'photo', label: t('wrist.photo') }] : []),
        { id: 'book', icon: 'book', label: t('album.survey'), note: book.all ? `${book.got} / ${book.all}` : t('album.standing') + ' ' + book.standing, on: this.mode === 'book' },
        { id: 'radio', icon: 'radio', label: t('wrist.radio'), note: radio.on ? radio.title : t('wrist.off'), on: this.mode === 'radio' },
        // (what comes down from orbit, and what is waited for, is for whoever stands on the ground)
        ...(!foot ? [] : [
        { id: 'wait', icon: 'wait', label: t('wrist.wait'), note: t(day ? 'wrist.sunsetAt' : 'wrist.sunriseAt', { time: clock(day ? set : rise) }), on: this.mode === 'wait' },
        { id: 'ship', icon: 'ship', label: t('wrist.callShip'), note: ship?.note, dim: !ship?.can }, { id: 'gear', icon: 'gear', label: t('wrist.gear'), note: out ? `${out.name} · ${out.note}` : t('wrist.inOrbit'), on: this.mode === 'gear' }]),
      ],
      hint: this.game.hints(),
    };
  }

  // ---- every frame -------------------------------------------------------------------

  /** Before the picture. dt in seconds of the clock on the wall. */
  update(dt) {
    if (!this.awake) return;
    const { scene, game } = this, arm = game.arm(), planet = this.planet;
    if (game.stopped()) return;            // (the game stands still, and this with it: it is there when it goes on)
    if (this.wanted && (!game.holds() || game.planet() !== planet)) this.close();
    if (this.wanted && !this.free) this.free = game.empty();   // a gun is put away first
    // light comes once the arm is nearly up, and goes before it is let down
    const up = arm?.amount ?? 0, go = this.wanted && up > 0.72 ? 1 : 0; this.open = go ? min(1, this.open + dt / 0.55) : max(0, this.open - dt / 0.22);
    if (arm) arm.lit = this.open;
    this.press = max(0, this.press - dt * 5); this.idle += dt; scene.seconds = (scene.seconds + dt) % 1000;
    const chart = this.charts.of(this.key, planet), here = game.here();
    // the first few marks of a world are looked for once, by the map's own thread
    if (chart.faces && this.places.needsSurvey(this.key)) { if (chart.found) this.places.begin(this.key, chart.found); else this.charts.survey(chart, [], FIRST); }
    scene.chart = chart; scene.radius = planet.R; scene.highest = chart.highest; scene.sun = planet.sunDirLocal; scene.gain = game.gain();
    if (this.zoom !== scene.zoom) {
      scene.zoom = abs(this.zoom - scene.zoom) < 0.002 * this.zoom ? this.zoom : exp(ease(Math.log(scene.zoom), Math.log(this.zoom), 11, dt));
      if (this.about && scene.frame) { scene.begin(this.camera, arm.frame, arm.picture); scene.carry(this.about, this.pointer.x, this.pointer.y); }
    } else this.about = null;
    if (this.going) { const g = this.going, k = 1 - exp(-7 * dt), a = scene.here; for (const c of ['x', 'y', 'z']) a[c] += (g[c] - a[c]) * k; const l = hypot(a.x, a.y, a.z) || 1; for (const c of ['x', 'y', 'z']) a[c] /= l; if (angleTo(a, g) < 1e-4) this.going = null; }
    // the finer sheet, once the hand rests
    const { x, y, z } = scene.here, moved = this.last ? hypot(x - this.last.x, y - this.last.y, z - this.last.z) * scene.zoom : 1; this.still = moved > 0.02 || this.zoom !== scene.zoom ? 0 : this.still + dt; if (moved > 0.02) this.last = { x, y, z };
    // (asked for where the picture is on its way to, and not only once it is there)
    if (this.zoom !== this.asked) { this.asked = this.zoom; this.settled = 0; } else this.settled += dt;
    if (this.open && this.zoom > 1.6 && !this.held && (this.still > 0.18 || this.going || this.settled > 0.1 && this.zoom !== scene.zoom)) {
      const k = scene.zoom / this.zoom, { about } = this, to = this.going ? { ...this.going } : { x, y, z };
      if (about && !this.going) { for (const c of ['x', 'y', 'z']) to[c] = about[c] + (to[c] - about[c]) * k; const l = hypot(to.x, to.y, to.z); for (const c of ['x', 'y', 'z']) to[c] /= l; }
      this.charts.look(chart, to, min(1.2, 2 * asin(min(1, TABLE / (GLOBE * this.zoom)))), [48, 112, 224, 448], { wide: 1536 });
    }
    const sheet = scene.zoom > 1.4 && chart.sheet?.tall === 1 ? chart.sheet : null; if (sheet && scene.sheet !== sheet) { if (scene.sheet?.centre !== sheet.centre) scene.sheetShare = 0; scene.sheet = sheet; }
    scene.sheetShare = sheet ? ease(scene.sheetShare, 1, 7, dt) : ease(scene.sheetShare, 0, 14, dt);
    const summit = sheet && scene.sheetShare > 0.05 ? sheet.highest : chart.highest; scene.summit = scene.summit ? ease(scene.summit, summit, 6, dt) : summit;
    const lowest = sheet && scene.sheetShare > 0.05 ? sheet.lowest : chart.lowest; scene.sea = !!planet.hasLiquid; scene.floor = ease(scene.floor, scene.sea ? max(0, lowest) : lowest, 6, dt);
    // (whoever has left the ground while it folds away stands nowhere on it)
    if (!this.open || !arm || !game.planet()) { scene.count = 0; return; }
    scene.begin(this.camera, arm.frame, arm.picture);
    this.since -= dt; if (!this.model || this.since <= 0) { this.model = this.#compose({ ...here }); this.since = 0.25; }
    const self = this.model.marks.at(-1); self.dir = { ...here }; const f = game.facing(); self.way = { x: here.x + f.x * 0.1 / scene.zoom, y: here.y + f.y * 0.1 / scene.zoom, z: here.z + f.z * 0.1 / scene.zoom };
    this.view.lay(this.model, { open: this.open, hot: this.hot, pointer: this.wanted ? { ...this.pointer, press: this.press } : null, busy: !!this.held || this.idle < REST }, dt);
    const hot = this.wanted && !this.held ? scene.hitAt(this.pointer.x, this.pointer.y) : this.hot;
    if (hot !== this.hot) { this.hot = hot; if (hot && hot !== 'card') game.cue('hover'); if (this.mode === 'wait') this.since = 0; }
    const { x: px, y: py } = this.pointer; scene.at(px, py, abs(px) < 0.11 && py > SHEET.foot ? 0.03 : px ** 2 / (2 * BEND) + 0.006, this.touch).multiplyScalar(NEAR).add(scene.eye);
  }

  /** For the body: { open, touch, press }. The pointing hand is let down when it rests, and nothing is behind it. */
  get gesture() { return this.awake ? { open: this.wanted && !!this.free, touch: this.wanted && this.open > 0.3 && (this.held || (this.idle < REST && this.pointer.x > LEFT)) ? this.touch : null, press: this.press } : null; }

  /** How far the eye leans in, as a share of the field of view. */
  lens(open = this.open) { const k = open * open * (3 - 2 * open); return 1 + (FOV - 1) * k; }
}
