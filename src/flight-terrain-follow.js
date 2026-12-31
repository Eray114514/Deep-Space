// Low-level terrain following for atmospheric flight: the ground bends the
// ship's path, it never takes her way from her. Dived at, it is a pull-out: as
// late as the engines allow, along an arc, and out over the ground with the
// speed she came down with. Flown at, a hillside is climbed along its face. The
// nose is brought round with the path, and the pilot still turns it as he likes.
// Nothing is done before the arc is needed: climbing, hovering and the scripted
// landing are untouched, and the swept 3 m camera clamp in main.js stays as the
// last line of defence that ordinary flight should never reach.
//
// The same keel clearance feeds a low-altitude speed ceiling. Near the ground
// the plants (ferns, flowers, grass, seen from 40 to 120 m) only stream in fast
// enough below roughly 60 to 80 m/s, so close to the ground the air thickens
// and the top speed comes down; by about 100 m above the ground it is gone.

import * as THREE from 'three';
import { clamp, smoothstep } from './noise.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from './halcyon/ship/ships/halcyon.js';

export const TERRAIN_FOLLOW_CONFIG = {
  // --- the path over the ground ----------------------------------------
  // Keel clearance it is bent to keep: base + per (m/s) of ground speed.
  // 1.8 m + 0.035 s → 2.9 m at 30 m/s, 4.3 m at 70 m/s, 4.6 m at 80 m/s.
  keelClearanceBase: 1.8,
  keelClearancePerSpeed: 0.035,
  // How hard she can pull out of a dive or into a climb: her whole speed in
  // this many seconds, and never less than the least (m/s²). The arc is
  // planned with a share of it, which leaves some for what comes over a crest.
  pullTime: 1.6,
  pullLeast: 30,
  pullShare: 0.6,
  pullSpare: 1.7,
  pullEase: 9,                 // 1/s, how fast the pull comes on
  // Look-ahead along the ground track: seconds of travel, never shorter than
  // the minimum distance past the bow.
  lookAheadTime: 2.8,
  lookAheadMin: 70,
  lookAheadSamples: 14,
  // A rise needed sooner than this is treated as needed at this time, so a
  // sample at the bow does not ask for an infinite climb rate.
  minLeadTime: 0.35,
  // The last of the way down is eased out over this time constant.
  settleTime: 0.35,
  // Recovering when already below the held height, and how hard.
  recoverTime: 0.4,
  recoverPull: 90,
  // Up a wall she goes at most this steeply, and at least at this pace.
  steepest: 1.4,               // rad
  climbLeast: 9,
  // Of the way taken off a dive, what a nose straight down still makes good
  // along the ground; one held 45 degrees down or less keeps it all.
  keptLeast: 0.25,
  // Once a rise has passed, the climb the ground lent the ship is taken back:
  // at this rate (1/s), never harder than liftRelease. Nothing else would stop
  // it, because a ship keeps the velocity it has.
  liftReturn: 5,
  liftRelease: 34,
  // Active below this keel clearance, or as high as the arc begins if higher.
  activeBelow: 420,
  // How near the ground counts as low flight, for whoever asks (stats.engage).
  engageFull: 45,
  engageNone: 170,

  // --- pitch assist ----------------------------------------------------
  // The nose is brought up to the path the ground bends, and never pushed
  // down below the pilot's own attitude.
  pitchAllowance: 0.12,        // the nose may sit this far (rad) below the path
  pitchLead: 0.3,              // s it looks ahead along the arc
  pitchMaxAssist: 1.0,         // rad (~57°) of nose-up over level the assist may hold
  pitchGain: 3.2,              // 1/s
  pitchMaxRate: 0.75,          // rad/s
  pitchReturnRate: 0.42,       // rad/s, handing it back
  pitchRateSmoothing: 7,       // 1/s
  playerOverride: 1.2,         // pilot pitch input pays back assist at this ratio
  playerAgainst: 0.3,          // rad/s of nose-down from the pilot at which the assist lets go
  pitchReturnRoom: 2.5,        // m of keel room above the held height before the nose is handed back
  noseRateSmoothing: 12,       // 1/s, filter on the measured nose pitch rate

  // --- low-altitude speed ceiling -------------------------------------
  // At or below capFloorAltitude the ceiling is capFloorSpeed; above it grows
  // as (h / capFloorAltitude)^capExponent and fades to no limit by
  // capReleaseAltitude (keel clearance, metres).
  //   15 m → 70 m/s · 30 m → 126 · 50 m → 195 · 70 m → 260 · ≥100 m → none
  capFloorAltitude: 15,
  capFloorSpeed: 70,
  capExponent: 0.85,
  capReleaseStart: 70,
  capReleaseAltitude: 100,
  // Boost keeps a little surge near the ground (~80 m/s), still inside what
  // the plant streaming can follow.
  capBoostFactor: 1.14,
  // Above the ceiling the air drags the excess off at this rate (1/s), never
  // harder than capMaxDecel, so diving into the band is not a brake slam.
  capDecay: 1.4,
  capMaxDecel: 42,

  // --- open water ------------------------------------------------------
  // A liquid surface is a floor like the ground: at speed the keel rides the
  // same cushion over it. Over water the hull can float, so below
  // floatSpeedLow the held clearance sinks to the waterline (the keel points
  // sit floatKeelDraft under the surface) and by floatSpeedHigh it is back on
  // the cushion: the hull rises out of the water as it gathers way.
  floatKeelDraft: 1.61,
  floatSpeedLow: 4,
  floatSpeedHigh: 16,
  // A ship that has come to rest this close above its waterline settles onto
  // it (and then follows the swell) at up to floatSettleSpeed.
  floatSettleRange: 9,
  floatSettleSpeed: 2.4,
  floatRiseSpeed: 7,
  floatResponse: 4,
  // Afloat and untouched, the nose eases level.
  floatLevelRate: 0.9,
};

const C = TERRAIN_FOLLOW_CONFIG;

// Keel clearance → top speed. Infinity means no limit.
export function lowAltitudeSpeedCeiling(keelClearance, boosting = false) {
  if (!Number.isFinite(keelClearance) || keelClearance >= C.capReleaseAltitude) return Infinity;
  const h = Math.max(keelClearance, C.capFloorAltitude);
  const curve = C.capFloorSpeed * Math.pow(h / C.capFloorAltitude, C.capExponent);
  const release = smoothstep(C.capReleaseStart, C.capReleaseAltitude, keelClearance);
  const cap = release >= 0.999 ? Infinity : curve / (1 - release);
  return boosting ? cap * C.capBoostFactor : cap;
}

// Thrust stops at the ceiling (the boost governor does the same); speed
// carried in from above loses its excess at a bounded rate.
export function speedCeilingDrag(speed, ceiling, dt) {
  if (!Number.isFinite(ceiling) || speed <= ceiling) return speed;
  const decel = Math.min((speed - ceiling) * C.capDecay, C.capMaxDecel);
  return Math.max(ceiling, speed - decel * dt);
}

// Hull keel points in the navigation (camera) frame. Mirror the neutral flight
// formation in effects.js and the fixed cockpit eye relative to the hull.
const KEEL_Y = -2.26;
const HULL_KEEL_Z = [-18, 0, 18];
const CHASE_HULL = new THREE.Vector3(0, -CHASE_MOUNT_Y, -CHASE_MOUNT_Z);
const COCKPIT_HULL = new THREE.Vector3(0, -2.54, 7.42);

const _pos = new THREE.Vector3();
const _up = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _vh = new THREE.Vector3();
const _hdir = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _keelH = [0, 0, 0];
const _keelZ = [0, 0, 0];

// Height of the lowest keel point relative to the camera, along `_up`.
function lowestKeel(qLocal, hull, hullZ) {
  let low = Infinity;
  for (let k = 0; k < HULL_KEEL_Z.length; k++) {
    low = Math.min(low, _pt.set(hull.x, hull.y + KEEL_Y, hullZ + HULL_KEEL_Z[k]).applyQuaternion(qLocal).dot(_up));
  }
  return low;
}

export class TerrainFollow {
  constructor() {
    this.liftW = 0;
    this.lifting = false;
    this.pull = 0;               // m/s², how hard the path is being bent
    this.bent = 0;               // 0..1, eased: whether it is
    this.lentLift = 0;           // of the climb the ship has, what the ground gave it (m/s)
    this.spentSpeed = 0;         // the speed along the track it took for that
    this.lastW = null;
    this.pitchDebt = 0;
    this.pitchRate = 0;
    this.lastNose = null;
    this.noseRate = 0;
    this.speedCeiling = Infinity;
    this.floatW = 0;
    this.floatLiquid = null;
    this.stats = {
      active: false, engage: 0, keelClearance: Infinity, floorDeficit: 0,
      wCmd: 0, liftW: 0, pitchDebt: 0, ceiling: Infinity, braking: 0,
      groundClearance: Infinity, afloat: 0,
    };
  }

  reset() {
    this.liftW = 0;
    this.lifting = false;
    this.pull = 0;               // m/s², how hard the path is being bent
    this.bent = 0;               // 0..1, eased: whether it is
    this.lentLift = 0;           // of the climb the ship has, what the ground gave it (m/s)
    this.spentSpeed = 0;         // the speed along the track it took for that
    this.lastW = null;
    this.pitchDebt = 0;
    this.pitchRate = 0;
    this.lastNose = null;
    this.noseRate = 0;
    this.speedCeiling = Infinity;
    this.floatW = 0;
    this.floatLiquid = null;
    this.stats.active = false;
    this.stats.engage = 0;
    this.stats.keelClearance = Infinity;
    this.stats.groundClearance = Infinity;
    this.stats.afloat = 0;
    this.stats.ceiling = Infinity;
  }

  // Engagement in [0, 1]: how much the crosshair approach convergence should
  // be relieved this frame. Uses last frame's clearance.
  get engage() { return this.stats.engage; }

  /**
   * planet: the flight reference body (not a gas giant)
   * nav: { pos, quat, vel } in universe space
   * cockpit: first-person hull placement instead of the chase formation
   * playerPitchRate: the controller's current pitch rate (rad/s)
   * liquidRadius: radius of the liquid surface under the hull, or null
   * floatable: that liquid carries the hull (water), rather than only stopping it
   * liftCommand: the pilot's vertical thruster command (+ up)
   */
  update(planet, nav, dt, {
    cockpit = false, playerPitchRate = 0, thrustPose = 0,
    liquidRadius = null, floatable = false, liftCommand = 0, thrusting = false,
  } = {}) {
    if (!planet || dt <= 0) { this.reset(); return this.stats; }
    planet.worldPositionToLocal(nav.pos, _pos);
    const r = _pos.length();
    if (!(r > 1)) { this.reset(); return this.stats; }
    _up.copy(_pos).multiplyScalar(1 / r);
    planet.worldOffsetToLocal(nav.vel, _vel);
    _qLocal.copy(planet._invFrame).multiply(nav.quat);
    _fwd.set(0, 0, -1).applyQuaternion(_qLocal);

    // How fast the nose is pitching (pilot and assist alike). The hull sits
    // ahead of the camera, so pitching swings the keel up or down by roughly
    // (distance ahead) × (pitch rate); the cushion has to see that coming.
    const noseAngle = Math.asin(clamp(_fwd.dot(_up), -1, 1));
    const rawNoseRate = this.lastNose === null ? 0 : (noseAngle - this.lastNose) / dt;
    this.lastNose = noseAngle;
    this.noseRate += (rawNoseRate - this.noseRate) * (1 - Math.exp(-dt * C.noseRateSmoothing));

    let w = _vel.dot(_up);
    _vh.copy(_vel).addScaledVector(_up, -w);
    let s = _vh.length();
    const v = Math.hypot(s, w), pull = Math.max(C.pullLeast, v / C.pullTime);
    if (s > 2) _hdir.copy(_vh).multiplyScalar(1 / s);
    else {
      _hdir.copy(_fwd).addScaledVector(_up, -_fwd.dot(_up));
      if (_hdir.lengthSq() < 1e-6) _hdir.set(0, 0, 0);
      else _hdir.normalize();
    }

    // Keel points now: exact clearance under each, plus their along-track
    // offset and drop below the camera for the look-ahead constraints.
    const hull = cockpit ? COCKPIT_HULL : CHASE_HULL;
    // The chase formation moves forward under thrust (effects.js).
    // Account for the full bow in a vertical dive, including that offset.
    const hullZ = hull.z - (cockpit ? 0 : 4.2 * thrustPose);
    const clearance = C.keelClearanceBase + C.keelClearancePerSpeed * s;
    const liquid = Number.isFinite(liquidRadius) ? liquidRadius : -Infinity;
    // 1 at rest on the water, 0 once the hull is up on the cushion.
    const floatK = floatable && liquid > 0
      ? 1 - smoothstep(C.floatSpeedLow, C.floatSpeedHigh, s) : 0;
    const liquidClearance = clearance + (-C.floatKeelDraft - clearance) * floatK;
    const liquidFloor = liquid + liquidClearance;
    let keelClearance = Infinity;
    let groundClearance = Infinity;
    let onLiquid = false;
    let frontH = -Infinity;
    let lowZ = 0;
    let need = -Infinity;        // the least climb rate that keeps her clear
    let floorDeficit = -Infinity;
    for (let k = 0; k < HULL_KEEL_Z.length; k++) {
      _pt.set(hull.x, hull.y + KEEL_Y, hullZ + HULL_KEEL_Z[k]).applyQuaternion(_qLocal);
      const z = _pt.dot(_up);
      const h = _pt.dot(_hdir);
      _keelH[k] = h;
      _keelZ[k] = z;
      frontH = Math.max(frontH, h);
      lowZ = Math.min(lowZ, z);
      _pt.add(_pos);
      _dir.copy(_pt).normalize();
      const ground = planet.surfaceRadius(_dir);
      const keelR = r + z;
      keelClearance = Math.min(keelClearance, keelR - Math.max(ground, liquid));
      groundClearance = Math.min(groundClearance, keelR - ground);
      const floor = Math.max(ground + clearance, liquidFloor);
      const deficit = floor - keelR;
      if (deficit > floorDeficit) onLiquid = liquidFloor >= ground + clearance;
      floorDeficit = Math.max(floorDeficit, deficit);
      // The keel point moves vertically at w + noseRate·h: ask nav for the rest.
      const least = deficit > 0 ? deficit / C.recoverTime
        : -Math.min(Math.sqrt(2 * C.pullShare * pull * -deficit), -deficit / C.settleTime);
      need = Math.max(need, least - this.noseRate * h);
    }

    const activeBelow = Math.max(C.activeBelow, 1.2 * w * w / (2 * C.pullShare * pull) + 60);
    this.stats.keelClearance = keelClearance;
    this.stats.groundClearance = groundClearance;
    // The ceiling exists for what grows on land: it follows the solid ground,
    // so open water is fast and the shallows slow the ship before the shore.
    this.speedCeiling = lowAltitudeSpeedCeiling(groundClearance);
    this.stats.ceiling = this.speedCeiling;
    if (keelClearance > activeBelow) {
      // Clear air: forget any assist without moving the nose.
      this.liftW = w;
      this.lifting = false;
      this.pull = this.bent = this.lentLift = this.spentSpeed = 0;
      this.lastW = null;
      this.pitchDebt = 0;
      this.pitchRate = 0;
      this.floatW = 0;
      this.floatLiquid = null;
      this.stats.active = false;
      this.stats.engage = 0;
      this.stats.afloat = 0;
      return this.stats;
    }

    // At rest on open water the hull is carried by it: it settles onto its
    // waterline and rides the swell. This is buoyancy, not thrust, so it moves
    // the ship directly and the lift servo below is left out of it.
    let floatGap = -floorDeficit;
    const floating = floatK > 0.35 && onLiquid && liftCommand <= 0.05
      && floatGap < C.floatSettleRange;
    let afloat = 0;
    if (floating) {
      // Come down hard on the water, she is caught before the hull goes under.
      const sink = Math.sqrt(2 * 235 * Math.max(0, floatGap));
      if (w < -sink) { _vel.addScaledVector(_up, -sink - w); w = -sink; }
      const weight = smoothstep(0.35, 0.75, floatK);
      // Down on its waterline the hull goes up and down with the swell under
      // it; the settling below only closes what is left of the gap.
      if (this.floatLiquid !== null && Math.abs(floatGap) < 1.5) {
        const heave = clamp(liquid - this.floatLiquid, -0.4, 0.4) * weight;
        _pos.addScaledVector(_up, heave);
        floatGap += heave;
      }
      this.floatLiquid = liquid;
      const wanted = floatGap < 0
        ? Math.min(-floatGap * 3.2, C.floatRiseSpeed)
        : Math.max(-floatGap * 1.7, -C.floatSettleSpeed);
      this.floatW += (wanted - this.floatW) * (1 - Math.exp(-dt * C.floatResponse));
      // Settling never carries the keel through its own waterline, and a
      // rising swell is never more than a forearm ahead of the hull.
      const move = Math.max(this.floatW * dt * weight, floatGap > 0 ? -floatGap : -floatGap - 0.3);
      _pos.addScaledVector(_up, move);
      planet.localPositionToWorld(_pos, nav.pos);
      // Vertical way dies in the water; the pilot's lift key still answers.
      const damp = Math.exp(-dt * 6 * weight);
      _vel.addScaledVector(_up, w * damp - w);
      w *= damp;
      planet.localOffsetToWorld(_vel, nav.vel);
      afloat = weight * (1 - smoothstep(0.15, 1.2, Math.abs(floatGap)));
      const levelK = weight * (1 - smoothstep(1.5, 4, Math.abs(floatGap)));
      if (levelK > 0.2 && !thrusting && Math.abs(playerPitchRate) < 0.02 && Math.abs(noseAngle) > 1e-3) {
        const ease = -noseAngle * (1 - Math.exp(-dt * C.floatLevelRate * levelK));
        _axis.crossVectors(_fwd, _up);
        if (_axis.lengthSq() > 1e-6) {
          _axis.normalize();
          planet.localOffsetToWorld(_axis, _axis).normalize();
          // The hull turns about the camera, well away from the keel: as the
          // nose comes level, carry the hull so its lowest point keeps the
          // depth it had. Levelling then never lifts the bow off the water.
          const lowBefore = lowestKeel(_qLocal, hull, hullZ);
          nav.quat.premultiply(_q.setFromAxisAngle(_axis, ease)).normalize();
          _qLocal.copy(planet._invFrame).multiply(nav.quat);
          _pos.addScaledVector(_up, lowBefore - lowestKeel(_qLocal, hull, hullZ));
          planet.localPositionToWorld(_pos, nav.pos);
          this.lastNose = noseAngle + ease;
        }
      }
      this.liftW = w;
      this.lifting = false;
      this.pull = this.bent = this.lentLift = this.spentSpeed = 0;
      this.lastW = null;
      this.pitchDebt = 0;
      this.pitchRate = 0;
      const st = this.stats;
      st.active = true;
      st.engage = 0;
      st.floorDeficit = floorDeficit;
      st.wCmd = 0;
      st.liftW = w;
      st.pitchDebt = 0;
      st.braking = 0;
      st.afloat = afloat;
      return st;
    }
    this.floatW = 0;
    this.floatLiquid = null;
    this.stats.afloat = 0;

    // The ground ahead of the bow, along the track. She has to be over each
    // rise in time, pulling as hard as the arc is planned with from now on.
    let needSlope = 0;
    if (_hdir.lengthSq() > 0.5) {
      const L = Math.max(C.lookAheadMin, s * C.lookAheadTime);
      const N = C.lookAheadSamples, bend = 0.5 * C.pullShare * pull;
      for (let j = 1; j <= N; j++) {
        const x = L * Math.pow(j / N, 1.4);
        const along = frontH + x;
        _dir.copy(_up).addScaledVector(_hdir, along / r).normalize();
        const ground = planet.surfaceRadius(_dir);
        const deficit = Math.max(ground + clearance, liquidFloor) - lowZ - r;
        const t = Math.max(x / Math.max(s, 1e-3), C.minLeadTime);
        need = Math.max(need, deficit / t - bend * t);
        if (deficit > 0) needSlope = Math.max(needSlope, deficit / Math.max(x, 1));
      }
    }
    const wCmd = need;
    need = Math.min(need, Math.max(C.climbLeast, v * Math.sin(C.steepest)));

    const engage = 1 - smoothstep(C.engageFull, C.engageNone, keelClearance);
    // What the ship has lost of its climb since the last frame, to the air or
    // to its pilot, comes off the loan first; a pilot who climbs keeps it all.
    const lastW = this.lastW ?? w;
    if (liftCommand > 0.05) this.lentLift = this.spentSpeed = 0;
    else if (this.lentLift > 0) {
      const left = clamp(Math.min(this.lentLift - Math.max(0, lastW - w), w), 0, this.lentLift);
      this.spentSpeed *= left / this.lentLift;
      this.lentLift = left;
    }
    this.lifting = need > w + 1e-3;
    let wNew = w, back = 0;      // back: speed along the track that a climb handed back returns
    if (this.lifting) {
      // The air turns the way of the ship after her nose, and so into the
      // ground: that is undone first, and the arc is flown from there.
      const base = Math.max(w, Math.min(lastW, need));
      const most = floorDeficit > 0 ? Math.max(C.recoverPull, C.pullSpare * pull) : C.pullSpare * pull;
      const wanted = Math.min((need - base) / dt, most);
      this.pull = wanted < this.pull ? wanted : this.pull + (wanted - this.pull) * (1 - Math.exp(-dt * C.pullEase));
      wNew = base + this.pull * dt;
      this.lentLift = Math.min(this.lentLift + Math.max(0, wNew - Math.max(0, w)), Math.max(0, wNew));
    } else {
      this.pull = 0;
      if (this.lentLift > 0) {
        // The rise has passed: give the path back, climb for speed, down to
        // what the ground still asks for.
        const take = Math.min(Math.min(this.lentLift, w - need) * (1 - Math.exp(-dt * C.liftReturn)), C.liftRelease * dt);
        wNew = w - take;
        back = this.spentSpeed * take / this.lentLift;
        this.spentSpeed -= back;
        this.lentLift -= take;
        if (this.lentLift < 0.02) this.lentLift = this.spentSpeed = 0;
      }
    }
    if (wNew !== w) {
      // Bend the path and keep the pace: what comes off the way down goes along
      // the ground, and a climb is paid out of what there is along it.
      let along = this.lifting ? Math.sqrt(Math.max(0, v * v - wNew * wNew)) : s + back;
      if (this.lifting && along < s) this.spentSpeed += s - along;
      if (this.lifting && along > s) {
        // where the nose is over the ground, once she has no way on along it
        _dir.copy(_fwd).addScaledVector(_up, -_fwd.dot(_up));
        const flat = _dir.length();
        along = s + (along - s) * clamp(flat * 1.42, C.keptLeast, 1);
        if (flat > 1e-3) _vh.addScaledVector(_dir, Math.max(1, along - s) / flat);
      }
      const now = _vh.length();
      if (now > 1e-3) _vh.multiplyScalar(along / now);
      _vel.copy(_vh).addScaledVector(_up, wNew);
      s = along;
    }
    this.lastW = wNew;
    this.liftW = wNew;
    planet.localOffsetToWorld(_vel, nav.vel);

    // The nose goes round with the path. What it is raised over level is a
    // loan, handed back past the rise; brought up out of a dive it stays up.
    this.bent += ((this.lifting ? 1 : 0) - this.bent) * (1 - Math.exp(-dt * (this.lifting ? 9 : 4)));
    this.pitchDebt = Math.max(0, this.pitchDebt - Math.abs(playerPitchRate) * C.playerOverride * dt);
    let wanted = 0;
    if (this.lifting) {
      const soon = Math.min(Math.max(need, 0), wNew + this.pull * C.pitchLead);
      const path = Math.atan2(soon, Math.max(s, 8)) - C.pitchAllowance;
      // (not against the pilot's own hand, nor going backwards or sideways)
      const against = (1 - clamp(-playerPitchRate / C.playerAgainst, 0, 1)) * smoothstep(0, 0.5, _hdir.dot(_fwd) / Math.max(1e-3, Math.cos(noseAngle)));
      wanted = clamp((Math.min(path, C.pitchMaxAssist) - noseAngle) * C.pitchGain, 0, C.pitchMaxRate) * this.bent * against;
    } else if (this.pitchDebt > 0 && floorDeficit < -C.pitchReturnRoom) {
      wanted = -Math.min(this.pitchDebt * C.pitchGain, C.pitchReturnRate);
    }
    this.pitchRate += (wanted - this.pitchRate) * (1 - Math.exp(-dt * C.pitchRateSmoothing));
    let delta = this.pitchRate * dt;
    if (delta < 0) delta = Math.max(delta, -this.pitchDebt);
    if (Math.abs(delta) > 1e-7) {
      // Rotate about the horizontal axis across the nose so a banked ship
      // still lifts its nose toward the sky.
      _axis.crossVectors(_fwd, _up);
      if (_axis.lengthSq() > 1e-6) {
        _axis.normalize();
        planet.localOffsetToWorld(_axis, _axis).normalize();
        nav.quat.premultiply(_q.setFromAxisAngle(_axis, delta)).normalize();
        this.pitchDebt = delta < 0 ? this.pitchDebt + delta
          : this.pitchDebt + Math.max(0, noseAngle + delta) - Math.max(0, noseAngle);
      }
    }

    const st = this.stats;
    st.active = true;
    st.engage = engage;
    st.floorDeficit = floorDeficit;
    st.wCmd = wCmd;
    st.liftW = wNew;
    st.lentLift = this.lentLift;
    st.pitchDebt = this.pitchDebt;
    st.braking = 0;
    st.pull = this.pull;
    st.needSlope = needSlope;
    return st;
  }
}
