// HALCYON's chine nozzles. Hull space is right, up, aft. Axes point
// down the gas stream, opposite to the force on the ship.
import * as THREE from 'three';
import { toGLSL } from './exhaust-shader.js';

const { clamp, damp } = THREE.MathUtils;
const along = new THREE.Vector3(0, 0, 1);
const matrix = new THREE.Matrix4();
const scale = new THREE.Vector3();

// The front face of the proxy is the ray entry. Integrate to the nearest
// exit in nozzle radii. One small instanced draw, no per-jet light or
// billboard. The white throat falls off much faster than the blue sheath.
const volume = /* wgsl */`
fn gas(p: vec3f, view: vec3f, power: f32, phase: f32) -> vec3f {
  let ray: vec3f = normalize(view);
  let span: f32 = 4.0 + 14.0 * power;
  let extent: vec3f = vec3f(2.4, 2.4, 0.5 * span);
  let rel: vec3f = p - vec3f(0.0, 0.0, extent.z);
  let edges: vec3f = (extent - sign(ray) * rel) / max(abs(ray), vec3f(0.00001));
  let stepSize: f32 = max(0.0, min(edges.x, min(edges.y, edges.z))) / 16.0;
  var light: vec3f = vec3f(0.0);
  for (var i: i32 = 0; i < 16; i++) {
    let q: vec3f = p + ray * ((f32(i) + 0.5) * stepSize);
    let t: f32 = q.z / span;
    let radial: f32 = dot(q.xy, q.xy);
    let flow: f32 = sin(3.0*q.z - phase + 1.8*radial) * sin(1.7*q.z - 0.5*phase);
    let width: f32 = 0.67 + 1.22*t + 0.044*flow;
    let r2: f32 = radial/(width*width);
    // Hot annular layer at the bell lip. Shear broadens and dissolves
    // downstream, leaving only a faint, cool, freely expanding stream.
    let shell: f32 = r2 - 0.87;
    let lip: f32 = exp(-12.0*shell*shell - 12.0*t);
    let core: f32 = exp(-radial*6.8 - t*14.0);
    let mantle: f32 = exp(-r2 - t*4.4);
    let plume: vec3f = vec3f(5.3, 5.2, 4.7)*core + vec3f(0.22, 0.81, 2.25)*lip
      + vec3f(0.09, 0.38, 1.42)*mantle;
    light += plume * ((1.0 - smoothstep(0.51, 1.0, t)) * (1.0 + 0.13*flow));
  }
  return light * (stepSize * power * 0.86);
}
`;

const wgsl = /* wgsl */`
struct Params { tick: f32, }
@group(2) @binding(0) var<uniform> U: Params;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) p: vec3f,
  @location(1) ray: vec3f,
  @location(2) drive: vec2f,
}
@vertex fn vs(@location(0) pos: vec3f, @location(1) x: vec4f, @location(2) y: vec4f,
              @location(3) z: vec4f, @location(4) anchor: vec4f) -> VOut {
  var out: VOut;
  let frameJet = mat3x3f(x.xyz,y.xyz,z.xyz);
  out.p = pos * vec3f(4.8,4.8,4.0+14.0*anchor.w);
  let world = object.modelMatrix * vec4f(frameJet*out.p + anchor.xyz, 1.0);
  let axes = mat3x3f(object.modelMatrix[0].xyz,object.modelMatrix[1].xyz,object.modelMatrix[2].xyz);
  out.ray = (world.xyz - frame.cameraPosition) * (axes*frameJet);
  out.drive = vec2f(anchor.w, anchor.x+anchor.z);
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}
${volume}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  return vec4f(gas(i.p,i.ray,i.drive.x,U.tick+i.drive.y),1.0);
}
`;

function jetMaterial() {
  const uniforms = { tick: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    name: 'Chine gas', uniforms, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 p, ray;
      varying vec2 drive;
      void main() {
        vec4 anchor = instanceMatrix[3];
        mat3 basis = mat3(instanceMatrix);
        p = position*vec3(4.8,4.8,4.0+14.0*anchor.w);
        vec4 world = modelMatrix*vec4(basis*p+anchor.xyz,1.0);
        ray = (world.xyz-cameraPosition)*(mat3(modelMatrix)*basis);
        drive = vec2(anchor.w,anchor.x+anchor.z);
        gl_Position = projectionMatrix*viewMatrix*world;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float tick;
      varying vec3 p, ray;
      varying vec2 drive;
      ${toGLSL(volume)}
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(gas(p,ray,drive.x,tick+drive.y),1.0);
      }`,
  });
  material.userData.wgslWorld = {
    code: wgsl, layout: [['tick','f32']], uniforms, attributes: [['position']],
    phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'back', blend: 'additive' },
  };
  return material;
}

export function createReactionJets(root, group) {
  const jets = [];
  for (const node of root.children) {
    const tag = /^rcs-(brake|(?:up-|down-)?(?:fore|aft))-(port|stbd)$/.exec(node.name);
    if (!tag) continue;
    const side = tag[2] === 'port' ? -1 : 1;
    const brake = tag[1] === 'brake';
    const vertical = tag[1].startsWith('up-') ? 1 : tag[1].startsWith('down-') ? -1 : 0;
    const axis = brake ? new THREE.Vector3(side*.24,0,-1).normalize()
      : new THREE.Vector3(vertical ? 0 : side,vertical,0);
    const rotation = new THREE.Quaternion().setFromUnitVectors(along,axis);
    jets.push({ name: node.name, position: node.position.clone(), radius: node.scale.x,
      axis, rotation, side, vertical, brake, level: 0 });
  }
  if (!jets.length) return null;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry().translate(0,0,.5), jetMaterial(), jets.length);
  mesh.name = 'Chine manoeuvring jets';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  mesh.count = 0;
  group.add(mesh);

  const rates = new THREE.Vector3();
  const previous = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  let mode = '', dockSpeed = 0;
  return {
    jets, mesh, forward: 0,
    // Read motion after integration. The display never writes velocity or
    // orientation. A steady rotation needs no torque; arresting it does.
    update(dt, nav, input, active, air) {
      if (dt <= 0) return;
      const dock = input?.berthSpeed;
      const next = Number.isFinite(dock) ? 'berth' : active ? 'flight' : '';
      const continuous = mode === next && dt < .2;
      mode = next;
      this.forward = 0;
      let pitch = 0, yaw = 0, roll = 0, brake = 0, right = 0, up = 0;
      if (mode === 'flight') {
        const x = input?.angVelX || 0, y = input?.angVelY || 0, z = input?.angVelZ || 0;
        if (continuous) {
          pitch = (x - rates.x) / (dt * 3.2);
          yaw = (y - rates.y) / (dt * 2.6);
          roll = (z - rates.z) / (dt * 4.2);
          // Small counter-burns during assisted braking in vacuum. Discount
          // aerodynamic deceleration and suppress transitions between modes.
          local.subVectors(nav.vel,previous).applyQuaternion(inverse.copy(nav.quat).invert());
          const gain = (1 - clamp(air,0,1)) / (dt * 90);
          brake = clamp(local.z * gain,0,.44);
          right = clamp(local.x * gain,-.32,.32);
          up = clamp(local.y * gain,-.32,.32);
        }
        rates.set(x,y,z);
        previous.copy(nav.vel);
        if (input?.throttle) brake = Math.max(0,-input.throttle);
        if (input?.boosting) brake = 0;
        if (input?.strafe) right = input.strafe;
        this.forward = Math.max(0,input?.throttle || 0);
      } else if (mode === 'berth') {
        if (continuous) {
          brake = clamp((dockSpeed-dock)/(dt*55),0,1);
          this.forward = clamp((dock-dockSpeed)/(dt*30),0,1);
        }
        dockSpeed = dock;
      }
      const tick = mesh.material.uniforms.tick;
      tick.value = (tick.value + dt * 48) % (4*Math.PI);
      let count = 0;
      for (const jet of jets) {
        const fore = jet.position.z < 0 ? 1 : -1;
        const demand = jet.brake ? brake : jet.vertical
          ? -jet.vertical * (up + pitch*fore + roll*jet.side)
          : -jet.side * (right - yaw*fore);
        const target = clamp((demand-.035)/.965,0,1);
        jet.level = mode ? damp(jet.level,target,target > jet.level ? 28 : 15,dt) : 0;
        if (jet.level < .016) continue;
        matrix.compose(jet.position,jet.rotation,scale.setScalar(jet.radius));
        // The shader uses the affine 3x4 only. Pack output in the spare slot.
        matrix.elements[15] = jet.level;
        mesh.setMatrixAt(count++,matrix);
      }
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
