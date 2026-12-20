// Playwright page fixture. Render two successive terrain states at the FIRST
// pose of each pair. The game keeps moving between them. The diagnostic uses
// the game's actual triangles, skirts, edge morph and normals, but deliberately
// excludes moving shadows, weather, materials, jitter and temporal history.
// This is an attribution run only. GPU readbacks invalidate frame timings.
export function installSurfacePopProbe() {
  const T = NMS._THREE;
  const planet = NMS._planet(0), tree = planet.lod;
  const { camera } = NMS._internals;
  const width = 512, height = 288;
  const renderer = new T.WebGLRenderer({ antialias: false });
  const scene = new T.Scene(), eye = new T.PerspectiveCamera();
  const targets = [0, 1].map(() => new T.WebGLRenderTarget(width, height));
  const images = targets.map(() => new Uint8Array(width * height * 4));
  const frustum = new T.Frustum(), sphere = new T.Sphere(), matrix = new T.Matrix4();
  const blocked = new WeakMap(), previous = tree.onSplitWait;
  tree.onSplitWait = (node, ready) => {
    previous?.(node, ready);
    blocked.set(node, tree._frame);
  };
  // R is fixed diffuse light. G marks an unresolved parent, B marks land
  // coverage. Use the depth buffer to exclude tiles behind foreground ridges.
  const materials = [0, 1].map(wait => new T.ShaderMaterial({
    uniforms: { wait: { value: wait } },
    vertexShader: `
      attribute float aLodMorph;
      attribute vec3 aPositionDelta, aNormalDelta;
      varying vec3 n;
      void main() {
        n = normal + aNormalDelta * aLodMorph;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aPositionDelta * aLodMorph, 1.);
      }`,
    fragmentShader: `
      uniform float wait;
      varying vec3 n;
      void main() {
        float light = dot(normalize(n), normalize(vec3(.64, -.43, .22)));
        gl_FragColor = vec4(.16 + .84 * max(light, 0.), wait, 1., 1.);
      }`,
  }));
  function visit(node) {
    if (node.splitActive && node.children) {
      for (const child of node.children) visit(child);
    }
    const mesh = node.mesh;
    if (!mesh?.visible) return;
    sphere.copy(mesh.geometry.boundingSphere);
    sphere.center.add(mesh.position);
    if (!frustum.intersectsSphere(sphere)) return;
    const tile = new T.Mesh(mesh.geometry, materials[Number(blocked.get(node) === tree._frame)]);
    tile.position.copy(mesh.position);
    tile.frustumCulled = false;
    scene.add(tile);
  }
  function draw(target) {
    for (const root of tree.roots) visit(root);
    renderer.setRenderTarget(target);
    renderer.render(scene, eye);
    scene.clear();
  }
  function lockEye() {
    eye.position.copy(tree.camLocal);
    eye.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    planet.worldOffsetToLocal(eye.up, eye.up);
    eye.lookAt(eye.position.clone().add(tree.viewForward));
    const m = camera.projectionMatrix.elements;
    eye.aspect = m[5] / m[0];
    eye.fov = 2 * Math.atan(1 / m[5]) * 180 / Math.PI;
    eye.near = Math.max(.25, tree._cameraClearance * .02);
    eye.far = eye.position.length() + 2 * planet.R;
    eye.updateProjectionMatrix();
    eye.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
  }
  const pairs = [];
  let start, next = 250, worst = -1, sample;
  function compare(time) {
    targets.forEach((target, i) => renderer.readRenderTargetPixels(target, 0, 0, width, height, images[i]));
    const [a, b] = images;
    let changes = 0, coherent = 0, waiting = 0, land = 0, silhouette = 0;
    for (let y = 0; y < height; y += 4) {
      for (let x = 0; x < width; x += 4) {
        let signed = 0;
        for (let row = y; row < y+4; row++) {
          for (let col = x; col < x+4; col++) {
            const i = (row * width + col) * 4;
            const delta = b[i] - a[i];
            signed += delta;
            if (Math.abs(delta) >= 16) changes++;
            if (a[i+1]) waiting++;
            if (a[i+2]) land++;
            if (a[i+2] !== b[i+2]) silhouette++;
          }
        }
        if (Math.abs(signed) >= 16 * 8) coherent++;
      }
    }
    if (!land) throw new Error('Empty terrain diagnostic');
    if (time === 0 && (changes || coherent || silhouette)) throw new Error('Unstable same-state control');
    if (time === 0) return;
    const pair = { start, interval: time - start, land, waiting, changes, coherent, silhouette };
    pairs.push(pair);
    const score = coherent * 16 + changes;
    if (score > worst) {
      worst = score;
      sample = { pair, before: a.slice(), after: b.slice() };
    }
  }
  // Warm up both targets and verify that redrawing one state produces no pop.
  lockEye();
  targets.forEach(draw);
  compare(0);
  window.surfacePopProbe = {
    capture(time) {
      if (start == null) {
        if (time < next) return;
        start = time;
        lockEye();
        draw(targets[0]);
      } else {
        draw(targets[1]);
        compare(time);
        start = null;
        next += 500;
      }
    },
    finish() {
      tree.onSplitWait = previous;
      delete window.surfacePopProbe;
      targets.forEach(t => t.dispose());
      materials.forEach(m => m.dispose());
      renderer.dispose();
      if (!sample) throw new Error('No consecutive submissions to compare');
      const canvas = document.createElement('canvas');
      canvas.width = width * 3;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      const strip = ctx.createImageData(canvas.width, height);
      const { before, after } = sample;
      for (let i = 0; i < before.length; i += 4) {
        const col = i / 4 % width, row = height - 1 - Math.floor(i / 4 / width);
        const j = (row * canvas.width + col) * 4;
        for (const [k, l] of [before[i], after[i], Math.min(255, Math.abs(after[i]-before[i])*8)].entries()) {
          strip.data.set([l, l, l, 255], j + k * width * 4);
        }
      }
      ctx.putImageData(strip, 0, 0);
      const sum = key => pairs.reduce((total, pair) => total + pair[key], 0);
      const totals = { pairs: pairs.length, waitingFraction: sum('waiting') / sum('land'),
        affectedPairs: pairs.filter(pair => pair.waiting > 0).length,
        changes: sum('changes'), coherent: sum('coherent'), silhouette: sum('silhouette') };
      return { width, height, totals, pairs, worstPair: sample.pair, strip: canvas.toDataURL() };
    },
  };
}
