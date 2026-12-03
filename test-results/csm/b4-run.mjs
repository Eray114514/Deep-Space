import { startServer } from '../../tools/server.js';
import { launchHardwareBrowser, resolveSystemChromePath } from '../../tools/browser.js';
const { server, port } = await startServer(0);
const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgl&quality=balanced&clouds=legacy&nohero=1&nolock=1`);
  await page.waitForFunction(()=>window.NMS?.booted,null,{timeout:180000});
  await page.evaluate(()=>{ NMS.land(0,0,'meadow'); NMS.setLocalSunAltitude(0,32); NMS.setTimeFrozen(true); });
  await page.waitForFunction(()=>NMS._pipeline.cloudSurfaceShadow?.ready,null,{timeout:120000});
  const data = await page.evaluate(async () => {
    const { probeSurfaceCloudShadow } = await import('/tools/b4-screen-shadow-browser.js');
    return (await probeSurfaceCloudShadow()).summary;
  });
  console.log(JSON.stringify(data));
  if (!data.hits || data.raw.some(r => !r.linked || r.error)) throw Error('Screen shadow probe failed');
} finally { await browser.close(); server.close(); }
