// Keep the same optical depth on a hillside and the crowns standing on it.
export const VALLEY_MIST_WGSL = /* wgsl */`
fn valleyMist(height: f32, depth: f32, k: f32, band: f32, sea: f32) -> f32 {
  let rise = height - sea;
  let pool = (1.0 - smoothstep(0.0, max(1.0, band), rise)) * (1.0 - exp(-depth * 3.2e-4));
  // A thinner layer separates successive ridges even above the coastal pool.
  // Limit it to the lower air and let the planet-scale scattering take over.
  let lowAir = 1.0 - smoothstep(80.0, 1300.0, rise);
  let air = (1.0 - exp(-max(depth - 140.0, 0.0) * 0.00072))
    * (1.0 - smoothstep(4200.0, 12000.0, depth));
  return clamp(k * (pool + air * (0.13 + 0.32 * lowAir)), 0.0, 0.6);
}
`;
