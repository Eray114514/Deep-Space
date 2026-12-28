// Left step against right step, walking steadily: cm through a stride in twenty
// parts, then the seconds between footfalls. What is not the same half a stride on limps.
import { startServer } from '../../server.js'; import { launchWebGPUHardwareBrowser } from '../../browser.js';
setTimeout(() => process.exit(3), 55000).unref();
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), page = await browser.newPage(); page.on('pageerror', (e) => console.log('ERROR', e.message));
await page.goto(`http://127.0.0.1:${port}/tools/third-person-lab.html?hold`); await page.waitForFunction(() => window.ready, null, { timeout: 40000 });
const rows = await page.evaluate(() => { const out = []; tp.begin({}); tp.run([[20, "KeyW"]], 14, (t) => { if (t < 3) return; const f = tp.figure, r = f.rig.at, s = tp.mover.s, p = f.pose; const e = f.root.position;
  const loc = (v) => { const x = v.x, z = v.z; return [x * Math.cos(s.yaw) - z * Math.sin(s.yaw), v.y, x * Math.sin(s.yaw) + z * Math.cos(s.yaw)]; };
  out.push({ t, phase: tp.steps.phase, pel: loc(p.pelvis), head: loc(r.head || r.neck), an: [0, 1].map((i) => loc(r.ankle[i])), wr: [0, 1].map((i) => loc(r.wrist[i])), sw: tp.steps.boots.map((b) => b.swing), sink: f.sink.x, v: tp.mover.speed }); }); return out; });
const N = 20, bin = (get) => { const B = Array.from({ length: N }, () => []); for (const r of rows) B[Math.min(N - 1, Math.floor(r.phase * N))].push(get(r)); return B.map((b) => b.reduce((a, c) => a + c, 0) / b.length); };
const show = (name, g) => console.log(name.padEnd(12), bin(g).map((x) => (x * 100).toFixed(1).padStart(6)).join(''));
show('pelvis up', (r) => r.pel[1]); show('pelvis side', (r) => r.pel[0]); show('pelvis fore', (r) => r.pel[2]); show('head up', (r) => r.head[1]); show('head side', (r) => r.head[0]); show('sink', (r) => r.sink);
show('L ankle z', (r) => r.an[0][2]); show('R ankle z', (r) => r.an[1][2]); show('L ankle y', (r) => r.an[0][1]); show('R ankle y', (r) => r.an[1][1]); show('L ankle x', (r) => r.an[0][0]); show('R ankle x', (r) => r.an[1][0]); show('L wrist z', (r) => r.wr[0][2]); show('R wrist z', (r) => r.wr[1][2]);
const fall = [[], []]; for (let k = 1; k < rows.length; k++) for (const i of [0, 1]) if (rows[k - 1].sw[i] && !rows[k].sw[i]) fall[i].push(rows[k].t); const all = [...fall[0].map((t) => [t, 'L']), ...fall[1].map((t) => [t, 'R'])].sort((a, b) => a[0] - b[0]); console.log('steps', all.slice(1).map(([t, s], k) => s + (t - all[k][0]).toFixed(3)).join(' '));
await browser.close(); server.close(); process.exit(0);
