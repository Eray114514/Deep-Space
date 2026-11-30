// C2 mechanism probe: can a GLSL onBeforeCompile patch be carried over as
// WGSL functions on node-material hooks, keeping three's lighting/shadows?
//  1. reference() reads the original { value } uniform objects each frame
//  2. custom attributes and vertex-stage varyings
//  3. wgslFn with texture params and module-scope var<private> globals shared
//     between functions (the GLSL patches pass gSnowW etc. between stages)
//  4. one surface evaluation packed into a mat4, split across hooks
import * as THREE from 'three/webgpu';
import {
  wgslFn, wgsl, reference, attribute, varying, texture, positionLocal, normalView, uv,
} from 'three/tsl';

const W = 800, H = 450;
const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true });
renderer.setSize(W, H);
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
await renderer.init();
const errors = [];
const origError = console.error;
console.error = (...a) => { errors.push(a.join(' ').slice(0, 300)); origError(...a); };

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202830);
const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
camera.position.set(0, 3, 6);
camera.lookAt(0, 0, 0);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.set(2, 4, 3);
sun.castShadow = true;
scene.add(sun, new THREE.AmbientLight(0x404050, 1));

// The "old" uniform objects, shared with JS code that keeps writing .value.
const uniforms = {
  uLift: { value: 0.4 },
  uTint: { value: new THREE.Color(0.9, 0.5, 0.2) },
};
const geo = new THREE.PlaneGeometry(6, 6, 64, 64).rotateX(-Math.PI / 2);
const bump = new Float32Array(geo.attributes.position.count);
for (let i = 0; i < bump.length; i++) bump[i] = Math.sin(geo.attributes.position.getX(i) * 2) * Math.cos(geo.attributes.position.getZ(i) * 2);
geo.setAttribute('aBump', new THREE.BufferAttribute(bump, 1));

const c = document.createElement('canvas'); c.width = c.height = 64;
const g = c.getContext('2d');
for (let y = 0; y < 64; y += 8) for (let x = 0; x < 64; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? '#ddd' : '#555'; g.fillRect(x, y, 8, 8); }
const checker = new THREE.CanvasTexture(c);
checker.wrapS = checker.wrapT = THREE.RepeatWrapping;

// GLSL global "set in color_fragment, read in normal_fragment" as var<private>.
const globals = wgsl(/* wgsl */`
  var<private> gStripe: f32 = 0.0;
  fn stripeOf(p: vec3f) -> f32 { return step(0.5, fract(p.x * 1.5)); }
`);
const vertexFn = wgslFn(/* wgsl */`
  fn lifted(p: vec3f, bump: f32, lift: f32) -> vec3f { return p + vec3f(0.0, bump * lift, 0.0); }
`);
const surfaceFn = wgslFn(/* wgsl */`
  fn surface(local: vec3f, tint: vec3f, tex: texture_2d<f32>, samp: sampler, st: vec2f) -> mat4x4<f32> {
    gStripe = stripeOf(local);
    let base = textureSample(tex, samp, st * 4.0).rgb * tint;
    let albedo = mix(base, vec3f(0.1, 0.6, 0.9), gStripe);
    let rough = mix(0.8, 0.2, gStripe);
    let tilt = vec3f(0.25 * gStripe, 0.0, 0.0);
    return mat4x4<f32>(vec4f(albedo, 1.0), vec4f(rough, 0.0, 0.0, 0.0), vec4f(tilt, 0.0), vec4f(0.0));
  }
`, [globals]);

const lift = reference('value', 'float', uniforms.uLift);
const tint = reference('value', 'color', uniforms.uTint);
const localPos = varying(positionLocal, 'vLocalPos');
const material = new THREE.MeshStandardNodeMaterial();
material.positionNode = vertexFn({ p: positionLocal, bump: attribute('aBump', 'float'), lift });
const surf = surfaceFn({ local: localPos, tint, tex: texture(checker), samp: texture(checker), st: uv() }).toVar('surf');
material.colorNode = surf.element(0).xyz;
material.roughnessNode = surf.element(1).x;
material.normalNode = normalView.add(surf.element(2).xyz).normalize();
const mesh = new THREE.Mesh(geo, material);
mesh.receiveShadow = true;
scene.add(mesh);
const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardNodeMaterial({ color: 0xffffff }));
box.position.y = 1.2;
box.castShadow = true;
scene.add(box);

renderer.render(scene, camera);
await new Promise((r) => setTimeout(r, 300));
// JS keeps writing the original uniform objects: the frame must follow.
uniforms.uLift.value = 1.2;
uniforms.uTint.value.setRGB(0.3, 0.9, 0.3);
renderer.render(scene, camera);
await new Promise((r) => setTimeout(r, 300));
window.nodeProbeResult = { errors };
