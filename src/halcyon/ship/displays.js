// Flight-deck display faces for the HALCYON VII.
//
// Each multi-function display gets its own page, drawn once to a canvas at
// the screen's true aspect: a primary flight display, a tactical plot, a
// system chart, a ship status page and a comms stack.  They share one frame
// (title bar, soft-key row) and one four-colour language, the way a real
// avionics suite does — cyan for data, amber for the selected or own-ship
// item, green for nominal, red for a fault.
import * as THREE from 'three';

const INK = '#6fe3ff', AMBER = '#ffb454', GREEN = '#7dffb0', RED = '#ff5a4a';
const DIM = 'rgba(111,227,255,0.38)', GRID = 'rgba(111,227,255,0.13)', BG = '#02070b';
const FONT = (px, weight = 600) => `${weight} ${px}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;

/** the values a page shows when nothing live is supplied */
export const IDLE = Object.freeze({
  speed: 0, alt: Infinity, heading: 0, pitch: 0, roll: 0, power: 0.1,
  hull: 1, shield: 0.88, fuel: 0.71, gun: 1, time: 0, atmosphere: 0,
});

const fmtAlt = (m) => (!Number.isFinite(m) ? '----' : m >= 1e5 ? `${Math.round(m / 1000)}` : (m / 1000).toFixed(1));
const fmtSpd = (v) => (v >= 1e4 ? `${(v / 1000).toFixed(1)}K` : `${Math.round(v)}`);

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
  [0,-18.4],[.36,-18.4],[1.63,-17],[2.62,-11.6],[3.55,-6.6],[4.34,-6.3],
  [6.21,-2.2],[7.96,3.25],[10.1,5.9],[12.8,11.8],[13,12.5],[13,14.91],
  [8.15,14.25],[8.09,17.45],[5.03,17.45],[4.95,14],[3.24,15.60],[0,15.60],
];

function planPath(g, cx, cy, scale) {
  g.beginPath();
  SHIP_PLAN.forEach(([x, z], i) => (i ? g.lineTo(cx + x * scale, cy + z * scale) : g.moveTo(cx + x * scale, cy + z * scale)));
  for (let i = SHIP_PLAN.length - 1; i >= 0; i--) g.lineTo(cx - SHIP_PLAN[i][0] * scale, cy + SHIP_PLAN[i][1] * scale);
  g.closePath();
}

function text(g, s, x, y, px, color = INK, align = 'left', weight = 600) {
  g.font = FONT(px, weight);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}

function frame(g, W, H, title, keys) {
  g.fillStyle = BG;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = GRID;
  g.lineWidth = 1;
  for (let x = 0; x <= W; x += 64) { g.beginPath(); g.moveTo(x, 56); g.lineTo(x, H - 56); g.stroke(); }
  for (let y = 56; y <= H - 56; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = 'rgba(111,227,255,0.10)';
  g.fillRect(0, 0, W, 50);
  g.fillStyle = INK;
  g.fillRect(0, 50, W, 2);
  text(g, title, 22, 26, 26, INK, 'left', 700);
  text(g, 'HX-2291', W - 22, 26, 22, DIM, 'right');
  const n = keys.length, kw = W / n;
  g.fillStyle = INK;
  g.fillRect(0, H - 52, W, 2);
  keys.forEach((k, i) => {
    const on = k.startsWith('*');
    if (on) { g.fillStyle = 'rgba(255,180,84,0.20)'; g.fillRect(i * kw + 4, H - 46, kw - 8, 40); }
    text(g, on ? k.slice(1) : k, i * kw + kw / 2, H - 25, 20, on ? AMBER : DIM, 'center');
    if (i) { g.fillStyle = GRID; g.fillRect(i * kw, H - 50, 1, 50); }
  });
}

function attitude(g, W, H, s = IDLE) {
  frame(g, W, H, 'PFD', ['*ATT', 'HSI', 'VNAV', 'APP', 'TCAS', 'MENU']);
  const cx = W / 2, cy = H / 2 + 4, R = Math.min(W * 0.27, H * 0.33);
  g.save();
  g.beginPath(); g.rect(cx - R * 1.25, cy - R, R * 2.5, R * 2); g.clip();
  g.translate(cx, cy); g.rotate(-s.roll);
  const pitch = Math.max(-40, Math.min(40, s.pitch * 180 / Math.PI)) * 7;
  g.fillStyle = '#0c2a44'; g.fillRect(-W, -H + pitch, W * 2, H);
  g.fillStyle = '#2a1c10'; g.fillRect(-W, pitch, W * 2, H);
  g.strokeStyle = '#e8f6ff'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(-W, pitch); g.lineTo(W, pitch); g.stroke();
  g.lineWidth = 2;
  for (let d = -30; d <= 30; d += 5) {
    if (!d) continue;
    const y = pitch - d * 7, w = d % 10 ? 28 : 62;
    g.beginPath(); g.moveTo(-w, y); g.lineTo(w, y); g.stroke();
    if (d % 10 === 0) { text(g, String(Math.abs(d)), -w - 10, y, 18, '#e8f6ff', 'right'); text(g, String(Math.abs(d)), w + 10, y, 18, '#e8f6ff'); }
  }
  g.restore();
  g.strokeStyle = INK; g.lineWidth = 2; g.strokeRect(cx - R * 1.25, cy - R, R * 2.5, R * 2);
  // own-ship symbol and roll scale
  g.strokeStyle = AMBER; g.lineWidth = 5;
  g.beginPath(); g.moveTo(cx - 110, cy); g.lineTo(cx - 38, cy); g.lineTo(cx - 38, cy + 16);
  g.moveTo(cx + 110, cy); g.lineTo(cx + 38, cy); g.lineTo(cx + 38, cy + 16); g.stroke();
  g.fillStyle = AMBER; g.fillRect(cx - 5, cy - 5, 10, 10);
  g.strokeStyle = INK; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, R * 0.92, -Math.PI * 0.82, -Math.PI * 0.18); g.stroke();
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const t = (a - 90) * Math.PI / 180, r0 = R * 0.92, r1 = r0 + (a % 30 ? 10 : 18);
    g.beginPath(); g.moveTo(cx + Math.cos(t) * r0, cy + Math.sin(t) * r0); g.lineTo(cx + Math.cos(t) * r1, cy + Math.sin(t) * r1); g.stroke();
  }
  // speed and altitude tapes
  const tape = (x, label, value, step, unit) => {
    const w = W * 0.13, top = cy - R, h = R * 2;
    g.fillStyle = 'rgba(2,7,11,0.86)'; g.fillRect(x, top, w, h);
    g.strokeStyle = INK; g.strokeRect(x, top, w, h);
    for (let i = -4; i <= 4; i++) {
      const y = cy - i * (h / 9);
      g.fillStyle = DIM; g.fillRect(x + (x < cx ? w - 14 : 0), y - 1, 14, 2);
      if (i && typeof value === 'number') text(g, String(Math.max(0, Math.round(value / step) * step + i * step)), x + w / 2, y, 19, DIM, 'center');
    }
    g.fillStyle = BG; g.fillRect(x - 4, cy - 22, w + 8, 44);
    g.strokeStyle = AMBER; g.lineWidth = 2; g.strokeRect(x - 4, cy - 22, w + 8, 44);
    text(g, typeof value === 'number' ? String(Math.round(value)) : value, x + w / 2, cy, 27, AMBER, 'center', 700);
    text(g, label, x + w / 2, top - 18, 18, INK, 'center');
    text(g, unit, x + w / 2, top + h + 18, 16, DIM, 'center');
  };
  tape(cx - R * 1.25 - W * 0.13 - 14, 'SPD', s.speed < 1e4 ? s.speed : fmtSpd(s.speed), s.speed < 1e4 ? 20 : 1, 'M/S');
  tape(cx + R * 1.25 + 14, 'ALT', fmtAlt(s.alt), 1, 'KM');
  text(g, `HDG ${String(Math.round((s.heading % 360 + 360) % 360)).padStart(3, '0')}`, cx, cy + R + 24, 22, GREEN, 'center');
  text(g, s.mode === 'landed' ? 'PARK' : 'ATT REF', 24, 78, 19, GREEN);
  text(g, s.atmosphere > .02 ? 'ATM' : 'VAC', W - 24, 78, 19, INK, 'right');
}

function radar(g, W, H, s = IDLE) {
  frame(g, W, H, 'TACTICAL', ['RNG-', 'RNG+', '*PLOT', 'IFF', 'TRK', 'MENU']);
  const rand = rng(41), cx = W * 0.44, cy = H / 2 + 2, R = Math.min(W * 0.36, H * 0.38);
  const sweep = g.createConicGradient(-0.9 + s.time * 1.6, cx, cy);
  sweep.addColorStop(0, 'rgba(111,227,255,0.30)'); sweep.addColorStop(0.12, 'rgba(111,227,255,0)'); sweep.addColorStop(1, 'rgba(111,227,255,0)');
  g.fillStyle = sweep; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  g.strokeStyle = DIM; g.lineWidth = 2;
  [0.25, 0.5, 0.75, 1].forEach((k, i) => {
    g.beginPath(); g.arc(cx, cy, R * k, 0, 7); g.stroke();
    text(g, `${(i + 1) * 5}`, cx + 6, cy - R * k + 12, 16, DIM);
  });
  for (let a = 0; a < 360; a += 10) {
    const t = a * Math.PI / 180, r1 = R + (a % 30 ? 8 : 16);
    g.beginPath(); g.moveTo(cx + Math.sin(t) * R, cy - Math.cos(t) * R); g.lineTo(cx + Math.sin(t) * r1, cy - Math.cos(t) * r1); g.stroke();
    if (a % 90 === 0) text(g, String(a).padStart(3, '0'), cx + Math.sin(t) * (R + 34), cy - Math.cos(t) * (R + 30), 17, INK, 'center');
  }
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  g.fillStyle = AMBER; planPath(g, cx, cy, R * 0.011); g.fill();
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const a = rand() * 7, r = (0.2 + rand() * 0.75) * R, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    const hostile = i === 2, col = hostile ? RED : i % 3 ? INK : GREEN;
    g.strokeStyle = col; g.lineWidth = 2.5;
    g.beginPath();
    if (hostile) { g.moveTo(x, y - 10); g.lineTo(x + 10, y); g.lineTo(x, y + 10); g.lineTo(x - 10, y); g.closePath(); } else g.rect(x - 7, y - 7, 14, 14);
    g.stroke();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a * 3) * 22, y + Math.sin(a * 3) * 22); g.stroke();
    const id = `T${String(11 + i * 7).padStart(2, '0')}`;
    text(g, id, x + 12, y - 12, 15, col);
    rows.push([id, `${(r / R * 20).toFixed(1)}`, col]);
  }
  const lx = W * 0.83;
  text(g, 'TRK   RNG', lx, 84, 17, DIM, 'center');
  rows.forEach(([id, d, col], i) => text(g, `${id}   ${d.padStart(4, ' ')}`, lx, 116 + i * 30, 19, col, 'center'));
}

function nav(g, W, H, s = IDLE) {
  frame(g, W, H, 'SURVEY NAVIGATION', ['POSITION', '*TRACK', 'ALT']);
  text(g, s.body || 'DEEP SPACE', 40, H * .29, 62, '#daebec');
  text(g, s.system || 'LOCAL FRAME', 42, H * .42, 30, DIM);
  g.save();
  g.beginPath(); g.rect(38,H*.53,W-76,H*.32); g.clip();
  const heading = s.heading || 0;
  for (let i = -7; i <= 7; i++) {
    const tick = Math.floor(heading / 10) * 10 + i * 10;
    const x = W / 2 + (tick - heading) * W / 120;
    const major = tick % 30 === 0;
    g.fillStyle = major ? INK : DIM;
    g.fillRect(x,H*.58,2,major ? 24 : 12);
    if (major) text(g, String((tick + 720) % 360).padStart(3,'0'),x,H*.74,27,INK,'center');
  }
  g.restore();
  g.fillStyle=AMBER;
  g.beginPath(); g.moveTo(W*.5-10,H*.53); g.lineTo(W*.5+10,H*.53); g.lineTo(W*.5,H*.57); g.fill();
}

function systems(g, W, H, s = IDLE) {
  frame(g, W, H, 'VEHICLE SYSTEMS', ['*STATUS', 'FUEL', 'GEAR']);
  const values = [
    ['PULSE CELL',s.fuel], ['HULL',s.hull], ['GEAR TRAVEL',s.gear || 0], ['RAMP TRAVEL',s.ramp || 0],
  ];
  values.forEach(([caption, raw], i) => {
    const v = Math.max(0, Math.min(1, raw));
    const y = H * (.24 + i*.153);
    text(g,caption,38,y,33,'#b6cdd1');
    text(g,`${Math.round(v * 100)}%`,W-38,y,44,INK,'right');
    g.fillStyle = GRID; g.fillRect(40,y+26,W-82,7);
    g.fillStyle = i===0 && v<.22 ? AMBER : INK; g.fillRect(40,y+26,(W-82)*v,7);
  });
}

function comms(g, W, H, s = IDLE) {
  frame(g, W, H, 'COMMS', ['*VHF', 'DEEP', 'DATA', 'XPDR', 'REC', 'MENU']);
  const rand = rng(77);
  [['TRAFFIC', '121.500', GREEN, 4], ['APPROACH', '134.275', INK, 3], ['*COMPANY', '248.900', AMBER, 5], ['BEACON', '406.025', INK, 2], ['GUARD', '243.000', DIM, 0]]
    .forEach(([name, f, col, bars], i) => {
      const y = 100 + i * 62, on = name.startsWith('*');
      if (on) { g.fillStyle = 'rgba(255,180,84,0.13)'; g.fillRect(14, y - 26, W * 0.56, 52); }
      text(g, name.replace('*', ''), 30, y, 21, col, 'left', 700);
      text(g, f, W * 0.40, y, 23, col, 'right', 700);
      for (let b = 0; b < 5; b++) { g.fillStyle = b < bars ? col : GRID; g.fillRect(W * 0.44 + b * 12, y + 10 - b * 5, 8, 6 + b * 5); }
    });
  const x0 = W * 0.62, w = W * 0.34, y0 = 86, h = H - 172;
  g.strokeStyle = DIM; g.lineWidth = 1.5; g.strokeRect(x0, y0, w, h);
  text(g, 'RX  248.900', x0 + 10, y0 + 18, 16, AMBER);
  g.strokeStyle = AMBER; g.lineWidth = 2; g.beginPath();
  for (let i = 0; i <= 90; i++) {
    const x = x0 + 6 + (w - 12) * i / 90, env = Math.sin(i / 90 * Math.PI) * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.21)));
    const y = y0 + h * 0.56 + Math.sin(i * 1.7 + s.time * 9.0) * Math.cos(i * 0.43 - s.time * 4.0) * h * 0.31 * env;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
}

const PAGES = { attitude, radar, nav, systems, comms };
export const DISPLAY_PAGES = Object.keys(PAGES);

/** emissive page for one display, drawn at the screen's own aspect */
export function displayTexture(page, aspect = 1.5) {
  const W = 1024, H = Math.max(256, Math.round(W / aspect / 4) * 4);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const draw = (state) => {
    (PAGES[page] || systems)(g, W, H, state);
    // faint scanlines and a vignette: a panel, not a printout
    g.fillStyle = 'rgba(0,0,0,0.13)';
    for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1.5);
    const v = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.62);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.42)');
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  };
  draw(IDLE);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  /* live pages: Ship redraws one display at a time from flight telemetry */
  texture.userData.redraw = (state) => {
    draw({ ...IDLE, ...state });
    texture.needsUpdate = true;
  };
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}
