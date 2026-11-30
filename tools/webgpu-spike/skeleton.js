// WebGPU migration spike, test 2: does the frame skeleton stand up?
//  - three.js WebGPURenderer with a reversed (float) depth buffer
//  - planet-scale scene, camera-relative: eye 1.8 m above ground, near 5 cm,
//    the whole planet in view; thin plates 1-2 cm apart probe for z-fighting
//  - a raw WGSL pass, written against plain bind groups, reads three's colour
//    and depth targets on the same GPUDevice and writes a three render target:
//    heavy passes can be ported verbatim instead of rewritten as TSL nodes.
import * as THREE from 'three/webgpu';
import { texture as texNode, uv as uvNode } from 'three/tsl';

const W = 1600, H = 900;
const R = 6371000, EYE = 1.8;
const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true, antialias: false });
renderer.setSize(W, H);
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
await renderer.init();
const backendName = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL-fallback';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, W / H, 0.05, 1e8);
camera.position.set(0, 0, 0);
camera.lookAt(0, -0.06, -1);

// Planet, camera-relative: centre R + eye height below.
const planet = new THREE.Mesh(new THREE.SphereGeometry(R, 720, 360),
  new THREE.MeshStandardNodeMaterial({ color: 0x3a5a2c, roughness: 0.9 }));
planet.position.set(0, -R - EYE, 0);
scene.add(planet);

// Local ground patch, tangent at the eye, with rolling relief (CPU heightfield).
const patch = new THREE.PlaneGeometry(40000, 40000, 400, 400);
patch.rotateX(-Math.PI / 2);
const pos = patch.attributes.position;
for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i), z = pos.getZ(i);
  const d = Math.hypot(x, z);
  const relief = d < 60 ? 0 : (Math.sin(x * 0.0011) * Math.cos(z * 0.0013) * 90 + Math.sin(x * 0.004 + z * 0.003) * 14) * Math.min(1, (d - 60) / 400);
  pos.setY(i, relief - d * d / (2 * R) - EYE);       // follow the curvature
}
patch.computeVertexNormals();
scene.add(new THREE.Mesh(patch, new THREE.MeshStandardNodeMaterial({ color: 0x4f6b35, roughness: 0.95 })));

// Z-fight probes: stacks of plates 1 cm and 2 cm apart at 3, 30, 300 m.
const colors = [0xd04030, 0x30a0d0, 0xe0c040];
for (const [dist, gap] of [[3, 0.01], [30, 0.01], [300, 0.02], [300, 0.01]]) {
  const size = dist * 0.12;
  const x = gap === 0.02 ? -size * 0.6 : (dist === 300 ? size * 0.6 : 0);
  colors.forEach((c, k) => {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(size, size * 0.5),
      new THREE.MeshStandardNodeMaterial({ color: c, roughness: 0.6 }));
    plate.position.set(x + k * size * 0.18, -EYE + size * 0.4, -dist - k * gap);
    scene.add(plate);
  });
}
// Distant landmarks: towers at 2, 8, 30 km.
for (const [d, h] of [[2000, 120], [8000, 600], [30000, 2500]]) {
  const tower = new THREE.Mesh(new THREE.BoxGeometry(h * 0.15, h, h * 0.15),
    new THREE.MeshStandardNodeMaterial({ color: 0x8a8a90, roughness: 0.5 }));
  tower.position.set(d * 0.25, h / 2 - EYE - d * d / (2 * R), -d);
  scene.add(tower);
}
const sun = new THREE.DirectionalLight(0xfff2e0, 3.2);
sun.position.set(-0.4, 0.35, -0.6);
scene.add(sun, new THREE.HemisphereLight(0x9ab8e8, 0x3a3020, 0.8));

// ---- render the scene into a target with a depth texture
const sceneRT = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W, H, THREE.FloatType) });
const fogRT = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType });
renderer.setRenderTarget(sceneRT);
renderer.render(scene, camera);
renderer.setRenderTarget(fogRT);
renderer.clear();                     // makes three allocate fogRT's GPU texture
renderer.setRenderTarget(null);

// ---- raw WGSL pass on three's device and textures
const device = renderer.backend.device;
const gpuTex = (t) => renderer.backend.get(t).texture;
const fogModule = device.createShaderModule({ code: /* wgsl */`
  struct Cam { invProj: mat4x4f, near: f32, far: f32, pad: vec2f }
  @group(0) @binding(0) var colorTex: texture_2d<f32>;
  @group(0) @binding(1) var depthTex: texture_depth_2d;
  @group(0) @binding(2) var<uniform> cam: Cam;
  @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  }
  @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let px = vec2i(pos.xy);
    let color = textureLoad(colorTex, px, 0);
    let z = textureLoad(depthTex, px, 0);           // reversed: 1 near, 0 far
    let size = vec2f(textureDimensions(colorTex));
    let ndc = vec2f(pos.x / size.x * 2.0 - 1.0, 1.0 - pos.y / size.y * 2.0);
    let sky = mix(vec3f(0.55, 0.68, 0.85), vec3f(0.18, 0.32, 0.62), clamp(ndc.y * 1.6 + 0.4, 0.0, 1.0));
    if (z <= 0.0) { return vec4f(sky, 1.0); }
    let view = cam.invProj * vec4f(ndc, z, 1.0);
    let dist = length(view.xyz / view.w);
    let fog = 1.0 - exp(-dist / 26000.0);
    return vec4f(mix(color.rgb, sky * 0.95, fog), 1.0);
  }` });
const fogPipeline = device.createRenderPipeline({
  layout: 'auto',
  vertex: { module: fogModule, entryPoint: 'vs' },
  fragment: { module: fogModule, entryPoint: 'fs', targets: [{ format: gpuTex(fogRT.texture).format }] },
});
const camBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
const camData = new Float32Array(20);
camData.set(camera.projectionMatrixInverse.elements, 0);
camData[16] = camera.near; camData[17] = camera.far;
device.queue.writeBuffer(camBuf, 0, camData);
const bind = device.createBindGroup({
  layout: fogPipeline.getBindGroupLayout(0),
  entries: [
    { binding: 0, resource: gpuTex(sceneRT.texture).createView() },
    { binding: 1, resource: gpuTex(sceneRT.depthTexture).createView() },
    { binding: 2, resource: { buffer: camBuf } },
  ],
});
const enc = device.createCommandEncoder();
const pass = enc.beginRenderPass({ colorAttachments: [{ view: gpuTex(fogRT.texture).createView(), loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 1, 1] }] });
pass.setPipeline(fogPipeline); pass.setBindGroup(0, bind); pass.draw(3); pass.end();
device.queue.submit([enc.finish()]);

// ---- back to three: show the raw pass's output with a TSL quad
const quadMat = new THREE.MeshBasicNodeMaterial();
quadMat.colorNode = texNode(fogRT.texture, uvNode());
const quad = new THREE.QuadMesh(quadMat);
quad.render(renderer);

window.skeletonResult = { backend: backendName, reversed: renderer.reversedDepthBuffer, adapter: renderer.backend.adapter?.info?.architecture || '' };
