# 空间站外构与机库制作指南

## 尺度从哪里来

远看像巨构，靠的是每一档尺寸都有东西，中间不断档。从几公里的大形，到几百米的板块和设备段，再到几十米的机器和几米的栏杆，一档接一档。缺了哪一档，看起来就像能摆在桌上的模型。天阙港按四档铺：

1. **骨架**：塔、环、连接臂、航站楼，用长构件搭出来，一眼看得出怎么受力、怎么连。塔芯是管束、立柱和环箍，太阳能板是一根横梁挑着两片平板。
2. **设备段和外皮**：一公里长的重复段，沿骨架成排铺。设备段是机器、街道和桁架，外皮是装甲板、散热井和管沟。**它们最大的面从轨道上就一直画着**，标题画面的层次全靠这一档。
3. **近处的分段**：板缝、舱盖、管线、百叶，几公里内出现。
4. **小件**：几米到几十米的设备、舱室、栏杆、桅杆，只铺在泊位周围，玩家会贴近的地方。

几条踩过坑的结论：

- 先看标题画面和 20 公里外，再看几公里，最后才贴近。小件在标题画面里一件都不会画，靠它补不出远景的细节。
- 每次都看白天。夜里有灯光拉开层次，什么都好看。
- 船壳、机器、暗槽用三种明度。机器和船壳同色，白天就像一整块浇出来的混凝土。
- 灯窗只放在有人住、有人工作的地方。拿灯代替结构，会显得又空又重复。
- 不要做“巨大却长得像小零件”的东西，比如直径几十米的圆盘配一圈螺栓。也不要把塔端的所有面收到一个尖。
- 外皮相邻板的深浅要靠近，反差留给机器，否则船壳会变成棋盘格。

## 从下一座站开始

先确定泊位中心、门洞尺寸、地坪、最大船体包络和允许转向的位置。以米为单位，门洞中心为局部原点，+Z 朝离港方向，+Y 朝上。远处环面用站心坐标，舱门、传动件和检修通道保留泊位局部坐标。参考 [port.js](../../../src/station/port.js) 的 A01、B01。B01 只有特大型机库的预留空间，不能拿它测试可开启的门。

先留出航道、库房、门叶收纳槽和侧墙体积，再画外壳。给 Shop 设 `free(p)`，小件的包围盒碰到航道时就不会放下。

## 各文件的分工

| 文件 | 内容 |
| --- | --- |
| [layout.py](layout.py) | 环、连接臂、航站楼、码头塔的骨架 |
| [spine.js](spine.js)、[fabrication.js](fabrication.js) | 中央塔 |
| [causeway.py](causeway.py)、[transfer.py](transfer.py)、[cladding.py](cladding.py) | 干线、接驳轨道、骨架上的护板 |
| [districts.py](districts.py) | 设备段，一段约一公里 |
| [plating.py](plating.py) | 外皮，1000 × 500 米一段，五档漆色 |
| [mounts.py](mounts.py) | 设备段、外皮和小件各放在哪里，剔除看不见的 |
| [gatehouse.py](gatehouse.py) | A01、B01 的门楼 |
| [gatefront.py](gatefront.py) | A01 门楼的正面：连贯的厚墙、门圈、坡道、大门外侧的装甲。门缝的咬合齿形（`TEETH`、`REACH`）要和 `hangar/threshold.py` 的 `leaf` 一致 |
| [armour.py](armour.py) | 门楼用的凸体、倒角、板列、开口、灯和字 |
| [kit.py](kit.py) | 小件库。每件画在自己的安装面上，X 沿行，Y 跨行，Z 朝外 |
| [dressing.py](dressing.py) | 门楼和泊位的小件怎么成行 |
| [rays.py](rays.py) | 烘焙遮蔽和灯光，也用来找船壳上的空位 |
| [hangar/](hangar/) | A01 机库 |
| [interior/](interior/) | A01 仓库、气密门、门两侧的墙和调度台，以及它们的灯光 |

外皮不手工摆。`mounts.py` 从船壳上方打射线，找出没有设备段的空位，再在每块空位里放下最大的矩形。所以改过船壳后要重新落座，旧的位置会悬空或埋进去。

航站楼泊位剩下的空面由 `mounts.py` 的 `sheathe` 补装甲板片：先用一张 8 米的射线网格一次找出所有空位，再放整张板，最后放错开半格的短板。逐件打射线会慢几十倍，不要改回去。

加一种小件时，在 `kit.py` 写函数并登记到 `PARTS`（名字、函数、参数、长、宽、安装方式），再在 `dressing.py` 选它出现的场合。`body` 层放远处也要看见的体块，`trim` 层放中距离的分段，`fine` 层放人手能碰到的东西。

门楼的浅色墙板用 `armour.py` 的 `lapped` 铺：每条板列拆成 4～18 米高的长条，长短错缝、前后叠压，同一高度的条带绕过转角保持连续。整张同色大板看着像塑料件，在大板上撒小方块看着像贴瓷砖，两种都试过。抬高的板必须有侧壁，否则从侧面能看穿。有字的墙和跑道保持平整。

设备沟的位置默认随机。门楼这类近处要看的面用 `channels` 给出每条沟的高度范围，同一组高度写给相邻的面，沟就会绕过转角连成一线。孤零零贴在大平板上的零件像贴纸，要么成行，要么收进沟里。长件放不下的地方由 `FILL` 里的短件补齐，加新的长件时也给它配一个短的。

`fittings` 包把所有小件的位置合成 `kit.bin`：先是数量 n（Uint32），再是位置 Float32×3n、朝向 Int16×4n，最后每件 4 字节：类型、坐标系（0 固定，1 随居住环旋转）、明暗、工作灯照度。由 [fittings.js](../../../src/station/fittings.js) 分格、按距离分层显示。

设备段和外皮共用 `districts.bin`：每行 14 个 Float32，依次是类型、坐标系、三条轴、位置。由 [districts.js](../../../src/station/districts.js) 显示，里面的 `skin` 和 `types` 必须等于 `districts.py` 的 `SKIN` 和 `BAYS`。每帧要扫过十几万段，改循环后量一下耗时。

## 容易出错的地方

- 小件只在安装面朝外的一侧露出来。合并总成前会剔除埋进其他凸体的小件，所以体块要先登记完再合并。
- 斜墙可以倾斜，人员走廊保持水平。舱门全开与半开都从机内、机外及侧后方检查。
- 大面积漆面、裸金属、玻璃各用独立的反射响应。背光下先看暗部是否还有遮蔽，再看远窗是否保持亮度。
- 沿墙看细长阴影时，用同一光位和视角对比。
- 动态件单独分组。固定外构、可动门叶和仓库分别烘焙。

## 构建和检查

在仓库根目录执行，使用 Blender 5.3 和项目 npm 依赖。生成目录在 assets-src/station，游戏只读 assets/station。

量化、封缝、灯位表和小件摆放的打包代码在 `../station-pack.mjs`，和镇海船坞共用；设备段目录 `districts.glb` 与小件目录 `kit.glb` 两座站也共用一份，改目录时两站都要重新看。

```sh
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py
node tools/blender/tianque/pack.mjs
node tools/blender/tianque/lamps.mjs
```

只改一部分时用 `-- --only=A01,Passenger`，几组可以同时跑，然后打包受影响的包。改过船壳要按顺序往下走，后一步读前一步的结果：

1. 重建那几件，比如 `Passenger`。
2. `SeatPassenger`：设备段和外皮在这件上重新落座。
3. `Mounts`：汇总所有落座，剔除看不见的，写出 `districts.bin`。
4. `SmallPassenger`：在泊位上重铺小件。
5. 打包，最后总要带上 `fittings`。
6. 跑 `lamps.mjs`：把大总成上的灯汇总成 `lamps.bin`，十几公里外由光点代替灯具（`src/station/far-lamps.js`）。漏跑会被 `stationtest` 拦下。

| 总成 | 要打的包 |
| --- | --- |
| A01、B01 | a01、b01、orbital、fittings |
| Passenger、Capital、Freight、Train | terminals、orbital、fittings |
| Spindle | interchange、crown |
| Equator | commercial、crown |
| Residence、Works | residential、industrial、orbital |
| Bays（单段是 `District5`） | districts |
| Kit（可拆成 `Kit0/3` 等） | kit |

机库在 [hangar/](hangar/)，仓库、气密门和调度台在 [interior/](interior/)，两处共用一套建模、材质和烘焙代码，做法和命令见各自的 README。检查：

```sh
node tools/stationtest.js
node tools/blender/tianque/hangar/hangartest.js
node tools/station-shots.js
node tools/station-departuretest.js
```

截图脚本接受 WIDTH、SHOT_OUT、TEST_RENDERER。离港测试设置 LAP=2 可以从外、内两条路径检查高速显隐。发布前运行 `npm run build:pages` 和 `node tools/packedassettest.js`：构建会把模型压缩、切片，这个测试确认能还原，并列出实际要下载多少。
