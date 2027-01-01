// What is drawn with is chosen when a page begins (graphics-settings.js), so a player who changes it in
// the middle of a game gets a fresh page. Everything is put back as it stood: who was where and looked
// which way, the ship, and the hour. The note between the two pages is for this tab and for this once:
// it is no save (game-save.js), and one that has lain about is not read.
import { Quaternion, Vector3 } from 'three';

const KEY = 'deep-space-come-back', FRESH = 5 * 60e3;
const list = (v) => v.toArray().map((x) => +x.toPrecision(15));
const vector = (a) => new Vector3().fromArray(a), turn = (a) => new Quaternion().fromArray(a).normalize();
const numbers = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);

export function leaveNote(note, store = sessionStorage, now = Date.now()) {
  if (!note) return false;
  try { store.setItem(KEY, JSON.stringify({ ...note, written: now })); return true; } catch { return false; }
}

/** The note the last page left, once. */
export function takeNote(store = globalThis.sessionStorage, now = Date.now()) {
  try {
    const text = store.getItem(KEY); if (!text) return null; store.removeItem(KEY); const note = JSON.parse(text);
    return now - note.written < FRESH && now >= note.written - 1000 && Number.isFinite(note.hours) && note.system && PLACES.has(note.place) && (note.place === 'port' ? !!note.port : !!note.body && numbers(note.at, 3) && numbers(note.turn, 4)) ? note : null;
  } catch { return null; }
}
const PLACES = new Set(['port', 'foot', 'aboard', 'flight']);

const afoot = (view) => ({ x: view.walkPos.x, z: view.walkPos.z, yaw: view.walkYaw, pitch: view.walkPitch });

/**
 * Where things stand, or null where there is no going back to (between two stars, or falling into one).
 *   g: { system, hours, state, nav, ship, view, walker, departure, near, moving }
 * `near` is the world she is at; `moving`: she is under way by something that will not be taken up again.
 */
export function whereabouts(g) {
  const { system, hours, state, nav, ship, view, walker, departure, near } = g; if (!system?.star) return null;
  const note = { system: system.star.id, hours, inCockpit: view.viewMode === 'cockpit' };
  if (departure) {
    const { port, eye, yaw, pitch } = departure, { stay } = port, out = { ...note, place: 'port', port: port.site.id };
    if (departure.launching || departure.returning) return out;
    if (state === 'landed') return { ...out, seat: true };
    if (state === 'shipwalk') return { ...out, deck: afoot(view) };
    if (stay?.inside) return { ...out, room: stay.whereabouts(), yaw, pitch };
    return { ...out, eye: list(eye), yaw, pitch };
  }
  // (a hand is on the wheel, or she is being set down or picked up: where the eye is then, is as good as any)
  const body = state === 'walk' && walker.planet || ship.parkedPlanet && state !== 'space' && ship.parkedPlanet || near; if (!body?.bodyId || state === 'warp') return null;
  const frame = new Quaternion().copy(body.frameOrientation).invert(), local = (v) => list(body.worldPositionToLocal(v, new Vector3())), held = (q) => list(frame.clone().multiply(q));
  Object.assign(note, { body: body.bodyId, at: local(nav.pos), turn: held(nav.quat) });
  if (ship.parkedPlanet === body && ship.parkedLocal && ship.parkedLocalQuat && !ship.hoverMode) {
    note.ship = { at: list(ship.parkedLocal), turn: list(ship.parkedLocalQuat), gear: [...(ship.gearOffsets || [0, 0, 0])], afloat: !!ship.afloat, ramp: view.rampTarget > .5, standby: !!ship.orbitalStandby };
  }
  if (state === 'walk' || state === 'skydive') return { ...note, place: 'foot' };
  if (note.ship && !note.ship.standby && (state === 'landed' || state === 'shipwalk' || state === 'boarding')) {
    return { ...note, place: 'aboard', ...(state === 'shipwalk' ? { deck: afoot(view) } : { seat: true }) };
  }
  if (state === 'spacewalk' || state === 'shipwalk' || state === 'boarding') {
    // (walking about in her while she flies by herself: she waits there)
    const at = ship.group?.position, q = ship.group?.quaternion; delete note.ship;
    return { ...note, place: 'flight', ...(at && q ? { at: local(new Vector3().copy(nav.pos).add(at)), turn: held(q) } : null), hull: !!at, deck: afoot(view), outside: state === 'spacewalk' };
  }
  delete note.ship; return { ...note, place: 'flight', vel: g.moving ? [0, 0, 0] : list(new Vector3().copy(nav.vel).applyQuaternion(frame)) };
}

/** The same again, in the page that reads it: points and turns of `body` as it stands now. */
export function recall(note, body) {
  const pos = body.localPositionToWorld(vector(note.at), new Vector3()), quat = new Quaternion().copy(body.frameOrientation).multiply(turn(note.turn));
  const vel = vector(numbers(note.vel, 3) ? note.vel : [0, 0, 0]).applyQuaternion(body.frameOrientation);
  return { local: vector(note.at), pos, quat, vel, look: new Vector3(0, 0, -1).applyQuaternion(turn(note.turn)) };
}
/** Of a parked ship, what laying her down takes (main.js layShip). */
export function berthOf(note, body) {
  const { at, turn: q, gear, afloat } = note.ship, padLocal = vector(at), parkedLocalQuat = turn(q);
  return { padLocal, parkedLocalQuat, gearOffsets: gear, afloat, landable: true, padUniv: body.localPositionToWorld(padLocal, new Vector3()), parkedWorldQuat: new Quaternion().copy(body.frameOrientation).multiply(parkedLocalQuat) };
}
