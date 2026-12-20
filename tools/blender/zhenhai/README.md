# 镇海船坞建模管线

居里星 340 km 轨道上的第二座空间站。整站是脚本生成的硬表面模型，没有手工 `.blend`；改外观就改这里的 Python，再重建、打包。

造型是"爪式船坞"，全长约 100 km、宽约 30 km，用三角形、刀片和直线，和天阙港的环形区分开：

- **王冠**：朝天顶一侧的截角三角形城区，上面立着双片指挥帆和三片后掠散热帆。
- **三条建造臂**：各约 70 km，直杆加硬关节，从王冠三条短边垂下，向行星方向合拢；肘部由三根系梁拉成三角。每条臂的托架里有一艘主力舰船体（两艘在建，一艘完工）。
- **发射轨**：双轨加一串加速环，沿中轴指向行星，尖端在 81 km 处。
- **三座港堡**：挂在王冠下方、两臂之间，机库长廊两端有货运仓、低温储罐、轨道站和升降塔。玩家泊位 D04 在正对 0 号臂的港堡上。

## 一次完整重建

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/build.py
```

```powershell
node tools/blender/zhenhai/pack.mjs
```

全量烘焙加打包约十几分钟。中间产物在 `assets-src/zhenhai/build/`（不进 git），成品在 `assets/zhenhai/`：

| 文件 | 内容 |
| --- | --- |
| `zhenhai-crown.glb` | 王冠、指挥帆、散热帆、系泊塔 |
| `zhenhai-arms.glb` | 三条建造臂、系梁、发射轨 |
| `zhenhai-hulls.glb` | 三艘主力舰船体和托架 |
| `zhenhai-keeps.glb` | 三座港堡 |
| `zhenhai-gate.glb` | D04 泊位门区和两扇门叶的外半 |
| `zhenhai-lights.bin` | 航行灯、泛光灯、工作灯的光点表 |
| `apron.png` | D04 外坪接触遮蔽、暖光和冷光照度 |
| `hangar.glb`、探针、贴图和步行数据 | D04 内部，见[机库管线](hangar/README.md) |

单个文件不能超过 Cloudflare Pages 的 25 MiB 上限，打包脚本在 23 MiB 处报错。

## 文件分工

- `kit.py`：几何工具。`Soup` 收集带涂层的多边形、烘焙用的泛光灯和光点；`Frame` 是贴在任意平面上的工作坐标系；`loft` 把一串截面环蒙成外壳，每块蒙皮以 `Patch` 交给回调去铺装甲、开槽、装窗。
- `surfaces.py`：调色板和外观构件（局部盖板、玻璃幕墙、管沟、桁架、货柜堆、倒角体块）。
- `envelope.py`：沿建造臂截面放样连续蒙皮、承重肩和滑动关节；王冠底面沿发射轨放射展开，臂根井口在 `yard.py` 留空。
- `yard.py`：总体布置。坐标系 +Z 指向行星，+Y 是 D04 泊位里飞行员的上方，+X 右舷，单位米。每个函数产出一个装配体。
- `gate.py`：D04 外门、管制廊桥、服务吊机和停机坪。以门洞中心为原点（+Z 朝外、+Y 朝上），和 `src/station/port.js` 里的 `D04` 记录共用同一坐标系。
- `shutter.py`：门叶装甲、锁紧机构和灯带的共用轮廓。改动后要分别重建外观和机库。
- `build.py`：三角化 → 全站遮挡体 → 逐角点烘焙天空可见度和固定泛光灯照度 → 写出顶点流。D04 外坪另有 1024 × 512 的平面光照贴图，覆盖整个 420 × 210 m 停机坪。
- [共用外壳材质](../../../src/station/envelope.js)：使用米制坐标，涂层与划痕取自[扫描数据](../../../assets/station/SOURCES.md)，检修盖接缝和伸缩缝随像素覆盖逐渐淡出。改扫描通道时运行 `node tools/blender/pack-station-finish.mjs`。
- `pack.mjs`：先按连续板面面积和宽度[标记接缝范围](../station-panels.mjs)，再按网格定点量化（巨构 4 km 格、1/8 m；港堡 1 km 格、1/32 m），meshopt 压缩成 GLB。运行时 `src/station/zhenhai.js` 还原坐标并保留第四个切线字节中的标记。

## 看效果

改形体时不必每次进游戏，先出 Blender 预览图（输出到 `test-results/zhenhai/preview/`）：

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/build.py -- --preview --eevee --shots hero,crown,keep
```

- `--preview` 跳过遮蔽烘焙；`--eevee` 用 EEVEE 出图，每张约一秒（不加则用 Cycles）；`--only A,B` 只建列出的装配体（此时不写出任何资产）；`--shots` 的机位在 `yard.py` 的 `CAMERAS`。
- 完整构建过一次后，单改门区可在 Blender 命令末尾加 `-- --berth`，然后 `node tools/blender/zhenhai/pack.mjs gate`。仍会收集全站灯位和遮挡体，只重烘 D04 自身的受光。改变周边建筑受光时要全量构建。
- 环境变量 `ZH_BLOCK=1` 只建白模体量，用来先定轮廓。
- 预览图只用来判断体量和节奏。材质、窗、条纹、标识都是游戏里的着色器画的，预览里的米色块是玻璃幕墙、白色方块是喷字。最终效果以游戏截图为准。

母星系默认有两座站。从天阙港离港后按 `M`，选「镇海船坞 D04」，自动导航停稳后按 `L`。开发服可用 `?scene=station&port=zhenhai` 到站外或 `?scene=hangar&port=zhenhai` 到机库。`?twinport=1` 用天阙模型代替船坞，供排查多站逻辑。

```powershell
$env:PORT='zhenhai'
$env:TIME='21'  # 0 从王冠一侧照亮，21 门区有直射光，24 行星全食
node tools/station-shots.js orbit,hero,root,race,arm,hull,keep,apron,door,panel,siding,open,inside,hall,floor
node tools/station-departuretest.js
```

两站都可用 `node tools/station-shots.js seamStudy` 近看检修盖。设 `SEAMS=0` 复拍相同机位，检查关闭着色器细缝后的漆面和实体接缝。`node tools/station-approachtest.js` 按星历检查航路；`node tools/station-routetest.js` 在浏览器中从天阙港出发，往返两座站；`node tools/station-inputtest.js` 检查小屏选站、触屏和鼠标中止导航，以及机库下载中断后重新导航。

## 涂层编码

每个多边形带一个 `(r, g, b, kind)`。`kind` 决定着色器分支（`src/station/zhenhai-finish.js`）：

| kind | 含义 |
| --- | --- |
| 0 | 涂漆钢板 |
| 0.25 | 裸钢 |
| 0.5 | 深色复合材料 |
| 0.75 | 隔热箔 |
| 1 | 玻璃幕墙（窗格和亮灯由着色器按米制坐标画） |
| 2 | 散热板（r 通道是温度） |
| 2.5 | 光伏板 |
| 3 | 警示斜纹 |
| 4 + n | 模板喷字，n 是 `src/station/zhenhai-surfaces.js` 里 `LEGENDS` 的行号 |
| -1 / -2 / -10 | 灯带 / 灯具镜片 / 闪烁信标 |

新增喷字：在 `LEGENDS` 里加一行（最多 16 行），模型里用 `gate.stencil()` 或带 `uv` 的 `Soup.add()`，四边形宽高比要和该行的 `aspect` 一致。

## 改动 D04 门区时要同步的地方

门洞尺寸、门槛高度、净空体积在三处必须一致：`gate.py`、`src/station/port.js` 的 `D04`、`hangar/` 的机库模型。门洞中心在站体坐标的位置 `(210, -5700, 1910)` 同时写在 `yard.py` 的 `GATE` 和 `src/station/zhenhai.js` 的 `GATE`。门洞宽 100 m、高 32 m，外坪延伸至 z = 210 m，离港时船尾和追尾镜头都要越过外沿。进港航路从两条臂之间转入门轴；改动臂架和系梁时也要检查 `D04.fairway`。
