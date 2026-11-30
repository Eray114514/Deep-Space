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

  let blit3dState = null;
  function getBlit3d(gl) {
    if (blit3dState && blit3dState.gl === gl) return blit3dState;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('Blit3D shader: ' + gl.getShaderInfoLog(sh));
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER,
      '#version 300 es\\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}');
    const fs = compile(gl.FRAGMENT_SHADER,
      '#version 300 es\\nprecision highp float;precision highp int;precision highp sampler3D;'
      + 'uniform sampler3D uSrc;uniform int uMip;uniform int uH;out vec4 o;'
      + 'void main(){int x=int(gl_FragCoord.x);int yAll=int(gl_FragCoord.y);'
      + 'o=texelFetch(uSrc,ivec3(x,yAll%uH,yAll/uH),uMip);}');
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('Blit3D link: ' + gl.getProgramInfoLog(prog));
    blit3dState = {
      gl, prog,
      uSrc: gl.getUniformLocation(prog, 'uSrc'),
      uMip: gl.getUniformLocation(prog, 'uMip'),
      uH: gl.getUniformLocation(prog, 'uH'),
      vao: gl.createVertexArray(),
      fbo: gl.createFramebuffer(),
    };
    return blit3dState;
  }

  // Reads all mip levels (0..N) of a WebGL 2 RGBA8 3D texture directly from GPU
  // so parity replay can feed the exact WebGL mip chain (isolating shader math
  // from ANGLE/D3D11 texStorage3D gl.generateMipmap Z-axis differences).
  function readThreeTexture3DMipChain(renderer, tex3d) {
    const gl = renderer.getContext();
    const img = tex3d.image;
    let w = img.width, h = img.height, d = img.depth || 1;
    const baseData = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    const props = renderer.properties.get(tex3d);
    const glTex = props && props.__webglTexture;
    if (!glTex) {
      return { data: baseData.slice(), mipLevels: [{ width: w, height: h, depth: d }] };
    }
    const b = getBlit3d(gl);
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevViewport = gl.getParameter(gl.VIEWPORT);
    const prevScissorTest = gl.isEnabled(gl.SCISSOR_TEST);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    gl.activeTexture(gl.TEXTURE15);
    const prevTex15 = gl.getParameter(gl.TEXTURE_BINDING_3D);
    gl.bindTexture(gl.TEXTURE_3D, glTex);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.useProgram(b.prog);
    gl.uniform1i(b.uSrc, 15);
    gl.bindVertexArray(b.vao);

    const chunks = [baseData.slice()];
    const mipLevels = [{ width: w, height: h, depth: d }];
    let totalBytes = baseData.byteLength;
    let mip = 0;
    while (w > 1 || h > 1 || d > 1) {
      mip++;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      d = Math.max(1, d >> 1);
      const outW = w;
      const outH = h * d;
      const tmpTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE14);
      gl.bindTexture(gl.TEXTURE_2D, tmpTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, outW, outH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tmpTex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.viewport(0, 0, outW, outH);
      gl.uniform1i(b.uMip, mip);
      gl.uniform1i(b.uH, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const buf = new Uint8Array(outW * outH * 4);
      gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.deleteTexture(tmpTex);
      chunks.push(buf);
      mipLevels.push({ width: w, height: h, depth: d });
      totalBytes += buf.byteLength;
    }

    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_3D, prevTex15);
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

    const merged = new Uint8Array(totalBytes);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
    return { data: merged, mipLevels };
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
    readThreeTexture3DMipChain,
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
    case 'warp-blur': {
      await applySceneState(page, 'orbit');
      return;
    }
    case 'warp-noblur': {
      await applySceneState(page, 'space');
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

  'lite-cloud': async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const pass = nodePipeline.cloudPass;
    if (!pass) throw new Error('nodePipeline.cloudPass not found');
    if (!pass.enabled) throw new Error(`cloudPass is disabled in scene "${scene}"`);

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;

      pass.render = function wrappedCloudRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        done = true;
        pass.render = origRender;

        const RT = readBuffer.constructor;
        const origShadowRender = pass.shadowQuad.render.bind(pass.shadowQuad);
        const origMarchRender = pass.marchQuad.render.bind(pass.marchQuad);
        const origResolveRender = pass.resolveQuad.render.bind(pass.resolveQuad);
        const origCompRender = pass.compositeQuad.render.bind(pass.compositeQuad);

        const snap = {
          shadow: null,
          march: null,
          resolve: null,
          composite: null,
          shared: {},
        };

        const snapshotScalars = (uniforms) => {
          const out = {};
          for (const [k, u] of Object.entries(uniforms)) {
            if (u?.value && u.value.isTexture) continue;
            out[k] = H.serializeUniformValue(u?.value);
          }
          return out;
        };

        // 1. Hook shadowQuad.render
        pass.shadowQuad.render = (ren) => {
          const st = pass.shadowTarget;
          const sw = st.width, sh = st.height;
          const capRT = new RT(sw, sh, { type: 1015, depthBuffer: false });
          ren.setRenderTarget(capRT);
          origShadowRender(ren);
          const shadowOut = H.readThreeTextureFloat(ren, capRT.texture, sw, sh);
          capRT.dispose();

          // Render real shadowTarget (with mipmaps) for downstream march & composite
          ren.setRenderTarget(st);
          origShadowRender(ren);
          const shadowInFloat = H.readThreeTextureFloat(ren, st.texture, sw, sh);
          const shadowInBytes = new Uint8Array(sw * sh * 4);
          for (let i = 0; i < shadowInFloat.length; i++) {
            shadowInBytes[i] = Math.max(0, Math.min(255, Math.round(shadowInFloat[i] * 255)));
          }

          snap.shadow = {
            width: sw,
            height: sh,
            uniforms: snapshotScalars(pass.shadowMaterial.uniforms),
            outFloat: shadowOut,
            inBytes: shadowInBytes,
          };
        };

        // 2. Hook marchQuad.render (3-MRT)
        pass.marchQuad.render = (ren) => {
          const u = pass.marchMaterial.uniforms;
          const mt = pass.target;
          const mw = mt.width, mh = mt.height;
          // Capture shared CPU DataTextures & Atmosphere LUTs
          const noiseTex = u.uNoise.value;
          const cloudTex = u.uCloudTex.value;
          const surfTex = u.uSurfaceTex.value;
          const optTex = u.tOpticalDepth.value;
          const msTex = u.tMultipleScattering.value;
          const depthTex = u.tSceneDepth.value || pass.atmospherePass?.sceneDepthTexture || readBuffer.depthTexture;
          const dw = readBuffer.width, dh = readBuffer.height;

          const noiseMips = H.readThreeTexture3DMipChain(ren, noiseTex);
          snap.shared.noise = {
            data: noiseMips.data,
            mipLevels: noiseMips.mipLevels,
            width: noiseTex.image.width,
            height: noiseTex.image.height,
            depth: noiseTex.image.depth,
            minFilter: noiseTex.minFilter,
            magFilter: noiseTex.magFilter,
            wrapS: noiseTex.wrapS,
            wrapT: noiseTex.wrapT,
            wrapR: noiseTex.wrapR,
            generateMipmaps: Boolean(noiseTex.generateMipmaps),
          };
          const cw = cloudTex.image.width, ch = cloudTex.image.height;
          const sw2 = surfTex.image.width, sh2 = surfTex.image.height;
          const gpuCloud = H.readThreeTextureFloat(ren, cloudTex, cw, ch);
          const gpuSurf = H.readThreeTextureFloat(ren, surfTex, sw2, sh2);
          snap.shared.cloudAtlas = {
            data: gpuCloud,
            width: cw,
            height: ch,
            dataType: 'Float32Array',
            minFilter: cloudTex.minFilter,
            magFilter: cloudTex.magFilter,
            wrapS: cloudTex.wrapS,
            wrapT: cloudTex.wrapT,
          };
          snap.shared.surfaceAtlas = {
            data: gpuSurf,
            width: sw2,
            height: sh2,
            dataType: 'Float32Array',
            minFilter: surfTex.minFilter,
            magFilter: surfTex.magFilter,
            wrapS: surfTex.wrapS,
            wrapT: surfTex.wrapT,
          };
          if (optTex?.image?.data) {
            snap.shared.opticalDepth = {
              data: optTex.image.data.slice(),
              width: optTex.image.width,
              height: optTex.image.height,
              dataType: optTex.image.data.constructor.name,
              minFilter: optTex.minFilter,
              magFilter: optTex.magFilter,
              wrapS: optTex.wrapS,
              wrapT: optTex.wrapT,
            };
          }
          if (msTex) {
            snap.shared.multipleScattering = H.readThreeTextureFloat(ren, msTex, 32, 32);
          }
          const depthRgba = depthTex ? H.readThreeTextureFloat(ren, depthTex, dw, dh) : null;
          const depthR = new Float32Array(dw * dh);
          if (depthRgba) {
            for (let i = 0; i < dw * dh; i++) depthR[i] = depthRgba[i * 4];
          } else {
            depthR.fill(1.0);
          }
          snap.shared.sceneDepth = { data: depthR, width: dw, height: dh };

          ren.setRenderTarget(mt);
          origMarchRender(ren);

          snap.march = {
            width: mw,
            height: mh,
            steps: pass.marchMaterial.defines.MARCH_STEPS,
            uniforms: snapshotScalars(u),
            outColor: H.readThreeTextureFloat(ren, mt.textures[0], mw, mh),
            outAux: H.readThreeTextureFloat(ren, mt.textures[1], mw, mh),
            outShaft: H.readThreeTextureFloat(ren, mt.textures[2], mw, mh),
          };
        };

        // 3. Hook resolveQuad.render
        pass.resolveQuad.render = (ren) => {
          const u = pass.resolveMaterial.uniforms;
          const writeTarget = ren.getRenderTarget();
          const hw = writeTarget.width, hh = writeTarget.height;
          const histTex = u.tHistory.value;
          const histW = Math.round(u.uHistSize.value.x), histH = Math.round(u.uHistSize.value.y);
          const histIn = histTex ? H.readThreeTextureFloat(ren, histTex, histW, histH) : new Float32Array(histW * histH * 4);

          const capRT = new RT(hw, hh, { type: 1015, depthBuffer: false });
          ren.setRenderTarget(capRT);
          origResolveRender(ren);
          const resolveOut = H.readThreeTextureFloat(ren, capRT.texture, hw, hh);
          capRT.dispose();

          // Render real HalfFloat history target for downstream composite
          ren.setRenderTarget(writeTarget);
          origResolveRender(ren);
          const resolvedCloudIn = H.readThreeTextureFloat(ren, writeTarget.texture, hw, hh);

          snap.resolve = {
            width: hw,
            height: hh,
            histWidth: histW,
            histHeight: histH,
            uniforms: snapshotScalars(u),
            historyIn: histIn,
            outFloat: resolveOut,
            resolvedCloudIn,
          };
        };

        // 4. Hook compositeQuad.render
        pass.compositeQuad.render = (ren) => {
          const u = pass.compositeMaterial.uniforms;
          const fw = readBuffer.width, fh = readBuffer.height;
          const baseIn = H.readThreeTextureFloat(ren, readBuffer.texture, fw, fh);

          const capRT = new RT(fw, fh, { type: 1015, depthBuffer: false });
          ren.setRenderTarget(capRT);
          origCompRender(ren);
          const compOut = H.readThreeTextureFloat(ren, capRT.texture, fw, fh);
          capRT.dispose();

          ren.setRenderTarget(pass.renderToScreen ? null : writeBuffer);
          origCompRender(ren);

          snap.composite = {
            width: fw,
            height: fh,
            uniforms: snapshotScalars(u),
            baseIn,
            outFloat: compOut,
          };
        };

        try {
          origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        } finally {
          pass.shadowQuad.render = origShadowRender;
          pass.marchQuad.render = origMarchRender;
          pass.resolveQuad.render = origResolveRender;
          pass.compositeQuad.render = origCompRender;
        }

        (async () => {
          const textures = {};
          const outputs = {};

          const noiseFile = relPrefix + '/in_uNoise.bin';
          await H.uploadBin(uploadBaseUrl, noiseFile, snap.shared.noise.data);
          textures.uNoise = {
            id: 'in_uNoise', file: noiseFile, is3D: true,
            width: snap.shared.noise.width, height: snap.shared.noise.height, depth: snap.shared.noise.depth,
            mipLevels: snap.shared.noise.mipLevels,
            channels: 4, dataType: 'Uint8Array',
            minFilter: snap.shared.noise.minFilter, magFilter: snap.shared.noise.magFilter,
            wrapS: snap.shared.noise.wrapS, wrapT: snap.shared.noise.wrapT, wrapR: snap.shared.noise.wrapR,
            generateMipmaps: snap.shared.noise.generateMipmaps, flipYOnReplay: false,
          };

          const cloudTexFile = relPrefix + '/in_uCloudTex.bin';
          await H.uploadBin(uploadBaseUrl, cloudTexFile, snap.shared.cloudAtlas.data);
          textures.uCloudTex = {
            id: 'in_uCloudTex', file: cloudTexFile, width: snap.shared.cloudAtlas.width, height: snap.shared.cloudAtlas.height,
            depth: 1, channels: 4, dataType: snap.shared.cloudAtlas.dataType,
            minFilter: snap.shared.cloudAtlas.minFilter, magFilter: snap.shared.cloudAtlas.magFilter,
            wrapS: snap.shared.cloudAtlas.wrapS, wrapT: snap.shared.cloudAtlas.wrapT, flipYOnReplay: false,
          };

          const surfTexFile = relPrefix + '/in_uSurfaceTex.bin';
          await H.uploadBin(uploadBaseUrl, surfTexFile, snap.shared.surfaceAtlas.data);
          textures.uSurfaceTex = {
            id: 'in_uSurfaceTex', file: surfTexFile, width: snap.shared.surfaceAtlas.width, height: snap.shared.surfaceAtlas.height,
            depth: 1, channels: 4, dataType: snap.shared.surfaceAtlas.dataType,
            minFilter: snap.shared.surfaceAtlas.minFilter, magFilter: snap.shared.surfaceAtlas.magFilter,
            wrapS: snap.shared.surfaceAtlas.wrapS, wrapT: snap.shared.surfaceAtlas.wrapT, flipYOnReplay: false,
          };

          if (snap.shared.opticalDepth) {
            const optFile = relPrefix + '/in_tOpticalDepth.bin';
            await H.uploadBin(uploadBaseUrl, optFile, snap.shared.opticalDepth.data);
            textures.tOpticalDepth = {
              id: 'in_tOpticalDepth', file: optFile, width: snap.shared.opticalDepth.width, height: snap.shared.opticalDepth.height,
              depth: 1, channels: 4, dataType: snap.shared.opticalDepth.dataType,
              minFilter: snap.shared.opticalDepth.minFilter, magFilter: snap.shared.opticalDepth.magFilter,
              wrapS: snap.shared.opticalDepth.wrapS, wrapT: snap.shared.opticalDepth.wrapT, flipYOnReplay: false,
            };
          }

          if (snap.shared.multipleScattering) {
            const msFile = relPrefix + '/in_tMultipleScattering.bin';
            await H.uploadBin(uploadBaseUrl, msFile, snap.shared.multipleScattering);
            textures.tMultipleScattering = {
              id: 'in_tMultipleScattering', file: msFile, width: 32, height: 32, depth: 1, channels: 4,
              dataType: 'Float32Array', minFilter: 1006, magFilter: 1006, wrapS: 1001, wrapT: 1001, flipYOnReplay: false,
            };
          }

          const depthFile = relPrefix + '/in_tSceneDepth.bin';
          await H.uploadBin(uploadBaseUrl, depthFile, snap.shared.sceneDepth.data);
          textures.tSceneDepth = {
            id: 'in_tSceneDepth', file: depthFile, width: snap.shared.sceneDepth.width, height: snap.shared.sceneDepth.height,
            depth: 1, channels: 1, dataType: 'Float32Array', isDepth: true,
            minFilter: 1003, magFilter: 1003, wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };

          if (snap.shadow) {
            const shOutFile = relPrefix + '/out_shadow.bin';
            const shInFile = relPrefix + '/in_tShadow.bin';
            await H.uploadBin(uploadBaseUrl, shOutFile, snap.shadow.outFloat);
            await H.uploadBin(uploadBaseUrl, shInFile, snap.shadow.inBytes);
            textures.tShadow = {
              id: 'in_tShadow', file: shInFile, width: snap.shadow.width, height: snap.shadow.height,
              depth: 1, channels: 4, dataType: 'Uint8Array',
              minFilter: 1008, magFilter: 1006, wrapS: 1001, wrapT: 1001,
              generateMipmaps: true, flipYOnReplay: false,
            };
            outputs.shadow = {
              file: shOutFile, width: snap.shadow.width, height: snap.shadow.height,
              channels: 4, dataType: 'Float32Array', flipYOnReplay: false,
            };
          }

          const mcFile = relPrefix + '/out_marchColor.bin';
          const maFile = relPrefix + '/out_marchAux.bin';
          const mshtFile = relPrefix + '/out_marchShaft.bin';
          await H.uploadBin(uploadBaseUrl, mcFile, snap.march.outColor);
          await H.uploadBin(uploadBaseUrl, maFile, snap.march.outAux);
          await H.uploadBin(uploadBaseUrl, mshtFile, snap.march.outShaft);
          textures.tCurrent = {
            id: 'in_tCurrent', file: mcFile, width: snap.march.width, height: snap.march.height,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          textures.tCurrentAux = {
            id: 'in_tCurrentAux', file: maFile, width: snap.march.width, height: snap.march.height,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1003, magFilter: 1003,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          textures.tShaft = {
            id: 'in_tShaft', file: mshtFile, width: snap.march.width, height: snap.march.height,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          outputs.marchColor = {
            file: mcFile, width: snap.march.width, height: snap.march.height,
            channels: 4, dataType: 'Float32Array', flipYOnReplay: true,
          };
          outputs.marchAux = {
            file: maFile, width: snap.march.width, height: snap.march.height,
            channels: 4, dataType: 'Float32Array', flipYOnReplay: true,
          };
          outputs.marchShaft = {
            file: mshtFile, width: snap.march.width, height: snap.march.height,
            channels: 4, dataType: 'Float32Array', flipYOnReplay: true,
          };

          const histFile = relPrefix + '/in_tHistory.bin';
          const resOutFile = relPrefix + '/out_resolve.bin';
          const cloudInFile = relPrefix + '/in_tCloud.bin';
          await H.uploadBin(uploadBaseUrl, histFile, snap.resolve.historyIn);
          await H.uploadBin(uploadBaseUrl, resOutFile, snap.resolve.outFloat);
          await H.uploadBin(uploadBaseUrl, cloudInFile, snap.resolve.resolvedCloudIn);
          textures.tHistory = {
            id: 'in_tHistory', file: histFile, width: snap.resolve.histWidth, height: snap.resolve.histHeight,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          textures.tCloud = {
            id: 'in_tCloud', file: cloudInFile, width: snap.resolve.width, height: snap.resolve.height,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          outputs.resolve = {
            file: resOutFile, width: snap.resolve.width, height: snap.resolve.height,
            channels: 4, dataType: 'Float32Array', flipYOnReplay: true,
          };

          const baseFile = relPrefix + '/in_tBase.bin';
          const compOutFile = relPrefix + '/out_composite.bin';
          await H.uploadBin(uploadBaseUrl, baseFile, snap.composite.baseIn);
          await H.uploadBin(uploadBaseUrl, compOutFile, snap.composite.outFloat);
          textures.tBase = {
            id: 'in_tBase', file: baseFile, width: snap.composite.width, height: snap.composite.height,
            depth: 1, channels: 4, dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
            wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
          };
          outputs.composite = {
            file: compOutFile, width: snap.composite.width, height: snap.composite.height,
            channels: 4, dataType: 'Float32Array', flipYOnReplay: true,
          };

          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'lite-cloud',
            scene,
            width: snap.composite.width,
            height: snap.composite.height,
            marchSteps: snap.march.steps,
            subpasses: {
              shadow: snap.shadow ? { width: snap.shadow.width, height: snap.shadow.height, uniforms: snap.shadow.uniforms } : null,
              march: { width: snap.march.width, height: snap.march.height, uniforms: snap.march.uniforms },
              resolve: { width: snap.resolve.width, height: snap.resolve.height, uniforms: snap.resolve.uniforms },
              composite: { width: snap.composite.width, height: snap.composite.height, uniforms: snap.composite.uniforms },
            },
            uniforms: {},
            textures,
            outputs,
          });
          resolveCapture({
            width: snap.composite.width,
            height: snap.composite.height,
            scene,
            marchSteps: snap.march.steps,
            historyWeight: snap.resolve.uniforms.uHistoryWeight?.v,
          });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for cloudPass.render()'));
        }
      }, 15000);
    });
  },

  'black-hole': async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const pass = nodePipeline.blackHolePass;
    if (!pass) throw new Error('nodePipeline.blackHolePass not found');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;
      pass.render = function wrappedBhRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        done = true;
        pass.render = origRender;

        const w = readBuffer.width;
        const h = readBuffer.height;
        const RT = readBuffer.constructor;
        const captureRT = new RT(w, h, { type: 1015, depthBuffer: true, stencilBuffer: false });

        const baseRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);
        const depthTex = (pass.atmospherePass?.sceneDepthTexture
          && pass.atmospherePass.sceneDepthTexture !== writeBuffer?.depthTexture)
          ? pass.atmospherePass.sceneDepthTexture
          : (readBuffer.depthTexture || null);
        const depthRgba = depthTex ? H.readThreeTextureFloat(r, depthTex, w, h) : null;
        const depthR = new Float32Array(w * h);
        if (depthRgba) {
          for (let i = 0; i < w * h; i++) depthR[i] = depthRgba[i * 4];
        } else {
          depthR.fill(1.0);
        }

        const prevRTS = pass.renderToScreen;
        pass.renderToScreen = false;
        try {
          origRender(r, captureRT, readBuffer, deltaTime, maskActive);
        } finally {
          pass.renderToScreen = prevRTS;
        }
        const outRgba = H.readThreeTextureFloat(r, captureRT.texture, w, h);

        const u = pass.uniforms;
        const scalarUniforms = {};
        for (const [k, entry] of Object.entries(u)) {
          if (k === 'tBase' || k === 'tSceneDepth') continue;
          scalarUniforms[k] = H.serializeUniformValue(entry?.value);
        }
        const inTex = readBuffer.texture;

        origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        captureRT.dispose();

        (async () => {
          const baseFile = relPrefix + '/in_tBase.bin';
          const depthFile = relPrefix + '/in_tSceneDepth.bin';
          const outFile = relPrefix + '/out_color.bin';
          await H.uploadBin(uploadBaseUrl, baseFile, baseRgba);
          await H.uploadBin(uploadBaseUrl, depthFile, depthR);
          await H.uploadBin(uploadBaseUrl, outFile, outRgba);

          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'black-hole',
            scene,
            width: w,
            height: h,
            uniforms: scalarUniforms,
            textures: {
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
            },
            outputs: {
              color: {
                file: outFile, width: w, height: h, channels: 4,
                dataType: 'Float32Array', flipYOnReplay: true,
              },
            },
          });
          resolveCapture({ width: w, height: h, scene, enabled: pass.enabled });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for blackHolePass.render()'));
        }
      }, 15000);
    });
  },

  'portal-composite': async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const pass = nodePipeline.portalComposite;
    if (!pass) throw new Error('nodePipeline.portalComposite not found');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;
      pass.render = function wrappedPortalRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        if (!pass.enabled || (pass.uniforms.uOpen?.value?.x ?? 0) <= 0.001) {
          return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        }
        done = true;
        pass.render = origRender;

        const w = readBuffer.width;
        const h = readBuffer.height;
        const RT = readBuffer.constructor;
        const captureRT = new RT(w, h, { type: 1015, depthBuffer: true, stencilBuffer: false });

        const u = pass.uniforms;
        const portalTex = u.tPortal.value;
        const pw = portalTex?.image?.width || w;
        const ph = portalTex?.image?.height || h;

        const baseRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);
        const depthTex = readBuffer.depthTexture || null;
        const depthRgba = depthTex ? H.readThreeTextureFloat(r, depthTex, w, h) : null;
        const depthR = new Float32Array(w * h);
        if (depthRgba) {
          for (let i = 0; i < w * h; i++) depthR[i] = depthRgba[i * 4];
        } else {
          depthR.fill(1.0);
        }
        const portalRgba = portalTex ? H.readThreeTextureFloat(r, portalTex, pw, ph) : new Float32Array(pw * ph * 4);

        // Save mutable uniforms in case scene tests plane-cleft or sphere-mouth branches.
        const saved = {
          uShape: u.uShape.value,
          uRadius: u.uRadius.value,
          uOpenX: u.uOpen.value.x,
          uOpenY: u.uOpen.value.y,
          uCleft: u.uCleft.value,
          uTension: u.uTension.value,
          uLensing: u.uLensing.value,
          uFlash: u.uFlash.value,
        };
        if (scene === 'plane-cleft') {
          u.uShape.value = 0;
          u.uOpen.value.set(0.95, 0.32);
          u.uCleft.value = 0.85;
          u.uTension.value = 0.72;
          u.uFlash.value = 0.40;
        } else if (scene === 'sphere-mouth') {
          u.uShape.value = 1;
          u.uRadius.value = Math.max(u.uHalf.value.y * 0.9, 1.0);
          u.uOpen.value.set(1.0, 0.92);
          u.uCleft.value = 0.0;
          u.uTension.value = 0.35;
          u.uLensing.value = 0.35;
          u.uFlash.value = 0.25;
        }

        const prevRTS = pass.renderToScreen;
        pass.renderToScreen = false;
        try {
          origRender(r, captureRT, readBuffer, deltaTime, maskActive);
        } finally {
          pass.renderToScreen = prevRTS;
        }
        const outRgba = H.readThreeTextureFloat(r, captureRT.texture, w, h);

        const scalarUniforms = {};
        for (const [k, entry] of Object.entries(u)) {
          if (k === 'tBase' || k === 'tSceneDepth' || k === 'tPortal') continue;
          scalarUniforms[k] = H.serializeUniformValue(entry?.value);
        }
        const inTex = readBuffer.texture;

        // Restore live uniforms before running normal frame render.
        u.uShape.value = saved.uShape;
        u.uRadius.value = saved.uRadius;
        u.uOpen.value.set(saved.uOpenX, saved.uOpenY);
        u.uCleft.value = saved.uCleft;
        u.uTension.value = saved.uTension;
        u.uLensing.value = saved.uLensing;
        u.uFlash.value = saved.uFlash;

        origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        captureRT.dispose();

        (async () => {
          const baseFile = relPrefix + '/in_tBase.bin';
          const depthFile = relPrefix + '/in_tSceneDepth.bin';
          const portalFile = relPrefix + '/in_tPortal.bin';
          const outFile = relPrefix + '/out_color.bin';
          await H.uploadBin(uploadBaseUrl, baseFile, baseRgba);
          await H.uploadBin(uploadBaseUrl, depthFile, depthR);
          await H.uploadBin(uploadBaseUrl, portalFile, portalRgba);
          await H.uploadBin(uploadBaseUrl, outFile, outRgba);

          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'portal-composite',
            scene,
            width: w,
            height: h,
            uniforms: scalarUniforms,
            textures: {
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
              tPortal: {
                id: 'in_tPortal', file: portalFile, width: pw, height: ph, depth: 1, channels: 4,
                dataType: 'Float32Array',
                minFilter: portalTex?.minFilter ?? 1006,
                magFilter: portalTex?.magFilter ?? 1006,
                wrapS: portalTex?.wrapS ?? 1001,
                wrapT: portalTex?.wrapT ?? 1001,
                flipYOnReplay: true,
              },
            },
            outputs: {
              color: {
                file: outFile, width: w, height: h, channels: 4,
                dataType: 'Float32Array', flipYOnReplay: true,
              },
            },
          });
          resolveCapture({ width: w, height: h, scene, shape: scalarUniforms.uShape?.v });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for portalComposite.render()'));
        }
      }, 20000);
    });
  },

  transit: async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const warpPass = nodePipeline.warp;
    const hookPass = nodePipeline.bloom || nodePipeline.grade;
    if (!warpPass) throw new Error('nodePipeline.warp not found');
    if (!hookPass) throw new Error('nodePipeline.bloom/grade not found for transit capture');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = hookPass.render.bind(hookPass);
      let done = false;
      hookPass.render = function wrappedForTransit(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        done = true;
        hookPass.render = origRender;

        const w = readBuffer.width;
        const h = readBuffer.height;
        const RT = readBuffer.constructor;
        const captureRT = new RT(w, h, { type: 1015, depthBuffer: false, stencilBuffer: false });

        const inputRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);

        // Configure off-center transit profiles covering both radial-blur and non-blur branches.
        const u = warpPass.uniforms;
        const saved = {};
        for (const [k, entry] of Object.entries(u)) {
          const v = entry?.value;
          saved[k] = (v && typeof v.clone === 'function') ? v.clone() : v;
        }
        u.uTime.value = 12.345;
        u.uAspect.value = w / h;
        u.uTanHalfFov.value = Math.tan(Math.PI / 6);
        u.uColorA.value.setRGB(1.0, 0.92, 0.82);
        u.uColorB.value.setRGB(0.75, 0.85, 1.0);
        if (scene === 'warp-noblur') {
          u.uCenter.value.set(0.62, 0.33);
          u.uBlur.value = 0.0;
          u.uFold.value = 0.55;
          u.uShockR.value = 0.42;
          u.uShockAmp.value = 0.90;
          u.uFlash.value = 0.35;
          u.uColorMix.value = 0.25;
        } else {
          u.uCenter.value.set(0.37, 0.64);
          u.uBlur.value = 0.78;
          u.uFold.value = 0.65;
          u.uShockR.value = 0.34;
          u.uShockAmp.value = 0.85;
          u.uFlash.value = 0.42;
          u.uColorMix.value = 0.65;
        }

        const prevRTS = warpPass.renderToScreen;
        warpPass.renderToScreen = false;
        try {
          warpPass.render(r, captureRT, readBuffer, deltaTime, maskActive);
        } finally {
          warpPass.renderToScreen = prevRTS;
        }
        const outRgba = H.readThreeTextureFloat(r, captureRT.texture, w, h);

        const scalarUniforms = {};
        for (const [k, entry] of Object.entries(u)) {
          if (k === 'tDiffuse') continue;
          scalarUniforms[k] = H.serializeUniformValue(entry?.value);
        }
        const inTex = readBuffer.texture;

        // Restore warp uniforms before running normal frame pass.
        for (const [k, v] of Object.entries(saved)) {
          if (u[k]) u[k].value = v;
        }
        captureRT.dispose();
        origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);

        (async () => {
          const inFile = relPrefix + '/in_tDiffuse.bin';
          const outFile = relPrefix + '/out_color.bin';
          await H.uploadBin(uploadBaseUrl, inFile, inputRgba);
          await H.uploadBin(uploadBaseUrl, outFile, outRgba);

          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'transit',
            scene,
            width: w,
            height: h,
            uniforms: scalarUniforms,
            textures: {
              tDiffuse: {
                id: 'in_tDiffuse', file: inFile, width: w, height: h, depth: 1, channels: 4,
                dataType: 'Float32Array', minFilter: inTex.minFilter, magFilter: inTex.magFilter,
                wrapS: inTex.wrapS, wrapT: inTex.wrapT, flipYOnReplay: true,
              },
            },
            outputs: {
              color: {
                file: outFile, width: w, height: h, channels: 4,
                dataType: 'Float32Array', flipYOnReplay: true,
              },
            },
          });
          resolveCapture({ width: w, height: h, scene });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          hookPass.render = origRender;
          rejectCapture(new Error('Timed out waiting for hookPass.render() for transit'));
        }
      }, 15000);
    });
  },

  gtao: async ({ uploadBaseUrl, relPrefix, scene }) => {
    const H = window.__PARITY_CAPTURE__;
    const { nodePipeline } = window.NMS._internals;
    const pass = nodePipeline.gtaoPass;
    if (!pass) throw new Error('nodePipeline.gtaoPass not found');

    return await new Promise((resolveCapture, rejectCapture) => {
      const origRender = pass.render.bind(pass);
      let done = false;
      pass.render = function wrappedGtaoRender(r, writeBuffer, readBuffer, deltaTime, maskActive) {
        if (done) return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        if (!pass.enabled || !readBuffer?.depthTexture) {
          return origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        }
        done = true;
        pass.render = origRender;

        const w = readBuffer.width;
        const h = readBuffer.height;
        const RT = readBuffer.constructor;

        const baseRgba = H.readThreeTextureFloat(r, readBuffer.texture, w, h);
        const depthRgba = H.readThreeTextureFloat(r, readBuffer.depthTexture, w, h);
        const depthR = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) depthR[i] = depthRgba[i * 4];

        const origAoQuadRender = pass.aoQuad.render.bind(pass.aoQuad);
        const origBlurQuadRender = pass.blurQuad.render.bind(pass.blurQuad);
        const origCompQuadRender = pass.compositeQuad.render.bind(pass.compositeQuad);

        const snap = {};
        let blurIdx = 0;

        pass.aoQuad.render = function wrappedAoQuad(rr) {
          const curTarget = rr.getRenderTarget();
          const hw = curTarget.width;
          const hh = curTarget.height;
          const floatRT = new RT(hw, hh, { type: 1015, depthBuffer: false, stencilBuffer: false });
          rr.setRenderTarget(floatRT);
          origAoQuadRender(rr);
          const outRgba = H.readThreeTextureFloat(rr, floatRT.texture, hw, hh);
          floatRT.dispose();

          rr.setRenderTarget(curTarget);
          origAoQuadRender(rr);
          const hfRgba = H.readThreeTextureFloat(rr, curTarget.texture, hw, hh);

          const uniforms = {};
          for (const [k, entry] of Object.entries(pass.aoMaterial.uniforms)) {
            if (k === 'tDepth') continue;
            uniforms[k] = H.serializeUniformValue(entry?.value);
          }
          snap.rawAo = { width: hw, height: hh, uniforms, outRgba, hfRgba };
        };

        pass.blurQuad.render = function wrappedBlurQuad(rr) {
          const curTarget = rr.getRenderTarget();
          const hw = curTarget.width;
          const hh = curTarget.height;
          const floatRT = new RT(hw, hh, { type: 1015, depthBuffer: false, stencilBuffer: false });
          rr.setRenderTarget(floatRT);
          origBlurQuadRender(rr);
          const outRgba = H.readThreeTextureFloat(rr, floatRT.texture, hw, hh);
          floatRT.dispose();

          rr.setRenderTarget(curTarget);
          origBlurQuadRender(rr);
          const hfRgba = H.readThreeTextureFloat(rr, curTarget.texture, hw, hh);

          const uniforms = {
            uStep: H.serializeUniformValue(pass.blurMaterial.uniforms.uStep?.value),
          };
          const key = blurIdx === 0 ? 'blurH' : 'blurV';
          blurIdx++;
          snap[key] = { width: hw, height: hh, uniforms, outRgba, hfRgba };
        };

        pass.compositeQuad.render = function wrappedCompQuad(rr) {
          const curTarget = rr.getRenderTarget();
          const floatRT = new RT(w, h, { type: 1015, depthBuffer: true, stencilBuffer: false });
          rr.setRenderTarget(floatRT);
          origCompQuadRender(rr);
          const outRgba = H.readThreeTextureFloat(rr, floatRT.texture, w, h);
          floatRT.dispose();

          rr.setRenderTarget(curTarget);
          origCompQuadRender(rr);

          const uniforms = {};
          for (const [k, entry] of Object.entries(pass.compositeMaterial.uniforms)) {
            if (k === 'tBase' || k === 'tSceneDepth' || k === 'tAo') continue;
            uniforms[k] = H.serializeUniformValue(entry?.value);
          }
          snap.composite = { width: w, height: h, uniforms, outRgba };
        };

        try {
          origRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
        } finally {
          pass.aoQuad.render = origAoQuadRender;
          pass.blurQuad.render = origBlurQuadRender;
          pass.compositeQuad.render = origCompQuadRender;
        }

        const inTex = readBuffer.texture;
        (async () => {
          const baseFile = relPrefix + '/in_tBase.bin';
          const depthFile = relPrefix + '/in_tSceneDepth.bin';
          const rawInFile = relPrefix + '/in_rawAoHf.bin';
          const blurHInFile = relPrefix + '/in_blurHHf.bin';
          const blurVInFile = relPrefix + '/in_tAo.bin';
          const outRawFile = relPrefix + '/out_rawAo.bin';
          const outBlurHFile = relPrefix + '/out_blurH.bin';
          const outBlurVFile = relPrefix + '/out_blurV.bin';
          const outCompFile = relPrefix + '/out_composite.bin';

          await H.uploadBin(uploadBaseUrl, baseFile, baseRgba);
          await H.uploadBin(uploadBaseUrl, depthFile, depthR);
          await H.uploadBin(uploadBaseUrl, rawInFile, snap.rawAo.hfRgba);
          await H.uploadBin(uploadBaseUrl, blurHInFile, snap.blurH.hfRgba);
          await H.uploadBin(uploadBaseUrl, blurVInFile, snap.blurV.hfRgba);
          await H.uploadBin(uploadBaseUrl, outRawFile, snap.rawAo.outRgba);
          await H.uploadBin(uploadBaseUrl, outBlurHFile, snap.blurH.outRgba);
          await H.uploadBin(uploadBaseUrl, outBlurVFile, snap.blurV.outRgba);
          await H.uploadBin(uploadBaseUrl, outCompFile, snap.composite.outRgba);

          const hw = snap.rawAo.width;
          const hh = snap.rawAo.height;
          await H.uploadJson(uploadBaseUrl, relPrefix + '/manifest.json', {
            pass: 'gtao',
            scene,
            width: w,
            height: h,
            uniforms: {},
            subpasses: {
              rawAo: { width: hw, height: hh, uniforms: snap.rawAo.uniforms },
              blurH: { width: hw, height: hh, uniforms: snap.blurH.uniforms },
              blurV: { width: hw, height: hh, uniforms: snap.blurV.uniforms },
              composite: { width: w, height: h, uniforms: snap.composite.uniforms },
            },
            textures: {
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
              tRawAoHf: {
                id: 'in_rawAoHf', file: rawInFile, width: hw, height: hh, depth: 1, channels: 4,
                dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
                wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
              },
              tBlurHHf: {
                id: 'in_blurHHf', file: blurHInFile, width: hw, height: hh, depth: 1, channels: 4,
                dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
                wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
              },
              tAo: {
                id: 'in_tAo', file: blurVInFile, width: hw, height: hh, depth: 1, channels: 4,
                dataType: 'Float32Array', minFilter: 1006, magFilter: 1006,
                wrapS: 1001, wrapT: 1001, flipYOnReplay: true,
              },
            },
            outputs: {
              rawAo: { file: outRawFile, width: hw, height: hh, channels: 4, dataType: 'Float32Array', flipYOnReplay: true },
              blurH: { file: outBlurHFile, width: hw, height: hh, channels: 4, dataType: 'Float32Array', flipYOnReplay: true },
              blurV: { file: outBlurVFile, width: hw, height: hh, channels: 4, dataType: 'Float32Array', flipYOnReplay: true },
              composite: { file: outCompFile, width: w, height: h, channels: 4, dataType: 'Float32Array', flipYOnReplay: true },
            },
          });
          resolveCapture({ width: w, height: h, halfWidth: hw, halfHeight: hh, scene });
        })().catch(rejectCapture);
      };

      setTimeout(() => {
        if (!done) {
          pass.render = origRender;
          rejectCapture(new Error('Timed out waiting for gtaoPass.render()'));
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
