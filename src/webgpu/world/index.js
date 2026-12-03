// WebGPU world module: loaded dynamically by renderer-runtime.js once a
// WebGPURenderer exists, so the WebGL path never pulls in three.webgpu.js.
import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';
import { registerWebGPUPort } from '../registry.js';
import { WgslWorldRenderer } from './wgsl-mesh.js';
import { portStandardMaterial } from './standard-wgsl.js';
import { portBasicMaterial } from './basic-wgsl.js';
import { portSpriteMaterial } from './sprite-wgsl.js';
import { portSpaceRadiance } from './space-radiance-wgsl.js';
import { WebGPUPostChain } from './post-chain.js';
// WGSL world-material ports owned by Gemini batch 2 register themselves there.
import './materials/index.js';

registerWebGPUPort('standard-material', portStandardMaterial);
registerWebGPUPort('basic-material', portBasicMaterial);
registerWebGPUPort('sprite-material', portSpriteMaterial);
registerWebGPUPort('world-renderer', (renderer) => new WgslWorldRenderer(renderer, { deferPipelines: true }));

// Final output: the linear HDR frame target to the canvas through three's
// output transform (tone mapping and output colour space of the renderer).
registerWebGPUPort('output-quad', (sourceTexture) => {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = texture(sourceTexture);
  material.depthTest = false;
  material.depthWrite = false;
  return new THREE.QuadMesh(material);
});

registerWebGPUPort('space-radiance', portSpaceRadiance);
registerWebGPUPort('post-chain', (renderer, camera, options) => new WebGPUPostChain(renderer, camera, options));
