# 镇海船坞建模管线

居里星 340 km 轨道上的第二座空间站。整站由脚本生成，没有手工 `.blend`；改外观就改这里的 Python，再重建、打包。

造型是“爪式船坞”，长约 110 km、宽约 52 km，全用直线、刀片和三角形，和天阙港的环形区分开：

- **王冠**：朝天顶一侧的截角三角形城区，中间是二十公里高的指挥塔，三面各伸出一根翼梁，根部是散热板，外段是光伏板。
- **三条建造臂**：各约 70 km，从王冠的三条短边垂下，向行星方向合拢，肘部用系梁拉成三角。每条臂的托架里有一艘主力舰（两艘在建，一艘完工）。
- **发射轨**：沿中轴指向行星，隔一段有一座站房。
- **三座港堡和舾装码头**：挂在王冠下方、两臂之间。玩家泊位 D04 在正对 0 号臂的港堡上，两座码头墩夹出一条峡谷，尽头是门。

## 三层细节

远看不能只剩光滑的大壳，近看也不能只有大板，所以每个部件分成几层，各管一段距离：

| 层 | 内容 | 什么时候画 |
| --- | --- | --- |
| `_Shell` | 大形，以及几十到几百米的板块、凹井、设备段 | 一直画 |
| `_Trim` | 管线、舱室、窗、栏杆、灯、名牌 | 约 340 km 以内 |
| `zhenhai-districts.bin` | 天阙港的重复设备段（`assets/station/districts.glb`）摆在哪里 | 约 30 km 以内 |
| `zhenhai-kit.bin` | D04 周围的小件（`assets/station/kit.glb`）摆在哪里 | 几公里以内 |

生成器里往 `Soup` 本身写就进 `_Shell`，往 `works.fine(s)` 写就进 `_Trim`。几十米以上的板和体块必须写进前者，否则远景会变空。

## 一次完整重建

前两步不需要显卡，烘焙和铺设用 Blender 的射线。标了“分两路”的步骤可以按部件名拆开同时跑。

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\5.3\python\bin\python.exe" tools/blender/zhenhai/forge.py
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/bake.py
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/dress.py -- seat Crown,Pylons,Sail,Ties,Cradles,HullA,HullB,HullC,Arm0,Arm1,Arm2,Rail,Keep0,Keep1,Keep2
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/dress.py -- gather
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --python-exit-code 1 -P tools/blender/zhenhai/dress.py -- small
```

```powershell
node tools/blender/zhenhai/pack.mjs
```

```powershell
node tools/yardtest.js
```

1. `forge.py`：四个进程生成网格，写到 `assets-src/zhenhai/raw/`（不进 git）。全站约一分半钟。
2. `bake.py`：逐角点算天空可见度和工作灯照度，写到 `assets-src/zhenhai/bake/`。可以带 `-- Crown,Rail` 只烘一部分，能分两路。
3. `dress.py seat`：在大面上找设备段的位置，能分两路。`gather` 汇总，去掉埋在别的板下面的和挡住 D04 航道的。`small` 铺 D04 周围的小件，要在 `gather` 之后跑。
4. `pack.mjs`：打包成 GLB，并写灯位表和避障盒。可以只写要更新的包名，例如 `node tools/blender/zhenhai/pack.mjs harbour berths lamps`。
5. `yardtest.js`：检查网格完整、泊位和进出港航道没有东西挡着、灯位表和模型一致。

改了某个部件的形体，要从第 1 步起重跑那个部件；它在 D04 附近或挡得住别处的光时，邻近部件也要重烘。

成品在 `assets/zhenhai/`：

| 文件 | 内容 |
| --- | --- |
| `zhenhai-frame/arms/harbour.glb` | 大形：王冠、塔、翼、轨道；三条臂、托架和船；三座港堡 |
| `zhenhai-city/rail/ways/ships/berths.glb` | 上面各部分的细件，以及 D04 门框和两扇门叶的外半 |
| `zhenhai-districts.bin`、`zhenhai-kit.bin` | 重复设备段和小件的位置 |
| `zhenhai-lamps.bin` | 十几公里外代替灯具的光点（`src/station/far-lamps.js`） |
| `zhenhai-bounds.bin` | 每两公里一格的避障盒，自动驾驶和远航用 |
| `hangar.glb`、探针、贴图和步行数据 | D04 内部，见[机库管线](hangar/README.md) |

## 文件分工

- `layout.py`：部件清单、机位和 D04 门洞中心。坐标系 +Z 指向行星，+Y 是 D04 里飞行员的上方，+X 右舷，单位米。
- `crown.py` 王冠和舾装码头，`tower.py` 指挥塔和三根翼，`rail.py` 发射轨，`arms.py` 建造臂、系梁和托架，`hulls.py` 三艘主力舰和货船。
- `harbour.py`：港堡。墙体分层叠起来，每层用途不同；两座码头墩和头部的导航光柱、门外的拱形罩、停机坪两侧、门前舞台、控制桥也在这里。
- `craft.py`：甲板上的小艇、牵引车、停机位、廊桥和护栏。
- `berth.py`：D04 门框、外坪和门叶。以门洞中心为原点（+Z 朝外、+Y 朝上），和 `src/station/port.js` 的 `D04` 共用坐标系。
- `works.py`：上面各文件共用的做法。`bank` 给一个面铺板、开井、装百叶，`storeys` 是成层的窗，`house` 是甲板上的房子，`plaque` 是名牌，`flood` 是工作灯。
- `kit.py`、`surfaces.py`：几何工具、调色板和小构件。`shutter.py`：门叶装甲和锁紧机构，机库也用它，改动后两边都要重建。
- `../station-pack.mjs`：两座站共用的打包代码。

## 看效果

最快的是 `node tools/station-lab.mjs <输出目录> hero,keep:night,gate`：不启动游戏，用游戏的渲染器和材质直接出图，五秒就绪，每张约两秒。机位和 `station-shots.js` 相同，后面加 `:night` 看夜面，也可以给一个 json 自定机位（见脚本开头）。星球背景和调色是简化的，最终以游戏截图为准。

只看刚生成、还没烘焙的形体，图在 `test-results/zhenhai/preview/`：

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b -P tools/blender/zhenhai/look.py -- hero,crown,keep
```

机位在 `layout.py` 的 `CAMERAS`，后面再写部件名就只看那几件。预览没有遮蔽、窗格、污渍和名牌文字，只用来判断体量和节奏，最终以游戏截图为准：

```powershell
$env:PORT='zhenhai'; node tools/station-shots.js hero,orbit,crown,claw,keep,basin,gate,open,hall
```

`$env:TIME` 可以改时刻：0 从王冠一侧照亮，21 门区有直射光，24 行星全食。开发服用 `?scene=station&port=zhenhai` 到站外，`?scene=hangar&port=zhenhai` 到机库；`?twinport=1` 用天阙的模型代替船坞，供排查多站逻辑。

流程测试：`node tools/station-approachtest.js` 按星历检查航路，`node tools/station-routetest.js` 在浏览器里往返两座站，`node tools/station-inputtest.js` 检查选站、触屏和下载中断。

## 涂层和名牌

每个多边形带一个 `(r, g, b, kind)`，含义和天阙港相同，由 `src/station/finish.js` 画。名牌是 `kind = 4 + 行号`，行号对应 `src/station/zhenhai-surfaces.js` 的 `LEGENDS`，只有 0–7 行能用在户外。新增或改行时，`works.plaque` 里的宽高比要一起改。

## 改动 D04 门区时要同步的地方

门洞宽 100 m、高 32 m，中心在站体坐标 `(210, -5700, 1910)`。尺寸、门槛高度和净空同时写在 `berth.py`、`harbour.py`、`src/station/port.js` 的 `D04` 和 `hangar/`；门洞中心同时写在 `layout.py`、`bake.py`、`dress.py` 和 `src/station/zhenhai.js`。外坪延伸到 z = 210 m，进港航路从两条臂之间转入门轴，改完跑 `yardtest.js`。
