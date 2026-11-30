// Analytical reversed-depth unprojection unit test on hardware WebGPU.
// Verifies depthHelpersWGSL (USE_LOG_DEPTH=false) reconstructs exact linear depth
// and 3D view-space positions across 5 cm .. 50,000 km with Three.js WebGPURenderer
// reversedDepthBuffer: true.
//
// Run: node tools/webgpu-parity/reversed-depthtest.js
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
if (!browser) {
  server.close();
  console.error('no system Chrome');
  process.exit(2);
}

try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/tools/webgpu-parity/replay.html`);
  await page.waitForFunction('window.__PARITY_REPLAY_READY__ === true', null, { timeout: 30000 });

  const result = await page.evaluate(async () => {
    const THREE = await import('three/webgpu');
    const { WgslPass } = await import('/src/webgpu/post/wgsl-pass.js');
    const { fullscreenVsWGSL, depthHelpersWGSL, wgslStructFromLayout } = await import('/src/webgpu/post/common/depth-wgsl.js');

    const W = 64, H = 64;
    const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true, antialias: false });
    renderer.setSize(W, H);
    renderer.setPixelRatio(1);
    await renderer.init();
    const device = renderer.backend.device;

    const camera = new THREE.PerspectiveCamera(60, W / H, 0.05, 1e8);
    camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
    camera._reversedDepth = true;
    camera.updateProjectionMatrix();

    // Build synthetic reversed-depth image covering 5 cm .. 50,000 km + sky (0.0)
    const testDists = [0.05, 0.25, 1, 5, 25, 100, 1000, 1e4, 1e5, 1e6, 1e7, 5e7];
    const depthArr = new Float32Array(W * H);
    const expectedZ = new Float32Array(W * H);
    const proj = camera.projectionMatrix;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        if (x === 0) {
          depthArr[idx] = 0.0; // sky sentinel
          expectedZ[idx] = -1;
          continue;
        }
        const dist = testDists[(x + y) % testDists.length];
        const v = new THREE.Vector4(0, 0, -dist, 1).applyMatrix4(proj);
        depthArr[idx] = v.z / v.w;
        expectedZ[idx] = dist;
      }
    }

    const depthTex = new THREE.DataTexture(depthArr, W, H, THREE.RedFormat, THREE.FloatType);
    depthTex.needsUpdate = true;

    const layout = [
      ['uInvProjection', 'mat4x4f'],
      ['uProjection', 'mat4x4f'],
      ['uCameraFar', 'f32'],
    ];
    const code = /* wgsl */`
      ${wgslStructFromLayout('U', layout)}
      @group(0) @binding(0) var<uniform> u: U;
      @group(0) @binding(1) var tDepth: texture_depth_2d;
      ${fullscreenVsWGSL}
      ${depthHelpersWGSL}
      @fragment fn fs(in: VsOut) -> @location(0) vec4f {
        let d = sampleDepthNearest(tDepth, in.vUv);
        if (isSkyDepth(d)) {
          return vec4f(-1.0, 0.0, 0.0, 1.0);
        }
        let linZ = decodeLinearDepth(d, u.uInvProjection, u.uCameraFar);
        let vp = viewPosFromDepth(in.vUv, d, u.uInvProjection, u.uCameraFar);
        let reencoded = encodeSceneDepth(linZ, u.uProjection, u.uCameraFar);
        return vec4f(linZ, -vp.z, reencoded - d, length(vp));
      }
    `;

    const pass = new WgslPass(renderer, {
      label: 'reversed-depth-unit',
      code,
      uniforms: {
        uInvProjection: { value: camera.projectionMatrixInverse },
        uProjection: { value: camera.projectionMatrix },
        uCameraFar: { value: camera.far },
        tDepth: { value: depthTex },
      },
      layout,
      textures: { 1: { uniform: 'tDepth', kind: 'depth' } },
      constants: { USE_LOG_DEPTH: 0 },
    });
    await pass.checkCompilation();

    const rt = new THREE.RenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false });
    pass.render(rt);

    const bytesPerRow = Math.ceil((W * 16) / 256) * 256;
    const read = device.createBuffer({ size: bytesPerRow * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: renderer.backend.get(rt.texture).texture }, { buffer: read, bytesPerRow }, [W, H]);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(read.getMappedRange());

    let maxRelErrZ = 0;
    let maxRelErrVpZ = 0;
    let maxReencodeErr = 0;
    let skyMatches = 0;
    let skyTotal = 0;

    for (let y = 0; y < H; y++) {
      const row = new Float32Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, W * 4);
      for (let x = 0; x < W; x++) {
        const exp = expectedZ[y * W + x];
        const r = row[x * 4 + 0];
        const g = row[x * 4 + 1];
        const b = row[x * 4 + 2];
        if (exp < 0) {
          skyTotal++;
          if (r === -1) skyMatches++;
        } else {
          maxRelErrZ = Math.max(maxRelErrZ, Math.abs(r - exp) / exp);
          maxRelErrVpZ = Math.max(maxRelErrVpZ, Math.abs(g - exp) / exp);
          maxReencodeErr = Math.max(maxReencodeErr, Math.abs(b));
        }
      }
    }

    read.unmap();
    read.destroy();
    pass.dispose();
    rt.dispose();
    depthTex.dispose();

    return { maxRelErrZ, maxRelErrVpZ, maxReencodeErr, skyMatches, skyTotal };
  });

  console.log('reversed-depthtest:', result);
  assert.equal(result.skyMatches, result.skyTotal, 'sky pixels must match isSkyDepth');
  assert.ok(result.maxRelErrZ < 1e-5, `maxRelErrZ ${result.maxRelErrZ}`);
  assert.ok(result.maxRelErrVpZ < 1e-5, `maxRelErrVpZ ${result.maxRelErrVpZ}`);
  assert.ok(result.maxReencodeErr < 1e-6, `maxReencodeErr ${result.maxReencodeErr}`);
  console.log('reversed-depthtest: ALL PASSED');
} finally {
  await browser.close();
  server.close();
}
