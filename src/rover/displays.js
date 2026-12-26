// ARGALI's five screens. They share one canvas (instruments.py has the same
// layout), redrawn some times a second while somebody sits in front of them.
import * as THREE from 'three';

const SIZE = 1024;
const ATLAS = { cluster: [0, 0, 512, 668], survey: [0, 684, 900, 340], radio: [524, 0, 500, 178], range: [524, 190, 240, 74], volts: [774, 190, 240, 74] };
const FACE = '"Barlow Semi Condensed", "Barlow", "Bahnschrift", "Segoe UI", sans-serif';
const ICE = '#a9e6f2', WHITE = '#eef7f8', AMBER = '#ff9a45';
const ice = (a) => `rgba(169,230,242,${a})`;
const BACK = '#020608';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const CELL = 7, WIDE = 62, TALL = 62;      // the survey: metres a square, and squares: enough to fill the screen whichever way the nose points

export class RoverDisplays {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = SIZE;
    this.g = this.canvas.getContext('2d');
    this.g.fillStyle = BACK;
    this.g.fillRect(0, 0, SIZE, SIZE);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.anisotropy = 8;
    this.wait = 0;
    this.turn = 0;
    this.map = { row: 0, centre: [0, 0], ready: false, image: null, back: null };
    this.track = [];
  }

  panel(name, draw) {
    const { g } = this, [x, y, w, h] = ATLAS[name];
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    g.fillStyle = BACK;
    g.fillRect(0, 0, w, h);
    draw(g, w, h);
    g.restore();
  }

  text(s, x, y, px, colour = ICE, align = 'left', weight = 500) {
    const { g } = this;
    g.font = `${weight} ${px}px ${FACE}`;
    g.fillStyle = colour;
    g.textAlign = align;
    g.textBaseline = 'alphabetic';
    g.fillText(s, x, y);
  }

  /**
   * s: speed m/s, top, gear, grade and roll in degrees, heading in degrees,
   * wheels [{ q, load, slip }] with load as a share of its rest, charge %, power kW, temp °C,
   * ship { bearing (from the nose), distance } | null, radio (the set of src/radio.js while it is on),  at { x, z }, ground(x, z) for the survey.
   */
  update(dt, s) {
    this.wait -= dt;
    this.scan(s);
    if (this.wait > 0) return false;
    this.wait = .08;
    this.cluster(s);
    this.turn++;
    if (this.turn % 3 === 0) this.survey(s);
    // (music moves its bars at every look, a carrier does not)
    if (s.radio) this.music(s.radio); else if (this.turn % 6 === 1) this.radio(s);
    if (this.turn % 6 === 1) this.small(s);
    this.texture.needsUpdate = true;
    return true;
  }

  cluster(s) {
    this.panel('cluster', (g, w) => {
      const kmh = Math.round(Math.abs(s.speed) * 3.6);
      this.text('SUSP', 26, 44, 31, WHITE);
      this.text(s.mode, 118, 44, 28, ice(.66));
      this.text(s.clock, w - 26, 44, 31, ice(.85), 'right');
      g.fillStyle = ice(.28); g.fillRect(26, 58, w - 52, 1.5);
      this.text(String(kmh), w / 2 + 12, 196, 148, WHITE, 'center', 600);
      this.text('KM/H', w - 30, 196, 32, ice(.7), 'right');
      ['P', 'R', 'N', 'D'].forEach((k, i) => this.text(k, 34, 104 + i * 36, 34, k === s.gear ? AMBER : ice(.34), 'left', k === s.gear ? 700 : 500));
      // the way it is pointing, over a line that is level
      const cx = w / 2, cy = 268;
      g.save();
      g.beginPath(); g.rect(120, 222, w - 240, 92); g.clip();
      g.translate(cx, cy); g.rotate(-s.roll * Math.PI / 180); g.translate(0, s.grade * 1.6);
      g.strokeStyle = ice(.8); g.lineWidth = 2;
      g.beginPath(); g.moveTo(-124, 0); g.lineTo(-34, 0); g.moveTo(34, 0); g.lineTo(124, 0); g.stroke();
      for (const d of [-30, -20, -10, 10, 20, 30]) { g.strokeStyle = ice(.3); g.beginPath(); g.moveTo(-26, -d * 1.6); g.lineTo(26, -d * 1.6); g.stroke(); }
      g.restore();
      g.strokeStyle = AMBER; g.lineWidth = 3.5;
      g.beginPath(); g.moveTo(cx - 26, cy); g.lineTo(cx - 9, cy); g.lineTo(cx, cy + 8); g.lineTo(cx + 9, cy); g.lineTo(cx + 26, cy); g.stroke();
      const signed = (v) => (v < 0 ? '−' : '+') + Math.abs(Math.round(v)) + '°';
      this.text('GRADE', 30, 250, 27, ice(.62)); this.text(signed(s.grade), 30, 304, 50, Math.abs(s.grade) > 38 ? AMBER : WHITE);
      this.text('ROLL', w - 30, 250, 27, ice(.62), 'right'); this.text(signed(s.roll), w - 30, 304, 50, Math.abs(s.roll) > 30 ? AMBER : WHITE, 'right');
      g.fillStyle = ice(.28); g.fillRect(26, 326, w - 52, 1.5);
      // six wheels from above, each with its strut's travel and what it carries
      const top = 356, step = [0, 138, 206];
      g.strokeStyle = ice(.42); g.lineWidth = 2;
      g.beginPath(); g.moveTo(cx - 34, top - 14); g.lineTo(cx + 34, top - 14); g.lineTo(cx + 52, top + 34); g.lineTo(cx + 52, top + 246); g.lineTo(cx - 52, top + 246); g.lineTo(cx - 52, top + 34); g.closePath(); g.stroke();
      s.wheels.forEach((wheel, i) => {
        const side = i % 2 ? 1 : -1, y = top + 24 + step[i >> 1], x = cx + side * 88;
        g.save(); g.translate(x, y); g.rotate(wheel.angle);
        g.fillStyle = wheel.contact ? (wheel.slip > .45 ? AMBER : ICE) : ice(.16);
        g.globalAlpha = wheel.contact ? .35 + .5 * clamp(wheel.load, 0, 1.3) / 1.3 : 1;
        g.beginPath(); g.roundRect(-13, -29, 26, 58, 5); g.fill();
        g.globalAlpha = 1; g.strokeStyle = ice(.7); g.lineWidth = 1.5; g.stroke();
        g.restore();
        const bx = cx + side * 134;
        g.fillStyle = ice(.18); g.fillRect(bx - 3, y - 29, 6, 58);
        g.fillStyle = Math.abs(wheel.q) > .15 ? AMBER : WHITE; g.fillRect(bx - 9, y - clamp(wheel.q / .27, -1, 1) * 27 - 2.5, 18, 5);
        this.text(`${wheel.q >= 0 ? '+' : '−'}${String(Math.round(Math.abs(wheel.q) * 100)).padStart(2, '0')}`, bx + side * 22, y + 13, 36, wheel.contact ? ICE : ice(.4), side > 0 ? 'left' : 'right', 500);
      });
      const y = 642;
      this.text(s.afloat ? 'AFLOAT' : s.slip > .5 ? 'TRACTION' : s.hand ? 'HOLD' : 'DRIVE 6 × 6', cx, y, 25, s.slip > .5 || s.afloat ? AMBER : ice(.8), 'center', 600);
    });
  }

  /** A few rows a frame of the ground round about. */
  scan(s) {
    const { map } = this;
    if (!s.ground) return;
    const [cx, cz] = map.centre;
    if (!map.ready || Math.hypot(s.at.x - cx, s.at.z - cz) > CELL * 5) {
      if (!map.next) { map.next = [Math.round(s.at.x / CELL) * CELL, Math.round(s.at.z / CELL) * CELL]; map.row = 0; map.fresh = new Float32Array(WIDE * TALL); map.drawn = -1; }
      for (let k = 0; k < 2 && map.row < TALL; k++, map.row++) {
        for (let i = 0; i < WIDE; i++) map.fresh[map.row * WIDE + i] = s.ground(map.next[0] + (i - WIDE / 2) * CELL, map.next[1] + (map.row - TALL / 2) * CELL);
      }
      if (map.row >= TALL && this.contours()) { [map.image, map.back] = [map.back, map.image]; map.centre = map.next; map.step = map.level; map.next = null; map.ready = true; }
    }
    const last = this.track[this.track.length - 1];
    if (!last || Math.hypot(last[0] - s.at.x, last[1] - s.at.z) > 5) { this.track.push([s.at.x, s.at.z]); if (this.track.length > 160) this.track.shift(); }
  }

  /** The patch the vehicle stands in was laid anew: everything told in it moves along. */
  rebase(move) {
    this.track = this.track.map(([x, z]) => move(x, z));
    this.map.ready = false; this.map.next = null; this.map.row = 0;
  }

  /** Draws the ground that was read, some rows a frame; true when all of it is there. */
  contours() {
    const { map } = this, h = map.fresh, W = WIDE * 12, H = TALL * 12;
    map.back ??= Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = map.back.getContext('2d');
    if (map.drawn < 0) {
      map.low = Infinity; map.high = -Infinity;
      for (const v of h) { map.low = Math.min(map.low, v); map.high = Math.max(map.high, v); }
      // as close as shows the lie of the land in the part the screen has room for, and no closer than can be drawn
      let low = Infinity, high = -Infinity;
      for (let j = TALL / 2 - 11; j < TALL / 2 + 11; j++) for (let i = WIDE / 2 - 11; i < WIDE / 2 + 11; i++) { const v = h[j * WIDE + i]; low = Math.min(low, v); high = Math.max(high, v); }
      map.level = [.5, 1, 2, 5, 10, 20, 50].find((k) => (high - low) / k < 9 && (map.high - map.low) / k < 40) ?? 100;
      map.drawn = 0;
      g.fillStyle = BACK; g.fillRect(0, 0, W, H);
      return false;
    }
    const { low, high, level: step } = map, from = map.drawn, to = Math.min(TALL - 1, from + 8);
    for (let j = from; j < to; j++) for (let i = 0; i < WIDE - 1; i++) {
      const a = h[j * WIDE + i], b = h[j * WIDE + i + 1], c = h[(j + 1) * WIDE + i], shade = clamp(((b - a) + (c - a)) / CELL * .9 + .16, 0, 1);
      g.fillStyle = `rgba(84,130,142,${(.05 + .30 * shade + .16 * (a - low) / Math.max(high - low, 4)).toFixed(3)})`;
      g.fillRect(i * 12, j * 12, 12, 12);
    }
    for (let level = Math.ceil(low / step); level <= high / step; level++) {
      const v = level * step;
      g.strokeStyle = level % 5 ? ice(.30) : ice(.66); g.lineWidth = level % 5 ? 1.2 : 2;
      g.beginPath();
      for (let j = from; j < to; j++) for (let i = 0; i < WIDE - 1; i++) {
        const k = j * WIDE + i, over = h[k] >= v;
        if (over === h[k + 1] >= v && over === h[k + WIDE] >= v && over === h[k + WIDE + 1] >= v) continue;
        const q = [h[j * WIDE + i], h[j * WIDE + i + 1], h[(j + 1) * WIDE + i + 1], h[(j + 1) * WIDE + i]], at = [];
        for (let e = 0; e < 4; e++) {
          const a = q[e], b = q[(e + 1) % 4];
          if ((a < v) === (b < v)) continue;
          const t = (v - a) / (b - a), P = [[0, 0], [1, 0], [1, 1], [0, 1]], [x0, y0] = P[e], [x1, y1] = P[(e + 1) % 4];
          at.push([(i + x0 + (x1 - x0) * t) * 12, (j + y0 + (y1 - y0) * t) * 12]);
        }
        for (let k = 0; k + 1 < at.length; k += 2) { g.moveTo(...at[k]); g.lineTo(...at[k + 1]); }
      }
      g.stroke();
    }
    map.drawn = to;
    return to >= TALL - 1;
  }

  survey(s) {
    this.panel('survey', (g, w, h) => {
      const { map } = this, k = 2.6, cx = w * .5, cy = h * .60;
      if (map.ready) {
        // nose up
        g.save(); g.translate(cx, cy); g.rotate(-s.heading * Math.PI / 180);
        g.scale(k * CELL / 12, k * CELL / 12);
        g.drawImage(map.image, (map.centre[0] - s.at.x - WIDE / 2 * CELL) * 12 / CELL, (map.centre[1] - s.at.z - TALL / 2 * CELL) * 12 / CELL);
        g.restore();
        g.save(); g.translate(cx, cy); g.rotate(-s.heading * Math.PI / 180);
        g.strokeStyle = 'rgba(255,154,69,.75)'; g.lineWidth = 2.5; g.setLineDash([7, 5]);
        g.beginPath(); this.track.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo']((x - s.at.x) * k, (z - s.at.z) * k)); g.lineTo(0, 0); g.stroke();
        g.restore();
      }
      g.strokeStyle = ice(.22); g.lineWidth = 1.2;
      for (const r of [25, 50, 100]) { g.beginPath(); g.arc(cx, cy, r * k, 0, Math.PI * 2); g.stroke(); this.text(String(r), cx + 6, cy - r * k + 24, 23, ice(.6)); }
      g.fillStyle = AMBER; g.beginPath(); g.moveTo(cx, cy - 15); g.lineTo(cx + 10, cy + 12); g.lineTo(cx, cy + 6); g.lineTo(cx - 10, cy + 12); g.fill();
      if (s.ship) {
        const a = s.ship.bearing, far = Math.min(s.ship.distance * k, 1e4), ex = cx + Math.sin(a) * far, ey = cy - Math.cos(a) * far, x = clamp(ex, 210, w - 30), y = clamp(ey, 66, h - 30);
        g.strokeStyle = WHITE; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 9, y); g.lineTo(x, y + 9); g.lineTo(x - 9, y); g.closePath(); g.stroke();
        this.text('HALCYON', x, y - 16, 24, WHITE, 'center');
      }
      // the compass along the top, and what is known beside it
      g.fillStyle = 'rgba(2,6,8,.86)'; g.fillRect(0, 0, w, 42); g.fillRect(0, 42, 190, h - 42);
      g.fillStyle = ice(.28); g.fillRect(0, 42, w, 1.5); g.fillRect(190, 42, 1.5, h);
      g.save(); g.beginPath(); g.rect(190, 0, w - 190, 42); g.clip();
      const mid = 190 + (w - 190) / 2;
      for (let d = -90; d <= 90; d += 5) {
        const deg = Math.round(s.heading / 5) * 5 + d, x = mid + (deg - s.heading) * 6.4, name = ((deg % 360) + 360) % 360;
        g.fillStyle = ice(name % 15 ? .28 : .6); g.fillRect(x, 0, 1.6, name % 15 ? 7 : 11);
        if (name % 30 === 0) this.text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[name] ?? String(name / 10).padStart(2, '0'), x, 34, 24, name % 90 ? ice(.75) : WHITE, 'center');
      }
      g.restore();
      g.fillStyle = AMBER; g.beginPath(); g.moveTo(mid - 6, 42); g.lineTo(mid + 6, 42); g.lineTo(mid, 34); g.fill();
      this.text('SURVEY', 16, 31, 28, WHITE);
      const rows = [['HDG', String(Math.round(s.heading) % 360).padStart(3, '0') + '°'], ['ELEV', `${Math.round(s.elevation)} m`], ['AIR', s.air], ['TEMP', `${Math.round(s.temp)} °C`], ['SHIP', s.ship ? (s.ship.distance < 995 ? `${Math.round(s.ship.distance)} m` : `${(s.ship.distance / 1000).toFixed(1)} km`) : '—']];
      rows.forEach(([a, b], i) => { this.text(a, 16, 88 + i * 49, 23, ice(.62)); this.text(b, 180, 89 + i * 49, 31, WHITE, 'right'); });
      this.text(`CONTOUR ${map.step ?? 5} m`, w - 18, h - 14, 23, ice(.65), 'right');
    });
  }

  radio(s) {
    this.panel('radio', (g, w, h) => {
      this.text('CH 2', 22, 44, 34, AMBER, 'left', 600);
      this.text(s.link ? 'SHIP LINK' : 'NO CARRIER', 104, 44, 34, WHITE);
      this.text('421.875', 22, 118, 66, WHITE, 'left', 600);
      this.text('MHz', 262, 118, 32, ice(.65));
      for (let i = 0; i < 6; i++) { g.fillStyle = i < s.link * 6 ? ICE : ice(.16); g.fillRect(w - 118 + i * 16, 112 - 10 - i * 9, 10, 16 + i * 9); }
      g.fillStyle = ice(.25); g.fillRect(22, h - 40, w - 44, 1.5);
      this.text('INTERCOM  OPEN', 22, h - 8, 28, ice(.75)); this.text('SQ 3', w - 22, h - 8, 28, ice(.75), 'right');
    });
  }

  /** The same screen while the radio plays. */
  music(set) {
    this.panel('radio', (g, w, h) => {
      const track = set.getTrack(), playing = set.isAudible() && !set.muted, bars = set.getSpectrum(14), long = set.getDuration(), title = track?.title ?? '';
      this.text('FM', 22, 44, 34, AMBER, 'left', 600);
      this.text(track?.freq ?? '--.-', 74, 44, 40, WHITE, 'left', 600);
      this.text('MHz', 166, 44, 26, ice(.65));
      this.text(set.muted ? 'MUTE' : playing ? 'STEREO' : 'PAUSED', w - 22, 42, 25, playing ? ICE : AMBER, 'right');
      // a name too long for the glass runs through it
      g.save(); g.beginPath(); g.rect(22, 54, w - 44, 46); g.clip();
      g.font = `600 40px ${FACE}`;
      const wide = g.measureText(title).width, room = w - 44;
      if (wide <= room) this.text(title, 22, 91, 40, WHITE, 'left', 600);
      else {
        const loop = wide + 70, at = this.run = track.id === this.runs ? ((this.run ?? 0) + 5) % loop : 0;
        this.runs = track.id;
        for (const x of [22 - at, 22 - at + loop]) this.text(title, x, 91, 40, WHITE, 'left', 600);
      }
      g.restore();
      const each = (w - 44) / bars.length;
      bars.forEach((b, i) => { const tall = 3 + 42 * b; g.fillStyle = b > .05 ? ICE : ice(.25); g.fillRect(22 + i * each, 156 - tall, each - 6, tall); });
      g.fillStyle = ice(.22); g.fillRect(22, h - 10, w - 44, 4);
      g.fillStyle = AMBER; g.fillRect(22, h - 10, (w - 44) * (long > 0 ? clamp(set.getCurrentTime() / long, 0, 1) : 0), 4);
    });
  }

  small(s) {
    this.panel('range', (g, w, h) => { this.text(String(Math.round(s.charge * 7.6)), w - 84, h - 16, 58, WHITE, 'right'); this.text('km', w - 74, h - 16, 40, ice(.75)); });
    this.panel('volts', (g, w, h) => { this.text(String(Math.round(784 + s.charge * .32 - s.power * .11)), w - 84, h - 16, 58, WHITE, 'right'); this.text('V', w - 74, h - 16, 40, ice(.75)); });
  }

  dispose() { this.texture.dispose(); }
}
