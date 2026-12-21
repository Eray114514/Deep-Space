# 行星生成对照工具

在仓库根目录用 PowerShell 和项目 Node 版本运行。使用新的目录，保留原始输出。以下命令串行执行，浏览器测量期间避免并行烘焙或其他 GPU 测试。脚本自行启动本地服务器。时间对照还需另记电源、后台负载、缓存状况和未测项。

```powershell
$d = 'test-results/planet-generation/' + (git rev-parse --short=8 HEAD)
node tools/planet-surveytest.js
node tools/planet-baseline.js $d
node tools/planet-compare.js $d
node tools/terrain-grid-replay.js > "$d/rhea-grid.log"
node tools/terrain-grid-replay.js --lovelace > "$d/lovelace-grid.log"

node tools/impact-shots.js "$d/sites" webgpu native "disk|rim|ground" --survey
node tools/impact-shots.js "$d/sample" webgpu native disk "--selection=$d/selection.json"
node tools/impact-shots.js "$d/blind" webgpu native disk "--selection=$d/blind.json"
node tools/impact-shots.js "$d/cycles" webgpu native disk --cycles

foreach ($name in 'waits','repeat','pops') {
  $mode = if ($name -eq 'pops') { '--lod-pops' } else { '--view-waits' }
  node tools/surface-shots.js --site basin --only B4 --return --renderer webgpu --width 2560 --height 1440 --query "quality=ultra&fsr=native" $mode --out "$d/$name"
}
node tools/rhea-scale-study.js 2500 --continuous --qhd --timings --smooth --uploads --views=p0
Copy-Item -LiteralPath 'test-results/universe-scale/rhea-continuous-qhd-p0/2500' -Destination "$d/descent" -Recurse
node tools/planet-report.js $d
```

## 怎么读结果

- `README.md` 汇总统计与原图。原始数字在同目录 JSON。基准使用正式目录、微调及游戏尺度投影。目录指纹涵盖生成参数，地形算法单独看提交、采样与回放。轨道审计检查包络，实际航行只抽测。旧类型清单按源码位置与模块归类，保留有歧义的通用字段，动态拼接键仍需人工核对。
- 全体可落地固态世界用同一把尺。每颗取 256 个等面积纬带的斐波那契方向，邻接用球面弦长最近六点的无向并集。局部导数在东西、南北各偏移约 500 m。连通水域、群系边界随分辨率变化。坑底占比、窄谷曲率、坡面裸露及裂隙或层理遮罩是代理量，不能推断事件总数或真实矿物。小地标另用撞击区机位和固定网格回放。
- `planet-similarity.js` 固定 20 个结构量的尺度，取归一化差的均方根。分区内精确找最近邻，另列同母星的所有配对。每区最近的 40 对、最接近的 12 对同母卫星、固定机位、极值、温度邻界等用两个经度起点各取 4,096 点。按两次距离的较大值筛查。阈值为 689a8e92 开发集 48 颗自身重采样差的经验 P95。入选表示值得看图，不能据此估算全银河重复率。轨道轮廓、亮度和材质仍须独立检查。
- 比较新版本时用 `node tools/planet-compare.js $d "$old/similarity.json"` 核对冻结指标。复拍相同天体时将 sample 的输入改为 `"--selection=$old/selection.json"`。自动重选的样本另存目录，避免混用。MW-0861 的四卫星按母星 ID 哈希顺序选自留出集，仅用于回归。日后如变更指标，旧版与新版都需重新测量。
- `sites` 跳过主页，从导航起点计至系统可用且帧号超过 10。跨星为调试直接切换和定位，另测四帧完成，未计完整跃迁动画。地面按 W 六秒。未空闲图只观察加载。循环看相同目标返回后的资源数和累计分配减显式销毁，浏览器缓存、GC、驱动及纹理字节需要另测。单次上涨不能诊断泄漏。
- 瑞亚折返记录提交和队列完成，重复同版用于估算波动。额外重绘的跳变检测独立运行。垂降使用 FSR 质量，折返原生。队列回调和请求动画帧频率都不能直接代表显示帧率。网格回放固定输入并比较五轮输出，两个场景的网格数不同，各自与原版比较。

## 固定航线与跨版本筛查

在原版先运行 `node tools/planet-transects.js "$old/routes"` 保存航线。如果原版没有该工具，将同一脚本复制到原版的 `tools/` 下运行。新版使用相同的方向和航向。下面的 `$old`、`$d` 指向原版、新版的两组目录，已各自跑过 `planet-baseline.js`。

```powershell
node tools/planet-compare.js $d "$old/similarity.json"
node tools/planet-migration.js $old $d
node tools/planet-transects.js "$d/routes" "$old/routes/routes.json"
node tools/planet-views.js "$d/views" "$d/routes/routes.json" . "1000,3000@24" webgpu
node tools/planet-views.js "$d/fallback" "$d/routes/routes.json" ordinary 1000 webgl
node tools/planet-landmarks.js "$d/quiz" "$d/routes/routes.json"
npm run test:planets
node tools/planet-journeytest.js
node tools/rock-profile.js
node tools/rock-flight-test.js "$d/published" --published
node tools/rock-flight-test.js "$d/slow" --published --slow
node tools/rock-flight-test.js "$d/blocked" --published --blocked
node tools/rockorientationtest.js $d
node tools/impact-shots.js "$d/cycles" webgpu native --cycles --residency
node tools/rhea-scale-study.js 2500 --continuous --qhd --timings --smooth --uploads --grids --layers --views=descent
```

- 瑞亚下降专项的 `--grids` 分开记录地形和水面后台任务。`compute` 为工作线程内计算，`elapsed` 还包括排在同一线程前方的任务和主线程收到结果前的等待。`--layers` 仅在航线计时和截图后，临时跳过岩石或植被的不透明颜色绘制。深度遮挡随之变化，差值不能相加。
- 航行专项从轨道开始，跨星系抵达卫星后用 G 接近、制动、着陆、步行、返航。星图选点、最后一段长距离下降、离舰和起飞使用调试接口。另跑连续下降，存档兼容由 Node 用旧存档的坐标和身份核验。
- 岩石专项三次独立冷启动。慢网仅限制扫描站，断站包括尺寸清单。缺少清单时通用尺寸会影响埋深和落点，不能用断站后的数量代替同清单的重复性。覆盖是大岩体投影并集，未扣除山体遮挡。离线轮廓对照需要本机有扫描包。
- 每轮跨星记录稳定时、再静止 10 秒和回收后的缓冲字节。按相同天体比较当前可达对象，并单列池中空闲和活动地块。显式创建减去销毁的累计值会包含已被垃圾回收的包装对象，上述统计均不代表驱动实际占用。

- `migration.json` 核对 ID、宿主、可着陆性和留出分区。原繁茂组、新繁茂组、原组同 ID 的新地表分开统计。按恒星系成对重采样 2,000 次，区间反映样本波动。用新版自身噪声 P95 再同时筛查两版，观察结论是否依赖阈值。
- 每条剖面沿大圆延伸 96 km，每 250 m 取原始高程。每 8 km 一段统计水面截断后的可见高差。实机默认 1360 × 768、原生极致。第四个位置参数筛选路线 ID，`3000@24` 表示前进 24 km，离地 3 km。路线中的 `views` 覆盖命令行机位，可选 `sun`（度）、`pitch`（弧度）、`hours`（固定时刻，优先于指定太阳高度）。
- 为单机位添加 `"track":[[24,1500,240,0],[0,40,240,180]],"walk":true` 可沿原大圆连续移动、折返并落地。每段给出相对该机位的终点公里数、净空米数、动画帧数和偏航角度。脚本设置相机和舰位，未模拟键鼠。用 `shots.json` 区分运动、停稳和超时，检查实际高度，停住时飞船仍受悬停控制。岩石锚点精确复测另用 `rock-flight-test.js`。
- 灰度匹配图用真实高度场统一光照，独立于浏览器。先看图写下 12 个 A/B/C 选项，再将答案连写作为 `planet-landmarks.js` 的第三个参数评分。换题组用环境变量 `LANDMARK_SERIES` 并更换输出目录。它只检查地标辨识，不能代替运动实拍。
