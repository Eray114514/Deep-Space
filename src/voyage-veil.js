// The sky a voyage flies through: light smeared along the heading into soft,
// quiet bands that stream aft, near ones fast and far ones slow. It fills the
// background only. Worlds are drawn in front of it, so the destination hangs
// clean in the dark at the vanishing point. Speed comes from this broad flow
// and a handful of needles (voyage-wake.js), not from a fan of lines.
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { toGLSL } from './halcyon/ship/exhaust-shader.js';
import { webgpuPort } from './webgpu/registry.js';

export const VEIL_LAYOUT = [
  ['uTime', 'vec4f'],   // travel, entry front, exit front, strength
  ['uMood', 'vec4f'],   // surge, pace, voyage seed, radians per pixel
  ['uSunA', 'vec4f'],   // direction in the tunnel frame, strength
  ['uSunB', 'vec4f'],
  ['uTintA', 'vec4f'],
  ['uTintB', 'vec4f'],
  ['uGear', 'vec4f'],   // steps, frame offset of the dither
];

/* d: view direction, nose at -Z. gx, gy: how it changes over one pixel.
   The light is marched outward through the space round the heading. A place in
   it is an angle, a distance along the way and a radius; what is near streams
   past, what is far hardly moves, and each bank shades those behind it.
   `noiseAt` is the backend's texture fetch. */
export const veilSource = /* wgsl */`
fn veilLight(d: vec3f, gx: vec3f, gy: vec3f, dither: f32) -> vec4f {
  let strength: f32 = U.uTime.w;
  let surge: f32 = U.uMood.x;
  let pace: f32 = U.uMood.y;
  let rho: f32 = max(.0015, length(d.xy));
  let angle: f32 = atan2(d.y, d.x)*.15915494 + .5;
  let ahead: f32 = -d.z/rho;
  // Analytic gradients: no seam where the angle wraps, no sparkle at the eye.
  let k: f32 = 1.0/(rho*rho);
  let dx: vec2f = vec2f((d.x*gx.y - d.y*gx.x)*k*.15915494, -gx.z/rho + d.z*(d.x*gx.x + d.y*gx.y)*k/rho);
  let dy: vec2f = vec2f((d.x*gy.y - d.y*gy.x)*k*.15915494, -gy.z/rho + d.z*(d.x*gy.x + d.y*gy.y)*k/rho);
  // 0 dead ahead, 1 dead astern.
  let polar: f32 = acos(clamp(-d.z, -1.0, 1.0))*.31830989;
  let eye: f32 = .50 + .50*smoothstep(.0, .62, rho);

  // Night blue, steel and violet; now and then one sector runs cyan.
  let slate: vec3f = vec3f(.125, .165, .330);
  let steel: vec3f = vec3f(.050, .140, .420);
  let teal: vec3f = vec3f(.050, .235, .360);
  let mauve: vec3f = vec3f(.255, .135, .430);

  let steps: i32 = i32(U.uGear.x);
  let grow: f32 = pow(46.0, 1.0/U.uGear.x);
  let share: f32 = 20.0/U.uGear.x;
  var radius: f32 = .30*pow(grow, dither);
  var clear: f32 = 1.0;
  var light: vec3f = vec3f(0.0);
  var silk: f32 = 0.0;
  for (var i: i32 = 0; i < steps; i++) {
    let deep: f32 = log(radius);
    let along: f32 = ahead*radius + U.uTime.x;
    // Banks lean over with distance, so near and far never line up into rays.
    let turn: f32 = angle + .090*deep + U.uMood.z;
    let at: vec2f = vec2f(turn, along*.0265 + .27*deep);
    let ax: vec2f = vec2f(dx.x, dx.y*radius*.0265);
    let ay: vec2f = vec2f(dy.x, dy.y*radius*.0265);
    let bank: vec4f = noiseAt(at, ax, ay);
    let grain: vec4f = noiseAt(vec2f(turn*2.0 - .23*deep + .4, along*.047 - .41*deep), ax*vec2f(2.0, 1.77), ay*vec2f(2.0, 1.77));
    let mass: f32 = .56*bank.x + .30*bank.y + .14*grain.x;
    // Beams stand apart, with black between them.
    let dens: f32 = smoothstep(.50, .84, mass + .16*(grain.w - .5))*(.12 + 1.75*grain.z*grain.z);
    if (dens > .004) {
      // How much of the bank stands between this place and the suns.
      let lean: f32 = (d.x*U.uSunA.y - d.y*U.uSunA.x)/rho;
      let shade: vec4f = noiseAt(at + vec2f(.030*lean, .010*U.uSunA.z), ax*2.0, ay*2.0);
      let lit: f32 = exp(-2.6*smoothstep(.38, .80, .62*shade.x + .38*shade.y));
      let mu: f32 = max(0.0, dot(d, U.uSunA.xyz));
      let mv: f32 = max(0.0, dot(d, U.uSunB.xyz));
      let sun: vec3f = U.uTintA.xyz*U.uSunA.w*(.20 + .55*mu*mu + 1.5*pow(mu, 9.0)) + U.uTintB.xyz*U.uSunB.w*(.20 + .55*mv*mv + 1.5*pow(mv, 9.0));
      var hue: vec3f = mix(slate, steel, smoothstep(.38, .74, bank.x));
      hue = mix(hue, teal, smoothstep(.50, .80, bank.y)*.85);
      hue = mix(hue, mauve, (1.0 - smoothstep(.16, .46, grain.x))*.70);
      hue = mix(hue, vec3f(.10, .29, .60), .35*(1.0 - eye) + .34*surge);
      let glow: vec3f = hue*(.72 + .34*pace + .22*surge)*(.30 + 1.15*lit) + sun*lit*.30;
      // Space thins out where it runs on ahead.
      let part: f32 = dens*share*.20*(.35 + .65*eye);
      light = light + clear*glow*part;
      silk = silk + clear*part*grain.z;
      clear = clear*exp(-part*1.15);
    }
    radius = radius*grow;
  }

  // It opens from the vanishing point and closes the same way, ragged by bank.
  let edge: vec4f = noiseAt(vec2f(angle + U.uMood.z, U.uTime.x*.004), dx*vec2f(1.0, 0.0), dy*vec2f(1.0, 0.0));
  let rag: f32 = .16*(edge.y - .5) + .06*(edge.z - .5);
  let enter: f32 = 1.0 - smoothstep(U.uTime.y - .20, U.uTime.y, polar + rag);
  let leave: f32 = smoothstep(U.uTime.z - .24, U.uTime.z, polar + rag);
  let on: f32 = strength*enter*leave*(.45 + .55*smoothstep(.0, .30, rho));
  let brink: f32 = (polar + rag - U.uTime.y + .12)*8.5;
  let lip: f32 = strength*surge*leave*exp(-brink*brink)*(1.0 - clear)*(.4 + 1.4*edge.z);
  // Kept low: the ship, the needles and the destination are what is bright.
  light = light*on*(1.0 + .5*silk)*.150 + vec3f(.26, .52, 1.0)*lip*.055;
  // It has some body: the still stars behind it sink away.
  return vec4f(light, on*(1.0 - clear*(1.0 - .35*eye)));
}
`;

/* Tileable, x round the heading, y along it: broad sectors, beams and silk,
   all drawn out along the way, and one even, curdled field for plasma. */
let shared = null;
export function voyageNoise() {
  if (shared) return shared;
  const w = 256, h = 256, data = new Uint8Array(w * h * 4);
  const hash = (x, y, seed) => {
    let n = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  // [round, along, weight]
  const fields = [
    [[4, 2, .55], [9, 4, .30], [19, 7, .15]],
    [[14, 1, .45], [31, 2, .33], [61, 3, .22]],
    [[37, 1, .40], [73, 2, .35], [121, 3, .25]],
    [[6, 6, .52], [12, 12, .27], [25, 25, .14], [49, 49, .07]],
  ];
  fields.forEach((octaves, channel) => {
    const plane = new Float32Array(w * h);
    octaves.forEach(([fx, fy, weight], o) => {
      const seed = 211 + channel * 23 + o * 7;
      for (let j = 0; j < h; j++) {
        const y = j / h * fy, y0 = Math.floor(y), ty = fade(y - y0), y1 = (y0 + 1) % fy;
        for (let i = 0; i < w; i++) {
          const x = i / w * fx, x0 = Math.floor(x), tx = fade(x - x0), x1 = (x0 + 1) % fx;
          const a = hash(x0, y0, seed), b = hash(x1, y0, seed), c = hash(x0, y1, seed), d = hash(x1, y1, seed);
          plane[j * w + i] += weight * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
        }
      }
    });
    let lo = 1, hi = 0;
    for (const v of plane) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let k = 0; k < plane.length; k++) data[k * 4 + channel] = Math.round(255 * (plane[k] - lo) / (hi - lo));
  });
  shared = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  shared.wrapS = shared.wrapT = THREE.RepeatWrapping;
  shared.magFilter = THREE.LinearFilter;
  shared.minFilter = THREE.LinearMipmapLinearFilter;
  shared.generateMipmaps = true;
  shared.anisotropy = 8;
  shared.colorSpace = THREE.NoColorSpace;
  shared.name = 'voyage noise';
  shared.needsUpdate = true;
  return shared;
}

export const layoutGLSL = layout => layout.map(([name]) => `uniform vec4 ${name};`).join('\n');
const FORWARD = new THREE.Vector3(0, 0, -1), _axis = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3();

export function createVoyageVeil(scene) {
  const uniforms = { uNoise: { value: voyageNoise() } };
  for (const [name] of VEIL_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const [time, mood, sunA, sunB, tintA, tintB, gear] = VEIL_LAYOUT.map(([name]) => uniforms[name].value);
  const material = new THREE.ShaderMaterial({
    name: 'voyage veil',
    uniforms,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uNoise;
      ${layoutGLSL(VEIL_LAYOUT)}
      varying vec3 vDir;
      vec4 noiseAt(vec2 uv, vec2 dx, vec2 dy) { return textureGrad(uNoise, uv, dx, dy); }
      ${toGLSL(veilSource).replaceAll('atan2(', 'atan(')}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 d = normalize(vDir);
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uGear.y, vec2(.06711056, .00583715))));
        gl_FragColor = veilLight(d, dFdx(d), dFdy(d), grain);
      }`,
    transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.BackSide,
  });
  webgpuPort('voyage-veil')?.(material);
  // Beyond every world of the system and inside the far plane.
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.name = 'Voyage veil';
  mesh.scale.setScalar(1.1e11);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = -6; // after the stars, before suns, air and clouds
  scene.add(mesh);
  gear.x = 30;
  let enter = 0, leave = 0, last = null, frame = 0;
  return {
    mesh,
    /** How finely the volume is marched. */
    set steps(n) { gear.x = n; },
    /** Runs once the camera is final. axis: world heading. suns: [{ direction, color }] */
    update(dt, voyage, { camera, axis, suns = [] }) {
      if (!voyage && !(leave > 0 && leave < 1.5)) { mesh.visible = false; enter = leave = 0; last = null; return; }
      if (voyage && voyage !== last) {
        last = voyage;
        enter = leave = 0;
        mesh.quaternion.setFromUnitVectors(FORWARD, axis);
        time.x = 0;
        mood.z = (Math.abs(axis.x * 7.13 + axis.y * 3.71 + axis.z * 5.17)) % 1;
      }
      // Carry the frame along the curve, so the bands never roll with the ship.
      _axis.copy(FORWARD).applyQuaternion(mesh.quaternion);
      mesh.quaternion.premultiply(_q.setFromUnitVectors(_axis, axis)).normalize();
      mesh.position.copy(camera.position);
      const { surge = 0, pace = 0, deep = 0, phase, released = true } = voyage || {};
      const running = voyage && phase === 'run' && !released;
      if (running) enter = Math.min(1.6, enter + dt * (.5 + 2.4 * enter));
      if (!running && enter > 0) leave = Math.min(1.6, Math.max(leave, .02) + dt * (voyage?.plan?.dash ? 2.6 + 7 * leave : .55 + 1.9 * leave));
      time.x += dt * (2.2 + 9.5 * pace + 9 * surge);
      time.y = enter; time.z = leave; time.w = Math.min(1, enter * 4) * (1 - .92 * deep);
      mood.x = surge; mood.y = pace;
      frame = (frame + 1) % 64;
      gear.y = 5.588238 * frame;
      _q.copy(mesh.quaternion).invert();
      [[sunA, tintA], [sunB, tintB]].forEach(([dir, tint], i) => {
        const sun = suns[i];
        dir.w = sun ? 1 : 0;
        if (!sun) return;
        _v.copy(sun.direction).applyQuaternion(_q);
        dir.set(_v.x, _v.y, _v.z, 1 / suns.length);
        tint.set(sun.color.r, sun.color.g, sun.color.b, 0);
      });
      mesh.visible = true; // drawn dark while charging, so its pipeline is ready for the jump
    },
    dispose() { scene.remove(mesh); mesh.geometry.dispose(); material.dispose(); },
  };
}
