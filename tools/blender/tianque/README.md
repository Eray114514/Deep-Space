# 空间站外构与机库制作指南

## 从下一座站开始

先确定泊位中心、门洞尺寸、地坪、最大船体包络和允许转向的位置。以米为单位，门洞中心为局部原点，+Z 朝离港方向，+Y 朝上。远处环面可以共用站心坐标，舱门、传动件和检修通道保留泊位局部坐标。参考 [port.js](../../../src/station/port.js) 的 A01、B01。B01 只有特大型机库预留空间，不能拿它测试可开启门。

先留出航道、库房、门叶收纳槽和侧墙体积，再画外壳截面。把飞船、人员门和约一米高的栏杆放入同一镜头。百米宽的结构只有一圈螺栓时，远看很难判断它有多大。优先做受力点、管线起止和维护通道，再决定哪些面需要接缝。

环面、承重肋与伸缩槽在 [layout.py](layout.py) 的 `thermal_shield()` 中随截面放样，设备安装面保持在原基准高度。两站共用 [envelope.js](../../../src/station/envelope.js) 的漆面、金属粗糙度和近景接缝。扫描数据见[来源说明](../../../assets/station/SOURCES.md)。用 `SEAMS=0` 复拍同机位可单独检查涂层和实体结构。

新站沿用米制表面坐标和切线方向，结构分区随建筑走向建模。硬边、涂层和投影方向改变时拆开顶点。在分区量化前运行 [station-panels.mjs](../station-panels.mjs)，把连续板面的分类与角点写入 `_AXIS.w`：0 只保留实体接缝，±1～4 标明矩形板面的四角，正值还允许长伸缩缝；5 表示非矩形大板，仅允许长伸缩缝。检修盖整体须落在板内。门叶自带加强肋和压紧机构，使用 0。

## 可直接调用的部件

从 [fabrication.js](fabrication.js) 取 Fabricator 和调色板 P，从 [exterior-kit.js](exterior-kit.js) 取部件。下面的 drawBay 可直接在新站的 Trim 生成函数里调用。以下坐标相对于安装平面，+Z 朝外。零件会写进传入的网格批次，无需创建独立的运行时对象。

```js
import { pitched, servicePanel, cooler, ledge } from './exterior-kit.js';

function drawBay(f) {
  pitched(f, 0, 0, 0, -Math.atan2(3, 4), () => {
    servicePanel(f, -14, 0, 24, 14, 'access');
    servicePanel(f, 14, 0, 24, 14, 'spine');
    f.at(0, 21, 0, 0, () => cooler(f, 'header', 1));
  });
  ledge(f, 56, -7, 9);
}
```

| 部件 | 对接约定 |
| --- | --- |
| pitched | 在父坐标下平移并绕 X 轴旋转，弧度制。可和 f.at 的 Y 轴旋转嵌套。 |
| servicePanel | 宽至少 12 米、高至少 8 米。access 带提手和风口，spine 带双轨和压条。背面嵌入 0.24 米。 |
| cooler | 56 × 24 米安装面，前方留 4 米。core 是散热芯，header 是回流阀组，bypass 是旁通管。hand 取 1 或 -1 切换接口位置。先做背板和支撑，再安装模块。 |
| ledge | 参数依次为宽度、地坪高度、外侧栏杆的 Z 坐标。平台向内延伸 5.34 米，检查斜撑的下部净空。 |

[pier.js](pier.js) 只负责天阙港的安装位置、轴承和管线走向。外站可沿用组件，按新站截面重算锚点。跨公里重复的环面与连接臂则优先走 [districts.py](districts.py) 的模板和 [districts.js](../../../src/station/districts.js) 的实例批次。保持米制 UV、构件间距和固定件尺寸。避免按母体比例一起放大。不同支路可以交替使用不同功能的端件，保持同一条管路的接口连续。

## 容易出错的地方

- 坡面安装时先把前后截面换到同一坐标系。天阙港的外端轴心在 Z = −78 米，后缘在 −192 米，斜板起点距轴心向后 16 米，所以纵向跨度是 98 米。装配前算出平面法线，检查首尾两端。仅看中心可能漏掉半埋的盖板。
- 斜墙可以倾斜，人员走廊保持水平。管道在接头后截断，管箍沿管轴摆放，检查转角和镜像件。舱门全开与半开都从机内、机外及侧后方检查。
- 大面积喷漆面、裸金属、玻璃各用独立反射响应。背光下先看暗部是否还有遮蔽，再看远窗是否保持亮度。整面加蓝光会把哑光板和车削件变成同一种材料。
- 沿墙看细长阴影时，用同一光位和视角对比。优先检查每个阴影像素覆盖多少米、接收面斜率和级联过渡。剔除投影物只判断光空间 XY 包围盒，远处的物体仍会投影到近处。
- 动态件单独分组。固定外构、可动门叶和仓库分别烘焙。按实际相机和飞行路径提前加载。用同一组飞行机位测实际呈现帧，记录 P95，避免同时开其他 GPU 任务。

## 构建和检查

在仓库根目录执行，使用 Blender 5.3 和项目 npm 依赖。首次构建按 [build.py](build.py) 文件头的顺序生成全部包。机库和仓库分别运行 [hangar/build.py](hangar/build.py) 及其 `-- --store` 模式。生成目录在 assets-src/station，游戏只读 assets/station。

已有完整生产缓存，只改赤道、居住和工业三环的表面截面且保留设备锚点时，可增量重建三环：

```sh
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py -- --bands
node tools/blender/tianque/pack.mjs crown orbital residential industrial commercial
node tools/station-shots.js arc,skin,quay,darkQuay
```

只改 A01 固定细节时可增量执行以下命令。改了 A01 外壳还要打包 orbital，改了门叶、全局涂层或共用截面就重新完整烘焙。增量模式不会更新全站的 Blender 场景文件。

```sh
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py -- --a01
node tools/blender/tianque/pack.mjs a01
node tools/stationtest.js
node tools/station-shots.js plinth,buttress,sink,ventral,grazing,skimming,darkLimb,bayFront
node tools/station-departuretest.js
```

截图脚本接受 WIDTH、SHOT_OUT、TEST_RENDERER。设置 BENCH_FRAMES=200 可在相同机位锁定自适应档位，统计呈现帧。另设 BENCH_A01 为 Git 提交号时只替换 A01 资产，适合隔离模型成本。对比整条渲染路径还要单独保留旧渲染器的基线。离港测试设置 LAP=2 可以从外、内两条路径检查高速显隐。发布前运行 `npm run build:pages` 和 `node tools/packedassettest.js`，确认分片能还原原始模型。
