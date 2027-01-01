// Flight-deck display pages for the HALCYON VII.
//
// Each multi-function display gets its own page, drawn to a canvas at the
// screen's true aspect and redrawn from flight telemetry. The pages follow
// avionics practice rather than a web layout: fixed regions, scrolling tapes
// with a boxed readout, scales under every bar, small capitals for labels and
// larger numerals only for the values a pilot flies by. One colour language
// throughout — ice blue for data, signal orange for the selected or own-ship
// item, green only for "confirmed safe", red only for a fault.
//
// The canvas carries the picture only. Pixel structure, backlight and the
// cover glass belong to the screen material (cockpit/screen.js).
import * as THREE from 'three';

const INK = '#8fe4ff', WHITE = '#eaf7ff', AMBER = '#ff9f43', GREEN = '#6dffb2', RED = '#ff5546';
const ink = (a) => `rgba(143,228,255,${a})`;
const amber = (a) => `rgba(255,159,67,${a})`;
const DIM = ink(0.55), FAINT = ink(0.26), GRID = ink(0.11), BG = '#01060a';
const FACE = '"Bahnschrift", "DIN Alternate", "Roboto Condensed", "Segoe UI", "Microsoft YaHei", Arial, sans-serif';
const FONT = (px, weight = 500) => `${weight} ${px.toFixed(1)}px ${FACE}`;

/** the values a page shows when nothing live is supplied */
export const IDLE = Object.freeze({
  speed: 0, alt: Infinity, heading: 0, pitch: 0, roll: 0, power: 0.1,
  hull: 1, shield: 0.88, fuel: 0.71, gun: 1, time: 0, atmosphere: 0,
});

const clamp01 = (v) => Math.max(0, Math.min(1, v || 0));
const fmtAlt = (m) => (!Number.isFinite(m) ? '----' : m >= 1e6 ? `${Math.round(m / 1000)}` : m >= 1e5 ? (m / 1000).toFixed(0) : (m / 1000).toFixed(m >= 1e4 ? 1 : 2));
const fmtSpd = v => v >= 1e4 ? (v / 1000).toFixed(v < 1e5 ? 1 : 0) : String(Math.round(v));
const speedUnit = v => v >= 1e4 ? 'KM/S' : 'M/S';
const pad3 = (deg) => String(Math.round(((deg % 360) + 360) % 360) % 360).padStart(3, '0');

/** deterministic RNG so the pages are identical every load */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** plan outline of the ship, starboard half: [x, z] in metres, nose at -z */
export const SHIP_PLAN = [
  [0,-20],[.19,-20],[.56,-19.28],[1.08,-18.4],[1.63,-17],[2.62,-11.6],[3.55,-6.6],[4.34,-6.3],
  [6.21,-2.2],[7.96,3.25],[10.1,5.9],[12.8,11.8],[13,12.5],[13,14.91],
  [8.15,14.25],[8.09,17.45],[5.03,17.45],[4.95,14],[3.24,15.60],[0,15.60],
];

function planPath(g, cx, cy, scale) {
  g.beginPath();
  SHIP_PLAN.forEach(([x, z], i) => (i ? g.lineTo(cx + x * scale, cy + z * scale) : g.moveTo(cx + x * scale, cy + z * scale)));
  for (let i = SHIP_PLAN.length - 1; i >= 0; i--) g.lineTo(cx - SHIP_PLAN[i][0] * scale, cy + SHIP_PLAN[i][1] * scale);
  g.closePath();
}

function text(g, s, x, y, px, color = INK, align = 'left', weight = 500) {
  g.font = FONT(px, weight);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}

function line(g, x0, y0, x1, y1, color = INK, width = 1) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

/** region outline drawn as four corner brackets, the way a symbol generator frames a group */
function brackets(g, x, y, w, h, k, color = FAINT, width = 1.5) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
    g.moveTo(cx + sx * k, cy);
    g.lineTo(cx, cy);
    g.lineTo(cx, cy + sy * k);
  }
  g.stroke();
}

function clear(g, W, H) {
  g.fillStyle = BG;
  g.fillRect(0, 0, W, H);
}

/** title strip: page id, subtitle, vehicle id and a running mission clock */
function header(g, W, H, title, sub, s) {
  const u = H / 100, h = 8.4 * u;
  g.fillStyle = ink(0.07);
  g.fillRect(0, 0, W, h);
  g.fillStyle = INK;
  g.fillRect(0, h, W, Math.max(1, 0.25 * u));
  g.fillStyle = AMBER;
  g.fillRect(0, 0, 0.9 * u, h);
  text(g, title, 3.2 * u, h * 0.54, 4.9 * u, WHITE, 'left', 700);
  const tw = g.measureText(title).width;
  text(g, sub, 3.2 * u + tw + 2.4 * u, h * 0.56, 3.3 * u, DIM, 'left', 500);
  const t = Math.max(0, s.time || 0), hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = Math.floor(t) % 60;
  text(g, `MET ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`, W - 22 * u, h * 0.56, 3.3 * u, DIM, 'right');
  text(g, 'HX-2291', W - 3 * u, h * 0.56, 3.3 * u, INK, 'right', 600);
  return h;
}

/** soft-key legends along the bottom edge, one above each bezel key */
function softkeys(g, W, H, keys) {
  const u = H / 100, h = 8 * u, y = H - h, n = keys.length, kw = W / n;
  g.fillStyle = FAINT;
  g.fillRect(0, y, W, Math.max(1, 0.2 * u));
  keys.forEach((k, i) => {
    const on = k.startsWith('*'), cx = i * kw + kw / 2;
    if (on) {
      g.fillStyle = amber(0.16);
      g.fillRect(i * kw + 0.8 * u, y + 1.2 * u, kw - 1.6 * u, h - 2.2 * u);
      g.fillStyle = AMBER;
      g.fillRect(i * kw + 0.8 * u, H - 1.2 * u, kw - 1.6 * u, 0.5 * u);
    }
    text(g, on ? k.slice(1) : k, cx, y + h * 0.5, 3.3 * u, on ? AMBER : DIM, 'center', on ? 700 : 500);
    line(g, cx, H - 0.8 * u, cx, H, on ? AMBER : FAINT, Math.max(1, 0.35 * u));
  });
  return y;
}

/** horizontal bar over a tick scale; the low end is a hatched caution band */
function gauge(g, x, y, w, u, label, value, { caution = 0.2, unit = '%', scale = 100, digits = 0 } = {}) {
  const v = clamp01(value), low = v < caution;
  const col = low ? AMBER : INK;
  text(g, label, x, y, 3.1 * u, DIM, 'left', 600);
  text(g, (v * scale).toFixed(digits), x + w - 5.2 * u, y - 0.2 * u, 5.4 * u, low ? AMBER : WHITE, 'right', 600);
  text(g, unit, x + w, y + 0.6 * u, 2.8 * u, DIM, 'right');
  const by = y + 4.3 * u, bh = 1.7 * u;
  g.fillStyle = ink(0.10);
  g.fillRect(x, by, w, bh);
  g.save();
  g.beginPath(); g.rect(x, by, w * caution, bh); g.clip();
  g.strokeStyle = amber(0.55); g.lineWidth = Math.max(1, 0.22 * u);
  for (let k = -bh; k < w * caution + bh; k += 1.1 * u) { g.beginPath(); g.moveTo(x + k, by + bh); g.lineTo(x + k + bh, by); g.stroke(); }
  g.restore();
  g.fillStyle = col;
  g.fillRect(x, by, w * v, bh);
  g.fillStyle = WHITE;
  g.fillRect(x + w * v - 0.25 * u, by - 0.7 * u, 0.5 * u, bh + 1.4 * u);
  for (let i = 0; i <= 20; i++) {
    const major = i % 5 === 0;
    g.fillStyle = major ? DIM : FAINT;
    g.fillRect(x + (w - 1) * i / 20, by + bh + 0.5 * u, Math.max(1, 0.2 * u), (major ? 1.5 : 0.8) * u);
  }
}

/** trend trace of a history buffer inside a ruled box */
/** amps on the main bus: hotel load, the drive's share, and the slow hunting of pumps and fans */
const busLoad = (s) => {
  const t = s.time || 0, power = Math.max(0, Math.min(1, s.power || 0));
  return 38 + power * 104 + Math.sin(t * 0.21 + 5.1) * 1.5 + Math.sin(t * 0.61) * (0.9 + 2.2 * power) + (Math.sin(t * 0.083) > 0.55 ? 6.5 : 0);
};

function trend(g, x, y, w, h, u, label, data, color = INK, fixedMax = 0) {
  brackets(g, x, y, w, h, 1.4 * u);
  for (let i = 1; i < 4; i++) line(g, x, y + h * i / 4, x + w, y + h * i / 4, GRID, 1);
  for (let i = 1; i < 6; i++) line(g, x + w * i / 6, y, x + w * i / 6, y + h, GRID, 1);
  text(g, label, x + 1.2 * u, y + 2.2 * u, 2.7 * u, DIM, 'left', 600);
  if (data.length < 2) return;
  let lo = Infinity, hi = -Infinity;
  for (const v of data) { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
  if (!Number.isFinite(lo)) return;
  if (fixedMax) { lo = 0; hi = fixedMax; }
  const span = Math.max(hi - lo, Math.abs(hi) * 0.02, 1e-3);
  const n = data.length, px = (i) => x + w - (n - 1 - i) * (w / 89), py = (v) => y + h - 1.2 * u - (h - 4.6 * u) * ((v - lo) / span);
  g.strokeStyle = color; g.lineWidth = Math.max(1.5, 0.38 * u); g.lineJoin = 'round';
  g.beginPath();
  let pen = false;
  data.forEach((v, i) => {
    if (!Number.isFinite(v)) { pen = false; return; }
    if (pen) g.lineTo(px(i), py(v)); else g.moveTo(px(i), py(v));
    pen = true;
  });
  g.stroke();
  const last = data[n - 1];
  if (Number.isFinite(last)) { g.fillStyle = WHITE; g.fillRect(x + w - 0.6 * u, py(last) - 0.6 * u, 1.2 * u, 1.2 * u); }
}

/** small status block: label over state, coloured by what the state means */
function chip(g, x, y, w, h, u, label, state, tone = 'on') {
  const col = tone === 'safe' ? GREEN : tone === 'active' ? AMBER : tone === 'fault' ? RED : tone === 'off' ? DIM : INK;
  g.fillStyle = tone === 'active' ? amber(0.16) : ink(0.05);
  g.fillRect(x, y, w, h);
  g.strokeStyle = tone === 'off' ? FAINT : col; g.lineWidth = Math.max(1, 0.25 * u);
  g.strokeRect(x, y, w, h);
  g.fillStyle = col;
  g.fillRect(x, y, 0.7 * u, h);
  text(g, label, x + 1.8 * u, y + h * 0.30, 2.5 * u, DIM, 'left', 600);
  text(g, state, x + 1.8 * u, y + h * 0.70, 3.5 * u, col, 'left', 700);
}

/** vertical scrolling tape with a boxed readout; `side` is where the ticks sit */
function tape(g, x, y, w, h, u, value, shown, major, format, side, trendPerS = 0) {
  g.fillStyle = 'rgba(1,6,10,0.78)';
  g.fillRect(x, y, w, h);
  g.strokeStyle = FAINT; g.lineWidth = Math.max(1, 0.25 * u);
  g.strokeRect(x, y, w, h);
  const cy = y + h / 2, live = Number.isFinite(value);
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  if (live) {
    const minor = major / 4, perUnit = h / (major * 5.2);
    const first = Math.floor((value - major * 2.8) / minor) * minor;
    for (let v = first; v <= value + major * 2.8; v += minor) {
      if (v < -1e-6) continue;
      const ty = cy - (v - value) * perUnit, isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const len = (isMajor ? 2.6 : 1.3) * u;
      g.fillStyle = isMajor ? INK : DIM;
      g.fillRect(side > 0 ? x + w - len : x, ty - 0.18 * u, len, Math.max(1, 0.36 * u));
      if (isMajor) text(g, format(v), side > 0 ? x + w - 3.6 * u : x + 3.6 * u, ty, 3.2 * u, DIM, side > 0 ? 'right' : 'left');
    }
    // rate arrow: where the value will be in six seconds
    if (Math.abs(trendPerS) > 1e-6) {
      const ty = Math.max(y + u, Math.min(y + h - u, cy - trendPerS * 6 * perUnit));
      const tx = side > 0 ? x + w - 0.8 * u : x + 0.8 * u;
      line(g, tx, cy, tx, ty, AMBER, Math.max(1.5, 0.5 * u));
    }
  } else {
    g.strokeStyle = FAINT;
    for (let k = -h; k < w + h; k += 2.2 * u) { g.beginPath(); g.moveTo(x + k, y + h); g.lineTo(x + k + h, y); g.stroke(); }
  }
  g.restore();
  const bh = 6.6 * u;
  g.fillStyle = BG;
  g.strokeStyle = AMBER; g.lineWidth = Math.max(1.5, 0.4 * u);
  g.beginPath();
  if (side > 0) { g.moveTo(x - 0.6 * u, cy - bh / 2); g.lineTo(x + w - 2.2 * u, cy - bh / 2); g.lineTo(x + w, cy); g.lineTo(x + w - 2.2 * u, cy + bh / 2); g.lineTo(x - 0.6 * u, cy + bh / 2); } else { g.moveTo(x + w + 0.6 * u, cy - bh / 2); g.lineTo(x + 2.2 * u, cy - bh / 2); g.lineTo(x, cy); g.lineTo(x + 2.2 * u, cy + bh / 2); g.lineTo(x + w + 0.6 * u, cy + bh / 2); }
  g.closePath(); g.fill(); g.stroke();
  text(g, shown, x + w / 2 + (side > 0 ? -0.8 : 0.8) * u, cy + 0.2 * u, 4.8 * u, WHITE, 'center', 700);
}

/** horizontal heading tape, 5 degree ticks, cardinal letters */
function headingTape(g, x, y, w, h, u, heading) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = 'rgba(1,6,10,0.78)'; g.fillRect(x, y, w, h);
  const perDeg = w / 70, cx = x + w / 2;
  const first = Math.floor((heading - 38) / 5) * 5;
  for (let d = first; d <= heading + 38; d += 5) {
    const tx = cx + (d - heading) * perDeg, deg = ((d % 360) + 360) % 360, major = deg % 10 === 0;
    g.fillStyle = major ? INK : DIM;
    g.fillRect(tx - 0.18 * u, y, Math.max(1, 0.36 * u), (major ? 2.2 : 1.2) * u);
    if (deg % 30 === 0) text(g, deg % 90 === 0 ? 'NESW'[deg / 90] : String(deg / 10).padStart(2, '0'), tx, y + 4.6 * u, 3.3 * u, deg % 90 === 0 ? WHITE : DIM, 'center', deg % 90 === 0 ? 700 : 500);
  }
  g.restore();
  g.strokeStyle = FAINT; g.lineWidth = Math.max(1, 0.25 * u); g.strokeRect(x, y, w, h);
  g.fillStyle = AMBER;
  g.beginPath(); g.moveTo(cx - 1.3 * u, y - 0.4 * u); g.lineTo(cx + 1.3 * u, y - 0.4 * u); g.lineTo(cx, y + 1.8 * u); g.fill();
}

const MODES = { auto: 'AUTO', space: 'ORBIT', flyto: 'TRANSIT', warp: 'JUMP', takeoff: 'DEPART', landing: 'APPROACH', landed: 'PARK', walk: 'PARK', shipwalk: 'PARK', boarding: 'PARK', skydive: 'PARK' };
const tapeStep = (v, steps) => steps.find(([limit]) => v < limit)?.[1] ?? steps[steps.length - 1][1];

/** rate of change of the newest samples in a history buffer, per second */
function rate(data, dt = 1) {
  const n = data.length;
  if (n < 4 || !Number.isFinite(data[n - 1]) || !Number.isFinite(data[n - 4])) return 0;
  return (data[n - 1] - data[n - 4]) / (3 * dt);
}

function attitude(g, W, H, s = IDLE, hist = null) {
  clear(g, W, H);
  const u = H / 100;
  const keysY = softkeys(g, W, H, ['*ATT', 'HSI', 'VNAV', 'APPR', 'ENG', 'FUEL', 'SYS', 'MENU']);
  const L = 0.245 * W, R = 0.755 * W;         // centre column between the two side groups
  line(g, L, 2 * u, L, keysY - 2 * u, GRID, 1.5);
  line(g, R, 2 * u, R, keysY - 2 * u, GRID, 1.5);

  // ---------------------------------------------------------- flight mode annunciator
  const fmaY = 1.6 * u, fmaH = 9.2 * u, landed = MODES[s.mode] === 'PARK';
  const cells = [
    ['THR', landed ? 'IDLE' : s.power > 0.62 ? 'CLB' : s.power > 0.16 ? 'CRZ' : 'IDLE', s.power > 0.62 ? AMBER : GREEN],
    ['LAT', landed ? '---' : 'HDG', landed ? DIM : GREEN],
    ['VERT', landed ? '---' : 'ATT', landed ? DIM : GREEN],
    ['REF', s.atmosphere > 0.02 ? 'ATM' : 'VAC', INK],
    ['PHASE', MODES[s.mode] || 'ORBIT', landed ? AMBER : WHITE],
  ];
  const cw = (R - L - 4 * u) / cells.length;
  cells.forEach(([label, value, col], i) => {
    const x = L + 2 * u + i * cw;
    if (i) line(g, x, fmaY + 1.2 * u, x, fmaY + fmaH - 1.2 * u, FAINT, 1.5);
    text(g, label, x + cw / 2, fmaY + 2.3 * u, 2.5 * u, DIM, 'center', 600);
    text(g, value, x + cw / 2, fmaY + 6.2 * u, 4.2 * u, col, 'center', 700);
  });
  line(g, L + 2 * u, fmaY + fmaH, R - 2 * u, fmaY + fmaH, FAINT, 1.5);

  // ---------------------------------------------------------- attitude director
  const top = fmaY + fmaH + 2.4 * u, hdgH = 7.4 * u, bottom = keysY - hdgH - 4.6 * u;
  const ah = bottom - top, cy = top + ah / 2, cx = W / 2, aw = Math.min((R - L) * 0.50, ah * 1.22), ppd = ah / 44;
  const pitchDeg = Math.max(-80, Math.min(80, (s.pitch || 0) * 180 / Math.PI));
  g.save();
  g.beginPath(); g.roundRect(cx - aw / 2, top, aw, ah, 2.2 * u); g.clip();
  g.translate(cx, cy); g.rotate(-(s.roll || 0));
  const py = pitchDeg * ppd, far = W;
  let sky = g.createLinearGradient(0, py - ah, 0, py);
  sky.addColorStop(0, '#081c33'); sky.addColorStop(1, '#17496c');
  g.fillStyle = sky; g.fillRect(-far, py - far, far * 2, far);
  let ground = g.createLinearGradient(0, py, 0, py + ah);
  ground.addColorStop(0, '#573010'); ground.addColorStop(1, '#221206');
  g.fillStyle = ground; g.fillRect(-far, py, far * 2, far);
  g.strokeStyle = WHITE; g.lineWidth = Math.max(2, 0.5 * u);
  g.beginPath(); g.moveTo(-far, py); g.lineTo(far, py); g.stroke();
  g.lineWidth = Math.max(1.5, 0.34 * u);
  for (let d = -90; d <= 90; d += 2.5) {
    if (!d) continue;
    const y = py - d * ppd;
    if (Math.abs(y) > ah) continue;
    const ten = d % 10 === 0, five = d % 5 === 0, w = (ten ? 9 : five ? 5 : 2.4) * u;
    g.strokeStyle = five ? WHITE : 'rgba(234,247,255,0.6)';
    g.beginPath(); g.moveTo(-w, y); g.lineTo(w, y);
    if (ten) { const k = d > 0 ? 1.4 * u : -1.4 * u; g.moveTo(-w, y); g.lineTo(-w, y + k); g.moveTo(w, y); g.lineTo(w, y + k); }
    g.stroke();
    if (ten) { text(g, String(Math.abs(d)), -w - 1.4 * u, y, 3.2 * u, WHITE, 'right', 600); text(g, String(Math.abs(d)), w + 1.4 * u, y, 3.2 * u, WHITE, 'left', 600); }
  }
  g.restore();
  // roll scale: fixed ticks on the case, the pointer turns with the horizon
  const rr = ah * 0.44;
  g.save();
  g.beginPath(); g.roundRect(cx - aw / 2, top, aw, ah, 2.2 * u); g.clip();
  g.strokeStyle = WHITE; g.lineWidth = Math.max(1.5, 0.34 * u);
  g.beginPath(); g.arc(cx, cy, rr, -Math.PI * 5 / 6, -Math.PI / 6); g.stroke();
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const t = (a - 90) * Math.PI / 180, r1 = rr + (a % 30 ? 1.3 : 2.4) * u;
    g.beginPath(); g.moveTo(cx + Math.cos(t) * rr, cy + Math.sin(t) * rr); g.lineTo(cx + Math.cos(t) * r1, cy + Math.sin(t) * r1); g.stroke();
  }
  g.translate(cx, cy); g.rotate(-(s.roll || 0));
  g.fillStyle = AMBER;
  g.beginPath(); g.moveTo(0, -rr + 0.4 * u); g.lineTo(-1.5 * u, -rr + 3.0 * u); g.lineTo(1.5 * u, -rr + 3.0 * u); g.fill();
  g.restore();
  g.strokeStyle = ink(0.75); g.lineWidth = Math.max(1.5, 0.3 * u);
  g.beginPath(); g.roundRect(cx - aw / 2, top, aw, ah, 2.2 * u); g.stroke();
  // own-ship symbol, outlined in black so it holds over sky and ground alike
  for (const [col, lw] of [['#000', 1.5 * u], [AMBER, 0.85 * u]]) {
    g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'miter';
    g.beginPath();
    g.moveTo(cx - 13 * u, cy); g.lineTo(cx - 5 * u, cy); g.lineTo(cx - 5 * u, cy + 2.2 * u);
    g.moveTo(cx + 13 * u, cy); g.lineTo(cx + 5 * u, cy); g.lineTo(cx + 5 * u, cy + 2.2 * u);
    g.stroke();
    g.fillStyle = col;
    const k = lw * 0.62;
    g.fillRect(cx - k, cy - k, k * 2, k * 2);
  }

  // ---------------------------------------------------------- speed and altitude tapes
  const tw = 10.5 * u, gap = 1.6 * u, spd = Math.max(0, s.speed || 0);
  const spdMajor = tapeStep(spd, [[260, 20], [2600, 200], [26000, 2000], [260000, 20000], [2600000, 200000], [Infinity, 2000000]]);
  tape(g, cx - aw / 2 - gap - tw, top, tw, ah, u, spd, fmtSpd(spd), spdMajor,
    v => String(Math.round(spd >= 1e4 ? v / 1000 : v)), 1, hist ? rate(hist.speed) : 0);
  const altKm = Number.isFinite(s.alt) ? Math.max(0, s.alt) / 1000 : NaN;
  const altMajor = tapeStep(altKm, [[8, 1], [80, 10], [800, 100], [8000, 1000], [Infinity, 10000]]);
  tape(g, cx + aw / 2 + gap, top, tw + 1.5 * u, ah, u, altKm, fmtAlt(s.alt), altMajor, (v) => (altMajor < 10 ? v.toFixed(0) : String(Math.round(v))), -1, hist ? rate(hist.alt) / 1000 : 0);
  text(g, 'SPD  M/S', cx - aw / 2 - gap - tw / 2, bottom + 2.2 * u, 2.6 * u, DIM, 'center', 600);
  text(g, 'ALT  KM', cx + aw / 2 + gap + tw / 2 + 0.75 * u, bottom + 2.2 * u, 2.6 * u, DIM, 'center', 600);
  // vertical speed: a centre-zero bar outboard of the altitude tape
  const vsX = cx + aw / 2 + gap + tw + 3.4 * u, vs = hist ? rate(hist.alt) : 0;
  line(g, vsX, top + 2 * u, vsX, bottom - 2 * u, FAINT, 1.5);
  for (let i = -4; i <= 4; i++) line(g, vsX, cy + i * (ah - 4 * u) / 8, vsX + (i % 2 ? 1 : 1.9) * u, cy + i * (ah - 4 * u) / 8, i ? DIM : INK, 1.5);
  const vsK = Math.max(-1, Math.min(1, Math.sign(vs) * Math.log10(1 + Math.abs(vs)) / 3.3));
  g.fillStyle = Math.abs(vsK) > 0.75 ? AMBER : INK;
  g.fillRect(vsX + 0.4 * u, Math.min(cy, cy - vsK * (ah / 2 - 2 * u)), 1.3 * u, Math.abs(vsK) * (ah / 2 - 2 * u) + 1);
  text(g, 'V/S', vsX + 1.2 * u, top - 0.2 * u, 2.4 * u, DIM, 'center', 600);

  // ---------------------------------------------------------- heading
  const hx = cx - aw / 2 - gap - tw, hw = aw + 2 * gap + 2 * tw + 1.5 * u, hy = bottom + 4.4 * u;
  headingTape(g, hx, hy, hw, hdgH, u, s.heading || 0);
  g.fillStyle = BG; g.fillRect(cx - 5.4 * u, hy + 2.5 * u, 10.8 * u, hdgH - 2.6 * u);
  g.strokeStyle = AMBER; g.lineWidth = Math.max(1.5, 0.35 * u); g.strokeRect(cx - 5.4 * u, hy + 2.5 * u, 10.8 * u, hdgH - 2.6 * u);
  text(g, `${pad3(s.heading || 0)}°`, cx + 0.4 * u, hy + 2.5 * u + (hdgH - 2.6 * u) / 2 + 0.2 * u, 4.1 * u, WHITE, 'center', 700);

  // ---------------------------------------------------------- left group: energy
  const lx = 2.4 * u, lw = L - 4.8 * u;
  text(g, 'PROPULSION', lx, 4.4 * u, 3.0 * u, INK, 'left', 700);
  text(g, 'PULSE DRIVE', lx + lw, 4.4 * u, 2.5 * u, DIM, 'right');
  line(g, lx, 7.2 * u, lx + lw, 7.2 * u, FAINT, 1.5);
  const power = clamp01(s.power), gx = lx + 15 * u, gy = 24.5 * u, gr = 12.5 * u, a0 = Math.PI * 0.80, a1 = Math.PI * 2.20;
  g.lineCap = 'butt';
  g.strokeStyle = ink(0.16); g.lineWidth = 2.4 * u;
  g.beginPath(); g.arc(gx, gy, gr, a0, a1); g.stroke();
  g.strokeStyle = amber(0.5);
  g.beginPath(); g.arc(gx, gy, gr, a0 + (a1 - a0) * 0.9, a1); g.stroke();
  g.strokeStyle = power > 0.9 ? AMBER : INK;
  g.beginPath(); g.arc(gx, gy, gr, a0, a0 + (a1 - a0) * power); g.stroke();
  for (let i = 0; i <= 10; i++) {
    const t = a0 + (a1 - a0) * i / 10, r0 = gr + 1.7 * u, r1 = gr + (i % 5 ? 2.7 : 3.6) * u;
    line(g, gx + Math.cos(t) * r0, gy + Math.sin(t) * r0, gx + Math.cos(t) * r1, gy + Math.sin(t) * r1, i % 5 ? DIM : INK, Math.max(1, 0.3 * u));
  }
  const nt = a0 + (a1 - a0) * power;
  line(g, gx + Math.cos(nt) * (gr - 2.6 * u), gy + Math.sin(nt) * (gr - 2.6 * u), gx + Math.cos(nt) * (gr + 2.2 * u), gy + Math.sin(nt) * (gr + 2.2 * u), WHITE, Math.max(2, 0.6 * u));
  text(g, String(Math.round(power * 100)), gx + 0.6 * u, gy + 0.2 * u, 8.2 * u, WHITE, 'center', 700);
  text(g, 'THRUST %', gx, gy + 7.2 * u, 2.5 * u, DIM, 'center', 600);
  // drive state stack beside the dial
  const sx = gx + gr + 6.2 * u, sw = lx + lw - sx;
  const drive = [['N1', (18 + power * 82).toFixed(1)], ['EGT', String(Math.round(310 + power * 540))], ['FLOW', (0.04 + power * 1.46).toFixed(2)]];
  drive.forEach(([label, value], i) => {
    const y = 13.6 * u + i * 8.2 * u;
    text(g, label, sx, y, 2.6 * u, DIM, 'left', 600);
    text(g, value, sx + sw, y + 3.4 * u, 4.4 * u, INK, 'right', 600);
    line(g, sx, y + 6.0 * u, sx + sw, y + 6.0 * u, GRID, 1.5);
  });
  gauge(g, lx, 44.0 * u, lw, u, 'PULSE CELL', s.fuel, { caution: 0.22 });
  gauge(g, lx, 55.4 * u, lw, u, 'HULL INTEGRITY', s.hull, { caution: 0.35 });
  gauge(g, lx, 66.8 * u, lw, u, 'SHIELD', s.shield, { caution: 0.2 });
  trend(g, lx, 76.6 * u, lw, keysY - 78.6 * u, u, 'SPD  90 S', hist ? hist.speed : [], INK);

  // ---------------------------------------------------------- right group: situation
  const rx = R + 2.4 * u, rw = W - rx - 2.4 * u;
  text(g, 'SITUATION', rx, 4.4 * u, 3.0 * u, INK, 'left', 700);
  text(g, s.system || 'LOCAL FRAME', rx + rw, 4.4 * u, 2.6 * u, DIM, 'right');
  line(g, rx, 7.2 * u, rx + rw, 7.2 * u, FAINT, 1.5);
  text(g, s.body || 'DEEP SPACE', rx, 11.6 * u, 4.6 * u, WHITE, 'left', 600);
  // horizontal situation: the card turns, the lubber line stays
  const rcx = rx + rw / 2, rcy = 36.5 * u, rad = 16.5 * u, hdg = (s.heading || 0) * Math.PI / 180;
  g.strokeStyle = FAINT; g.lineWidth = Math.max(1, 0.25 * u);
  g.beginPath(); g.arc(rcx, rcy, rad, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(rcx, rcy, rad * 0.5, 0, Math.PI * 2); g.stroke();
  for (let d = 0; d < 360; d += 10) {
    const t = d * Math.PI / 180 - hdg - Math.PI / 2, major = d % 30 === 0, r0 = rad - (major ? 2.4 : 1.2) * u;
    line(g, rcx + Math.cos(t) * r0, rcy + Math.sin(t) * r0, rcx + Math.cos(t) * rad, rcy + Math.sin(t) * rad, major ? INK : DIM, Math.max(1, 0.3 * u));
    if (major) text(g, d % 90 === 0 ? 'NESW'[d / 90] : String(d / 10), rcx + Math.cos(t) * (rad - 5.0 * u), rcy + Math.sin(t) * (rad - 5.0 * u), 3.0 * u, d % 90 === 0 ? WHITE : DIM, 'center', d % 90 === 0 ? 700 : 500);
  }
  g.fillStyle = AMBER;
  g.beginPath(); g.moveTo(rcx, rcy - rad - 0.4 * u); g.lineTo(rcx - 1.4 * u, rcy - rad - 3.0 * u); g.lineTo(rcx + 1.4 * u, rcy - rad - 3.0 * u); g.fill();
  line(g, rcx, rcy - rad * 0.44, rcx, rcy - rad + 6.6 * u, amber(0.7), Math.max(1.5, 0.35 * u));
  g.fillStyle = AMBER; planPath(g, rcx, rcy, rad * 0.016); g.fill();
  // numeric block
  const ny = 57.6 * u, half = rw / 2 - 2 * u;
  const cellAt = (i, label, value, unit, col = WHITE) => {
    const x = rx + (i % 2) * (half + 4 * u), y = ny + Math.floor(i / 2) * 9.8 * u;
    text(g, label, x, y, 2.5 * u, DIM, 'left', 600);
    text(g, unit, x + half, y, 2.4 * u, DIM, 'right');
    text(g, value, x + half, y + 4.6 * u, 5.0 * u, col, 'right', 600);
    line(g, x, y + 7.6 * u, x + half, y + 7.6 * u, GRID, 1.5);
  };
  cellAt(0, 'TRK', pad3(s.heading || 0), 'DEG');
  cellAt(1, 'V/S', `${vs >= 0 ? '+' : '−'}${Math.abs(vs) >= 1e4 ? `${(Math.abs(vs) / 1000).toFixed(1)}K` : Math.abs(vs).toFixed(Math.abs(vs) < 100 ? 1 : 0)}`, 'M/S', Math.abs(vsK) > 0.75 ? AMBER : WHITE);
  cellAt(2, 'G/S', fmtSpd(spd), speedUnit(spd));
  cellAt(3, 'RAD ALT', fmtAlt(s.alt), 'KM');
  const chipY = keysY - 10.4 * u, chipW = (rw - 2 * u) / 3, gear = clamp01(s.gear), ramp = clamp01(s.ramp);
  chip(g, rx, chipY, chipW, 8.2 * u, u, 'GEAR', gear > 0.98 ? 'DOWN' : gear < 0.02 ? 'UP' : 'TRANS', gear > 0.98 ? 'safe' : gear < 0.02 ? 'on' : 'active');
  chip(g, rx + chipW + u, chipY, chipW, 8.2 * u, u, 'RAMP', ramp > 0.98 ? 'OPEN' : ramp < 0.02 ? 'SHUT' : 'MOVE', ramp < 0.02 ? 'on' : 'active');
  chip(g, rx + 2 * (chipW + u), chipY, chipW, 8.2 * u, u, 'ENV', s.atmosphere > 0.02 ? 'ATM' : 'VAC', 'on');
}

function systems(g, W, H, s = IDLE, hist = null) {
  clear(g, W, H);
  const u = H / 100;
  const top = header(g, W, H, 'SYS', 'ENV  /  ELEC', s);
  const keysY = softkeys(g, W, H, ['*STATUS', 'ELEC', 'ECS', 'FUEL', 'GEAR', 'MENU']);
  // ---------------------------------------------------------- vehicle synoptic
  const px = 2.6 * u, pw = W * 0.34, py = top + 3.0 * u, ph = keysY - py - 3.0 * u;
  brackets(g, px, py, pw, ph, 2.2 * u);
  text(g, 'VEHICLE', px + 1.8 * u, py + 2.8 * u, 2.7 * u, DIM, 'left', 600);
  const scale = (ph - 12 * u) / 36, cx = px + pw / 2, cy = py + 6.5 * u + 18.4 * scale;
  const hull = clamp01(s.hull), gear = clamp01(s.gear), ramp = clamp01(s.ramp), power = clamp01(s.power);
  g.fillStyle = ink(0.07); planPath(g, cx, cy, scale); g.fill();
  g.strokeStyle = hull < 0.35 ? RED : hull < 0.7 ? AMBER : INK; g.lineWidth = Math.max(1.5, 0.35 * u); g.lineJoin = 'round';
  planPath(g, cx, cy, scale); g.stroke();
  line(g, cx, cy - 18.4 * scale, cx, cy + 15.6 * scale, GRID, 1.5);
  for (const z of [-11.6, -6.3, 3.25, 11.8]) line(g, cx - 2.2 * scale, cy + z * scale, cx + 2.2 * scale, cy + z * scale, FAINT, 1.5);
  // landing gear: hollow up, amber in transit, solid green down and locked
  const gearCol = gear > 0.98 ? GREEN : gear < 0.02 ? DIM : AMBER;
  for (const [x, z] of [[0, -12.4], [-6.15, 9.7], [6.15, 9.7]]) {
    const bx = cx + x * scale - 1.3 * u, by = cy + z * scale - 1.3 * u;
    g.strokeStyle = gearCol; g.lineWidth = Math.max(1.5, 0.35 * u); g.strokeRect(bx, by, 2.6 * u, 2.6 * u);
    if (gear > 0.02) { g.fillStyle = gearCol; g.fillRect(bx + 0.6 * u, by + 0.6 * u, 1.4 * u, 1.4 * u * gear); }
  }
  // drive nacelles: fill follows thrust
  for (const sx of [-1, 1]) {
    const ex = cx + sx * 6.55 * scale - 1.5 * scale, ey = cy + 14.2 * scale, eh = 3.2 * scale;
    g.strokeStyle = INK; g.lineWidth = Math.max(1, 0.25 * u); g.strokeRect(ex, ey, 3 * scale, eh);
    g.fillStyle = power > 0.9 ? AMBER : INK; g.fillRect(ex, ey + eh * (1 - power), 3 * scale, eh * power);
  }
  // cargo ramp at the stern
  g.fillStyle = ramp > 0.02 ? AMBER : FAINT;
  g.fillRect(cx - 2.2 * scale, cy + 15.9 * scale, 4.4 * scale, Math.max(2, (0.5 + ramp * 2.4) * scale));
  const tagY = py + ph - 2.6 * u;
  text(g, `GEAR ${gear > 0.98 ? 'DN LOCK' : gear < 0.02 ? 'UP' : 'TRANSIT'}`, px + 1.8 * u, tagY, 2.6 * u, gearCol === DIM ? INK : gearCol, 'left', 600);
  text(g, `RAMP ${ramp < 0.02 ? 'SHUT' : `${Math.round(ramp * 100)}%`}`, px + pw - 1.8 * u, tagY, 2.6 * u, ramp > 0.02 ? AMBER : INK, 'right', 600);

  // ---------------------------------------------------------- consumables and structure
  const gx = px + pw + 3.4 * u, gw = W - gx - 2.8 * u;
  gauge(g, gx, top + 5.4 * u, gw, u, 'PULSE CELL', s.fuel, { caution: 0.22 });
  gauge(g, gx, top + 16.2 * u, gw, u, 'HULL INTEGRITY', s.hull, { caution: 0.35 });
  gauge(g, gx, top + 27.0 * u, gw, u, 'SHIELD', s.shield, { caution: 0.2 });
  // ---------------------------------------------------------- electrical and cabin air
  const t = s.time || 0, drift = (k, a) => Math.sin(t * 0.07 * k + k * 1.7) * a;
  const cells = [
    ['BUS A', (28.1 + drift(1, 0.12) - power * 0.5).toFixed(1), 'V'], ['BUS B', (27.9 + drift(2, 0.10) - power * 0.4).toFixed(1), 'V'],
    ['LOAD', busLoad(s).toFixed(0), 'A'], ['CABIN', (101.2 + drift(4, 0.15)).toFixed(1), 'KPA'],
    ['O2', (20.9 + drift(5, 0.06)).toFixed(1), '%'], ['TEMP', (21.4 + drift(6, 0.3)).toFixed(1), '°C'],
  ];
  const gy = top + 38.6 * u, cw = (gw - 2 * 1.6 * u) / 3, ch = 10.2 * u;
  cells.forEach(([label, value, unit], i) => {
    const x = gx + (i % 3) * (cw + 1.6 * u), y = gy + Math.floor(i / 3) * (ch + 1.4 * u);
    g.fillStyle = ink(0.05); g.fillRect(x, y, cw, ch);
    g.fillStyle = FAINT; g.fillRect(x, y, cw, Math.max(1, 0.25 * u));
    text(g, label, x + 1.4 * u, y + 2.7 * u, 2.6 * u, DIM, 'left', 600);
    text(g, unit, x + cw - 1.4 * u, y + 2.7 * u, 2.4 * u, DIM, 'right');
    text(g, value, x + cw - 1.4 * u, y + 6.9 * u, 5.0 * u, WHITE, 'right', 600);
  });
  const ty = gy + 2 * (ch + 1.4 * u) + 0.8 * u;
  trend(g, gx, ty, gw, keysY - ty - 2.6 * u, u, 'BUS LOAD  A  90 S', hist ? hist.load : [], INK, 160);
}

function nav(g, W, H, s = IDLE, hist = null) {
  clear(g, W, H);
  const u = H / 100;
  const top = header(g, W, H, 'NAV', 'SURVEY  /  TRACK', s);
  const keysY = softkeys(g, W, H, ['POSITION', '*TRACK', 'ALT', 'SCAN', 'WPT', 'MENU']);
  // ---------------------------------------------------------- target and approach plot
  const px = 2.6 * u, pw = W * 0.56, py = top + 3.0 * u, ph = keysY - py - 3.0 * u;
  text(g, 'TARGET', px, py + 2.0 * u, 2.6 * u, DIM, 'left', 600);
  text(g, s.body || 'DEEP SPACE', px, py + 8.6 * u, 8.4 * u, WHITE, 'left', 600);
  text(g, s.system || 'LOCAL FRAME', px + 0.3 * u, py + 15.6 * u, 3.6 * u, INK, 'left');
  // The body sits below the plot; rings above it are decades of altitude, so
  // the ship marker climbs one ring for every factor of ten.
  const plotY = py + 20.5 * u, plotH = ph - 20.5 * u;
  brackets(g, px, plotY, pw, plotH, 2.2 * u);
  g.save();
  g.beginPath(); g.rect(px, plotY, pw, plotH); g.clip();
  const bcx = px + pw / 2, bodyR = plotH * 1.25, bcy = plotY + plotH + bodyR - plotH * 0.20, ringGap = plotH * 0.15;
  const body = g.createRadialGradient(bcx, bcy, bodyR * 0.9, bcx, bcy, bodyR);
  body.addColorStop(0, ink(0.05)); body.addColorStop(1, ink(0.22));
  g.fillStyle = body; g.beginPath(); g.arc(bcx, bcy, bodyR, 0, Math.PI * 2); g.fill();
  g.strokeStyle = INK; g.lineWidth = Math.max(1.5, 0.4 * u);
  g.beginPath(); g.arc(bcx, bcy, bodyR, 0, Math.PI * 2); g.stroke();
  const turn = ((s.heading || 0) * Math.PI / 180) * 0.25;
  g.strokeStyle = FAINT; g.lineWidth = 1.5;
  for (let i = -8; i <= 8; i++) {
    const t = -Math.PI / 2 + i * 0.07 + (turn % 0.07);
    g.beginPath(); g.moveTo(bcx + Math.cos(t) * bodyR, bcy + Math.sin(t) * bodyR); g.lineTo(bcx + Math.cos(t) * (bodyR - 3 * u), bcy + Math.sin(t) * (bodyR - 3 * u)); g.stroke();
  }
  ['1', '10', '100', '1K', '10K'].forEach((label, i) => {
    const r = bodyR + ringGap * (i + 1);
    g.strokeStyle = i === 1 ? DIM : FAINT; g.lineWidth = 1.5; g.setLineDash([1.2 * u, 1.2 * u]);
    g.beginPath(); g.arc(bcx, bcy, r, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    const t = -Math.PI / 2 + 0.36;
    text(g, label, bcx + Math.cos(t) * r + 1.2 * u, bcy + Math.sin(t) * r - 1.6 * u, 2.6 * u, DIM, 'left');
  });
  const altKm = Number.isFinite(s.alt) ? Math.max(0.1, s.alt / 1000) : NaN;
  if (Number.isFinite(altKm)) {
    const k = Math.max(0, Math.min(5.0, Math.log10(altKm) + 1)), r = bodyR + ringGap * k, sy = bcy - r;
    line(g, bcx, bcy - bodyR, bcx, sy, amber(0.55), Math.max(1.5, 0.3 * u));
    g.fillStyle = AMBER;
    g.beginPath(); g.moveTo(bcx, sy - 2.2 * u); g.lineTo(bcx + 1.9 * u, sy + 1.6 * u); g.lineTo(bcx, sy + 0.7 * u); g.lineTo(bcx - 1.9 * u, sy + 1.6 * u); g.fill();
    text(g, `${fmtAlt(s.alt)} KM`, bcx + 3.2 * u, sy, 3.2 * u, AMBER, 'left', 700);
  } else {
    text(g, 'NO SURFACE REFERENCE', bcx, plotY + plotH * 0.42, 3.2 * u, DIM, 'center', 600);
  }
  g.restore();
  text(g, 'ALT  KM  LOG', px + pw - 1.8 * u, plotY + 2.6 * u, 2.5 * u, DIM, 'right', 600);

  // ---------------------------------------------------------- numeric column
  const rx = px + pw + 3.2 * u, rw = W - rx - 2.8 * u, spd = Math.max(0, s.speed || 0), vs = hist ? rate(hist.alt) : 0;
  const rows = [
    ['ALT', fmtAlt(s.alt), 'KM', WHITE], ['SPD', fmtSpd(spd), speedUnit(spd), WHITE],
    ['V/S', `${vs >= 0 ? '+' : '−'}${Math.abs(vs) >= 1e4 ? `${(Math.abs(vs) / 1000).toFixed(1)}K` : Math.abs(vs).toFixed(Math.abs(vs) < 100 ? 1 : 0)}`, 'M/S', WHITE],
  ];
  rows.forEach(([label, value, unit, col], i) => {
    const y = py + 1.6 * u + i * 11.4 * u;
    text(g, label, rx, y + 1.0 * u, 2.8 * u, DIM, 'left', 600);
    text(g, unit, rx, y + 5.4 * u, 2.5 * u, FAINT, 'left');
    text(g, value, rx + rw, y + 3.6 * u, 7.0 * u, col, 'right', 600);
    line(g, rx, y + 8.6 * u, rx + rw, y + 8.6 * u, GRID, 1.5);
  });
  const hy = py + 37.6 * u;
  text(g, 'TRK', rx, hy, 2.8 * u, DIM, 'left', 600);
  text(g, `${pad3(s.heading || 0)}°`, rx + rw, hy + 0.2 * u, 4.6 * u, AMBER, 'right', 700);
  headingTape(g, rx, hy + 3.8 * u, rw, 7.0 * u, u, s.heading || 0);
  const ty = hy + 13.4 * u;
  trend(g, rx, ty, rw, keysY - ty - 3.0 * u, u, 'ALT  90 S', hist ? hist.alt.map((v) => v / 1000) : [], INK);
}

function radar(g, W, H, s = IDLE) {
  clear(g, W, H);
  const u = H / 100;
  header(g, W, H, 'TAC', 'PLOT  /  20 KM', s);
  softkeys(g, W, H, ['RNG−', 'RNG+', '*PLOT', 'IFF', 'TRK', 'MENU']);
  const rand = rng(41), cx = W * 0.40, cy = H * 0.50, R = Math.min(W * 0.34, H * 0.35);
  const sweep = g.createConicGradient(-0.9 + (s.time || 0) * 1.6, cx, cy);
  sweep.addColorStop(0, ink(0.30)); sweep.addColorStop(0.12, ink(0)); sweep.addColorStop(1, ink(0));
  g.fillStyle = sweep; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  [0.25, 0.5, 0.75, 1].forEach((k, i) => {
    g.strokeStyle = FAINT; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, R * k, 0, 7); g.stroke();
    text(g, `${(i + 1) * 5}`, cx + 1.0 * u, cy - R * k + 2.0 * u, 2.6 * u, DIM);
  });
  for (let a = 0; a < 360; a += 10) {
    const t = a * Math.PI / 180, r1 = R + (a % 30 ? 1.3 : 2.6) * u;
    line(g, cx + Math.sin(t) * R, cy - Math.cos(t) * R, cx + Math.sin(t) * r1, cy - Math.cos(t) * r1, DIM, 1.5);
    if (a % 90 === 0) text(g, String(a).padStart(3, '0'), cx + Math.sin(t) * (R + 5.6 * u), cy - Math.cos(t) * (R + 5.0 * u), 2.8 * u, INK, 'center');
  }
  line(g, cx - R, cy, cx + R, cy, FAINT, 1.5); line(g, cx, cy - R, cx, cy + R, FAINT, 1.5);
  g.fillStyle = AMBER; planPath(g, cx, cy, R * 0.011); g.fill();
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const a = rand() * 7, r = (0.2 + rand() * 0.75) * R, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    const hostile = i === 2, col = hostile ? RED : INK;
    g.strokeStyle = col; g.lineWidth = Math.max(1.5, 0.4 * u);
    g.beginPath();
    if (hostile) { g.moveTo(x, y - 1.6 * u); g.lineTo(x + 1.6 * u, y); g.lineTo(x, y + 1.6 * u); g.lineTo(x - 1.6 * u, y); g.closePath(); } else g.rect(x - 1.1 * u, y - 1.1 * u, 2.2 * u, 2.2 * u);
    g.stroke();
    line(g, x, y, x + Math.cos(a * 3) * 3.6 * u, y + Math.sin(a * 3) * 3.6 * u, col, Math.max(1.5, 0.4 * u));
    const id = `T${String(11 + i * 7).padStart(2, '0')}`;
    text(g, id, x + 2.0 * u, y - 2.0 * u, 2.5 * u, col);
    rows.push([id, `${(r / R * 20).toFixed(1)}`, col]);
  }
  const lx = W * 0.80;
  text(g, 'TRK', lx, 15 * u, 2.6 * u, DIM, 'left', 600); text(g, 'RNG KM', W - 3 * u, 15 * u, 2.6 * u, DIM, 'right', 600);
  rows.forEach(([id, d, col], i) => {
    text(g, id, lx, (20.5 + i * 5.6) * u, 3.4 * u, col, 'left', 600);
    text(g, d, W - 3 * u, (20.5 + i * 5.6) * u, 3.4 * u, col, 'right', 600);
  });
}

function comms(g, W, H, s = IDLE) {
  clear(g, W, H);
  const u = H / 100;
  header(g, W, H, 'COM', 'VHF  /  DEEP', s);
  softkeys(g, W, H, ['*VHF', 'DEEP', 'DATA', 'XPDR', 'REC', 'MENU']);
  [['TRAFFIC', '121.500', INK, 4], ['APPROACH', '134.275', INK, 3], ['*COMPANY', '248.900', AMBER, 5], ['BEACON', '406.025', INK, 2], ['GUARD', '243.000', DIM, 0]]
    .forEach(([name, f, col, bars], i) => {
      const y = (17 + i * 12.6) * u, on = name.startsWith('*');
      if (on) { g.fillStyle = amber(0.14); g.fillRect(2 * u, y - 5 * u, W * 0.56, 10 * u); }
      text(g, name.replace('*', ''), 4 * u, y, 3.6 * u, col, 'left', 700);
      text(g, f, W * 0.42, y, 5.0 * u, on ? WHITE : col, 'right', 600);
      for (let b = 0; b < 5; b++) { g.fillStyle = b < bars ? col : GRID; g.fillRect(W * 0.46 + b * 2.0 * u, y + 2 * u - b * 0.9 * u, 1.3 * u, (1 + b * 0.9) * u); }
    });
  const x0 = W * 0.62, w = W * 0.35, y0 = 13 * u, h = 40 * u;
  brackets(g, x0, y0, w, h, 2.2 * u);
  text(g, 'RX  248.900', x0 + 1.6 * u, y0 + 3.0 * u, 2.7 * u, AMBER, 'left', 600);
  g.strokeStyle = AMBER; g.lineWidth = Math.max(1.5, 0.4 * u); g.beginPath();
  for (let i = 0; i <= 90; i++) {
    const x = x0 + u + (w - 2 * u) * i / 90, env = Math.sin(i / 90 * Math.PI) * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.21)));
    const y = y0 + h * 0.56 + Math.sin(i * 1.7 + (s.time || 0) * 9.0) * Math.cos(i * 0.43 - (s.time || 0) * 4.0) * h * 0.31 * env;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
  // what has come in on the board every ship carries a copy of (src/farshore/)
  const y1 = y0 + h + 4 * u, h1 = H - 13 * u - y1, mail = s.mail || 0;
  brackets(g, x0, y1, w, h1, 2.2 * u);
  text(g, 'FARSHORE', x0 + 1.6 * u, y1 + 3.0 * u, 2.7 * u, mail ? AMBER : INK, 'left', 600);
  text(g, String(mail), x0 + 1.8 * u, y1 + 14.0 * u, 11 * u, mail ? WHITE : DIM, 'left', 600);
  text(g, 'UNREAD', x0 + w - 1.8 * u, y1 + 11.4 * u, 2.8 * u, DIM, 'right', 600);
  text(g, `${s.jobs || 0} TAKEN`, x0 + w - 1.8 * u, y1 + 16.4 * u, 2.8 * u, DIM, 'right', 600);
}

/* Over the pressure door, a page on each side of the bulkhead: where it leads,
   the seal, and the leaves as they stand. `door` is 0 shut .. 1 home. */
const doorPage = (number, room) => (g, W, H, s) => {
  const open = clamp01(s.door), u = H / 100, shut = open <= 0, home = open >= 1;
  const tone = home ? GREEN : shut ? INK : AMBER;
  clear(g, W, H);
  // number, on a plate of its own
  g.fillStyle = tone;
  g.fillRect(0, 0, 1.16 * H, H);
  text(g, number, 0.58 * H, H * 0.54, 74 * u, BG, 'center', 700);
  const x = 1.42 * H;
  text(g, room, x, H * 0.35, 37 * u, WHITE, 'left', 500);
  text(g, shut ? 'SEALED' : home ? 'OPEN' : s.closing ? 'CLOSING' : 'OPENING', x, H * 0.78, 25 * u, tone, 'left', 600);
  text(g, '101.3 KPA', x + 1.24 * H, H * 0.78, 20 * u, DIM, 'left', 500);
  // the two leaves in their frame, seen from above
  const w = 0.86 * H, x0 = W - w - 0.20 * H, y = H * 0.5, half = w / 2, gap = open * half * 0.86;
  g.fillStyle = FAINT;
  g.fillRect(x0, y - 1 * u, w, 2 * u);
  g.fillStyle = tone;
  g.fillRect(x0, y - 15 * u, half - gap - 1.2 * u, 30 * u);
  g.fillRect(x0 + half + gap + 1.2 * u, y - 15 * u, half - gap - 1.2 * u, 30 * u);
  g.fillStyle = DIM;
  g.fillRect(x0 - 4 * u, y - 29 * u, 3 * u, 58 * u);
  g.fillRect(x0 + w + 1 * u, y - 29 * u, 3 * u, 58 * u);
};
const PAGES = { attitude, radar, nav, systems, comms, 'door-hab': doorPage('02', 'FIELD BAY'), 'door-bay': doorPage('01', 'HABITATION') };
/** The flight-deck pages. */
export const DISPLAY_PAGES = Object.keys(PAGES).filter((page) => !page.startsWith('door-'));
/* canvas width per page: the primary display is nearly twice as wide as the others */
const PAGE_WIDTH = { attitude: 1536, 'door-hab': 1280, 'door-bay': 1280 };
const HISTORY = 90;

/** emissive page for one display, drawn at the screen's own aspect */
export function displayTexture(page, aspect = 1.5) {
  const W = PAGE_WIDTH[page] || 1024, H = Math.max(256, Math.round(W / aspect / 4) * 4);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const hist = { speed: [], alt: [], load: [] };
  const draw = (state) => (PAGES[page] || systems)(g, W, H, state, hist);
  draw(IDLE);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  /* live pages: Ship redraws one display at a time from flight telemetry */
  texture.userData.redraw = (state) => {
    const live = { ...IDLE, ...state };
    /* one sample per elapsed second of ship time, so a trace spans the same
       90 s however often this particular page happens to be redrawn */
    const second = Math.floor(live.time || 0);
    if (second !== hist.second) {
      hist.second = second;
      for (const [key, value] of [['speed', live.speed], ['alt', live.alt], ['load', busLoad(live)]]) {
        hist[key].push(Number.isFinite(value) ? value : NaN);
        if (hist[key].length > HISTORY) hist[key].shift();
      }
    }
    draw(live);
    texture.needsUpdate = true;
  };
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}
