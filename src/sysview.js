// The interactive survey chart uses the same systems and ephemerides as flight.
import * as THREE from 'three';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { makeRng, strHash32 } from './rng.js';
import { orbitalPosition, orientationAt } from './astronomy.js';
import { chartMaterial, giantClouds, photosphere, corona, previewPrograms } from './sysview-materials.js';
import { giantAtlas } from './webgpu/world/giant-atlas.js';
import { weatherTexture } from './giant-deck.js';
import { computeBlackHoleBasis, makeBlackHoleVolumeMaterial } from './black-hole.js';
import { resolveRingSpec, RING_PROFILE_GLSL } from './rings.js';
import { CHART_FOV, openingView, chartOrbits, moonLanes, moonRadius, planetRadius } from './sysview-layout.js';
import { ChartGlobe } from './atlas/chart-globe.js';
import { isChinese } from './i18n/index.js';
import { localName } from './i18n/names.js';

const ORBIT_PLANE_Y = 0.18;
const STAR_CENTER_Y = 1.12;
const NEAREST = 1.36;       // from the centre of a globe, in its radii
const _spot = new THREE.Vector3(), _turned = new THREE.Quaternion();

// ---------------------------------------------------------------------------
function makeRadialTexture(size = 512, inner = '#fff', mid = 'rgba(255,170,60,.55)', outer = 'rgba(255,120,20,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.18, mid);
  g.addColorStop(1, outer);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
function ringMaterial(spec, innerR, outerR, radius, lights) {
  return new THREE.ShaderMaterial({
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    uniforms: {
      uInnerR: { value: innerR }, uPlanet: { value: radius }, uLight: lights,
      uOuterR: { value: outerR },
      uOpticalDepth: { value: spec.opticalDepth },
      uIceFraction: { value: spec.iceFraction },
      uSeed: { value: spec.seed },
      uGaps: { value: new THREE.Vector2(spec.gaps[0], spec.gaps[1]) },
    },
    vertexShader: `varying vec3 vRing;void main(){vRing=mat3(modelMatrix)*position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      uniform float uInnerR, uOuterR, uOpticalDepth, uIceFraction, uSeed;
      uniform vec2 uGaps;
      uniform vec3 uLight[2];
      uniform float uPlanet;
      varying vec3 vRing;
      ${RING_PROFILE_GLSL}
      void main() {
        float r = length(vRing);
        float u = (r - uInnerR) / max(uOuterR - uInnerR, 1e-4);
        if (u <= 0.001 || u >= 0.999) discard;
        float tau = ringOpticalDensityAt(u, uSeed, uGaps, uOpticalDepth);
        if (tau < 0.005) discard;
        float s1 = uSeed * 62.8318;
        float r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
        float r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
        vec3 rockA = vec3(0.46, 0.36, 0.28), rockB = vec3(0.68, 0.53, 0.39);
        vec3 midA = vec3(0.75, 0.66, 0.54), midB = vec3(0.88, 0.82, 0.72);
        vec3 iceA = vec3(0.74, 0.83, 0.93), iceB = vec3(0.92, 0.95, 0.99);
        vec3 loCol = uIceFraction < 0.5 ? mix(rockA, midA, uIceFraction * 2.0) : mix(midA, iceA, (uIceFraction - 0.5) * 2.0);
        vec3 hiCol = uIceFraction < 0.5 ? mix(rockB, midB, uIceFraction * 2.0) : mix(midB, iceB, (uIceFraction - 0.5) * 2.0);
        float bandMix = clamp(r1 * 0.45 + r2 * 0.35 + (u > uGaps.x ? 0.15 : 0.0) - (u < 0.21 ? 0.22 : 0.0), 0.0, 1.0);
        vec3 col = mix(loCol, hiCol, bandMix) * (1.0 - 0.32 * (1.0 - smoothstep(0.16, 0.25, u)));
        float alpha = clamp((1.0 - exp(-tau * 1.15)) * 0.52, 0.0, 0.82);
        float along = min(0.0, dot(vRing, uLight[0]));
        float miss = length(vRing - along * uLight[0]) / uPlanet;
        float visibility = smoothstep(0.83,1.17,miss);
        gl_FragColor = vec4(col * (0.012 + 0.19*visibility), alpha);
      }`,
  });
}

// ---------------------------------------------------------------------------
// Corona falloff baked into a sprite: flat inside the limb (hidden behind the
// photosphere by depth test), steep exponential skirt outside it.
function makeCoronaTexture(color, limbFraction, falloff, peak, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const tint = color.clone().lerp(new THREE.Color(1, 1, 1), 0.38);
  const rgb = `${Math.round(tint.r * 255)},${Math.round(tint.g * 255)},${Math.round(tint.b * 255)}`;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const d = Math.max(0, t - limbFraction) / Math.max(1e-3, 1 - limbFraction);
    const a = t <= limbFraction ? peak : peak * Math.exp(-d * falloff) * (1 - d) ** 1.5;
    g.addColorStop(t, `rgba(${rgb},${a.toFixed(4)})`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// gravity-well survey sheet: the chart's signature layer. One displaced polar
// mesh sagging under the star (and dimpled by every planet); its contour lines
// are drawn analytically per pixel so they never moire, and thin out where
// perspective packs them tighter than a few pixels.
// ---------------------------------------------------------------------------
const SHEET_MAX_MASSES = 24;

function buildGravitySheet(radius, masses, starColor, seed = 0) {
  const rings = 150;
  const segments = 256;
  const positions = new Float32Array((rings + 1) * segments * 3);
  for (let r = 0; r <= rings; r++) {
    const rr = Math.pow(r / rings, 1.55) * radius;
    for (let s = 0; s < segments; s++) {
      const a = s / segments * Math.PI * 2;
      const o = (r * segments + s) * 3;
      positions[o] = Math.cos(a) * rr;
      positions[o + 1] = 0;
      positions[o + 2] = Math.sin(a) * rr;
    }
  }
  const index = [];
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s;
      const b = r * segments + (s + 1) % segments;
      const c = (r + 1) * segments + s;
      const d = (r + 1) * segments + (s + 1) % segments;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(index);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -2, 0), radius * 1.05);

  const massData = [];
  for (let i = 0; i < SHEET_MAX_MASSES; i++) massData.push(new THREE.Vector4(0, 0, 0, 1));
  // Per-system asymmetry: the rings drift off the star towards the rim and the
  // whole field is stretched along one axis, so no two charts sag alike.
  const rng = makeRng('sheet:' + seed);
  const driftAngle = rng() * Math.PI * 2;
  const driftLength = radius * (0.08 + rng() * 0.07);
  const stretchAngle = rng() * Math.PI;
  // Contours follow rho^k: spacing widens away from the star, the classic read
  // of a well. Pick the step so rim lines sit ~radius/60 apart.
  const exponent = 0.7;
  const rimGap = Math.max(1.05, radius / 36);
  const spacing = exponent * Math.pow(radius * 0.75, exponent - 1) * rimGap;
  const uniforms = {
    uMass: { value: massData },
    uMassCount: { value: 0 },
    uStarCount: { value: 1 },
    uRadius: { value: radius },
    uBaseY: { value: ORBIT_PLANE_Y - 0.7 },
    uDepth: { value: 1.65 },
    uSpacing: { value: spacing },
    uExponent: { value: exponent },
    uWell: { value: new THREE.Vector2(3.0, 6.5) },
    uDrift: { value: new THREE.Vector2(Math.cos(driftAngle), Math.sin(driftAngle)).multiplyScalar(driftLength) },
    uStretch: { value: new THREE.Vector3(Math.cos(stretchAngle), Math.sin(stretchAngle), 1.1 + rng() * 0.1) },
    uSeed: { value: (seed % 1000) * 0.137 },
    uStarPos: { value: new THREE.Vector3(0, STAR_CENTER_Y, 0) },
    uLine: { value: new THREE.Color(0xd2d4cb) },
    uWarm: { value: starColor.clone().lerp(new THREE.Color(0xffffff), 0.3) },
    uTime: { value: 0 },
  };
  const common = `
uniform vec4 uMass[${SHEET_MAX_MASSES}];
uniform int uMassCount;
uniform int uStarCount;
uniform float uDepth;
float massTerm(int i,vec2 p){
  vec2 d=p-uMass[i].xy;
  float q=dot(d,d)/(uMass[i].w*uMass[i].w);
  // soft 1/r far field plus a tighter throat, so the star sits in a funnel
  return uMass[i].z*(0.72*inversesqrt(1.0+q)+0.28*exp(-q*1.6));
}
float wellAt(vec2 p){
  float f=0.0;
  for(int i=0;i<${SHEET_MAX_MASSES};i++){ if(i>=uMassCount) break; f+=massTerm(i,p); }
  return f;
}`;
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    extensions: { derivatives: true },
    vertexShader: `${common}
uniform float uBaseY;
varying vec2 vXZ;
varying vec3 vW;
void main(){
  vec3 p=position;
  p.y=uBaseY-wellAt(p.xz)*uDepth;
  vXZ=p.xz;
  vec4 w=modelMatrix*vec4(p,1.0);
  vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`,
    fragmentShader: `precision highp float;
${common}
uniform float uRadius;
uniform float uSpacing;
uniform float uExponent;
uniform vec2 uWell;
uniform vec2 uDrift;
uniform vec3 uStretch;
uniform float uSeed;
uniform vec3 uStarPos;
uniform vec3 uLine;
uniform vec3 uWarm;
varying vec2 vXZ;
varying vec3 vW;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=vn(p)*a;p=p*2.03+vec2(7.1,3.7);a*=0.5;}return v;}
float contour(float v,float width){
  float fw=max(fwidth(v),1e-4);
  float d=abs(fract(v-0.5)-0.5)/fw;
  float line=1.0-smoothstep(width-0.5,width+0.5,d);
  // fade a contour family out before its lines crowd under ~3 px
  return line*(1.0-smoothstep(0.2,0.45,fw));
}
void main(){
  float r=length(vXZ);
  float t=clamp(r/uRadius,0.0,1.0);
  // the star's rings drift and stretch towards the rim; planets stay put
  vec2 axis=uStretch.xy;
  vec2 ps=vXZ-uDrift*pow(t,1.5);
  float along=dot(ps,axis);
  ps+=axis*along*(1.0/uStretch.z-1.0)*t;
  vec2 w=vXZ*0.03+uSeed;
  ps+=(vec2(fbm(w),fbm(w+5.2))-0.5)*(1.0+t*5.0);
  float fs=0.0, fp=0.0;
  for(int i=0;i<${SHEET_MAX_MASSES};i++){
    if(i>=uMassCount) break;
    if(i<uStarCount) fs+=massTerm(i,ps); else fp+=massTerm(i,vXZ);
  }
  // equal-radius rings from the star's own (inverted) profile, bent by planets
  float A=uWell.x, s=uWell.y;
  float q=A/max(fs+fp,1e-3);
  float rho=s*sqrt(max(q*q-1.0,0.0));
  float v=pow(rho+0.6,uExponent)/uSpacing;
  float minor=contour(v,0.43);
  float major=contour(v/5.0,0.52);
  // light: the wall that faces the star catches it; grazing sheet falls dark
  vec3 N=normalize(cross(dFdx(vW),dFdy(vW)));
  if(N.y<0.0) N=-N;
  vec3 L=uStarPos-vW;
  float dist=length(L);
  float lambert=clamp(dot(N,L/dist),0.0,1.0);
  float glow=exp(-dist*dist/(s*s*7.0));
  float shade=0.28+1.25*lambert*(0.45+0.55*exp(-dist/(uRadius*0.55)))+glow*1.6;
  vec3 col=mix(uLine,uWarm,clamp(glow*1.2+lambert*0.25,0.0,1.0));
  float rim=1.0-smoothstep(0.6,0.97,t);
  float a=(minor*0.010+major*0.004)*shade*rim;
  // faint warm pool where the star lights the sheet
  float pool=(0.019*glow+0.007*lambert*exp(-dist/(s*3.0)))*rim;
  vec3 outCol=col*a+uWarm*pool;
  float outA=max(a,pool);
  gl_FragColor=vec4(outCol/max(outA,1e-4),outA);
}`,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = -2;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

// Expand sampled ellipses across the screen normal. Native WebGL lines
// on the HDR target have no coverage AA and flicker as the camera moves.
function orbitTrack(points, viewport, alpha) {
  const count = points.length;
  const vertices = [], tangents = [], sides = [], indices = [];
  for (let i = 0; i < count; ++i) {
    const p = points[i];
    const tangent = points[(i+1) % count].clone().sub(points[(i+count-1) % count]);
    for (const side of [-1, 1]) {
      vertices.push(p.x, p.y, p.z);
      tangents.push(tangent.x, tangent.y, tangent.z);
      sides.push(side);
    }
    const a = i * 2, b = (a + 2) % (count * 2);
    indices.push(a, b, a+1, a+1, b, b+1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('direction', new THREE.Float32BufferAttribute(tangents, 3));
  geo.setAttribute('side', new THREE.Float32BufferAttribute(sides, 1));
  geo.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { uSize: { value: viewport }, uAlpha: { value: alpha } },
    vertexShader: `
      attribute float side;
      attribute vec3 direction;
      uniform vec2 uSize;
      varying float vSide;
      void main() {
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        vec4 q = projectionMatrix * modelViewMatrix * vec4(direction,0.0);
        vec2 t = normalize((q.xy * p.w - p.xy * q.w) * uSize);
        p.xy += vec2(-t.y,t.x) * side * 2.3 * p.w / uSize;
        vSide = side;
        // All tracks sit behind opaque globes, even on the near arc.
        p.z = p.w;
        gl_Position = p;
      }`,
    fragmentShader: `
      uniform float uAlpha;
      varying float vSide;
      void main() {
        gl_FragColor = vec4(0.82,0.84,0.81,uAlpha*(1.0-smoothstep(0.0,1.0,abs(vSide))));
      }`,
  });
  return new THREE.Mesh(geo, material);
}

function createSelectionReticle(scene) {
  const group = new THREE.Group();
  const material = new THREE.LineBasicMaterial({
    color: 0x8abec7, transparent: true, opacity: 0.58, depthWrite: false, depthTest: false,
  });
  const arcLength = 0.48;
  for (let i = 0; i < 4; i++) {
    const center = i * Math.PI * 0.5 + Math.PI * 0.25;
    const pts = [];
    for (let j = 0; j <= 18; j++) {
      const a = center - arcLength * 0.5 + arcLength * j / 18;
      pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material.clone());
    arc.renderOrder = 50;
    group.add(arc);
  }
  group.visible = false;
  group.renderOrder = 50;
  scene.add(group);
  return group;
}

// ---------------------------------------------------------------------------
// SystemView
// ---------------------------------------------------------------------------
export class SystemView {
  // charts, worlds: the maps of worlds and the planets they are drawn from (src/atlas/). Without
  // them a world shows its plain colour. onPlace(body, dir): a place on the selected globe was pointed at.
  constructor({ host, labelHost, navArrow, nameTag, onSelect, onPlace, onMark, describeBody, charts = null, worlds = null, getPanels = () => [], pixelRatioCap = 1.75 }) {
    this.host = host;
    this.getPanels = getPanels;
    this.clock = { value: 0 };
    this.labelHost = labelHost;
    this.navArrow = navArrow;
    this.nameTag = nameTag;
    this.onSelect = onSelect || (() => {});
    this.onPlace = onPlace || (() => {}); this.onMark = onMark || (() => {});
    this.charts = charts; this.worlds = worlds; this.marks = [];
    this.describeBody = describeBody || (() => '');
    this.pixelRatioCap = pixelRatioCap;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.rendererReady = false;
    this.rendererInitError = null;
    this.contextLost = false;
    this._onContextLost = (event) => {
      event.preventDefault();
      this.contextLost = true;
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this.programs = null;
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this._onContextRestored, false);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.pixelRatioCap));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.82;
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x343b3e);
    this.camera = new THREE.PerspectiveCamera(CHART_FOV, 1, 0.1, 1200);
    this.cameraTarget = new THREE.Vector3();
    this.defaultView = { azimuth: 0, elevation: 0.55, distance: 100 };
    this.cameraAzimuth = this.defaultView.azimuth;
    this.cameraElevation = this.defaultView.elevation;
    this.cameraDistance = this.defaultView.distance;
    this.viewport = new THREE.Vector2();
    this.atOverview = true;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.135, 0.19, 1.52);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // WebGLRenderer is synchronously ready; expose the same ready/await API
    // starmap.js relies on for switching into the system preview.
    this.rendererReady = true;
    this.readyPromise = Promise.resolve();

    this.lightCenter = new THREE.Vector3();

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.reticle = createSelectionReticle(this.scene);

    this.bodies = [];          // primary planet view-records
    this.moons = [];
    this.markers = [];
    this.pickMeshes = [];
    this.starRecords = [];
    this.selected = null;
    this.labelsVisible = true;
    this.preview = null;
    this.blackHoleRecord = null;
    this.timeHours = 0;
    this.retiredSystems = new Set();
    this.cleanupPromise = null;

    this._elapsed = 0;
    this._cameraTween = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointers = new Map();
    this._hover = null;
    this._bindInput();
    this.resize();
  }

  prewarm() {
    if (this.programs || this.contextLost) return;
    this.programs = previewPrograms();
    const previous = this.renderer.getRenderTarget();
    try {
      // Match the composer's linear offscreen target. compile() submits
      // programs without the synchronous status/readback of a first draw.
      this.renderer.setRenderTarget(this.composer.readBuffer);
      this.renderer.compile(this.programs, this.camera, this.scene);
    } finally {
      this.renderer.setRenderTarget(previous);
    }
  }

  _bindInput() {
    const el = this.renderer.domElement;
    const pointers = this._pointers;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || pointers.size) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      const p = pointers.get(e.pointerId);
      if (!p) {
        this.setHover(this._hit(e));
        return;
      }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.moved && Math.hypot(dx, dy) < 5) return;
      p.moved = true;
      this.setHover(null);
      p.x = e.clientX;
      p.y = e.clientY;
      this.atOverview = false;
      if (this.selected && this._cameraTween) this.cameraTarget.copy(this.selected.group.position);
      this._cameraTween = null;
      const pace = this._pace();
      this.cameraAzimuth -= dx * 0.0052 * pace / (pace < 1 ? Math.max(0.3, Math.cos(this.cameraElevation)) : 1);
      this.cameraElevation = this._elevation(this.cameraElevation + dy * (pace < 1 ? 0.0052 * pace : 0.0038));
      this.updateCamera();
    });
    el.addEventListener('pointerup', e => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!p || p.moved) return;
      this.setHover(null);
      const body = this._hit(e), at = body && body === this.selected?.body ? this.placeAt(e) : null;
      if (at) this.onPlace(body, at); else this.onSelect(body);
    });
    el.addEventListener('lostpointercapture', e => pointers.delete(e.pointerId));
    el.addEventListener('pointercancel', e => pointers.delete(e.pointerId));
    el.addEventListener('pointerleave', () => this.setHover(null));
    el.addEventListener('wheel', e => this.handleWheel(e), { passive: false });
  }

  // Controller orbit (radians this frame) and zoom, same limits as a drag.
  padOrbit(dAzimuth, dElevation) {
    if (!dAzimuth && !dElevation) return;
    this.atOverview = false; const pace = this._pace(); dAzimuth *= pace; dElevation *= pace;
    const tw = this._cameraTween;
    // A zoom in flight keeps running: the orbit rides on its angles.
    if (tw && tw.fromAzimuth === tw.toAzimuth && tw.fromElevation === tw.toElevation && tw.fromTarget.equals(tw.toTarget)) {
      tw.fromAzimuth = tw.toAzimuth = tw.toAzimuth - dAzimuth;
      tw.fromElevation = tw.toElevation = this._elevation(tw.toElevation + dElevation);
      return;
    }
    if (this.selected && tw) this.cameraTarget.copy(this.selected.group.position);
    this._cameraTween = null;
    this.cameraAzimuth -= dAzimuth;
    this.cameraElevation = this._elevation(this.cameraElevation + dElevation);
    this.updateCamera();
  }

  // Over a map a drag carries the ground under the hand, however near it is.
  _pace() {
    const s = this.selected; if (!s?.globe) return 1;
    return Math.min(1, 2 * Math.tan(CHART_FOV * Math.PI / 360) / this.viewport.y * Math.max(0.02, this.cameraDistance / s.radius - 1) / 0.0052);
  }
  // The chart is looked at from above; a world with a map from below as well.
  _elevation(to) { return THREE.MathUtils.clamp(to, this.selected?.globe ? -1.5 : 0.11, this.selected?.globe ? 1.5 : 1.42); }

  padZoom(factor) {
    const hover = this._hover;
    this._zoom(factor);
    if (hover) this.setHover(hover);
  }

  // Controller highlight: step from the highlighted (or selected) body to
  // the nearest body on screen in the stick's direction (y down).
  get padHover() { return this._hover || null; }
  padStep(dx, dy) {
    const shown = this.markers.filter((m) => m.visible && m.record.body);
    if (!shown.length) return null;
    const anchor = shown.find((m) => m.record.body === this._hover)
      || (this.selected && shown.find((m) => m.record === this.selected));
    const ax = anchor ? anchor.x : this.viewport.x / 2, ay = anchor ? anchor.y : this.viewport.y / 2;
    const len = Math.hypot(dx, dy) || 1;
    let best = null, bestCost = Infinity;
    for (const m of shown) {
      if (m === anchor) continue;
      const vx = m.x - ax, vy = m.y - ay, d = Math.hypot(vx, vy);
      if (d < 2) continue;
      const cos = (vx * dx + vy * dy) / (d * len);
      if (cos < 0.34) continue;
      const cost = d * (1 + 2.4 * (1 - cos));
      if (cost < bestCost) { bestCost = cost; best = m; }
    }
    if (!best && !anchor) best = shown[0];
    if (best) this.setHover(best.record.body);
    return best ? best.record.body : null;
  }
  padHoverSelected() {
    const m = this.markers.find((k) => k.record === this.selected);
    if (m) this.setHover(m.record.body);
  }
  padMarker(body) {
    const m = body && this.markers.find((k) => k.record.body === body);
    return m?.visible ? { x: m.x, y: m.y, r: m.r } : null;
  }

  handleWheel(e) {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 540 : 1);
    const rect = this.renderer.domElement.getBoundingClientRect(), s = this.selected;
    // over a map each notch takes off a share of the height above it, not of the way to its middle
    const step = Math.exp(THREE.MathUtils.clamp(delta * 0.00155, -1.6, 1.6)), far = s?.globe ? (this._cameraTween?.toDistance ?? this.cameraDistance) / s.radius : 0;
    this._zoom(far > 1.01 && far < 9 ? (1 + (far - 1) * step) / far : step, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  _zoom(factor, at = null) {
    this.atOverview = false;
    const base = this.defaultView.distance, to = this._cameraTween?.toDistance ?? this.cameraDistance;
    if (at && factor < 1 && !this.selected && to < base * 0.8) {
      let best = null, most = 170; for (const m of this.markers) { if (!m.visible || !m.record.body) continue; const d = Math.hypot(m.x - at.x, m.y - at.y) - m.r; if (d < most) { most = d; best = m.record.body; } }
      if (best) { this.onSelect(best); return; }
    }
    if (factor > 1 && this.selected?.globe && !(this._cameraTween?.duration > 0.3) && to >= this._focusDistance(this.selected) * 1.6) { this.onSelect(null); return; }
    this.setHover(null);
    const tw = this._cameraTween;
    const min = this.selected?.globe ? this.selected.radius * NEAREST : this.selected ? this._focusDistance(this.selected) * 0.49 : base * 0.4;
    const distance = THREE.MathUtils.clamp((tw?.toDistance ?? this.cameraDistance) * factor, min, base * 1.48);
    if (tw && (!tw.fromTarget.equals(tw.toTarget) || tw.fromAzimuth !== tw.toAzimuth)) {
      tw.toDistance = distance;
    } else {
      this.tweenCamera({ toDistance: distance, duration: 0.12 });
    }
  }

  setHover(body) {
    if (this._hover === body) return;
    this._hover = body;
    this.renderer.domElement.classList.toggle('over-body', !!body);
    for (const marker of this.markers) marker.el.classList.toggle('hover', marker.record.body === body);
    this._refreshOrbits();
  }

  _hit(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    for (const { box, record } of this.markers) {
      if (this.labelsVisible && box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return record.body;
    }
    this.pointer.set(x * 2 / rect.width - 1, 1 - y * 2 / rect.height);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickMeshes, false)
      .find(({ object }) => object.userData.record.group.visible);
    if (hit) return hit.object.userData.record.body || null;
    // Small distant discs and fingertips get a little tolerance. Never
    // expand a hit through a nearer, directly intersected sphere.
    let nearest = null, best = Infinity;
    for (const m of this.markers) {
      if (!m.visible) continue;
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < Math.max(15, m.r + 4) && d < best) {
        nearest = m.record.body;
        best = d;
      }
    }
    return nearest;
  }

  /** The way to the sun from the selected globe, in the planet's own directions. */
  sunOver() {
    const s = this.selected; if (!s?.globe) return null;
    return s.mesh.material.uniforms.uLight.value[0].clone().applyQuaternion(s.mesh.getWorldQuaternion(new THREE.Quaternion()).invert());
  }

  /** The worlds of the system from the sun outward, each before its moons. */
  inOrder() { return this.bodies.flatMap((record) => [record, ...this.moons.filter((m) => m.parent === record)]); }

  /** Where on the selected globe a pointer is, as a direction of the planet's own. */
  placeAt({ clientX, clientY }) {
    const s = this.selected; if (!s?.globe) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((clientX - rect.left) * 2 / rect.width - 1, 1 - (clientY - rect.top) * 2 / rect.height);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.ray.intersectSphere(new THREE.Sphere(s.group.position, s.radius), new THREE.Vector3());
    return hit && hit.sub(s.group.position).applyQuaternion(s.mesh.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
  }

  /** What is in the middle of the selected globe: { id } of a mark that is nearly there, or the ground itself, { dir }. */
  middle() {
    const s = this.selected, m = s?.globe && this.markers.find((k) => k.record === s); if (!m?.visible) return null;
    let id = null, least = Math.min(26, m.r * 0.3);
    for (const { at, id: mark } of this.marks) { const d = at && mark !== 'spot' ? Math.hypot(at.x - m.x, at.y - m.y) : Infinity; if (d < least) { least = d; id = mark; } }
    if (id) return { id };
    const rect = this.renderer.domElement.getBoundingClientRect(), dir = this.placeAt({ clientX: rect.left + m.x, clientY: rect.top + m.y });
    return dir && { dir };
  }

  /** Turn the selected globe until a place is in the middle, and come as near as `radii` from its centre. */
  lookTo(dir, radii = 5) {
    const s = this.selected; if (!s?.globe) return;
    const w = new THREE.Vector3(dir.x, dir.y, dir.z).applyQuaternion(s.mesh.getWorldQuaternion(new THREE.Quaternion())), az = Math.atan2(w.x, w.z);
    this.atOverview = false;
    this.tweenCamera({ toTarget: s.group.position, toAzimuth: this.cameraAzimuth + Math.atan2(Math.sin(az - this.cameraAzimuth), Math.cos(az - this.cameraAzimuth)),
      toElevation: this._elevation(Math.asin(THREE.MathUtils.clamp(w.y, -1, 1))), toDistance: Math.min(this._cameraTween?.toDistance ?? this.cameraDistance, s.radius * radii), duration: 0.7 });
  }

  /** Before the selected world from the first, with only the last of the way to it still to come. */
  settle(dir = null) {
    if (dir) this.lookTo(dir, Infinity);
    const { toTarget, toAzimuth, toElevation, toDistance } = this._cameraTween ?? {}; if (!toTarget) return;
    this.tweenCamera({ fromTarget: toTarget, toTarget, fromAzimuth: toAzimuth - 0.16, toAzimuth, fromElevation: toElevation, toElevation, fromDistance: toDistance * 1.3, toDistance, duration: 0.8 });
  }

  /** The marks on the selected globe: { id, dir, name, sort, on }. */
  setMarks(marks) {
    for (const m of this.marks) m.el.remove();
    this.marks = marks.map((m) => {
      const el = document.createElement('button'); el.type = 'button'; el.className = `placeMark is-${m.sort}${m.on ? ' is-on' : ''}`; el.tabIndex = -1;
      el.innerHTML = '<i></i><span></span>'; el.querySelector('span').textContent = m.name;
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onMark(m.id); }); el.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });
      this.labelHost.appendChild(el); return { ...m, el };
    });
  }

  updateCamera() {
    const horizontal = Math.cos(this.cameraElevation) * this.cameraDistance;
    this.camera.position.set(
      this.cameraTarget.x + Math.sin(this.cameraAzimuth) * horizontal,
      this.cameraTarget.y + Math.sin(this.cameraElevation) * this.cameraDistance,
      this.cameraTarget.z + Math.cos(this.cameraAzimuth) * horizontal,
    );
    this.camera.lookAt(this.cameraTarget);
    const near = this.selected ? THREE.MathUtils.clamp((this.cameraDistance - (this.selected.extent || this.selected.radius)) * 0.3, 0.004, 0.1) : 0.1;
    if (Math.abs(near - this.camera.near) > near * 0.05) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
  }

  tweenCamera({
    fromAzimuth = this.cameraAzimuth, toAzimuth = this.cameraAzimuth,
    fromElevation = this.cameraElevation, toElevation = this.cameraElevation,
    fromDistance = this.cameraDistance, toDistance = this.cameraDistance,
    fromTarget = this.cameraTarget, toTarget = this.cameraTarget,
    duration = 0.42,
  } = {}) {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || duration <= 0.01) {
      this._cameraTween = null;
      this.cameraAzimuth = toAzimuth;
      this.cameraElevation = toElevation;
      this.cameraDistance = toDistance;
      this.cameraTarget.copy(toTarget);
      this.updateCamera();
      return;
    }
    this._cameraTween = {
      startedAt: performance.now(),
      duration,
      fromAzimuth,
      toAzimuth,
      fromElevation,
      toElevation,
      fromDistance,
      toDistance,
      fromTarget: fromTarget.clone(),
      toTarget: toTarget.clone(),
    };
    this.cameraAzimuth = fromAzimuth;
    this.cameraElevation = fromElevation;
    this.cameraDistance = fromDistance;
    this.cameraTarget.copy(fromTarget);
    this.updateCamera();
  }

  beginIntro() {
    this.tweenCamera({
      fromAzimuth: this.defaultView.azimuth - 0.14,
      toAzimuth: this.defaultView.azimuth,
      fromElevation: Math.min(1.22, this.defaultView.elevation + 0.15),
      toElevation: this.defaultView.elevation,
      fromDistance: this.defaultView.distance * 1.72,
      toDistance: this.defaultView.distance,
      fromTarget: new THREE.Vector3(),
      toTarget: new THREE.Vector3(),
      duration: 0.56,
    });
  }

  beginOutro() {
    this.tweenCamera({
      toAzimuth: this.cameraAzimuth + 0.08,
      toElevation: Math.min(1.22, this.cameraElevation + 0.12),
      toDistance: this.cameraDistance * 1.48,
      toTarget: new THREE.Vector3(),
      duration: 0.42,
    });
  }

  resetView({ immediate = false } = {}) {
    this.atOverview = true;
    if (immediate) {
      this._cameraTween = null;
      this.cameraAzimuth = this.defaultView.azimuth;
      this.cameraElevation = this.defaultView.elevation;
      this.cameraDistance = this.defaultView.distance;
      this.cameraTarget.set(0, 0, 0);
      this.updateCamera();
      return;
    }
    this.tweenCamera({
      toAzimuth: this.cameraAzimuth + Math.atan2(Math.sin(this.defaultView.azimuth - this.cameraAzimuth),
        Math.cos(this.defaultView.azimuth - this.cameraAzimuth)),
      toElevation: this.defaultView.elevation,
      toDistance: this.defaultView.distance,
      toTarget: new THREE.Vector3(),
      duration: 0.38,
    });
  }

  setLabelsVisible(visible) {
    this.labelsVisible = visible;
    for (const marker of this.markers) marker.el.style.display = visible ? 'block' : 'none';
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth || innerWidth);
    const h = Math.max(1, this.host.clientHeight || innerHeight);
    const dpr = Math.min(devicePixelRatio, this.pixelRatioCap);
    const changed = w !== this.viewport.x || h !== this.viewport.y;
    if (!changed && this.renderer.getPixelRatio() === dpr) return;
    this.viewport.set(w, h);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    const oldAspect = this.camera.aspect;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.bodies.length) {
      this._fitOverview();
      if (this.atOverview) this.resetView({ immediate: true });
      else if (this.selected) {
        const scale = Math.min(1, oldAspect) / Math.min(1, this.camera.aspect);
        this.cameraDistance *= scale;
        if (this._cameraTween) {
          this._cameraTween.fromDistance *= scale;
          this._cameraTween.toDistance *= scale;
        }
      }
    }
    this.updateCamera();
  }

  _fitOverview() {
    this.defaultView = openingView([...this.starRecords, ...this.bodies],
      this.viewport.x, this.viewport.y, this.getPanels(true), this.preview.isBlackHoleSystem);
  }

  // -- system construction ---------------------------------------------------
  _disposeSystemObjects(objects) {
    for (const root of objects) root.traverse((object) => {
      // Sprite geometry is a shared Three.js singleton, not an owned buffer.
      // Destroying one halo's geometry invalidates every later Sprite draw.
      if (object.geometry && !object.isSprite) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          for (const value of Object.values(material.uniforms || {})) {
            // The weather lattice belongs to the entire application.
            if (value?.value?.isTexture && value.value !== weatherTexture()) value.value.dispose();
          }
          if (material.map && !material.map.userData?.cached) material.map.dispose();
          material.dispose();
        }
      }
    });
  }

  _retireSystemObjects(objects) {
    if (!objects.length) return;
    this.retiredSystems.add({ objects });
  }

  clearSystem({ immediate = false } = {}) {
    this._pointers.clear();
    this.setHover(null);
    this._cameraTween = null;
    this.sky = null;
    const retiredObjects = [...this.world.children];
    this.world.clear();
    if (immediate) this._disposeSystemObjects(retiredObjects);
    else this._retireSystemObjects(retiredObjects);
    for (const marker of this.markers) marker.el.remove();
    this.markers = [];
    this.bodies = [];
    this.moons = [];
    this.pickMeshes = [];
    this.starRecords = [];
    this.selected = null;
    this.setMarks([]); this.worlds?.close();
    this.blackHoleRecord = null;
    this.sheet = null;
    this.sheetMasses = [];
    this.reticle.visible = false;
    if (this.navArrow) this.navArrow.style.display = 'none';
    if (this.nameTag) this.nameTag.style.display = 'none';
  }

  // StarMap switches its frame loop away from SystemView before calling this.
  // WebGL has no pending GPU work to fence, so we just release the retired
  // scene objects immediately and resolve. The method keeps a Promise shape
  // so starmap.js can `await` it the same way the old WebGPU path expected.
  suspend() {
    if (this.world.children.length || this.markers.length) this.clearSystem();
    if (this.cleanupPromise) return this.cleanupPromise;
    if (!this.retiredSystems.size) return Promise.resolve();
    this.cleanupPromise = Promise.resolve().then(() => {
      for (const retired of this.retiredSystems) this._disposeSystemObjects(retired.objects);
      this.retiredSystems.clear();
    }).finally(() => { this.cleanupPromise = null; });
    return this.cleanupPromise;
  }

  buildSystem(preview, timeHours) {
    this.clearSystem();
    this.preview = preview;
    this.timeHours = timeHours;
    const rand = makeRng(preview.star.id + ':sysview');
    this._elapsed = 0;

    this._buildBackdrop(rand);
    const primaryRecords = this._buildStars(preview, timeHours);
    this._buildOrbits(preview, timeHours, rand);
    const outermost = Math.max(14, this.starOrbitRadiusMax || 0, ...this.bodies.map((b) => b.orbitRadius));
    this._buildGravitySheet(preview, outermost);

    this._fitOverview();
    this.resetView({ immediate: true });
    return primaryRecords;
  }

  _sheetMasses(preview) {
    const masses = [];
    const stars = this.starRecords || [];
    if (preview.isBlackHoleSystem) {
      masses.push({ x: 0, z: 0, a: 3.4, s: 5.2 });
      for (const star of stars) {
        if (!star.orbitScale) continue;
        masses.push({ x: star.group.position.x, z: star.group.position.z, a: 0.5 + star.radius * 0.32, s: 1.6 + star.radius * 0.7, star });
      }
    } else {
      const total = preview.stars.reduce((sum, s) => sum + s.massSolar, 0) || 1;
      stars.forEach((star, i) => {
        const share = stars.length > 1 ? preview.stars[i].massSolar / total : 1;
        masses.push({ x: star.group.position.x, z: star.group.position.z, a: 3.0 * share, s: 6.5 * Math.sqrt(share) });
      });
    }
    for (const record of this.bodies) {
      if (record.body.type === 'blackHole') continue;
      masses.push({ x: record.group.position.x, z: record.group.position.z, a: 0.1 + record.radius * 0.12, s: 0.9 + record.radius * 0.55 });
    }
    masses.starCount = preview.isBlackHoleSystem ? 1 : stars.length;
    const out = masses.slice(0, SHEET_MAX_MASSES);
    out.starCount = masses.starCount;
    return out;
  }

  _buildGravitySheet(preview, outermost) {
    const color = new THREE.Color(preview.stars[0]?.color || 0xffffff);
    const masses = this._sheetMasses(preview);
    const sheet = buildGravitySheet(outermost * 1.76, masses, color, strHash32(preview.star.id));
    // The inversion reference sits above any summed peak (binaries, a planet
    // beside the star) so no region clips flat and creases the contours.
    const well = preview.isBlackHoleSystem ? new THREE.Vector2(3.4 * 1.5, 5.2) : new THREE.Vector2(3.0 * 1.5, 6.5);
    sheet.uniforms.uWell.value.copy(well);
    sheet.uniforms.uStarCount.value = masses.starCount || 1;
    sheet.uniforms.uStarPos.value.copy(this.lightCenter);
    this.sheetMasses = masses;
    this.sheet = sheet;
    this._syncSheetMasses();
    this.world.add(sheet.mesh);
  }

  _syncSheetMasses() {
    if (!this.sheet) return;
    const data = this.sheet.uniforms.uMass.value;
    this.sheetMasses.forEach((m, i) => {
      if (m.star) { m.x = m.star.group.position.x; m.z = m.star.group.position.z; }
      data[i].set(m.x, m.z, m.a, m.s);
    });
    this.sheet.uniforms.uMassCount.value = this.sheetMasses.length;
  }

  _buildBackdrop(rand) {
    // starfield
    const count = 46000;
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2, y = 2 * rand() - 1;
      const r = Math.sqrt(1 - y*y);
      pos[i * 3] = Math.cos(a) * r * 240;
      pos[i * 3 + 1] = y * 240;
      pos[i * 3 + 2] = Math.sin(a) * r * 240;
      const v = 0.072 + rand() ** 4 * 0.94;
      col[i * 3] = v * 0.82;
      col[i * 3 + 1] = v * 0.91;
      col[i * 3 + 2] = v;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({
      size: 1.12, sizeAttenuation: false, vertexColors: true,
      transparent: true, opacity: 0.88, depthWrite: false,
    });
    this.sky = new THREE.Points(g, m);
    this.world.add(this.sky);

    // warm dust sheet under the orbital plane
    const dustTex = makeRadialTexture(768, 'rgba(255,232,198,.18)', 'rgba(174,139,103,.07)', 'rgba(70,55,40,0)');
    const dust = new THREE.Mesh(
      new THREE.PlaneGeometry(86, 82),
      new THREE.MeshBasicMaterial({ map: dustTex, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    dust.rotation.x = -Math.PI / 2;
    dust.position.y = -2.55;
    dust.renderOrder = -3;
    this.world.add(dust);
  }

  _buildStars(preview, timeHours) {
    const records = [];
    const stars = preview.stars;
    const totalMass = stars.reduce((sum, star) => sum + star.massSolar, 0);
    let separation = null;
    if (!preview.isBlackHoleSystem && stars.length > 1 && preview.binaryOrbit) {
      separation = orbitalPosition(preview.binaryOrbit, timeHours, new THREE.Vector3());
    }
    const sepScale = stars.length > 1 && preview.binaryOrbit
      ? 8.25 / Math.max(separation?.length() || preview.binaryOrbit.renderRadius, 1)
      : 0;
    const maxCapturedOrbit = preview.isBlackHoleSystem
      ? Math.max(...stars.map((star) => star.orbit?.renderRadius || 1))
      : 1;
    this.starOrbitRadiusMax = 0;

    stars.forEach((starSpec, index) => {
      const color = new THREE.Color(starSpec.color);
      const radius = preview.isBlackHoleSystem
        ? 1.1 + Math.min(0.65, starSpec.radiusRender / 2.8e7)
        : stars.length > 1
        ? 2.13 + Math.min(0.85, starSpec.radiusRender / 2.8e7)
        : 4.28;
      const group = new THREE.Group();
      group.position.set(0, STAR_CENTER_Y, 0);
      let capturedScale = 0;
      if (preview.isBlackHoleSystem && starSpec.orbit) {
        const orbitRadius = 19 + starSpec.orbit.renderRadius / maxCapturedOrbit * 22;
        capturedScale = orbitRadius / starSpec.orbit.renderRadius;
        this.starOrbitRadiusMax = Math.max(this.starOrbitRadiusMax, orbitRadius);
        const position = orbitalPosition(starSpec.orbit, timeHours, new THREE.Vector3());
        group.position.set(position.x * capturedScale, position.y * capturedScale + STAR_CENTER_Y, position.z * capturedScale);
        const points = [];
        for (let sample = 0; sample < 180; sample++) {
          const t = timeHours + starSpec.orbit.periodHours * sample / 180;
          const p = orbitalPosition(starSpec.orbit, t, new THREE.Vector3());
          points.push(new THREE.Vector3(p.x * capturedScale, p.y * capturedScale + STAR_CENTER_Y, p.z * capturedScale));
        }
        this.world.add(orbitTrack(points, this.viewport, 0.075));
      } else if (separation) {
        const share = (index === 0 ? -stars[1].massSolar : stars[0].massSolar) / totalMass;
        group.position.addScaledVector(separation, share * sepScale);
      }
      this.world.add(group);

      const seed = (strHash32(preview.star.id + ':flame:' + index) % 49157) / 1024;
      const core = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), photosphere(color, seed, this.clock));
      core.userData.record = { kind: 'star', group };
      group.add(core);
      this.pickMeshes.push(core);

      // inner corona hugs the limb; the outer glow is a wide, faint bloom.
      const halo1 = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeCoronaTexture(color, 1 / 2.6, 4.6, 0.47), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.6, toneMapped: false,
      }));
      halo1.scale.set(radius * 5.2, radius * 5.2, 1);
      group.add(halo1);
      const halo2 = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeCoronaTexture(color, 1 / 7, 3.6, 0.23, 256), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.32, toneMapped: false,
      }));
      halo2.scale.set(radius * 14, radius * 14, 1);
      group.add(halo2);
      const flames = corona(radius, color, seed, this.clock);
      group.add(flames);
      records.push({ group, core, color, flames, radius, orbit: starSpec.orbit, orbitScale: capturedScale });
    });

    // Light the gravity sheet from the centre of the stars.
    if (preview.isBlackHoleSystem) {
      this.lightCenter.copy(records[0].group.position);
    } else if (stars.length > 1 && records[1]) {
      this.lightCenter.copy(records[0].group.position).lerp(records[1].group.position, 0.5);
    } else {
      this.lightCenter.set(0, STAR_CENTER_Y, 0);
    }
    this.starRecords = records;
    return records;
  }

  _buildOrbits(preview, timeHours, rand) {
    const primaries = preview.bodies.filter(body => !body.isMoon);
    const families = primaries.map(home => preview.bodies.filter(body => body.isMoon && body.parentSpec === home.index));
    const stand = families.map((moons, i) => moons.map(moon => ({ orbit: moon.orbit / primaries[i].radius, size: moonRadius(moon) })));
    const lanes = chartOrbits(primaries, preview.stars.length > 1, timeHours, stand);
    const bodyMeshes = new Map();
    primaries.forEach((body, i) => {
      this._buildPrimaryBody(body, lanes[i], timeHours, rand, bodyMeshes);
    });
    const homes = primaries.map(body => bodyMeshes.get(body.index));
    const orbits = moonLanes([
      ...homes.map((home, i) => ({ at: home.group.position, extent: home.extent ?? home.radius * 3.4, moons: stand[i] })),
      ...this.starRecords.map(({ group, radius }) => ({ at: group.position, extent: radius, moons: [] })),
    ]);
    homes.forEach((home, i) => families[i].forEach((moon, k) => this._buildMoon(moon, home, orbits[i][k], timeHours)));
  }

  _buildPrimaryBody(body, orbitRadius, timeHours, rand, bodyMeshes) {
    const isBlackHole = body.type === 'blackHole';
    const k = isBlackHole ? 0 : orbitRadius / body.orbitSpec.renderRadius;
    let orbitLine = null;
    // true elliptical track, sampled from the same ephemeris the game uses
    if (!isBlackHole) {
      const pts = [];
      const samples = 328;
      for (let sIdx = 0; sIdx < samples; sIdx++) {
        const t = timeHours + body.orbitSpec.periodHours * sIdx / samples;
        const p = orbitalPosition(body.orbitSpec, t, new THREE.Vector3());
        pts.push(new THREE.Vector3(p.x * k, p.y * k + ORBIT_PLANE_Y, p.z * k));
      }
      const line = orbitTrack(pts, this.viewport, 0.084);
      line.renderOrder = 1;
      this.world.add(line);
      orbitLine = line;
    }

    // Preserve the authored size hierarchy in the compressed system chart
    // while keeping terrestrial super-Earths distinct from gas giants.
    const visualRadius = planetRadius(body);
    const group = new THREE.Group();
    const pos = orbitalPosition(body.orbitSpec, timeHours, new THREE.Vector3());
    group.position.set(pos.x * k, pos.y * k + ORBIT_PLANE_Y, pos.z * k);
    this.world.add(group);

    if (isBlackHole) {
      group.position.set(0, STAR_CENTER_Y, 0);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(visualRadius * 2.1, 24, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
      );
      mesh.userData.record = { kind: 'planet', body, group };
      group.add(mesh);
      this.pickMeshes.push(mesh);

      const basis = computeBlackHoleBasis(body);
      const discOuter = visualRadius * 5.2;
      const volumeMaterial = makeBlackHoleVolumeMaterial({
        rs: visualRadius * 0.43,
        outerRadius: discOuter,
        spin: body.blackHole?.spin ?? 0.78,
        temperatureK: body.blackHole?.discTemperatureK || 4300,
        intensity: 0.92,
        discRight: basis.right,
        discNormal: basis.normal,
        discForward: basis.forward,
      });
      volumeMaterial.uniforms.uCenterWorld.value.copy(group.position);
      const volumeMesh = new THREE.Mesh(
        new THREE.SphereGeometry(discOuter * 1.24, 64, 48),
        volumeMaterial,
      );
      volumeMesh.frustumCulled = false;
      volumeMesh.renderOrder = 8;
      group.add(volumeMesh);

      const record = {
        kind: 'planet', body, group, mesh, volumeMaterial,
        cloud: null, radius: visualRadius, orbitRadius, spin: 0, moonPivots: [],
      };
      this.bodies.push(record);
      this.blackHoleRecord = record;
      bodyMeshes.set(body.index, record);
      this._addMarker(record);
      return;
    }

    const material = chartMaterial(body, group.position, this.starRecords, timeHours, this.clock);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(visualRadius, 88, 56), material);
    const axis = new THREE.Group();
    axis.rotation.z = body.axialTilt || 0;
    group.add(axis);
    const spin = rand() * Math.PI * 2, globe = this._globe(body, mesh, visualRadius);
    if (globe) this._stand(body, mesh, axis, timeHours); else mesh.rotation.y = spin;
    mesh.userData.record = { kind: 'planet', body, group };
    axis.add(mesh);
    this.pickMeshes.push(mesh);

    const ringSpec = resolveRingSpec(body);
    let extent = visualRadius;
    if (ringSpec.present) {
      const innerR = visualRadius * THREE.MathUtils.clamp(ringSpec.innerRadiusRatio, 1.22, 1.56);
      const outerR = visualRadius * THREE.MathUtils.clamp(ringSpec.outerRadiusRatio, innerR / visualRadius + 0.62, 2.42);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(innerR, outerR, 192, 2),
        ringMaterial(ringSpec, innerR, outerR, visualRadius, material.uniforms.uLight),
      );
      ring.rotation.x = Math.PI / 2;
      axis.add(ring);
      const u = material.uniforms;
      u.uRingShadowEnabled.value = 1;
      u.uRingNormal.value.applyQuaternion(axis.quaternion);
      u.uRingParams.value.set(innerR / visualRadius, outerR / visualRadius, ringSpec.opticalDepth, ringSpec.seed);
      u.uRingGaps.value.set(...ringSpec.gaps, ringSpec.iceFraction);
      extent = outerR;
    }

    const record = {
      kind: 'planet', body, group, mesh, globe, extent, radius: visualRadius,
      orbitRadius, orbitLine,
      spin: globe ? 0 : 0.00055 + (strHash32(body.seed) % 1000) / 1000 * 0.00025,
      moonPivots: [],
    };
    this.bodies.push(record);
    bodyMeshes.set(body.index, record);
    this._addMarker(record);
  }

  // One moon: pivot + mesh + faint orbit track. Rides the parent's group so
  // the whole system stays coherent as the primary moves along its ephemeris.
  _buildMoon(moon, parent, moonOrbit, timeHours) {
    const km = moonOrbit / moon.orbitSpec.renderRadius;
    const moonSize = moonRadius(moon);
    const pivot = new THREE.Group();
    parent.group.add(pivot);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(moonSize, 32, 22),
      chartMaterial(moon, parent.group.position, this.starRecords, timeHours, this.clock),
    );
    const pos = orbitalPosition(moon.orbitSpec, timeHours, new THREE.Vector3()), group = new THREE.Group();
    group.position.set(pos.x * km, pos.y * km * 0.6, pos.z * km).add(parent.group.position); group.add(mesh); this.world.add(group);
    const globe = this._globe(moon, mesh, moonSize); if (globe) this._stand(moon, mesh, null, timeHours);
    // faint moon track
    const ringPts = [];
    for (let sIdx = 0; sIdx < 72; sIdx++) {
      const t = timeHours + moon.orbitSpec.periodHours * sIdx / 72;
      const p = orbitalPosition(moon.orbitSpec, t, new THREE.Vector3());
      ringPts.push(new THREE.Vector3(p.x * km, p.y * km * 0.6, p.z * km));
    }
    const ring = orbitTrack(ringPts, this.viewport, 0.055);
    ring.visible = false;
    pivot.add(ring);
    parent.moonPivots.push({ pivot, track: ring });
    const record = { kind: 'moon', body: moon, group, mesh, globe, parent, extent: moonSize, radius: moonSize, moonPivots: [] };
    mesh.userData.record = record; this.pickMeshes.push(mesh); this.moons.push(record); this._addMarker(record);
  }

  // The map of a world with ground, and the way it is turned at this hour.
  _globe(body, mesh, radius) {
    return mesh.material.uniforms.uToBody ? new ChartGlobe(mesh.material, { radius, size: body.radius, liquid: ['lush', 'ocean', 'toxic', 'lava'].includes(body.type) }) : null;
  }
  _stand(body, mesh, axis, hours) {
    orientationAt({ ...body, orbit: body.orbitSpec }, hours, mesh.quaternion);
    if (axis) mesh.quaternion.premultiply(axis.quaternion.clone().invert());
  }

  // The land of every world of the system, that of the one looked at first and in full.
  _drawMaps(dt) {
    if (!this.charts || !this.preview) return;
    this._drawClouds(dt);
    const star = this.preview.star.id, { selected } = this;
    for (const record of [...(selected ? [selected] : []), ...this.bodies, ...this.moons]) {
      if (!record.globe || record === selected && record.drawnAt === this._elapsed) continue;
      record.drawnAt = this._elapsed;
      const { body } = record, chosen = record === selected;
      const chart = record.chart = this.charts.of(`${star}/${body.bodyId}`, () => this.worlds.planet(star, body), chosen);
      const share = record.radius / Math.max(1e-6, (chosen ? this.cameraDistance : this.camera.position.distanceTo(record.group.position)) * Math.tan(CHART_FOV * Math.PI / 360));
      const near = chosen ? THREE.MathUtils.smoothstep(share, 0.55, 1.7) : 0;
      if (near > 0.3) {
        // a sheet as wide as the view and lying as it does
        const e = this.camera.matrixWorld.elements, turn = record.mesh.getWorldQuaternion(_turned).invert(), way = (i) => new THREE.Vector3(e[i], e[i + 1], e[i + 2]).applyQuaternion(turn), aspect = Math.max(1, this.camera.aspect);
        const wide = 2.06 * aspect * Math.tan(CHART_FOV * Math.PI / 360) * (this.cameraDistance / record.radius - 1);
        this.charts.look(chart, way(8), THREE.MathUtils.clamp(wide, 0.03, 1.1), [128, 288, 576, 896], { tall: THREE.MathUtils.clamp(1.3 / aspect, 0.5, 1), frame: { east: way(0), north: way(4) },
          wide: THREE.MathUtils.clamp(1.15 * this.viewport.x * this.renderer.getPixelRatio(), 1024, 3072) });
      }
      record.globe.frame(chart, record.mesh, { near, read: chosen ? 0.62 : 0, clouds: (record.mesh.material.userData.clouds ?? 0) * (1 - THREE.MathUtils.smoothstep(share, 0.34, 0.75)) * (chosen ? 0.8 : 1),
        camera: this.camera, pixel: 2 * Math.tan(CHART_FOV * Math.PI / 360) / (this.viewport.y * this.renderer.getPixelRatio()) }, dt);
    }
  }

  // The clouds of its giants, one after another and that of the one looked at first.
  _drawClouds(dt) {
    const giants = this.bodies.filter(({ mesh }) => mesh?.material?.uniforms?.uKnown), device = this.charts.card?.device();
    for (const { mesh } of giants) {
      const u = mesh.material.uniforms;
      u.uSun.value.copy(u.uLight.value[0]).applyQuaternion(mesh.getWorldQuaternion(_turned).invert());
      if (u.uMap.value && u.uKnown.value < 1) u.uKnown.value = Math.min(1, u.uKnown.value + dt / 0.9);
    }
    if (!device || this.clouding) return;
    const record = giants.find((r) => r === this.selected && !r.clouded) ?? giants.find((r) => !r.clouded); if (!record) return;
    record.clouded = this.clouding = true;
    giantAtlas(device).chart(record.body).then((made) => {
      this.clouding = false;
      if (made && this.bodies.includes(record)) record.mesh.material.uniforms.uMap.value = giantClouds(made);
    });
  }

  relabel() {
    for (const { record, el } of this.markers) {
      el.querySelector('b').textContent = localName(record.body?.name || '');
      el.querySelector('small').textContent = this.describeBody(record.body) || '';
    }
  }

  _addMarker(record) {
    const el = document.createElement('div');
    el.className = record.body?.type === 'blackHole' ? 'worldLabel blackHole' : 'worldLabel';
    el.innerHTML = '<div class="diamond"></div><div class="wlText"><b></b><small></small></div>';
    el.querySelector('b').textContent = localName(record.body?.name || '');
    el.querySelector('small').textContent = this.describeBody(record.body) || '';
    this.labelHost.appendChild(el);
    this.markers.push({ record, el });
    el.style.display = this.labelsVisible ? 'block' : 'none';
  }

  _focusDistance(record) {
    const radius = record.body.type === 'blackHole' ? 5.9 : record.radius;
    const diameter = record.extent > record.radius ? 0.185 : record.globe ? 0.46 : 0.248;
    return radius / (diameter * Math.tan(CHART_FOV * Math.PI / 360)) / Math.min(1, this.camera.aspect);
  }

  _refreshOrbits() {
    for (const record of this.bodies) {
      const active = record === this.selected || record === this.selected?.parent;
      const hover = record.body === this._hover;
      for (const moon of record.moonPivots) moon.track.visible = active || hover;
      if (!record.orbitLine) continue;
      const u = record.orbitLine.material.uniforms;
      u.uAlpha.value = active ? 0.36 : hover ? 0.25 : this.selected ? 0.03 : 0.084;
    }
  }

  selectBody(body) {
    const previous = this.selected;
    this.setHover(null);
    this.selected = [...this.bodies, ...this.moons].find(record => record.body === body) || null;
    if (previous !== this.selected) this.setMarks([]);
    for (const marker of this.markers) marker.el.classList.toggle('target', marker.record === this.selected);
    this._refreshOrbits();
    this.reticle.visible = !!this.selected;
    if (this.navArrow) this.navArrow.style.display = this.selected ? 'block' : 'none';
    if (!this.selected) {
      if (previous || !this.atOverview) this.resetView();
      return;
    }
    this.atOverview = false;
    const target = this.selected.group.position;
    let azimuth = this.cameraAzimuth;
    let elevation = this.cameraElevation;
    if (this.selected.body.type !== 'blackHole') {
      // A three-quarter phase reveals both surface and relief. Choose the
      // closer of the two views, retaining the current side of the light.
      const sun = this.lightCenter.clone().sub(target);
      const angle = Math.atan2(sun.x, sun.z) - azimuth;
      const delta = Math.atan2(Math.sin(angle), Math.cos(angle));
      azimuth += delta - Math.sign(delta || 1) * 1.04;
      elevation = THREE.MathUtils.clamp(elevation, 0.29, 0.55);
    }
    this.tweenCamera({
      toTarget: target, toAzimuth: azimuth, toElevation: elevation,
      toDistance: this._focusDistance(this.selected), duration: 0.55,
    });
  }

  frame(dt) {
    this._elapsed = (this._elapsed || 0) + dt;
    const t = this._elapsed;
    if (this._cameraTween) {
      const tw = this._cameraTween;
      const elapsed = (performance.now() - tw.startedAt) / 1000;
      const p = THREE.MathUtils.clamp(elapsed / Math.max(0.001, tw.duration), 0, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      this.cameraAzimuth = THREE.MathUtils.lerp(tw.fromAzimuth, tw.toAzimuth, ease);
      this.cameraElevation = THREE.MathUtils.lerp(tw.fromElevation, tw.toElevation, ease);
      this.cameraDistance = THREE.MathUtils.lerp(tw.fromDistance, tw.toDistance, ease);
      this.cameraTarget.lerpVectors(tw.fromTarget, tw.toTarget, ease);
      this.updateCamera();
      if (p >= 1) this._cameraTween = null;
    }
    this.clock.value = t;
    this.sky?.position.copy(this.camera.position);
    for (const star of this.starRecords || []) {
      star.core.rotation.y = t * 0.032;
      star.core.rotation.z = t * 0.012;
      star.flames.quaternion.copy(this.camera.quaternion);
      if (star.orbit && star.orbitScale) {
        const position = orbitalPosition(star.orbit, this.timeHours + t * 18, new THREE.Vector3());
        star.group.position.set(position.x * star.orbitScale, position.y * star.orbitScale + STAR_CENTER_Y, position.z * star.orbitScale);
      }
    }
    if (this.sheet) {
      this.sheet.uniforms.uTime.value = t;
      if (this.preview?.isBlackHoleSystem) this._syncSheetMasses();
      this.sheet.uniforms.uStarPos.value.copy(this.lightCenter);
    }
    if (this.preview?.isBlackHoleSystem && this.starRecords?.[0]) {
      this.lightCenter.copy(this.starRecords[0].group.position);
    }
    for (const record of this.bodies) {
      record.mesh.rotation.y += record.spin * 60 * dt;
      if (record.volumeMaterial) {
        record.volumeMaterial.uniforms.uTime.value = t;
        record.group.getWorldPosition(record.volumeMaterial.uniforms.uCenterWorld.value);
      }
    }
    this._drawMaps(dt);
    this._focusVisibility();
    this._updateMarkers(t);
    if (!this.contextLost) this.composer.render();
  }

  _focusVisibility() {
    // At inspection distance, another planet's satellite can cross right
    // through the subject. Only keep its own satellites, and omit chart
    // objects that would occult it while orbiting the focused camera.
    const subject = this.selected;
    const close = subject && !subject.volumeMaterial && this.cameraDistance < this.defaultView.distance * 0.6;
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const axis = new THREE.Vector3();
    const clear = record => {
      if (!close || record === subject) return true;
      axis.subVectors(record.group.position, subject.group.position);
      const depth = axis.dot(look);
      const radius = record.extent || record.radius;
      if (depth > radius) return true;
      const miss = axis.addScaledVector(look, -depth).length();
      return miss > radius + subject.radius * 1.15;
    };
    // beside a map there is no room for a globe as large as itself, unless it is the one it goes round
    const small = record => !close || !subject.globe || record === subject || record === subject.parent || this.cameraDistance * record.extent < 0.6 * subject.radius * this.camera.position.distanceTo(record.group.position);
    for (const star of this.starRecords) star.group.visible = clear(star);
    for (const record of this.bodies) {
      record.group.visible = clear(record) && small(record);
      for (const moon of record.moonPivots) moon.pivot.visible = !close || record === subject || record === subject.parent;
    }
    for (const record of this.moons) record.group.visible = !close ? record.parent.group.visible : record === subject || record.parent === subject || record.parent === subject.parent && clear(record);
    if (this.sheet) this.sheet.mesh.visible = !(subject?.globe && this.cameraDistance < subject.radius * 14);
  }

  _updateMarkers(t) {
    const { x: w, y: h } = this.viewport;
    const px = h * 0.5 * this.camera.projectionMatrix.elements[5];
    const occupied = this.getPanels();
    const center = new THREE.Vector3();
    const project = (record, point) => {
      center.copy(record.group.position).applyMatrix4(this.camera.matrixWorldInverse);
      const scale = -px / center.z;
      point.x = w / 2 + center.x * scale;
      point.y = h / 2 - center.y * scale;
      point.r = record.radius * scale;
      point.visible = record.group.visible && center.z < -this.camera.near && point.x > 0 && point.x < w && point.y > 0 && point.y < h;
      if (point.visible) {
        const { x, y, r } = point;
        occupied.push({ left: x-r, right: x+r, top: y-r, bottom: y+r });
      }
    };
    for (const star of this.starRecords) project(star, {});
    for (const m of this.markers) project(m.record, m);

    // Keep an entire name on one side of the disc. Reserve placements for
    // the selected and hovered targets before the rest of the system.
    const priority = m => m.record === this.selected ? 2 : m.record.body === this._hover ? 1 : 0;
    for (const m of [...this.markers].sort((a,b) => priority(b) - priority(a))) {
      const { record, el, x, y, r } = m;
      m.box = null;
      const quiet = record.kind === 'moon' && ![this.selected, this.selected?.parent].includes(record.parent) && record !== this.selected && record.body !== this._hover;
      if (record === this.selected) {
        const radius = record.body.type === 'blackHole' ? record.radius * 1.65 : record.radius;
        this.reticle.position.copy(record.group.position);
        this.reticle.quaternion.copy(this.camera.quaternion);
        this.reticle.scale.setScalar(radius * 1.11 * (1 + Math.sin(t * 1.35) * 0.006));
        if (this.navArrow) {
          this.navArrow.style.left = (x - 4) + 'px';
          this.navArrow.style.top = (y + r * 1.17) + 'px';
        }
      }
      if (!this.labelsVisible) continue;
      if (m.visible && !quiet && !(record === this.selected && r > h * 0.46)) {
        const half = record === this.selected ? 19 : 12;
        const width = 32 + Math.max(localName(record.body.name).length * (isChinese() ? 15 : 8), record === this.selected ? 62 : 0);
        const offset = (record.body.type === 'blackHole' ? r * 2.45 : r) + half + 7;
        const left = THREE.MathUtils.clamp(x - 9, 8, w - width - 8);
        const candidates = [[left, y-offset], [x-width+9, y-offset], [x+r+10, y],
          [x-r-width-10, y], [left, y+offset], [x-width+9, y+offset]];
        let best = Infinity;
        for (const [l, cy] of candidates) {
          const box = { left: l, right: l+width, top: cy-half, bottom: cy+half };
          if (l < 6 || box.right > w-6 || box.top < 6 || box.bottom > h-6) continue;
          let cost = 0;
          for (const b of occupied) {
            cost += Math.max(0, Math.min(box.right,b.right)-Math.max(l,b.left))
              * Math.max(0, Math.min(box.bottom,b.bottom)-Math.max(box.top,b.top));
          }
          if (cost < best && (cost === 0 || priority(m))) {
            m.box = box;
            best = cost;
          }
          if (!cost) break;
        }
        if (m.box) {
          occupied.push(m.box);
          el.style.transform = `translate(${Math.round(m.box.left+9)}px,${Math.round(m.box.top+half)}px) translate(-50%,-50%)`;
        }
      }
      el.style.opacity = m.box ? '1' : '0';
    }
    this._updateMarks(px, occupied);
  }

  // The marks on the globe that is looked at. The nearer it is, the more of them have room for a name.
  _updateMarks(px, occupied) {
    const s = this.selected; if (!this.marks.length || !s) return;
    const { x: w, y: h } = this.viewport, turn = s.mesh.getWorldQuaternion(_turned), eye = this.camera.position, near = this.cameraDistance / s.radius, taken = [...this.getPanels()];
    this.reticle.visible = near > 7;
    const order = { goal: 0, spot: 0, self: 1, ship: 2, kept: 3, first: 4, met: 5 };
    for (const m of [...this.marks].sort((a, b) => (b.on ? 1 : 0) - (a.on ? 1 : 0) || order[a.sort] - order[b.sort])) {
      _spot.set(m.dir.x, m.dir.y, m.dir.z).applyQuaternion(turn);
      const facing = _spot.dot(eye.clone().sub(s.group.position).normalize()) * near - 1;     // above the horizon where it is more than none
      _spot.multiplyScalar(s.radius * (1 + (s.globe?.material.uniforms.uTop.value ?? 0) * 0.5)).add(s.group.position).applyMatrix4(this.camera.matrixWorldInverse);
      const x = w / 2 - _spot.x * px / _spot.z, y = h / 2 + _spot.y * px / _spot.z, seen = THREE.MathUtils.clamp(facing / 0.12, 0, 1) * (x > 8 && x < w - 8 && y > 8 && y < h - 8 ? 1 : 0);
      const wide = 26 + m.name.length * (isChinese() ? 14 : 7.5), right = { left: x - 10, right: x + wide, top: y - 11, bottom: y + 11 };
      const open = (box) => !taken.some((b) => Math.min(b.right, box.right) > Math.max(b.left, box.left) && Math.min(b.bottom, box.bottom) > Math.max(b.top, box.top));
      // one's own name is always there, and before the mark where there is no room behind it
      const left = { ...right, left: x - wide, right: x + 10 }, turned = m.sort === 'self' && !open(right), box = turned ? left : right, free = turned || open(right);
      m.el.classList.toggle('is-left', turned); m.at = seen > 0.4 ? { x, y } : null;
      if (seen && (free || m.on)) taken.push(box);
      m.el.classList.toggle('is-bare', !free && !m.on);
      m.el.style.opacity = seen.toFixed(2); m.el.style.pointerEvents = seen > 0.4 ? 'auto' : 'none'; m.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      if (m.way) { // the way one faces, as it lies on the globe from here
        _spot.set(m.dir.x + m.way.x * 0.02, m.dir.y + m.way.y * 0.02, m.dir.z + m.way.z * 0.02).normalize().applyQuaternion(turn)
          .multiplyScalar(s.radius * (1 + (s.globe?.material.uniforms.uTop.value ?? 0) * 0.5)).add(s.group.position).applyMatrix4(this.camera.matrixWorldInverse);
        m.el.style.setProperty('--turn', `${Math.atan2(w / 2 - _spot.x * px / _spot.z - x, y - h / 2 - _spot.y * px / _spot.z).toFixed(3)}rad`);
      }
    }
  }

  dispose() {
    this.clearSystem();
    if (this.programs) this._disposeSystemObjects([this.programs]);
    for (const pass of this.composer.passes) pass.dispose?.();
    this.composer.dispose();
    for (const retired of this.retiredSystems) this._disposeSystemObjects(retired.objects);
    this.retiredSystems.clear();
    this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this._onContextRestored, false);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.domElement.remove();
  }
}
