import assert from 'node:assert/strict';
import { report, runWorldParity } from './world-parity.js';

// Actual merged STRIX controls (s.ctrl in VT), including both iron sights
// and the magazine release. The selector fails if even one has lost its port.
const cases = [
  { name: 'strix-controls', slot: 5, base: 5658718, distance: -0.23 },
  { name: 'm12-hardware', slot: 4, base: null, distance: -0.55 },
];
for (const { name, slot, base, distance } of cases) {
  if (process.argv[2] && process.argv[2] !== name) continue;
  const result = await runWorldParity({
    name: 'cloned-' + name, width: 480, height: 320, settle: 0,
    layerCamera: 'weapon-view-camera',
    view: `(async () => {
      const { outpostView }=await import('/tools/webgpu-spike/outpost-view.js');
      await outpostView(true);
      NMS._internals.surfaceWeapons.ensureModel(${slot});
    })()`,
    select: `(scene) => {
      scene.environment = null;
      const {surfaceWeapons:w,renderer}=NMS._internals;
      const m=w.ensureModel(${slot});
      w.rig.visible=true; w.rig.position.set(0,0,0); w.rig.rotation.set(0,0,0);
      m.group.visible=true; m.group.position.set(-0.02,0,${distance}); m.group.rotation.set(0.2,-1.15,0.04,'YXZ');
      w.rig.updateMatrixWorld(true);
      w.viewCamera.fov=52; w.viewCamera.near=0.01; w.viewCamera.far=50; w.viewCamera.updateProjectionMatrix();
      m.viewmodel.setWetness(0);
      w.lighting.root.visible=true; w.lighting.ambient.intensity=0.8;
      const meshes=[];
      m.group.traverse(o=>{
        const mat=o.material;
        if(!o.isMesh || !mat?.userData?.base?.isColor || !mat.userData._vmDetailPatched) return;
        if (${base !== null} ? mat.userData.base.getHex() !== ${base} : mat.name || mat.transparent) return;
        // A native clone dropped the old hook. patchWeaponMaterialsForWetness
        // selects machined metal (kind 1) from the control's 0.5 metalness.
        const shader = { uniforms: {}, vertexShader: '#include <common>', fragmentShader: '' };
        mat.onBeforeCompile(shader);
        const kind = shader.uniforms.uVmDetailKind?.value;
        if ((${slot} === 5 && kind !== 1) || shader.vertexShader.split('varying vec3 vVmObjP;').length !== 2) {
          throw new Error('Unexpected cloned control shader');
        }
        if(renderer.isWebGPURenderer && mat.userData.wgslWorld?.uniforms.uVmDetailKind?.value!==kind) {
          throw new Error('Unported cloned control '+o.name);
        }
        o.visible=true;
        mat.envMap=null;
        meshes.push(o);
      });
      return meshes;
    }`,
  });
  report({...result,view:name});
  assert.ok(result.meshes >= 2 && result.stats[3].range === 1);
}
