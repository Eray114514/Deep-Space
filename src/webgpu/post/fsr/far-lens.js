// Plates and gaps of a port a hundred kilometres off are a pixel wide and as
// sharp as they were drawn, beside cloud that no lens would show so. They get the
// lens in front of them here, in place of the sharpening, and only here: what is
// softened before the frames are gathered hides from the upscaler how far one
// frame may differ from the next, and it then lets every one of them through.
const FROM = [14000, 70000]; // metres: from where on a thing has the lens in front of it, and has all of it
const CENTRE = 2.2;          // of a pixel to its neighbours on either side

export const lensLayout = ['near', 'far', 'reach', 'unused', 'jitterX', 'jitterY', 'scaleX', 'scaleY'];

const code = /* wgsl */`
struct FarLens { near: f32, far: f32, reach: f32, unused: f32, jitter: vec2f, scale: vec2f }
@group(0) @binding(4) var<uniform> farLens: FarLens;
@group(0) @binding(5) var farDepth: texture_2d<f32>;

// No ground is closer than the height above it (reach). A ship and the hall about it are near.
fn lensAt(p: vec2i) -> f32 {
  let z = textureLoad(farDepth, clamp(p, vec2i(0), vec2i(textureDimensions(farDepth)) - 1), 0).x;
  if (z <= 0.0) { return 0.0; }
  let away = farLens.near * farLens.far / (z * (farLens.far - farLens.near) + farLens.near);
  return smoothstep(${Math.log2(FROM[0]).toFixed(3)}, ${Math.log2(FROM[1]).toFixed(3)}, log2(away)) * (1.0 - smoothstep(0.4, 0.7, away / farLens.reach));
}
fn throughLens(at: vec2u, sharp: vec3f) -> vec3f {
  // The depth is of this frame alone and each frame is drawn a little aside: along
  // an outline the share would never be twice the same. So it is whole there, and
  // runs out over the two pixels beyond, where sharp and soft hardly differ.
  let place = (vec2f(at) + 0.5) * farLens.scale + farLens.jitter;
  let cell = vec2i(floor(place));
  var share = 0.0;
  var whole = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let d = abs(vec2f(cell + vec2i(x, y)) + 0.5 - place);
    let w = max(0.0, 2.5 - d.x) * max(0.0, 2.5 - d.y);
    share += w * lensAt(cell + vec2i(x, y));
    whole += w;
  } }
  share = min(1.0, 5.5 * share / whole);
  if (share <= 0.0) { return sharp; }
  var sum = vec3f(0.0);
  let last = vec2i(textureDimensions(r_rcas_input_0)) - 1;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let light = textureLoad(r_rcas_input_0, clamp(vec2i(at) + vec2i(x, y), vec2i(0), last), 0).rgb;
    sum += min(max(light, vec3f(0.0)), vec3f(64.0)) * (select(1.0, ${CENTRE}, x == 0) * select(1.0, ${CENTRE}, y == 0));
  } }
  return mix(sharp, sum / ${((2 + CENTRE) ** 2).toFixed(4)}, share);
}
`;

/** The sharpening pass with that lens in it. */
export function withFarLens(rcas) {
  const store = 'WriteUpscaledOutput_0(pos_0, _S13);';
  if (rcas.split(store).length !== 2) throw new Error('RCAS shader has changed');
  return rcas.replace(store, 'WriteUpscaledOutput_0(pos_0, throughLens(pos_0, _S13));') + code;
}
