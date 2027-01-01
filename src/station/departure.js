import * as THREE from 'three';
import { DRIVE } from '../flight-drive.js';
import { PACE } from '../locomotion.js';
import { rampWalkHalfWidth } from '../ship-view.js';
import { GEAR_GROUND_Y } from '../ship-landing.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../halcyon/ship/ships/halcyon.js';
import { berthUniforms } from '../halcyon/ship/exterior-light.js';
import { t } from '../i18n/index.js';
import { localName } from '../i18n/names.js';

const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const { clamp, smootherstep } = THREE.MathUtils;
const ahead = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);
const euler = new THREE.Euler(0,0,0,'YXZ');
const pose = new THREE.Vector3();
const stride = new THREE.Vector2();
const wash = new THREE.Color();
const rotation = new THREE.Quaternion();
const orbit = new THREE.Quaternion();
const frame = new THREE.Quaternion();
const top = new THREE.Vector3(0,1,0);
const deckGravity = 9.81;
const jumpSpeed = Math.sqrt(2 * deckGravity * .9);
export const hoverTime = 8.6;
const trim = new THREE.Quaternion();
const lean = new THREE.Euler();
// Attitude it takes to push a hull along at `a` m/s2 (as the planet landing does).
const tilt = (a) => Math.atan(a / (3.2 * 9.81));
// --- The hull on a station deck: what the lift jets carry, how far the struts
// give, and the small corrections of a forty-metre ship held up by gas.
export const SAG = 0.28;          // m the legs hang longer once the deck lets go
export const NOSE_UP = 0.02;      // rad: the mains meet the deck first
const MAIN_Z = 9.7;               // main shoes aft of the hull origin (GEAR_PADS)
const STEP = 1 / 120;

const smoother = (a, b, x) => smootherstep(x, a, b);

/** Slow wander of a hull on its jets, about one: [pitch, roll]. */
export function wander(t) {
  return [
    0.6 * Math.sin(1.7 * t + 0.4) + 0.3 * Math.sin(3.1 * t + 2.0) + 0.1 * Math.sin(7.3 * t),
    0.6 * Math.sin(1.3 * t + 2.2) + 0.3 * Math.sin(2.6 * t + 0.3) + 0.1 * Math.sin(6.1 * t + 1.0),
  ];
}

const tracks = new Map();
/**
 * From a hover `height` metres over the resting place down onto the deck: quick,
 * then at a walking pace, and the weight handed to the legs.
 */
export function landingTrack(height) {
  let track = tracks.get(height);
  if (track) return track;
  const y = [], speed = [];
  let h = height, v = 0, t = 0;
  while (h > SAG) {
    const want = Math.min(3.8, 0.42 + 0.62 * (h - SAG));
    v += clamp(want - v, -2.4 * STEP, 1.5 * STEP);
    h -= v * STEP; t += STEP;
    y.push(h); speed.push(v);
  }
  const touchdown = t, impact = v;
  let x = SAG, w = -v;
  for (let s = 0; s < 2.4; s += STEP) {
    // the jets let go within a second; the legs take what they drop
    const carried = SAG * (1 - smooth(0.02, 0.42, s));
    w += (81 * (carried - x) - 5.4 * w) * STEP;
    x += w * STEP; t += STEP;
    y.push(x); speed.push(-w);
  }
  // rest exactly on the deck
  for (let i = 0, n = 90; i < n; i++) y[y.length - n + i] *= 1 - smoother(0, n - 1, i);
  track = { y: Float32Array.from(y), touchdown, impact, duration: (y.length - 1) * STEP };
  tracks.set(height, track);
  return track;
}

/**
 * The hull `s` seconds into the descent (negative: still backing in).
 * Returns height over rest, strut travel (positive: shorter), attitude and lift.
 */
export function landingPose(height, s, out) {
  const track = landingTrack(height);
  const i = clamp(s / STEP, 0, track.y.length - 1), a = Math.floor(i), b = Math.min(a + 1, track.y.length - 1);
  const h = s <= 0 ? height : track.y[a] + (track.y[b] - track.y[a]) * (i - a);
  const since = s - track.touchdown;
  const air = 1 - smooth(-1.6, -0.1, since);
  const [wp, wr] = wander(s);
  // nose down onto its leg a moment after the mains, with one small nod
  const up = NOSE_UP * (1 - smoother(0.12, 0.75, since)) - (since > 0.75 ? 0.005 * Math.exp(-(since - 0.75) * 5) * Math.sin((since - 0.75) * 11) : 0);
  const pitch = up * smooth(-1.5, 0.2, since + track.touchdown) + 0.006 * wp * air;
  out.y = h + (since < 0.75 ? MAIN_Z * Math.max(0, up) * smooth(-0.6, 0, since) : 0);
  const strut = -clamp(h, -0.14, SAG);
  out.nose = since < 0 ? -SAG : -SAG + (strut + SAG) * smooth(0.1, 0.75, since);
  out.main = since < 0 ? -SAG : strut;
  out.pitch = pitch;
  out.roll = 0.008 * wr * air;
  out.sway = 0.14 * wr * air;
  // spool, a last check before the deck, then off
  out.lift = smooth(-1.6, -0.2, s) * (0.92 + 0.28 * Math.exp(-((since + 0.55) ** 2) / 0.18)) * (1 - smooth(0.02, 0.45, since));
  out.touched = since >= 0;
  return out;
}

export const UNSTICK = 4.9;
/** The same hull leaving, `t` seconds after the launch order, for the lane `height` metres up. */
export function liftoffPose(height, t, hover, out) {
  const light = smoother(4.0, UNSTICK, t);
  const rise = smoother(UNSTICK - 0.1, hover, t);
  const air = smooth(UNSTICK, UNSTICK + 0.5, t) * (1 - smooth(hover - 1.1, hover, t));
  const [wp, wr] = wander(t * 1.2);
  out.y = SAG * light + (height - SAG) * rise;
  out.main = out.nose = -SAG * light;
  // the nose comes free first, then the pilot levels it
  const free = t - UNSTICK;
  out.pitch = (free > 0 ? 0.017 * Math.exp(-free * 1.5) * Math.sin(Math.min(free * 2.4, Math.PI)) : 0) + 0.007 * wp * air;
  out.roll = 0.009 * wr * air;
  out.sway = 0.1 * wr * air;
  out.lift = smooth(3.5, UNSTICK, t) * (1.15 - 0.25 * smooth(UNSTICK + 0.3, UNSTICK + 1.6, t)) * (1 - smooth(hover - 0.2, hover + 1.4, t));
  return out;
}

function warning(t) {
  const cycle=t%1.38;
  return smootherstep(cycle,.02,.22)*(1-smootherstep(cycle,.51,.88));
}
const approach = new THREE.Vector3();
const nose = new THREE.Vector3();
const inverse = new THREE.Quaternion();
// Floodlights of the A01 deck, for a berth that does not describe its own.
// The key stands for the two rows of great luminaires over the pad, the fill
// for the lit wall across the room.
const floodlights = { key: [-19,58,-9,10,1,.975,.94], fill: [52,19,-34,3.6,.88,.94,1], ambient: [.90,.95,1,1.1] };

// A berth frame is fixed in its station. Resolve it once for each port.
const berths = new WeakMap();
function berthFrame(port) {
  let berth=berths.get(port);
  if (!berth) {
    const {position,quaternion}=port.gatePose(port.bay.id);
    berth={position,quaternion,inverse:quaternion.clone().invert()};
    berths.set(port,berth);
  }
  return berth;
}

// Orientation of the berth frame in universe space.
export function berthQuaternion(port,out) {
  return out.copy(port.group.quaternion).multiply(berthFrame(port).quaternion);
}

// Metres from the centre of the portal to universe space, and back.
export function berthToWorld(port,local,out) {
  const berth=berthFrame(port);
  return out.copy(local).applyQuaternion(berth.quaternion).add(berth.position)
    .applyQuaternion(port.group.quaternion).add(port.posUniv);
}

export function worldToBerth(port,position,out) {
  const berth=berthFrame(port);
  return port.localPoint(position,out).sub(berth.position).applyQuaternion(berth.inverse);
}

// Measure at the ship, not the chase camera. The capture volume is entirely
// outside the collar, with room for a full turn before crossing the sill.
export function dockGuidance(port,nav,view) {
  if (!port || port.posUniv.distanceToSquared(nav.pos)>180000**2) return null;
  const {id,approach:lane}=port.bay;
  const d=view.def.dims;
  if (view.isCockpit()) pose.set(0,d.eyeY,d.eyeZ);
  else pose.set(0,CHASE_MOUNT_Y,CHASE_MOUNT_Z);
  worldToBerth(port,approach.copy(nav.pos).sub(pose.applyQuaternion(nav.quat)),approach);
  const {x,y,z}=approach;
  if (approach.lengthSq()>lane.range**2) return null;
  if (port.retryBerth) return '[L] '+id+'  ·  '+t('berth.retry');
  if (z<lane.near || z>lane.far)
    return t('dock.approach', { id, near: lane.near, far: lane.far });
  berthQuaternion(port,frame);
  nose.set(0,0,-1).applyQuaternion(nav.quat).applyQuaternion(inverse.copy(frame).invert());
  if (nose.z>-.72) return t('dock.turn', { id });
  if (nav.vel.length()>lane.speed) return t('dock.slow', { id, speed: lane.speed });
  if (Math.hypot(x,y)>Math.min(lane.radius,lane.cone*z)) {
    // Resolve the miss in the pilot's axes, including roll. Only give
    // trim cues once facing the port, not while circling behind it.
    pose.set(-x,-y,0).applyQuaternion(frame)
      .applyQuaternion(inverse.copy(nav.quat).invert());
    const vertical=Math.abs(pose.y)>Math.abs(pose.x);
    const dir=vertical ? (pose.y>0?'up':'down') : (pose.x>0?'right':'left');
    return id+'  ·  '+t('dock.align.'+dir);
  }
  if (!port.hall) return id+'  ·  '+t('port.preparing');
  return '';
}
const position = (port,x,y,z,out) => berthToWorld(port,out.set(x,y,z),out);
const within = ({min,max},x,z) => x>=min[0] && x<=max[0] && z>=min[1] && z<=max[1];

// Local axes are those of the pressure lock. A walker's heading is relative
// to the ship. Keeping the pad in this frame avoids simulating a fake planet.
export class Departure {
  constructor(port,ship,view,nav,returning=false) {
    this.port=port;
    this.ship=ship;
    this.view=view;
    this.nav=nav;
    const bay=this.bay=port.bay;
    const {stand,cabin}=this;
    this.eye=new THREE.Vector3(bay.spawn.x,bay.sill+PACE.eye,bay.spawn.z);
    this.velocity=new THREE.Vector3();
    this.grounded=true;
    this.verticalSpeed=0;
    this.bodyPos=new THREE.Vector3();
    this.yaw=bay.spawn.yaw;
    this.pitch=bay.spawn.pitch;
    this.elapsed=0;
    this.launching=false;
    this.boost=0;
    this.throttle=0;
    this.exitStick=new THREE.Vector2();
    this.speed=0;
    this.returning=returning;
    view.stepPhase=0;
    // What the hull does about its berth pose: nose up and left wing down in
    // radians, metres sideways; and what the lift jets carry.
    this.trim={pitch:0,roll:0,sway:0};
    this.lift=0;
    this.pose={};
    this.touched=false;
    if (returning) {
      // Capture the rendered hull, including any flight banking. Blend its
      // camera mount back to neutral while arresting the entry velocity.
      const start=pose.copy(nav.pos).add(ship.group.position);
      this.entry=worldToBerth(port,start,start.clone());
      this.attitude=inverse.copy(berthQuaternion(port,frame)).invert().clone().multiply(ship.group.quaternion);
      this.orbitSign=this.attitude.dot(ahead)*this.attitude.w<0 ? 1 : -1;
      this.inertia=nav.vel.clone().applyQuaternion(inverse).clampLength(0,Math.min(68,this.entry.z*.32));
      this.door=port.aperture;
      const [turnNear,turnFar]=bay.approach.turn;
      this.turnZ=clamp(this.entry.z,turnNear,turnFar);
      this.alignTime=5+this.entry.distanceTo(pose.set(0,0,this.turnZ))/120;
      this.reverseTime=5+(this.turnZ-stand)/65;
      view.parkedCamFrom.p.copy(ship.group.position).negate().applyQuaternion(rotation.copy(ship.group.quaternion).invert());
      view.parkedCamFrom.q.copy(rotation).multiply(nav.quat);
      view.parkedCamBlend=0;
      view.parkedOrbitPitch=view.parkedOrbitYaw=0;
      view.resetZoom();
      ship.setParked(start,ship.group.quaternion);
      port.departed=false;
      port.padZ=this.entry.z;
      port.lift=-cabin;
      this.speed=nav.vel.length();
      nav.vel.setScalar(0);
      return;
    }
    port.padZ=stand;
    port.warning=port.lift=port.aperture=0;
    ship.parkedPlanet=ship.parkedLocal=ship.parkedLocalQuat=ship.hoverMode=null;
    ship.landingPose=null;
    ship.orbitalStandby=false;
    ship.gearOffsets=[0,0,0];
    ship.introOffset.set(0,0,0);
    ship.debugHidden=false;
    ship.setParked(position(port,0,cabin,stand,pose),berthQuaternion(port,rotation).multiply(ahead));
    ship.finishLanding();
    ship.group.quaternion.copy(ship.parkedQuat);
    nav.vel.set(0,0,0);
    view.forceChase();
    view.openRamp();
    view.rampT=view.rampMax=view.stationRampLimit=this.rampLimit();
    view.parkedOrbitPitch=view.parkedOrbitYaw=0;
    view.parkedCamBlend=1;
    this.attach();
  }

  // Hull above its resting place; far off the deck outside the sill.
  get clearance() {
    const {padZ,lift}=this.port;
    return padZ==null || padZ>-2 ? 99 : lift;
  }

  // Pad centre along the portal axis, and the hull origin above the floor.
  get stand() { return this.bay.stand; }
  get cabin() { return this.bay.sill-GEAR_GROUND_Y; }
  // Metres the hull climbs from there to the lane, which is where port.lift ends.
  get rise() { return -this.cabin; }

  rampLimit() {
    let a=0, b=1;
    for (let i=0;i<16;i++) {
      const t=(a+b)*.5;
      if (this.view.rampTipAt(t).y<GEAR_GROUND_Y+.024) b=t;
      else a=t;
    }
    return a;
  }

  attach() {
    const {port,ship,cabin}=this;
    const align=this.returning && this.elapsed<this.alignTime;
    const k=align ? smootherstep(this.elapsed,0,this.alignTime) : 1;
    const coast=align ? this.elapsed*(1-smootherstep(this.elapsed,0,2)) : 0;
    if (align) port.padZ=THREE.MathUtils.lerp(this.entry.z,this.turnZ,k)+this.inertia.z*coast;
    position(port,this.trim.sway+(align ? this.entry.x*(1-k)+this.inertia.x*coast : 0),
      align ? this.entry.y*(1-k)+this.inertia.y*coast : cabin+port.lift,port.padZ,ship.parkedPosUniv);
    berthQuaternion(port,ship.parkedQuat).multiply(align
      ? rotation.slerpQuaternions(this.attitude,ahead,smootherstep(this.elapsed,.3,this.alignTime)) : ahead)
      .multiply(trim.setFromEuler(lean.set(this.trim.pitch,0,this.trim.roll)));
  }

  // Legs and attitude from a solved pose.
  settleHull(p) {
    this.trim.pitch=p.pitch;
    this.trim.roll=p.roll;
    this.trim.sway=p.sway;
    this.lift=p.lift;
    this.ship.gearOffsets[0]=p.nose;
    this.ship.gearOffsets[1]=this.ship.gearOffsets[2]=p.main;
  }

  /** The living ring and the lift to it, while the walker is in there and not on this deck (home.js). */
  get stay() { const {stay}=this.port; return stay?.inside ? stay : null; }

  look(dx,dy) {
    const sensitivity=.0024*this.view.fpLookScale();
    this.yaw-=dx*sensitivity;
    this.pitch=clamp(this.pitch-dy*sensitivity,-1.45,1.45);
  }

  atDispatch() {
    const desk=this.bay.dispatch;
    if (!desk || this.stay) return false;
    const dx=desk.x-this.eye.x, dz=desk.z-this.eye.z;
    const distance=Math.hypot(dx,dz);
    return distance<desk.reach && this.pitch>-.72 && this.pitch<.88
      && dx*Math.sin(this.yaw)+dz*Math.cos(this.yaw)>distance*.77;
  }

  // From the walker's eye to the waypoint just above the desk's bezel, in
  // universe axes. Null when there is nothing to point at.
  dispatchBearing(out) {
    const desk=this.bay.dispatch;
    if (!desk || this.stay || !within(desk.marker,this.eye.x,this.eye.z) || this.atDispatch()) return null;
    out.copy(desk).sub(this.eye);
    out.y+=.55;
    return out.applyQuaternion(berthQuaternion(this.port,frame));
  }

  /** What F does here besides the desk and the ramp: { id, do(crew) }, or null. */
  offer() { const {stay}=this.port; return this.stay ? stay.offer() : stay?.offerBelow(this.eye) ?? null; }

  prompt() {
    const offer=this.offer();
    if (offer) return t('home.'+offer.id);
    if (this.stay) return this.stay.first && !this.stay.lying && this.stay.walked<1.4 ? t('home.walk') : '';
    if (this.atDispatch()) return t('dock.board');
    if (this.nearRamp()) {
      if (this.view.rampOccupied(this.bodyPos)) return '';
      const key='[F]';
      if (this.view.rampTarget<=.5) return t('dock.openRamp', { key });
      return Math.cos(this.yaw)>.2 ? t('dock.boardRamp', { key }) : t('cabin.closeRamp');
    }
    return '';
  }

  // Keep the walker's planted feet in HALCYON's frame across the ramp.
  floorAt(x,z) {
    return Math.abs(x)<=rampWalkHalfWidth(this.ship.def.dims) && z>this.view.vol.threshold && z<this.view.rampTipLocal().z
      && this.view.rampWalkable(true) ? this.view.rampFloorY(z,x) : GEAR_GROUND_Y;
  }

  // Keep a step inside the berth's deck plan. Advance through the rectangle
  // under the walker to the point nearest the target, then on through any
  // rectangle that shares that point. Every leg is a straight line across
  // one rectangle, so a walker passes only where two of them meet and
  // slides along every other face. Returns the rectangle now underfoot.
  confine(target) {
    const {blocks}=this.bay.walk;
    const {stay}=this.port;
    // (the last of the way to the lift is there while its doors are open)
    const zones=stay?.car==='a01' && stay.doors.landing>.8 ? this.bay.walk.zones : this.bay.walk.zones.filter(({lift})=>!lift);
    const {eye}=this;
    let x=eye.x, z=eye.z, placed=zones.some(area=>within(area,x,z));
    for (let leg=0;leg<4;leg++) {
      let best=Infinity, nx=x, nz=z;
      for (const area of zones) {
        // A walker placed outside the plan rejoins it at the nearest edge.
        if (placed && !within(area,x,z)) continue;
        const cx=clamp(target.x,area.min[0],area.max[0]), cz=clamp(target.y,area.min[1],area.max[1]);
        const miss=(cx-target.x)**2+(cz-target.y)**2;
        if (miss<best) { best=miss; nx=cx; nz=cz; }
      }
      if (placed && nx===x && nz===z) break;
      x=nx;
      z=nz;
      placed=true;
      if (!best) break;
    }
    target.set(x,z);
    const zone=zones.find(area=>within(area,x,z));
    for (const {min,max} of blocks) {
      if (target.x<=min[0] || target.x>=max[0] || target.y<=min[1] || target.y>=max[1]) continue;
      // Leave by the face the walker came through.
      if (eye.x<=min[0]) target.x=min[0];
      else if (eye.x>=max[0]) target.x=max[0];
      else if (eye.z<=min[1]) target.y=min[1];
      else if (eye.z>=max[1]) target.y=max[1];
      else if (Math.min(target.x-min[0],max[0]-target.x)<Math.min(target.y-min[1],max[1]-target.y)) {
        target.x=target.x-min[0]<max[0]-target.x ? min[0] : max[0];
      } else target.y=target.y-min[1]<max[1]-target.y ? min[1] : max[1];
    }
    // Two things close together: what leads round the one must not lead into the other.
    const held=(x,z)=>blocks.some(({min,max})=>x>min[0] && x<max[0] && z>min[1] && z<max[1]);
    if (held(target.x,target.y) && !held(eye.x,eye.z)) target.set(eye.x,eye.z);
    return zone;
  }

  jump() {
    if (!this.grounded || this.stay) return false;
    this.grounded=false;
    this.verticalSpeed=jumpSpeed;
    return true;
  }

  walk(dt,keys) {
    const {view,eye,velocity,ship,nav,port,stand,cabin}=this;
    const {stay}=port;
    if (stay) {
      if (stay.inside || stay.board(this)) return stay.walk(dt,keys,this);
      stay.idle(dt,this);
    }
    // The berth faces aft. Only the floor plan needs berth coordinates.
    view.walkVelocity.copy(velocity).negate();
    if (dt>0) view.beginDeckStep(dt,keys,this.yaw,false);
    const zone=this.confine(stride.set(eye.x-view.walkVelocity.x*dt,eye.z-view.walkVelocity.z*dt));
    let x=stride.x, z=stride.y;
    const dz=stand-z, previousZ=stand-eye.z;
    const ramp=view.rampWalkable(true);
    const toe=view.rampTipLocal().z;
    const halfWidth=rampWalkHalfWidth(ship.def.dims), threshold=view.vol.threshold;
    // Keep a jumping walker between the rails until landing. If the ramp
    // retracts, slide back onto the deck instead of out beside an engine.
    const overRamp=Math.abs(eye.x)<=halfWidth && previousZ<toe-.33 && previousZ>threshold;
    if (overRamp && ramp && dz<toe-.33) x=clamp(x,-halfWidth,halfWidth);
    const aligned=Math.abs(x)<=halfWidth && ramp;
    if (dz<toe-.33 && dz>-18) {
      // The central strip is the real lowered cargo ramp. The outer two
      // corridors skirt the engines and landing gear.
      const wx=dz>13 ? 9.2 : dz>0 ? 14.6 : dz>-10 ? 9.6 : 4.7;
      if (Math.abs(x)<wx && !(aligned && dz>threshold)) {
        if (previousZ>=toe-.33 || overRamp) z=stand-toe+.33;
        else if (previousZ<=-18) z=stand+18;
        else x=(Math.sign(eye.x)||1)*wx;
      }
    }
    // Integrate in berth metres, not relative to the rising ramp. A moving
    // port or a pause must not change the height of the jump.
    const floorY=this.floorAt(-x,stand-z);
    let feetY=floorY;
    const wasGrounded=this.grounded;
    if (!this.grounded) {
      feetY=this.bodyPos.y+(this.verticalSpeed-.5*deckGravity*dt)*dt;
      this.verticalSpeed-=deckGravity*dt;
      if (dt>0 && feetY<=floorY) {
        feetY=floorY;
        this.verticalSpeed=0;
        this.grounded=true;
        view.stepPhase=0;
      }
    }
    const onRamp=aligned && stand-z>threshold && stand-z<toe;
    const surface=onRamp ? 'metal' : zone?.surface ?? 'hangar';
    view.finishDeckStep(dt,eye.x-x,eye.z-z,wasGrounded ? surface : null);
    velocity.copy(view.walkVelocity).negate();
    this.bodyPos.set(-x,feetY,stand-z);
    eye.set(x,cabin+PACE.eye+feetY,z);
    position(port,x,eye.y,z,nav.pos);
    nav.quat.copy(ship.parkedQuat).multiply(rotation.setFromEuler(euler.set(this.pitch,this.yaw,0,'YXZ')));
    if (dt>0 && this.grounded && view.canBoardRamp(-x,stand-z)) {
      view.enterFromRamp(ship.parkedPosUniv,ship.parkedQuat,{
        x:-x,z:stand-z,yaw:this.yaw,pitch:this.pitch,
      });
      return true;
    }
    return false;
  }

  leaveShip() {
    const {view,stand}=this;
    view.pendingSurfaceExit=false;
    this.eye.set(-view.walkPos.x,this.bay.sill+PACE.eye,stand-view.walkPos.z);
    this.yaw=view.walkYaw;
    this.pitch=view.walkPitch;
    this.velocity.copy(view.walkVelocity).negate();
    this.walk(0,{});
  }

  nearRamp() {
    return !this.stay && Math.hypot(this.eye.x,this.eye.z-this.stand+18)<7;
  }

  illuminate() {
    const {ship,port}=this;
    if (!ship.sun) return;
    const inside=1-smootherstep(port.padZ,-36,38);
    if (!inside) return;
    berthQuaternion(port,frame);
    // Keep reflections fixed in the station while the eye walks, the ship
    // lifts and the flight camera orbits. Render positions are relative to nav.
    const b=berthUniforms, components=ship.radiance?.components;
    b.uBerthLight.value.set(inside,Number(components?.indirect!==false),Number(components?.reflections!==false));
    b.uBerthUp.value.set(0,1,0).applyQuaternion(frame);
    b.uBerthOut.value.set(0,0,1).applyQuaternion(frame);
    worldToBerth(port,this.nav.pos,b.uBerthOrigin.value).y-=this.bay.sill;
    b.uBerthPad.value.set(port.padZ,port.lift,port.aperture);
    // Replace sunlight on the hull under cover. Keep the existing light
    // slots and the same ship shadow pass throughout the hand-off.
    const spot=(light,[x,y,z,power,r,g,b])=>{
      pose.set(x,y,z).applyQuaternion(frame).add(ship.group.position);
      light.position.lerp(pose,inside);
      light.color.lerp(wash.setRGB(r,g,b),inside);
      light.intensity+=(power-light.intensity)*inside;
    };
    const {key,fill,ambient}=this.bay.wash ?? floodlights;
    spot(ship.sun,key);
    spot(ship.fill,fill);
    ship.secondarySun.intensity*=1-inside;
    ship.ambient.color.lerp(wash.setRGB(ambient[0],ambient[1],ambient[2]),inside);
    ship.ambient.intensity+=(ambient[3]-ship.ambient.intensity)*inside;
  }

  launch() {
    if (this.launching) return false;
    this.launching=true;
    if (this.view.rampTarget>.5) this.view.toggleRamp();
    this.orbitPitch=this.view.parkedOrbitPitch;
    this.orbitYaw=this.view.parkedOrbitYaw;
    // W runs after the body frame has advanced. The parked camera no
    // longer follows it once state changes, even on this very first frame.
    this.moveHull(1);
    return true;
  }

  // Sample only the last part of the pilot's gesture across the sill.
  // Never bank or pitch the hull while a wing can still strike the jamb.
  aimExit(dx,dy) {
    if (this.returning || this.port.padZ<-8 || this.speed<5) return;
    this.exitStick.x=clamp(this.exitStick.x+dx,-210,210);
    this.exitStick.y=clamp(this.exitStick.y+dy,-210,210);
  }

  flightPrompt() {
    const {id}=this.bay;
    if (this.returning) {
      if (this.elapsed<this.alignTime) return id+'  ·  '+t('dock.aligning');
      if (this.touched) return id+'  ·  '+t('dock.locked');
      return this.elapsed<this.alignTime+this.reverseTime ? id+'  ·  '+t('dock.guiding') : id+'  ·  '+t('dock.landing');
    }
    if (this.elapsed<.76) return t('dock.sealing');
    if (this.elapsed<6.85) return id+'  ·  '+t('dock.doorOpening');
    if (this.elapsed<hoverTime) return id+'  ·  '+t('dock.lifting');
    return t('dock.leave');
  }

  moveHull(gear) {
    const {view,ship,nav}=this;
    this.attach();
    ship.setLandingPose(ship.parkedPosUniv,ship.parkedQuat,gear);
    view.evalParkedCameraLocal(null,pose,rotation);
    if (this.returning && !view.isCockpit()) {
      // Counter the turn so the gate stays in view during reverse. Swing
      // back behind the ship only once the entire camera arc is indoors.
      const bearing=this.orbitSign*3.03*smootherstep(this.elapsed,.3,this.alignTime)
        *(1-smootherstep(this.elapsed-this.alignTime-this.reverseTime,-1.2,4.6));
      orbit.setFromAxisAngle(top,bearing);
      pose.applyQuaternion(orbit);
      rotation.premultiply(orbit);
    }
    nav.pos.copy(ship.parkedPosUniv).add(pose.applyQuaternion(ship.parkedQuat));
    nav.quat.copy(ship.parkedQuat).multiply(rotation);
  }

  dock(dt) {
    const {port,ship,view,stand,rise}=this;
    const t=this.elapsed+=dt;
    const reverse=t-this.alignTime;
    const settle=reverse-this.reverseTime;
    const previous=port.padZ;
    port.aperture=this.door+(1-this.door)*smootherstep(t,.4,5);
    const closing=smootherstep(settle,-1.2,4.6);
    port.aperture*=1-closing;
    port.warning=port.aperture>0 && port.aperture<1 ? warning(t) : 0;
    if (reverse>=0) port.padZ=THREE.MathUtils.lerp(this.turnZ,stand,smootherstep(reverse,0,this.reverseTime));
    const hull=landingPose(rise,settle,this.pose);
    // The hull points out of the berth, so backing in it first tips back to
    // push itself aft, then tips forward to stop.
    const u=clamp(reverse/this.reverseTime,0,1);
    const push=(stand-this.turnZ)*60*u*(2*u*u-3*u+1)/(this.reverseTime**2);
    const flying=smooth(.4,2,t)*(1-smooth(-2,.4,settle));
    const [wp,wr]=wander(t);
    hull.pitch+=-tilt(push)*(reverse>0 ? 1 : 0)+.004*wp*flying;
    hull.roll+=.006*wr*flying;
    hull.sway+=.12*wr*flying;
    // Indoors there is weight to carry all the way down.
    if (!hull.touched) hull.lift=Math.max(hull.lift,.9*(1-smootherstep(port.padZ,-36,6)));
    this.settleHull(hull);
    port.lift=hull.y;
    this.moveHull(smootherstep(settle,-2.6,.3));
    if (dt>0) this.speed=Math.abs(port.padZ-previous)/dt;
    if (hull.touched && !this.touched) {
      this.touched=true;
    }
    if (settle<landingTrack(rise).duration) return false;
    this.lift=0;
    ship.gearOffsets[0]=ship.gearOffsets[1]=ship.gearOffsets[2]=0;
    ship.finishLanding();
    view.stationRampLimit=this.rampLimit();
    view.openRamp();
    this.returning=false;
    this.speed=this.elapsed=0;
    return true;
  }

  advance(dt,keys,gravityPower=1) {
    const {view,ship,nav,port,rise}=this;
    const t=this.elapsed+=dt;
    port.aperture=smootherstep(t,.76,6.85);
    // Powered by the door controller, independently of orbital time.
    // Five warning cycles, with a pre-roll before the tracks move.
    port.warning=t<6.9 ? warning(t) : 0;
    const hull=liftoffPose(rise,t,hoverTime,this.pose);
    this.settleHull(hull);
    port.lift=t>=hoverTime ? rise : hull.y;
    const recenter=1-smootherstep(t,0,2.4);
    view.parkedOrbitPitch=this.orbitPitch*recenter;
    view.parkedOrbitYaw=this.orbitYaw*recenter;
    // At a long berth a powered ship still has nearly a second of guided
    // travel beyond the sill. Keep a recent gesture through that crossing;
    // braking or waiting on the apron should cancel it at the usual rate.
    const crossing=this.bay.apron && port.padZ>=0 && this.speed>90 && keys.KeyW && !keys.KeyS;
    this.exitStick.multiplyScalar(Math.exp(-(crossing ? .58 : 1.55)*dt));
    if (t>=hoverTime) {
      const step=Math.min(dt,t-hoverTime);
      const input=keys.KeyS ? -1 : Number(!!keys.KeyW);
      const boost=!!(keys.ShiftLeft || keys.ShiftRight) && input>0;
      // The launch assist blends into the flight engine's acceleration
      // before release. Never park on a scripted speed plateau.
      const clear=smootherstep(port.padZ,-12,64);
      const drive=boost ? DRIVE.boost : THREE.MathUtils.lerp(30,DRIVE.main,clear);
      const accel=input>.05 ? input*drive*gravityPower : input<-.05 ? -68 : -22;
      const previous=this.speed;
      this.speed=Math.max(0,previous+accel*step);
      this.throttle=clamp(input,0,1);
      this.boost=boost ? this.throttle : 0;
      port.padZ+=(previous+this.speed)*.5*step;
    }
    this.moveHull(1-smootherstep(t,5.5,8.3));
    // Allow the chase arm to clear the outer reveal, including the actual
    // zoom. The flight rig reapplies zoom itself.
    const chase=!view.isCockpit();
    const arm=chase ? CHASE_MOUNT_Z*view.chaseZoom : 0;
    const {collar,apron=0}=this.bay;
    // At D04 the shelf sits only 16 m below the lane. The free-flight
    // contact sphere and the chase camera must both clear its outer edge.
    if (port.padZ<Math.max(2*collar,arm+collar+4,apron+Math.max(30,arm+4))) return false;
    if (chase) nav.pos.copy(ship.parkedPosUniv).add(
      pose.set(0,CHASE_MOUNT_Y,CHASE_MOUNT_Z).applyQuaternion(ship.parkedQuat));
    nav.vel.set(0,0,-this.speed).applyQuaternion(ship.parkedQuat);
    ship.group.quaternion.copy(ship.parkedQuat);
    ship.landingPose=null;
    ship.parkedPosUniv=null;
    // She is under power as she is let go: what flight adds to her place in the picture
    // comes in from nothing, slowly, or she would leap forward in that one frame.
    ship.flightFormationBlend=0;
    ship.formationTime=1.8;
    ship.gearOffsets[0]=ship.gearOffsets[1]=ship.gearOffsets[2]=0;
    view.stationRampLimit=null;
    ship.parkAmt=0;
    port.padZ=null;
    port.lift=0;
    port.closeTime=0;
    port.departed=true;
    return true;
  }
}
