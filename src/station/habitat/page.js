// The page behind every display and every printed sheet of the living ring: one
// canvas, places in tools/blender/tianque/habitat/habplan.py (PAGE). What is drawn
// here is a stand-in that can stay; the game may draw over any place.
export const SIZE = 2048;
export const PLACES = {
  desk: [0, 0, 1216, 684], car: [1232, 0, 400, 560], shade: [1232, 576, 128, 128], urn: [1376, 576, 224, 128],
  'plate.cabin': [1648, 0, 384, 192], 'plate.next': [1648, 208, 384, 192], 'plate.left': [1648, 416, 384, 192], 'plate.lift': [1648, 624, 384, 96],
  photo: [0, 704, 640, 448], 'paper.a': [656, 736, 420, 594], 'paper.b': [1092, 736, 420, 594], 'paper.c': [1528, 736, 420, 594], notes: [0, 1168, 640, 448],
  parcel: [656, 1346, 384, 256], 'car.a': [1056, 1346, 128, 128], 'car.b': [1200, 1346, 128, 128], spines: [0, 1632, 1024, 256], bath: [1344, 1346, 128, 128],
};
const LATIN = '"Barlow Semi Condensed", "Segoe UI", sans-serif', CJK = '"Noto Sans SC", "Microsoft YaHei", sans-serif';

/** Draw in one place with the origin at its corner. */
export function place(g, name, draw) {
  const [x, y, w, h] = PLACES[name];
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); draw(g, w, h); g.restore();
}
const fill = (g, w, h, colour) => { g.fillStyle = colour; g.fillRect(0, 0, w, h); };
const say = (g, text, x, y, size, colour, { font = LATIN, weight = 500, align = 'left', space = 0 } = {}) => {
  g.font = `${weight} ${size}px ${font}`; g.fillStyle = colour; g.textAlign = align; g.textBaseline = 'alphabetic'; g.letterSpacing = space + 'px'; g.fillText(text, x, y); g.letterSpacing = '0px';
};
const seeded = (s) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;

function plate(g, w, h, number, name, mark) {
  fill(g, w, h, '#0b0d0f');
  say(g, number, 26, 118, 104, '#dfe6ea', { weight: 500 });
  say(g, name, 28, 160, 27, '#9aa6ad', { font: CJK, weight: 400 });
  g.fillStyle = mark; g.beginPath(); g.arc(w - 40, 40, 9, 0, 7); g.fill();
}

/** Handwriting: loose words on a line, for sheets nobody is meant to read. */
function scrawl(g, random, x, y, long, size, colour) {
  g.strokeStyle = colour; g.lineWidth = size * .085; g.lineCap = g.lineJoin = 'round'; g.beginPath();
  for (const end = x + long; x < end;) {
    const word = size * (1.2 + random() * 3.2); let at = x; g.moveTo(at, y);
    while (at < x + word) { const tall = random() > .74 ? 1 : .42, low = random() > .88 ? .4 : 0, step = size * (.2 + random() * .16); g.quadraticCurveTo(at + step * .3, y - size * tall * (.7 + random() * .4), at + step * .6, y - size * .16 * random()); g.quadraticCurveTo(at + step * .8, y + size * (low + .05), at + step, y - size * .12); at += step; }
    x += word + size * .5;
  }
  g.stroke();
}

const WORDS = {
  zh: { duty: '居住环 · 当值 08:30', rows: ['舱压', '室温', '泊位'], ring: '居住环', berths: '泊位层', own: '勘测', next: '轮机', left: '水培', form: '泊位交接单' },
  en: { duty: 'Habitat ring · on duty 08:30', rows: ['Pressure', 'Cabin', 'Berth'], ring: 'Habitat ring', berths: 'Berths', own: 'Survey', next: 'Engines', left: 'Greenhouse', form: 'Berth hand-over' },
};

/** name: who lives behind the door with 214 on it. */
export function drawPage(g, { floor = 'R', moving = 0, screen = true, photo = null, name = '', english = false, minutes = 462 } = {}) {
  const W = WORDS[english ? 'en' : 'zh'];
  g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
  place(g, 'desk', (g, w, h) => {
    fill(g, w, h, screen ? '#0a1014' : '#020304'); if (!screen) return;
    const glow = g.createRadialGradient(w * .74, h * 1.5, h * .4, w * .74, h * 1.5, h * 1.42); glow.addColorStop(0, '#27506a'); glow.addColorStop(.72, '#16303f'); glow.addColorStop(.965, '#3f7f9c'); glow.addColorStop(1, '#0a1014'); g.fillStyle = glow; g.fillRect(0, 0, w, h);
    say(g, [minutes / 60 % 24, minutes % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':'), 64, 170, 132, '#e6eef2', { weight: 400 }); say(g, minutes % 1440 < 510 ? W.duty : W.ring, 70, 222, 30, '#9fb4bf', { font: CJK, weight: 400 });
    g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(70, 262, 330, 1.5);
    for (const [i, [a, b]] of [[W.rows[0], '101.2 kPa'], [W.rows[1], '21.5 °C'], [W.rows[2], 'A01']].entries()) { say(g, a, 70, 316 + i * 48, 26, '#7f949f', { font: CJK, weight: 400 }); say(g, b, 400, 316 + i * 48, 28, '#d6e0e5', { align: 'right' }); }
  });
  place(g, 'car', (g, w, h) => {
    fill(g, w, h, '#05080a'); say(g, floor, w / 2, 210, 190, '#e4edf1', { align: 'center', weight: 500 }); say(g, floor === 'R' ? W.ring : W.berths, w / 2, 262, 34, '#8fa4ae', { font: CJK, align: 'center', weight: 400 });
    g.strokeStyle = 'rgba(150,190,210,.35)'; g.lineWidth = 3; g.beginPath(); g.moveTo(w / 2, 320); g.lineTo(w / 2, 510); g.stroke();
    const y = 320 + 190 * moving; g.fillStyle = '#7fd4ff'; g.beginPath(); g.arc(w / 2, y, 9, 0, 7); g.fill(); g.fillStyle = '#5d717b'; for (const q of [320, 510]) { g.beginPath(); g.arc(w / 2, q, 5, 0, 7); g.fill(); }
  });
  place(g, 'shade', (g, w, h) => { fill(g, w, h, '#07090a'); g.strokeStyle = '#b9cdd6'; g.lineWidth = 6; g.strokeRect(34, 30, 60, 68); g.fillStyle = '#b9cdd6'; for (const y of [42, 54, 66]) g.fillRect(40, y, 48, 5); });
  place(g, 'bath', (g, w, h) => { fill(g, w, h, '#07090a'); g.fillStyle = '#a9bac2'; g.beginPath(); g.moveTo(64, 26); g.quadraticCurveTo(98, 72, 88, 88); g.arc(64, 82, 25, .3, Math.PI - .3); g.quadraticCurveTo(30, 72, 64, 26); g.fill(); });
  place(g, 'urn', (g, w, h) => { fill(g, w, h, '#050708'); say(g, '94', 30, 88, 82, '#ffd9a8', { weight: 500 }); say(g, '°C', 112, 60, 30, '#b99a72'); g.strokeStyle = '#ffb765'; g.lineWidth = 5; g.beginPath(); g.arc(178, 64, 26, -1.6, 2.6); g.stroke(); });
  for (const [name, up] of [['car.a', false], ['car.b', true]]) place(g, name, (g, w, h) => { fill(g, w, h, '#0a0c0e'); say(g, up ? 'R' : 'A01', w / 2, 82, up ? 66 : 50, '#dfe8ec', { align: 'center' }); });
  place(g, 'plate.cabin', (g, w, h) => plate(g, w, h, '214', name ? `${W.own} · ${name}` : W.own, '#59d98a'));
  place(g, 'plate.next', (g, w, h) => plate(g, w, h, '216', W.next, '#e0a24a'));
  place(g, 'plate.left', (g, w, h) => plate(g, w, h, '212', W.left, '#59d98a'));
  place(g, 'plate.lift', (g, w, h) => { fill(g, w, h, '#0b0d0f'); say(g, 'L1', 22, 70, 60, '#dfe6ea'); say(g, W.ring, 104, 66, 32, '#9aa6ad', { font: CJK, weight: 400 }); });
  place(g, 'photo', (g, w, h) => {
    fill(g, w, h, '#d9d2c0'); if (photo) g.drawImage(photo, 22, 22, w - 44, h - 74); else { g.fillStyle = '#7f8c86'; g.fillRect(22, 22, w - 44, h - 74); }
    // years on a sunny wall: the darks have gone brown and the lights yellow
    g.globalCompositeOperation = 'lighten'; g.fillStyle = '#3a2c22'; g.fillRect(22, 22, w - 44, h - 74); g.globalCompositeOperation = 'multiply'; g.fillStyle = '#f1dfbd'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
    scrawl(g, seeded(91), 40, h - 20, 210, 22, 'rgba(46,52,92,.72)');
  });
  const sheet = (name, seed, kind) => place(g, name, (g, w, h) => {
    const random = seeded(seed); fill(g, w, h, '#ece7da');
    if (kind === 'form') { say(g, W.form, 40, 66, 26, '#3d3f42', { font: CJK, weight: 500 }); g.strokeStyle = 'rgba(70,74,80,.55)'; g.lineWidth = 1.4; for (let y = 96; y < h - 90; y += 38) { g.beginPath(); g.moveTo(40, y); g.lineTo(w - 40, y); g.stroke(); if (y < h - 230) scrawl(g, random, 160, y + 28, 90 + 120 * random(), 13, 'rgba(38,44,84,.85)'); } g.beginPath(); g.moveTo(148, 96); g.lineTo(148, h - 100); g.stroke(); }
    if (kind === 'chart') { g.strokeStyle = 'rgba(120,96,70,.75)'; g.lineWidth = 1.2; for (let k = 0; k < 17; k++) { g.beginPath(); for (let a = 0; a <= 6.4; a += .06) { const r = 22 + k * 15 + 14 * Math.sin(a * 2 + 1) + 9 * Math.sin(a * 3 + k * .16) + 5 * Math.sin(a * 7 + k * .3), x = w * .54 + r * Math.cos(a) * .95, y = h * .44 + r * Math.sin(a) * 1.1; if (a) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); } g.strokeStyle = 'rgba(170,40,30,.9)'; g.lineWidth = 3; g.beginPath(); g.arc(w * .62, h * .40, 19, 0, 7); g.stroke(); scrawl(g, random, w * .60, h * .35, 92, 15, 'rgba(38,44,84,.9)'); g.strokeStyle = 'rgba(70,74,80,.25)'; for (let x = 0; x < w; x += 70) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.moveTo(0, x); g.lineTo(w, x); g.stroke(); } }
    if (kind === 'list') for (let y = 74; y < h * .62; y += 36) { g.strokeStyle = '#3f4246'; g.lineWidth = 2; g.strokeRect(40, y - 14, 15, 15); if (random() > .4) { g.beginPath(); g.moveTo(42, y - 8); g.lineTo(47, y); g.lineTo(60, y - 20); g.stroke(); } scrawl(g, random, 74, y, 110 + 130 * random(), 16, 'rgba(38,44,84,.88)'); }
  });
  sheet('paper.a', 7, 'form'); sheet('paper.b', 23, 'chart'); sheet('paper.c', 41, 'list');
  place(g, 'notes', (g, w, h) => { const random = seeded(5); fill(g, w, h, '#e9e2d0'); g.strokeStyle = 'rgba(110,130,150,.28)'; g.lineWidth = 1.2; for (let y = 34; y < h; y += 25) { g.beginPath(); g.moveTo(14, y); g.lineTo(w - 14, y); g.stroke(); } for (let y = 59; y < h - 60; y += 25) for (const x of [34, w / 2 + 26]) if (!(x > w / 2 && y > 220)) scrawl(g, random, x, y - 3, 150 + 90 * random(), 14, 'rgba(34,40,72,.86)'); g.strokeStyle = 'rgba(34,40,72,.8)'; g.lineWidth = 2; g.beginPath(); g.arc(w * .74, h * .74, 58, 0, 7); g.moveTo(w * .62, h * .80); g.lineTo(w * .88, h * .62); g.stroke(); });
  place(g, 'parcel', (g, w, h) => { fill(g, w, h, '#ded8c8'); const random = seeded(63); g.fillStyle = '#2b2d30'; for (let x = 26; x < 210;) { const b = 2 + Math.floor(random() * 3) * 2; g.fillRect(x, 24, b, 70); x += b + 3 + random() * 6; } say(g, '216', w - 30, 92, 74, '#2b2d30', { align: 'right' }); g.fillRect(24, 116, w - 48, 2.5); scrawl(g, random, 30, 168, 230, 22, 'rgba(38,44,84,.9)'); scrawl(g, random, 30, 214, 160, 22, 'rgba(38,44,84,.9)'); });
  place(g, 'spines', (g, w, h) => { const c = ['#4d2b1c', '#26343a', '#5d5640', '#7a3a1e', '#2d2f33', '#6d6a60', '#33402f', '#8a7a55']; for (let i = 0; i < 8; i++) { g.fillStyle = c[i]; g.fillRect(i * 128, 0, 128, h); g.fillStyle = 'rgba(235,220,190,.62)'; g.fillRect(i * 128 + 22, 44, 84, 3); g.fillRect(i * 128 + 22, h - 48, 84, 3); g.fillRect(i * 128 + 54, 62 + (i % 3) * 8, 20, 78); } });
}
