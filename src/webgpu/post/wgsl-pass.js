import * as THREE from 'three';

const SCALAR_TYPES = {
  f32: { align: 4, size: 4, view: 'f32', components: 1 },
  i32: { align: 4, size: 4, view: 'i32', components: 1 },
  u32: { align: 4, size: 4, view: 'u32', components: 1 },
};

const FIXED_TYPES = {
  ...SCALAR_TYPES,
  vec2f: { align: 8, size: 8, view: 'f32', components: 2 },
  'vec2<f32>': { align: 8, size: 8, view: 'f32', components: 2 },
  vec2i: { align: 8, size: 8, view: 'i32', components: 2 },
  'vec2<i32>': { align: 8, size: 8, view: 'i32', components: 2 },
  vec2u: { align: 8, size: 8, view: 'u32', components: 2 },
  'vec2<u32>': { align: 8, size: 8, view: 'u32', components: 2 },
  vec3f: { align: 16, size: 12, view: 'f32', components: 3 },
  'vec3<f32>': { align: 16, size: 12, view: 'f32', components: 3 },
  vec3i: { align: 16, size: 12, view: 'i32', components: 3 },
  'vec3<i32>': { align: 16, size: 12, view: 'i32', components: 3 },
  vec3u: { align: 16, size: 12, view: 'u32', components: 3 },
  'vec3<u32>': { align: 16, size: 12, view: 'u32', components: 3 },
  vec4f: { align: 16, size: 16, view: 'f32', components: 4 },
  'vec4<f32>': { align: 16, size: 16, view: 'f32', components: 4 },
  vec4i: { align: 16, size: 16, view: 'i32', components: 4 },
  'vec4<i32>': { align: 16, size: 16, view: 'i32', components: 4 },
  vec4u: { align: 16, size: 16, view: 'u32', components: 4 },
  'vec4<u32>': { align: 16, size: 16, view: 'u32', components: 4 },
  mat2x2f: { align: 8, size: 16, view: 'f32', components: 4, matrix: '2x2' },
  'mat2x2<f32>': { align: 8, size: 16, view: 'f32', components: 4, matrix: '2x2' },
  mat3x3f: { align: 16, size: 48, view: 'f32', components: 9, matrix: '3x3' },
  'mat3x3<f32>': { align: 16, size: 48, view: 'f32', components: 9, matrix: '3x3' },
  mat4x4f: { align: 16, size: 64, view: 'f32', components: 16, matrix: '4x4' },
  'mat4x4<f32>': { align: 16, size: 64, view: 'f32', components: 16, matrix: '4x4' },
};

function roundUp(align, value) {
  return Math.ceil(value / align) * align;
}

function parseFieldType(rawType) {
  const type = rawType.replace(/\s+/g, '');
  if (FIXED_TYPES[type]) {
    return { ...FIXED_TYPES[type], type, isArray: false, count: 1, stride: FIXED_TYPES[type].size };
  }
  const arrayMatch = /^array<(.+),(\d+)>$/.exec(type);
  if (arrayMatch) {
    const elemRaw = arrayMatch[1];
    const count = Number(arrayMatch[2]);
    if (!Number.isInteger(count) || count <= 0) {
      throw new Error(`Invalid WGSL array length in type "${rawType}"`);
    }
    const elem = FIXED_TYPES[elemRaw];
    if (!elem) {
      throw new Error(`Unsupported WGSL array element type "${elemRaw}" in "${rawType}"`);
    }
    const stride = roundUp(elem.align, elem.size);
    if (stride % 16 !== 0) {
      throw new Error(
        `WGSL uniform array "${rawType}" has element stride ${stride} bytes (must be a multiple of 16; use array<vec4f, N>)`,
      );
    }
    const align = Math.max(16, elem.align);
    return {
      type,
      elemType: elemRaw,
      view: elem.view,
      components: elem.components,
      matrix: elem.matrix || null,
      isArray: true,
      count,
      align,
      stride,
      size: stride * count,
    };
  }
  throw new Error(`Unsupported WGSL uniform type "${rawType}"`);
}

/**
 * Compute byte offsets and total size for a WGSL `var<uniform>` struct.
 * @param {Array<[string, string]>} layout Ordered `[name, wgslType]` pairs.
 */
export function computeUniformLayout(layout = []) {
  const fields = [];
  let cursor = 0;
  let structAlign = 4;
  for (const entry of layout) {
    const [name, rawType] = entry;
    const spec = parseFieldType(rawType);
    const offset = roundUp(spec.align, cursor);
    fields.push({ name, ...spec, offset });
    cursor = offset + spec.size;
    if (spec.align > structAlign) structAlign = spec.align;
  }
  const structSize = fields.length ? roundUp(structAlign, cursor) : 0;
  // Round uniform buffer allocation up to 16 bytes for WebGPU binding safety.
  const byteSize = structSize ? roundUp(16, structSize) : 0;
  return { fields, structAlign, structSize, byteSize };
}

function writeElement(views, field, byteOffset, value) {
  const baseIndex = byteOffset >> 2;
  const arr = views[field.view];
  if (value == null) return;

  if (field.matrix === '3x3') {
    const e = value.elements || value;
    arr[baseIndex + 0] = e[0] ?? 0;
    arr[baseIndex + 1] = e[1] ?? 0;
    arr[baseIndex + 2] = e[2] ?? 0;
    arr[baseIndex + 3] = 0;
    arr[baseIndex + 4] = e[3] ?? 0;
    arr[baseIndex + 5] = e[4] ?? 0;
    arr[baseIndex + 6] = e[5] ?? 0;
    arr[baseIndex + 7] = 0;
    arr[baseIndex + 8] = e[6] ?? 0;
    arr[baseIndex + 9] = e[7] ?? 0;
    arr[baseIndex + 10] = e[8] ?? 0;
    arr[baseIndex + 11] = 0;
    return;
  }
  if (field.matrix === '4x4') {
    const e = value.elements || value;
    for (let i = 0; i < 16; i++) arr[baseIndex + i] = e[i] ?? 0;
    return;
  }
  if (field.matrix === '2x2') {
    const e = value.elements || value;
    for (let i = 0; i < 4; i++) arr[baseIndex + i] = e[i] ?? 0;
    return;
  }

  if (field.components === 1) {
    arr[baseIndex] = typeof value === 'boolean' ? (value ? 1 : 0) : Number(value);
    return;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    arr[baseIndex] = typeof value === 'boolean' ? (value ? 1 : 0) : value;
    return;
  }

  if (typeof value.x === 'number') {
    arr[baseIndex] = value.x;
    arr[baseIndex + 1] = value.y ?? 0;
    if (field.components >= 3) arr[baseIndex + 2] = value.z ?? 0;
    if (field.components >= 4) arr[baseIndex + 3] = value.w ?? 0;
    return;
  }

  if (typeof value.r === 'number') {
    arr[baseIndex] = value.r;
    arr[baseIndex + 1] = value.g ?? 0;
    if (field.components >= 3) arr[baseIndex + 2] = value.b ?? 0;
    if (field.components >= 4) arr[baseIndex + 3] = value.a ?? 1;
    return;
  }

  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    const n = Math.min(field.components, value.length);
    for (let i = 0; i < n; i++) arr[baseIndex + i] = value[i] ?? 0;
  }
}

function createViews(buffer) {
  return {
    buffer,
    bytes: new Uint8Array(buffer),
    f32: new Float32Array(buffer),
    i32: new Int32Array(buffer),
    u32: new Uint32Array(buffer),
  };
}

export function sameWords(previous, current) {
  if (!previous || previous.length !== current.length) return false;
  for (let i = 0; i < current.length; i++) if (previous[i] !== current[i]) return false;
  return true;
}

/**
 * Pack Three.js `{ name: { value } }` uniforms into an ArrayBuffer matching a
 * compiled WGSL uniform layout.
 */
export function packUniforms(compiledLayout, uniforms = {}, targetViews = null) {
  const views = targetViews || createViews(new ArrayBuffer(compiledLayout.byteSize));
  views.bytes.fill(0);

  for (const field of compiledLayout.fields) {
    const entry = uniforms[field.name];
    if (!entry) continue;
    const value = entry.value;
    if (value == null) continue;

    if (!field.isArray) {
      // Keep the common Three float writes monomorphic. The general
      // writer also accepts integer arrays, padded matrices and POJOs.
      const offset = field.offset >> 2;
      if (field.view === 'f32' && field.components === 1 && typeof value === 'number') {
        views.f32[offset] = value;
      } else if (field.matrix === '4x4' && value.isMatrix4 && value.elements?.length === 16) {
        views.f32.set(value.elements, offset);
      } else if (field.view === 'f32' && field.components === 3 && value.isVector3) {
        views.f32[offset] = value.x;
        views.f32[offset + 1] = value.y;
        views.f32[offset + 2] = value.z;
      } else if (field.view === 'f32' && field.components === 3 && value.isColor) {
        views.f32[offset] = value.r;
        views.f32[offset + 1] = value.g;
        views.f32[offset + 2] = value.b;
      } else if (field.view === 'f32' && !field.matrix && field.components === 4 && value.isVector4) {
        views.f32[offset] = value.x;
        views.f32[offset + 1] = value.y;
        views.f32[offset + 2] = value.z;
        views.f32[offset + 3] = value.w;
      } else {
        writeElement(views, field, field.offset, value);
      }
      continue;
    }

    const len = value.length ?? 0;
    if (len === 0) continue;

    const first = value[0];
    // Vegetation shares the same vec4 arrays across many materials and
    // shadow draws. Copy them without dispatching the generic matrix,
    // colour and vector writer for every element. Read live values on
    // every draw: footsteps and disturbance data mutate in place.
    if (field.components === 4 && field.view === 'f32' && !field.matrix) {
      const base = field.offset >> 2;
      if (value instanceof Float32Array && len === field.count * 4) {
        views.f32.set(value, base);
        continue;
      }
      if (first?.isVector4) {
        const n = Math.min(len, field.count), out = views.f32;
        for (let i = 0; i < n; i++) {
          const v = value[i], at = base + 4 * i;
          if (!v?.isVector4) {
            writeElement(views, field, at * 4, v);
            continue;
          }
          out[at] = v.x;
          out[at + 1] = v.y;
          out[at + 2] = v.z;
          out[at + 3] = v.w;
        }
        continue;
      }
    }
    const isScalarList = typeof first === 'number' || typeof first === 'boolean';

    if (isScalarList) {
      const comps = field.components;
      // Flat packed numeric array (e.g. Float32Array(4 * N) for array<vec4f, N>
      // or Float32Array(9 * N) for array<mat3x3f, N>) when length exceeds count
      // and matches component stride; otherwise 1 scalar per 16-byte vec4 slot.
      if (len > field.count || (comps > 1 && len === field.count * comps)) {
        const arr = views[field.view];
        const elems = Math.min(field.count, Math.ceil(len / comps));
        for (let i = 0; i < elems; i++) {
          const byteOff = field.offset + i * field.stride;
          if (field.matrix === '3x3') {
            const bi = byteOff >> 2;
            const s = i * 9;
            arr[bi + 0] = value[s + 0] ?? 0;
            arr[bi + 1] = value[s + 1] ?? 0;
            arr[bi + 2] = value[s + 2] ?? 0;
            arr[bi + 4] = value[s + 3] ?? 0;
            arr[bi + 5] = value[s + 4] ?? 0;
            arr[bi + 6] = value[s + 5] ?? 0;
            arr[bi + 8] = value[s + 6] ?? 0;
            arr[bi + 9] = value[s + 7] ?? 0;
            arr[bi + 10] = value[s + 8] ?? 0;
          } else {
            const bi = byteOff >> 2;
            const s = i * comps;
            for (let c = 0; c < comps; c++) {
              arr[bi + c] = value[s + c] ?? 0;
            }
          }
        }
      } else {
        const elems = Math.min(field.count, len);
        const arr = views[field.view];
        for (let i = 0; i < elems; i++) {
          const bi = (field.offset + i * field.stride) >> 2;
          const v = value[i];
          arr[bi] = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
        }
      }
      continue;
    }

    const elems = Math.min(field.count, len);
    for (let i = 0; i < elems; i++) {
      writeElement(views, field, field.offset + i * field.stride, value[i]);
    }
  }

  return views.buffer;
}

// ---------------------------------------------------------------- box mipmaps

function isMipmapFilter(filter) {
  return (
    filter === THREE.NearestMipmapNearestFilter ||
    filter === THREE.NearestMipmapLinearFilter ||
    filter === THREE.LinearMipmapNearestFilter ||
    filter === THREE.LinearMipmapLinearFilter
  );
}

function decodeValue(src, index, type) {
  if (type === THREE.HalfFloatType) return THREE.DataUtils.fromHalfFloat(src[index]);
  return src[index];
}

function encodeValue(val, type) {
  // Round-half-down matches ANGLE/D3D11 gl.generateMipmap UNORM8 quantization
  // (~18x lower error across 3D mip chains than round-half-up).
  if (type === THREE.UnsignedByteType) return Math.max(0, Math.min(255, Math.ceil(val - 0.5)));
  if (type === THREE.HalfFloatType) return THREE.DataUtils.toHalfFloat(val);
  return val;
}

function allocTypedArray(type, length) {
  if (type === THREE.FloatType) return new Float32Array(length);
  if (type === THREE.HalfFloatType) return new Uint16Array(length);
  return new Uint8Array(length);
}

// OpenGL ES 3.0 box filter taps along one axis:
// - size 1 -> 1: single tap [0, 1]
// - even 2m -> m: exact 2-tap [2i, 0.5], [2i+1, 0.5]
// - odd 2m+1 -> m: polyphase 3-tap with weights (m-i)/(2m+1), m/(2m+1), (i+1)/(2m+1)
function axisTaps(srcSize, dstIndex) {
  if (srcSize === 1) return [[0, 1]];
  if ((srcSize & 1) === 0) {
    const i0 = dstIndex * 2;
    return [[i0, 0.5], [i0 + 1, 0.5]];
  }
  const m = srcSize >> 1;
  const i0 = dstIndex * 2;
  const inv = 1 / srcSize;
  return [
    [i0, (m - dstIndex) * inv],
    [i0 + 1, m * inv],
    [i0 + 2, (dstIndex + 1) * inv],
  ];
}

/**
 * Generate full box-filtered 2D mip chain matching OpenGL `gl.generateMipmap`.
 */
export function generateBoxMipmaps2D(data, width, height, channels = 4, type = THREE.UnsignedByteType) {
  const levels = [{ data, width, height, depth: 1 }];
  let prev = data;
  let w = width;
  let h = height;
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const next = allocTypedArray(type, nw * nh * channels);
    for (let y = 0; y < nh; y++) {
      const yt = axisTaps(h, y);
      for (let x = 0; x < nw; x++) {
        const xt = axisTaps(w, x);
        const dstBase = (y * nw + x) * channels;
        for (let c = 0; c < channels; c++) {
          let sum = 0;
          for (let ty = 0; ty < yt.length; ty++) {
            const sy = yt[ty][0];
            const wy = yt[ty][1];
            for (let tx = 0; tx < xt.length; tx++) {
              const sx = xt[tx][0];
              const weight = wy * xt[tx][1];
              sum += decodeValue(prev, (sy * w + sx) * channels + c, type) * weight;
            }
          }
          next[dstBase + c] = encodeValue(sum, type);
        }
      }
    }
    levels.push({ data: next, width: nw, height: nh, depth: 1 });
    prev = next;
    w = nw;
    h = nh;
  }
  return levels;
}

/**
 * Generate full box-filtered 3D mip chain matching OpenGL `gl.generateMipmap`.
 */
export function generateBoxMipmaps3D(data, width, height, depth, channels = 4, type = THREE.UnsignedByteType) {
  const levels = [{ data, width, height, depth }];
  let prev = data;
  let w = width;
  let h = height;
  let d = depth;
  while (w > 1 || h > 1 || d > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const nd = Math.max(1, d >> 1);
    const next = allocTypedArray(type, nw * nh * nd * channels);
    const slice = w * h;
    for (let z = 0; z < nd; z++) {
      const zt = axisTaps(d, z);
      for (let y = 0; y < nh; y++) {
        const yt = axisTaps(h, y);
        for (let x = 0; x < nw; x++) {
          const xt = axisTaps(w, x);
          const dstBase = ((z * nh + y) * nw + x) * channels;
          for (let c = 0; c < channels; c++) {
            let sum = 0;
            for (let tz = 0; tz < zt.length; tz++) {
              const sz = zt[tz][0] * slice;
              const wz = zt[tz][1];
              for (let ty = 0; ty < yt.length; ty++) {
                const sy = sz + yt[ty][0] * w;
                const wzy = wz * yt[ty][1];
                for (let tx = 0; tx < xt.length; tx++) {
                  const sx = sy + xt[tx][0];
                  sum += decodeValue(prev, sx * channels + c, type) * (wzy * xt[tx][1]);
                }
              }
            }
            next[dstBase + c] = encodeValue(sum, type);
          }
        }
      }
    }
    levels.push({ data: next, width: nw, height: nh, depth: nd });
    prev = next;
    w = nw;
    h = nh;
    d = nd;
  }
  return levels;
}

// ---------------------------------------------------------------- WebGPU helpers

function mapWrapMode(wrap) {
  if (wrap === THREE.RepeatWrapping) return 'repeat';
  if (wrap === THREE.MirroredRepeatWrapping) return 'mirror-repeat';
  return 'clamp-to-edge';
}

function mapMagFilter(filter) {
  return filter === THREE.NearestFilter ? 'nearest' : 'linear';
}

function mapMinFilter(filter) {
  switch (filter) {
    case THREE.NearestFilter:
    case THREE.NearestMipmapNearestFilter:
      return { minFilter: 'nearest', mipmapFilter: 'nearest' };
    case THREE.NearestMipmapLinearFilter:
      return { minFilter: 'nearest', mipmapFilter: 'linear' };
    case THREE.LinearFilter:
    case THREE.LinearMipmapNearestFilter:
      return { minFilter: 'linear', mipmapFilter: 'nearest' };
    case THREE.LinearMipmapLinearFilter:
    default:
      return { minFilter: 'linear', mipmapFilter: 'linear' };
  }
}

function resolveDataTextureFormat(tex) {
  const fmt = tex.format ?? THREE.RGBAFormat;
  const type = tex.type ?? THREE.UnsignedByteType;
  if (fmt === THREE.RedFormat) {
    if (type === THREE.FloatType) return { gpuFormat: 'r32float', channels: 1, bytesPerTexel: 4, type };
    if (type === THREE.HalfFloatType) return { gpuFormat: 'r16float', channels: 1, bytesPerTexel: 2, type };
    return { gpuFormat: 'r8unorm', channels: 1, bytesPerTexel: 1, type };
  }
  if (fmt === THREE.RGFormat) {
    if (type === THREE.FloatType) return { gpuFormat: 'rg32float', channels: 2, bytesPerTexel: 8, type };
    if (type === THREE.HalfFloatType) return { gpuFormat: 'rg16float', channels: 2, bytesPerTexel: 4, type };
    return { gpuFormat: 'rg8unorm', channels: 2, bytesPerTexel: 2, type };
  }
  if (type === THREE.FloatType) return { gpuFormat: 'rgba32float', channels: 4, bytesPerTexel: 16, type };
  if (type === THREE.HalfFloatType) return { gpuFormat: 'rgba16float', channels: 4, bytesPerTexel: 8, type };
  return { gpuFormat: 'rgba8unorm', channels: 4, bytesPerTexel: 4, type };
}

const deviceStateCache = new WeakMap();

function getDeviceState(device) {
  let state = deviceStateCache.get(device);
  if (!state) {
    state = {
      samplers: new Map(),
      uploadedTextures: new WeakMap(),
      dummies: null,
      depthBlitPipeline: null,
    };
    deviceStateCache.set(device, state);
  }
  return state;
}

function getCachedSampler(device, desc) {
  const state = getDeviceState(device);
  const full = {
    addressModeU: desc.addressModeU ?? 'clamp-to-edge',
    addressModeV: desc.addressModeV ?? 'clamp-to-edge',
    addressModeW: desc.addressModeW ?? 'clamp-to-edge',
    magFilter: desc.magFilter ?? 'linear',
    minFilter: desc.minFilter ?? 'linear',
    mipmapFilter: desc.mipmapFilter ?? 'nearest',
    lodMinClamp: desc.lodMinClamp ?? 0,
    lodMaxClamp: desc.lodMaxClamp ?? 32,
    maxAnisotropy: desc.maxAnisotropy ?? 1,
    ...(desc.compare ? { compare: desc.compare } : {}),
  };
  if (full.maxAnisotropy > 1 && (full.magFilter !== 'linear' || full.minFilter !== 'linear' || full.mipmapFilter !== 'linear')) {
    full.maxAnisotropy = 1;
  }
  const key = JSON.stringify(full);
  let sampler = state.samplers.get(key);
  if (!sampler) {
    sampler = device.createSampler(full);
    state.samplers.set(key, sampler);
  }
  return sampler;
}

function buildSamplerDescriptor(tex, override) {
  const base = tex
    ? {
      addressModeU: mapWrapMode(tex.wrapS),
      addressModeV: mapWrapMode(tex.wrapT),
      addressModeW: mapWrapMode(tex.wrapR ?? tex.wrapS),
      magFilter: mapMagFilter(tex.magFilter),
      ...mapMinFilter(tex.minFilter),
      maxAnisotropy: tex.anisotropy || 1,
    }
    : {
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      addressModeW: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
    };
  if (override && typeof override === 'object') {
    return { ...base, ...override };
  }
  return base;
}

function getDummyTexture(device, kind) {
  const state = getDeviceState(device);
  if (!state.dummies) {
    const tex2d = device.createTexture({
      label: 'WgslPass.dummy2d',
      size: [1, 1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: tex2d }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4 }, [1, 1, 1]);

    const tex3d = device.createTexture({
      label: 'WgslPass.dummy3d',
      size: [1, 1, 1],
      dimension: '3d',
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: tex3d }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);

    const texDepth = device.createTexture({
      label: 'WgslPass.dummyDepth',
      size: [1, 1, 1],
      format: 'depth32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const enc = device.createCommandEncoder({ label: 'WgslPass.initDummyDepth' });
    const pass = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: texDepth.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 1.0,
      },
    });
    pass.end();
    device.queue.submit([enc.finish()]);

    state.dummies = { '2d': tex2d, '3d': tex3d, depth: texDepth };
  }
  return state.dummies[kind] || state.dummies['2d'];
}

function getDepthBlitPipeline(device) {
  const state = getDeviceState(device);
  if (!state.depthBlitPipeline) {
    const module = device.createShaderModule({
      label: 'WgslPass.depthUploadBlit',
      code: /* wgsl */`
        @group(0) @binding(0) var srcTex: texture_2d<f32>;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
          return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
        }
        @fragment fn fs(@builtin(position) pos: vec4f) -> @builtin(frag_depth) f32 {
          return textureLoad(srcTex, vec2i(pos.xy), 0).r;
        }
      `,
    });
    state.depthBlitPipeline = device.createRenderPipeline({
      label: 'WgslPass.depthUploadBlit',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [] },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'always',
      },
      primitive: { topology: 'triangle-list' },
    });
  }
  return state.depthBlitPipeline;
}

function uploadDepthDataTexture(device, tex, existing) {
  const img = tex.image;
  const width = img.width;
  const height = img.height;
  const raw = img.data;
  const floats = raw instanceof Float32Array && (tex.format === THREE.RedFormat || raw.length === width * height)
    ? raw
    : (() => {
      const out = new Float32Array(width * height);
      const stride = raw.length / (width * height);
      for (let i = 0; i < width * height; i++) {
        out[i] = tex.type === THREE.HalfFloatType
          ? THREE.DataUtils.fromHalfFloat(raw[i * stride])
          : raw[i * stride];
      }
      return out;
    })();

  let gpuTex = existing?.gpuTex || null;
  let stagingTex = existing?.stagingTex || null;
  const needAlloc = !gpuTex || existing.width !== width || existing.height !== height || existing.format !== 'depth32float';
  if (needAlloc) {
    gpuTex?.destroy();
    stagingTex?.destroy();
    gpuTex = device.createTexture({
      label: tex.name || 'WgslPass.depthDataTexture',
      size: [width, height, 1],
      format: 'depth32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    stagingTex = device.createTexture({
      label: `${tex.name || 'WgslPass.depthDataTexture'}.staging`,
      size: [width, height, 1],
      format: 'r32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  device.queue.writeTexture(
    { texture: stagingTex },
    floats,
    { bytesPerRow: width * 4, rowsPerImage: height },
    [width, height, 1],
  );

  const pipeline = getDepthBlitPipeline(device);
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: stagingTex.createView() }],
  });
  const enc = device.createCommandEncoder({ label: 'WgslPass.uploadDepth' });
  const pass = enc.beginRenderPass({
    colorAttachments: [],
    depthStencilAttachment: {
      view: gpuTex.createView(),
      depthLoadOp: 'clear',
      depthStoreOp: 'store',
      depthClearValue: 1.0,
    },
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.draw(3);
  pass.end();
  device.queue.submit([enc.finish()]);

  return {
    gpuTex,
    stagingTex,
    width,
    height,
    depth: 1,
    format: 'depth32float',
    mipLevelCount: 1,
    version: tex.version,
  };
}

function uploadDataTexture(device, tex, kind, existing) {
  if (kind === 'depth') {
    return uploadDepthDataTexture(device, tex, existing);
  }
  const img = tex.image;
  const width = img.width;
  const height = img.height;
  const is3d = kind === '3d' || Boolean(tex.isData3DTexture);
  const depth = is3d ? (img.depth || 1) : 1;
  const { gpuFormat, channels, bytesPerTexel, type } = resolveDataTextureFormat(tex);
  const wantMips = (Boolean(tex.generateMipmaps) || isMipmapFilter(tex.minFilter)) && Math.max(width, height, depth) > 1;

  const hasManualMips = Array.isArray(tex.mipmaps) && tex.mipmaps.length > 0 && tex.mipmaps[0]?.data;
  const levels = hasManualMips
    ? tex.mipmaps.map((m) => ({
      data: m.data,
      width: m.width,
      height: m.height,
      depth: is3d ? (m.depth || 1) : 1,
    }))
    : wantMips
      ? (is3d
        ? generateBoxMipmaps3D(img.data, width, height, depth, channels, type)
        : generateBoxMipmaps2D(img.data, width, height, channels, type))
      : [{ data: img.data, width, height, depth }];

  let gpuTex = existing?.gpuTex || null;
  const needAlloc =
    !gpuTex ||
    existing.width !== width ||
    existing.height !== height ||
    existing.depth !== depth ||
    existing.format !== gpuFormat ||
    existing.mipLevelCount !== levels.length;

  if (needAlloc) {
    gpuTex?.destroy();
    gpuTex = device.createTexture({
      label: tex.name || (is3d ? 'WgslPass.data3d' : 'WgslPass.data2d'),
      size: [width, height, depth],
      dimension: is3d ? '3d' : '2d',
      format: gpuFormat,
      mipLevelCount: levels.length,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  for (let mip = 0; mip < levels.length; mip++) {
    const lvl = levels[mip];
    device.queue.writeTexture(
      { texture: gpuTex, mipLevel: mip },
      lvl.data,
      { bytesPerRow: lvl.width * bytesPerTexel, rowsPerImage: lvl.height },
      [lvl.width, lvl.height, lvl.depth],
    );
  }

  return {
    gpuTex,
    stagingTex: null,
    width,
    height,
    depth,
    format: gpuFormat,
    mipLevelCount: levels.length,
    version: tex.version,
  };
}

export function resolveGpuTexture(renderer, device, tex, kind) {
  if (!tex) return getDummyTexture(device, kind);
  if (typeof GPUTexture !== 'undefined' && tex instanceof GPUTexture) return tex;

  const backend = renderer.backend;
  if (tex.isRenderTargetTexture || tex.isDepthTexture) {
    let data = backend.has(tex) ? backend.get(tex) : null;
    if (!data?.texture && tex.renderTarget) {
      renderer.initRenderTarget(tex.renderTarget);
      data = backend.get(tex);
    }
    if (!data?.texture) {
      throw new Error(`WgslPass: RenderTarget texture "${tex.name || '(unnamed)'}" is not initialized on WebGPU backend`);
    }
    return data.texture;
  }

  // If Three.js already uploaded this texture and it meets mip expectations, reuse it.
  if (kind !== 'depth' && backend.has(tex)) {
    const data = backend.get(tex);
    if (data?.texture) {
      const wantMips = Boolean(tex.generateMipmaps) || isMipmapFilter(tex.minFilter);
      const maxDim = Math.max(tex.image?.width || 1, tex.image?.height || 1, tex.image?.depth || 1);
      if (!wantMips || maxDim <= 1 || data.texture.mipLevelCount > 1) {
        return data.texture;
      }
    }
  }

  // The host can own a texture whose CPU pixels were released after
  // upload. Look up the live version before asking for its source again.
  const state = getDeviceState(device);
  const existing = state.uploadedTextures.get(tex);
  if (existing && existing.version === tex.version && (kind !== 'depth' || existing.format === 'depth32float')) {
    return existing.gpuTex;
  }
  if (tex.image?.data) {
    const wantKind = kind || (tex.isData3DTexture ? '3d' : '2d');
    const next = uploadDataTexture(device, tex, wantKind, existing);
    state.uploadedTextures.set(tex, next);
    if (!existing && typeof tex.addEventListener === 'function') {
      const onDispose = () => {
        const cur = state.uploadedTextures.get(tex);
        if (cur) {
          cur.gpuTex?.destroy();
          cur.stagingTex?.destroy();
          state.uploadedTextures.delete(tex);
        }
        tex.removeEventListener('dispose', onDispose);
      };
      tex.addEventListener('dispose', onDispose);
    }
    // writeTexture has already copied all levels, as in the renderer path.
    tex.onUpdate?.(tex);
    return next.gpuTex;
  }

  // Fallback: let Three.js initialize generic image/canvas textures.
  renderer.initTexture(tex);
  const data = backend.get(tex);
  if (!data?.texture) {
    throw new Error(`WgslPass: failed to resolve GPU texture for "${tex.name || '(unnamed)'}"`);
  }
  return data.texture;
}

// ---------------------------------------------------------------- WgslPass

export class WgslPass {
  constructor(renderer, {
    label = 'WgslPass',
    code,
    uniforms = {},
    layout = [],
    textures = {},
    format = null,
    uniformBinding = 0,
    vertexEntry = 'vs',
    fragmentEntry = 'fs',
    constants = null,
    vertexConstants = null,
    targets = null,
    loadOp = 'clear',
    clearValue = [0, 0, 0, 0],
  } = {}) {
    if (!renderer?.backend?.device) {
      throw new Error('WgslPass requires an initialized THREE.WebGPURenderer (await renderer.init())');
    }
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.label = label;
    this.uniforms = uniforms;
    this.format = format;
    this.uniformBinding = uniformBinding;
    this.vertexEntry = vertexEntry;
    this.fragmentEntry = fragmentEntry;
    this.constants = constants;
    this.vertexConstants = vertexConstants;
    this.targetsConfig = targets;
    this.loadOp = loadOp;
    this.clearValue = clearValue;

    this.compiledLayout = computeUniformLayout(layout);
    this._uniformViews = this.compiledLayout.byteSize > 0
      ? createViews(new ArrayBuffer(this.compiledLayout.byteSize))
      : null;
    this._uploadedWords = null;
    this._targetViews = new WeakMap();
    this._uniformBuffer = this.compiledLayout.byteSize > 0
      ? this.device.createBuffer({
        label: `${label}.uniforms`,
        size: this.compiledLayout.byteSize,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })
      : null;

    this._bindingSpecs = this._normalizeTextureBindings(textures);
    this._shaderModule = this.device.createShaderModule({ label, code });
    this._compilationPromise = this._shaderModule.getCompilationInfo().then((info) => {
      const errs = info.messages.filter((m) => m.type === 'error');
      if (errs.length) {
        const detail = errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n');
        console.error(`WgslPass[${label}] WGSL compilation error:\n${detail}`);
        return detail;
      }
      return null;
    });

    this._pipelines = new Map();
    this._cachedBindGroup = null;
    this._boundPipeline = null;
    this._bindEntries = this._bindingSpecs.map(({ binding, role }) => ({
      binding, resource: role === 'buffer' ? { buffer: null } : null,
    }));
    if (this._uniformBuffer) {
      this._bindEntries.unshift({ binding: this.uniformBinding, resource: { buffer: this._uniformBuffer } });
    }
    this._disposed = false;
  }

  async checkCompilation() {
    const err = await this._compilationPromise;
    if (err) throw new Error(`WgslPass[${this.label}] WGSL error:\n${err}`);
  }

  _normalizeTextureBindings(textures) {
    const explicitBindings = new Set(Object.keys(textures || {}).map(Number));
    const specs = [];
    for (const [key, raw] of Object.entries(textures || {})) {
      const binding = Number(key);
      if (!raw) continue;
      if (raw.kind === 'buffer') {
        specs.push({ binding, role: 'buffer', uniform: raw.uniform });
        continue;
      }
      if (raw.kind === 'sampler' || raw.samplerOnly) {
        specs.push({
          binding,
          role: 'sampler',
          uniform: raw.uniform || null,
          sampler: raw.sampler || raw,
        });
        continue;
      }
      const kind = raw.kind || '2d';
      specs.push({
        binding,
        role: 'texture',
        uniform: raw.uniform || null,
        texture: raw.texture || null,
        kind,
        viewDescriptor: raw.viewDescriptor || null,
      });
      if (raw.sampler !== undefined && raw.sampler !== false && raw.sampler !== null) {
        const samplerBinding = raw.samplerBinding !== undefined ? Number(raw.samplerBinding) : binding + 1;
        if (!explicitBindings.has(samplerBinding) || raw.samplerBinding !== undefined) {
          specs.push({
            binding: samplerBinding,
            role: 'sampler',
            uniform: raw.uniform || null,
            texture: raw.texture || null,
            sampler: raw.sampler === true ? null : raw.sampler,
          });
        }
      }
    }
    specs.sort((a, b) => a.binding - b.binding);
    return specs;
  }

  // Compile a single-output pass without allocating render targets.
  prewarm(format) {
    this._getPipeline([this.format || format]);
  }

  _pipelineDescriptor(formats, key, constants) {
    const targets = formats.map((fmt, idx) => {
      const extra = this.targetsConfig?.[idx];
      return extra ? { ...extra, format: extra.format || fmt } : { format: fmt };
    });
    return {
      label: `${this.label}[${key}]`,
      layout: 'auto',
      vertex: {
        module: this._shaderModule,
        entryPoint: this.vertexEntry,
        ...(this.vertexConstants ? { constants: this.vertexConstants } : {}),
      },
      fragment: {
        module: this._shaderModule,
        entryPoint: this.fragmentEntry,
        targets,
        ...(constants ? { constants } : {}),
      },
      primitive: { topology: 'triangle-list' },
    };
  }

  // Optional ahead-of-use compile. A draw can beat this promise (pulse
  // during charge), and disposal can happen before the device responds.
  async prewarmAsync(format) {
    const formats = Array.isArray(format) ? format : [this.format || format];
    const dynamic = typeof this.constants === 'function';
    const constants = dynamic ? this.constants() : this.constants;
    const key = formats.join(',') + (dynamic ? JSON.stringify(constants) : '');
    if (this._disposed || this._pipelines.has(key)) return;
    this._coming ??= new Map();
    if (!this._coming.has(key)) {
      const descriptor = this._pipelineDescriptor(formats, key, constants);
      this._coming.set(key, this.device.createRenderPipelineAsync(descriptor));
    }
    const pipeline = await this._coming.get(key);
    if (!this._disposed && !this._pipelines.has(key)) this._pipelines.set(key, pipeline);
  }

  // What a target of these formats takes, without a texture for it yet.
  prewarmFor(target) {
    const formats = target.textures.map(t => t.type === THREE.FloatType ? 'rgba32float' : t.type === THREE.HalfFloatType ? 'rgba16float' : 'rgba8unorm');
    if (this.format) formats[0] = this.format;
    return this.prewarmAsync(formats);
  }

  _getPipeline(formats) {
    const dynamic = typeof this.constants === 'function';
    const constants = dynamic ? this.constants() : this.constants;
    const key = formats.join(',') + (dynamic ? JSON.stringify(constants) : '');
    let pipeline = this._pipelines.get(key);
    if (!pipeline && dynamic) {
      // Another variant of a long program takes seconds. It is made in the background, and
      // the last one of the same formats draws until it is there.
      const last = this._last?.formats === formats.join(',') ? this._last.pipeline : null;
      if (last) {
        this.prewarmAsync(formats).catch(() => { this._last = null; });
        return last;
      }
    }
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(this._pipelineDescriptor(formats, key, constants));
      this._pipelines.set(key, pipeline);
    }
    if (dynamic && this._last?.pipeline !== pipeline) this._last = { formats: formats.join(','), pipeline };
    return pipeline;
  }

  _resolveTarget(target) {
    if (target == null) {
      const canvasTex = this.renderer.backend.context.getCurrentTexture();
      return {
        views: [canvasTex.createView()],
        formats: [this.format || canvasTex.format],
        mipTextures: [],
      };
    }

    if (typeof GPUTexture !== 'undefined' && target instanceof GPUTexture) {
      return {
        // An array render target uses the first layer as its colour
        // attachment. Other layers may be bound separately for storage.
        views: [target.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1, arrayLayerCount: 1 })],
        formats: [this.format || target.format],
        mipTextures: [],
      };
    }

    // THREE.RenderTarget (single or MRT)
    const texList = target.textures?.length ? target.textures : [target.texture];
    const first = texList[0];
    const existing = this.renderer.backend.has(first) ? this.renderer.backend.get(first) : null;
    if (!existing?.texture || existing.texture.width !== target.width || existing.texture.height !== target.height) {
      this.renderer.initRenderTarget(target);
    }

    const views = [];
    const formats = [];
    const mipTextures = [];
    for (let i = 0; i < texList.length; i++) {
      const t = texList[i];
      const gpuTex = this.renderer.backend.get(t)?.texture;
      if (!gpuTex) {
        throw new Error(`WgslPass[${this.label}]: render target attachment ${i} missing GPU texture`);
      }
      let view = this._targetViews.get(gpuTex);
      if (!view) {
        view = gpuTex.createView({ baseMipLevel: 0, mipLevelCount: 1 });
        this._targetViews.set(gpuTex, view);
      }
      views.push(view);
      formats.push(i === 0 && this.format ? this.format : gpuTex.format);
      if (t.generateMipmaps && gpuTex.mipLevelCount > 1) {
        mipTextures.push(t);
      }
    }
    return { views, formats, mipTextures };
  }

  _getBindGroup(pipeline) {
    // Bind groups snapshot their resources on creation. Keep one mutable
    // descriptor per pass, refreshed even if the input texture object
    // survives a resize or its filtering changes in place.
    const entries = this._bindEntries;
    const offset = this._uniformBuffer ? 1 : 0;
    for (let i = 0; i < this._bindingSpecs.length; i++) {
      const spec = this._bindingSpecs[i], entry = entries[i + offset];
      const input = spec.uniform ? this.uniforms[spec.uniform]?.value : spec.texture;
      if (spec.role === 'buffer') {
        if (input === entry.resource.buffer) continue;
        entry.resource.buffer = input;
      } else if (spec.role === 'texture') {
        const gpuTex = resolveGpuTexture(this.renderer, this.device, input, spec.kind);
        if (gpuTex === spec.boundTexture) continue;
        entry.resource = gpuTex.createView(spec.viewDescriptor || undefined);
        spec.boundTexture = gpuTex;
      } else {
        // Explicit overrides may be mutable. Cache only the unmodified
        // Three texture settings, independent of the texture view.
        if (!spec.sampler && entry.resource && spec.hasInput === !!input
            && spec.wrapS === input?.wrapS && spec.wrapT === input?.wrapT && spec.wrapR === input?.wrapR
            && spec.mag === input?.magFilter && spec.min === input?.minFilter && spec.aniso === input?.anisotropy) continue;
        const sampler = getCachedSampler(this.device, buildSamplerDescriptor(input, spec.sampler));
        spec.hasInput = !!input;
        spec.wrapS = input?.wrapS;
        spec.wrapT = input?.wrapT;
        spec.wrapR = input?.wrapR;
        spec.mag = input?.magFilter;
        spec.min = input?.minFilter;
        spec.aniso = input?.anisotropy;
        if (entry.resource === sampler) continue;
        entry.resource = sampler;
      }
      // Invalidate immediately, even if resolving a later input throws.
      this._cachedBindGroup = null;
    }
    if (this._cachedBindGroup && pipeline === this._boundPipeline) return this._cachedBindGroup;
    this._cachedBindGroup = this.device.createBindGroup({
      label: `${this.label}.bindGroup`,
      layout: pipeline.getBindGroupLayout(0),
      entries,
    });
    this._boundPipeline = pipeline;
    return this._cachedBindGroup;
  }

  _uploadUniforms() {
    if (this._disposed) {
      throw new Error(`WgslPass[${this.label}]: render() called after dispose()`);
    }

    if (this._uniformBuffer) {
      packUniforms(this.compiledLayout, this.uniforms, this._uniformViews);
      const words = this._uniformViews.u32;
      if (!sameWords(this._uploadedWords, words)) {
        this.device.queue.writeBuffer(this._uniformBuffer, 0, this._uniformViews.bytes);
        this._uploadedWords ??= new Uint32Array(words.length);
        this._uploadedWords.set(words);
      }
    }
  }

  render(target = null, options = null) {
    this._uploadUniforms();
    const { views, formats, mipTextures } = this._resolveTarget(target);
    const pipeline = this._getPipeline(formats);
    const bindGroup = this._getBindGroup(pipeline);
    // Independent additive overlays can keep the HDR attachment resident.
    // Preserve both blend operations (and the intermediate rounding).
    const overlay = options?.overlay;
    let overlayPipeline, overlayGroup;
    if (overlay) {
      overlay._uploadUniforms();
      overlayPipeline = overlay._getPipeline(formats);
      overlayGroup = overlay._getBindGroup(overlayPipeline);
    }

    const externalEncoder = options?.encoder || null;
    const enc = externalEncoder || this.device.createCommandEncoder({ label: this.label });
    const loadOp = options?.loadOp || this.loadOp;
    const clearValue = options?.clearValue || this.clearValue;

    const pass = enc.beginRenderPass({
      label: this.label,
      colorAttachments: views.map((view) => ({
        view,
        loadOp,
        storeOp: 'store',
        clearValue,
      })),
    });
    if (options?.viewport) {
      const vp = options.viewport;
      pass.setViewport(vp.x, vp.y, vp.width, vp.height, vp.minDepth ?? 0, vp.maxDepth ?? 1);
    }
    if (options?.scissor) {
      const { x, y, width, height } = options.scissor;
      pass.setScissorRect(x, y, width, height);
    }
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    if (overlay) {
      pass.setPipeline(overlayPipeline);
      pass.setBindGroup(0, overlayGroup);
      pass.draw(3);
    }
    pass.end();

    for (const tex of mipTextures) {
      this.renderer.backend.textureUtils.generateMipmaps(tex, enc);
    }

    if (!externalEncoder) {
      this.device.queue.submit([enc.finish()]);
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._uniformBuffer?.destroy();
    this._uniformBuffer = null;
    this._pipelines.clear();
    this._cachedBindGroup = null;
    this._boundPipeline = null;
    this._bindEntries = null;
  }
}
