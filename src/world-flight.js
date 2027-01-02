// Flying over a world. How fast she may go is a matter of how high she is, whoever flies her:
// near the ground there is what the engines give, and the higher she climbs the more the
// drive lets go. So a far place is a climb, a crossing and a way down, and the ground never
// slides by faster than a country can be looked at. The ship's program (WorldPilot) keeps to
// the same law with the same stick; it knows nothing a hand could not do.
import { Vector3 } from 'three';
import { DRIVE, TURN } from './flight-drive.js';

const { min, max, abs, sqrt, log, exp, sin, cos, tan, atan2, acos, asin, sign } = Math;
const clamp = (x, a, b) => max(a, min(b, x));
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const WORLD_FLIGHT = Object.freeze({
  share: .12,         // of her height, flown in a second
  most: 40000,        // m/s, however high, until she is leaving the world
  leaving: .6,        // radii up, where that is
  reach: 2.5,         // radii up, where the world lets go of her altogether
  low: 5500,          // m: coming down below this, the drive hands over to the engines
  climb: .54,         // rad up, as the program flies it,
  glide: .4,          // and down
  steepest: .62,      // down, where hills stand before the place
  top: .2,            // how high it goes, of the way there
  halt: 42,           // m/s² it slows with towards the end,
  shed: 2600,         // and before that, while the drive has her
  over: 300,          // m above the place where it stops: low enough to land from
  short: 900,         // m before it, so that the place lies ahead of the glass
  turn: .30,          // rad/s, no quicker round a corner
  tip: .13,           // and up or down
  sink: 14,           // m/s straight down, where hills have kept her high over the place
  face: .5,           // rad/s round to what is to be seen from there,
  under: .05,         // rad below the middle of it the nose comes to rest, so that her own hull does not hide it
});
const F = WORLD_FLIGHT, CLOSE_BY = 1200;

/** The most she may fly at, `high` metres over a world of radius R. */
export function worldPace(high, R) {
  const out = max(1, high / (F.leaving * R));
  return max(DRIVE.boostLimit, min(F.most, F.share * high) * out * out);
}

/** Whether a world has her: solid, and near enough. `high` in metres over its radius. */
export const holdsShip = (body, high) => !!body?.surfaceRadius && !body.isGasGiant && !body.isBlackHole
  && body.type !== 'artificialHabitat' && high < F.reach * body.R;

// Metres along the ground while going from one radius to another at a steady slope.
const run = (r0, r1, slope, R) => R * abs(log(r1 / r0)) / tan(slope);

/** How far before the end she has to begin to come down, from the radius r. */
export const wayDown = (r, end) => (r > end.radius ? run(r, end.radius, end.glide, end.R) : 0);

/**
 * Where the flight ends for a place on a world, and how steeply it comes down there. `ground(dir)`
 * is the radius of the land or sea under a direction; `place` and `from` are directions, unit length.
 * `view` is there for what is looked at from one spot and no other (atlas/falls.js): { stand, over, water }, the direction
 * she hangs in, how high over R, and what she turns to, a point in the world's own frame.
 * -> { place, radius, hang, look, ... }: she flies to `place` at `radius`, and goes straight down from there to `hang`.
 */
export function endOf(ground, R, place, from, view = null) {
  if (view) place = new Vector3(view.stand.x, view.stand.y, view.stand.z).normalize();
  const axis = new Vector3().crossVectors(place, from), angle = place.angleTo(from), dir = new Vector3();
  if (axis.lengthSq() < 1e-14) axis.set(place.y, place.z, place.x).cross(place);
  axis.normalize();
  const at = metres => ground(dir.copy(place).applyAxisAngle(axis, metres / R)), base = at(0), way = angle * R;
  const short = view ? 0 : min(F.short, .5 * way);
  // She hangs clear of what is under her there and between her and the place
  let radius = view ? R + view.over : base + F.over; const hang = view && radius;
  for (let i = 0; i <= 8 && !view; i++) radius = max(radius, at(short * i / 8) + (i > 5 ? F.over : 120));
  let glide = F.glide;
  const hills = [];
  for (let i = 1; i <= 56; i++) { const far = 60000 * (i / 56) ** 1.7; if (short + far < way) hills.push([far, at(short + far) + min(900, 90 + .12 * far)]); }
  // (what stands right before a low place is come down over at the end, and is no reason to come down steeply all the way)
  for (const [far, high] of hills) if (!view || far > CLOSE_BY) glide = max(glide, min(F.steepest, atan2(high - radius, far)));
  for (const [far, high] of hills) radius = max(radius, high - tan(glide) * far);
  const crest = hills.reduce((most, [, high]) => max(most, high), radius);
  return { place, radius, hang: hang ?? radius, crest, short, glide, R, ground: base, look: view && new Vector3(view.water.x, view.water.y, view.water.z) };
}

/** How high to go for a way of d metres, so that there is some of it left to look at from the top. */
export function topOf(d, r, end) {
  const { R } = end, most = F.most / F.share;
  let top = clamp(F.top * d, 0, most);
  const fits = h => (R + h > r ? run(r, R + h, F.climb, R) : 0) + run(max(R + h, end.radius), end.radius, end.glide, R) < .72 * d;
  for (let i = 0; i < 40 && !fits(top); i++) top *= .93;
  // (from high up there is no need to come down before it is time; and a short hop goes over the hills on its way, not at them)
  return max(R + top, min(r, R + most * 12), end.radius, d > 6000 ? (end.crest ?? 0) + 160 : 0);
}

/** The speed she may still have so far from the end. */
export function slowing(d) {
  const v = DRIVE.boostLimit, near = v * v / (2 * F.halt);
  return d > near ? sqrt(v * v + 2 * F.shed * (d - near)) : min(sqrt(2 * F.halt * max(0, d)), .34 * max(0, d) + 5);
}

/** Seconds and metres of the way there, flown by the program from the radius r at `speed`. */
export function timeThere(d, r, speed, end) {
  const { R } = end, top = topOf(d, r, end); let seconds = 0, down = false, v = max(60, speed), left = d;
  while (left > 40 && seconds < 7200) {
    const dt = clamp(left / v * .02, .1, 1), high = r - R;
    down ||= left <= wayDown(r, end) + 2 * v;
    const slope = down ? -min(1.3, atan2(R * log(max(1, r / end.radius)), left)) : r < top ? F.climb * clamp((top - r) / (.2 * max(3000, top - R)), 0, 1) : 0;
    // (down in the air the engines do not quite reach what they may)
    const want = min(high < 12500 ? 1170 : worldPace(high, R), slowing(left));
    v += clamp(want - v, -1e6, v < DRIVE.boostLimit ? 62 * dt : .3 * v * dt);
    v = max(v, 8); left -= v * cos(slope) * dt * R / r; r = max(end.radius, r + v * sin(slope) * dt); seconds += dt;
  }
  return seconds + 9 + (end.look ? 8 + max(0, end.radius - end.hang) / F.sink : 0);
}

const _up = new Vector3(), _to = new Vector3(), _aim = new Vector3(), _side = new Vector3(), _look = new Vector3();

/** The tangent at `up` that leads to `place`. */
export function bearing(up, place, out) {
  out.copy(place).addScaledVector(up, -place.dot(up));
  if (out.lengthSq() < 1e-16) out.set(up.y, up.z, up.x).cross(up);
  return out.normalize();
}

/**
 * The ship's program. Every step it says how the stick is held and which keys are down; the
 * controls do with it what they do with the pilot's hand (controls.js).
 *   end    endOf(...)        place   direction to it, in the world's own frame
 */
export class WorldPilot {
  constructor({ body, place, end, goal = null }) {
    this.body = body; this.place = place.clone().normalize(); this.end = end; this.goal = goal;
    this.stick = { x: 0, y: 0 };
    this.mask = 0;            // the keys held, as in SpaceControls.thrustMask,
    this.push = 1;            // and how far down: a trigger and no switch, or the engines would stutter all the way in
    this.gear = false;        // the high-speed drive
    this.brake = false;
    this.ceiling = Infinity;  // m/s
    this.phase = 'turn';
    this.lean = null;         // rad above the horizon the nose is asked to be at
    this.left = Infinity;     // metres to the end, over the ground
    this.top = 0;
    this.done = false;
    this.still = 0;
  }

  /** rel: from the world's middle to the ship; turn: that world's frame; ground: radius of the land or sea below. */
  fly(dt, { rel, quat, turn, speed, ground }) {
    const { end, stick } = this, { R } = end, r = rel.length(), high = r - R, clear = r - ground;
    _up.copy(rel).divideScalar(r); _to.copy(this.place).applyQuaternion(turn);
    const angle = acos(clamp(_up.dot(_to), -1, 1)), left = this.left = max(0, angle * R - end.short);
    bearing(_up, _to, _aim);
    _side.set(0, 0, -1).applyQuaternion(quat);
    const nose = asin(clamp(_side.dot(_up), -1, 1));
    _side.addScaledVector(_up, -_side.dot(_up)); const flat = _side.length(); _side.divideScalar(max(flat, 1e-6));
    // (looking straight up or down there is no way she is turned)
    const along = _side.dot(_aim), off = flat < .05 ? 0 : atan2(-_side.cross(_aim).dot(_up), along);
    this.top ||= topOf(left, r, end);
    const { phase } = this;
    if (phase !== 'near' && phase !== 'there' && phase !== 'sink' && phase !== 'face') {
      // Tipping over takes its time, and from a climb it carries her higher first
      const tip = max(this.lean ?? 0, 0), slow = high > 14000 ? .75 : 1.5, lead = speed * ((tip + end.glide) / (slow * F.tip) + tip * tip / (1.6 * F.tip) / tan(end.glide));
      if (abs(off) > (phase === 'turn' ? .35 : 1.1) && high < 12000 && left > 3000) this.phase = 'turn';
      // (begun too soon, from high up, it would be a long way low down: she goes on level until it is time)
      else if (phase === 'down' && high > 14000 && left > 1.4 * (wayDown(r, end) + lead)) { this.phase = 'level'; this.top = r; }
      else if (phase === 'down' || left <= wayDown(r, end) + lead) this.phase = left < 700 ? 'near' : 'down';
      else if (r < this.top - .04 * max(4000, this.top - R)) this.phase = phase === 'level' ? 'level' : 'climb';
      else this.phase = 'level';
    }
    let lean = 0, want = Infinity;
    switch (this.phase) {
      case 'turn': lean = clear < 400 ? .22 : .08; want = clear < 150 ? 90 : 170; break;
      case 'climb': lean = clamp(acos(clamp(1 - .62 * F.tip * (this.top - r) / max(speed, 300), -1, 1)), .02, F.climb); break;
      case 'level': lean = clamp((this.top - r) / (9 * max(speed, 200)), -.12, .12); break;
      case 'down': lean = -min(1.3, atan2(R * log(max(1e-9, r / end.radius)), max(left, 200))); break;
      default: lean = clamp(atan2(end.radius - r, left + 160), -1.1, .35);
    }
    // Where the ground comes up under her, that is what counts
    if (clear < 260 && !/near|there|sink|face/.test(this.phase)) lean = max(lean, .1 + .3 * (1 - clear / 260));
    want = min(want, slowing(sqrt(left ** 2 + (max(0, r - end.radius) * .8) ** 2)));
    // (only what of it goes over the ground: coming down steeply she is not there yet when she is high over the place)
    const over = speed * max(.3, flat); if (this.phase === 'near' && speed > 0 && left < over * over / 165 + 15) this.phase = 'there';
    this.brake = false;
    const sinking = this.phase === 'sink'; let yaw = this.phase === 'there' ? 0 : off, turnMost = F.turn, lower = false;
    if (this.phase === 'there' || sinking || this.phase === 'face') {
      lean = end.look ? 0 : -.05; want = 0;
      // What is to be seen from there: where it stands from her, to the side and up or down
      let seen = !end.look, turned = seen;
      if (end.look) {
        _look.copy(end.look).applyQuaternion(turn).sub(rel); const far = _look.length(), rise = _look.dot(_up); _look.addScaledVector(_up, -rise).normalize();
        _side.set(0, 0, -1).applyQuaternion(quat); _side.addScaledVector(_up, -_side.dot(_up)).normalize(); const ahead = _side.dot(_look);
        yaw = atan2(-_side.cross(_look).dot(_up), ahead); turnMost = F.face; turned = abs(yaw) < .03;
        if (this.phase === 'face') { lean = asin(clamp(rise / far, -.8, .8)) - F.under; seen = turned && abs(lean - nose) < .03; }
      }
      const drop = r - end.hang;
      if (sinking) { lower = drop > 3 && clear > 30; want = lower ? min(F.sink, 2.5 + sqrt(2 * 7 * max(0, drop - 3))) : 0; if (!lower) this.phase = 'face'; }
      this.brake = !lower && speed > .5; this.still = speed < 2 ? this.still + dt : 0;
      // (turned and level first: she goes down along her own keel, and with a wing or the nose low that would carry her away)
      if (this.phase === 'there' && this.still > .3) this.phase = !end.look || drop <= 24 ? 'face' : turned && abs(nose) < .03 ? 'sink' : 'there';
      this.turned = this.phase === 'face' ? (this.turned ?? 0) + dt : 0;
      this.done = this.phase === 'face' && this.still > .8 && (seen || this.turned > 16);
    }
    this.lean ??= nose; const asked = this.lean, most = F.tip * dt * (1 + 1.4 * step(.35, .9, abs(lean - asked)));
    this.lean += clamp(lean - asked, -most, most);
    const pitch = clamp(this.lean - nose, -.5, .5);
    // The servo turns her at about .55 of a full rate for half a stick, see steerResponseCurve
    const held = (error, rate, full, limit) => { const x = clamp(1.15 * error / full, -limit, limit); return sign(x) * (sqrt(1 + 1.35 * abs(x)) - 1) / .62 * rate; };
    stick.x += (held(yaw, 1, TURN.yaw, turnMost / TURN.yaw) - stick.x) * (1 - exp(-3.2 * dt));
    stick.y += (-held(pitch, 1, TURN.pitch, .3 * 1.04 / TURN.pitch) - stick.y) * (1 - exp(-4 * dt));
    this.ceiling = want;
    this.gear = !/turn|near|there|sink|face/.test(this.phase) && want > DRIVE.boostLimit * 1.02 && !(this.phase === 'down' && high < 13000);
    // Over 500 m/s takes the boosters, under it the main engines do
    this.mask = lower ? 32 : this.gear || this.brake || want <= 0 ? 0 : want > DRIVE.normalLimit ? 65 : 1;
    this.presses(dt, want, speed, lower ? DRIVE.lift : want > DRIVE.normalLimit ? DRIVE.boost : DRIVE.main);
    return this;
  }

  /** As much as it takes to keep to `want`: what the air took of the last push is made up for, and so is how fast that changes. */
  presses(dt, want, speed, jet) {
    const was = this.was, soft = 1 - exp(-4 * dt); this.was = { speed, want, jet, mask: this.mask };
    if (!this.mask) { this.push = 0; return; }
    if (!was || !was.mask) { this.push = clamp((want - speed) / jet, .04, 1); this.lost = this.eases = 0; return; }
    if (was.jet !== jet) this.push = min(1, this.push * was.jet / jet);
    this.lost += (this.push * jet - (speed - was.speed) / dt - this.lost) * soft; this.eases += (clamp((want - was.want) / dt, -90, 90) - this.eases) * soft;
    const takes = this.eases + 1.4 * (.985 * want - speed) + clamp(this.lost, 0, jet); this.push += (clamp(takes / jet, .04, 1) - this.push) * (1 - exp(-6 * dt));
  }
}
