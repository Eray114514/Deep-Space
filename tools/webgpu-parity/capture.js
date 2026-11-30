// WebGL capture harness for WebGPU post-processing parity testing.
// Launches the real WebGL game on hardware GPU, moves to fixed visual-audit
// camera states, wraps the target pass's render(), and saves inputs/uniforms/outputs
// to test-results/webgpu-parity/captures/<pass>/<scene>/.
//
// Usage:
//   node tools/webgpu-parity/capture.js --pass grade [--scenes orbit,lowflight,day,golden,night,space] [--width 800 --height 450]
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer } from '../server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const CAPTURES_ROOT = resolve(ROOT, 'test-results/webgpu-parity/captures');
export const DEFAULT_SCENES = ['orbit', 'lowflight', 'day', 'golden', 'night', 'space'];

// Binary upload sidecar server so browser pages can stream multi-MB float32
// buffers straight to disk without base64 or Playwright JSON limits.
export function startUploadServer(baseDir) {
  return new Promise((resolveServer, reject) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end('method not allowed');
        return;
      }
      const url = new URL(req.url, 'http://127.0.0.1');
      const rel = url.searchParams.get('file') || '';
      const target = resolve(baseDir, rel);
      if (!target.startsWith(resolve(baseDir))) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        try {
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, Buffer.concat(chunks));
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, bytes: Buffer.concat(chunks).length }));
        } catch (err) {
          res.writeHead(500);
          res.end(String(err));
        }
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolveServer({ server: srv, port: srv.address().port }));
  });
}

// In-page WebGL2 helper injected before capture. Reads any WebGLTexture
// (RenderTarget color, MRT attachment, DepthTexture) into exact Float32Array
// via a GLSL 300 es texelFetch -> RGBA32F FBO blit, and uploads raw buffers
// straight to our upload server.
const CAPTURE_HELPERS_SCRIPT = /* js */`
window.__PARITY_CAPTURE__ = (() => {
  let blitCache = null;

  function ensureBlit(gl) {
    if (blitCache && blitCache.gl === gl) return blitCache;
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('EXT_color_buffer_float unavailable for float capture');
    }
    const vsSrc = \`#version 300 es
      void main() {
        vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
        gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
      }\`;
    const fsSrc = \`#version 300 es
      precision highp float;
      precision highp sampler2D;
      uniform sampler2D uSrc;
      out vec4 outColor;
      void main() {
        outColor = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0);
      }\`;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const fbo = gl.createFramebuffer();
    const vao = gl.createVertexArray();
    blitCache = { gl, prog, uSrc: gl.getUniformLocation(prog, 'uSrc'), fbo, vao, tex: null, w: 0, h: 0 };
    return blitCache;
  }

  function readThreeTextureFloat(renderer, tex, width, height) {
    const gl = renderer.getContext();
    const props = renderer.properties.get(tex);
    const glTex = props?.__webglTexture;
    if (!glTex) throw new Error('Texture has no __webglTexture: ' + (tex?.name || 'unnamed'));
    const b = ensureBlit(gl);
    if (b.w !== width || b.h !== height || !b.tex) {
      if (b.tex) gl.deleteTexture(b.tex);
      b.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, b.tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
      b.w = width; b.h = height;
    }

    // Save critical GL state so Three.js WebGLState never goes out of sync.
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevViewport = gl.getParameter(gl.VIEWPORT);
    const prevScissorTest = gl.isEnabled(gl.SCISSOR_TEST);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevCull = gl.isEnabled(gl.CULL_FACE);

    gl.activeTexture(gl.TEXTURE15);
    const prevTex15 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    const prevMin = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER);
    const prevMag = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER);
    const prevCmp = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    if (prevCmp !== gl.NONE) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, b.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);

    gl.useProgram(b.prog);
    gl.uniform1i(b.uSrc, 15);
    gl.bindVertexArray(b.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const out = new Float32Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);

    // Restore GL state completely.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, prevMin);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, prevMag);
    if (prevCmp !== gl.NONE) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, prevCmp);
    gl.bindTexture(gl.TEXTURE_2D, prevTex15);
    gl.activeTexture(prevActive);
    gl.bindVertexArray(prevVao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    gl.useProgram(prevProg);
    gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);
    if (prevScissorTest) gl.enable(gl.SCISSOR_TEST);
    if (prevDepthTest) gl.enable(gl.DEPTH_TEST);
    if (prevBlend) gl.enable(gl.BLEND);
    if (prevCull) gl.enable(gl.CULL_FACE);
    renderer.state.reset();
    return out;
  }

  function serializeUniformValue(val) {
    if (val === null || val === undefined) return { __t: 'null', v: null };
    if (typeof val === 'number' || typeof val === 'boolean') return { __t: 'prim', v: val };
    if (val.isVector2) return { __t: 'v2', v: [val.x, val.y] };
    if (val.isVector3) return { __t: 'v3', v: [val.x, val.y, val.z] };
    if (val.isVector4) return { __t: 'v4', v: [val.x, val.y, val.z, val.w] };
    if (val.isColor) return { __t: 'color', v: [val.r, val.g, val.b] };
    if (val.isMatrix3) return { __t: 'm3', v: [...val.elements] };
    if (val.isMatrix4) return { __t: 'm4', v: [...val.elements] };
    if (ArrayBuffer.isView(val)) return { __t: 'typed', ctor: val.constructor.name, v: [...val] };
    if (Array.isArray(val)) return { __t: 'arr', v: val.map((item) => serializeUniformValue(item)) };
    if (typeof val.x === 'number' && typeof val.y === 'number') {
      if (typeof val.w === 'number') return { __t: 'v4', v: [val.x, val.y, val.z, val.w] };
      if (typeof val.z === 'number') return { __t: 'v3', v: [val.x, val.y, val.z] };
      return { __t: 'v2', v: [val.x, val.y] };
    }
    if (typeof val.r === 'number' && typeof val.g === 'number' && typeof val.b === 'number') {
      return { __t: 'color', v: [val.r, val.g, val.b] };
    }
    return { __t: 'raw', v: val };
  }

  async function uploadBin(uploadBaseUrl, relPath, typedArrayOrBuffer) {
    const body = ArrayBuffer.isView(typedArrayOrBuffer)
      ? new Uint8Array(typedArrayOrBuffer.buffer, typedArrayOrBuffer.byteOffset, typedArrayOrBuffer.byteLength)
      : new Uint8Array(typedArrayOrBuffer);
    const res = await fetch(uploadBaseUrl + '/upload?file=' + encodeURIComponent(relPath), {
      method: 'POST',
      body,
    });
    if (!res.ok) throw new Error('Upload failed for ' + relPath + ': ' + res.status);
  }

  async function uploadJson(uploadBaseUrl, relPath, obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj, null, 2));
    await uploadBin(uploadBaseUrl, relPath, bytes);
  }

  function texMeta(tex, override = {}) {
    return {
      name: tex.name || '',
      is3D: Boolean(tex.isData3DTexture),
      isDepth: Boolean(tex.isDepthTexture),
      isDataTexture: Boolean(tex.isDataTexture || tex.isData3DTexture),
      format: tex.format,
      type: tex.type,
      minFilter: tex.minFilter,
      magFilter: tex.magFilter,
      wrapS: tex.wrapS,
      wrapT: tex.wrapT,
      wrapR: tex.wrapR ?? tex.wrapS,
      generateMipmaps: Boolean(tex.generateMipmaps),
      anisotropy: tex.anisotropy || 1,
      ...override,
    };
  }

  async function captureTexture(renderer, tex, uploadBaseUrl, relPrefix, id, opts = {}) {
    if (!tex) return null;
    const file = relPrefix + '/' + id + '.bin';

    // Prefer exact raw CPU data for DataTexture / Data3DTexture (no GPU roundtrip).
    if ((tex.isDataTexture || tex.isData3DTexture) && tex.image?.data && !opts.forceGpuRead) {
      const img = tex.image;
      const data = img.data;
      await uploadBin(uploadBaseUrl, file, data);
      return texMeta(tex, {
        id,
        file,
        width: img.width,
        height: img.height,
        depth: tex.isData3DTexture ? (img.depth || 1) : 1,
        dataType: data.constructor.name,
        channels: Math.round(data.length / (img.width * img.height * (tex.isData3DTexture ? (img.depth || 1) : 1))),
        flipYOnReplay: opts.flipYOnReplay ?? false,
      });
    }

    // GPU-rendered texture (RenderTarget color, MRT attachment, or DepthTexture).
    const w = opts.width ?? tex.image?.width ?? tex.renderTarget?.width;
    const h = opts.height ?? tex.image?.height ?? tex.renderTarget?.height;
    if (!w || !h) throw new Error('Cannot determine dimensions for texture ' + id);
    const rgba = readThreeTextureFloat(renderer, tex, w, h);
    if (opts.singleChannel || tex.isDepthTexture) {
      const r = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) r[i] = rgba[i * 4];
      await uploadBin(uploadBaseUrl, file, r);
      return texMeta(tex, {
        id,
        file,
        width: w,
        height: h,
        depth: 1,
        dataType: 'Float32Array',
        channels: 1,
        isDepth: Boolean(opts.isDepth ?? tex.isDepthTexture),
        flipYOnReplay: opts.flipYOnReplay ?? true,
      });
    }
    await uploadBin(uploadBaseUrl, file, rgba);
    return texMeta(tex, {
      id,
      file,
      width: w,
      height: h,
      depth: 1,
      dataType: 'Float32Array',
      channels: 4,
      flipYOnReplay: opts.flipYOnReplay ?? true,
    });
  }

  async function captureUniforms(renderer, uniforms, uploadBaseUrl, relPrefix, texOverrides = {}) {
    const scalars = {};
    const textures = {};
    for (const [k, entry] of Object.entries(uniforms || {})) {
      const val = entry?.value;
      if (val && val.isTexture) {
        const ov = texOverrides[k] || {};
        textures[k] = await captureTexture(renderer, val, uploadBaseUrl, relPrefix, 'tex_' + k, ov);
      } else {
        scalars[k] = serializeUniformValue(val);
      }
    }
    return { uniforms: scalars, textures };
  }

  return {
    readThreeTextureFloat,
    serializeUniformValue,
    uploadBin,
    uploadJson,
    captureTexture,
    captureUniforms,
  };
})();
`;

async function settle(page, extra = 1800) {
  try {
    await page.waitForFunction('window.NMS && window.NMS.idle && window.NMS.idle()', null, { timeout: 60000 });
  } catch {
    // Some space/warp states never report terrain idle; brief wait is enough.
  }
  await page.waitForTimeout(extra);
}

// Reuses the exact visual-audit.js camera states:
// orbit, lowflight, day, golden, night, space (plus optional blackhole, ringed).
export async function applySceneState(page, sceneName) {
  const ev = (js) => page.evaluate(js);
  const siteJs = `(() => {
    const ref = NMS.referenceState();
    const l = Math.hypot(...ref.playerLocal);
    return { dir: ref.playerLocal.map(v => v / l), tr: ref.terrainRadius };
  })()`;

  switch (sceneName) {
    case 'orbit': {
      await ev(`NMS.land(0, 0, 'meadow')`);
      await page.waitForTimeout(800);
      await ev(`NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true)`);
      await page.waitForTimeout(200);
      await ev(`NMS.teleport(0, 0.8)`);
      await settle(page, 2500);
      return;
    }
    case 'lowflight': {
      await ev(`NMS.land(0, 0, 'meadow')`);
      await page.waitForTimeout(500);
      await ev(`NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true)`);
      const R = await ev('NMS.planets()[0].R');
      const site = await ev(siteJs);
      await ev(`NMS.teleport(0, ${(site.tr - R + 2000) / R}, ${JSON.stringify({ dir: site.dir, horizon: true, pitch: -0.22 })})`);
      await settle(page, 2500);
      return;
    }
    case 'day': {
      await ev(`NMS.land(0, 0, 'meadow')`);
      await page.waitForTimeout(500);
      await ev(`NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true); NMS.lookYaw(30)`);
      await settle(page, 2500);
      return;
    }
    case 'golden': {
      const state = await ev('NMS.stats()?.state');
      if (state !== 'walk') {
        await ev(`NMS.land(0, 0, 'meadow')`);
        await page.waitForTimeout(500);
      }
      await ev(`NMS.setSunAltitude(0, 4, { faceSun: true }); NMS.setTimeFrozen(true)`);
      await settle(page, 1800);
      return;
    }
    case 'night': {
      const state = await ev('NMS.stats()?.state');
      if (state !== 'walk') {
        await ev(`NMS.land(0, 0, 'meadow')`);
        await page.waitForTimeout(500);
      }
      await ev(`NMS.setSunAltitude(0, -30); NMS.setTimeFrozen(true); NMS.lookPitch(20)`);
      await settle(page, 1800);
      return;
    }
    case 'space': {
      await ev(`NMS.setTimeFrozen(true); NMS.approachStar(0, 3)`);
      await settle(page, 2000);
      return;
    }
    case 'blackhole': {
      await ev('NMS.teleport(0, 6)');
      await page.waitForTimeout(1500);
      await ev('NMS.warpToBlackHole()');
      await page.waitForTimeout(1000);
      await page.waitForFunction(`NMS.stats()?.state !== 'warp'`, null, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(5000);
      await settle(page, 2500);
      return;
    }
    case 'ringed': {
      await ev('NMS.teleport(0, 6)');
      await page.waitForTimeout(1500);
      await ev(`NMS.warpToStar('MW-0002')`);
      await page.waitForTimeout(1000);
      await page.waitForFunction(`NMS.stats()?.state !== 'warp'`, null, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(4000);
      await ev(`(() => {
        const list = NMS.planets();
        const p = list.find(x => x.type === 'gasGiant') || list[0];
        NMS.setTimeFrozen(true);
        NMS.teleport(p.i, 0.45, { horizon: true, pitch: -0.08 });
      })()`);
      await settle(page, 2500);
      return;
    }
    default:
      throw new Error(`Unknown capture scene "${sceneName}"`);
  }
}

// Pass-specific in-page capture adapters.
// Each returns an async function executed inside the browser page that wraps
// the target pass's render() for one frame, captures all inputs/uniforms/outputs,
// restores the original render(), and uploads manifest.json.
const BUILTIN_CAPTURE_ADAPTERS = {
  grade: async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline, renderer } = window.NMS._internals;
    const pass = nodePipeline.grade;
    if (!pass) throw new Error('nodePipeline.grade not found');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;
      pass.render = function wrappedGradeRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        done = true;
        pass.render = origRender;

        // Ensure tDiffuse is bound to readBuffer.texture before reading inputs.
        if (pass.uniforms[pass.textureID]) pass.uniforms[pass.textureID].value = readBuffer.texture;

        // Allocate an RGBA32F capture target so we verify full float32 precision
        // (even though grade normally renders to the 8-bit swapchain).
        const w = readBuffer.width;
        const h = readBuffer.height;
        const captureRT = new readBuffer.constructor(w, h, {
          type: 1015, // THREE.FloatType
          depthBuffer: false,
          stencilBuffer: false,
        });

        // Capture input readBuffer BEFORE grade runs.
        const inputRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);

        // Run the original pass into our float32 captureRT (temporarily disabling renderToScreen).
        const prevRTS = pass.renderToScreen;
        pass.renderToScreen = false;
        try {
          origRender(r, captureRT, readBuffer, deltaTime, maskActive);
        } finally {
          pass.renderToScreen = prevRTS;
        }
        const outputRgba = H.readThreeTextureFloat(r, captureRT.texture, w, h);

        // Also run normally so the frame finishes cleanly.
        origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        captureRT.dispose();

        // Snapshot scalar uniforms synchronously before async upload.
        const scalarUniforms = {};
        for (const [k, u] of Object.entries(pass.uniforms)) {
          if (k === 'tDiffuse') continue;
          scalarUniforms[k] = H.serializeUniformValue(u?.value);
        }
        const inTex = readBuffer.texture;

        (async () => {
          const inFile = relPrefix + '/in_tDiffuse.bin';
          const outFile = relPrefix + '/out_color.bin';
          await H.uploadBin(uploadBaseUrl, inFile, inputRgba);
          await H.uploadBin(uploadBaseUrl, outFile, outputRgba);
          const manifest = {
            pass: 'grade',
            scene,
            width: w,
            height: h,
            uniforms: scalarUniforms,
            textures: {
              tDiffuse: {
                id: 'in_tDiffuse',
                file: inFile,
                width: w,
                height: h,
                depth: 1,
                channels: 4,
                dataType: 'Float32Array',
                minFilter: inTex.minFilter,
                magFilter: inTex.magFilter,
                wrapS: inTex.wrapS,
                wrapT: inTex.wrapT,
                flipYOnReplay: true,
              },
            },
            outputs: {
              color: {
                file: outFile,
                width: w,
                height: h,
                channels: 4,
                dataType: 'Float32Array',
                flipYOnReplay: true,
              },
            },
          };
          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', manifest);
          resolveCapture({ width: w, height: h, scene });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for grade.render()'));
        }
      }, 15000);
    });
  },

  atmosphere: async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const pass = nodePipeline.atmospherePass;
    if (!pass) throw new Error('nodePipeline.atmospherePass not found');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;
      pass.render = function wrappedAtmoRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        done = true;
        pass.render = origRender;

        pass.prepareTransport(r);
        const w = readBuffer.width;
        const h = readBuffer.height;
        const captureRT = new readBuffer.constructor(w, h, {
          type: 1015, // THREE.FloatType
          depthBuffer: true,
          stencilBuffer: false,
        });

        // Capture input color & logarithmic depth BEFORE pass runs.
        const baseRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);
        const depthTex = readBuffer.depthTexture || null;
        const depthRgba = depthTex ? H.readThreeTextureFloat(r, depthTex, w, h) : null;
        const depthR = new Float32Array(w * h);
        if (depthRgba) {
          for (let i = 0; i < w * h; i++) depthR[i] = depthRgba[i * 4];
        } else {
          depthR.fill(1.0);
        }

        // Run original pass into RGBA32F capture target to capture full float32 precision.
        const prevRTS = pass.renderToScreen;
        pass.renderToScreen = false;
        try {
          origRender(r, captureRT, readBuffer, deltaTime, maskActive);
        } finally {
          pass.renderToScreen = prevRTS;
        }
        const outputRgba = H.readThreeTextureFloat(r, captureRT.texture, w, h);

        // Also capture the 32x32 multiple-scattering LUT baked on WebGL if present.
        const u = pass.material.uniforms;
        const msTex = u.tMultipleScattering?.value || null;
        const msRgba = msTex ? H.readThreeTextureFloat(r, msTex, 32, 32) : null;
        const optTex = u.tOpticalDepth?.value || null;
        const optCopy = optTex?.image?.data ? optTex.image.data.slice() : null;
        const optMeta = optTex ? {
          width: optTex.image.width,
          height: optTex.image.height,
          dataType: optTex.image.data.constructor.name,
          minFilter: optTex.minFilter,
          magFilter: optTex.magFilter,
          wrapS: optTex.wrapS,
          wrapT: optTex.wrapT,
        } : null;

        // Snapshot all scalar/vector/matrix/array uniforms right after origRender updated them.
        const scalarUniforms = {};
        for (const [k, entry] of Object.entries(u)) {
          if (k === 'tBase' || k === 'tSceneDepth' || k === 'tOpticalDepth' || k === 'tMultipleScattering') continue;
          scalarUniforms[k] = H.serializeUniformValue(entry?.value);
        }
        const inTex = readBuffer.texture;

        // Run normally so the live frame stays valid.
        origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        captureRT.dispose();

        (async () => {
          const baseFile = relPrefix + '/in_tBase.bin';
          const depthFile = relPrefix + '/in_tSceneDepth.bin';
          const outFile = relPrefix + '/out_color.bin';
          await H.uploadBin(uploadBaseUrl, baseFile, baseRgba);
          await H.uploadBin(uploadBaseUrl, depthFile, depthR);
          await H.uploadBin(uploadBaseUrl, outFile, outputRgba);

          const textures = {
            tBase: {
              id: 'in_tBase', file: baseFile, width: w, height: h, depth: 1, channels: 4,
              dataType: 'Float32Array', minFilter: inTex.minFilter, magFilter: inTex.magFilter,
              wrapS: inTex.wrapS, wrapT: inTex.wrapT, flipYOnReplay: true,
            },
            tSceneDepth: {
              id: 'in_tSceneDepth', file: depthFile, width: w, height: h, depth: 1, channels: 1,
              dataType: 'Float32Array', isDepth: true, minFilter: 1003, magFilter: 1003,
              wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
            },
            tOpticalDepth: null,
            tMultipleScattering: null,
          };

          if (optCopy && optMeta) {
            const optFile = relPrefix + '/in_tOpticalDepth.bin';
            await H.uploadBin(uploadBaseUrl, optFile, optCopy);
            textures.tOpticalDepth = {
              id: 'in_tOpticalDepth', file: optFile, width: optMeta.width, height: optMeta.height,
              depth: 1, channels: 4, dataType: optMeta.dataType,
              minFilter: optMeta.minFilter, magFilter: optMeta.magFilter,
              wrapS: optMeta.wrapS, wrapT: optMeta.wrapT, flipYOnReplay: false,
            };
          }

          const outputs = {
            color: {
              file: outFile, width: w, height: h, channels: 4,
              dataType: 'Float32Array', flipYOnReplay: true,
            },
          };

          if (msRgba) {
            const msFile = relPrefix + '/in_tMultipleScattering.bin';
            await H.uploadBin(uploadBaseUrl, msFile, msRgba);
            textures.tMultipleScattering = {
              id: 'in_tMultipleScattering', file: msFile, width: 32, height: 32, depth: 1, channels: 4,
              dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
              wrapS: 1001, wrapT: 1001, flipYOnReplay: false,
            };
            outputs.multipleScattering = {
              file: msFile, width: 32, height: 32, channels: 4,
              dataType: 'Float32Array', flipYOnReplay: false,
            };
          }

          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'atmosphere',
            scene,
            width: w,
            height: h,
            uniforms: scalarUniforms,
            textures,
            outputs,
          });
          resolveCapture({ width: w, height: h, scene, enabled: scalarUniforms.uEnabled?.v });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for atmospherePass.render()'));
        }
      }, 15000);
    });
  },
};

export async function capturePass({
  passName,
  scenes = DEFAULT_SCENES,
  width = 800,
  height = 450,
  outDir = CAPTURES_ROOT,
  adapterFn = null,
  beforeScene = null,
} = {}) {
  const captureFn = adapterFn || BUILTIN_CAPTURE_ADAPTERS[passName];
  if (!captureFn) {
    throw new Error(`No capture adapter registered for pass "${passName}"`);
  }

  const { server: gameServer, port: gamePort } = await startServer(0);
  const { server: uploadServer, port: uploadPort } = await startUploadServer(outDir);
  const uploadBaseUrl = `http://127.0.0.1:${uploadPort}`;
  const systemChrome = resolveSystemChromePath();
  const browser = await launchHardwareBrowser({
    ...(systemChrome ? { executablePath: systemChrome } : {}),
    args: ['--use-angle=d3d11', '--enable-gpu'],
  });

  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error('[capture pageerror]', String(e).split('\n')[0]));
    await page.goto(`http://127.0.0.1:${gamePort}/?renderer=webgl&nolock=1&nohero=1`);
    await page.waitForFunction('window.NMS && window.NMS.booted', null, { timeout: 180000 });
    await page.addScriptTag({ content: CAPTURE_HELPERS_SCRIPT });

    const results = [];
    for (const scene of scenes) {
      console.log(`[capture:${passName}] scene=${scene} ...`);
      if (beforeScene) {
        await beforeScene(page, scene);
      } else {
        await applySceneState(page, scene);
      }
      const relPrefix = `${passName}/${scene}`;
      const res = await page.evaluate(captureFn, { uploadBaseUrl, relPrefix, scene });
      console.log(`[capture:${passName}] saved ${relPrefix} (${res.width}x${res.height})`);
      results.push({ scene, relPrefix, ...res });
    }
    return results;
  } finally {
    await browser.close();
    uploadServer.close();
    gameServer.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (n, d) => {
    const i = args.indexOf(`--${n}`);
    return i >= 0 ? args[i + 1] : d;
  };
  const passName = opt('pass', 'grade');
  const scenes = opt('scenes', DEFAULT_SCENES.join(',')).split(',').filter(Boolean);
  const width = Number(opt('width', 800));
  const height = Number(opt('height', 450));
  await capturePass({ passName, scenes, width, height });
}
