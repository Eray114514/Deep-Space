import * as THREE from 'three';
import { DRIVE } from '../flight-drive.js';
import { PACE, movementIntent, stepDistance } from '../locomotion.js';
import { GEAR_GROUND_Y } from '../ship-landing.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../halcyon/ship/ships/halcyon.js';
import { berthUniforms } from '../halcyon/ship/exterior-light.js';

const { clamp, smootherstep, damp } = THREE.MathUtils;
const ahead = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);
const euler = new THREE.Euler(0,0,0,'YXZ');
const pose = new THREE.Vector3();
const stride = new THREE.Vector2();
const wash = new THREE.Color();
const rotation = new THREE.Quaternion();
const orbit = new THREE.Quaternion();
const frame = new THREE.Quaternion();
const top = new THREE.Vector3(0,1,0);
const hoverTime = 7.82;
function warning(t) {
  const cycle=t%1.38;
  return smootherstep(cycle,.02,.22)*(1-smootherstep(cycle,.51,.88));
}
const approach = new THREE.Vector3();
const nose = new THREE.Vector3();
const inverse = new THREE.Quaternion();
// Floodlights of the A01 deck, for a berth that does not describe its own.
const floodlights = { key: [-34,61,-22,3.8,.85,.96,1], fill: [48,24,-42,1.52,1,.76,.53], ambient: [.62,.77,.94,.81] };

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
  if (port.retryBerth) return '[L] '+id+'  ·  重新加载泊位';
  if (z<lane.near || z>lane.far)
    return '飞至 '+id+' 舱门正前方  ·  '+lane.near+'–'+lane.far+' m';
  berthQuaternion(port,frame);
  nose.set(0,0,-1).applyQuaternion(nav.quat).applyQuaternion(inverse.copy(frame).invert());
  if (nose.z>-.72) return '将船首转向 '+id+' 舱门';
  if (nav.vel.length()>lane.speed) return id+'  ·  [X] 减速至 '+lane.speed+' m/s 以下';
  if (Math.hypot(x,y)>Math.min(lane.radius,lane.cone*z)) {
    // Resolve the miss in the pilot's axes, including roll. Only give
    // trim cues once facing the port, not while circling behind it.
    pose.set(-x,-y,0).applyQuaternion(frame)
      .applyQuaternion(inverse.copy(nav.quat).invert());
    const vertical=Math.abs(pose.y)>Math.abs(pose.x);
    const dir=vertical ? (pose.y>0?'上移':'下移') : (pose.x>0?'右移':'左移');
    return id+'  ·  '+dir+'对正进港通道';
  }
  if (!port.hall) return id+'  ·  正在准备泊位';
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
    this.bodyPos=new THREE.Vector3();
    this.bodyVelocity=new THREE.Vector3();
    this.yaw=bay.spawn.yaw;
    this.pitch=bay.spawn.pitch;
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

  // Pad centre along the portal axis, and the hull origin above the floor.
  get stand() { return this.bay.stand; }
  get cabin() { return this.bay.sill-GEAR_GROUND_Y; }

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
    position(port,align ? this.entry.x*(1-k)+this.inertia.x*coast : 0,
      align ? this.entry.y*(1-k)+this.inertia.y*coast : cabin+port.lift,port.padZ,ship.parkedPosUniv);
    berthQuaternion(port,ship.parkedQuat).multiply(align
      ? rotation.slerpQuaternions(this.attitude,ahead,smootherstep(this.elapsed,.3,this.alignTime)) : ahead);
  }

  look(dx,dy) {
    const sensitivity=.0024*this.view.fpLookScale();
    this.yaw-=dx*sensitivity;
    this.pitch=clamp(this.pitch-dy*sensitivity,-1.45,1.45);
  }

  atDispatch() {
    const desk=this.bay.dispatch;
    if (!desk) return false;
    const dx=desk.x-this.eye.x, dz=desk.z-this.eye.z;
    const distance=Math.hypot(dx,dz);
    return distance<desk.reach && this.pitch>-.72 && this.pitch<.88
      && dx*Math.sin(this.yaw)+dz*Math.cos(this.yaw)>distance*.77;
  }

  // From the walker's eye to the waypoint just above the desk's bezel, in
  // universe axes. Null when there is nothing to point at.
  dispatchBearing(out) {
    const desk=this.bay.dispatch;
    if (!desk || !within(desk.marker,this.eye.x,this.eye.z) || this.atDispatch()) return null;
    out.copy(desk).sub(this.eye);
    out.y+=.55;
    return out.applyQuaternion(berthQuaternion(this.port,frame));
  }

  prompt(touch) {
    if (this.atDispatch()) return touch ? '交互  ·  查看飞船档案' : '[F] 查看飞船档案';
    const key=touch?'交互':'[F]';
    if (this.nearRamp()) return this.view.rampTarget>.5
      ? '沿尾部坡道登船  ·  '+key+' 关闭尾舱门' : key+' 打开尾舱门';
    // Let the player inspect their suit, cargo or the ship without a
    // permanent instruction strip across the bottom of the view.
    const {bay}=this;
    if (Math.abs(this.pitch)>.65 || Math.cos(this.yaw)<.2 || this.eye.z>bay.walk.guide) return '';
    return touch ? this.port.site.name+'  /  '+bay.id+'    沿引导线前往飞船尾部'
      : bay.id+'  ·  沿引导线登船     [WASD] 行走   [Shift] 奔跑   [滚轮] 放大';
  }

  // Keep the walker's planted feet in HALCYON's frame across the ramp.
  floorAt(x,z) {
    return Math.abs(x)<1.86 && z>14.1 && z<this.view.rampTipLocal().z
      && this.view.rampWalkable(true) ? this.view.rampFloorY(z,x) : GEAR_GROUND_Y;
  }

  // Keep a step inside the berth's deck plan. Advance through the rectangle
  // under the walker to the point nearest the target, then on through any
  // rectangle that shares that point. Every leg is a straight line across
  // one rectangle, so a walker passes only where two of them meet and
  // slides along every other face. Returns the rectangle now underfoot.
  confine(target) {
    const {zones,blocks}=this.bay.walk;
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
    return zone;
  }

  walk(dt,keys) {
    const {view,eye,velocity,ship,nav,port,stand,cabin}=this;
    const {forward,side,scale,run}=movementIntent(keys,view.touchMove);
    const s=Math.sin(this.yaw), c=Math.cos(this.yaw);
    velocity.x=damp(velocity.x,(s*forward-c*side)*scale,PACE.response,dt);
    velocity.z=damp(velocity.z,(c*forward+s*side)*scale,PACE.response,dt);
    const zone=this.confine(stride.set(eye.x+velocity.x*dt,eye.z+velocity.z*dt));
    let x=stride.x, z=stride.y;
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
        const surface=onRamp ? 'metal' : zone?.surface ?? 'hangar';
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
    const {view,stand}=this;
    view.pendingSurfaceExit=false;
    this.eye.set(-view.walkPos.x,this.bay.sill+PACE.eye,stand-view.rampTipLocal().z-.08);
    this.yaw=view.walkYaw;
    this.pitch=view.walkPitch;
    this.velocity.copy(view.walkVelocity).negate();
    this.phase=view.stepPhase;
    this.walk(0,{});
  }

  nearRamp() {
    return Math.hypot(this.eye.x,this.eye.z-this.stand+18)<7;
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

  flightPrompt(touch) {
    const {id}=this.bay;
    if (this.returning) {
      if (this.elapsed<this.alignTime) return id+'  ·  对正泊位';
      return this.elapsed<this.alignTime+this.reverseTime ? id+'  ·  引导入库' : id+'  ·  着陆中';
    }
    if (this.elapsed<.76) return '尾舱密封中';
    if (this.elapsed<6.85) return id+'  ·  舱门开启中';
    if (this.elapsed<hoverTime) return id+'  ·  抬升中';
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
    const {port,ship,view,stand,cabin}=this;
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
    const {view,ship,nav,port,cabin}=this;
    const t=this.elapsed+=dt;
    port.aperture=smootherstep(t,.76,6.85);
    // Powered by the door controller, independently of orbital time.
    // Five warning cycles, with a pre-roll before the tracks move.
    port.warning=t<6.9 ? warning(t) : 0;
    port.lift=-cabin*smootherstep(t,4.45,hoverTime);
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
    view.stationRampLimit=null;
    ship.parkAmt=0;
    port.padZ=null;
    port.lift=0;
    port.closeTime=0;
    port.departed=true;
    return true;
  }
}
