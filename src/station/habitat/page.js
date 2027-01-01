// The page behind every display and every printed sheet of the living ring: one
// canvas, places in tools/blender/tianque/habitat/habplan.py (PAGE). What is drawn
// here is a stand-in that can stay; the game may draw over any place.
export const SIZE = 2048;
export const PLACES = {
  desk: [0, 0, 1216, 684], car: [1232, 0, 400, 560], shade: [1232, 576, 128, 128], urn: [1376, 576, 224, 128],
  'plate.cabin': [1648, 0, 384, 192], 'plate.next': [1648, 208, 384, 192], 'plate.left': [1648, 416, 384, 192], 'plate.lift': [1648, 624, 384, 96],
  photo: [0, 704, 640, 448], 'paper.a': [656, 736, 420, 594], 'paper.b': [1092, 736, 420, 594], 'paper.c': [1528, 736, 420, 594], notes: [0, 1168, 640, 448],
  parcel: [656, 1346, 384, 256], 'car.a': [1056, 1346, 128, 128], 'car.b': [1200, 1346, 128, 128], spines: [0, 1632, 1024, 256], bath: [1344, 1346, 128, 128],
  'sign.lift': [1056, 1490, 640, 144], 'sign.way': [1712, 1490, 320, 128], 'sign.ahead': [1056, 1650, 400, 128], 'sign.back': [1472, 1650, 400, 128],
  notice: [1056, 1794, 240, 254], 'label.air': [1312, 1794, 320, 96],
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
  zh: {
    ring: '居住环', berths: '泊位层', own: '勘测', next: '轮机', left: '水培', form: '泊位交接单',
    lift: '电梯', liftSmall: 'LIFT', rooms: '居住舱', view: '观景窗', air: '应急空气', airSmall: 'EMERGENCY AIR',
    notice: ['走廊清洗', '周四 02:00–04:00', '请把鞋子和快递', '收进屋里', '居住环 管理处'],
    today: '今天', inbox: '收件箱', unread: '4 封未读', rhea: '瑞亚', below: '港口正下方 · 上午', port: '天阙港', free: '空闲',
    until: (m) => (m >= 60 ? Math.floor(m / 60) + ' 小时 ' + String(m % 60).padStart(2, '0') + ' 分后' : m + ' 分后'), running: '进行中',
    plan: [[540, '踏勘处报到', 'A01 调度台'], [570, 'A01 · HX-2291 交接', '外勤船 · 交接单待签'], [660, '首次出港', '等踏勘处排班']],
    mail: [['踏勘处', '你的踏勘员证已经签发', '07:05', 1], ['港务 A01', 'HX-2291 已加注，交接单见附件', '06:50', 1], ['远岸', '有人回复了你关注的帖子', '06:12', 1], ['居住环管理处', '本周四清洗走廊，请收好门口物品', '昨天', 1], ['踏勘处', '第一天要带什么', '昨天', 0], ['水培 212', '番茄熟了，放在走廊，自取', '周一', 0]],
    weather: ['多云', '17 °C', '西风 6 m/s'], rows: [['舱压', '101.2 kPa'], ['室温', '21.5 °C'], ['A01', 'HX-2291 就位'], ['L1 电梯', '运行正常']],
  },
  en: {
    ring: 'Living ring', berths: 'Berths', own: 'Survey', next: 'Engines', left: 'Greenhouse', form: 'Berth hand-over',
    lift: 'Lift', liftSmall: 'TO THE BERTHS', rooms: 'Cabins', view: 'Lookout', air: 'Emergency air', airSmall: '2 HOODS · WATER MIST',
    notice: ['Corridor cleaning', 'Thu 02:00–04:00', 'Please take shoes', 'and parcels inside', 'Living ring office'],
    today: 'Today', inbox: 'Inbox', unread: '4 unread', rhea: 'Rhea', below: 'Below the port · morning', port: 'Tianque Port', free: 'Free',
    until: (m) => 'in ' + (m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : m + ' min'), running: 'now',
    plan: [[540, 'Report to the survey office', 'Dispatch desk, A01'], [570, 'A01 · HX-2291 hand-over', 'Field ship · form to sign'], [660, 'First departure', 'Waiting for a slot']],
    mail: [['Survey Office', 'Your surveyor licence has been issued', '07:05', 1], ['Port desk A01', 'HX-2291 is fuelled, form attached', '06:50', 1], ['Farshore', 'New replies in a thread you follow', '06:12', 1], ['Ring office', 'Corridor cleaning this Thursday', 'Yesterday', 1], ['Survey Office', 'What to bring on your first day', 'Yesterday', 0], ['Greenhouse 212', 'Ripe tomatoes in the corridor, help yourself', 'Mon', 0]],
    weather: ['Cloudy', '17 °C', 'West 6 m/s'], rows: [['Pressure', '101.2 kPa'], ['Cabin', '21.5 °C'], ['A01', 'HX-2291 ready'], ['Lift L1', 'In service']],
  },
};

const clock = (m) => [m / 60 % 24, m % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
const round = (g, x, y, w, h, r, colour) => { g.fillStyle = colour; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };

/** Rhea as the port's own camera has it: sea, land, weather, and the night coming in from the left. */
let globe = null;
function rhea(size) {
  if (globe?.width === size) return globe;
  const c = globe = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'), image = g.createImageData(size, size), d = image.data, R = size / 2 - 3;
  const hash = (x, y, z) => { const q = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return q - Math.floor(q); }, soft = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
  const noise = (x, y, z) => { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = soft(x - i), v = soft(y - j), w = soft(z - k), n = (a, b, e) => hash(i + a, j + b, k + e); return mix(mix(mix(n(0, 0, 0), n(1, 0, 0), u), mix(n(0, 1, 0), n(1, 1, 0), u), v), mix(mix(n(0, 0, 1), n(1, 0, 1), u), mix(n(0, 1, 1), n(1, 1, 1), u), v), w); };
  const cloudy = (x, y, z, n = 5) => { let s = 0, a = .5; for (let i = 0; i < n; i++) { s += noise(x, y, z) * a; a *= .5; x = x * 2.03 + 11.3; y = y * 2.03 + 7.1; z = z * 2.03 + 3.7; } return s; }, step = (a, b, v) => soft(Math.min(1, Math.max(0, (v - a) / (b - a))));
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + .5 - size / 2) / R, y = (size / 2 - j - .5) / R, rr = x * x + y * y, at = (j * size + i) * 4; if (rr > 1.0) { const e = Math.max(0, 1 - (Math.sqrt(rr) - 1) * R / 3); d[at] = 90; d[at + 1] = 160; d[at + 2] = 230; d[at + 3] = e * 110 * step(-.5, .6, x * .8 + y * .3); continue; }
    const z = Math.sqrt(1 - rr), sun = Math.max(0, x * .62 + y * .28 + z * .73), air = 1 - z, land = step(.49, .54, cloudy(x * 1.7 + 4.2, y * 1.7 + 1.3, z * 1.7 + 8.1)), dry = step(.35, .65, cloudy(x * 5 + 2, y * 5, z * 5 + 1));
    const swirl = cloudy(x * 2.2 + 9, y * 4.1 + 2, z * 2.2), white = step(.47, .68, cloudy(x * 3.3 + swirl * 1.9, y * 5.2 + swirl, z * 3.3 + 5, 6)) * .92, light = Math.pow(sun, .8), glint = Math.pow(Math.max(0, x * .33 + y * .15 + z * .93), 60) * .5 * (1 - land) * (1 - white);
    const put = (sea, green, sand, sky, k) => { const ground = mix(sea, mix(green, sand, dry), land); d[at + k] = Math.min(255, 255 * Math.pow(Math.min(1, (mix(ground, .95, white) * light + sky * air * light * .9 + glint * light)), 1 / 1.9)); };
    put(.012, .060, .22, .16, 0); put(.055, .085, .165, .36, 1); put(.125, .038, .095, .80, 2); d[at + 3] = 255 * Math.min(1, (1 - Math.sqrt(rr)) * R / 1.2);
  }
  g.putImageData(image, 0, 0); return c;
}

/** The desktop he left open last night: the day on the left, letters in the middle, the port and the planet under it on the right. */
function desktop(g, w, h, W, minutes, name) {
  const LINE = 'rgba(214,226,232,.10)', DIM = '#7e8d95', TEXT = '#d9e2e6', SOFT = '#a5b3ba', WARMTH = '#f0a35c';
  fill(g, w, h, '#0c1114');
  // bar
  g.fillStyle = '#11181c'; g.fillRect(0, 0, w, 40); g.fillStyle = LINE; g.fillRect(0, 40, w, 1);
  g.fillStyle = WARMTH; g.fillRect(22, 14, 12, 12); say(g, W.port, 46, 27, 18, TEXT, { font: CJK, weight: 500 }); say(g, name ? '214 · ' + name : '214', w / 2, 27, 18, SOFT, { font: CJK, align: 'center', weight: 400 });
  for (let i = 0; i < 4; i++) { g.fillStyle = i < 3 ? SOFT : 'rgba(165,179,186,.3)'; g.fillRect(w - 118 + i * 7, 26 - i * 4 - 2, 4, i * 4 + 4); } say(g, clock(minutes), w - 22, 28, 20, TEXT, { align: 'right' });
  // dock
  g.fillStyle = '#0f1519'; g.fillRect(0, 41, 66, h); g.fillStyle = LINE; g.fillRect(66, 41, 1, h);
  const icons = [(x, y) => { g.strokeRect(x - 11, y - 9, 22, 19); g.beginPath(); g.moveTo(x - 11, y - 3); g.lineTo(x + 11, y - 3); g.moveTo(x - 5, y - 13); g.lineTo(x - 5, y - 7); g.moveTo(x + 5, y - 13); g.lineTo(x + 5, y - 7); g.stroke(); }, (x, y) => { g.strokeRect(x - 12, y - 8, 24, 17); g.beginPath(); g.moveTo(x - 12, y - 8); g.lineTo(x, y + 2); g.lineTo(x + 12, y - 8); g.stroke(); },
    (x, y) => { g.beginPath(); g.arc(x, y, 11, 0, 7); g.moveTo(x - 11, y); g.lineTo(x + 11, y); g.ellipse(x, y, 5, 11, 0, 0, 7); g.stroke(); }, (x, y) => { g.beginPath(); g.moveTo(x - 10, y + 10); g.lineTo(x - 10, y - 9); g.lineTo(x + 10, y - 9); g.lineTo(x + 10, y + 4); g.lineTo(x - 3, y + 4); g.closePath(); g.stroke(); }, (x, y) => { g.beginPath(); for (let i = 0; i < 3; i++) { g.moveTo(x - 11, y - 7 + i * 7); g.lineTo(x + 11, y - 7 + i * 7); } g.stroke(); }];
  icons.forEach((draw, i) => { const y = 84 + i * 62; if (i === 1) { round(g, 11, y - 22, 44, 44, 4, '#1d282e'); g.fillStyle = WARMTH; g.fillRect(0, y - 22, 3, 44); } g.strokeStyle = i === 1 ? TEXT : DIM; g.lineWidth = 2; draw(33, y); }); g.fillStyle = WARMTH; g.beginPath(); g.arc(50, 132, 5, 0, 7); g.fill();
  // the day
  const x0 = 92; say(g, clock(minutes), x0 - 4, 148, 104, '#eef3f5', { weight: 400 }); say(g, W.ring + ' · R', x0, 182, 20, SOFT, { font: CJK, weight: 400 });
  say(g, W.today, x0, 240, 18, DIM, { font: CJK, weight: 500 }); g.fillStyle = LINE; g.fillRect(x0, 252, 300, 1);
  const next = W.plan.findIndex(([at]) => at > minutes);
  W.plan.forEach(([at, what, where], i) => { const y = 292 + i * 104, on = i === next; if (on) { round(g, x0, y - 28, 300, 92, 4, '#172126'); g.fillStyle = WARMTH; g.fillRect(x0, y - 28, 3, 92); }
    say(g, clock(at), x0 + 16, y, 24, on ? WARMTH : SOFT, { weight: 500 }); say(g, at > minutes ? (on ? W.until(at - minutes) : '') : W.running, x0 + 284, y - 1, 16, on ? WARMTH : DIM, { font: CJK, align: 'right', weight: 400 }); say(g, what, x0 + 16, y + 28, 20, on ? '#f0f4f5' : TEXT, { font: CJK, weight: 500 }); say(g, where, x0 + 16, y + 52, 16, DIM, { font: CJK, weight: 400 }); });
  // letters
  const x1 = 424, w1 = 436; round(g, x1, 62, w1, h - 84, 5, '#131b1f'); say(g, W.inbox, x1 + 22, 98, 22, TEXT, { font: CJK, weight: 500 }); say(g, W.unread, x1 + w1 - 22, 97, 16, WARMTH, { font: CJK, align: 'right', weight: 400 }); g.fillStyle = LINE; g.fillRect(x1, 116, w1, 1);
  W.mail.forEach(([from, what, when, fresh], i) => { const y = 148 + i * 86; if (!i) { g.fillStyle = '#1c272d'; g.fillRect(x1, y - 31, w1, 85); } if (fresh) { g.fillStyle = WARMTH; g.beginPath(); g.arc(x1 + 18, y - 6, 4, 0, 7); g.fill(); } say(g, from, x1 + 34, y, 19, fresh ? '#eef3f5' : SOFT, { font: CJK, weight: fresh ? 600 : 400 }); say(g, when, x1 + w1 - 20, y, 16, DIM, { font: CJK, align: 'right', weight: 400 }); say(g, what, x1 + 34, y + 29, 17, fresh ? '#b9c6cc' : DIM, { font: CJK, weight: 400 }); g.fillStyle = LINE; g.fillRect(x1 + 34, y + 54, w1 - 54, 1); });
  // the planet under the port, and the port
  const x2 = 884, w2 = w - x2 - 24; round(g, x2, 62, w2, 336, 5, '#06090b'); g.save(); g.beginPath(); g.roundRect(x2, 62, w2, 336, 5); g.clip();
  const random = seeded(17); for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(220,232,240,${.1 + random() * .5})`; g.fillRect(x2 + random() * w2, 62 + random() * 250, 1.4, 1.4); } g.drawImage(rhea(230), x2 + w2 - 222, 76); g.restore();
  g.strokeStyle = WARMTH; g.lineWidth = 1.5; g.beginPath(); g.arc(x2 + w2 - 118, 196, 9, 0, 7); g.moveTo(x2 + w2 - 127, 196); g.lineTo(x2 + 40, 196); g.stroke();
  say(g, W.rhea, x2 + 20, 102, 30, '#eef3f5', { font: CJK, weight: 500 }); say(g, W.weather[1], x2 + 20, 184, 26, TEXT); say(g, W.below, x2 + 20, 342, 16, SOFT, { font: CJK, weight: 400 }); say(g, W.weather[0] + ' · ' + W.weather[2], x2 + 20, 372, 19, TEXT, { font: CJK, weight: 400 });
  round(g, x2, 414, w2, h - 436, 5, '#131b1f'); W.rows.forEach(([a, b], i) => { const y = 455 + i * 54; say(g, a, x2 + 20, y, 17, DIM, { font: CJK, weight: 400 }); say(g, b, x2 + w2 - 20, y, 19, i > 1 ? '#8fd6ae' : TEXT, { font: CJK, align: 'right', weight: 400 }); if (i < 3) { g.fillStyle = LINE; g.fillRect(x2 + 20, y + 20, w2 - 40, 1); } });
}

/** Two arrows in a box: what stands for the lift on every board of the ring. */
function liftMark(g, x, y, s, box = '#b8461a', ink = '#f6efe0') {
  round(g, x, y, s, s, s * .08, box); g.fillStyle = ink; for (const [cx, up] of [[.32, 1], [.68, -1]]) { const m = x + s * cx, c = y + s * .5; g.beginPath(); g.moveTo(m - s * .15, c - up * s * .02); g.lineTo(m, c - up * s * .30); g.lineTo(m + s * .15, c - up * s * .02); g.lineTo(m + s * .055, c - up * s * .02); g.lineTo(m + s * .055, c + up * s * .28); g.lineTo(m - s * .055, c + up * s * .28); g.lineTo(m - s * .055, c - up * s * .02); g.fill(); }
}
function arrow(g, x, y, s, angle, colour) { g.save(); g.translate(x, y); g.rotate(angle); g.strokeStyle = colour; g.lineWidth = s * .15; g.lineCap = 'butt'; g.lineJoin = 'miter'; g.beginPath(); g.moveTo(-s * .5, 0); g.lineTo(s * .42, 0); g.moveTo(s * .06, -s * .40); g.lineTo(s * .46, 0); g.lineTo(s * .06, s * .40); g.stroke(); g.restore(); }

function signs(g, W, english) {
  const PALE = '#e9e3d3', INK = '#15191c';
  place(g, 'sign.lift', (g, w, h) => { fill(g, w, h, PALE); liftMark(g, 18, 18, h - 36); say(g, W.lift, 150, english ? 104 : 98, english ? 96 : 80, INK, { font: english ? LATIN : CJK, weight: 600 }); say(g, W.liftSmall, english ? 316 : 330, 96, english ? 26 : 44, '#5a5d5c', { weight: 500, space: english ? 1 : 3 }); say(g, 'L1', w - 24, 104, 96, INK, { align: 'right', weight: 600 }); });
  place(g, 'sign.way', (g, w, h) => { fill(g, w, h, PALE); liftMark(g, 16, 20, h - 40); say(g, W.lift, 120, english ? 84 : 82, english ? 60 : 50, INK, { font: english ? LATIN : CJK, weight: 600 }); arrow(g, w - 50, h / 2, 54, 0, '#b8461a'); });
  place(g, 'sign.ahead', (g, w, h) => { fill(g, w, h, PALE); arrow(g, 52, h / 2, 62, -Math.PI / 2, '#b8461a'); liftMark(g, 104, 22, h - 44); say(g, W.lift, 206, 62, 46, INK, { font: english ? LATIN : CJK, weight: 600 }); say(g, W.view, 207, 103, 27, '#5a5d5c', { font: CJK, weight: 400 }); });
  place(g, 'sign.back', (g, w, h) => { fill(g, w, h, PALE); arrow(g, 52, h / 2, 62, -Math.PI / 2, '#15191c'); say(g, '214 – 216', 104, 66, 54, INK, { weight: 600 }); say(g, W.rooms, 106, 104, 27, '#5a5d5c', { font: CJK, weight: 400 }); });
  place(g, 'label.air', (g, w, h) => { fill(g, w, h, '#1d5a45'); g.strokeStyle = '#eef0e6'; g.lineWidth = 6; g.beginPath(); g.arc(46, 42, 20, 2.6, 6.9); g.lineTo(62, 76); g.lineTo(30, 76); g.closePath(); g.stroke(); say(g, W.air, 92, 48, english ? 28 : 34, '#f1f2e8', { font: CJK, weight: 600 }); say(g, W.airSmall, 93, 78, 20, '#bcd2c4', { weight: 500, space: 1 }); });
  place(g, 'notice', (g, w, h) => { fill(g, w, h, '#efeade'); g.fillStyle = '#b8461a'; g.fillRect(0, 0, w, 14); W.notice.forEach((line, i) => say(g, line, 20, [60, 98, 146, 174, 226][i], [30, 25, 21, 21, 16][i], i === 4 ? '#85857f' : i === 1 ? '#b8461a' : '#2a2d30', { font: CJK, weight: i < 2 ? 600 : 400 })); });
}

/** name: who lives behind the door with 214 on it. */
export function drawPage(g, { floor = 'R', moving = 0, screen = true, photo = null, name = '', english = false, minutes = 462 } = {}) {
  const W = WORDS[english ? 'en' : 'zh'];
  g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
  place(g, 'desk', (g, w, h) => {
    if (screen) desktop(g, w, h, W, minutes % 1440, name); else fill(g, w, h, '#020304');
  });
  signs(g, W, english);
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
