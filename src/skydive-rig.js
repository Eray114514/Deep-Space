import * as THREE from 'three';
import { buildHand } from './weapons/viewmodel-kit.js';
import { SKYDIVE_RIG_LAYER } from './render-layers.js';
import { suitTextiles } from './surface/suit-textiles.js';
import { webgpuPort } from './webgpu/registry.js';

const CELLS = 9;
const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;
const up = new THREE.Vector3(0, 1, 0);
const cameraLocal = new THREE.Quaternion();
const angles = new THREE.Euler(0, 0, 0, 'YXZ');
const segment = new THREE.Object3D();
const delta = new THREE.Vector3();
const tip = new THREE.Vector3();
const junction = new THREE.Vector3();
const ring = new THREE.Vector3();
const shoulder = new THREE.Vector3();
const stowed = new THREE.Vector3();
const grip = new THREE.Vector3();
const gripPoint = new THREE.Vector3(0, -0.026, -0.106);

// Continuous pattern cut across the panels before they are stitched together.
// Keeping the ink in wing UVs makes the registration bend with the fabric.
function makeSailcloth() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 768;
  const g = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const fill = (color, points) => {
    g.fillStyle = color;
    g.beginPath();
    points.forEach(([x, y], i) => i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h));
    g.closePath();
    g.fill();
  };
  g.fillStyle = '#e9ddbb';
  g.fillRect(0, 0, w, h);
  fill('#c5512c', [[0, 0], [1, 0], [1, .66], [.8, .32], [.61, .28], [.43, .57], [.2, .68], [0, 1]]);
  fill('#e9823e', [[0, .72], [.2, .51], [.43, .44], [.61, .23], [.8, .27], [1, .52],
    [1, .62], [.8, .31], [.61, .27], [.43, .51], [.2, .59], [0, .85]]);
  fill('#25323a', [[0, 0], [.13, 0], [.15, .49], [.08, 1], [0, 1]]);
  fill('#25323a', [[.92, 0], [1, 0], [1, 1], [.97, 1], [.9, .42]]);
  g.fillStyle = '#35434a';
  g.fillRect(0, h * .965, w, h * .035);
  // Panel tapes, twin needle tracks and narrow cross-chord reinforcement.
  for (let i = 0; i <= CELLS; i++) {
    const x = i * w / CELLS;
    g.fillStyle = 'rgba(48,38,30,.24)';
    g.fillRect(x - 5, 0, 10, h);
    g.fillStyle = 'rgba(255,241,200,.6)';
    for (let y = 0; y < h; y += 8) {
      g.fillRect(x - 3, y, 1, 5);
      g.fillRect(x + 2, y, 1, 5);
    }
  }
  for (const v of [.06, .38, .78, .95]) {
    g.fillStyle = 'rgba(51,44,33,.3)';
    g.fillRect(0, v * h, w, 2);
    g.fillStyle = 'rgba(255,250,222,.55)';
    g.fillRect(0, v * h + 3, w, 1);
  }
  g.save();
  g.translate(w * .70, h * .82);
  g.scale(1, -1);
  g.fillStyle = '#35434a';
  g.font = 'bold 56px Arial';
  g.fillText('HC / VII', 0, 0);
  g.font = 'bold 15px Arial';
  g.fillText('HALCYON   •   AERO SYSTEMS', 2, 23);
  g.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// s runs from wingtip to wingtip, v from the cell mouth to its trailing hem.
// Each skin billows away from the structural ribs. The mouth stays open and
// the two skins meet at the tail, as on a pressurised double-surface wing.
function wingPoint(out, s, v, skin) {
  const a = s * 2 - 1;
  const arc = a * 0.98;
  const chord = 3.08 - 1.42 * Math.pow(Math.abs(a), 2.8);
  const pocket = Math.pow(Math.abs(Math.sin(Math.PI * CELLS * s)), .73);
  const foil = (1 - v) * (.16 + .26 * Math.sin(Math.PI * Math.sqrt(v)));
  const thickness = foil * (skin > 0 ? .72 + .70 * pocket : .30 + .88 * pocket);
  const profile = .16 * Math.sin(Math.PI * v) - .18 * v + skin * thickness;
  return out.set(4.75 * Math.sin(arc) + profile * Math.sin(arc),
    3.35 * (Math.cos(arc) - 1) + profile * Math.cos(arc),
    (v - .53) * chord + .40 * a * a + .11 * pocket * v * v * v);
}

function wingGeometry() {
  const pos = [], uv = [], shade = [], idx = [];
  function grid(nx, ny, point, flip) {
    const base = pos.length / 3;
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const [s, v, light] = point(i / nx, j / ny);
        pos.push(tip.x, tip.y, tip.z);
        uv.push(s, 1 - v);
        shade.push(light, light, light);
        if (i === nx || j === ny) continue;
        const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        if (flip) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
  }
  for (let cell = 0; cell < CELLS; cell++) {
    for (const skin of [1, -1]) {
      grid(10, 18, (x, v) => {
        const s = (cell + x) / CELLS;
        wingPoint(tip, s, v, skin);
        const fullness = Math.pow(Math.max(0, Math.sin(Math.PI * x)), .5);
        return [s, v, skin > 0 ? .86 + .14 * fullness : .54 + .46 * fullness];
      }, skin < 0);
    }
    // A recessed intake baffle gives the nose real shadow depth.
    grid(10, 1, (x, t) => {
      const s = (cell + x) / CELLS;
      wingPoint(tip, s, .13, 1).lerp(wingPoint(delta, s, .13, -1), t);
      return [s, .02, .065];
    }, false);
  }
  for (let rib = 0; rib <= CELLS; rib++) {
    grid(18, 1, (v, t) => {
      const s = rib / CELLS;
      wingPoint(tip, s, v, 1).lerp(wingPoint(delta, s, v, -1), t);
      return [s, v, .39];
    }, rib === CELLS);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// The foreground jump rig shares the unified LightingFrame (transmitted sun /
// moonlight key, atmospheric sky dome, and ground bounce) with full PBR GGX
// specular, fabric microfiber sheen, glass glare, and backlit nylon optics.
function rigMaterial(light, {
  color = 0xffffff, sail = null, dial = null, glove = false, webbing = false,
  metalness = 0.0, roughness = 0.78, sheen = 0.25,
} = {}) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...light,
      ink: { value: new THREE.Color(color) },
      cloth: { value: glove ? suitTextiles() : sail || dial },
      uMatParams: { value: new THREE.Vector3(metalness, roughness, sheen) },
    },
    defines: {
      ...(sail ? { SAIL: 1 } : {}),
      ...(glove ? { GLOVE: 1 } : {}),
      ...(dial ? { DIAL: 1 } : {}),
      ...(webbing ? { WEBBING: 1 } : {}),
    },
    vertexColors: !!sail || glove || webbing,
    side: sail ? THREE.DoubleSide : THREE.FrontSide,
    vertexShader: `
      #include <common>
      #include <morphtarget_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      varying vec3 nW, tint, pLocal, eyeW;
      varying vec2 tex;
      uniform vec2 brakes;
      #ifdef GLOVE
      uniform vec3 shoulderOffset;
      uniform vec3 sleeveAxis, restShoulder;
      // Rotate a complete cross section from its rest axis onto the new
      // centreline tangent. This preserves both sleeve thickness and lighting.
      vec3 turnSection(vec3 v, vec3 tangent) {
        vec3 k = cross(sleeveAxis, tangent);
        return v + cross(k, v) + cross(k, cross(k, v)) / max(.0001, 1. + dot(sleeveAxis, tangent));
      }
      #endif
      uniform float clock;
      void main() {
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #ifdef GLOVE
        if (uv.x > .082) {
          vec3 wrist = vec3(0., 0., .022);
          float end = length(restShoulder - wrist);
          float t = clamp((uv.x - .082) / (end - .082), 0., 1.);
          vec3 start = wrist + sleeveAxis * .082;
          vec3 elbow = wrist + sleeveAxis * .28;
          vec3 shoulder = restShoulder + shoulderOffset;
          vec3 a = mix(start, elbow, t), b = mix(elbow, shoulder, t);
          vec3 tangent = normalize(b - a);
          vec3 radial = transformed - wrist - sleeveAxis * uv.x;
          transformed = mix(a, b, t) + turnSection(radial, tangent);
          objectNormal = turnSection(objectNormal, tangent);
        }
        #endif
        tex = uv;
        pLocal = position;
        tint = vec3(1.);
        #ifdef USE_COLOR
        tint = color;
        #endif
        #ifdef SAIL
        float tail = smoothstep(.65, 1., 1. - uv.y);
        float brake = mix(brakes.x, brakes.y, smoothstep(.45, .55, uv.x));
        transformed.y += tail * (-brake * .46 + .022 * sin(clock * 7. + position.x * 4.));
        #endif
        #include <defaultnormal_vertex>
        #include <project_vertex>
        nW = inverseTransformDirection(normalize(transformedNormal), viewMatrix);
        eyeW = (vec4(-mvPosition.xyz, 0.0) * viewMatrix).xyz;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D cloth;
      uniform vec3 ink, sun, vertical;
      uniform vec3 uKeyDir, uKeyRadiance, uSkyZenith, uSkyHorizon, uSkyHorizonSun, uGroundBounce;
      uniform vec3 uMatParams;
      uniform float cloud, uNight;
      varying vec3 nW, tint, pLocal, eyeW;
      varying vec2 tex;

      vec3 sampleSkyDome(vec3 d) {
        float elev = dot(d, vertical);
        float sunAz = pow(max(dot(d, sun), 0.0), 2.0);
        vec3 hor = mix(uSkyHorizon, uSkyHorizonSun, sunAz);
        if (elev >= 0.0) {
          return mix(hor, uSkyZenith, pow(clamp(elev, 0.0, 1.0), 0.58));
        }
        return mix(uGroundBounce, hor, exp(elev * 8.0) * 0.36);
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 N = normalize(nW) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = normalize(eyeW);
        vec3 L = normalize(uKeyDir);
        vec3 H = normalize(L + V);

        vec3 base = ink * tint;
        float metal = uMatParams.x;
        float rough = uMatParams.y;
        float sheenAmt = uMatParams.z;
        float ao = 1.0;

        #ifdef DIAL
        vec3 dialTex = texture2D(cloth, tex).rgb;
        base *= dialTex;
        rough = 0.14;
        #endif

        #ifdef SAIL
        base *= texture2D(cloth, tex).rgb;
        vec2 weave = tex * vec2(940., 325.);
        vec2 thread = smoothstep(vec2(.72), vec2(.99), cos(6.28318 * weave));
        base *= 1. - .072 * dot(thread, 1. - smoothstep(vec2(.17), vec2(.55), fwidth(weave)));
        float bay = fract(tex.x * 9. + .5) - .5;
        float tab = min(abs(tex.y - .84), abs(tex.y - .30));
        float tension = exp(-13. * abs(bay) - 9. * tab);
        base *= 1. + .16 * tension * sin(83. * abs(bay) - 62. * tab);
        rough = 0.56;
        sheenAmt = 0.32;
        #endif

        #ifdef GLOVE
        // The grain stays on the cut as the glove closes. Rebuild the tangent
        // frame from the bent surface, with a bounded scale near the silhouette.
        float lock = smoothstep(13.0, 20.0, tint.r);
        float leather = (1.0 - smoothstep(.001, .008, tex.x)) * (1.0 - lock);
        vec2 patternUV = (pLocal.xz + pLocal.yy * vec2(.63, -.8)) * 3.1;
        vec4 scan = texture2D(cloth, patternUV);
        vec2 relief = (mix(scan.rg, scan.ba, leather) * 2.0 - 1.0) * (1.0 - lock);
        vec3 across = cross(dFdy(-eyeW), N);
        vec3 down = cross(N, dFdx(-eyeW));
        vec2 dx = dFdx(patternUV);
        vec2 dy = dFdy(patternUV);
        vec3 T = across * dx.x + down * dy.x;
        vec3 B = across * dx.y + down * dy.y;
        float scale = inversesqrt(max(max(dot(T,T), dot(B,B)), 1e-20));
        N = normalize(N + (T * relief.x + B * relief.y) * scale * 1.22);
        float grain = clamp(relief.x - .73 * relief.y, -.44, .44);
        float twill = sin(630.0 * patternUV.x + 332.0 * patternUV.y);
        grain += .21 * twill * (1.0 - smoothstep(.0012, .005, length(fwidth(patternUV)))) * smoothstep(.046, .065, tex.x);
        float inset = smoothstep(5.5, 9.0, tint.r);
        // Past the cuff it is the suit's own cloth, but for the band sewn on it.
        float sleeve = smoothstep(.066, .069, tex.x)
          * (1.0 - smoothstep(.1195, .1210, tex.x) * (1.0 - smoothstep(.1590, .1605, tex.x)));
        base = mix(base, vec3(.181, .189, .194) * tint.g / 4.56, sleeve);
        base *= vec3(1.13, 1.06, .94) * (1.0 + grain * .69);
        rough = clamp(mix(.84, .61 - .12 * inset, leather) - .42 * lock + .35 * grain, .34, .94);
        sheenAmt = mix(.49, .24, leather) * (1.0 - lock);
        float gap = (tex.x - .082) / .014;
        float cuffCrease = 1.0 - .24 * exp(-gap * gap);
        ao = clamp(cuffCrease * (.78 + .22 * (dot(N, vertical) * .5 + .5)), .45, 1.0);
        #endif

        #ifdef WEBBING
        float rib = sin(pLocal.x * 1600.0 + pLocal.y * 1600.0) * 0.045;
        base *= 1.0 + rib * (1.0 - smoothstep(0.0008, 0.004, length(fwidth(pLocal))));
        rough = 0.86;
        sheenAmt = 0.30;
        #endif

        // Cloud immersion softens direct sunlight into isotropic in-cloud radiance
        vec3 cloudRadi = (uSkyHorizon * 0.72 + uSkyZenith * 0.28) * 1.15;
        vec3 keyRad = uKeyRadiance * (1.0 - cloud * 0.84);

        float ndl = max(dot(N, L), 0.0);
        float ndv = max(dot(N, V), 0.001);
        float ndh = max(dot(N, H), 0.0);
        float vdh = max(dot(V, H), 0.0);

        // GGX Microfacet Direct BRDF
        float a = max(0.045, rough * rough);
        float a2 = a * a;
        float dDenom = ndh * ndh * (a2 - 1.0) + 1.0;
        float D = a2 / max(PI * dDenom * dDenom, 1e-5);
        float k = (rough + 1.0);
        float kG = (k * k) * 0.125;
        float G = (ndv / (ndv * (1.0 - kG) + kG)) * (ndl / (ndl * (1.0 - kG) + kG));
        vec3 F0 = mix(vec3(0.04), base, metal);
        vec3 F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
        vec3 specDirect = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);

        // Energy-conserving diffuse + subtle wrap for cloth microfibers
        vec3 kD = (1.0 - F) * (1.0 - metal);
        float wrapDiff = max((dot(N, L) + 0.12 * sheenAmt) / (1.0 + 0.12 * sheenAmt), 0.0);
        vec3 direct = (kD * base * RECIPROCAL_PI * wrapDiff + specDirect * ndl) * keyRad;

        // Directional Sky/Ground Hemisphere Indirect Diffuse + Specular IBL
        vec3 skyDiffuse = mix(sampleSkyDome(N), cloudRadi, cloud * 0.78);
        vec3 R = reflect(-V, N);
        vec3 envRefl = mix(sampleSkyDome(mix(R, N, rough * rough * 0.7)), cloudRadi, cloud * 0.78);
        vec3 Fenv = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - ndv, 5.0);
        vec3 indirect = (kD * base * skyDiffuse * 0.82 + envRefl * Fenv * mix(0.85, 0.22, rough)) * ao;

        // Cloth microfiber grazing sheen (Charlie-inspired rim scatter)
        float grazing = pow(1.0 - ndv, 3.2);
        vec3 sheenTint = mix(base, vec3(1.0), 0.35);
        vec3 clothSheen = sheenTint * (skyDiffuse * 0.55 + keyRad * (0.14 + 0.28 * max(dot(V, -L), 0.0)))
          * grazing * sheenAmt * ao * 0.45;

        vec3 color = direct + indirect + clothSheen;

        #ifdef SAIL
        // Ripstop nylon backlit subsurface transmission driven strictly by live sun/moon radiance
        float backSun = 0.22 + 0.58 * max(-dot(N, L), 0.0) + 0.25 * pow(max(dot(V, -L), 0.0), 3.0);
        color += base * keyRad * vec3(1.08, 0.96, 0.82) * backSun * 0.36;
        #endif

        #ifdef DIAL
        // Subtle sapphire glass specular reflection + luminous tritium dial markings at night
        float glassFres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
        color += sampleSkyDome(R) * glassFres * 0.65;
        float tickGlow = smoothstep(0.45, 0.85, dot(dialTex, vec3(0.3, 0.5, 0.2)));
        color += dialTex * vec3(0.55, 0.92, 0.78) * tickGlow * uNight * 0.28;
        #endif

        gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
      }`,
  });
  webgpuPort('skydive-rig')?.(material);
  return material;
}

const forearmAxis = [.24, -.51, .83];

function gloveGeometry(side) {
  const socket = new THREE.Vector3();
  const make = (closed) => buildHand({
    mirror: side < 0, forearm: forearmAxis, upperArm: forearmAxis,
    sleeve: .54, shoulderSocket: socket,
    fingers: closed
      ? [[.86, 1.55, .92, .03], [.96, 1.55, 1.0, 0], [1.02, 1.5, 1.05, -.04], [1.12, 1.46, .99, -.075]]
      : [[.12, .12, .13, .16], [.08, .12, .1, .025], [.14, .15, .14, -.09], [.22, .23, .17, -.22]],
    thumb: closed ? [[-.57, -.28, -.77], [.25, -.37, -.90], [.84, -.26, -.47]]
      : [[-.88, -.12, -.43], [-.72, -.24, -.63], [-.63, -.28, -.73]],
  }).fabric;
  const open = make(false), closed = make(true);
  open.morphAttributes.position = [closed.attributes.position];
  open.morphAttributes.normal = [closed.attributes.normal];
  open.userData.shoulderSocket = socket;
  return open;
}

function toggleGeometry() {
  // A continuous folded tape with a reinforced grip and a narrow stitch line
  // along each selvage. Its loaded eye and the last brake-line segment coincide.
  const profile = [[-.059, .003], [-.036, 0], [.036, 0], [.059, .003], [.063, .021],
    [.055, .057], [.030, .090], [0, .099], [-.030, .090], [-.055, .057], [-.063, .021]];
  const path = new THREE.CatmullRomCurve3(profile.map(([x, y]) => new THREE.Vector3(x, y, 0)), true);
  const cross = [[-1, 0, .46], [-.92, 1, .78], [-.76, 1, 1.32], [-.62, 1, .82],
    [.62, 1, .82], [.76, 1, 1.32], [.92, 1, .78], [1, 0, .46], [.86, -1, .74], [-.86, -1, .74]];
  const pos = [], colors = [], idx = [];
  for (let i = 0; i < 80; i++) {
    const p = path.getPoint(i / 80), tangent = path.getTangent(i / 80);
    for (let j = 0; j < cross.length; j++) {
      const [u, z, shade] = cross[j];
      const offset = u * (p.y < .010 ? .008 : .0055);
      pos.push(p.x - tangent.y * offset, p.y + tangent.x * offset, z * .0026);
      const bartack = p.y < .012 && Math.abs(p.x) > .030 && Math.cos(p.x * 4500) > -.15 ? .5 : 1;
      colors.push(shade * bartack, shade * bartack, shade * bartack);
      const a = i * cross.length + j, b = i * cross.length + (j + 1) % cross.length;
      const c = ((i + 1) % 80) * cross.length + j, d = ((i + 1) % 80) * cross.length + (j + 1) % cross.length;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function wristAltimeter(light, hand) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 384;
  const g = canvas.getContext('2d');
  g.translate(192, 192);
  g.fillStyle = '#242b2b';
  g.fillRect(-192, -192, 384, 384);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let tick = 0; tick < 60; tick++) {
    const angle = tick / 60 * Math.PI * 2;
    const major = tick % 5 === 0;
    g.save();
    g.rotate(angle);
    g.fillStyle = tick < 5 ? '#ec854f' : '#eee8cc';
    g.fillRect(major ? -3 : -2, -171, major ? 6 : 4, major ? 26 : 12);
    g.restore();
    if (major) {
      g.fillStyle = '#eee8cc';
      g.font = 'bold 36px Arial';
      g.fillText(String(tick / 5), Math.sin(angle) * 117, -Math.cos(angle) * 117);
    }
  }
  g.fillStyle = '#c1c8bd';
  g.font = 'bold 19px Arial';
  g.fillText('km AGL', 0, 57);
  const dial = new THREE.CanvasTexture(canvas);
  dial.colorSpace = THREE.SRGBColorSpace;
  dial.anisotropy = 4;
  const mount = new THREE.Group();
  const axis = new THREE.Vector3().fromArray(forearmAxis);
  axis.x *= -1;
  mount.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.normalize());
  mount.position.set(0, 0, .022);
  hand.add(mount);
  const caseMat = rigMaterial(light, { color: 0x343d42, metalness: 0.72, roughness: 0.34, sheen: 0.0 });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(.043, .042, .029, 24, 1, true), caseMat);
  band.rotation.x = Math.PI / 2;
  band.scale.z = .87;
  band.position.z = .063;
  mount.add(band);
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(.039, .044, .017, 36), caseMat);
  housing.scale.setScalar(.72);
  housing.position.set(0, .037, .063);
  mount.add(housing);
  const face = new THREE.Mesh(new THREE.CircleGeometry(.035, 48), rigMaterial(light, { dial }));
  face.rotation.x = -Math.PI / 2;
  face.position.y = .0087;
  housing.add(face);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-.0032,-.006,0,.0032,-.006,0,.0006,.029,0], 3));
  geo.computeVertexNormals();
  const needle = new THREE.Mesh(geo, rigMaterial(light, { color: 0xfaa158 }));
  needle.position.z = .00065;
  face.add(needle);
  return { needle, dial };
}

function connectors(geometry, material, maxCount) {
  webgpuPort('skydive-rig')?.(material, { instanced: true, hasColor: Boolean(geometry.attributes.color) });
  const mesh = new THREE.InstancedMesh(geometry, material, maxCount);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  return mesh;
}

function connect(batch, a, b, width, depth = width) {
  delta.subVectors(b, a);
  const length = delta.length();
  if (length < .00001) return;
  segment.position.addVectors(a, b).multiplyScalar(.5);
  segment.quaternion.setFromUnitVectors(up, delta.multiplyScalar(1 / length));
  segment.scale.set(width, length, depth);
  segment.updateMatrix();
  batch.setMatrixAt(batch.count++, segment.matrix);
}

export function createSkydiveRig() {
  const root = new THREE.Group();
  root.name = 'halcyon-jump-harness';
  root.visible = false;
  const canopy = new THREE.Group();
  const wing = new THREE.Group();
  canopy.add(wing);
  root.add(canopy);
  const light = {
    sun: { value: new THREE.Vector3(.4, .8, .3).normalize() },
    vertical: { value: up.clone() },
    uKeyDir: { value: new THREE.Vector3(.4, .8, .3).normalize() },
    uKeyRadiance: { value: new THREE.Color(2.4, 2.2, 1.9) },
    uSkyZenith: { value: new THREE.Color(0.22, 0.42, 0.82) },
    uSkyHorizon: { value: new THREE.Color(0.58, 0.74, 0.94) },
    uSkyHorizonSun: { value: new THREE.Color(0.86, 0.88, 0.96) },
    uGroundBounce: { value: new THREE.Color(0.14, 0.16, 0.12) },
    uNight: { value: 0 },
    cloud: { value: 0 },
    brakes: { value: new THREE.Vector2() },
    clock: { value: 0 },
  };
  const sail = makeSailcloth();
  const fabric = new THREE.Mesh(wingGeometry(), rigMaterial(light, { sail, roughness: 0.56, sheen: 0.32 }));
  fabric.name = 'nine-cell-ram-air-wing';
  wing.add(fabric);
  const toggleMat = rigMaterial(light, { color: 0xdf9d39, webbing: true, roughness: 0.86, sheen: 0.30 });
  toggleMat.side = THREE.DoubleSide;
  const tape = toggleGeometry();
  const cutWebbing = new THREE.BoxGeometry(1, 1, 1);
  const lines = connectors(new THREE.CylinderGeometry(.5, .5, 1, 5), rigMaterial(light, { color: 0xbdb6a2, roughness: 0.82, sheen: 0.28 }), 96);
  const straps = connectors(cutWebbing, rigMaterial(light, { color: 0x333d40, webbing: true, roughness: 0.88, sheen: 0.25 }), 8);
  const hardware = rigMaterial(light, { color: 0xa8ada8, metalness: 0.88, roughness: 0.28, sheen: 0.0 });
  const link = new THREE.TorusGeometry(.025, .004, 6, 16);
  canopy.add(lines, straps);
  const arms = [-1, 1].map(side => {
    const gloveMat = rigMaterial(light, { glove: true, color: 0x191c20 });
    gloveMat.uniforms.shoulderOffset = { value: new THREE.Vector3() };
    const hand = new THREE.Mesh(gloveGeometry(side), gloveMat);
    gloveMat.uniforms.restShoulder = { value: hand.geometry.userData.shoulderSocket };
    gloveMat.uniforms.sleeveAxis = { value: new THREE.Vector3(side * forearmAxis[0], forearmAxis[1], forearmAxis[2]).normalize() };
    hand.name = side < 0 ? 'jump-glove-left' : 'jump-glove-right';
    root.add(hand);
    const toggle = new THREE.Mesh(tape, toggleMat);
    toggle.name = side < 0 ? 'jump-toggle-left' : 'jump-toggle-right';
    canopy.add(toggle);
    const rings = [0, 1].map(() => {
      const mesh = new THREE.Mesh(link, hardware);
      mesh.scale.set(.70, 1, 1);
      canopy.add(mesh);
      return mesh;
    });
    return { side, hand, toggle, rings };
  });
  const altimeter = wristAltimeter(light, arms[0].hand);
  root.traverse(o => o.layers.set(SKYDIVE_RIG_LAYER));
  const lineEnd = new THREE.Vector3();
  const crossbar = new THREE.Vector3(), tapeUp = new THREE.Vector3(), face = new THREE.Vector3();
  const tapeFrame = new THREE.Matrix4(), loop = new THREE.Vector3();
  const inverseHand = new THREE.Quaternion();
  const pointInRig = (point, mesh) => point.applyQuaternion(mesh.quaternion).add(mesh.position);
  const attach = (out, s, v) => wingPoint(out, s, v, -1).multiply(wing.scale)
    .applyQuaternion(wing.quaternion).add(wing.position);

  function update(ctl, bodyQuat, aspect, lightingFrame = null) {
    root.visible = true;
    root.quaternion.copy(ctl.planet.frameOrientation).multiply(bodyQuat);
    cameraLocal.copy(bodyQuat).invert().multiply(ctl.quat);
    const t = ctl.deployT;
    const loaded = smooth(t, .20, .88);
    const takeGrip = smooth(t, .24, .58);
    const closeFingers = smooth(t, .56, .69);
    const pullDown = smooth(t, .69, .97);
    canopy.visible = ctl.phase === 'canopy';
    const lf = lightingFrame || ctl.lightingFrame || null;
    if (lf) {
      light.vertical.value.copy(lf.worldUp);
      light.sun.value.copy(lf.sunDirectionWorld);
      light.uKeyDir.value.copy(lf.keyDirectionWorld);
      light.uKeyRadiance.value.copy(lf.keyColor).multiplyScalar(lf.keyIntensity * 0.85);
      light.uSkyZenith.value.copy(lf.skyZenith).multiplyScalar(1.25);
      light.uSkyHorizon.value.copy(lf.skyHorizon).multiplyScalar(1.25);
      light.uSkyHorizonSun.value.copy(lf.skyHorizonSun).multiplyScalar(1.30);
      light.uGroundBounce.value.copy(lf.groundBounce).multiplyScalar(1.35);
      light.uNight.value = lf.night;
    } else {
      light.vertical.value.copy(ctl.posLocal).normalize().applyQuaternion(ctl.planet.frameOrientation);
      if (ctl.planet.sunDirWorld) light.sun.value.copy(ctl.planet.sunDirWorld);
      const elev = light.vertical.value.dot(light.sun.value);
      const day = smooth(elev, -.14, .28);
      light.uKeyDir.value.copy(light.sun.value);
      light.uKeyRadiance.value.setRGB(2.4, 2.2, 1.9).multiplyScalar(day);
      light.uSkyZenith.value.setRGB(0.18, 0.36, 0.72).multiplyScalar(day + 0.04);
      light.uSkyHorizon.value.setRGB(0.48, 0.64, 0.84).multiplyScalar(day + 0.05);
      light.uSkyHorizonSun.value.setRGB(0.75, 0.78, 0.88).multiplyScalar(day + 0.05);
      light.uGroundBounce.value.setRGB(0.14, 0.15, 0.12).multiplyScalar(day + 0.04);
      light.uNight.value = 1 - day;
    }
    light.clock.value = ctl.time;
    light.cloud.value = ctl.cloud || 0;
    altimeter.needle.rotation.z = -Math.PI * 2 * Math.min(ctl.agl / 12000, .995);
    light.brakes.value.set(ctl.brakeLeft, ctl.brakeRight);
    const span = .09 + .91 * smooth(t, .18, .95);
    wing.scale.set(span, .38 + .62 * loaded, .25 + .75 * smooth(t, .12, .76));
    wing.position.set(.14 * Math.sin(Math.PI * t * 2) * (1 - t),
      1.65 + 3.94 * smooth(t, 0, .62), -.44 - .72 * loaded);
    wing.rotation.z = -.12 * (ctl.brakeRight - ctl.brakeLeft);
    // After touchdown the depressurised wing stalls and trails overhead behind
    // the jumper as they run forward out of the harness and release the toggles.
    const collapse = ctl.collapse || 0;
    const release = smooth(collapse, 0, .28);
    const stall = smooth(collapse, 0, .92);
    if (collapse > 0) {
      wing.scale.x *= 1 - .35 * stall;
      wing.scale.y *= 1 - .60 * stall;
      wing.scale.z *= 1 - .35 * stall;
      wing.position.y = lerp(wing.position.y, 1.5, stall * stall);
      wing.position.z = lerp(wing.position.z, 3.8, stall);
      wing.rotation.x = .85 * stall;
      canopy.visible = canopy.visible && collapse < .98;
    } else {
      wing.rotation.x = 0;
    }
    lines.count = straps.count = 0;
    const width = Math.min(1, aspect / 1.38);
    // Arms and hands stay anchored to the skydiver's body/harness attitude so
    // looking up, down or sideways with the camera never waves the hands around.
    for (const { side, hand, toggle, rings } of arms) {
      const brake = side < 0 ? ctl.brakeLeft : ctl.brakeRight;
      const buffet = .35 * Math.sin(ctl.time * 7.3 + side) + .65 * Math.sin(ctl.time * 3.9 + side * 2);
      const flutter = buffet * Math.min(1, ctl.airspeed / 100) * (1 - loaded);
      const tuck = ctl.dive;
      const handlePull = side > 0 ? Math.sin(Math.PI * smooth(t, 0, .32)) : 0;
      const x = lerp(.35 - .038 * tuck, .314, loaded) * width;
      const y = lerp(-.19 - .018 * tuck, -.008 - .16 * brake, loaded);
      const z = lerp(-.415 + .029 * tuck, -.46 + .035 * brake, loaded);
      // Ramp run pumps the arms; the leap throws both hands forward with a
      // subtle stride stagger, then they sweep out into the stable belly arch.
      const time = ctl.time;
      const pump = time < 0
        ? Math.sin(time * 15 + (side > 0 ? Math.PI : 0)) * smooth(time, -.65, -.42) * (1 - smooth(time, -.16, 0))
        : 0;
      const leap = smooth(time, -.10 + .035 * side, .16 + .045 * side) * (1 - smooth(time, .42, 1.05));
      const reach = leap * (1 - loaded);
      const swing = smooth(time, .30 + .05 * side, 1.30 + .07 * side);
      const flail = Math.sin(time * 8.6 + side * 1.7) * Math.sin(Math.PI * smooth(time, .05, 1.4)) * (1 - loaded);
      const settle = Math.sin(Math.PI * smooth(time, .19, 1.12)) * (1 - loaded);
      hand.position.set(side * (x - .095 * (1 - swing) - .14 * reach - .07 * handlePull + .02 * flail),
        y - .30 * (1 - swing) + .27 * reach + .046 * settle + .012 * flutter + .03 * flail
          + .04 * pump - .18 * handlePull,
        z + .15 * (1 - swing) - .17 * reach - .045 * settle + .07 * pump + .12 * handlePull);
      angles.set(lerp(.54 + .12 * tuck, .91, loaded) + .07 * flutter - .26 * reach,
        side * lerp(.58 + .09 * tuck, .18, loaded) * (1 - .52 * reach),
        side * lerp(.50, .27, loaded) * (1 - .45 * reach));
      hand.quaternion.setFromEuler(angles);
      hand.morphTargetInfluences[0] = (1 - release) * (closeFingers + (1 - closeFingers)
        * Math.max(handlePull * .78, tuck * .23 + .33 * (1 - swing) + .24 * reach));
      // Reach to the stowed toggle, close the fingers, then draw it down.
      // From contact onward the grip and webbing have one shared position.
      grip.copy(gripPoint).applyQuaternion(hand.quaternion);
      const rear = rings[1].position;
      const slack = .055 * (1 - loaded);
      const riserBack = 1.15 * stall;
      const riserY = .22 * stall - .45 * stall * stall;
      const riserWide = 1 + .16 * stall;
      // The steering loops hang inboard on their own brake leaders. Leave
      // room for the full glove and loop as the palm approaches from below.
      rings[0].position.set(side * (.39 * width + .125) * riserWide, .25 - slack + riserY, -.67 + riserBack);
      rear.set(side * (.36 * width + .125) * riserWide, .20 - slack + riserY, -.61 + riserBack);
      stowed.set(side * .264 * width * riserWide, .12 - slack + riserY, -.55 + riserBack);
      hand.position.lerp(delta.copy(stowed).sub(grip), takeGrip * (1 - pullDown));
      // Approach from the back of the glove so the extended fingertips sweep
      // past the face of the loop before curling around its lower edge.
      delta.set(0, .08 * Math.sin(Math.PI * takeGrip), 0).applyQuaternion(hand.quaternion);
      hand.position.add(delta);
      hand.visible = release < .88 && !root.userData.external;
      if (release > 0) {
        // Let go: the gloves drop cleanly below the lower frame before the rifle rises.
        hand.position.x += side * .06 * release;
        hand.position.y -= .72 * release;
        hand.position.z += .14 * release;
      }
      if (t < .58) toggle.position.copy(stowed);
      const offset = hand.material.uniforms.shoulderOffset.value;
      offset.set(side * .23 * width, -.32, .16);
      delta.set(0, 0, 1).applyQuaternion(cameraLocal);
      const deficit = .16 - offset.dot(delta);
      if (deficit > 0) {
        const horizSq = delta.x * delta.x + delta.z * delta.z;
        const horizWeight = delta.y > 0 ? smooth(horizSq, .25, .55) : 0;
        if (horizWeight > 0) {
          // Keep the shoulder below eye level on shallow-to-moderate downward looks
          // while blending smoothly back toward view-normal on steep straight-down
          // freefall looks so the sleeve never snaps or stretches across -60 deg.
          const horizScale = 1 - horizWeight + horizWeight / horizSq;
          offset.x += delta.x * horizScale * deficit;
          offset.y += delta.y * (1 - horizWeight) * deficit;
          offset.z += delta.z * horizScale * deficit;
        } else {
          offset.addScaledVector(delta, deficit);
        }
      }
      offset.sub(hand.position).applyQuaternion(inverseHand.copy(hand.quaternion).invert())
        .sub(hand.geometry.userData.shoulderSocket);
      if (!canopy.visible) continue;

      // Four risers lead from the harness to metal links, then cascade into
      // two ranks of suspension lines. All anchors share the inflating wing.
      for (let row = 0; row < 2; row++) {
        const r = rings[row];
        if (root.userData.external) shoulder.set(side * .155, -.26, .06 + row * .04);
        else shoulder.set(side * (.31 * width + .125), -.35, .12 + row * .04);
        ring.copy(r.position);
        connect(straps, shoulder, ring, .027, .005);
        for (let pair = 0; pair < 3; pair++) {
          const s = Math.min(4.25, pair * 2 + .5) / CELLS;
          const across = side < 0 ? s : 1 - s;
          const v = row ? .70 : .16;
          attach(junction, across, v).lerp(ring, .54);
          connect(lines, ring, junction, .008);
          for (let j = 0; j < 2; j++) {
            const rib = Math.min(4.5, pair * 2 + j) / CELLS;
            attach(lineEnd, side < 0 ? rib : 1 - rib, v);
            connect(lines, junction, lineEnd, .0052);
          }
        }
      }

      // Initially stowed on the rear riser, the webbing comes into the
      // curled palm as the fingers close. Its brake line stays reeved above.
      grip.copy(gripPoint);
      pointInRig(grip, hand);
      if (t >= .58) toggle.position.copy(grip).lerp(stowed, release);
      crossbar.set(1, 0, 0).applyQuaternion(hand.quaternion);
      // The brake line can change direction at the stitched eye. Once
      // gripped, the loop stays on the fingertip side of the crossbar.
      tapeUp.set(0, -.44, -.898).normalize().applyQuaternion(hand.quaternion);
      face.crossVectors(crossbar, tapeUp);
      toggle.quaternion.setFromRotationMatrix(tapeFrame.makeBasis(crossbar, tapeUp, face));
      loop.copy(toggle.position).addScaledVector(tapeUp, .099);
      connect(lines, loop, rear, .004);
      attach(junction, side < 0 ? .2 : .8, .94).lerp(rear, .48);
      connect(lines, rear, junction, .006);
      for (const s of [.06, .19, .32]) {
        attach(lineEnd, side < 0 ? s : 1 - s, .94);
        lineEnd.y -= brake * .38 * wing.scale.y;
        connect(lines, junction, lineEnd, .0045);
      }
    }
    lines.instanceMatrix.needsUpdate = straps.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    const resources = new Set([sail, altimeter.dial]);
    root.traverse(o => {
      if (!o.isMesh) return;
      resources.add(o.geometry);
      resources.add(o.material);
      if (o.isInstancedMesh) resources.add(o);
    });
    for (const resource of resources) resource.dispose();
  }
  return { root, canopy, hands: arms.map(arm => arm.hand), update, dispose };
}
