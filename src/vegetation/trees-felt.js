// What going through trees does to whoever is there: what they hear of each
// tree, when and from where it happens, and how the blows knock the ship about.
import * as THREE from 'three';
import { gamePrefs } from '../game-prefs.js';
import { rumble } from '../gamepad.js';
import { UPROOT } from './tree-strikes.js';

const SOUND = 343, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// Per kind of event: which sound, how loud beside it, how slow it is played (a
// thick stem is deep), how many metres off it is half as loud, and the least time between two.
const HEARD = {
  hit: (e) => ['impact_wood', 0.25 + 0.5 * e.size, clamp(0.72 - 0.45 * e.size, 0.4, 0.72), 22, 0.06],
  break: (e) => (e.strike.kind === UPROOT ? ['tree_strain', 0.3 + 0.8 * e.size, clamp(1.15 - 0.8 * e.size, 0.6, 1.15), 26, 0.16]
    : ['tree_crack', 0.3 + 1.1 * e.size, clamp(1.25 - 0.85 * e.size, 0.62, 1.25), 38, 0.045]),
  tear: (e) => ['tree_crack', 0.2 + 0.7 * e.size, clamp(1.45 - 0.8 * e.size, 0.8, 1.4), 30, 0.07],
  // tonnes times metres a second
  land: (e) => ['tree_thud', clamp(0.23 * e.size ** 0.3, 0.08, 1), clamp(1.3 - 0.13 * Math.log2(1 + e.size), 0.6, 1.3), 44, 0.08],
  shake: (e) => ['tree_rustle', 0.24 + 0.2 * e.size, 0.86, 26, 0.09],
  brush: (e) => ['tree_rustle', 0.16 + 0.22 * Math.min(2, e.size), clamp(1.15 - 0.12 * e.size, 0.85, 1.15), 18, 0.09],
};
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

export class TreesFelt {
  constructor(audio) {
    this.audio = audio;
    this.since = {};
    // how far the hull is knocked out of its way: right, up, back; and turned: pitch, yaw, roll
    this.off = new Float64Array(6); this.speed = new Float64Array(6);
    this.time = 0; this.ground = 0;
  }

  // Once a frame after the trees were struck. `ear` and `right` (which way the
  // right ear points) are in the frame of the planet.
  update(dt, trees, ear, right, { inside = false, afoot = false } = {}) {
    if (!(dt > 0)) return;
    this.time += dt;
    for (const e of trees.events) {
      // (what the car runs into shakes the car: its own springs see to that)
      if (e.kind === 'hit' && trees.hull && !e.strike.driven) this.blow(e, trees.hull);
      this.hear(e, ear, right, inside);
      if (e.kind === 'land' && afoot) this.ground = Math.max(this.ground, clamp(0.0016 * e.size ** 0.4 * 14 / Math.max(6, _v.set(...e.at).distanceTo(ear)), 0, 0.012));
    }
    // a stem that holds is felt for as long as it is pushed against
    const { held, push } = trees.report, impulse = Math.max(trees.report.impulse, held ? 9 * Math.hypot(...push) / dt : 0);
    if (impulse > 8 && !afoot && this.time > (this.since.pad || 0)) {
      this.since.pad = this.time + 0.09;
      rumble(clamp(0.14 + impulse / 700, 0, 0.9), 70 + clamp(impulse / 4, 0, 130), clamp(0.3 + impulse / 900, 0, 0.8));
    }
    const { off, speed } = this;
    for (let i = 0; i < 6; i++) {
      const w = i < 3 ? 11 : 9.2;
      speed[i] = (speed[i] - w * w * off[i] * dt) / (1 + 2 * 0.3 * w * dt);
      off[i] += speed[i] * dt;
    }
    this.ground *= Math.exp(-dt * 5);
  }

  hear(e, ear, right, inside) {
    const { sfx, ready, paused } = this.audio, heard = HEARD[e.kind];
    if (!heard || !ready || paused || !sfx) return;
    let [name, loud, pitch, reach, gap] = heard(e);
    _v.set(e.at[0], e.at[1], e.at[2]).sub(ear);
    const far = _v.length();
    loud /= 1 + (far / reach) ** 1.6;
    if (loud < 0.015) return;
    const last = this.since[name];
    if (last && this.time < last.until && loud < last.loud * 1.4) return;
    this.since[name] = { until: this.time + gap, loud };
    // the air takes the edge off what is far, the hull off everything
    sfx.play(name, {
      gain: loud * (inside ? 0.6 : 1), pitch: pitch * (0.95 + 0.1 * e.tree.rand), delay: far / SOUND,
      pan: clamp(0.8 * _v.dot(right) / Math.max(4, far), -0.8, 0.8), lowpass: inside ? 1100 : clamp(16000 / (1 + far / 45), 900, 16000),
    });
  }

  // One stem against the hull: what it weighs turns the ship about itself by where it struck.
  blow(e, hull) {
    const { speed } = this, turn = _q.copy(hull.turn).invert();
    const at = _v.set(e.at[0], e.at[1], e.at[2]).sub(hull.at).applyQuaternion(turn), x = clamp(at.x / 18, -1, 1), y = clamp(at.y / 4, -1, 1);
    const v = at.set(e.velocity[0], e.velocity[1], e.velocity[2]).applyQuaternion(turn), fast = v.length() || 1;
    const k = clamp(e.weight * fast / 420, 0.02, 1);
    speed[0] = clamp(speed[0] - 1.6 * k * v.x / fast, -2.6, 2.6); speed[1] = clamp(speed[1] - 1.8 * k * v.y / fast, -2.6, 2.6);
    speed[2] = clamp(speed[2] - 2.6 * k * v.z / fast, -2.6, 2.6);
    const ahead = -v.z / fast;
    speed[3] = clamp(speed[3] - 0.13 * k * (y * ahead + 0.25), -0.2, 0.2);
    speed[4] = clamp(speed[4] - 0.17 * k * x * ahead, -0.2, 0.2);
    speed[5] = clamp(speed[5] + 0.21 * k * x * (0.5 + 0.5 * e.tree.rand), -0.26, 0.26);
  }

  // The hull as those see it who are not in it.
  knock(group) {
    const { off } = this;
    if (Math.abs(off[0]) + Math.abs(off[1]) + Math.abs(off[2]) + 9 * (Math.abs(off[3]) + Math.abs(off[4]) + Math.abs(off[5])) < 1e-4) return;
    group.position.add(_v.set(off[0], off[1], off[2]).applyQuaternion(group.quaternion));
    group.quaternion.multiply(_q.setFromEuler(_e.set(off[3], off[4], off[5]))).normalize();
  }

  // And what is left of it for the eye.
  shake(camera, cockpit) {
    if (!gamePrefs.get().game.cameraShake) return;
    const { off, ground, time } = this, k = cockpit ? 0.8 : 0.22, g = ground * Math.sin(time * 71);
    if (Math.abs(off[3]) + Math.abs(off[4]) + Math.abs(off[5]) + ground < 1e-5) return;
    camera.quaternion.multiply(_q.setFromEuler(_e.set(off[3] * k + g, off[4] * k + 0.6 * ground * Math.sin(time * 57), off[5] * k)));
    if (!cockpit) camera.position.add(_v.set(off[0], off[1], off[2]).multiplyScalar(0.3).applyQuaternion(camera.quaternion));
  }
}
