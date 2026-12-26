// The graphics process dies under the running game: once it loads itself again,
// a second time soon after it says so instead of going round in circles.
import assert from 'node:assert/strict';
import { launchTestBrowser, patience } from './test-renderer.js';
import { startServer } from './server.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const said = [];
let page;
try {
  page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  let loads = 0;
  page.on('console', (message) => { if (/device|lost|gpu/i.test(message.text())) said.push(message.text().slice(0, 200)); });
  page.on('pageerror', (error) => said.push('error: ' + error.message));
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) loads++; });
  const cdp = await browser.newBrowserCDPSession();
  const booted = () => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 90000 * patience });
  const crash = () => cdp.send('Browser.crashGpuProcess').catch((error) => said.push('crash: ' + error.message));
  await page.goto(`http://127.0.0.1:${port}/?nohero=1&nolock=1&quality=performance&farflora=0`);
  await booted();
  assert.equal(loads, 1);
  await page.evaluate(() => { window.before = true; });
  await crash();
  await page.waitForFunction(() => !window.before, null, { timeout: 30000 * patience });
  await booted();
  assert.equal(loads, 2, 'the page loads itself again once');
  await crash();
  await page.waitForFunction(() => !document.getElementById('graphics-notice').classList.contains('hidden'), null, { timeout: 30000 * patience });
  await page.waitForTimeout(3000);
  assert.equal(loads, 2, 'and not in circles');
  console.log('device loss: reloaded once, then said so:', await page.textContent('#graphics-notice-title'));
} catch (error) {
  console.log((await page?.evaluate(() => [document.title, window.NMS?.stats?.().state, document.getElementById('performance-notice')?.textContent]).catch(() => 'page does not answer')), said.slice(-20));
  throw error;
} finally {
  await browser.close();
  server.close();
}
