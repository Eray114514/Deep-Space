// The ordinary shot path must exercise the same defaults as the actual game.
export const clusterQuery = process.env.VG === 'default' ? '&vgstats=1'
  : process.env.VG ? '&vg=' + encodeURIComponent(process.env.VG) : '';

export async function sampleClusters(page, name) {
  if (!['1', 'default'].includes(process.env.VG)) return;
  await page.waitForFunction(async () => {
    const stats = await globalThis.__rigidClusterStats?.();
    return stats && !stats.pending && (stats.errors.length || stats.draws.length);
  }, null, { timeout: 30000 });
  const stats = await page.evaluate(() => globalThis.__rigidClusterStats());
  console.log('CLUSTERS', name, JSON.stringify(stats));
  if (stats.errors.length || !stats.draws.length) throw new Error('Missing cluster draws at ' + name);
}
