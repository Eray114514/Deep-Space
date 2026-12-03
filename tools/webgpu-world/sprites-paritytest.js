// World-material parity for THREE.Sprite (src/webgpu/world/sprite-wgsl.js)
// and the textured MeshBasicMaterial billboards (src/webgpu/world/basic-wgsl.js).
//   node tools/webgpu-world/sprites-paritytest.js [synthetic|ship-glows|nebulae ...]
// Cases:
//   synthetic   six sprites 4-9 m ahead: additive and normal blending, map
//               with offset/repeat, rotation, fixed screen size
//               (sizeAttenuation false), alpha test, no map. Sprite.center
//               reaches the shader through a per-draw hook, which the
//               replay turns off, so it stays at the default here.
//   ship-glows  HALCYON VII's navigation and landing light sprites (ship
//               exterior layer) from the start view
//   nebulae     the galaxy skybox: nebula sprites and the band planes
//               (additive, double-sided textured basic), opacity raised so
//               the comparison is not dominated by black
import { runWorldParity, report } from './world-parity.js';

const SYNTHETIC = `(scene, THREE) => {
  const { camera } = NMS._internals;
  let host = scene.getObjectByName('__sprite_parity');
  if (!host) {
    host = new THREE.Group();
    host.name = '__sprite_parity';
    scene.add(host);
    const S = 64, data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S - 0.5, v = (y + 0.5) / S - 0.5, k = (y * S + x) * 4;
      const r = Math.hypot(u, v) * 2;
      data[k] = Math.round(255 * Math.max(0, 1 - r) * (0.6 + 0.4 * Math.sin(x * 0.4)));
      data[k + 1] = Math.round(255 * Math.max(0, 1 - r * r));
      data[k + 2] = Math.round(255 * (0.3 + 0.7 * (y / S)));
      data[k + 3] = Math.round(255 * Math.max(0, Math.min(1, 1.3 - r)));
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.name = 'sprite-parity-glow';
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    const shifted = tex.clone();
    shifted.offset.set(0.2, -0.1);
    shifted.repeat.set(1.5, 1.2);
    shifted.needsUpdate = true;
    const specs = [
      { map: tex, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9, pos: [-1.6, 0.6, -5], scale: [1.4, 1.4] },
      { map: tex, color: 0x9fd0ff, blending: THREE.NormalBlending, opacity: 0.75, rotation: 0.7, pos: [0, 0.7, -6], scale: [2.2, 1.2] },
      { map: shifted, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, rotation: -1.1, pos: [1.7, 0.5, -5.5], scale: [1.3, 1.9] },
      { map: tex, color: 0xff6a4a, sizeAttenuation: false, pos: [-1.5, -0.8, -7], scale: [0.12, 0.12] },
      { map: tex, color: 0xffffff, alphaTest: 0.45, transparent: false, pos: [0.2, -0.7, -4.5], scale: [1.1, 1.1] },
      { color: 0x60ff90, opacity: 0.5, pos: [1.6, -0.9, -9], scale: [1.5, 0.8] },
    ];
    for (const { pos, scale, center, ...options } of specs) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, ...options }));
      sprite.position.set(...pos);
      sprite.scale.set(scale[0], scale[1], 1);
      if (center) sprite.center.set(...center);
      host.add(sprite);
    }
  }
  host.position.copy(camera.getWorldPosition(new THREE.Vector3()));
  host.quaternion.copy(camera.getWorldQuaternion(new THREE.Quaternion()));
  host.updateMatrixWorld(true);
  return host.children.slice();
}`;

// Sprites are created by the test page itself: port them on WebGPU the way
// the game's creation sites do.
const portSynthetic = `(async () => {
  NMS.setTimeFrozen(true);
})()`;

const CASES = {
  synthetic: { view: portSynthetic, select: SYNTHETIC, port: true },
  'ship-glows': {
    view: `(() => { NMS.setTimeFrozen(true); })()`,
    select: `(scene) => {
      const { camera } = NMS._internals;
      camera.layers.enable(3);
      const sprites = [];
      scene.traverseVisible((o) => { if (o.isSprite && /^glow-/.test(o.name)) sprites.push(o); });
      return sprites;
    }`,
  },
  nebulae: {
    view: `(() => { NMS.setTimeFrozen(true); })()`,
    select: `(scene) => {
      const nebulas = NMS._internals.universe.nebulas;
      const meshes = [];
      nebulas.traverseVisible((o) => {
        if (!(o.isSprite || o.isMesh)) return;
        o.material.opacity = o.isSprite ? 0.5 : 0.35;
        o.userData.baseOp = o.material.opacity;
        meshes.push(o);
      });
      return meshes;
    }`,
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CASES);
for (const name of names) {
  const c = CASES[name];
  if (!c) throw new Error('Unknown case ' + name);
  // The WebGPU replay ports page-made sprites with the registered port.
  const select = c.port ? `(scene, THREE) => {
    const meshes = (${c.select})(scene, THREE);
    if (NMS._internals.renderer.isWebGPURenderer) {
      for (const o of meshes) window.__spritePort?.(o.material);
    }
    return meshes;
  }` : c.select;
  const view = c.port ? `(async () => {
    ${c.view};
    if (NMS._internals.renderer.isWebGPURenderer) {
      const { webgpuPort } = await import('/src/webgpu/registry.js');
      window.__spritePort = webgpuPort('sprite-material');
    }
  })()` : c.view;
  const result = await runWorldParity({ name: `sprites-${name}`, view, select, settle: 7000 });
  report(result);
}
