// The wrist's hologram by itself, over a picture of the game (tools/wrist-lab.mjs).
import * as THREE from 'three';
import { Planet } from '/src/planet.js';
import { generateSystemSpec } from '/src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '/src/galaxy-layout.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '/src/world-config.js';
import { HoloPass } from '/src/atlas/holo-pass.js';
import { GLOBE, HoloScene, TABLE } from '/src/atlas/holo-scene.js';
import { WristView } from '/src/atlas/wrist-view.js';
import { Charts } from '/src/atlas/charts.js';
import { ChartCard } from '/src/atlas/chart-card.js';

const galaxy = getGalaxyConfig(ACTIVE_GALAXY_ID), catalog = new GalaxyCatalog(galaxy.seed);
function world(system, bodyId) {
  const id = system || HOME_SYSTEM_ID, sys = generateSystemSpec(galaxy.seed, catalog.getSystem(id));
  const tune = (b) => resolveBodyTuning({ galaxyId: galaxy.id, seed: galaxy.seed, systemId: id, bodyId: b });
  const specs = applySystemBodyTuning(sys, tune);
  return new Planet({ ...specs.bodies.find((b) => b.bodyId === bodyId), posUniv: new THREE.Vector3(), tuning: tune(bodyId), deferRoots: true });
}
const adapter = await navigator.gpu.requestAdapter(), l = adapter.limits, bad = [];
const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: l.maxStorageBufferBindingSize, maxBufferSize: l.maxBufferSize, maxStorageBuffersPerShaderStage: Math.min(10, l.maxStorageBuffersPerShaderStage) } });
device.addEventListener('uncapturederror', (e) => bad.push(e.error.message));
const pass = new HoloPass(device); await pass.prewarm();
const charts = new Charts(new URLSearchParams(location.search).get('card') === '0' ? null : new ChartCard(() => device)), scene = new HoloScene(), view = new WristView(scene), worlds = new Map();
await Promise.all(['500', '600', '700'].map((w) => document.fonts.load(`${w} 40px "Barlow Semi Condensed"`))); await new Promise((r) => setTimeout(r, 300));

const quad = (body) => device.createRenderPipeline({ layout: 'auto', primitive: { topology: 'triangle-list' }, vertex: { module: device.createShaderModule({ code: VS }), entryPoint: 'vs' },
  fragment: { module: device.createShaderModule({ code: VS + body }), entryPoint: 'fs', targets: [{ format: body.includes('DISPLAY') ? 'rgba8unorm' : 'rgba16float' }] } });
const VS = `struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y)); }
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;\n`;
const inward = quad(`@fragment fn fs(v: V) -> @location(0) vec4f { let c = pow(textureSample(t, s, v.uv).rgb, vec3f(2.2)); return vec4f(select(c, 0.7 + 0.3 * atanh(min((c - 0.7) / 0.3, vec3f(0.97))), c > vec3f(0.7)), 1.0); }`);
// a print much like the game's, with a little of the glow of its lens
const outward = quad(`// DISPLAY
@fragment fn fs(v: V) -> @location(0) vec4f {
  var c = textureSampleLevel(t, s, v.uv, 0.0).rgb; let px = 1.0 / vec2f(textureDimensions(t)); var glow = vec3f(0.0); var sum = 0.0;
  for (var i = 0; i < 40; i++) { let a = f32(i) * 2.399963; let r = sqrt((f32(i) + 0.5) / 40.0); let w = 1.0 - r; glow += w * min(textureSampleLevel(t, s, v.uv + vec2f(cos(a), sin(a)) * r * 26.0 * px, 0.0).rgb, vec3f(4.0)); sum += w; }
  c = mix(c, glow / sum, 0.06); c = select(c, 0.7 + 0.3 * tanh((c - 0.7) / 0.3), c > vec3f(0.7)); return vec4f(pow(c, vec3f(1.0 / 2.2)), 1.0); }`);
const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

async function backdrop(url) {
  const image = await createImageBitmap(await (await fetch(url)).blob());
  const texture = device.createTexture({ size: [image.width, image.height], format: 'rgba8unorm', usage: 7 | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source: image }, { texture }, [image.width, image.height]); return texture;
}
const draw = (pipeline, from, to) => {
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: from.createView() }, { binding: 1, resource: sampler }] });
  const e = device.createCommandEncoder(), p = e.beginRenderPass({ colorAttachments: [{ view: to.createView(), loadOp: 'clear', storeOp: 'store' }] });
  p.setPipeline(pipeline); p.setBindGroup(0, group); p.draw(3); p.end(); device.queue.submit([e.finish()]);
};

const vec = (a) => { const l = Math.hypot(...a); return { x: a[0] / l, y: a[1] / l, z: a[2] / l }; };
/** job: { backdrop, w, h, system, body, here, zoom, sun, fov, wrist: [x, y, z], model, hot, pointer, open, survey } */
window.play = async (job) => {
  const { w = 1920, h = 1080 } = job, key = `${job.system ?? ''}/${job.body ?? 'planet-0'}`, planet = worlds.get(key) ?? worlds.set(key, world(job.system, job.body ?? 'planet-0')).get(key), chart = charts.of(key, planet);
  const until = async (f, ms = 40000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error('waited too long: ' + JSON.stringify({ n: chart.n, asked: chart.asked, plain: chart.plain, sheet: chart.sheet?.n, serial: [chart.sheet?.serial, charts.serial], bad: bad.slice(0, 2).map((b) => b.slice(0, 500)) })); await new Promise((r) => setTimeout(r, 30)); } };
  await until(() => chart.n >= 256);
  scene.zoom = job.zoom ?? 1; scene.here = vec(job.here ?? [0.3, -0.5, 0.8]); scene.sun = vec(job.sun ?? [0.3, 0.2, 0.9]); scene.radius = planet.R; scene.highest = chart.highest; scene.sea = !!planet.hasLiquid; scene.floor = scene.sea ? 0 : chart.lowest; scene.seconds = job.seconds ?? 1.2; scene.chart = chart;
  Object.assign(scene, job.scene ?? {});
  if (scene.zoom > 1.6) { const span = 2.6 * TABLE / (GLOBE * scene.zoom); charts.look(chart, scene.here, Math.min(1.4, span)); await until(() => chart.sheet?.n >= 448 && chart.sheet.serial === charts.serial); scene.sheet = chart.sheet; scene.summit = chart.sheet.highest; scene.floor = Math.max(scene.sea ? 0 : -1e9, chart.sheet.lowest); scene.sheetShare = 1; scene.summit = chart.sheet.highest; } else { scene.sheet = null; scene.sheetShare = scene.summit = 0; }
  if (job.survey) { charts.survey(chart, [], job.survey); await until(() => chart.found); }
  const camera = new THREE.PerspectiveCamera(job.fov ?? 52.08, w / h, 0.03, 1e4); camera._reversedDepth = true; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  const frame = new THREE.Matrix4().makeRotationX(job.lean ?? -0.35).setPosition(...(job.wrist ?? [0.0094, -0.110, -0.293]));
  const picture = frame.clone().invert().multiply(new THREE.Matrix4().makeTranslation(...(job.at ?? [0, 0.036, -0.47])));
  const model = { ...job.model }; if (job.survey && !model.marks) model.marks = [];
  if (job.survey) model.marks = [...model.marks, ...chart.found.map((f, i) => ({ id: 'f' + i, kind: 'place', dir: vec(f.dir), height: planet.height(new THREE.Vector3(...f.dir)), label: f.kind }))];
  for (const m of model.marks ?? []) { if (Array.isArray(m.dir)) m.dir = vec(m.dir); if (Array.isArray(m.way)) m.way = vec(m.way); }
  for (let i = 0; i < 40; i++) { scene.begin(camera, frame, picture); view.lay(model, { open: job.open ?? 1, hot: job.hot ?? null, pointer: job.pointer ?? null }, 0.05); }
  const target = device.createTexture({ size: [w, h], format: 'rgba16float', usage: 31 }), depth = device.createTexture({ size: [Math.round(w * 0.67), Math.round(h * 0.67)], format: 'depth32float', usage: 20 });
  const clear = device.createCommandEncoder(); clear.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' } }).end(); device.queue.submit([clear.finish()]);
  draw(inward, await backdrop(job.backdrop), target);
  await device.queue.onSubmittedWorkDone(); const t0 = performance.now(); for (let i = 0; i < 20; i++) if (job.time) pass.render(target, depth, scene); if (job.time) { await device.queue.onSubmittedWorkDone(); console.log('one picture', ((performance.now() - t0) / 20).toFixed(2), 'ms'); draw(inward, await backdrop(job.backdrop), target); }
  pass.render(target, depth, scene);
  const canvas = new OffscreenCanvas(w, h), c = canvas.getContext('webgpu'); c.configure({ device, format: 'rgba8unorm', alphaMode: 'opaque' }); draw(outward, target, c.getCurrentTexture());
  const out = new OffscreenCanvas(w, h); out.getContext('2d').drawImage(canvas, 0, 0); const bytes = new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); target.destroy(); depth.destroy();
  return { png: btoa(s), bad: bad.splice(0), found: chart.found, count: scene.count, box: scene.box };
};
window.ready = true;
