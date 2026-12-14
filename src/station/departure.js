import * as THREE from 'three';
import { A01, DISPATCH } from './port.js';
import { DRIVE } from '../flight-drive.js';
import { PACE, movementIntent, stepDistance } from '../locomotion.js';
import { GEAR_GROUND_Y } from '../ship-landing.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../halcyon/ship/ships/halcyon.js';

const { clamp, smootherstep, damp } = THREE.MathUtils;
const ahead = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);
const euler = new THREE.Euler(0,0,0,'YXZ');
const pose = new THREE.Vector3();
const wash = new THREE.Color();
const rotation = new THREE.Quaternion();
const orbit = new THREE.Quaternion();
const top = new THREE.Vector3(0,1,0);
const floor = A01.sill;
const stand = -94;
const cabin = floor - GEAR_GROUND_Y;
const hoverTime = 7.82;
function warning(t) {
  const cycle=t%1.38;
  return smootherstep(cycle,.02,.22)*(1-smootherstep(cycle,.51,.88));
}
const gate = new THREE.Vector3(A01.x,A01.y,A01.z);
const approach = new THREE.Vector3();
const nose = new THREE.Vector3();
const inverse = new THREE.Quaternion();

// Measure at the ship, not the chase camera. The capture volume is entirely
// outside the collar, with room for a full turn before crossing the sill.
export function dockGuidance(port,nav,view) {
  if (!port || port.posUniv.distanceToSquared(nav.pos)>180000**2) return null;
  const d=view.def.dims;
  if (view.isCockpit()) pose.set(0,d.eyeY,d.eyeZ);
  else pose.set(0,CHASE_MOUNT_Y,CHASE_MOUNT_Z);
  port.localPoint(approach.copy(nav.pos).sub(pose.applyQuaternion(nav.quat)),approach).sub(gate);
  const {x,y,z}=approach;
  if (approach.lengthSq()>2300**2) return null;
  if (z<100 || z>1500)
    return '飞至 A01 舱门正前方  ·  100–1500 m';
  nose.set(0,0,-1).applyQuaternion(nav.quat).applyQuaternion(inverse.copy(port.group.quaternion).invert());
  if (nose.z>-.72) return '将船首转向 A01 舱门';
  if (nav.vel.length()>120) return 'A01  ·  [X] 减速至 120 m/s 以下';
  if (Math.hypot(x,y)>Math.min(380,.58*z)) {
    // Resolve the miss in the pilot's axes, including roll. Only give
    // trim cues once facing the port, not while circling behind it.
    pose.set(-x,-y,0).applyQuaternion(port.group.quaternion)
      .applyQuaternion(inverse.copy(nav.quat).invert());
    const vertical=Math.abs(pose.y)>Math.abs(pose.x);
    const dir=vertical ? (pose.y>0?'上移':'下移') : (pose.x>0?'右移':'左移');
    return 'A01  ·  '+dir+'对正进港通道';
  }
  if (!port.hall) return 'A01  ·  正在准备泊位';
  return '';
}
const position = (port,x,y,z,out) => out.set(x+A01.x,y+A01.y,z+A01.z)
  .applyQuaternion(port.group.quaternion).add(port.posUniv);

// Local axes are those of the pressure lock. A walker's heading is relative
// to the ship. Keeping the pad in this frame avoids simulating a fake planet.
export class Departure {
  constructor(port,ship,view,nav,returning=false) {
    this.port=port;
    this.ship=ship;
    this.view=view;
    this.nav=nav;
    this.eye=new THREE.Vector3(0,floor+PACE.eye,-205);
    this.velocity=new THREE.Vector3();
    this.bodyPos=new THREE.Vector3();
    this.bodyVelocity=new THREE.Vector3();
    this.yaw=0;
    this.pitch=.025;
    this.elapsed=0;
    this.launching=false;
    this.boost=0;
    this.throttle=0;
    this.exitStick=new THREE.Vector2();
    this.speed=0;
    this.returning=returning;
    this.phase=0;
    if (returning) {
      // Capture the rendered hull, including any flight banking. Blend its
      // camera mount back to neutral while arresting the entry velocity.
      const start=pose.copy(nav.pos).add(ship.group.position);
      this.entry=port.localPoint(start,start.clone()).sub(gate);
      this.attitude=inverse.copy(port.group.quaternion).invert().clone().multiply(ship.group.quaternion);
      this.orbitSign=this.attitude.dot(ahead)*this.attitude.w<0 ? 1 : -1;
      this.inertia=nav.vel.clone().applyQuaternion(inverse).clampLength(0,Math.min(68,this.entry.z*.32));
      this.door=port.aperture;
      this.turnZ=clamp(this.entry.z,142,360);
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
    ship.setParked(position(port,0,cabin,stand,pose),rotation.copy(port.group.quaternion).multiply(ahead));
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
    const {port,ship}=this;
    const align=this.returning && this.elapsed<this.alignTime;
    const k=align ? smootherstep(this.elapsed,0,this.alignTime) : 1;
    const coast=align ? this.elapsed*(1-smootherstep(this.elapsed,0,2)) : 0;
    if (align) port.padZ=THREE.MathUtils.lerp(this.entry.z,this.turnZ,k)+this.inertia.z*coast;
    position(port,align ? this.entry.x*(1-k)+this.inertia.x*coast : 0,
      align ? this.entry.y*(1-k)+this.inertia.y*coast : cabin+port.lift,port.padZ,ship.parkedPosUniv);
    ship.parkedQuat.copy(port.group.quaternion).multiply(align
      ? rotation.slerpQuaternions(this.attitude,ahead,smootherstep(this.elapsed,.3,this.alignTime)) : ahead);
  }

  look(dx,dy) {
    const sensitivity=.0024*this.view.fpLookScale();
    this.yaw-=dx*sensitivity;
    this.pitch=clamp(this.pitch-dy*sensitivity,-1.45,1.45);
  }

  atDispatch() {
    const dx=DISPATCH.x-this.eye.x, dz=DISPATCH.z-this.eye.z;
    const distance=Math.hypot(dx,dz);
    return distance<4.75 && this.pitch>-.72 && this.pitch<.88
      && dx*Math.sin(this.yaw)+dz*Math.cos(this.yaw)>distance*.77;
  }

  prompt(touch) {
    if (this.atDispatch()) return touch ? '交互  ·  查看飞船档案' : '[F] 查看飞船档案';
    const key=touch?'交互':'[F]';
    if (this.nearRamp()) return this.view.rampTarget>.5
      ? '沿尾部坡道登船  ·  '+key+' 关闭尾舱门' : key+' 打开尾舱门';
    // Let the player inspect their suit, cargo or the ship without a
    // permanent instruction strip across the bottom of the view.
    if (Math.abs(this.pitch)>.65 || Math.cos(this.yaw)<.2 || this.eye.z>-178) return '';
    return touch ? '天阙港  /  A01    沿引导线前往飞船尾部'
      : 'A01  ·  沿引导线登船     [WASD] 行走   [Shift] 奔跑   [滚轮] 放大';
  }

  // Keep the walker's planted feet in HALCYON's frame across the ramp.
  floorAt(x,z) {
    return Math.abs(x)<1.86 && z>14.1 && z<this.view.rampTipLocal().z
      && this.view.rampWalkable(true) ? this.view.rampFloorY(z,x) : GEAR_GROUND_Y;
  }

  walk(dt,keys) {
    const {view,eye,velocity,ship,nav,port}=this;
    const {forward,side,scale,run}=movementIntent(keys,view.touchMove);
    const s=Math.sin(this.yaw), c=Math.cos(this.yaw);
    velocity.x=damp(velocity.x,(s*forward-c*side)*scale,PACE.response,dt);
    velocity.z=damp(velocity.z,(c*forward+s*side)*scale,PACE.response,dt);
    let z=clamp(eye.z+velocity.z*dt,-217,-12);
    let x=eye.x+velocity.x*dt;
    // Slide along either face of the short cargo airlock. On the way back,
    // the jamb cannot pull a walker sideways through the rear bulkhead.
    if (Math.abs(x)>4.47) {
      if (eye.z<=-188) z=Math.min(z,-188);
      if (eye.z>=-178) z=Math.max(z,-178);
    }
    // The short passage between the desk and the first cargo barrier is
    // accessible from the centre aisle. Slide along the rail on the way out.
    if (eye.x < -6.35 && eye.z <= -188) z=Math.max(z,-188.36);
    const half=z<=-188?6.35:z<-178?4.47:37;
    x=clamp(x,z>=-188.36 && z<=-188?-10.45:-half,half);
    const dz=stand-z;
    const ramp=view.rampWalkable(true);
    const toe=view.rampTipLocal().z;
    const aligned=Math.abs(x)<1.86 && ramp;
    if (dz<toe-.33 && dz>-18) {
      // The central strip is the real lowered cargo ramp. The outer two
      // corridors skirt the engines and landing gear.
      const wx=dz>13 ? 9.2 : dz>0 ? 14.6 : dz>-10 ? 9.6 : 4.7;
      if (Math.abs(x)<wx && !(aligned && dz>14.1)) {
        if (stand-eye.z>=toe-.33) z=stand-toe+.33;
        else if (stand-eye.z<=-18) z=stand+18;
        else x=(Math.sign(eye.x)||1)*wx;
      }
    }
    const moved=Math.hypot(x-eye.x,z-eye.z);
    const groundSpeed=dt>0 ? moved/dt : 0;
    if (groundSpeed>.45) {
      this.phase+=moved/stepDistance(run,false);
      if (this.phase>=1) {
        this.phase%=1;
        const onRamp=aligned && dz>14.1 && dz<toe;
        const surface=onRamp ? 'metal' : z<=-184 ? 'deck' : 'hangar';
        view.onStep?.({ running:run, speed:groundSpeed, surface });
      }
    } else if (groundSpeed<.12) {
      this.phase=Math.min(this.phase,.65);
    }
    const floorY=this.floorAt(-x,stand-z);
    this.bodyPos.set(-x,floorY,stand-z);
    if (dt>0) this.bodyVelocity.set((eye.x-x)/dt,0,(eye.z-z)/dt);
    else this.bodyVelocity.copy(velocity).negate();
    eye.set(x,cabin+PACE.eye+floorY+.024*Math.sin(6.283185*this.phase)*Math.min(1,velocity.length()/2),z);
    position(port,x,eye.y,z,nav.pos);
    nav.quat.copy(ship.parkedQuat).multiply(rotation.setFromEuler(euler.set(this.pitch,this.yaw,0,'YXZ')));
    if (aligned && stand-z<toe-.41 && stand-z>14.1) {
      view.enterFromRamp(ship.parkedPosUniv,ship.parkedQuat,{
        x:-x,z:stand-z,yaw:this.yaw,pitch:this.pitch,
        velocity:pose.copy(velocity).negate(),stepPhase:this.phase,
      });
      return true;
    }
    return false;
  }

  leaveShip() {
    const {view}=this;
    view.pendingSurfaceExit=false;
    this.eye.set(-view.walkPos.x,floor+PACE.eye,stand-view.rampTipLocal().z-.08);
    this.yaw=view.walkYaw;
    this.pitch=view.walkPitch;
    this.velocity.copy(view.walkVelocity).negate();
    this.phase=view.stepPhase;
    this.walk(0,{});
  }

  nearRamp() {
    return Math.hypot(this.eye.x,this.eye.z-stand+18)<7;
  }

  illuminate() {
    const {ship,port}=this;
    if (!ship.sun) return;
    const inside=1-smootherstep(port.padZ,-36,38);
    if (!inside) return;
    // Replace sunlight on the hull under cover. Keep the existing light
    // slots and the same ship shadow pass throughout the hand-off.
    const spot=(light,x,y,z,power,r,g,b)=>{
      pose.set(x,y,z).applyQuaternion(port.group.quaternion).add(ship.group.position);
      light.position.lerp(pose,inside);
      light.color.lerp(wash.setRGB(r,g,b),inside);
      light.intensity+=(power-light.intensity)*inside;
    };
    spot(ship.sun,-34,61,-22,3.8,.85,.96,1);
    spot(ship.fill,48,24,-42,1.52,1,.76,.53);
    ship.secondarySun.intensity*=1-inside;
    ship.ambient.color.lerp(wash.setRGB(.62,.77,.94),inside);
    ship.ambient.intensity+=(.81-ship.ambient.intensity)*inside;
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

  flightPrompt(touch) {
    if (this.returning) {
      if (this.elapsed<this.alignTime) return 'A01  ·  对正泊位';
      return this.elapsed<this.alignTime+this.reverseTime ? 'A01  ·  引导入库' : 'A01  ·  着陆中';
    }
    if (this.elapsed<.76) return '尾舱密封中';
    if (this.elapsed<6.85) return 'A01  ·  舱门开启中';
    if (this.elapsed<hoverTime) return 'A01  ·  抬升中';
    return touch ? '航向锁定  ·  摇杆前推离港，后拉制动' : '[W] 推进离港   [Shift] 加力   [S] 制动';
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
    const {port,ship,view}=this;
    const t=this.elapsed+=dt;
    const reverse=t-this.alignTime;
    const settle=reverse-this.reverseTime;
    const previous=port.padZ;
    port.aperture=this.door+(1-this.door)*smootherstep(t,.4,5);
    const closing=smootherstep(settle,-1.2,4.6);
    port.aperture*=1-closing;
    port.warning=port.aperture>0 && port.aperture<1 ? warning(t) : 0;
    if (reverse>=0) port.padZ=THREE.MathUtils.lerp(this.turnZ,stand,smootherstep(reverse,0,this.reverseTime));
    port.lift=-cabin*(1-smootherstep(settle,0,4.6));
    this.moveHull(smootherstep(settle,-1.4,1.8));
    if (dt>0) this.speed=Math.abs(port.padZ-previous)/dt;
    if (settle<4.6) return false;
    ship.finishLanding();
    view.stationRampLimit=this.rampLimit();
    view.openRamp();
    this.returning=false;
    this.speed=this.elapsed=0;
    return true;
  }

  advance(dt,keys,gravityPower=1) {
    const {view,ship,nav,port}=this;
    const t=this.elapsed+=dt;
    port.aperture=smootherstep(t,.76,6.85);
    // Powered by the door controller, independently of orbital time.
    // Five warning cycles, with a pre-roll before the tracks move.
    port.warning=t<6.9 ? warning(t) : 0;
    port.lift=-cabin*smootherstep(t,4.45,hoverTime);
    const recenter=1-smootherstep(t,0,2.4);
    view.parkedOrbitPitch=this.orbitPitch*recenter;
    view.parkedOrbitYaw=this.orbitYaw*recenter;
    this.exitStick.multiplyScalar(Math.exp(-1.55*dt));
    if (t>=hoverTime) {
      const step=Math.min(dt,t-hoverTime);
      const input=keys.KeyS ? -1 : clamp(Number(!!keys.KeyW)+view.touchMove.y,-1,1);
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
    this.moveHull(1-smootherstep(t,5.25,7.56));
    // The outer reveal ends at 29 m. Allow the chase arm to clear it,
    // including the actual zoom. The flight rig reapplies zoom itself.
    const chase=!view.isCockpit();
    const arm=chase ? CHASE_MOUNT_Z*view.chaseZoom : 0;
    if (port.padZ<Math.max(58,arm+33)) return false;
    if (chase) nav.pos.copy(ship.parkedPosUniv).add(
      pose.set(0,CHASE_MOUNT_Y,CHASE_MOUNT_Z).applyQuaternion(ship.parkedQuat));
    nav.vel.set(0,0,-this.speed).applyQuaternion(ship.parkedQuat);
    ship.group.quaternion.copy(ship.parkedQuat);
    ship.landingPose=null;
    ship.parkedPosUniv=null;
    view.stationRampLimit=null;
    ship.parkAmt=0;
    port.padZ=null;
    port.lift=0;
    port.closeTime=0;
    port.departed=true;
    return true;
  }
}
