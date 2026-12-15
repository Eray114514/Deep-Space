// Opt in only on the rigid-geometry survey. Run after the camera settles.
export async function sampleClusters(page, name) {
  if (process.env.VG !== '1') return;
  await page.waitForFunction(async () => {
    const stats = await globalThis.__rigidClusterStats?.();
    return stats && !stats.pending && (stats.errors.length || stats.draws.length);
  }, null, { timeout: 30000 });
  const stats = await page.evaluate(() => globalThis.__rigidClusterStats());
  console.log('CLUSTERS', name, JSON.stringify(stats));
  if (stats.errors.length || !stats.draws.length) throw new Error('Missing cluster draws at ' + name);
}
