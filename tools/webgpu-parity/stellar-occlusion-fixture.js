import * as GL from '../../vendor/three.module.js';
import * as GPU from 'three/webgpu';
import { stellarOcclusionGLSL, stellarOcclusionUniforms } from '../../src/stellar-occlusion.js';
import { WgslPass } from '../../src/webgpu/post/wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from '../../src/webgpu/post/common/depth-wgsl.js';
import { stellarOcclusionUniformLayout as layout, stellarOcclusionWGSL } from '../../src/webgpu/post/common/stellar-occlusion-wgsl.js';

// A line of observers through the sun and two offset silhouettes. Exercise
// disjoint, partial and overlapping discs while changing topology on one pass.
export async function compareStellarOcclusion() {
  const width = 256;
  const uniforms = stellarOcclusionUniforms();
  uniforms.uLocalStarCount.value = 1;
  uniforms.uLocalStars.value[0].set(0, 0, 2000, 100);
  uniforms.uLocalOccluders.value[0].set(-9, 0, 400, 18);
  uniforms.uLocalOccluders.value[1].set(10, 0, 420, 20);
  const gl = new GL.WebGLRenderer();
  const gpu = new GPU.WebGPURenderer();
  await gpu.init();
  const glTarget = new GL.WebGLRenderTarget(width, 1, { type: GL.FloatType, depthBuffer: false });
  const gpuTarget = new GPU.RenderTarget(width, 1, { type: GPU.FloatType, depthBuffer: false });
  const reference = new GL.ShaderMaterial({
    uniforms,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `${stellarOcclusionGLSL}
      void main() {
        float visibility = localStellarVisibility(vec3(gl_FragCoord.x - 128., 0., 0.), vec3(0., 0., 1.));
        gl_FragColor = vec4(visibility);
      }`,
  });
  const plane = new GL.Mesh(new GL.PlaneGeometry(2, 2), reference);
  plane.frustumCulled = false;
  const scene = new GL.Scene();
  scene.add(plane);
  const camera = new GL.Camera();
  const pass = new WgslPass(gpu, {
    label: 'stellar-disc-overlap', layout, uniforms,
    constants: () => ({ STELLAR_UNION_OCCLUSION: uniforms.uLocalOccluderCount.value > 1 }),
    code: `${wgslStructFromLayout('DiscU', layout)}
      @group(0) @binding(0) var<uniform> U: DiscU;
      ${fullscreenVsWGSL}
      ${stellarOcclusionWGSL}
      @fragment fn fs(i: VsOut) -> @location(0) vec4f {
        return vec4f(localStellarVisibility(vec3f(i.pos.x - 128., 0., 0.), vec3f(0., 0., 1.)));
      }`,
  });
  try {
    const results = [];
    for (const count of [1, 2, 1, 0]) {
      uniforms.uLocalOccluderCount.value = count;
      reference.defines.STELLAR_UNION_OCCLUSION = Number(count > 1);
      reference.needsUpdate = true;
      gl.setRenderTarget(glTarget);
      gl.render(scene, camera);
      const expected = new Float32Array(width * 4);
      gl.readRenderTargetPixels(glTarget, 0, 0, width, 1, expected);
      pass.render(gpuTarget);
      const actual = await gpu.readRenderTargetPixelsAsync(gpuTarget, 0, 0, width, 1);
      let maxError = 0, partial = 0, clear = 0;
      for (let x = 0; x < width; x++) {
        const a = actual[x * 4], b = expected[x * 4];
        maxError = Math.max(maxError, Math.abs(a - b));
        if (b > 0 && b < 1) partial++;
        if (b === 1) clear++;
      }
      results.push({ count, maxError, partial, clear, variants: pass._pipelines.size });
    }
    return results;
  } finally {
    pass.dispose();
    plane.geometry.dispose();
    reference.dispose();
    glTarget.dispose();
    gpuTarget.dispose();
    gl.dispose();
    gpu.dispose();
  }
}
