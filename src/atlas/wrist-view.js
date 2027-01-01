// What the hologram says and how it is laid about the globe. The writing is drawn on
// one canvas, a piece for each plate, and a piece is drawn again only when it changes.
// Lengths are millimetres here. All of it lies on one sheet of light that bends a little
// about the reader, with the globe in the middle: places to the left, what is chosen to
// the right, what one can do along the foot. It is drawn as an instrument draws: hard thin
// lines, a corner cut off and a mark in it, a bright stroke where a part begins; cream for
// what is chosen, over a world that has gone dim and out of focus.
import { Vector3 } from 'three';
import { GLOBE, KIND } from './holo-scene.js';
import { Shelves } from './shelves.js';

const PX = 5, WIDE = 2048, HIGH = 2560;           // pixels to a millimetre; the canvas
const WHITE = '#f6f9fb', CREAM = '#fff0d0', COOL = '#bfe2f8', DIM = 'rgba(214,226,234,.72)', LINE = 'rgba(206,230,246,.34)', INK = '#0b1116';
const CYAN_LIGHT = [0.72, 0.88, 1.0], CREAM_LIGHT = [1.0, 0.86, 0.62], LINE_LIGHT = [0.86, 0.94, 1.0];
// The sheet: how it bends, half its width, and from the middle of the globe the lines
// it hangs between and the row at its foot, in metres.
export const BEND = 1.9, SHEET = { half: 0.31, top: 0.122, foot: -0.124, row: -0.1455 };
// A column at the side is a pane of its own: from the end of the upper line inward, hung a little under it, and what is
// written on it keeps clear of its edges. SIDE and INNER are of the writing: how wide, and how far from the middle.
const PAD = 12, HUNG = 7, SIDE = 166, INNER = SHEET.half * 1e3 - PAD - SIDE, HEAD = SHEET.top * 1e3 - HUNG - PAD, MOST_FACTS = 5, TILES = 8, TALK = 36, CHAT = 88;
const hud = (weight, size) => `${weight} ${size}px "Barlow Semi Condensed", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", sans-serif`;
const { min, max, PI, round } = Math;
const ease = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

// Line drawings in a box of 24, for what the tiles do.
// Drawn in a box of 24, in three layers: `pale`, the body of the thing; `line`, its edges; `full`,
// what is solid in it. So they stand beside the real outlines of the ship and the rover.
const poly = (c, ...at) => { c.moveTo(at[0], at[1]); for (let i = 2; i < at.length; i += 2) c.lineTo(at[i], at[i + 1]); c.closePath(); };
const way = (c, ...at) => { c.moveTo(at[0], at[1]); for (let i = 2; i < at.length; i += 2) c.lineTo(at[i], at[i + 1]); };
const ring = (c, x, y, r, from = 0, to = 2 * PI) => { c.moveTo(x + r * Math.cos(from), y + r * Math.sin(from)); c.arc(x, y, r, from, to); };
const star = (c, x, y, r, thin = 0.2) => { poly(c, ...Array.from({ length: 8 }, (_, i) => { const a = (i - 2) * PI / 4, k = i % 2 ? r * thin * 1.414 : r; return [x + k * Math.cos(a), y + k * Math.sin(a)]; }).flat()); };
const ICONS = {
  // stars, the lines a chart draws from one to the next, and the one it is about
  map: { pale(c) { ring(c, 15.4, 7.6, 5.6); }, line(c) { way(c, 4.7, 17.4, 7.5, 13.2); way(c, 10, 12.700, 13, 15.400); way(c, 15.700, 15.800, 19.300, 14.500); way(c, 8.800, 10.700, 13, 8.600); }, full(c) { ring(c, 3.700, 18.900, 1.250); ring(c, 8.500, 11.800, 1.450); ring(c, 14.300, 16.400, 1.250); ring(c, 20.700, 14, 1.250); star(c, 15.400, 7.600, 5.200); } },
  // a finder: its corners, and what is in focus
  photo: { pale(c) { c.rect(4.600, 6.600, 14.800, 10.800); }, line(c) { way(c, 2.600, 8, 2.600, 4.600, 6.400, 4.600); way(c, 17.600, 4.600, 21.400, 4.600, 21.400, 8); way(c, 21.400, 16, 21.400, 19.400, 17.600, 19.400); way(c, 6.400, 19.400, 2.600, 19.400, 2.600, 16); ring(c, 12, 12, 3.500); }, full(c) { ring(c, 12, 12, 1.350); } },
  // a mast, and what goes out from it
  radio: { pale(c) { poly(c, 12, 9.600, 15.600, 21, 8.400, 21); }, line(c) { way(c, 8.400, 21.400, 12, 9.800, 15.600, 21.400); way(c, 9.700, 17.200, 14.900, 19.400); way(c, 14.300, 17.200, 10.700, 13.800); for (const r of [4.700, 8]) { ring(c, 12, 7.600, r, -PI * 0.27, PI * 0.27); ring(c, 12, 7.600, r, PI * 0.73, PI * 1.27); } }, full(c) { ring(c, 12, 7.600, 1.700); } },
  // the sun half over the edge of the world
  wait: { pale(c) { poly(c, 2.400, 17.800, 21.600, 17.800, 18.400, 21.200, 5.600, 21.200); }, line(c) { way(c, 2, 17.400, 22, 17.400); for (let i = 0; i < 5; i++) { const a = PI * (1.1 + i * 0.2); way(c, 12 + 7.200 * Math.cos(a), 17.400 + 7.200 * Math.sin(a), 12 + 10.200 * Math.cos(a), 17.400 + 10.200 * Math.sin(a)); } }, full(c) { c.moveTo(7.200, 17.400); c.arc(12, 17.400, 4.800, PI, 0); } },
  // a light on the other shore
  shore: { pale(c) { poly(c, 11.800, 5.600, 1.800, 2.400, 1.800, 9.600); poly(c, 14.200, 5.600, 22.200, 3.200, 22.200, 8.600); }, line(c) { c.moveTo(2.200, 20.800); c.bezierCurveTo(5, 19, 7.600, 22.200, 10.800, 20.800); c.bezierCurveTo(14.400, 19.200, 18, 22.200, 21.800, 20.400); way(c, 6.600, 17.600, 19.400, 17.600); }, full(c) { poly(c, 11.300, 8.900, 14.700, 8.900, 15.700, 16.800, 10.300, 16.800); c.rect(11.500, 4.200, 3, 3); poly(c, 10.900, 3.400, 13, 1.400, 15.100, 3.400); } },
  // a field book with a strap round it
  book: { pale(c) { c.rect(4.600, 3, 14.800, 18); }, line(c) { c.rect(4.600, 3, 14.800, 18); way(c, 9.300, 15.600, 11.700, 11, 13.200, 13.400, 14.200, 12, 15.900, 15.600); }, full(c) { c.rect(4.600, 3, 2.700, 18); c.rect(17.200, 2.200, 1.300, 19.600); } },
  // a crate on two slings under a hook
  gear: { pale(c) { c.rect(3.800, 12.600, 16.400, 8.600); }, line(c) { c.rect(3.800, 12.600, 16.400, 8.600); way(c, 4.400, 12.400, 12, 6.200, 19.600, 12.400); way(c, 12, 6.200, 12, 5); ring(c, 12, 3.300, 1.700, PI / 2, -PI * 0.85); way(c, 9, 15.300, 15, 15.300); }, full(c) { c.rect(3.800, 12.600, 2.500, 2.500); c.rect(17.700, 12.600, 2.500, 2.500); c.rect(3.800, 18.700, 2.500, 2.500); c.rect(17.700, 18.700, 2.500, 2.500); } },
};

export class WristView {
  constructor(scene) {
    this.scene = scene; this.canvas = document.createElement('canvas'); this.canvas.width = WIDE; this.canvas.height = HIGH;
    this.ctx = this.canvas.getContext('2d'); this.pieces = new Map(); this.shelves = new Shelves(WIDE, HIGH); this.serial = 0; this.warm = new Map(); this.shapes = {}; this.allow = Infinity; this.owed = 0;
    for (const name of ['ship', 'rover']) { const image = new Image(); image.onload = () => { this.shapes[name] = image; for (const p of this.pieces.values()) p.key = null; }; image.src = `/assets/ui/shapes/${name}.webp`; }
    document.fonts?.load(hud(600, 40)).then(() => { for (const p of this.pieces.values()) p.key = null; });
  }

  // A piece of the sheet, w by h millimetres, drawn again when `key` is another. fine: pixels to a millimetre.
  #piece(id, w, h, key, draw, fine = PX) {
    let p = this.pieces.get(id); const pw = Math.ceil(w * fine), ph = Math.ceil(h * fine);
    if (!p || p.pw !== pw || p.ph !== ph) {
      let place = p?.place; if (place && (place.w < pw || place.h < ph)) { this.shelves.give(place); place = null; }
      place ??= this.shelves.take(pw, ph); if (!place) { this.pieces.delete(id); return [1, 1, 1, 1]; }       // (nothing, for one picture)
      p = { x: place.x, y: place.y, pw, ph, key: null, place }; this.pieces.set(id, p);
      p.uv = [p.x / WIDE, p.y / HIGH, (p.x + pw) / WIDE, (p.y + ph) / HIGH];
    }
    if (p.key !== key && this.allow <= 0) this.owed++;     // (so many at a frame while it is only being got ready)
    else if (p.key !== key) {
      this.allow--;
      const c = this.ctx; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(p.x, p.y, p.place.w, p.place.h); c.beginPath(); c.rect(p.x, p.y, pw, ph); c.clip();
      c.setTransform(fine, 0, 0, fine, p.x, p.y); c.textBaseline = 'alphabetic'; draw(c, w, h); c.restore(); p.key = key; this.serial++; this.scene.fresh.push([p.x, p.y, p.place.w, p.place.h]);
    }
    return p.uv;
  }

  // Everything in its place again, once the canvas has run full
  #tidy() {
    if (!this.shelves.full) return; this.shelves.clear(); this.pieces.clear();
    this.ctx.clearRect(0, 0, WIDE, HIGH); this.scene.fresh.length = 0; this.scene.fresh.push([0, 0, WIDE, HIGH]); this.serial++;
  }

  // Eased 0 to 1 while something is pointed at
  #heat(id, on, dt) { const v = ease(this.warm.get(id) ?? 0, on ? 1 : 0, 16, dt); this.warm.set(id, v); return v; }

  // A plate with a corner cut off, and a small mark where the corner was. What is chosen is lit right through.
  #glass(c, w, h, { chosen = false, cut = 5.4, strong = 0.5, lit = 0.3 } = {}) {
    const p = new Path2D(), a = 0.25, r = w - a, b = h - a; p.moveTo(a, a); p.lineTo(r, a); p.lineTo(r, b - cut); p.lineTo(r - cut, b); p.lineTo(a, b); p.closePath();
    c.fillStyle = chosen ? CREAM : `rgba(7,13,19,${strong})`; c.fill(p); if (!chosen) { c.strokeStyle = LINE; c.lineWidth = 0.36; c.stroke(p); }
    const k = cut * 0.56; c.fillStyle = chosen ? CREAM : 'rgba(226,241,250,.9)'; c.beginPath(); c.moveTo(w, h); c.lineTo(w - k, h); c.lineTo(w, h - k); c.closePath(); c.fill();
    if (!chosen && lit) { c.fillRect(0, 0, w * lit, 0.8); }
  }

  // A line under the head of a part: fine, and heavy where it begins
  #under(c, y, w, head = 15) { c.fillStyle = LINE; c.fillRect(0, y, w, 0.4); c.fillStyle = WHITE; c.fillRect(0, y - 0.35, head, 1.1); }

  #text(c, text, x, y, size, { weight = 500, colour = WHITE, align = 'left', space = 0, most = 1e3 } = {}) {
    c.font = hud(weight, size); c.fillStyle = colour; c.textAlign = align; if ('letterSpacing' in c) c.letterSpacing = `${space}px`;
    c.fillText(text, x, y, most); const w = min(most, c.measureText(text).width); if ('letterSpacing' in c) c.letterSpacing = '0px'; return w;
  }

  #icon(c, name, x, y, size, colour) {
    c.save(); c.translate(x, y); c.scale(size / 24, size / 24);
    const shape = this.shapes[name];
    if (name === 'ship' || name === 'rover') {
      if (shape) { const k = 24 / shape.width * (name === 'ship' ? 1.12 : 0.9), w = shape.width * k, h = shape.height * k; c.drawImage(this.#tinted(name, colour), 12 - w / 2, 12 - h / 2, w, h); }
    } else if (ICONS[name]) {
      const { pale, line, full } = ICONS[name], lit = c.globalAlpha; c.fillStyle = c.strokeStyle = colour; c.lineWidth = 1.3; c.lineCap = 'butt'; c.lineJoin = 'miter';
      c.globalAlpha = lit * 0.26; c.beginPath(); pale(c); c.fill(); c.globalAlpha = lit; c.beginPath(); line(c); c.stroke(); c.beginPath(); full(c); c.fill();
    }
    c.restore();
  }

  #tinted(name, colour) {
    const key = name + colour; this.tints ??= {}; if (this.tints[key]) return this.tints[key];
    const s = this.shapes[name], to = document.createElement('canvas'); to.width = s.width * 2; to.height = s.height * 2; const c = to.getContext('2d');
    c.drawImage(s, 0, 0, to.width, to.height); c.globalCompositeOperation = 'source-in'; c.fillStyle = colour; c.fillRect(0, 0, to.width, to.height); return this.tints[key] = to;
  }

  // ---- the plates ------------------------------------------------------------

  // A place on the sheet, millimetres from the middle of the globe, and the way it faces there
  #on(x, y, z = 0) { const a = x / 1e3 / BEND; return { x: BEND * Math.sin(a) - z / 1e3 * Math.sin(a), y: y / 1e3, z: BEND * (1 - Math.cos(a)) + z / 1e3 * Math.cos(a), turn: a }; }

  // A fine line across the sheet, brighter at its ends
  #rule(y, light, lit = 0) {
    const n = lit ? 28 : 12, at = (i) => { const p = this.#on((i / n * 2 - 1) * SHEET.half * 1e3, y * 1e3); return this.scene.at(p.x, p.y, p.z); }, shown = min(1, max(0, this.open * 2 - 0.6)) * light;
    for (let i = 0; i < n; i++) this.scene.line(at(i), at(i + 1), i === 0 || i === n - 1 ? 0.0014 : 0.0006, [...LINE_LIGHT, shown * (i === 0 || i === n - 1 ? 1 : 0.62 + lit * Math.exp(-11.6 * ((i + 0.5) / n * 2 - 1) ** 2))]);
  }

  // The frame it all hangs in: the corners bright, the sides fine between them
  #rig() {
    const { scene } = this, shown = min(1, max(0, this.open * 2 - 0.7)), to = (x, y, z = 0) => { const p = this.#on(x, y, z); return scene.at(p.x, p.y, p.z); }; if (!shown) return;
    const line = (a, b, wide, light, tint = LINE_LIGHT) => scene.line(a, b, wide, [...tint, light * shown]), X = SHEET.half * 1e3 + 13, top = SHEET.top * 1e3 + 50, foot = SHEET.row * 1e3 - 27, notch = 9, arm = 34, tall = 20;
    for (const s of [-1, 1]) for (const [y, v] of [[top, -1], [foot, 1]]) { // (each corner is cut)
      line(to(s * (X - notch), y), to(s * X, y + v * notch), 0.0012, 1.5); line(to(s * (X - notch), y), to(s * (X - notch - arm), y), 0.0012, 1.5); line(to(s * X, y + v * notch), to(s * X, y + v * (notch + tall)), 0.0012, 1.5);
    }
    for (const s of [-1, 1]) { line(to(s * X, top - notch - tall), to(s * X, foot + notch + tall), 0.0005, 0.5); for (let i = -2; i <= 2; i++) line(to(s * X, i * 24 - 6), to(s * (X - (i ? 2.6 : 5)), i * 24 - 6), 0.0006, 0.8); }
  }

  // What a column is written on: dark glass a little way behind it, its outer corner cut as those of the frame are.
  // side: -1 on the left; deep: of what is written.
  #pane(side, deep) {
    const { scene } = this, w = SIDE + 2 * PAD, h = Math.round(deep + 2 * PAD), tall = Math.ceil(h / 30) * 30, cut = 9, back = -5, top = HEAD + PAD, x = side * (INNER + SIDE / 2), shown = min(1, max(0, this.open * 2 - 0.7)); if (!shown) return;
    const uv = this.#piece('pane' + side, w, tall, String(h), (c) => {
      if (side < 0) { c.translate(w, 0); c.scale(-1, 1); } const dusk = c.createLinearGradient(0, 0, 0, h); dusk.addColorStop(0, 'rgba(9,16,23,.60)'); dusk.addColorStop(1, 'rgba(9,16,23,.42)');
      c.fillStyle = dusk; c.beginPath(); c.moveTo(0, 0); c.lineTo(w, 0); c.lineTo(w, h - cut); c.lineTo(w - cut, h); c.lineTo(0, h); c.closePath(); c.fill();
    }, 2);
    scene.plate({ ...this.#on(x, top - tall / 2, back), w: w / 1e3, h: tall / 1e3, uv, tint: this.#fade(this.open * 2 - 0.8, 1.15) });
    // (along the plate itself, which is flat where the sheet bends)
    const mid = this.#on(x, 0, back + 0.4), to = (u, v) => { const s = side * (u - w / 2) / 1e3; return scene.at(mid.x + s * Math.cos(mid.turn), (top - v) / 1e3, mid.z + s * Math.sin(mid.turn)); }, line = (u, v, U, V, wide, light) => scene.line(to(u, v), to(U, V), wide, [...LINE_LIGHT, light * shown]);      // (u: from the inner edge out)
    line(0, 0, w, 0, 0.0005, 0.42); line(0, 0, 0, h, 0.0005, 0.42); line(w, 0, w, h - cut - 13, 0.0005, 0.42); line(0, h, w - cut - 22, h, 0.0005, 0.42);
    line(w, h - cut - 13, w, h - cut, 0.001, 1.3); line(w, h - cut, w - cut, h, 0.001, 1.3); line(w - cut, h, w - cut - 22, h, 0.001, 1.3);
  }

  #tile(tile, i, n, hot, dt) {
    // (as many as eight in a row; fewer stand in the middle of it, no wider)
    const gap = 4, w = (SHEET.half * 2e3 - gap * (TILES - 1)) / TILES, h = 33, heat = this.#heat('tile:' + tile.id, hot, dt), chosen = hot || tile.on, look = `${tile.label}|${tile.note ?? ''}|${chosen}|${tile.dim ? 1 : 0}`;
    const uv = this.#piece('tile' + i, w, h, look, (c) => {
      this.#glass(c, w, h, { chosen }); const ink = chosen ? INK : tile.dim ? 'rgba(214,226,234,.42)' : WHITE;
      this.#icon(c, tile.icon, 5, 9.2, 14.6, chosen ? INK : tile.dim ? 'rgba(214,226,234,.42)' : COOL);
      this.#text(c, tile.label, 24, tile.note ? 14.6 : 19.4, 8.6, { weight: 600, colour: ink, most: w - 27 });
      if (tile.note) this.#text(c, tile.note, 24, 25.4, 6.6, { colour: chosen ? 'rgba(11,17,22,.78)' : DIM, most: w - 27 });
    });
    const rise = max(0, min(1, 1.5 - this.open * 2.4 + i * 0.09)), p = this.#on((i - (n - 1) / 2) * (w + gap), SHEET.row * 1e3 - 14 * rise, 5 * heat);
    this.scene.plate({ ...p, w: w / 1e3, h: h / 1e3, uv, tint: this.#fade(1 - rise, chosen ? 1.0 : 1.9 + 0.2 * heat), hit: 'tile:' + tile.id });
  }

  #fade(share, gain = 1) { const a = min(1, max(0, share)); return [gain, gain, gain, a]; }

  #header({ name, kind, clock, clockName, where }) {
    const w = 200, h = 40, y = SHEET.top * 1e3 + 4 + h / 2, tint = this.#fade(this.open * 2 - 0.8, 2.0);
    const left = this.#piece('name', w, h, `${name}|${kind}`, (c) => { this.#text(c, name, 0, 21, 18.5, { weight: 600, space: 0.6 }); this.#text(c, kind, 0.5, 34.4, 7.4, { colour: DIM, space: 0.2 }); });
    const right = this.#piece('time', w, h, `${clock}|${where}|${clockName}`, (c) => { const wide = this.#text(c, clock, w, 21, 18.5, { weight: 600, align: 'right', space: 0.4 }); this.#text(c, clockName ?? '', w - wide - 5, 21, 7.4, { align: 'right', colour: DIM }); this.#text(c, where, w - 0.5, 34.4, 7.4, { colour: DIM, align: 'right', space: 0.2 }); });
    this.scene.plate({ ...this.#on(-SHEET.half * 1e3 + w / 2, y), w: w / 1e3, h: h / 1e3, uv: left, tint });
    this.scene.plate({ ...this.#on(SHEET.half * 1e3 - w / 2, y), w: w / 1e3, h: h / 1e3, uv: right, tint });
  }

  // The places one may go to, down the left
  #list({ title, rows }, hot, dt) {
    const w = SIDE, x = -INNER - w / 2, h = 21, each = 21.4, first = HEAD + 3;
    const uv = this.#piece('list', w, 14, title, (c) => { this.#text(c, title, 0, 8.6, 7, { weight: 600, colour: COOL, space: 0.3, most: w }); this.#under(c, 12.6, w); });
    this.scene.plate({ ...this.#on(x, first - 7), w: w / 1e3, h: 0.014, uv, tint: this.#fade(this.open * 2 - 0.9, 1.9) });
    rows.forEach((row, i) => {
      const id = 'mark:' + row.id, over = hot === id, heat = this.#heat('list:' + row.id, over, dt), chosen = over || row.on;
      const face = this.#piece('list' + i, w, h, [row.label, row.note, row.sort, chosen, i === rows.length - 1].join('|'), (c) => {
        if (chosen) this.#glass(c, w, h, { chosen }); else if (i < rows.length - 1) { c.fillStyle = 'rgba(206,230,246,.16)'; c.fillRect(0, h - 0.4, w, 0.4); } const ink = chosen ? INK : row.warm ? CREAM : WHITE; c.save(); c.translate(7, h / 2); c.rotate(PI / 4);
        c.strokeStyle = c.fillStyle = ink; c.lineWidth = 0.7; if (row.sort === 'first') c.strokeRect(-2.4, -2.4, 4.8, 4.8); else c.fillRect(-2.4, -2.4, 4.8, 4.8); c.restore();
        const wide = this.#text(c, row.note ?? '', w - 6, 13.4, 6.8, { align: 'right', colour: chosen ? 'rgba(11,17,22,.78)' : DIM }); this.#text(c, row.label, 17, 13.7, 8.4, { weight: 600, colour: ink, most: w - 28 - wide });
      });
      const late = max(0, min(1, 1.4 - this.open * 2.2 + i * 0.06));
      this.scene.plate({ ...this.#on(x - 10 * late, first - 14 - h / 2 - i * each, 4 * heat), w: w / 1e3, h: h / 1e3, uv: face, tint: this.#fade(1 - late, chosen ? 1.0 : 1.9), hit: id });
    });
  }

  #button(id, label, { slot, x, y, w, hot, on, dt, main }) {
    const h = 19, heat = this.#heat(id, hot, dt), chosen = hot || on;
    const uv = this.#piece(slot, w, h, `${label}|${chosen}|${main ? 1 : 0}`, (c) => { this.#glass(c, w, h, { chosen, cut: 4.6, lit: 0 }); if (main && !chosen) { c.fillStyle = CREAM; c.fillRect(0, 0, 1.6, h); } this.#text(c, label, w / 2, 12.6, 8.2, { weight: 600, align: 'center', colour: chosen ? INK : main ? CREAM : WHITE, most: w - 5 }); });
    this.scene.plate({ ...this.#on(x, y, 4 * heat), w: w / 1e3, h: h / 1e3, uv, tint: this.#fade(this.open * 2 - 0.9, chosen ? 1.0 : 1.9), hit: id });
  }

  // Something that is had for the asking, with how it stands under its name
  #row(row, { slot, x, y, w, hot, dt }) {
    const h = 29, id = 'row:' + row.id, heat = this.#heat(id, hot, dt), chosen = hot && !row.dim, faint = 'rgba(214,226,234,.46)';
    const uv = this.#piece(slot, w, h, `${row.label}|${row.note}|${chosen}|${row.dim ? 1 : 0}`, (c) => {
      this.#glass(c, w, h, { chosen }); this.#text(c, row.label, 9, 12.4, 8.6, { weight: 600, colour: chosen ? INK : row.dim ? faint : WHITE, most: w - 14 });
      this.#text(c, row.note, 9, 22.8, 6.8, { colour: chosen ? 'rgba(11,17,22,.78)' : DIM, most: w - 14 });
    });
    this.scene.plate({ ...this.#on(x, y, 4 * heat), w: w / 1e3, h: h / 1e3, uv, tint: this.#fade(this.open * 2 - 0.9, chosen ? 1.0 : 1.9), hit: id });
  }

  // Words that take more than a line: broken where a word ends, or anywhere in Chinese
  #lines(text, wide, size, most) {
    const c = this.ruler ??= document.createElement('canvas').getContext('2d'), out = []; let line = ''; c.font = hud(500, size);
    for (const bit of text.match(/\n|[A-Za-z0-9'’,.:;?!-]+ ?|[^]/g) ?? []) {
      if (bit === '\n') { out.push(line); line = ''; continue; }
      if (line && !/^[，。、？！：；,.]$/.test(bit) && c.measureText(line + bit).width > wide) { out.push(line.trimEnd()); line = ''; } line += bit;
    }
    if (line) out.push(line); if (out.length > most) { out.length = most; out[most - 1] = out[most - 1].slice(0, -1) + '…'; } return out;
  }

  // Somebody's picture, once it is here
  #face(at) {
    this.faces ??= {}; if (!at) return null; const got = this.faces[at]; if (got) return got.width ? got : null;
    const image = new Image(); this.faces[at] = {}; image.onload = () => { this.faces[at] = image; }; image.src = at; return null;
  }

  // What has been said between two, as it stands on the page of it: each in a bubble of its
  // own, the reader's in cream on the right. As many of the last as there is room for.
  #chat(card) {
    const { by, tint, face: at, said } = card.chat, seen = this.#face(at), w = SIDE, size = 7.6, each = 10.6, from = 21, c = this.ruler ??= document.createElement('canvas').getContext('2d'), list = []; let low = 0;
    for (let n = said.length - 1; n >= 0; n--) {
      const { own, text } = said[n], lines = this.#lines(text, w - from - 30, size, said.length > 1 ? 3 : 6); c.font = hud(500, size);
      const wide = Math.ceil(max(...lines.map((line) => c.measureText(line).width))) + 15, high = lines.length * each + 6.4, gap = !list.length ? 0 : list[0].own === own ? 1.6 : 5; if (low + high + gap > CHAT) break;
      low += high + gap; list.unshift({ own, lines, wide, high, gap });
    }
    const all = TALK + CHAT, uv = this.#piece('chat', w, all, JSON.stringify([by, !!seen, card.eyebrow, card.title, said]), (c) => {
      const face = (x, y, r) => { const k = r * 0.5; c.fillStyle = tint; c.beginPath(); c.moveTo(x - r, y - r); c.lineTo(x + r, y - r); c.lineTo(x + r, y + r - k); c.lineTo(x + r - k, y + r); c.lineTo(x - r, y + r); c.closePath(); c.fill(); if (seen) { c.save(); c.clip(); c.drawImage(seen, x - r, y - r, r * 2, r * 2); c.restore(); } c.strokeStyle = LINE; c.lineWidth = 0.5; c.stroke(); };
      face(11.6, 16, 11.2); this.#text(c, card.title, 31, 16.4, 12.6, { weight: 600, most: w - 31 }); this.#text(c, card.eyebrow, 31.4, 26.4, 6.8, { colour: DIM, most: w - 31 });
      this.#under(c, TALK - 5, w); let y = TALK;
      list.forEach(({ own, lines, wide, high, gap }, n) => {
        const next = list[n + 1], x = own ? w - wide : from, last = next?.own !== own, k = 4.4; y += n ? list[n - 1].high + gap : 0;
        // (the light of the sheet is laid on afterwards, and takes these up to what they are)
        c.fillStyle = own ? 'rgb(198,186,158)' : tint; c.globalAlpha = own ? 1 : 0.72; c.beginPath(); if (own) { c.moveTo(x + k, y); c.lineTo(x + wide, y); c.lineTo(x + wide, y + high); c.lineTo(x, y + high); c.lineTo(x, y + k); } else { c.moveTo(x, y); c.lineTo(x + wide, y); c.lineTo(x + wide, y + high - k); c.lineTo(x + wide - k, y + high); c.lineTo(x, y + high); } c.closePath(); c.fill(); c.globalAlpha = 1;
        lines.forEach((line, i) => this.#text(c, line, x + 7.5, y + 10.7 + i * each, size, { colour: own ? INK : WHITE })); if (!own && last) face(7.8, y + high - 7.6, 7.4);
      });
    });
    return { uv, all, h: TALK + low };
  }

  // On the right: what is chosen, or what may be chosen from
  #card(card, hot, dt) {
    if (card.chat) {
      const { uv, all, h } = this.#chat(card), w = SIDE, x = INNER + w / 2, top = HEAD + 4, rows = card.rows ?? [], list = card.actions ?? [], half = (w - 4) / 2, c = this.ruler;
      this.scene.plate({ ...this.#on(x, top - all / 2), w: w / 1e3, h: all / 1e3, uv, tint: this.#fade(this.open * 2 - 0.9, 1.9), hit: 'card' });
      // what there is to say, two side by side where they are short; and the page itself under them
      c.font = hud(600, 8.2); const pair = rows.length > 1 && rows.every(({ label }) => c.measureText(label).width < half - 10), lines = (pair ? Math.ceil(rows.length / 2) : rows.length) + (list.length ? 1 : 0), lie = (i, n) => ({ x: INNER + half / 2 + (i % 2) * (half + 4), y: top - h - 17 - (n + (i >> 1)) * 22, w: half });
      this.deep = h + 4 + lines * 22;
      rows.forEach((row, i) => this.#button('row:' + row.id, row.label, { slot: (pair ? 'half' : 'row') + i, ...(pair ? lie(i, 0) : { x, y: top - h - 17 - i * 22, w }), dt, main: true, hot: hot === 'row:' + row.id, on: row.on }));
      const under = pair ? Math.ceil(rows.length / 2) : rows.length; list.forEach((a, i) => this.#button('act:' + a.id, a.label, { slot: 'act' + i + (list.length > 1 ? '' : 'wide'), ...(list.length > 1 ? lie(i, under) : { x, y: top - h - 17 - under * 22, w }), dt, main: a.main && !rows.length, hot: hot === 'act:' + a.id, on: a.on })); return;
    }
    const w = SIDE, x = INNER + w / 2, rows = card.rows ?? [], facts = card.facts ?? [], head = 42, said = card.text ? 5 : 0, told = said ? this.#lines(card.text, w, 7.6, said) : [], low = told.length ? told.length * 11.2 + 3 : 0, h = head + low + (facts.length ? facts.length * 13.6 + 6 : 2), top = HEAD + 3;
    const all = head + MOST_FACTS * 13.6 + 6, uv = this.#piece('card', w, all, JSON.stringify([card.eyebrow, card.title, card.figure, card.unit, card.text, facts]), (c) => {
      this.#text(c, card.eyebrow, 0.5, 9.4, 7, { weight: 600, colour: COOL, space: 0.3, most: w });
      const unit = card.unit ? this.#text(c, card.unit, w, 31, 8, { align: 'right', colour: DIM }) + 2 : 0;
      const figure = card.figure ? this.#text(c, card.figure, w - unit, 31, 15.5, { weight: 600, align: 'right', colour: CREAM }) : 0;
      this.#text(c, card.title, 0, 31, 15.5, { weight: 600, most: w - figure - unit - 6 });
      this.#under(c, head - 2.9, w);
      told.forEach((line, i) => this.#text(c, line, 0.5, head + 9 + i * 11.2, 7.6, { most: w }));
      facts.forEach(({ label, value }, i) => { const y = head + low + 9.6 + i * 13.6; this.#text(c, label, 0.5, y, 7.2, { colour: DIM }); this.#text(c, value, w - 0.5, y, 8.2, { weight: 600, align: 'right', colour: COOL, most: w - 46 }); if (i < facts.length - 1) { c.fillStyle = 'rgba(206,230,246,.14)'; c.fillRect(0, y + 3.9, w, 0.35); } });
    });
    this.scene.plate({ ...this.#on(x, top - all / 2), w: w / 1e3, h: all / 1e3, uv, tint: this.#fade(this.open * 2 - 0.9, 1.9), hit: 'card' });
    if (rows[0]?.note) rows.forEach((row, i) => this.#row(row, { slot: 'gear' + i, x, y: top - h - 17 - i * 32, w, dt, hot: hot === 'row:' + row.id }));
    else rows.forEach((row, i) => this.#button('row:' + row.id, row.label, { slot: 'row' + i, x, y: top - h - 12 - i * 22, w, dt, hot: hot === 'row:' + row.id, on: row.on }));
    this.deep = h + (rows[0]?.note ? rows.length * 32 : rows.length * 22) + (card.actions?.length ? 23 : 2);
    const list = card.actions ?? [], each = list.length ? (w - (list.length - 1) * 4) / list.length : 0;
    list.forEach((a, i) => this.#button('act:' + a.id, a.label, { slot: 'act' + i + (list.length > 1 ? '' : 'wide'), x: INNER + each / 2 + i * (each + 4), y: top - h - 13 - rows.length * 22, w: each, dt, main: a.main, hot: hot === 'act:' + a.id, on: a.on }));
  }

  // What stands on the globe: marks, the reader, the ship, where one is bound
  #marks(marks, hot, dt) {
    const { scene } = this, p = new Vector3(), size = 0.0062;
    let named = null;
    for (const m of marks) {
      scene.placeOf(m.dir, m.height ?? 0, p); const seen = p.seen * min(1, this.open * 2 - 1); if (!(seen > 0.02)) continue;
      const at = p.clone(), over = hot === 'mark:' + m.id, heat = this.#heat('mark:' + m.id, over || m.chosen, dt);
      const up = at.clone().addScaledVector(scene.table[1], 0.35 * 0.012).addScaledVector(scene.table[2], 0.012).addScaledVector(scene.z, 0.004);
      const tint = m.warm ? CREAM_LIGHT : CYAN_LIGHT, bright = (m.warm ? 1.15 : 1.0) * (1 + 0.7 * heat);
      const flat = (kind, s, gain, extra) => scene.plate({ on: up, w: s, h: s, kind, extra, tint: [tint[0] * gain, tint[1] * gain, tint[2] * gain, seen] });
      if (m.kind === 'self') { // nothing else looks like it: a white arrow the way one faces, what one has before one, and slow rings
        const q = m.way ? scene.placeOf(m.way, m.height ?? 0).sub(at) : scene.table[1], x = q.dot(scene.x), y = q.dot(scene.y);
        for (const late of [0, 0.5]) { const beat = (scene.seconds * 0.42 + late) % 1; flat(KIND.ring, 0.016 + 0.036 * beat, 1.5 * (1 - beat) ** 1.5, 0.93); }
        scene.pointing(KIND.sight, up, x, y, 0.028, [0.55, 0.6, 0.66, seen]);
        scene.pointing(KIND.arrow, up, x, y, 0.0088 * (1 + 0.15 * heat), [2.3, 2.35, 2.4, seen]);
      } else {
        scene.line(at, up, 0.0006, [...tint, 0.7 * seen]);
        flat(KIND.lozenge, size * (1 + 0.5 * heat) * (m.small ? 0.72 : 1), bright, m.kind === 'place' ? 0 : 1);
        if (m.kind === 'goal') flat(KIND.ring, 0.013 + 0.0012 * Math.sin(scene.seconds * 3), bright, 0.86);
      }
      scene.hits.push({ hit: 'mark:' + m.id, at: up, u: scene.x.clone().multiplyScalar(0.0062), v: scene.y.clone().multiplyScalar(0.0062) });
      if (m.label && (over || m.always || m.chosen)) (named ??= []).push([m, up, seen]);
    }
    for (const [m, up, seen] of named ?? []) {
      const w = 72, h = 11, uv = this.#piece('name:' + (m.always ? m.id : 'hot'), w, h, m.label + (m.warm ? 1 : 0), (c) => {
        c.font = hud(600, 7.2); const long = min(w - 5, c.measureText(m.label).width); c.fillStyle = 'rgba(9,14,19,.66)'; c.fillRect(0, 0.4, long + 5, 10.2); this.#text(c, m.label, 2.5, 8, 7.2, { weight: 600, colour: m.warm ? CREAM : WHITE, most: w - 5 });
      });
      scene.plate({ on: up.clone().addScaledVector(scene.x, 0.043).addScaledVector(scene.y, 0.0035).addScaledVector(scene.z, 0.003), w: w / 1e3, h: h / 1e3, uv, tint: this.#fade(seen) });
    }
  }

  // The day round the globe: hours on a ring, the sun on it, and the hour that is waited for
  #day({ hour, rise, set, to }, share) {
    const { scene } = this, r = GLOBE * 1.16, a = (h) => PI / 2 - (h - 12) / 12 * PI, at = (h, k = 1) => scene.at(Math.cos(a(h)) * r * k, Math.sin(a(h)) * r * k, 0.004);
    scene.disc({ z: 0.004, r: r * 1.04, kind: KIND.ticks, extra: 24, tint: [...CYAN_LIGHT, 0.55 * share] });
    for (let h = rise; h < set; h += 0.25) scene.line(at(h, 1.055), at(min(set, h + 0.25), 1.055), 0.0016, [...CREAM_LIGHT, 0.75 * share]);
    const dot = (h, s, tint) => scene.plate({ on: at(h), w: s, h: s, kind: KIND.lozenge, extra: 1, tint: [...tint, share] });
    if (to != null) dot(to, 0.009, [1.3, 1.1, 0.8]);
    dot(hour, 0.0125, [1.5, 1.3, 0.95]); scene.plate({ on: at(hour), w: 0.045, h: 0.045, kind: KIND.spot, tint: [...CREAM_LIGHT, 0.5 * share] });
  }

  // (a line at the foot of the right column, gone once the hand is at work)
  #hint(words, busy, dt) {
    this.told = ease(this.told ?? 1, busy || !words ? 0 : 1, busy ? 9 : 5, dt); if (this.told < 0.02 || !words) return;
    const w = SIDE, h = 12, uv = this.#piece('hint', w, h, words, (c) => this.#text(c, words, w, 8, 6.4, { align: 'right', colour: DIM, most: w }));
    this.scene.plate({ ...this.#on(INNER + w / 2, SHEET.foot * 1e3 + 8), w: w / 1e3, h: h / 1e3, uv, tint: this.#fade((this.open * 2 - 1) * this.told) });
  }

  /** Lay the whole of it. open: 0 to 1; hot: what is pointed at; pointer: { x, y, press } in metres. */
  lay(model, { open, hot, pointer, busy = false }, dt) {
    const { scene } = this; this.#tidy(); this.open = open; scene.amount = min(1, max(0, open * 1.35 - 0.2));
    scene.veil = { half: SHEET.half + 0.035, top: SHEET.top + 0.085, foot: SHEET.row - 0.02, amount: open * open * (3 - 2 * open) };
    scene.beam([0.56, 0.70, 0.82, open]);
    // (the lower one runs across over the glass, and takes light from it)
    this.#rule(SHEET.top, 1.9); this.#rule(SHEET.foot, 1.6, 1.7);
    const { list } = model; this.#rig(); if (list?.rows.length) this.#pane(-1, 11 + list.rows.length * 21.4); if (model.card && this.deep) this.#pane(1, this.deep - (model.card.chat ? 4 : 3));
    scene.behind();
    this.days = ease(this.days ?? 0, model.day ? 1 : 0, 9, dt); if (model.day) this.lastDay = model.day;
    if (this.days > 0.02 && this.lastDay) this.#day(this.lastDay, this.days * open);
    this.#marks(model.marks ?? [], hot, dt);
    this.#header(model); model.tiles.forEach((tile, i) => this.#tile(tile, i, model.tiles.length, hot === 'tile:' + tile.id, dt));
    if (model.list?.rows.length) this.#list(model.list, hot, dt);
    if (model.card) this.#card(model.card, hot, dt);
    this.#hint(model.hint, busy, dt);
    // the ring is there while it is being moved, and leaves what it stands on to be read
    this.ring = pointer ? ease(this.ring ?? 0, busy ? 1 : 0, busy ? 24 : 3, dt) : 0;
    if (this.ring > 0.01) {
      const seen = this.ring * open, press = pointer.press ?? 0, s = 0.0115 - 0.003 * press, p = this.#on(pointer.x * 1e3, 0), at = { x: pointer.x, y: pointer.y, z: Math.abs(pointer.x) < 0.11 && pointer.y > SHEET.foot ? 0.030 : p.z + 0.006 };
      scene.plate({ ...at, w: s, h: s, kind: KIND.ring, extra: 0.76, tint: [1.4, 1.35, 1.2, 0.95 * seen] }); scene.plate({ ...at, w: 0.030, h: 0.030, kind: KIND.spot, tint: [0.8, 0.9, 1.0, (0.30 + 0.5 * press) * seen] });
    }
    scene.ink = this.canvas; scene.inkSerial = this.serial;
  }
}
