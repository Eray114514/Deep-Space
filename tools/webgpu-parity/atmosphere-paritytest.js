// M3 capture + WebGPU parity test for AtmospherePass, MultipleScattering LUT,
// and RING_SHADOW_GLSL vs ringShadowWGSL.
// Run: node tools/webgpu-parity/atmosphere-paritytest.js [--recapture] [--scenes orbit,lowflight,day,golden,night,space]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { capturePass, CAPTURES_ROOT, DEFAULT_SCENES } from './capture.js';
import { replayPass } from './replay-runner.js';

const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : DEFAULT_SCENES;

// 1. Capture & replay AtmospherePass + MultipleScattering LUT across 6 scenes
const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'atmosphere', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({ passName: 'atmosphere', scenes: recapture ? scenes : missing });
}

const summary = await replayPass({
  passName: 'atmosphere',
  scenes,
  diffScale: 1000,
  exposure: 0.7,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'AtmospherePass failed parity thresholds; inspect test-results/webgpu-parity/reports/atmosphere/');

// 2. Direct GLSL vs WGSL parity check for RING_SHADOW_GLSL -> ringShadowWGSL
{
  const { server, port } = await startServer(0);
  const browser = await launchWebGPUHardwareBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/tools/webgpu-parity/replay.html`);
    await page.waitForFunction('window.__PARITY_REPLAY_READY__ === true', null, { timeout: 30000 });
    const ringStats = await page.evaluate(async () => {
      const THREE = await import('three/webgpu');
      const { RING_SHADOW_GLSL } = await import('/src/rings.js');
      const { WgslPass } = await import('/src/webgpu/post/wgsl-pass.js');
      const { wgslStructFromLayout, fullscreenVsWGSL } = await import('/src/webgpu/post/common/depth-wgsl.js');
      const { ringShadowUniformLayout, ringShadowWGSL } = await import('/src/webgpu/post/common/ring-shadow-wgsl.js');

      const W = 256, H = 256;
      const normal = new THREE.Vector3(0.12, 0.96, 0.25).normalize();
      const params = new THREE.Vector4(1.42e6, 2.65e6, 0.78, 0.37);
      const gaps = new THREE.Vector3(0.44, 0.76, 0.62);
      const lightDir = new THREE.Vector3(0.6, 0.45, 0.66).normalize();

      // WebGL 2 reference
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const gl = c.getContext('webgl2'); gl.getExtension('EXT_color_buffer_float');
      const vs = '#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
      const fs = `#version 300 es
        precision highp float;
        ${RING_SHADOW_GLSL}
        out vec4 outColor;
        void main() {
          vec2 uv = gl_FragCoord.xy / vec2(${W}.0, ${H}.0);
          float lon = (uv.x - 0.5) * 3.14159;
          float lat = (uv.y - 0.5) * 1.4;
          vec3 pos = vec3(cos(lat)*cos(lon), sin(lat), cos(lat)*sin(lon)) * 1.0e6;
          float t = ringShadowTransmission(pos, normalize(vec3(${lightDir.x}, ${lightDir.y}, ${lightDir.z})));
          outColor = vec4(t, 0.0, 0.0, 1.0);
        }`;
      const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
      const pr = gl.createProgram(); gl.attachShader(pr, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
      gl.uniform1f(gl.getUniformLocation(pr, 'uRingShadowEnabled'), 1);
      gl.uniform3f(gl.getUniformLocation(pr, 'uRingNormal'), normal.x, normal.y, normal.z);
      gl.uniform4f(gl.getUniformLocation(pr, 'uRingParams'), params.x, params.y, params.z, params.w);
      gl.uniform3f(gl.getUniformLocation(pr, 'uRingGaps'), gaps.x, gaps.y, gaps.z);
      const rt = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, rt); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H);
      const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
      gl.viewport(0, 0, W, H); gl.drawArrays(gl.TRIANGLES, 0, 3);
      const glOut = new Float32Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, glOut);

      // WebGPU via WgslPass
      const renderer = new THREE.WebGPURenderer({ antialias: false });
      renderer.setSize(W, H); renderer.setPixelRatio(1); await renderer.init();
      const dev = renderer.backend.device;
      const wgsl = /* wgsl */`
        ${wgslStructFromLayout('RingU', ringShadowUniformLayout)}
        @group(0) @binding(0) var<uniform> U: RingU;
        ${fullscreenVsWGSL}
        ${ringShadowWGSL}
        @fragment fn fs(in: VsOut) -> @location(0) vec4f {
          let uv = vec2f(in.pos.x, ${H}.0 - in.pos.y) / vec2f(${W}.0, ${H}.0);
          let lon = (uv.x - 0.5) * 3.14159;
          let lat = (uv.y - 0.5) * 1.4;
          let pos = vec3f(cos(lat)*cos(lon), sin(lat), cos(lat)*sin(lon)) * 1.0e6;
          let t = ringShadowTransmission(pos, normalize(vec3f(${lightDir.x}, ${lightDir.y}, ${lightDir.z})));
          return vec4f(t, 0.0, 0.0, 1.0);
        }
      `;
      const pass = new WgslPass(renderer, {
        label: 'ring-shadow-parity',
        code: wgsl,
        uniforms: {
          uRingShadowEnabled: { value: 1 },
          uRingNormal: { value: normal },
          uRingParams: { value: params },
          uRingGaps: { value: gaps },
        },
        layout: ringShadowUniformLayout,
      });
      await pass.checkCompilation();
      const gpuRT = new THREE.RenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false });
      pass.render(gpuRT);
      const bytesPerRow = Math.ceil((W * 16) / 256) * 256;
      const read = dev.createBuffer({ size: bytesPerRow * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = dev.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: renderer.backend.get(gpuRT.texture).texture }, { buffer: read, bytesPerRow }, [W, H]);
      dev.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const mapped = new Uint8Array(read.getMappedRange());
      let maxAbs = 0, sumAbs = 0, nonFinite = 0;
      for (let y = 0; y < H; y++) {
        const row = new Float32Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, W * 4);
        const glY = H - 1 - y;
        for (let x = 0; x < W; x++) {
          const a = glOut[(glY * W + x) * 4];
          const b = row[x * 4];
          if (!Number.isFinite(a) || !Number.isFinite(b)) { nonFinite++; continue; }
          const d = Math.abs(a - b);
          if (d > maxAbs) maxAbs = d;
          sumAbs += d;
        }
      }
      read.unmap(); read.destroy(); pass.dispose(); gpuRT.dispose();
      return { maxAbs, meanAbs: sumAbs / (W * H), nonFinite };
    });
    console.log('ringShadowWGSL parity:', ringStats);
    assert.equal(ringStats.nonFinite, 0);
    assert.ok(ringStats.meanAbs < 1e-5, `ringShadow meanAbs ${ringStats.meanAbs}`);
    assert.ok(ringStats.maxAbs < 1e-3, `ringShadow maxAbs ${ringStats.maxAbs}`);
    const eclipse = await page.evaluate(async () => {
      const { compareStellarOcclusion } = await import('./stellar-occlusion-fixture.js');
      return compareStellarOcclusion();
    });
    console.table(eclipse);
    assert.deepEqual(eclipse.map(e => e.variants), [1, 2, 2, 2]);
    for (const e of eclipse) {
      assert.ok(e.maxError < 0.001, `stellar visibility error ${e.maxError} with ${e.count} moons`);
      assert.ok(e.clear > 0 && (e.count ? e.partial > 0 : e.clear === 256));
    }
  } finally {
    await browser.close();
    server.close();
  }
}

console.log('atmosphere-paritytest: ALL PASSED');
