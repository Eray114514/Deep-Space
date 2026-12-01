// node tools/webgpu-world/ocean-paritytest.js [sea|coast|orbit|tidal ...]
// Rebuild the same shell leaves by planet-local distance on both boots.
// The near patch's worker must also sample exactly the same centre: even a
// different survey mesh at the same camera would change the wave silhouettes.
import { oceanView } from './ocean-views.js';
import { runWorldParity, report } from './world-parity.js';

async function freezeOcean({ index, dir, radius }, view) {
  const p = NMS._internals.universe.system.planets[index];
  const eye = new NMS._THREE.Vector3(...dir).normalize().multiplyScalar(radius);
  const patch = p.nearWaterPatch;
  // The navigation step may already have scheduled a survey at the old pose.
  patch._stopWorker();
  patch.build = null;
  patch.centerDirection = null;
  const update = patch.update.bind(patch);
  patch.update = () => update(eye, true, 1 / 60, 8);
  patch.update();
  const near = view !== 'orbit';
  const until = performance.now() + 120000;
  while (near && (!patch.centerDirection || patch._showingSurvey || patch.build)) {
    if (performance.now() > until) throw new Error('near-water geometry did not settle');
    await new Promise((resolve) => setTimeout(resolve, 100));
    patch.update();
  }
  if (patch.mesh.visible !== near) throw new Error('unexpected near-water patch visibility');
  patch.update = () => {};
  const lod = p.waterLod;
  lod.camLocal.copy(eye);
  lod.update = () => {};
  const leaves = [];
  function show(node) {
    const scale = lod.planet.lodDistanceScaleAtLevel(node.level);
    if (node.level < lod.planet.maxLevel && lod.nodeDistance(node) < node.size * 4 * scale && !lod.beyondHorizon(node)) {
      if (!node.children) lod.createChildren(node);
      for (const child of node.children) show(child);
    } else {
      if (!node.mesh) lod.buildNodeMesh(node);
      lod.setMorph(node, 0.5);
      leaves.push(node.mesh);
    }
  }
  for (const root of lod.roots) {
    lod.hideSubtree(root);
    show(root);
  }
  if (near) leaves.push(patch.mesh);
  for (const mesh of leaves) mesh.visible = true;
  window.oceanParityMeshes = leaves;
}

for (const view of process.argv.length > 2 ? process.argv.slice(2) : ['sea', 'coast', 'orbit', 'tidal']) {
  const result = await runWorldParity({
    name: 'ocean-' + view,
    view: `(async () => (${freezeOcean})(await ${oceanView(view)}, ${JSON.stringify(view)}))()`,
    select: '() => window.oceanParityMeshes',
    captureTexels: ['uCloudTex', 'uMacroTerrainMap', 'uRippleTex'],
    settle: 800,
  });
  result.view = view;
  if (!result.world.drawn || !result.stats.some((s) => s.ch !== 'a' && s.range > 0.01)) {
    throw new Error(view + ': empty ocean capture or replay');
  }
  report(result);
}
