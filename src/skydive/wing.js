// The canopy as it is sewn: nine cells, each halved by a rib without lines.
// Metres, in the jumper's heading: x to the right, y up, z behind. The origin
// is halfway between the links that the lines come together on.

export const CELLS = 9, CHAMBERS = CELLS * 2, RIBS = CHAMBERS + 1;
/** Along a rib: the upper skin from the mouth to the tail, then the lower one from its lip. */
export const TOP = [0, .07, .19, .36, .56, .78, 1], LOW = [.045, .13, .36, .60, .83];
export const ROWS = TOP.length + LOW.length, TAIL = TOP.length - 1, LIP = TOP.length;
export const HEIGHT = 4.20;                 // from the links to the lower skin over them
// (an arc nearly round the links: were it flatter, the lines would draw the tips in)
const HALF = 4.15, ARC = .88, RADIUS = HALF / ARC, TRIM = -.085;
export const LINK = { x: .175, front: -.045, rear: .050 };

export const chordAt = (a) => 3.02 - 1.02 * Math.pow(Math.abs(a), 2.8);
const thick = (x) => .70 * (.2969 * Math.sqrt(x) - .126 * x - .3516 * x * x + .2843 * x ** 3 - .1036 * x ** 4);
export const upper = (x) => .046 * (1 - x) ** 6 + thick(x) * 1.12 + .02 * x * (1 - x);
export const lower = (x) => -.030 * (1 - x) ** 3 - thick(x) * .16 + .02 * x * (1 - x);

/** A place on the sewn shape: `a` from -1 at the left tip to 1, `x` along the chord, `y` over it in chords. */
export function sewn(a, x, y, out = [0, 0, 0]) {
  const c = chordAt(a), f = a * ARC, z0 = (x - .345) * c, y0 = y * c;
  const z = z0 * Math.cos(TRIM) - y0 * Math.sin(TRIM), r = RADIUS + y0 * Math.cos(TRIM) + z0 * Math.sin(TRIM);
  out[0] = r * Math.sin(f); out[1] = HEIGHT + r * Math.cos(f) - RADIUS; out[2] = z + .10 * a * a;
  return out;
}
export const ribAt = (r) => r / CELLS - 1;

/** Which ribs have lines, and to which link of the four each row of them goes. */
export const LINE_ROWS = [1, 2, 3, 4];      // A B C D, in LOW
export const loaded = (r) => r % 2 === 0;
/** The steering lines go to the outer half of the tail. */
export const STEERED = [0, 2, 4, 6];
