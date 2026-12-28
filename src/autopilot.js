import { Matrix4, Quaternion, Vector3 } from 'three';

// Physics always uses the pilot's eye, even when the camera is down in the hold.
export function copyFlightPose(to, from) {
  to.pos.copy(from.pos);
  to.quat.copy(from.quat);
  to.vel.copy(from.vel);
}

export function followBody(pose, body, previous, displacement, previousFrame, encounter, rotation) {
  displacement.copy(body.posUniv).sub(previous);
  pose.pos.add(displacement);
  if (!previousFrame) return null;
  const low = pose.pos.distanceTo(body.posUniv) - body.R < Math.max(body.atmoHeight * 1.5, body.R * 1.05);
  if (!low && !encounter) return null;
  rotation.copy(body.frameOrientation).multiply(previousFrame.invert());
  pose.pos.sub(body.posUniv).applyQuaternion(rotation).add(body.posUniv);
  pose.quat.premultiply(rotation);
  pose.vel.applyQuaternion(rotation);
  return rotation;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const slide = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const turnRate = Math.PI / 60;

export function cruiseSpeed(height) {
  return 45 + 35 * slide(60, 300, height) + 80 * slide(300, 2000, height)
    + 140 * slide(2000, 10000, height);
}

// Distance along the track to a sphere, a finite belt, or the station's
// clearance field. The latter preserves the gaps between arms of a port.
const delta = new Vector3(), probe = new Vector3();
function distanceAlong(pos, axis, obstacle, reach, margin = 600) {
  const { centre, radius, normal, clearance } = obstacle;
  delta.subVectors(centre, pos);
  if (delta.lengthSq() > (reach + radius + 2000) ** 2) return Infinity;
  const along = delta.dot(axis);
  if (!normal && !clearance) {
    if (along <= 0) return Infinity;
    const chord = radius ** 2 - (delta.lengthSq() - along * along);
    return chord < 0 ? Infinity : Math.max(0, along - Math.sqrt(chord));
  }
  // Sphere trace the gap to the ring (including a coplanar approach)
  // or to the nearest structure. Keep the port's own exact sweep as backup.
  let distance = Math.max(0, delta.length() - radius - margin - 400);
  for (let i = 0; i < 160 && distance <= reach; i++) {
    probe.copy(pos).addScaledVector(axis, distance);
    let gap;
    if (normal) {
      probe.sub(centre);
      const y = probe.dot(normal);
      const r = Math.sqrt(Math.max(0, probe.lengthSq() - y * y));
      gap = Math.hypot(Math.max(0, Math.abs(y) - obstacle.thickness),
        Math.max(0, obstacle.inner - r, r - radius));
    } else {
      gap = clearance(probe);
      if (!Number.isFinite(gap)) gap = 2000;
    }
    if (gap <= margin + (clearance ? 1 : 20)) return distance;
    distance += Math.max(20, (gap - margin) * .9);
  }
  return Infinity;
}

// Store terrain by distance along the great circle. A sample is retired
// behind the stern and replaced at the far end, even as the planet spins.
class Profile {
  constructor(spacing, start, end) {
    this.spacing = spacing;
    this.start = start;
    this.end = end;
    this.samples = [];
    this.next = start;
  }

  scan(pilot, ground, horizon, radius, speed, rising) {
    const { spacing, samples } = this;
    const start = pilot.travel + this.start;
    const end = pilot.travel + Math.min(horizon, this.end);
    while (samples.length && samples[0].at < start - spacing - 15) samples.shift();
    this.next = Math.max(this.next, start - spacing);
    while (this.next <= end + spacing) {
      // Fill the distant part over successive ticks. Never defer a sample
      // needed for emergency braking when taking over at high speed.
      if (pilot.samplesLeft <= 0 && this.next - pilot.travel > pilot.immediate) {
        pilot.scanTime = 0;
        break;
      }
      pilot.samplesLeft--;
      const angle = (this.next - pilot.travel) / radius;
      probe.copy(pilot.up).multiplyScalar(Math.cos(angle)).addScaledVector(pilot.forward, Math.sin(angle));
      const surface = ground(probe);
      const minimum = surface <= pilot.body.seaRadius ? 14 : pilot.canopy;
      samples.push({ at: this.next, floor: surface, minimum });
      this.next += spacing;
    }
    for (const sample of samples) {
      const d = sample.at - pilot.travel;
      if (d > horizon) break;
      // Do not chase short ripples. Start rising before the slope and
      // let the ground fall away gently on the far side.
      const clearance = Math.max(pilot.clearance, sample.minimum + 6);
      const rise = sample.floor + clearance - radius;
      pilot.target = Math.max(pilot.target, sample.floor + clearance
        - Math.max(0, d - speed * 4) * 6 / Math.max(30, speed));
      const room = d - 24 - spacing * .5;
      if (room <= 0 || rise <= 0) continue;
      // Keep room for a normal stop. An inherited overspeed can leave
      // less runway than that, especially coming straight out of a dive.
      const floor = sample.floor + Math.min(sample.minimum + 18, clearance);
      const runway = Math.max(0, room - speed * .32);
      const climbTime = (floor - radius) / 10 + 2;
      if (floor > radius && room < speed * climbTime) {
        const crossing = room / climbTime;
        const brake = Math.sqrt(15 * Math.max(0, runway - speed));
        pilot.limit = Math.min(pilot.limit, Math.max(crossing, brake));
        const needed = (speed ** 2 - crossing ** 2) / (2 * Math.max(1, runway));
        if (!rising && (speed > 110 || pilot.emergency) && needed > 11.6 && floor > radius + 10) {
          pilot.emergency = true;
          pilot.brake = Math.max(pilot.brake, needed * 1.08);
          pilot.limit = Math.min(pilot.limit, crossing);
          pilot.safe = Math.min(pilot.safe, Math.sqrt(crossing ** 2 + 116 * runway));
        }
      }
    }
  }
}

export class Autopilot {
  constructor() {
    this.up = new Vector3();
    this.forward = new Vector3();
    this.right = new Vector3();
    this.axis = new Vector3();
    this.attitude = new Quaternion();
    this.basis = new Matrix4();
    this.reset();
  }

  reset() {
    this.body = null;
    this.mode = '';
    this.emergency = this.stopping = this.rampRequested = false;
    this.stopRate = this.recovery = 0;
    this.elapsed = this.travel = this.drive = this.lift = 0;
    this.scanTime = this.obstacleTime = 0;
    this.profiles = [];
  }

  engage(helm, environment) {
    this.reset();
    this.entry = helm.vel.length();
    this.stopping = this.entry < 12 && !environment.field;
    this.select(helm, environment);
  }

  requestRamp() {
    this.stopping = this.rampRequested = true;
  }

  rampReady(helm, fieldSpeed) {
    return this.rampRequested && this.mode === 'hover' && !fieldSpeed && helm.vel.lengthSq() < .0025
      && (!this.near || helm.quat.angleTo(this.attitude) < .003);
  }

  rotate(dq) {
    this.forward.applyQuaternion(dq);
    this.up.applyQuaternion(dq);
  }

  select(helm, { body, altitude, ground, canopy = 0, field }) {
    const same = body === this.body;
    const radius = body ? this.up.subVectors(helm.pos, body.posUniv).length() : Infinity;
    if (body) this.up.normalize();
    const near = !!body && radius < body.R * (same && this.mode === 'orbit' ? 10 : 9);
    const air = body?.airHeight || 0;
    const ceiling = air || (body?.gas ? 0 : 20000);
    const low = near && (air ? radius - body.R : altitude) < ceiling * (same && this.mode === 'cruise' ? 1.12 : 1);
    const speed = helm.vel.length();
    const slope = near ? helm.vel.dot(this.up) / Math.max(speed, .001) : 0;
    const impact = near && slope < 0 && radius * Math.sqrt(Math.max(0, 1 - slope * slope)) < body.R + ceiling;
    const orbit = near && (impact || Math.abs(slope) < .32 || (same && this.mode === 'orbit'));
    if (!field && this.entry < 12) this.stopping = true;
    const mode = this.stopping ? 'hover' : field ? 'coast' : low ? 'cruise' : orbit ? 'orbit' : 'coast';
    if (mode === this.mode && same && near === this.near) return;
    this.mode = mode;
    this.body = body;
    this.near = near;
    this.travel = this.scanTime = 0;
    this.profiles = [];
    if (!near || mode === 'coast') return;

    this.forward.copy(helm.vel).projectOnPlane(this.up);
    if (this.forward.lengthSq() < 1e-8) {
      this.forward.set(0, 0, -1).applyQuaternion(helm.quat).projectOnPlane(this.up);
      if (this.forward.lengthSq() < 1e-8) {
        this.forward.set(0, 1, 0).applyQuaternion(helm.quat).projectOnPlane(this.up);
      }
    }
    this.forward.normalize();
    this.target = radius;
    this.minimum = 8;
    this.clearance = 0;
    this.limit = Infinity;
    if (mode === 'cruise' && !body.gas) {
      this.canopy = Math.max(14, canopy + 9);
      this.clearance = Math.max(60, radius - ground(this.up));
      this.profiles = [new Profile(12, 0, 480), new Profile(52, 480, 3000), new Profile(230, 3000, Infinity)];
    }
  }

  // Bounded substeps keep a delayed frame on the same braking curve.
  update(helm, env, dt) {
    const count = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < count; i++) this.step(helm, env, dt / count);
    return this;
  }

  step(helm, env, dt) {
    const { pos, vel, quat } = helm;
    this.elapsed += dt;
    this.select(helm, env);
    const speed = vel.length();
    const ease = slide(0, .85, this.elapsed);
    if ((this.obstacleTime -= dt) <= 0 && speed > .01 && env.obstacles?.length) {
      this.obstacleTime = .2;
      this.axis.copy(vel).normalize();
      const reach = 4000 + speed * 2 + speed * speed / 16;
      for (const obstacle of env.obstacles) {
        // On a glancing pass the 600 m and 1.5 km contours can be many
        // kilometres apart along the track. Find the stopping contour
        // first, then confirm that the course actually enters the inner one.
        const station = !!obstacle.clearance;
        const room = station ? distanceAlong(pos, this.axis, obstacle, reach, 1560)
          : distanceAlong(pos, this.axis, obstacle, reach) - 960;
        if (room > 240 + speed * 1.6 + speed * speed / 17) continue;
        if (station && !Number.isFinite(distanceAlong(pos, this.axis, obstacle, reach + 2 * obstacle.radius))) continue;
        this.stopping = true;
        this.stopRate = clamp(speed * speed / (2 * Math.max(1, room)), 10, 69);
        this.select(helm, env);
        break;
      }
    }

    const level = this.near && this.mode !== 'coast';
    const radial = level ? this.up.dot(vel) : 0;
    const along = level ? Math.sqrt(Math.max(0, speed * speed - radial * radial)) : speed;
    const radius = level ? pos.distanceTo(this.body.posUniv) : Infinity;
    const cruising = this.mode === 'cruise';
    const ground = level && !this.body.gas ? radius - env.altitude : -Infinity;
    const terrain = cruising && !this.body.gas;
    if (terrain && (this.scanTime -= dt) <= 0) {
      this.scanTime = .18;
      this.canopy = Math.max(14, (env.canopy || 0) + 9);
      this.minimum = ground <= this.body.seaRadius ? 14 : this.canopy;
      this.target = ground + Math.max(this.clearance, this.minimum + 6);
      this.limit = this.safe = Infinity;
      this.brake = 0;
      const horizon = Math.max(1800, along * 45, along * along / 16 + along * 2);
      this.samplesLeft = Math.max(2, Math.ceil(dt * 95));
      this.immediate = along > 300 ? along * along / 100 + along * 2 : 0;
      for (const profile of this.profiles) profile.scan(this, env.ground, horizon, radius, along, radial > 12);
    }

    let targetSpeed = this.stopping ? 0 : Math.min(this.entry, 1500);
    if (cruising) targetSpeed = Math.min(this.limit, Math.max(30, Math.min(this.entry, cruiseSpeed(this.clearance || env.altitude))));
    if (this.mode === 'orbit') targetSpeed = Math.max(150, targetSpeed);
    // Capture the circular radius where the inbound radial motion dies.
    // Flying back to the original radius could take an entire orbit.
    if (this.mode === 'orbit') this.target = radius;
    const target = level ? Math.max(this.target, ground + this.minimum) : 0;
    const vertical = level ? clamp((target - radius) * .25, -12, 12) : 0;
    // A dive can start outside the recoverable envelope. Use up to 70 m/s²
    // before resorting to the last safe descent speed above the keel.
    const room = radius - ground - (terrain ? Math.min(this.clearance, this.minimum + 10) : 8);
    const pull = radial < -12 ? radial * radial / (2 * Math.max(1, room - 5)) : 0;
    if (Math.abs(radial) > 12) {
      this.recovery = Math.max(this.recovery, pull * 1.32, radial > 0 ? radial * .22 : 0);
    } else this.recovery = 0;
    const urgent = Math.max(this.recovery, this.stopRate, terrain ? this.brake : 0);
    const authority = clamp(Math.max(11 * ease, urgent > 11 ? urgent : 0), 0, 69);
    const lift = clamp((vertical - radial) * 1.6, -authority, authority);
    const power = Math.sqrt(Math.max(0, authority ** 2 - lift ** 2));
    const accel = clamp((targetSpeed - along) * 1.45, -power, power);
    let next = Math.max(0, along + accel * dt);
    // If even full braking cannot clear the obstacle, contain the inherited
    // overspeed here, before the swept collision guard has to move the hull.
    if (terrain) next = Math.min(next, Math.max(targetSpeed, this.safe));
    let climb = radial + lift * dt;
    if (this.stopping && next < .01) next = 0;
    if (level && climb < 0 && Number.isFinite(room)) {
      climb = Math.max(climb, -Math.sqrt(140 * Math.max(0, room - Math.abs(climb) * dt)));
    }
    const distance = (along + next) * dt * .5;
    this.drive += ((next > 0 && this.mode !== 'coast' ? .09 + .12 * slide(0, 300, next) : 0) + clamp(accel / 35, -.6, .6) - this.drive) * (1 - Math.exp(-3 * dt));
    this.lift += ((level && this.mode !== 'orbit' ? .12 + .52 * (1 - slide(0, 65, next)) + .3 * clamp(lift / 11, -1, 1) : 0) - this.lift) * (1 - Math.exp(-3 * dt));

    if (!level) {
      if (speed > 0) pos.addScaledVector(vel, distance / speed);
      vel.setLength(next);
      return;
    }
    // Parallel transport along a great circle. Only the horizon moves,
    // never the chosen course. A stopped ship still has a heading.
    this.travel += distance;
    const angle = distance / radius;
    const c = Math.cos(angle), s = Math.sin(angle);
    const axis = this.axis.copy(this.up);
    this.up.multiplyScalar(c).addScaledVector(this.forward, s).normalize();
    this.forward.multiplyScalar(c).addScaledVector(axis, -s).normalize();
    const height = Math.max(Math.min(radius, ground + 6), radius + (radial + climb) * dt * .5);
    if (height !== radius || distance > 0) pos.copy(this.body.posUniv).addScaledVector(this.up, height);
    vel.copy(this.forward).multiplyScalar(next).addScaledVector(this.up, climb);
    this.right.crossVectors(this.forward, this.up);
    this.basis.makeBasis(this.right, this.up, this.axis.copy(this.forward).negate());
    this.attitude.setFromRotationMatrix(this.basis);
    const error = quat.angleTo(this.attitude);
    quat.rotateTowards(this.attitude, Math.min(turnRate * ease, .8 * error) * dt);
  }
}
