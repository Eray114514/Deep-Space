// The ordinary shot path must exercise the same defaults as the actual game.
export const clusterQuery = (process.env.VG === 'default' ? '&vgstats=1'
  : process.env.VG ? '&vg=' + encodeURIComponent(process.env.VG) : '')
  + (process.env.VG_PAGES ? '&vgpages=' + encodeURIComponent(process.env.VG_PAGES) : '');

export async function sampleClusters(page, name) {
  if (process.env.VG_PAGES && process.env.VG_PAGES !== '0') {
    await page.waitForFunction(() => {
      const s = NMS.geometryPageStats();
      return s.errors || !s.pending && !s.pages.some(p => p.state === 'ready');
    }, null, { timeout: 60000 });
    const { pages, ...stats } = await page.evaluate(() => NMS.geometryPageStats());
    console.log('PAGES', name, JSON.stringify({ ...stats, total: pages.length }));
    if (stats.errors || !pages.length || (stats.missing && process.env.VG_PAGES !== 'root')) {
      throw new Error('Invalid page state');
    }
  }
  if (!['1', 'default'].includes(process.env.VG)) return;
  await page.waitForFunction(async () => {
    const stats = await globalThis.__rigidClusterStats?.();
    return stats && !stats.pending && (stats.errors.length || stats.draws.length);
  }, null, { timeout: 30000 });
  const stats = await page.evaluate(() => globalThis.__rigidClusterStats());
  console.log('CLUSTERS', name, JSON.stringify(stats));
  if (stats.errors.length || !stats.draws.length) throw new Error('Missing cluster draws at ' + name);
}
