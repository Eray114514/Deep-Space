// Navigation, flood and work lights of the Zhenhai dockyard as points of
// glare. Each record of zhenhai-lights.bin is 11 floats: position, facing,
// colour, lens size in metres and kind (0 shaded lamp, 1 strobe, 2 slow
// beacon, 3 bare lamp). A lamp never falls below a pixel, so the yard still
// glitters from orbit.
import * as THREE from 'three';
import { worldMaterialPort } from '../webgpu/registry.js';

const layout = [['tick', 'f32'], ['night', 'f32'], ['height', 'f32'], ['gain', 'f32']];

// `away` is the unit vector from lamp to eye. Returns glare size in pixels
// (x) and radiance scale (y).
const glare = /* glsl */`
  float facing = dot(lamp.xyz,away);
  float kind = lamp.w;
  float cone = smoothstep(-0.08,0.42,facing);
  cone = mix(cone,0.35+0.65*smoothstep(-0.6,0.5,facing),step(0.5,kind));
  cone = mix(cone,1.0,step(2.5,kind));
  float seed = fract(dot(position,vec3(0.0137,0.0611,0.0287)));
  float strobe = pow(max(0.0,sin(tick*4.4+seed*6.2832)),24.0)+0.7*pow(max(0.0,sin(tick*4.4+seed*6.2832-0.62)),24.0);
  float beacon = 0.06+0.94*pow(0.5+0.5*sin(tick*2.2+seed*6.2832),6.0);
  float pulse = 1.0;
  pulse = mix(pulse,strobe,step(0.5,kind)*step(kind,1.5));
  pulse = mix(pulse,beacon,step(1.5,kind)*step(kind,2.5));
  // The lens itself, then the bloom around it, in pixels.
  float lens = glow.w*scale/range;
  float size = clamp(lens*11.0,3.8+1.6*night,72.0);
  float tiny = smoothstep(0.0,0.12,lens);
  float power = cone*pulse*gain*(0.58+0.87*night)*mix(0.06,1.0,tiny);
`;
const disc = /* glsl */`
  float r2 = dot(p,p);
  float core = exp(-r2*18.0);
  float halo = exp(-sqrt(r2)*4.5)*0.29;
  float fade = 1.0-smoothstep(0.72,1.0,sqrt(r2));
  vec3 radiance = (colour*halo+mix(colour,vec3(1.0),0.25)*core)*fade*level;
`;
const mathWGSL = code => code.replace(/\b(float|vec[234]) (\w+) =/g, 'var $2 =').replace(/\b(vec[234])\(/g, '$1f(');

const wgsl = /* wgsl */`
struct YardLights {
  ${layout.map(([key, t]) => key + ': ' + t + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: YardLights;
struct Out {
  @builtin(position) position: vec4f,
  @location(0) pointCoord: vec2f,
  @location(1) colour: vec3f,
  @location(2) level: f32,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) lampIn: vec4f, @location(2) glow: vec4f,
              @builtin(vertex_index) vertex: u32) -> Out {
  var out: Out;
  let world = (object.modelMatrix*vec4f(position,1.0)).xyz;
  let toEye = frame.cameraPosition-world;
  let range = max(length(toEye),1.0);
  let away = toEye/range;
  let lamp = vec4f((object.modelMatrix*vec4f(lampIn.xyz,0.0)).xyz,lampIn.w);
  let tick = U.tick;
  let night = U.night;
  let gain = U.gain;
  let scale = frame.projectionMatrix[1][1]*frame.viewport.w*0.5;
  ${mathWGSL(glare)}
  // Stand clear of the fitting so the plate behind cannot clip the bloom.
  var mv = object.modelViewMatrix*vec4f(position,1.0);
  mv = vec4f(mv.xyz*(1.0-min(0.5,(3.0+glow.w*3.0)/range)),1.0);
  let sprite = worldPointSprite(frame.projectionMatrix*mv,size,vertex);
  out.position = sprite.position;
  out.pointCoord = sprite.pointCoord;
  out.colour = glow.rgb;
  out.level = power;
  return out;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let p = i.pointCoord*2.0-1.0;
  let colour = i.colour;
  let level = i.level;
  ${mathWGSL(disc)}
  return vec4f(radiance,1.0);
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

export function yardLights(bytes) {
  const data = new Float32Array(bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const count = Math.floor(data.length / 11);
  const position = new Float32Array(count * 3), lamp = new Float32Array(count * 4), glow = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = i * 11;
    position.set(data.subarray(o, o + 3), i * 3);
    lamp.set(data.subarray(o + 3, o + 6), i * 4);
    lamp[i * 4 + 3] = data[o + 10];
    glow.set(data.subarray(o + 6, o + 10), i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aLamp', new THREE.BufferAttribute(lamp, 4));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glow, 4));
  geometry.computeBoundingSphere();
  const size = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    name: 'Zhenhai / yard lights',
    uniforms: { tick: { value: 0 }, night: { value: 0 }, height: { value: 1080 }, gain: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aLamp, aGlow;
      uniform float tick, night, height, gain;
      varying vec3 colour;
      varying float level;
      void main() {
        vec3 world = (modelMatrix*vec4(position,1.0)).xyz;
        vec3 toEye = cameraPosition-world;
        float range = max(length(toEye),1.0);
        vec3 away = toEye/range;
        vec4 lamp = vec4(mat3(modelMatrix)*aLamp.xyz,aLamp.w);
        vec4 glow = aGlow;
        float scale = projectionMatrix[1][1]*height*0.5;
        ${glare}
        vec4 mv = modelViewMatrix*vec4(position,1.0);
        mv.xyz *= 1.0-min(0.5,(3.0+glow.w*3.0)/range);
        gl_Position = projectionMatrix*mv;
        gl_PointSize = size;
        colour = glow.rgb;
        level = power;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec3 colour;
      varying float level;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = gl_PointCoord*2.0-1.0;
        ${disc}
        gl_FragColor = vec4(radiance,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, port(material));
  points.name = 'Zhenhai / lights';
  points.renderOrder = 3;
  points.onBeforeRender = renderer => {
    material.uniforms.height.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y;
  };
  return points;
}
