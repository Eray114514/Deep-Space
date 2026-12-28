// What a card of leaves wears until its own picture is on the graphics card.
// All there is of it by then is a coarse one, sixteen blocks to a side: how much
// of each is leaf, and of what colour. Leaves are laid over that, two to a cell of
// a grid, each turned its own way, folded along its rib and there or not as a
// whole. Where none lies the crown is dark behind them. Read only while a picture
// is on its way: the uniform that says so is asked before this is called.
import { ATLAS_SIZE, ATLAS_TALL, STAND_IN_LEVEL } from '../../../vegetation/tree-atlas.js';

const LEAF = 44;      // texels of the atlas to a cell, which is about the length of a leaf

export const LEAF_STAND_IN_WGSL = /* wgsl */`
fn standInHash(p: vec2f) -> vec4f {
  var q = fract(p.xyxy * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
@diagnostic(off, derivative_uniformity)
fn standIn(uv: vec2f) -> vec4f {
  let across = vec2f(${(ATLAS_SIZE / LEAF).toFixed(4)}, ${(ATLAS_TALL / LEAF).toFixed(4)});
  let rough = textureSampleLevel(mapTex, mapSampler, uv, ${STAND_IN_LEVEL}.0);
  let p = uv * across;
  let step = max(length(dpdx(p)), length(dpdy(p)));
  let far = smoothstep(0.2, 0.55, step);
  let plain = vec4f(rough.rgb * 0.82, smoothstep(0.2, 0.6, rough.a));
  if (far >= 1.0) { return plain; }
  let home = floor(p);
  var top = -1.0;
  var leaf = vec4f(rough.rgb * 0.34, smoothstep(0.72, 0.98, rough.a));
  for (var k = 0; k < 18; k++) {
    let cell = home + vec2f(f32(k % 3) - 1.0, f32((k / 3) % 3) - 1.0);
    let seed = cell + f32(k / 9) * vec2f(71.0, 113.0);
    let r = standInHash(seed);
    if (r.w <= top) { continue; }
    let d = p - cell - r.xy;
    let way = vec2f(cos(6.2832 * r.z), sin(6.2832 * r.z));
    let s = standInHash(seed + 37.0);
    let t = dot(d, way) / (0.5 + 0.34 * s.x);
    let off = dot(d, vec2f(-way.y, way.x)) - 0.10 * (s.y - 0.5) * t * t;
    // (widest nearer its stalk than its tip)
    let wide = (0.21 + 0.08 * s.z) * (1.0 - t * t) * (1.0 - 0.34 * t);
    if (t * t >= 1.0 || abs(off) >= wide) { continue; }
    let there = textureSampleLevel(mapTex, mapSampler, (cell + r.xy) / across, ${STAND_IN_LEVEL}.0);
    if (there.a < 0.12 + 0.6 * s.w) { continue; }
    top = r.w;
    let rib = 1.0 - smoothstep(0.0, 0.035, abs(off));
    let fold = select(0.84, 1.12, off > 0.0) * (1.0 - 0.16 * abs(off) / wide);
    leaf = vec4f(there.rgb * (0.7 + 0.62 * r.w) * mix(fold, 1.2, 0.5 * rib) * (0.92 + 0.12 * t), 1.0);
  }
  return mix(leaf, plain, far);
}
`;
