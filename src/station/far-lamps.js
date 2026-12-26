// The lamps of the port from kilometres away. A strip of them is fifteen metres
// wide and a pixel there is a hundred: whether a frame hits it is luck, and the
// port glitters without end. From where a lamp grows smaller than a pixel on, a soft
// point of the same light stands in for it, wide enough that every frame sees it.
// The records come from tools/blender/tianque/lamps.mjs.
import * as THREE from 'three';
import { worldMaterialPort } from '../webgpu/registry.js';

const COLUMNS = 12;
const FROM = [16000, 40000]; // metres: from where on, and from where on alone
/** The assemblies whose lamps are in the table. */
export const farLit = /^(Spindle|Equator|Residence|Works|Passenger|Capital|Freight|Train)_Trim$/;
/** What marks them in the paint: that much below the number of any material. */
export const LIT_TWICE = 40;

/** How far the points have taken over from the lamps themselves, by the range (GLSL and WGSL). */
export const takenOver = range => `smoothstep(${Math.log2(FROM[0]).toFixed(3)},${Math.log2(FROM[1]).toFixed(3)},log2(max(1.0,${range})))`;

const layout = [['flux', 'vec3f'], ['phase', 'f32'], ['layerCoverage', 'f32'], ['height', 'f32']];

// `away` is the unit vector from lamp to eye, `scale` the pixels to a unit of
// height at arm's length. Of a lamp the eye sees the half turned towards it.
// A speck smaller than a pixel never came through at its full strength, and the
// port at night is matched to that: at full strength it is strung with beads.
const light = /* glsl */`
  float metres = range/scale;
  float seen = max(0.0,.5*dot(facing,away)+.25*area);
  float power = .39*(brightness>9.0 ? .14+9.0*pow(max(0.0,cos(phase)),44.0) : brightness);
  float afar = smoothstep(11.0,15.5,log2(max(1.0,range)));
  power *= (1.0+afar*mix(2.6,.4,clamp(flux.g*2.0,0.0,1.0)))*seen/(metres*metres*4.02);
  power *= .55*${takenOver('range')}*layerCoverage;
`;
// Eight tenths of a pixel wide (sigma), seven pixels across in all.
const SIZE = 7;
const disc = `exp(-dot(p,p)*${((SIZE / 2) ** 2 / (2 * .8 ** 2)).toFixed(3)})`;
const mathWGSL = code => code.replace(/\bfloat (\w+) =/g, 'var $1 =')
  .replace(/\((\w+>[\d.]+) \? ([^:]+) : (\w+)\)/, 'select($3,$2,$1)');

const wgsl = /* wgsl */`
struct FarLamps {
  ${layout.map(([key, type]) => key + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: FarLamps;
struct Out {
  @builtin(position) position: vec4f,
  @location(0) pointCoord: vec2f,
  @location(1) colour: vec3f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) lamp: vec4f, @location(2) glow: vec4f,
              @builtin(vertex_index) vertex: u32) -> Out {
  var out: Out;
  let toEye = frame.cameraPosition-(object.modelMatrix*vec4f(position,1.0)).xyz;
  let range = max(length(toEye),1.0);
  let away = toEye/range;
  let facing = (object.modelMatrix*vec4f(lamp.xyz,0.0)).xyz;
  let area = lamp.w;
  let brightness = glow.w;
  let flux = U.flux;
  let phase = U.phase;
  let layerCoverage = U.layerCoverage;
  let scale = frame.projectionMatrix[1][1]*frame.viewport.w*0.5;
  ${mathWGSL(light)}
  // Stand clear of the deck by more than the point is wide there.
  var mv = object.modelViewMatrix*vec4f(position,1.0);
  mv = vec4f(mv.xyz*(1.0-min(0.5,3.0/range+4.0/scale)),1.0);
  let sprite = worldPointSprite(frame.projectionMatrix*mv,select(0.0,${SIZE.toFixed(1)},power>0.0),vertex);
  out.position = sprite.position;
  out.pointCoord = sprite.pointCoord;
  out.colour = glow.rgb*power;
  return out;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let p = i.pointCoord*2.0-1.0;
  // Next to opaque a thing would tell the upscaler to forget what stood here.
  // The light is the same: the blend multiplies it by the opacity again.
  return vec4f(i.colour*(64.0*${disc}),1.0/64.0);
}`;

const port = worldMaterialPort((material) => {
  material.userData.wgslWorld = {
    code: wgsl, layout, uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['aLamp', 'vec4f'], ['aGlow', 'vec4f']],
    pointSprites: true, phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'additive' },
  };
  return material;
});

export class FarLamps {
  constructor(bytes, finish) {
    const data = new Float32Array(bytes);
    const { flux, phase, layerCoverage } = finish.uniforms, size = new THREE.Vector2();
    this.root = new THREE.Group();
    this.root.name = 'Tianque / lamps from afar';
    this.material = port(new THREE.ShaderMaterial({
      name: 'Tianque / lamps from afar',
      uniforms: { flux, phase, layerCoverage, height: { value: 1080 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aLamp, aGlow;
        uniform vec3 flux;
        uniform float phase, layerCoverage, height;
        varying vec3 colour;
        void main() {
          vec3 toEye = cameraPosition-(modelMatrix*vec4(position,1.0)).xyz;
          float range = max(length(toEye),1.0);
          vec3 away = toEye/range;
          vec3 facing = mat3(modelMatrix)*aLamp.xyz;
          float area = aLamp.w, brightness = aGlow.w;
          float scale = projectionMatrix[1][1]*height*0.5;
          ${light}
          vec4 mv = modelViewMatrix*vec4(position,1.0);
          mv.xyz *= 1.0-min(0.5,3.0/range+4.0/scale);
          gl_Position = projectionMatrix*mv;
          gl_PointSize = power>0.0 ? ${SIZE.toFixed(1)} : 0.0;
          colour = aGlow.rgb*power;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */`
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec3 colour;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 p = gl_PointCoord*2.0-1.0;
          gl_FragColor = vec4(colour*${disc},1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.frames = [0, 1, 2].map((frame) => {
      const rows = [];
      for (let o = 0; o < data.length; o += COLUMNS) if (data[o + 3] === frame) rows.push(o);
      const pick = (from, width) => new THREE.BufferAttribute(Float32Array.from(rows.flatMap(o => [...data.subarray(o + from, o + from + width)])), width);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', pick(0, 3));
      geometry.setAttribute('aLamp', pick(4, 4));
      geometry.setAttribute('aGlow', pick(8, 4));
      const points = new THREE.Points(geometry, this.material);
      points.frustumCulled = false;
      points.renderOrder = 3;
      points.onBeforeRender = (renderer) => {
        this.material.uniforms.height.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y;
      };
      this.root.add(points);
      return points;
    });
  }

  /** The port is ninety kilometres from end to end: some of its lamps are far off from any place on it. */
  update(visible, residence, train) {
    this.root.visible = visible;
    this.frames[1].rotation.y = residence;
    this.frames[2].rotation.y = train;
  }

  dispose() {
    for (const { geometry } of this.frames) geometry.dispose();
    this.material.dispose();
  }
}
