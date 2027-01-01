// IBEX: where things are on it. One set of numbers for the law it rides by, the hands and
// feet that hold it, the model (tools/blender/ibex/shape.py says the same) and the flames.
// Metres; x to the right, y up, -z ahead. The origin is on the ground under the cranks, with
// both wheels hanging at the end of their travel.
const { sin, cos, atan2, sqrt, PI } = Math;

export const WHEEL = .372, TUBE = .031;           // to the outside of the tyre; and how round that is across
export const TRAVEL = .200;
export const BB = [0, .352, 0], REAR = [0, .372, .440], FRONT = [0, .372, -.815];
export const PIVOT = [0, .500, .015];             // what the rear arm swings about
export const HEAD = 63 * PI / 180, RAKE = .046;
export const AXIS = [0, sin(HEAD), cos(HEAD)];    // up the steering axis
export const STEER_AT = [0, FRONT[1] - RAKE * cos(HEAD), FRONT[2] + RAKE * sin(HEAD)];     // the foot of it, beside the front axle
export const CRANK = .165, PEDAL = .152;          // how long; how far out the middle of a pedal is
export const TREAD = .012;                        // from the axle of a pedal to the pins a sole stands on
export const GRIP = [.338, 1.086, -.437], GRIP_WAY = [.986, .087, .139], GRIP_ROUND = .0165;     // the middle of the right one, the way it goes outward
export const SADDLE = [0, .925, .180], SADDLE_UP = .100;       // its top, put down; and how much higher its post takes it
export const POST_WAY = [0, .885, .466];           // which it slides along
export const HORN = [0, .660, -.005], MOUNT = [0, .735, -.205];    // the shock: where the rear arm shoves it, and where the frame holds it
// The leg it stands on, by itself: what that turns about, the way it lies folded and the way it goes to be stood on (to the left); and how long it is, shut and drawn out
export const STAND = [-.046, .290, .046], FOLDED = [0, .03997, .99920], STOOD = [-.49984, -.81974, .27991], SHUT = .256, DRAWN = .460;
// What pushes: a pair beside the rear axle's yoke, which swing, and a small pair at the cheeks of the head tube that blow up or down
export const JETS = { rear: [.098, .640, .395], mouth: .062, nose: [.054, .930, -.364], blow: .046 };

// The weight of it and of who rides it: shares of the whole, and where each is carried
export const SHARE = .80;                         // the rider's
export const MASS = [0, 1.060, .020], RIDER = [0, 1.200, .050], BIKE = [0, .500, -.100];     // of both, of who rides it, of the machine

const ARM = [REAR[1] - PIVOT[1], REAR[2] - PIVOT[2]], LONG = sqrt(ARM[0] ** 2 + ARM[1] ** 2), LOW = atan2(ARM[0], ARM[1]);
/** How far the rear arm has turned when its wheel is `s` up. */
export const armTurn = (s) => s / (LONG * .955);
/** The rear axle with that wheel `s` up, in the frame's axes. */
export function rearHub(s, out) { const a = LOW + armTurn(s); return out.set(0, PIVOT[1] + LONG * sin(a), PIVOT[2] + LONG * cos(a)); }
/** The front axle likewise, the bars turned by `steer` to the right. */
export function frontHub(s, out, steer = 0) {
  out.set(0, FRONT[1] + AXIS[1] * s, FRONT[2] + AXIS[2] * s);
  return steer ? aboutHead(out, steer) : out;
}
/** Turn a place about the steering axis, to the right. */
export function aboutHead(p, angle) {
  const [, ay, az] = STEER_AT, [, uy, uz] = AXIS, c = cos(-angle), s = sin(-angle), x = p.x, y = p.y - ay, z = p.z - az, along = y * uy + z * uz;
  return p.set(x * c + (uy * z - uz * y) * s, ay + y * c + uz * x * s + uy * along * (1 - c), az + z * c - uy * x * s + uz * along * (1 - c));
}
/** A pedal's axle: side 0 left, 1 right; turned so far forward from pointing ahead. The left one leads. */
export function pedalAt(side, turn, out) {
  const a = turn + side * PI; return out.set(side ? PEDAL : -PEDAL, BB[1] - CRANK * sin(a), BB[2] - CRANK * cos(a));
}
