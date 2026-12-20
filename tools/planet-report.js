// Assemble the independent browser and CPU runs without opening a renderer.
import { access, readFile, writeFile } from 'node:fs/promises';
import { quantile } from './planet-similarity.js';
import assert from 'node:assert/strict';

const out = process.argv[2] || 'test-results/planet-generation/current';
const load = async name => JSON.parse(await readFile(out + '/' + name + '.json', 'utf8'));
const { rows, summary, commit } = await load('catalogue');
const coarse = await load('coarse'), fine = await load('refined'), similarity = await load('similarity');
assert.equal(coarse.fingerprint, summary.fingerprint);
assert.equal(similarity.fingerprint, summary.fingerprint);
assert.equal(coarse.samples.length, summary.landable);
assert.equal(fine.length, similarity.refined);
assert.equal(new Set(coarse.samples.map(r => r.key)).size, summary.landable);
assert.ok(fine.every(r => r.samples.length === similarity.metric.phases.length &&
  r.samples.every((s, i) => s.count === similarity.metric.fineCount && s.phase === similarity.metric.phases[i])));
const { risks } = await load('orbits');
const reads = await load('type-reads');
const meta = new Map(rows.map(r => [r.key, r]));
const show = key => meta.get(key).name + ' (' + key + ')';
const refined = new Map(fine.map(r => [r.key, r.samples[0].features]));
const lines = [];
const add = (...text) => lines.push(...text);
add('# 行星生成基线 · ' + summary.seed, '', commit + ' · ' + summary.fingerprint, '',
  '目录 ' + summary.systems + ' 系统，' + summary.bodies + ' 颗天体，' + summary.landable +
  ' 颗可落地。留出 ' + summary.holdoutSystems + ' 个系统。加密复测 ' + fine.length + ' 颗。', '',
  '多卫星组 ' + summary.groups + '，全冰封 ' + summary.allIce + ' 组。目录异常 ' + summary.invalid.length +
  '，轨道包络风险分类 ' + Object.keys(risks).length + '。几何检查不保证每条航路都可飞。', '',
  '扫描 ' + reads.scanned + ' 个源文件，' + reads.files.length +
  ' 个含旧类型候选，含通用 type 名称，迁移时须逐项确认。', '',
  '## 球面采样', '', '每颗 256 个方向，粗查各项取跨天体中位数。起伏为 P95−P05，单位 m。覆盖面取地形与液面或冰面基准中较高者，忽略波浪。', '',
  '|原标签|样本数|原始起伏|覆盖后起伏|基准以下面积比|', '|---|---:|---:|---:|---:|');
for (const [type, group] of Object.entries(Object.groupBy(coarse.samples, r => meta.get(r.key).projected[0]))) {
  const median = k => quantile(group.map(r => r.samples[0].features[k]), .5);
  add('| ' + [type, group.length, Math.round(median('bedRelief')), Math.round(median('relief')),
    (100 * median('cap')).toFixed(1) + '%'].join(' | ') + ' |');
}
const ice = coarse.samples.filter(r => meta.get(r.key).projected[0] === 'ice');
if (ice.length) add('', '冰封类中有 ' + ice.filter(r => r.samples[0].features.cap >= .5).length +
  ' 颗至少一半采样点低于冰面基准。此比例不代表画面中的高光面积。');
add('', '## 复核队列', '', '同一世界绕极轴改变采样起点，开发集 P95 参考距离 ' +
  similarity.threshold.toFixed(5) + '。下表取两次加密采样中较大的差异，不能推算为全银河重复率。', '');
for (const [name, group] of Object.entries(similarity.partitions)) {
  add(name + ' · ' + group.withinNoise + '/' + group.refinedNearest.n + ' 对在参考距离以内，' +
    group.siblingGroups.n + ' 组同母卫星。');
}
add('', '|天体 A|天体 B|距离|分组|', '|---|---|---:|---|');
const table = p => add('| ' + [show(p.a), show(p.b), p.worst.toFixed(5), p.control ? '差异对照' :
  p.holdout ? '留出' : '开发'].join(' | ') + ' |');
similarity.details.filter(p => !p.parent && !p.control).slice(0, 10).forEach(table);
similarity.details.filter(p => p.control).forEach(table);
add('', '## 固定机位和抽样', '', '截图对应报告中的天体局地方向和太阳高度。未空闲图只展示到达状态。', '');
for (const [dir, count] of [['sites', 14], ['sample', 4], ['blind', 4]]) {
  const { boot, report, errors, renderer, fsr } = await load(dir + '/report');
  assert.deepEqual(errors, []);
  assert.equal(report.length, count, dir + ' missing captures');
  assert.equal(new Set(report.map(r => r.key)).size, count);
  add('### ' + dir + ' · ' + renderer + ' · ' + fsr, '', boot.gpu + ' · ' + boot.viewport.join(' × ') +
    ' · 新浏览器到测试门槛 ' + Math.round(boot.msToGate) + ' ms（跳过主页）。', '',
    '|原图|天体|空闲|地形待处理|原始 → 覆盖后起伏 m|低于基准|', '|---|---|---|---:|---:|---:|');
  for (const { key, info, stats } of report) {
    const id = info.starId + '/' + info.bodyId, f = refined.get(id);
    await access(out + '/' + dir + '/' + key + '.png');
    assert.equal(info.radius, meta.get(id).projected[1]);
    if (dir === 'blind') assert.ok(meta.get(id).holdout);
    add('| [' + key + '](' + dir + '/' + key + '.png) | ' + show(id) + ' | ' + (stats.idle ? '是' : '否') +
      ' | ' + stats.pending + ' | ' + (f ? Math.round(f.bedRelief) + ' → ' + Math.round(f.relief) +
        ' | ' + (100 * f.cap).toFixed(1) + '%' : '未加密 | —') + ' |');
  }
  add('', '[机位与原始计数](' + dir + '/report.json)', '');
  if (dir === 'sites') {
    for (const { info } of report.filter(r => r.key.endsWith('-disk') && r.info.from !== r.info.starId)) {
      add(info.from + ' → ' + info.starId + ' 直接切换，含建星和定位 ' + Math.round(info.setupMs) +
        ' ms，从切换起到再完成四帧 ' + Math.round(info.firstFourMs) + ' ms。', '');
    }
    const peak = Math.max(...report.map(r => r.stats.memory.peak));
    add('截至末张机位，WebGPU 缓冲申请减显式销毁的峰值 ' + (peak / 1e6).toFixed(1) +
      ' MB，未计纹理和驱动回收，不能当作总显存。', '');
  }
  for (const { key, stats } of report) {
    const walk = stats.walk;
    if (!walk) continue;
    add(key + ' 步行 ' + walk.metres.toFixed(1) + ' m，观察到提交的帧间隔 P95/P99 ' +
      [.95, .99].map(q => quantile(walk.gaps, q).toFixed(1)).join('/') + ' ms，超过 50 ms 有 ' +
      walk.gaps.filter(t => t > 50).length + ' 次。');
  }
  add('');
}
const cycles = await load('cycles/report');
assert.deepEqual(cycles.errors, []);
assert.equal(cycles.report.length, 6);
add('## 同一浏览器交替切换', '', '直接重定位至整球机位。MB 以十进制计算，缓冲计数仅扣除显式销毁。', '',
  '|原图|空闲|定位 ms|至四帧 ms|纹理数|几何数|缓冲 MB|JS 堆 MB|',
  '|---|---|---:|---:|---:|---:|---:|---:|');
for (const { key, info, stats } of cycles.report) {
  await access(out + '/cycles/' + key + '.png');
  add('| ' + ['[' + key + '](cycles/' + key + '.png)', stats.idle ? '是' : '否',
    Math.round(info.setupMs), Math.round(info.firstFourMs), stats.textures, stats.geometries,
    (stats.memory.buffers / 1e6).toFixed(1), (stats.heap / 1e6).toFixed(1)].join(' | ') + ' |');
}
const waits = await load('waits/return'), repeat = await load('repeat/return'), { totals } = await load('pops/pops');
const { flight, errors } = await load('descent/report');
assert.deepEqual(errors, []);
const mb = k => (flight.writes.reduce((s, row) => s + row[k], 0) / 1e6).toFixed(1);
add('', '## 瑞亚航线', '', '两条航线均为 WebGPU 极致 2560 × 1440，分别记录，不合并跑分。', '');
for (const [dir, run] of [['waits', waits], ['repeat', repeat]]) {
  assert.ok(run.startSettled && run.fullRouteCompleted > 0);
  const { p95Ms, p99Ms, maxMs, over50 } = run.submissionGaps;
  add('[B4 折返 ' + dir + '](' + dir + '/return.json) · 原生，提交 ' + run.fullRouteSubmitted +
    '，完成 ' + run.fullRouteCompleted + '，提交间隔 P95/P99/最大 ' +
    [p95Ms, p99Ms, maxMs].map(t => t.toFixed(1)).join('/') + ' ms，超过 50 ms 共 ' + over50 + ' 次。', '');
}
add('[同姿态差分](pops/pop-worst.png) · 独立重绘 ' + totals.pairs + ' 对，等待地形像素占 ' +
  (100 * totals.waitingFraction).toFixed(2) + '%，过阈像素合计 ' + totals.changes + '。', '',
  '[400 km 至 12 m](descent/surface.jpg) · FSR 质量，网格和水面分别写入 ' + mb('grid') + ' / ' +
  mb('water') + ' MB，GPU 队列完成计数变化的观测间隔超过 50 ms 共 ' +
  flight.bands.reduce((n, b) => n + b.over50, 0) + ' 次。以上均非显示器呈现时间。', '',
  '[目录](catalogue.json) · [轨道](orbits.json) · [旧类型候选](type-reads.json) · [最近邻](neighbours.json) · [复测](similarity.json)');
await writeFile(out + '/README.md', lines.join('\n') + '\n');
