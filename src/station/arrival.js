import * as THREE from 'three';

const { lerp, smootherstep } = THREE.MathUtils;
const vertical = new THREE.Vector3(0, 1, 0);
const forward = new THREE.Vector3(0, 0, 1);
const pitch = new THREE.Vector3(1, 0, 0);

// Title lighting belongs to this establishing shot only. The saved clock
// takes over behind the closed lock before the first warehouse frame.
const orbitTime = 3.35;
const approachTime = 5.65;
export const TITLE_HOURS = 2.67;

export class StationArrival {
  constructor(port, cover, reduced) {
    this.port = port;
    this.cover = cover;
    this.reduced = reduced;
    this.idle = 0;
    this.time = 0;
    this.pending = 0;
    // Prime the close gate's instancing, shadow and material variants under
    // the opaque boot screen. The orbital view alone never draws them.
    this.shot = reduced ? 'orbit' : 'gate';
    this.started = false;
    this.ready = false;
    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.frame = new THREE.Matrix4();
    this.turn = new THREE.Quaternion();
    // The shot is composed in axes aligned with the berth: its portal lies
    // at `gate`, looking out along +Z, whatever its bearing on the station.
    const { position: gate, quaternion } = port.gatePose(port.bay.id);
    this.gate = gate.clone().applyQuaternion(quaternion.clone().invert());
    this.bearing = quaternion.clone();
    this.axes = new THREE.Quaternion();
  }

  // Hold-to-skip: close the cover quickly, then cut to the airlock.
  skip() {
    if (this.started && (this.shot === 'orbit' || this.shot === 'gate') && this.skipping == null) this.skipping = 0;
  }

  get skippable() {
    return this.started && this.skipping == null && (this.shot === 'orbit' || this.shot === 'gate');
  }

  start() {
    this.port.primeApproach?.();
    this.shot = 'orbit';
    this.started = true;
    this.time = this.pending = 0;
  }

  get travelTime() {
    return this.started ? this.time + (this.shot === 'gate' ? orbitTime : 0) : 0;
  }

  // Match the projected centre of the station to the space between the
  // menu and the dossier. Portrait puts the station above the menu.
  pose(nav, aspect) {
    const { port, position, target, turn, gate } = this;
    let roll = 0, yaw = 0, tilt = 0;
    const axes = this.axes.copy(port.group.quaternion).multiply(this.bearing);
    const portrait = 1 - smootherstep(aspect, .92, 1.24);
    // One continuous track around the east rim. Orbit the *gate* while
    // pulling the look target from the hub to the portal. A logarithmic
    // dolly can span 128 km to 112 m without a metre-scale velocity spike.
    const t = !this.started ? (this.shot === 'gate' ? approachTime : 0)
      : this.reduced ? 0 : this.travelTime;
    const sway = this.reduced ? 0 : Math.sin(this.idle * .094);
    const fit = 1 + portrait * .72 + .10 * (1 - smootherstep(aspect, 1.33, 1.6));
    const x = (58600 + sway * 2400) * fit - gate.x;
    const y = 54300 * fit - gate.y;
    const z = -58300 * fit - gate.z;
    const u = Math.min(1, t / approachTime);
    const ease = u**4 * (5 - 4*u);
    const distance = Math.exp(lerp(Math.log(Math.hypot(x,y,z)),Math.log(112*(1+portrait*.65)),ease));
    const bearing = lerp(Math.atan2(x,z),.086,smootherstep(t,0,4.95));
    const elevation = lerp(Math.atan2(y,Math.hypot(x,z)),.063,smootherstep(t,.44,5.25));
    const planar = distance * Math.cos(elevation);
    position.set(gate.x+planar*Math.sin(bearing),gate.y+distance*Math.sin(elevation),gate.z+planar*Math.cos(bearing));
    const track = smootherstep(t,1.14,3.67);
    target.set(lerp(0,gate.x,track),lerp(-1800,gate.y+3,track),lerp(0,gate.z+24,track));
    roll = (-.735 - sway*.024) * (1-smootherstep(t,0,3.86));
    const centre = 1-smootherstep(t,0,2.38);
    yaw = Math.atan(.109*Math.min(aspect,2.5))*(1-portrait)*centre;
    tilt = -lerp(.045,.222,portrait)*centre;
    nav.quat.setFromRotationMatrix(this.frame.lookAt(position, target, vertical));
    nav.quat.multiply(turn.setFromAxisAngle(forward, roll))
      .multiply(turn.setFromAxisAngle(vertical, yaw))
      .multiply(turn.setFromAxisAngle(pitch, tilt)).premultiply(axes);
    nav.pos.copy(position).applyQuaternion(axes).add(port.posUniv);
    nav.vel.setScalar(0);
  }

  releaseFrame() {
    this.cover.width = this.cover.height = 1;
    this.cover.style.opacity = '0';
  }

  // Accumulate time across RAFs skipped by the GPU frame pacer. Only
  // advance after a real world submission. This also guarantees a
  // fully covered cut if the browser throttles RAF or compiles a pipeline.
  tick(dt) {
    this.pending = Math.min(.1, this.pending + dt);
  }

  present(dt) {
    this.pending = 0;
    if (!this.started) {
      if (this.ready && this.shot === 'gate') this.cut('orbit');
      this.idle += dt;
      return;
    }
    this.time += dt;
    if (this.skipping != null) {
      this.skipping += dt;
      this.cover.style.opacity = Math.max(Number(this.cover.style.opacity) || 0, smootherstep(this.skipping, 0, .3));
      if (this.skipping >= .32) { this.skipping = null; this.cut('threshold'); }
      return;
    }
    if (this.shot === 'orbit') {
      if (this.reduced) {
        this.cover.style.opacity = smootherstep(this.time, 0, .35);
        if (this.time >= .35) this.cut('threshold');
      } else if (this.time >= orbitTime) {
        this.shot = 'gate';
        this.time -= orbitTime;
      }
    } else if (this.shot === 'gate') {
      const remaining = approachTime - orbitTime - this.time;
      this.cover.style.opacity = 1 - smootherstep(remaining,0,.39);
      if (remaining <= 0) this.cut('threshold');
    } else if (this.shot === 'stores') {
      this.cover.style.opacity = 1 - smootherstep(this.time, .045, this.reduced ? .46 : .74);
      if (this.time >= (this.reduced ? .48 : 1.38)) this.cut('done');
    }
  }

  cut(shot) {
    this.shot = shot;
    this.time = 0;
  }

  enter(crew) {
    this.eye = crew.eye.clone();
    this.pitch = crew.pitch;
    this.cut('stores');
  }

  settle(crew) {
    const t = this.reduced || this.shot === 'done' ? 1 : Math.min(1, this.time / 1.38);
    const drift = (1 - t) ** 3;
    crew.eye.copy(this.eye);
    crew.eye.z -= 3.45 * drift;
    crew.eye.x -= .36 * drift;
    crew.pitch = this.pitch + .118 * drift;
    crew.walk(0, {});
  }
}
