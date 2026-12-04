import { writeFile } from 'node:fs/promises';
import path from 'node:path';

// Freeze the visible articulated skin from the flight shot. The drawing uses
// 21.6 pixels/metre in all three elevations (40.19 m between length ticks).
export async function captureShipOrthos(page, directory) {
  const images = await page.evaluate(() => {
    const T = NMS._THREE;
    const root = NMS._internals.ship.ext.group;
    root.updateWorldMatrix(true, true);
    const local = root.matrixWorld.clone().invert();
    const scene = new T.Scene();
    const materials = new Map();
    root.traverseVisible(object => {
      if (!object.isMesh || object.isInstancedMesh || object.material.isShaderMaterial
          || object.material.blending === T.AdditiveBlending) return;
      const source = object.material;
      if (!materials.has(source)) {
        materials.set(source, new T.MeshStandardMaterial({
          color: source.color || 0x25282a, roughness: 0.65, side: T.DoubleSide,
        }));
      }
      const mesh = new T.Mesh(object.geometry, materials.get(source));
      mesh.matrixAutoUpdate = false;
      mesh.matrix.multiplyMatrices(local, object.matrixWorld);
      scene.add(mesh);
    });
    scene.add(new T.HemisphereLight(0xffffff, 0xa3adbb, 2.2));
    const key = new T.DirectionalLight(0xffffff, 3.2);
    key.position.set(4, 8, 3);
    scene.add(key);
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    const images = {};
    for (const [name, position, up, w, h] of [
      ['plan', [0, 100, 0], [0, 0, -1], 900, 960],
      ['side', [-100, 0, 0], [0, 1, 0], 940, 194],
      ['rear', [0, 0, 100], [0, 1, 0], 900, 194],
    ]) {
      const camera = new T.OrthographicCamera(-w/43.2, w/43.2, h/43.2, -h/43.2, 0.1, 200);
      camera.position.fromArray(position);
      camera.up.fromArray(up);
      camera.lookAt(0, 0, 0);
      renderer.setSize(w, h);
      renderer.render(scene, camera);
      images[name] = renderer.domElement.toDataURL('image/png').split(',')[1];
    }
    for (const material of materials.values()) material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    return images;
  });
  for (const [name, data] of Object.entries(images)) {
    await writeFile(path.join(directory, name + '.png'), Buffer.from(data, 'base64'));
  }
}
