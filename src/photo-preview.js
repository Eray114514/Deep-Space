import { nursery, raiseTrees } from './vegetation/tree-nursery.js';
import { cheaperPhotoProfile, photoProfile } from './photo-quality.js';
import { t } from './i18n/index.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const expanded = new WeakSet();

// Each cloud tier changes the march program. Build its pipelines before
// switching away from the original view. Only keep programs, never the
// density grids, frame histories or shadow charts, between uses.
const cloudPrograms = new WeakMap();
function prepareClouds(original, options) {
  let pending = cloudPrograms.get(original);
  if (pending) return pending;
  pending = (async () => {
    const { renderer, camera, atmospherePass, format, useLogDepth } = original;
    const pass = new original.constructor(renderer, camera, atmospherePass, {
      ...options, format, useLogDepth,
    });
    try {
      const march = pass.marchPass;
      await Promise.all([
        pass.checkCompilation(),
        pass.shadowPass.prewarmAsync('rgba8unorm'),
        march.trace?.prewarmAsync('rgba32float'),
        march.remote?.prewarmAsync('rgba32float'),
        march.prewarmAsync(['rgba16float', 'rgba32float', 'rgba16float']),
      ]);
      return pass;
    } catch (error) {
      pass.dispose();
      throw error;
    }
  })();
  cloudPrograms.set(original, pending);
  pending.catch(() => cloudPrograms.delete(original));
  return pending;
}

function exchangeClouds(pipeline, next) {
  const previous = pipeline.cloudPass;
  for (const key of ['captureMotion', 'shadowsEnabled', 'sampleListener', 'terrainLift',
    'visualEnabled', 'temporalEnabled', 'animateJitter']) next[key] = previous[key];
  next.setActivePlanet(previous.activePlanet);
  pipeline.post.cloud = pipeline.cloudPass = next;
  return () => {
    pipeline.post.cloud = pipeline.cloudPass = previous;
    const water = next.shadedWater;
    if (water && water.cloudShade === next.surfaceUniforms) water.cloudShade = null;
    next.shadedWater = null;
    next.setActivePlanet(null);
    next.releaseTargets();
    next._disposeListener();
    // The form texture is shared with the live pass, even across presets.
    const cells = next.marchUniforms?.uCells?.value;
    if (cells && cells !== previous.marchUniforms?.uCells?.value) cells.dispose();
    previous.setVisualEnabled(previous.visualEnabled);
    previous.resetHistory();
  };
}

// Only fields whose construction parameters changed have to be rebuilt.
// Keep the original controllers and their caches for the return trip.
function previewFields({ scatter, farFlora, rockField, plantField }, base, profile) {
  const fields = { scatter, farFlora, rockField, plantField };
  if (!same(base.gpuVegetation, profile.gpuVegetation)) {
    fields.scatter = new scatter.constructor({
      profile: profile.gpuVegetation, grassRadius: profile.grassRadius,
      grassDensity: profile.grassDensity, streamBudgetMs: 6,
    });
    // Heights of grass roots do not depend on their display density.
    // Reuse the sampled soil and grow the ring from its old footprint.
    for (const key of ['field', 'wideField', 'crestField']) {
      const source = scatter[key], target = fields.scatter[key];
      if (!source?.planet) continue;
      target.planet = source.planet;
      target.cache = new Map(source.cache);
    }
    fields.farFlora = new farFlora.constructor({
      profile: profile.gpuVegetation, density: profile.treeDensity,
      cascadeShadows: farFlora.cascadeShadows, streamBudgetMs: 4,
    });
  }

  if (base.id === 'performance') fields.plantField = new plantField.constructor({ reach: 1 });
  return fields;
}

// Baking all tree voxels again on every toggle would leave the horizon
// incomplete for tens of seconds. The resident packs are per species,
// independent of the viewing distance. Keep their screen, GPU carriers and
// published records together. Only the near meshes need the new roster.
function exchangeHorizon(active, parked) {
  const hidden = parked.voxels;
  parked.voxels = active.voxels;
  active.voxels = hidden;
  active.voxels.fine = active.voxelSize;
  parked.voxels.screen.visible = false;
  for (const [i, layer] of active.tiers.entries()) {
    if (layer.tier.geometry !== 'horizon') continue;
    const donor = parked.tiers[i];
    parked.tiers[i] = layer;
    active.tiers[i] = donor;
    for (const mesh of donor.meshes) {
      if (mesh.plantField) mesh.plantField.field = active.field;
      if (mesh.userData.distant) {
        mesh.userData.distant = mesh.userData.distant === parked.distant ? active.distant : active.scrub;
      }
    }
  }
  active.meshes = active.tiers.flatMap(layer => layer.meshes);
  parked.meshes = parked.tiers.flatMap(layer => layer.meshes);
  for (const mesh of [...parked.meshes, ...parked.plates.values()]) mesh.visible = false;
}

function clearChanged(from, to, parked) {
  for (const [key, field] of Object.entries(from)) {
    if (field === to[key] || field === parked) continue;
    field.clear();
    if (field.shingle) {
      field.shingle.dispose();
      field.shingle = null;
    }
  }
}

// Keep the worker, catalogue and near/boulder ownership intact. Only request
// cells in the extra annulus. Clearing a whole scan library on each click can
// otherwise churn thousands of stones for the next minute.
function extendStones(rocks, reach) {
  if (!rocks.planet || rocks.reach === reach) return;
  const before = rocks.reach;
  const ranges = [...rocks.tiers, ...rocks.walls.tiers].map(t => [t, t.radius]);
  rocks.reach = reach;
  for (const [t, radius] of ranges) {
    t.radius = radius * reach / before;
    t.centre = null;
  }
  return () => {
    rocks.reach = before;
    for (const [t, radius] of ranges) {
      t.radius = radius;
      t.centre = null;
    }
  };
}

// Refinement has hysteresis. Resetting the pixel threshold alone leaves
// new branches and their GPU geometry resident even at the original pose.
// Keep only the frontier, so we never resurrect a discarded node.
function rememberFrontier(lods, pool) {
  const tips = [];
  const reserved = pool?.bytes;
  // Wider shadow cascades also upload tiles that already existed on the
  // CPU, but had no GPU copy. Track weak handles, never retain a tile.
  const owners = pool?.geometries;
  const warm = new Set(owners?.sources);
  for (const lod of lods) {
    const visit = node => {
      if (node.children && node.splitActive) node.children.forEach(visit);
      else if (node.mesh) tips.push([lod, node, !!node.children, node.childPeak, node.forceSplitUntil]);
    };
    lod.roots.forEach(visit);
  }
  return () => {
    // The usual tile recycler would fill its idle pool with preview data.
    const budget = pool?.budget;
    if (pool) pool.budget = reserved;
    try {
      for (const [lod, node, prefetched, peak, force] of tips) {
        // Newly measured residuals would otherwise immediately ask for
        // another split at the old error threshold.
        if (node.dead) continue;
        node.forceSplitUntil = force;
        if (!prefetched) node.childPeak = peak;
        if (!node.mesh || !node.children || (prefetched && !node.splitActive)) continue;
        const showedChildren = node.splitActive;
        lod.disposeChildren(node);
        if (showedChildren) lod.setMeshVisible(node, true);
      }
      for (const ref of owners?.sources ?? []) {
        const geometry = !warm.has(ref) && ref.deref();
        if (geometry) owners.remove(geometry);
      }
    } finally {
      if (pool) pool.budget = budget;
    }
  };
}

// A retained world can outlive many photo sessions. Mesh disposal releases
// individual draws, but the per-field storage and shadow views are also
// cached by identity on the world. Remove only the preview's entries.
function releaseFields(pipeline, added, original, suns) {
  const visibility = pipeline.world?.vegetation?.visibility;
  if (!visibility) return;
  for (const key of ['scatter', 'farFlora']) {
    if (added[key] === original[key]) continue;
    for (const name of ['field', 'shrubField', 'wideField', 'crestField']) {
      const field = added[key][name];
      const buffers = visibility.fields.get(field);
      if (!buffers) continue;
      buffers.cells?.destroy();
      buffers.boxes?.destroy();
      buffers.soil?.destroy();
      visibility.fields.delete(field);
    }
  }
  const views = visibility.voxels?.grove?.suns;
  for (const view of views?.slice() ?? []) {
    if (suns.has(view)) continue;
    views.splice(views.indexOf(view), 1);
    view.dispose();
  }
}

function loading({ scatter: grass, farFlora: trees, rockField: rocks, plantField: plants }) {
  if (grass.planet && !grass.suspended && (grass.field?.job || grass.shrubField?.job ||
      grass.wideField?.job || grass.crestField?.job || grass.job)) return 'grass';
  if (trees.pending()) return 'trees';
  if (!trees.suspended && trees.voxels?.packs.some(p =>
    (!p.whole || p.baked) && (p.lead || p.species?.seen || p.species?.near))) return 'voxels';
  if (plants.planet && plants.ready && (plants.pending.size || plants.queue.length || plants.incoming.length)) return 'plants';
  if (rocks.planet && rocks.ready && (rocks.pendingScans || rocks.decoded.length ||
      rocks.tiers.some(t => t.pending.size || t.queue.length || t.local.length))) return 'rocks';
  return null;
}

export class PhotoPreview {
  constructor(context) {
    this.context = context;
    this.profile = photoProfile(context.base, context.overrides);
    this.detail = nursery.detail;
    this.frames = 0;
    this.reductions = 0;
    this.pose = [];
  }

  async prepare() {
    // A Performance boot grows only the lean tree roster. Generate the
    // missing variants on workers while the original scene is still live.
    const { farFlora } = this.context.fields;
    const cloud = this.context.pipeline.cloudPass;
    const { pipeline, camera } = this.context;
    const relight = pipeline.indirectLight && !pipeline.indirectLight.enabled && this.profile.indirectLight.stride;
    const remarch = cloud?.renderer && cloud.steps !== this.profile.liteClouds.steps;
    if (remarch || relight) {
      this.compiling = true;
      try {
        // Performance draws into fewer colour attachments. Enabling the
        // lighting buffers changes the pipelines of the entire scene.
        [this.nextCloud] = await Promise.all([
          remarch && prepareClouds(cloud, this.profile.liteClouds),
          relight && pipeline.world.prewarm(pipeline.scene, camera, pipeline.sceneTarget, {
            programsOnly: true, temporal: pipeline.fsrEnabled, lighting: true,
            foreground: pipeline.foregroundPass, parked: pipeline.parkedInteriorPass,
          }),
        ]);
      } finally {
        this.compiling = false;
      }
      if (this.closed) return;
    }
    const planet = farFlora.planet;
    if (planet?.flora && !expanded.has(planet.flora.trees) &&
        farFlora.field?.variants === 2 && this.profile.gpuVegetation.variants > 2) {
      const copy = Object.create(planet);
      copy.flora = null;
      nursery.detail = 'full';
      let ready;
      try { ready = raiseTrees(copy); }
      finally { nursery.detail = this.detail; }
      await ready;
      if (!this.closed && planet === farFlora.planet) this.grown = copy.nursery?.grown;
    }
    this.prepared = true;
  }

  start() {
    const { fields, base, pipeline, effects, camera } = this.context;
    this.fields = previewFields(fields, base, this.profile);
    this.originalAo = pipeline.gtaoPass;
    this.hadLighting = !!pipeline.temporalInputs?.lightingImages.length;
    const grove = this.grove = pipeline.world?.vegetation?.visibility?.voxels?.grove;
    this.suns = new Set(grove?.suns);
    this.capacities = new Map();
    this.restoreCapacity = grove?.trees?.saveCapacity();
    this.restoreStones = extendStones(fields.rockField, this.profile.rockReach);
    if (base.terrainScreenError !== this.profile.terrainScreenError ||
        base.shadowDistance !== this.profile.shadowDistance) {
      this.restoreTerrain = rememberFrontier(this.context.terrain, pipeline.world?.streamBuffers);
    }
    const cloud = pipeline.cloudPass;
    if (this.nextCloud) {
      this.restoreCloud = exchangeClouds(pipeline, this.nextCloud);
    } else if (cloud) {
      const { steps, baseScale, maxPixels, scale } = cloud;
      this.cloud = { steps, baseScale, maxPixels, scale };
      this.hadShade = !!cloud.shade?.map;
      this.hadVolume = !!cloud.volume;
    }
    if (this.grown) fields.farFlora.planet.flora.trees.raised = this.grown;
    this.grown = null;
    const trees = fields.farFlora, raised = this.fields.farFlora;
    if (raised !== trees && trees.voxels && !trees.voxels.failed) {
      raised.uniforms = trees.uniforms;
      raised.setPlanet(trees.planet);
      if (raised.field.variants > 2) expanded.add(trees.planet.flora.trees);
      if (raised.voxels) {
        const draws = pipeline.world?.vegetation?.meshes;
        for (const mesh of trees.meshes) {
          const draw = draws?.get(mesh);
          if (draw && mesh.userData.voxels) this.capacities.set(draw, draw.capacity || 0);
        }
        exchangeHorizon(raised, trees);
        this.parked = trees;
      }
    }
    if (this.fields.plantField !== fields.plantField) {
      this.originalMaps = new Set(fields.plantField.meshes.map(mesh => mesh.material.map));
    }
    clearChanged(fields, this.fields, this.parked);
    if (effects && this.profile.ao && !pipeline.gtaoPass) pipeline.gtaoPass = pipeline.post.ensureGtao(camera);
    this.apply();
  }

  apply() {
    // When the slow-frame guard gives the cloud budget back, switch to
    // the already compiled gameplay pass. Do not recompile it in place.
    if (this.restoreCloud && this.profile.liteClouds === this.context.base.liteClouds) {
      this.restoreCloud();
      this.restoreCloud = null;
    }
    const cloud = this.context.pipeline.cloudPass;
    if (cloud) {
      const { scale, maxPixels, steps } = this.profile.liteClouds;
      cloud.maxPixels = maxPixels;
      cloud.setQuality({ steps, scale, baseScale: scale });
    }
    this.context.apply(this.profile, this.fields);
    this.frames = this.samples = this.since = 0;
    this.ready = false;
  }

  // Count submitted draws, not rAF callbacks. A move, a new stream or a
  // quality change starts a fresh accumulation. Ignore cold pipeline work.
  draw(now, settings) {
    const { camera, streaming, base } = this.context;
    const pose = [...camera.position, ...camera.quaternion, camera.fov, settings.time,
      Number(settings.showShip), Number(settings.showPlayer), this.context.pipeline.frameState.epoch];
    const moved = pose.some((v, i) => Math.abs(v - this.pose[i]) > 1e-5);
    this.pose = pose;
    // Do not feed another frame of uploads into the first cold GPU submit.
    // The last composited photo and its controls remain available while it runs.
    if (!this.submitted && this.context.pipeline.renderer?.backend?.device &&
        base.liteClouds.steps !== this.profile.liteClouds.steps) {
      this.submitted = this.compiling = true;
      const resume = () => { this.compiling = false; };
      this.context.pipeline.renderer.backend.device.queue.onSubmittedWorkDone().then(resume, resume);
    }
    this.waiting = streaming() ? 'terrain' : loading(this.fields) || (moved ? 'camera' : null);
    this.frames = this.waiting ? 0 : this.frames + 1;
    this.ready = this.frames >= 16;
    if ((this.waiting && this.waiting !== 'camera') || document.hidden) {
      this.since = 0;
    } else if (!this.since) {
      this.since = now;
      this.samples = 0;
    } else if (++this.samples >= 8 && now - this.since >= 1400) {
      this.fps = this.samples * 1000 / (now - this.since);
      this.since = 0;
      if (this.fps < 10) {
        const lighter = cheaperPhotoProfile(this.profile, base);
        if (!lighter) throw Error(t('photo.previewTooSlow'));
        this.reductions++;
        this.profile = lighter;
        this.apply();
      }
    }
  }

  close() {
    this.closed = true;
    nursery.detail = this.detail;
    if (!this.fields) return;
    const { pipeline, fields, base } = this.context;
    if (this.parked) {
      exchangeHorizon(this.parked, this.fields.farFlora);
      this.parked.speciesForField(this.parked.planet);
      for (const [draw, capacity] of this.capacities) {
        if (draw.capacity > capacity) {
          pipeline.world.vegetation.visibility.release(draw);
          draw.capacity = 0;
        }
      }
    }
    this.restoreStones?.();
    this.restoreTerrain?.();
    if (this.grove === pipeline.world?.vegetation?.visibility?.voxels?.grove) this.restoreCapacity?.();
    releaseFields(pipeline, this.fields, fields, this.suns);
    if (this.originalMaps) {
      const maps = new Set(this.fields.plantField.meshes.map(mesh => mesh.material.map));
      for (const map of maps) if (!this.originalMaps.has(map)) map?.dispose();
    }
    clearChanged(this.fields, fields);
    if (!this.originalAo && pipeline.gtaoPass) {
      pipeline.gtaoPass.dispose();
      pipeline.post.gtao = pipeline.gtaoPass = null;
    }
    // Performance normally has motion data only. Recreate the inputs on
    // the next draw if this visit first allocated lighting attachments.
    if (!this.hadLighting && pipeline.temporalInputs?.lightingImages.length) {
      pipeline.temporalInputs.dispose();
    }
    this.restoreCloud?.();
    if (this.cloud) {
      const cloud = pipeline.cloudPass;
      const cells = !this.hadVolume && cloud.volume && cloud.marchUniforms.uCells.value;
      cloud.maxPixels = this.cloud.maxPixels;
      cloud.setQuality(this.cloud);
      if (!this.hadShade) cloud.shade?.releaseTargets();
      if (cells && cells !== cloud.marchUniforms.uCells.value) cells.dispose();
    }
    this.context.apply(base, fields);
    this.fields = null;
  }
}
