// A ShaderMaterial without logdepthbuf_fragment stores ordinary window depth
// alongside three's logarithmic world depth. Do the conversion per fragment:
// window Z interpolates linearly on screen, its inverse logarithm does not.
export const webglWindowDepthWGSL = /* wgsl */`
struct WindowDepthColor {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}
fn webglWindowDepth(reversedZ: f32) -> f32 {
  if (frame.isOrthographic > 0.5 || reversedZ <= 0.0) { return reversedZ; }
  let windowZ = 1.0 - reversedZ;
  let w = max(frame.cameraNear, exp2(windowZ * log2(1.0 + frame.cameraFar)) - 1.0);
  return clamp(frame.projectionMatrix[3].z / w - frame.projectionMatrix[2].z, 0.0, 1.0);
}
`;

// These ports share VOut.position and an authored fragmentColor function.
export function webglWindowFragmentWGSL(frontFacing = false) {
  const facingArg = frontFacing ? ', @builtin(front_facing) frontFacing: bool' : '';
  const facingValue = frontFacing ? ', frontFacing' : '';
  return /* wgsl */`${webglWindowDepthWGSL}
@fragment fn fs(in: VOut${facingArg}) -> WindowDepthColor {
  return WindowDepthColor(fragmentColor(in${facingValue}), webglWindowDepth(in.position.z));
}`;
}
