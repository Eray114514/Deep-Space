import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { decodeView, encodeView } from '../src/flight-shot.js';

const out = 'test-results/tailfin-flight/photo';
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const errors = [];
async function game(url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 768 } });
  page.on('pageerror', e => { errors.push(String(e)); console.error(e.message.slice(0,600)); });
  page.on('console', m => {
    if (m.type() === 'error') { errors.push(m.text()); console.error(m.text().slice(0,500)); }
  });
  await openTestGame(page,url);
  return page;
}
const shot = async (page,name) => {
  await page.waitForTimeout(1250);
  await page.screenshot({path: out + '/' + name + '.jpg',quality:94});
  console.log(name, await page.locator('.pm-toast').textContent());
};
const start = 'http://127.0.0.1:' + port + '/?nohero=1&nolock=1&quality=performance&time=0&freeze=1';
try {
  const p = await game(start);
  await p.waitForFunction(() => NMS.photo.open(),null,{timeout:90000});
  await p.keyboard.press('Digit5');
  const menu = p.locator('.pm-director select').first();
  await menu.selectOption('pair');
  await shot(p,'pair');
  await p.getByText('复制完整构图',{ exact: true }).click();
  const url = await p.locator('.pm-director textarea').inputValue();
  const v = decodeView(url);
  console.log(JSON.stringify(v));
  assert.ok(v.hull && v.target === 'limb');
  assert.throws(() => decodeView('DS0.0000'));
  assert.throws(() => decodeView(url.slice(0,-12)));
  const imported = decodeView(encodeView({ ...v, started: true, shipPos: [1,2,3] }));
  assert.ok(!('started' in imported) && !('shipPos' in imported));
  assert.throws(() => decodeView(encodeView({ ...v, q: [0,0,0,0] })));
  const targets = p.locator('.pm-director select').last();
  await targets.selectOption('suns');
  await shot(p,'suns');
  await targets.selectOption('port');
  await shot(p,'port');
  await targets.selectOption('limb');
  await menu.selectOption('orbit');
  await shot(p,'orbit-1');
  await shot(p,'orbit-2');
  await menu.selectOption('landmark');
  await shot(p,'solo');
  await menu.selectOption('pair');
  await p.setViewportSize({width:720,height:1060});
  await shot(p,'portrait');
  await p.setViewportSize({width:1280,height:768});
  for (const mode of ['wing','engine','gear','flank']) {
    await menu.selectOption(mode);
    await shot(p,mode);
    await p.evaluate(() => NMS.photo.capture({clean:true,download:false}));
  }
  const download = p.waitForEvent('download');
  await p.getByText('导出最近四张拼图').click();
  await (await download).saveAs(out + '/film.png');
  await p.locator('.pm-thumb').last().click();
  await shot(p,'album');
  await p.keyboard.press('Escape');
  await p.getByText('开始跟拍').click();
  await shot(p,'live');
  await p.keyboard.press('KeyP');
  await p.evaluate(() => {
    NMS.setAtmosphereAltitude(0,240,{dir:[0.9660670982,-0.071153846,0.24829718]});
  });
  await p.waitForTimeout(3300);
  await p.evaluate(() => NMS.photo.open());
  await p.keyboard.press('Digit5');
  await menu.selectOption('tripod');
  await shot(p,'ground');
  await p.evaluate(() => { NMS.photo.close(); NMS.stationView(); });
  await p.waitForFunction(() => NMS.ports().some(p => p.opening && p.loaded),null,{ timeout: 45000 });
  await p.evaluate(() => NMS.photo.open());
  await p.keyboard.press('Digit5');
  await menu.selectOption('pair');
  await targets.selectOption('port');
  await shot(p,'station');
  await p.keyboard.press('KeyH');
  await shot(p,'station-clean');
  await p.close();
  const b = await game(start + '#view=' + url.split('#view=')[1]);
  await b.waitForFunction(() => NMS.photo.state().active,null,{timeout:60000});
  await b.keyboard.press('Digit5');
  await shot(b,'visit');
  await b.getByText('复制完整构图',{ exact: true }).click();
  const other = decodeView(await b.locator('.pm-director textarea').inputValue());
  writeFileSync(out + '/poses.json',JSON.stringify({v,other},null,2));
  assert.equal(v.system,other.system);
  assert.equal(v.body,other.body);
  for (const k of ['eye','q','hull','hq']) {
    const sign = k.startsWith('h') ? k === 'hq' : k === 'q';
    const diff = (s) => Math.hypot(...v[k].map((x,i) => x-other[k][i]*s));
    const delta = sign ? Math.min(diff(1),diff(-1)) : diff(1);
    console.log(k,delta);
    assert.ok(delta < (sign ? 1e-4 : 0.05));
  }
  assert.equal(errors.length,0);
} finally {
  await browser.close();
  server.close();
}
