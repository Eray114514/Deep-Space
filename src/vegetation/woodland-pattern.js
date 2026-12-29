// Metre coordinates on the body, shared by terrain, tree and rock workers.
const ramp = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x-a)/(b-a)));
  return t*t*(3-2*t);
};

// How far the ground is a wood's, by the share of it that crowns cover: what lies
// and grows under trees is there, and not in a clearing (terrain-wgsl.js has the same line).
export const underTrees = (cover) => ramp(0.10, 0.42, cover);

// Where in the waves of its clumps and tufts a wood begins to open where old trees
// fell, and where it is open (woodlandCover in terrain-height-field.js, coverOf in
// ground-pages-wgsl.js).
export const OPENINGS = [0.42, 0.56], OPENED = 0.96;

// An old blowdown leaves an elongated break, with regrowth at the rim.
// The long axes of fallen trees in a swath turn together.
export function blowdown(x, y, z, seed) {
  const s = seed & 511;
  const a = Math.sin(.093*x + .051*y - .037*z + s);
  const b = Math.sin(.029*x - .067*y + .11*z - s);
  return ramp(1.46, 1.94, a + b + .14*Math.sin(.33*y + .24*z + .21*x));
}

// The floor tiles already know both waves from the patch field.
export function hollow(x, y, z, seed, broad = Math.sin(x*.19-y*.34+z*.27+(seed & 255)),
  narrow = Math.sin(x*.69+y*.37-z*.4+.84*broad)) {
  const phase = seed & 255;
  return Math.sin(x*.115+y*.081-z*.17+.46*broad+.14*narrow+phase);
}

export function forestRelief(x, y, z, seed) {
  const clod = Math.sin(2.17*x - 3.21*y + 2.71*z + seed%313);
  const patch = Math.sin(.87*x + .73*y - .61*z + .4*clod);
  const rise = Math.sin(1.13*y + 1.81*z + .67*x - patch);
  // A shallow runnel on the same line the ground cover leaves open.
  // Root-plate hollows in windthrow swaths have a lip on one side.
  const groove = 1-ramp(.025,.143,Math.abs(hollow(x,y,z,seed)));
  const pit = blowdown(x,y,z,seed)*ramp(.42,.91,patch);
  return .044*rise*patch + .013*clod + .052*patch - .024*groove + pit*(.043*rise-.056);
}
