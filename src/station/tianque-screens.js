// Pictures on the displays of A01: the dispatch desk and the gate column.
//
// All pages share one canvas. `SCREENS` says where each page lies; the desk is
// modelled from the same table (tools/blender/tianque/interior/screens.json,
// written by screens.mjs beside it). The language is that of the ship's own
// flight deck (src/halcyon/ship/displays.js): dark ground, thin ice blue
// lines, white for values, orange for the ship in hand, green only for
// "confirmed safe".
//
// Sizes are pixels of the canvas. The scale of each page on the real glass is
// noted beside it: body text on the berth display is 13 mm high, capitals 9.

export const SCREENS = Object.freeze({
  size: [2048, 2048],
  slots: {
    lock: [1728, 0, 320, 512],        // gate column
    berth: [0, 0, 1716, 953],         // main display, 1.24 px per mm
    traffic: [0, 961, 1136, 640],     // second display, 0.99 px per mm
    clock: [1144, 961, 896, 168],     // on the wall rail, 1 px per mm
    sheet: [1144, 1137, 336, 456],    // slate on the worktop, 1.6 px per mm
    lifts: [1488, 1137, 552, 392],    // let into the right bank, 1.3 px per mm
    keysA: [0, 1609, 2048, 216],      // left half of the touch strip, 1.41 px per mm
    keysB: [0, 1832, 2048, 216],      // right half
  },
});

const WHITE = '#eaf7ff', ICE = '#8fe4ff', AMBER = '#ff9f43', GREEN = '#6dffb2', GROUND = '#01060a';
const ice = a => `rgba(143,228,255,${a})`;
const amber = a => `rgba(255,159,67,${a})`;
const DIM = ice(.62), FAINT = ice(.30), GRID = ice(.10);
const FACE = '"Barlow Semi Condensed", "Bahnschrift", "Roboto Condensed", "Microsoft YaHei", sans-serif';

// Plan of the ship, starboard half: [x, z] in metres, nose at -z.
const HULL = [
  [0, -20], [.56, -19.28], [1.63, -17], [2.62, -11.6], [3.55, -6.6], [4.34, -6.3], [6.21, -2.2], [7.96, 3.25],
  [10.1, 5.9], [12.8, 11.8], [13, 12.5], [13, 14.91], [8.15, 14.25], [8.09, 17.45], [5.03, 17.45], [4.95, 14], [3.24, 15.6], [0, 15.6],
];
const CANOPY = [[0, -12.2], [1.05, -10.6], [1.5, -7.9], [1.3, -6.2], [0, -5.6]];
const SPINE = [[1.7, -5.2], [2.6, 1.5], [2.9, 9.6], [2.5, 13.2]];
const NACELLE = [[5.2, 2.2], [6.6, 5.4], [7.4, 10.2], [7.2, 14.2]];

/** clock of the station: starts in the afternoon watch and runs with `seconds` */
const WATCH = 14 * 3600 + 32 * 60 + 7;
const two = n => String(n).padStart(2, '0');
function time(state, withSeconds = true) {
  const t = Math.floor(WATCH + (state.seconds ?? state.time ?? 0));
  const hm = `${two(Math.floor(t / 3600) % 24)}:${two(Math.floor(t / 60) % 60)}`;
  return withSeconds ? `${hm}:${two(t % 60)}` : hm;
}

// ---- drawing

function write(g, s, x, y, px, color = ICE, align = 'left', weight = 500) {
  g.font = `${weight} ${px}px ${FACE}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'alphabetic';
  g.fillText(s, x, y);
  return g.measureText(s).width;
}

function fill(g, x, y, w, h, color) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}

function trace(g, points, color = ICE, width = 1.5, closed = false) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  if (closed) g.closePath();
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function ring(g, x, y, r, color, width = 1.5, from = 0, to = Math.PI * 2) {
  g.beginPath();
  g.arc(x, y, r, from, to);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function brackets(g, x, y, w, h, k, color = FAINT, width = 2) {
  for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
    trace(g, [[cx + sx * k, cy], [cx, cy], [cx, cy + sy * k]], color, width);
  }
}

function dashed(g, points, color, width, dash) {
  g.setLineDash(dash);
  trace(g, points, color, width);
  g.setLineDash([]);
}

/** title strip; returns the height it takes */
function header(g, w, h, title, sub, right) {
  fill(g, 0, 0, w, h, ice(.06));
  fill(g, 0, h, w, 2, FAINT);
  fill(g, 0, 0, 7, h, AMBER);
  const base = h * .69, x = h * .44;
  const tw = write(g, title, x, base, h * .56, WHITE, 'left', 600);
  if (sub) write(g, sub, x + tw + h * .36, base, h * .38, DIM);
  if (right) write(g, right, w - h * .4, base, h * .52, WHITE, 'right', 500);
  return h;
}

/** HALCYON VII from above, nose to the right */
function ship(g, cx, cy, s, color = WHITE) {
  const at = side => ([x, z]) => [cx - z * s, cy + side * x * s];
  const outline = [...HULL.map(at(1)), ...HULL.slice(1, -1).reverse().map(at(-1))];
  g.beginPath();
  outline.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = 'rgba(143,228,255,.13)';
  g.fill();
  trace(g, outline, color, 2.2, true);
  for (const side of [1, -1]) {
    trace(g, CANOPY.map(at(side)), ICE, 1.6);
    trace(g, SPINE.map(at(side)), DIM, 1.4);
    trace(g, NACELLE.map(at(side)), DIM, 1.4);
  }
}

// ---- pages

/** A01 berth: plan of the flight deck, state of the ship, movements */
function berth(g, w, h, state) {
  header(g, w, 72, 'A01', 'FLIGHT DECK   /   TIANQUE, RHEA ORBIT', time(state));
  deckPlan(g, 36, 100, 1096, 560);
  movements(g, 36, 690, 1096, 236, state);

  // state of the berth
  const x = 1184, r = w - 40;
  write(g, 'HALCYON VII', x, 150, 60, WHITE, 'left', 600);
  write(g, 'HX-2291', x, 188, 28, DIM);
  write(g, 'EXPLORER, 35.6 M', r, 188, 28, DIM, 'right');
  fill(g, x, 210, r - x, 2, FAINT);
  const rows = [
    ['GEAR LOCK', 'SET', '3 OF 3 PADS HOLD', WHITE],
    ['AFT RAMP', 'OPEN', 'DOWN, STORES SIDE', AMBER],
    ['OUTER GATE', 'SEALED', 'LAST CYCLE 06:12', WHITE],
    ['ATMOS', '101.3 kPa', 'O2 20.9 %   21 C', WHITE],
  ];
  rows.forEach(([label, value, note, color], i) => {
    const y = 210 + i * 104;
    write(g, label, x, y + 46, 30, ICE);
    write(g, note, x, y + 80, 24, DIM);
    write(g, value, r, y + 64, 46, color, 'right', 600);
    fill(g, x, y + 104, r - x, 1.5, FAINT);
  });
  // departure slot, on a scale from now to three hours ahead
  const y = 690;
  write(g, 'DEPARTURE', x, y + 20, 26, ICE);
  write(g, 'NO SLOT NEEDED', r, y + 20, 26, WHITE, 'right');
  for (let i = 0; i <= 12; i++) fill(g, x + (r - x - 2) * i / 12, y + 58 - (i % 4 ? 8 : 16), 2, i % 4 ? 8 : 16, i % 4 ? FAINT : DIM);
  fill(g, x, y + 58, r - x, 2, DIM);
  fill(g, x, y + 48, 10, 10, AMBER);
  ['NOW', '15:30', '16:30', '17:30'].forEach((s, i) => write(g, s, x + (r - x) * i / 3, y + 90, 24, DIM, ['left', 'center', 'center', 'right'][i]));
  // the one thing to do here
  fill(g, x, y + 126, r - x, 96, amber(.13));
  fill(g, x, y + 126, 7, 96, AMBER);
  write(g, 'FARSHORE', x + 34, y + 188, 42, WHITE, 'left', 600);
  write(g, state.news ? `${state.news} NEW` : 'BOARD', r - 28, y + 188, 30, AMBER, 'right');
}

/** the hall to scale: 184 m from the stores to the outer gate */
function deckPlan(g, x, y, w, h) {
  const s = (w - 40) / 196, x0 = x + 26, cy = y + h / 2;
  const at = (z, u) => [x0 + (z + 188) * s, cy + u * s];
  // 20 m grid and scale
  for (let z = -180; z <= 0; z += 20) {
    trace(g, [at(z, -47), at(z, 47)], GRID, 1.5);
    write(g, String(z + 180), at(z, 0)[0], y + h - 2, 22, DIM, 'center');
  }
  for (let u = -40; u <= 40; u += 20) trace(g, [at(-184, u), at(0, u)], GRID, 1.5);
  // walls of the hall, with the opening to the stores on the left
  for (const side of [-1, 1]) {
    trace(g, [at(0, side * 48), at(-184, side * 48), at(-184, side * 4.6)], ICE, 2.5);
    trace(g, [at(0, side * 45.5), at(-181.5, side * 45.5), at(-181.5, side * 4.6)], FAINT, 1.5);
    // walking lane and crane track
    dashed(g, [at(-178, side * 37), at(-12, side * 37)], FAINT, 1.5, [12, 9]);
    trace(g, [at(-184, side * 4.6), at(-188, side * 4.6)], ICE, 2.5);
  }
  // outer gate: two leaves, closed
  const [gx, top] = at(0, -48), half = 48 * s;
  for (const k of [0, 1]) {
    g.strokeStyle = WHITE;
    g.lineWidth = 2;
    g.strokeRect(gx, top + k * half + 2, 15, half - 4);
    for (let i = 1; i < 6; i++) fill(g, gx, top + k * half + i * half / 6, 15, 1.5, DIM);
  }
  // stand and guide line
  const [sx] = at(-94, 0), r = 24 * s;
  dashed(g, [at(-181, 0), [sx - r, cy]], DIM, 2, [18, 10]);
  dashed(g, [[sx + r, cy], [gx - 6, cy]], DIM, 2, [18, 10]);
  ring(g, sx, cy, r, FAINT, 2);
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12, k = i % 6 ? 6 : 14;
    trace(g, [[sx + Math.cos(a) * r, cy + Math.sin(a) * r], [sx + Math.cos(a) * (r + k), cy + Math.sin(a) * (r + k)]], DIM, 2);
  }
  ship(g, sx, cy, s);
  for (const [z, u] of [[-103, 0], [-88, -5], [-88, 5]]) fill(g, at(-188 - z, 0)[0] - 3.5, at(0, u)[1] - 3.5, 7, 7, GREEN);
  // shore supply from the side wall
  trace(g, [at(-100, 45.5), at(-100, 20), at(-97, 13.5)], ICE, 2);
  fill(g, at(-100, 0)[0] - 7, at(0, 44)[1], 14, 10, ICE);
  // names
  const name = (z, u, s1, s2, align, color = WHITE) => {
    const [a, b] = at(z, u);
    write(g, s1, a, b, 26, color, align, 600);
    write(g, s2, a, b + 27, 24, DIM, align);
  };
  name(-6, -37, 'OUTER GATE', 'SEALED', 'right');
  name(-172, -37, 'STORES', 'LOCK OPEN', 'left');
  name(-95, 30, 'SHORE SUPPLY', '400 V   ON', 'left');
  const tail = at(-111, -5), knee = at(-122, -20);
  trace(g, [tail, knee, [knee[0] - 150, knee[1]]], AMBER, 1.8);
  write(g, 'AFT RAMP', knee[0] - 150, knee[1] - 9, 26, AMBER, 'left', 600);
  write(g, 'STAND 01', sx + r * .74, cy - r * .86, 24, DIM);
  // this desk
  const [dx, dy] = at(-186, 9.2);
  fill(g, dx - 5, dy - 5, 10, 10, AMBER);
}

function movements(g, x, y, w, h, state) {
  const columns = [[0, 'TIME'], [104, ''], [184, 'FLIGHT'], [340, 'VESSEL'], [610, 'FROM / TO'], [846, 'BERTH'], [w, 'STATE']];
  const rows = [
    ['14:45', 'ARR', 'TQ-207', 'SHUTTLE', 'RHEA SURFACE', 'C02', 'ON FINAL'],
    ['14:50', 'DEP', 'CG-118', 'FREIGHT TUG', 'ZHENHAI', 'B01', 'LOADING'],
    ['15:10', 'ARR', 'CG-121', 'FREIGHT TUG', 'ZHENHAI', 'B02', 'HOLD 2'],
    ['--:--', 'DEP', 'HX-2291', 'HALCYON VII', state.to || 'OPEN', 'A01', 'READY'],
    // a ship that will be some time yet
    ...(state.late ? [['69 YR', 'ARR', 'SP-03', 'SANDPIPER', 'FARADAY, VESTA', '', 'ON TIME']] : []),
  ];
  columns.forEach(([dx, label], i) => write(g, label, x + dx, y + 20, 22, DIM, i === 6 ? 'right' : 'left'));
  fill(g, x, y + 32, w, 2, FAINT);
  const step = (h - 36) / rows.length;
  rows.forEach((row, i) => {
    const base = y + 36 + step * i + step * .5 + 10, own = row[2] === 'HX-2291';
    if (own) fill(g, x, y + 36 + step * i + 2, w, step - 2, amber(.12));
    row.forEach((s, j) => write(g, s, x + columns[j][0] + (own && !j ? 10 : own && j === 6 ? -10 : 0), base, 29,
      own ? AMBER : j === 1 || j === 4 ? ICE : WHITE, j === 6 ? 'right' : 'left', j === 2 || j === 6 ? 600 : 500));
    fill(g, x, y + 36 + step * (i + 1), w, 1.5, GRID);
  });
}

/** traffic round the station, seen along its axis */
function traffic(g, w, h, state) {
  header(g, w, 58, 'APPROACH', '200 KM', time(state, false));
  const cx = 382, cy = 306, s = 1.18;           // px per km
  g.save();
  g.beginPath();
  g.rect(0, 60, 770, h - 60);
  g.clip();
  // Rhea below, with its curvature and the terminator side hatched
  const by = cy + 1010;
  for (let i = 0; i < 9; i++) ring(g, cx - 60, by, 800 - i * i * 2.4, i ? ice(.16 - i * .015) : ICE, i ? 1.5 : 2.5, -Math.PI * .72, -Math.PI * .28);
  write(g, 'RHEA', 40, 588, 26, DIM, 'left', 600);
  [50, 100, 200].forEach(km => {
    ring(g, cx, cy, km * s, km === 200 ? DIM : FAINT, 1.5);
    write(g, String(km), cx + km * s * .71 + 6, cy - km * s * .71 - 4, 22, DIM);
  });
  for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18, r = 200 * s;
    trace(g, [[cx + Math.cos(a) * r, cy + Math.sin(a) * r], [cx + Math.cos(a) * (r - (i % 9 ? 7 : 16)), cy + Math.sin(a) * (r - (i % 9 ? 7 : 16))]], DIM, 1.5);
  }
  // the station and the three approach corridors
  for (const [a, label] of [[0, 'A'], [120, 'B'], [240, 'C']]) {
    const t = (a - 18) * Math.PI / 180, c = Math.cos(t), n = Math.sin(t);
    for (const e of [-1, 1]) trace(g, [[cx + c * 18 - n * e * 4, cy + n * 18 + c * e * 4], [cx + c * 182 - n * e * 25, cy + n * 182 + c * e * 25]], a ? FAINT : AMBER, 1.8);
    write(g, label, cx + c * 204, cy + n * 204 + 9, 28, a ? ICE : AMBER, 'center', 600);
  }
  ring(g, cx, cy, 13, WHITE, 2.5);
  fill(g, cx - 3, cy - 3, 6, 6, WHITE);
  const ships = [['TQ-207', -40, 118, .12, .99, 1], ['CG-121', -148, -52, .9, .2, 1], ['CG-109', 92, -132, -.7, -.7, 1], ['TQ-190', 160, 74, .8, -.5, -1]];
  for (const [id, kx, ky, vx, vy, side] of ships) {
    const px = cx + kx * s, py = cy + ky * s;
    trace(g, [[px, py], [px + vx * 44, py + vy * -44]], ICE, 2);
    trace(g, [[px, py - 8], [px + 8, py], [px, py + 8], [px - 8, py]], WHITE, 2.4, true);
    write(g, id, px + 15 * side, py + 24, 24, WHITE, side > 0 ? 'left' : 'right', 600);
  }
  g.restore();
  // contacts
  const x = 800, r = w - 26;
  const rows = [['TQ-207', '124', 'B  FINAL'], ['CG-121', '157', 'HOLD 2'], ['CG-109', '161', 'C  INBOUND'], ['TQ-190', '176', 'LEAVING']];
  rows.forEach(([id, km, note], i) => {
    const y = 78 + i * 98;
    write(g, id, x, y + 38, 36, WHITE, 'left', 600);
    write(g, km, r - 42, y + 38, 36, ICE, 'right');
    write(g, 'KM', r, y + 38, 24, DIM, 'right');
    write(g, note, x, y + 72, 26, i === 1 ? AMBER : DIM);
    fill(g, x, y + 90, r - x, 1.5, FAINT);
  });
  write(g, 'CORRIDOR A', x, 526, 30, ICE);
  write(g, 'CLEAR', r, 526, 40, GREEN, 'right', 600);
  write(g, 'TOWER 118.3', x, 588, 28, DIM);
  write(g, 'TUGS 2 / 3', r, 588, 28, DIM, 'right');
}

function clock(g, w, h, state) {
  write(g, time(state), 26, 128, 140, WHITE, 'left', 500);
  fill(g, 528, 26, 2, h - 52, FAINT);
  write(g, 'STATION TIME', 562, 72, 42, DIM);
  write(g, 'WATCH 2', 562, 126, 42, ICE, 'left', 600);
  write(g, 'TO 18:00', w - 24, 126, 42, DIM, 'right');
}

/** turnaround sheet on the slate */
function sheet(g, w, h, state) {
  header(g, w, 46, 'TURNAROUND', '', 'A01');
  write(g, 'HALCYON VII', 18, 84, 26, WHITE, 'left', 600);
  const rows = [['HULL WALK', 1], ['PADS LOCKED', 1], ['SHORE SUPPLY', 1], ['WATER 1 400 L', 1], ['CABIN AIR', 1], ['STORES ABOARD', 1], ['CREW LISTED', 1]];
  rows.forEach(([s, done], i) => {
    const y = 102 + i * 44;
    g.strokeStyle = done ? ICE : AMBER;
    g.lineWidth = 2;
    g.strokeRect(19, y + 8, 22, 22);
    if (done) trace(g, [[23, y + 19], [28, y + 25], [37, y + 13]], WHITE, 3);
    write(g, s, 56, y + 28, 25, done ? ICE : AMBER, 'left', done ? 500 : 600);
    fill(g, 18, y + 40, w - 36, 1, GRID);
  });
  write(g, 'SHEET 1 / 1', 18, h - 16, 20, DIM);
  if (state.name) write(g, state.name, w - 20, h - 18, 34, WHITE, 'right', 500);
}

/** freight lifts behind the stores */
function lifts(g, w, h) {
  header(g, w, 48, 'FREIGHT LIFTS');
  [['L1', 2, 'STORES', 'IDLE'], ['L2', 0, 'RING DECK', 'LOADING']].forEach(([id, level, place, note], i) => {
    const x = 24 + i * 268;
    write(g, id, x, 100, 40, WHITE, 'left', 600);
    write(g, note, x + 236, 100, 28, i ? AMBER : ICE, 'right', 600);
    for (let k = 0; k < 5; k++) {
      const y = 296 - k * 42, on = k === level;
      g.strokeStyle = on ? WHITE : FAINT;
      g.lineWidth = 2;
      g.strokeRect(x + 1, y, 74, 34);
      if (on) fill(g, x + 5, y + 4, 66, 26, ice(.55));
      write(g, String(k - 1), x + 92, y + 27, 26, on ? WHITE : DIM);
    }
    write(g, place, x, 368, 28, ICE);
  });
  fill(g, 276, 66, 1.5, h - 90, FAINT);
}

/** one group of touch keys; a key is [label, state], state 1 = on, 2 = armed */
function group(g, x, y, w, h, title, keys) {
  write(g, title, x + 2, y + 24, 25, DIM);
  fill(g, x, y + 36, w, 2, FAINT);
  const gap = 10, kw = (w - gap * (keys.length - 1)) / keys.length, top = y + 50, kh = h - 50;
  keys.forEach(([label, on, note], i) => {
    const kx = x + i * (kw + gap), color = on === 2 ? AMBER : on ? WHITE : ICE;
    fill(g, kx, top, kw, kh, on === 2 ? amber(.15) : ice(on ? .22 : .055));
    g.strokeStyle = on === 2 ? AMBER : on ? ICE : FAINT;
    g.lineWidth = 2;
    g.strokeRect(kx + 1, top + 1, kw - 2, kh - 2);
    if (on) fill(g, kx + 14, top + kh - 14, kw - 28, 4, on === 2 ? AMBER : WHITE);
    write(g, label, kx + kw / 2, top + kh * (note ? .47 : .60), 30, color, 'center', 600);
    if (note) write(g, note, kx + kw / 2, top + kh * .74, 23, DIM, 'center');
  });
}

function keysA(g, w, h) {
  const y = 16, k = h - 34;
  group(g, 22, y, 556, k, 'DECK LIGHT', [['OFF'], ['25'], ['50'], ['100', 1]]);
  group(g, 626, y, 430, k, 'OUTER GATE', [['SEAL', 1], ['HOLD'], ['OPEN', 0, 'KEY']]);
  group(g, 1104, y, 430, k, 'STORES LOCK', [['CLOSE'], ['HOLD'], ['OPEN', 1]]);
  group(g, 1582, y, 442, k, 'SHORE SUPPLY', [['400 V', 1, '38 A'], ['AIR', 1, '101 kPa'], ['WATER', 0, 'FULL']]);
}

function keysB(g, w, h) {
  const y = 16, k = h - 34;
  group(g, 22, y, 780, k, 'CHANNEL', [['TOWER', 1, '118.3'], ['TUGS', 0, '121.7'], ['DECK', 1, 'INT 1'], ['STORES', 0, 'INT 2'], ['MEDICAL', 0, 'INT 9']]);
  group(g, 850, y, 430, k, 'ADDRESS', [['A01'], ['STORES'], ['ALL']]);
  group(g, 1328, y, 290, k, 'FREIGHT LIFT', [['L1'], ['L2', 1]]);
  group(g, 1666, y, 358, k, 'ALARM', [['TEST'], ['SILENCE', 0]]);
}

/** gate column: lock between the stores and the flight deck */
function lock(g, w, h) {
  header(g, w, 50, 'A01', 'GATE');
  write(g, 'LOCK OPEN', 20, 116, 54, GREEN, 'left', 600);
  // the leaves in their slots, three pairs of bolts drawn back
  const top = 142, bottom = 356, mid = w / 2;
  for (const e of [-1, 1]) {
    const wall = mid + e * 128;
    trace(g, [[wall, top], [wall, bottom]], ICE, 3);
    for (let i = 0; i < 3; i++) {
      const y = top + 36 + i * 71;
      g.strokeStyle = WHITE;
      g.lineWidth = 2;
      g.strokeRect(Math.min(wall, wall - e * 38), y - 11, 38, 22);
      trace(g, [[wall - e * 48, y], [wall - e * 62, y]], FAINT, 2);
      if (e < 0) {
        write(g, `BOLTS ${i + 1}`, mid, y - 1, 24, DIM, 'center');
        write(g, 'BACK', mid, y + 24, 26, WHITE, 'center', 600);
      }
    }
  }
  fill(g, 20, 378, w - 40, 2, FAINT);
  [['STORES', 20, 'left'], ['DECK', w - 20, 'right']].forEach(([s, x, align]) => {
    write(g, s, x, 412, 26, DIM, align);
    write(g, '101.3', x, 458, 44, WHITE, align, 600);
  });
  write(g, 'kPa', mid, 456, 24, DIM, 'center');
  write(g, 'EQUAL', mid, 494, 24, GREEN, 'center', 600);
}

const PAGES = { lock, berth, traffic, clock, sheet, lifts, keysA, keysB };

/**
 * Draw every page. `state.seconds` (or `state.time`) is the time since the
 * station clock was set; everything else has a value of its own.
 */
export function drawScreens(ctx, state = {}) {
  ctx.save();
  fill(ctx, 0, 0, ...SCREENS.size, GROUND);
  for (const [name, [x, y, w, h]] of Object.entries(SCREENS.slots)) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    PAGES[name](ctx, w, h, state);
    ctx.restore();
  }
  ctx.restore();
}
