// A WebGPU point list always covers one pixel. In a point-sprite pipeline
// each source vertex supplies one instance of two screen-aligned triangles.
export const POINT_SPRITE_WGSL = /* wgsl */`
struct PointSprite {
  position: vec4f,
  pointCoord: vec2f,
}
fn worldPointSprite(clip: vec4f, pointSize: f32, vertex: u32) -> PointSprite {
  let corners = array<vec2f, 6>(vec2f(0,0), vec2f(0,1), vec2f(1,0),
    vec2f(1,0), vec2f(0,1), vec2f(1,1));
  let uv = corners[vertex];
  let size = clamp(pointSize, 1.0, frame.maxPointSize);
  // GL and WebGPU assign horizontal edge ties to opposite rows on render
  // targets. Shift by one raster subpixel and undo that shift in pointCoord.
  let rasterBias = vec2f(0.0, 1.0 / 256.0);
  let offset = ((uv - 0.5) * size + rasterBias) * vec2f(2,-2) / frame.viewport.zw;
  return PointSprite(vec4f(clip.xy + offset * clip.w, clip.zw), uv + rasterBias / size);
}
`;

// ALIASED_POINT_SIZE_RANGE is a WebGL implementation limit. WebGPU exposes
// no equivalent. Query it once, lazily, on the same browser and adapter policy.
let maximum;
export function maxPointSize() {
  if (maximum !== undefined) return maximum;
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' });
  maximum = gl ? gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] : 1;
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return maximum;
}

// Indexed GL_POINTS can revisit and reorder vertices. Reorder the hardware
// vertex format bytes into instance order, preserving normalized/half inputs.
export function pointField(field, index) {
  if (!index || !field.arrayStride) return { ...field, stepMode: 'instance' };
  const { source, arrayStride, offset, format } = field;
  const [, bits, lanes] = format.match(/(8|16|32)(?:x([234]))?$/);
  const bytes = Number(bits) / 8 * Number(lanes || 1);
  const stride = Math.ceil(bytes / 4) * 4;
  const target = { array: new Uint8Array(index.count * stride), count: index.count, version: 0 };
  let sourceVersion = -1, indexVersion = -1;
  return { source: target, arrayStride: stride, offset: 0, format, stepMode: 'instance', count: index.count,
    update() {
      field.update?.();
      if (sourceVersion === source.version && indexVersion === index.version) return;
      const raw = new Uint8Array(source.array.buffer, source.array.byteOffset, source.array.byteLength);
      for (let i = 0; i < index.count; i++) {
        const start = index.array[i] * arrayStride + offset;
        target.array.set(raw.subarray(start, start + bytes), i * stride);
      }
      sourceVersion = source.version;
      indexVersion = index.version;
      target.version++;
    },
  };
}
