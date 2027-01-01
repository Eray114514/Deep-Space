// Glass that bends what lies behind it, as a thick pane does along its edge: what is seen
// through the rim is fetched from further in, the more the nearer to the edge, and its
// colours part a little. A picture of the bend is drawn for the size and the corners of the
// pane, and an SVG filter moves the backdrop by it (`--lens` in its backdrop-filter). Only
// Chromium puts such a filter on a backdrop; elsewhere `--lens` is not set, and what the
// stylesheet has in its place is a plain blur.
// Idea and the greys trick from Glisse (MIT, github.com/0kzh/glisse): Chromium turns the
// colours of a map into the display's own first, which leaves greys alone, so that across
// and down are two grey maps and not the red and green of one.
const { max, min, abs, hypot, sqrt, round, sign } = Math, NS = 'http://www.w3.org/2000/svg', MOST = 720;
const able = /Chrom(e|ium)\//.test(navigator.userAgent), panes = new Map(), made = new Map();
let home = null, serial = 0;

const node = (name, attributes, ...inside) => { const e = document.createElementNS(NS, name); for (const [key, value] of Object.entries(attributes)) e.setAttribute(key, value); e.append(...inside); return e; };

// How far each place is pulled, across and down, -1 to 1: none in the middle, all of it at the edge.
// part: the piece of the pane that is drawn, [x, y, w, h].
function maps(w, h, corners, band, [left, top, wide, high]) {
  const k = min(1, MOST / max(wide, high)), W = max(2, round(wide * k)), H = max(2, round(high * k)), both = [0, 1].map(() => new ImageData(W, H));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = left + (i + .5) / W * wide - w / 2, y = top + (j + .5) / H * high - h / 2, r = corners[y < 0 ? (x < 0 ? 0 : 1) : (x < 0 ? 3 : 2)], qx = abs(x) - w / 2 + r, qy = abs(y) - h / 2 + r;
    let nx = 0, ny = 0, off; if (qx > 0 && qy > 0) { const l = hypot(qx, qy); off = l - r; nx = qx / l; ny = qy / l; } else if (qx > qy) { off = qx - r; nx = 1; } else { off = qy - r; ny = 1; }
    const t = min(1, max(0, 1 + off / band)), pull = 1 - sqrt(1 - t * t), at = (j * W + i) * 4;
    [-sign(x) * nx, -sign(y) * ny].forEach((way, n) => { const { data } = both[n]; data[at] = data[at + 1] = data[at + 2] = round(127.5 + 127.5 * way * pull); data[at + 3] = 255; });
  }
  return both.map((image) => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(image, 0, 0); return c.toDataURL(); });
}

function lens(w, h, corners, { band, reach, split }, part = [0, 0, w, h]) {
  const box = { x: 0, y: 0, width: part[2], height: part[3] }, id = `lens-${++serial}`, filter = node('filter', { id, ...box, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  maps(w, h, corners, band, part).forEach((href, n) => filter.append(node('feImage', { href, ...box, preserveAspectRatio: 'none', result: 'grey' + n }), node('feComponentTransfer', { in: 'grey' + n, result: 'way' + n }, node('feFuncA', { type: 'linear', slope: 0, intercept: .5 }))));
  const rays = split ? [1 + split, 1, 1 - split] : [1];
  rays.forEach((share, n) => {
    const scale = 2 * reach * share;
    filter.append(node('feDisplacementMap', { in: 'SourceGraphic', in2: 'way0', scale, xChannelSelector: 'R', yChannelSelector: 'A', result: 'half' + n }), node('feDisplacementMap', { in: 'half' + n, in2: 'way1', scale, xChannelSelector: 'A', yChannelSelector: 'R', result: 'ray' + n }));
    if (split) filter.append(node('feColorMatrix', { in: 'ray' + n, type: 'matrix', values: [0, 1, 2].map((row) => [0, 1, 2, 3, 4].map((column) => +(row === n && column === n)).join(' ')).join(' ') + ' 0 0 0 1 0', result: 'part' + n }));
  });
  if (split) filter.append(node('feBlend', { in: 'part0', in2: 'part1', mode: 'screen', result: 'two' }), node('feBlend', { in: 'two', in2: 'part2', mode: 'screen' }));
  if (!home) { home = node('svg', { width: 0, height: 0, 'aria-hidden': true, style: 'position:absolute;pointer-events:none' }); document.body.append(home); }
  home.append(filter); return { id, filter };
}

function fit(pane) {
  const w = round(pane.offsetWidth), h = round(pane.offsetHeight); if (!w || !h) return;
  const look = getComputedStyle(pane), most = min(w, h) / 2, corners = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((name) => min(most, parseFloat(look[`border${name}Radius`]) || 0)), wants = panes.get(pane), band = min(wants.band, most);
  const key = [w, h, ...corners, band, wants.reach, wants.split].join(); if (wants.key === key) return; wants.key = key;
  const put = (at, key, part) => { let one = made.get(key); if (!one) made.set(key, one = lens(w, h, corners, { ...wants, band }, part)); at.style.setProperty('--lens', `url("#${one.id}")`); };
  if (!wants.deep) { put(pane, key); return; }
  const d = wants.deep; [[0, 0, w, d], [0, h - d, w, d], [0, d, d, h - 2 * d], [w - d, d, d, h - 2 * d]].forEach((part, n) => {
    const { style } = pane.children[n]; ['left', 'top', 'width', 'height'].forEach((name, i) => { style[name] = part[i] + 'px'; }); put(pane.children[n], `${key},${part}`, part);
  });
}
// (what was made for panes that are no longer there)
function sweep() {
  for (const pane of panes.keys()) if (!pane.isConnected && !panes.get(pane).deep) { panes.delete(pane); sizes.unobserve(pane); }
  const used = [...panes.values()].map(({ key }) => key).filter(Boolean); for (const [key, one] of made) if (!used.some((k) => key === k || key.startsWith(k + ','))) { one.filter.remove(); made.delete(key); }
}
const sizes = able ? new ResizeObserver((list) => { for (const { target } of list) if (target.isConnected) fit(target); }) : null;

/** band: how far in from the edge it bends; reach: how far from it fetches; split: how the colours part, a share of that. */
export function glaze(pane, { band = 18, reach = 26, split = .1 } = {}) {
  if (!able) return pane; if (panes.size > 12) sweep();
  panes.set(pane, { band, reach, split, key: '' }); sizes.observe(pane); return pane;
}

/** What lies under a whole page of glass: [its edge, what is behind the screen]. Only a border is bent, in four strips
 *  as deep as the bend fetches from: over a page that fills the picture, a filter of all of it costs two frames more. */
export function slab({ band = 22, reach = 60, split = .08 } = {}) {
  const [edge, plate] = ['device-edge', 'device-plate'].map((name) => Object.assign(document.createElement('i'), { className: name })); for (let n = 0; n < 4; n++) edge.append(document.createElement('b'));
  if (able) { edge.dataset.deep = reach + 4; panes.set(edge, { band, reach, split, deep: reach + 4, key: '' }); sizes.observe(edge); } return [edge, plate];
}
