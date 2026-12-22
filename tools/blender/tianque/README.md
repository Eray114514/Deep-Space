# 空间站外构与机库制作指南

## 尺度从哪里来

大形和细节要同时成立。只有大形，百米宽的外壳看上去就像桌面模型；只有零件，体量又会散掉。天阙港按三层铺：

1. **大形**：少数几块连贯的凸体，轮廓远看就认得出。门口层层收进去，左右不对称。
2. **装甲**：每个面按横向板列切开，板缝是真实的沟。相邻板列有高低、深浅和漆色差别。
3. **小件**：几米到几十米的设备、管线、舱室、栏杆、桅杆，沿板列之间的设备沟、屋脊平台和侧墙走廊成行排列，靠近后还有更细的一层。

不要做“巨大却长得像小零件”的东西：直径几十米的圆盘配一圈螺栓，会让整座港口缩成桌上的机器。塔端也一样，所有面收到一个尖就成了小锥子，要分级后退，露出楼层，最后落在细桅杆上。小件和外壳用同一种漆，靠光影读出来，颜色只留给灯。

## 从下一座站开始

先确定泊位中心、门洞尺寸、地坪、最大船体包络和允许转向的位置。以米为单位，门洞中心为局部原点，+Z 朝离港方向，+Y 朝上。远处环面用站心坐标，舱门、传动件和检修通道保留泊位局部坐标。参考 [port.js](../../../src/station/port.js) 的 A01、B01。B01 只有特大型机库的预留空间，不能拿它测试可开启的门。

先留出航道、库房、门叶收纳槽和侧墙体积，再画外壳。给 Shop 设 `free(p)`，小件的包围盒碰到航道时就不会放下。

## 各文件的分工

| 文件 | 内容 |
| --- | --- |
| [armour.py](armour.py) | 凸体、倒角、板列、开口（楼层、设备沟、小泊位）、灯和字 |
| [gatehouse.py](gatehouse.py) | A01、B01 的门楼 |
| [terminal.py](terminal.py) | 三座航站楼和码头塔 |
| [spindle.py](spindle.py) | 中央塔、三道环的固定部分、列车 |
| [rings.py](rings.py) | 环体的标准段，运行时按 `districts.bin` 摆放 |
| [kit.py](kit.py) | 小件库。每件画在自己的安装面上，X 沿行，Y 跨行，Z 朝外 |
| [dressing.py](dressing.py) | 小件铺在哪里：设备沟、平台、侧墙、屋脊 |
| [rays.py](rays.py) | 烘焙遮蔽和灯光 |
| [apron.js](apron.js)、[lock-equipment.js](lock-equipment.js) | 可动门叶和门框里的传动件 |
| [hangar/](hangar/) | A01 机库和相连的仓库 |

加一种小件时，在 `kit.py` 写函数并登记到 `PARTS`（名字、函数、参数、长、宽、安装方式），再在 `dressing.py` 选它出现的场合。`body` 层放远处也要看见的体块，`trim` 层放中距离的分段，`fine` 层放人手能碰到的东西。

设备沟的位置默认随机。门楼这类近处要看的面用 `channels` 给出每条沟的高度范围，同一组高度写给相邻的面，沟就会绕过转角连成一线。孤零零贴在大平板上的零件像贴纸，要么成行，要么收进沟里。长件放不下的地方由 `FILL` 里的短件补齐，加新的长件时也给它配一个短的。

`fittings` 包把所有小件的位置合成 `kit.bin`：先是数量 n（Uint32），再是位置 Float32×3n、朝向 Int16×4n，最后每件 4 字节：类型、坐标系、明暗、工作灯照度。坐标系 0 固定不动，1 随居住环旋转，2+k 属于第 k 种环段。游戏端由 [fittings.js](../../../src/station/fittings.js) 分格、按距离分层显示。

## 容易出错的地方

- 小件只在安装面朝外的一侧露出来。合并总成前会剔除埋进其他凸体的小件，所以体块要先登记完再合并。
- 斜墙可以倾斜，人员走廊保持水平。舱门全开与半开都从机内、机外及侧后方检查。
- 大面积漆面、裸金属、玻璃各用独立的反射响应。背光下先看暗部是否还有遮蔽，再看远窗是否保持亮度。
- 沿墙看细长阴影时，用同一光位和视角对比。
- 动态件单独分组。固定外构、可动门叶和仓库分别烘焙。

## 构建和检查

在仓库根目录执行，使用 Blender 5.3 和项目 npm 依赖。生成目录在 assets-src/station，游戏只读 assets/station。

```sh
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py
node tools/blender/tianque/pack.mjs
```

只改一部分时用 `-- --only=A01,Passenger`，然后打包受影响的包和 `fittings`。环段叫 `Spans`，小件库叫 `Kit`，`Kit0/3`、`Kit1/3`、`Kit2/3` 可以同时跑。

| 总成 | 要打的包 |
| --- | --- |
| A01、B01 | a01、b01，以及 orbital |
| Passenger、Capital、Freight、Train | terminals、orbital |
| Spindle | interchange、crown |
| Equator | commercial、crown |
| Residence、Works | residential、industrial，以及 orbital |
| Spans | districts |
| Kit | kit |

机库和仓库分别运行 [hangar/build.py](hangar/build.py) 及其 `-- --store` 模式。检查：

```sh
node tools/stationtest.js
node tools/blender/tianque/hangar/hangartest.js
node tools/station-shots.js
node tools/station-departuretest.js
```

截图脚本接受 WIDTH、SHOT_OUT、TEST_RENDERER。离港测试设置 LAP=2 可以从外、内两条路径检查高速显隐。发布前运行 `npm run build:pages` 和 `node tools/packedassettest.js`，确认分片能还原原始模型。
