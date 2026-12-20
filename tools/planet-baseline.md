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
