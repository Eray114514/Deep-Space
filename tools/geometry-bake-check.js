// The dev server intentionally ignores stale bakes. Check the served
// catalogue, not files on disk, before measuring a paged configuration.
export async function requireGeometryBake(port) {
  const response = await fetch('http://127.0.0.1:' + port + '/src/geometry-catalog.js');
  if (!response.ok || !(await response.text()).includes('/assets/station/a01.glb')) {
    throw Error('Missing or stale A01 catalogue. Run npm run bake:geometry or select the source GLB baseline.');
  }
}
