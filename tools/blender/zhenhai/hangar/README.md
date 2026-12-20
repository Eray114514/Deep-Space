# 镇海船坞 · 机库 D04 生产线

玩家机库 D04 的完整内部：Python 程序化建模 → 细分 → Cycles（OptiX）顶点色全局光照烘焙 → 反射探针 → meshopt 打包。运行时由 `src/station/zhenhai-hall.js` 加载。

所有坐标都是泊位局部坐标：原点在外门平面的门洞中心，+Z 朝站外，+Y 向上，单位米（Blender 里是 `(x, -z, y)`，换算在 `stage.py`）。

## 命令

需要 Blender 5.3（带 OptiX 设备）和仓库的 npm 依赖。地坪贴图已随包提供，只有重新加工扫描素材时才需要 Python 和 Pillow。都在仓库根目录运行。

```sh
BLENDER="C:/Program Files/Blender Foundation/Blender 5.3/blender.exe"

# 1. 只建模，渲染 Cycles 审图（不带名字就是全部机位）→ test-results/zhenhai/hangar/cycles-*.jpg
"$BLENDER" -b -t 10 --python-exit-code 1 -P tools/blender/zhenhai/hangar/build.py -- --shots pad,store --samples 96

# 2. 完整烘焙：细分 → 主灯 GI → 警示灯 → 门洞天光 → AO → 探针（GPU 空闲时约 5 分钟）
"$BLENDER" -b -t 10 --python-exit-code 1 -P tools/blender/zhenhai/hangar/build.py -- --bake
#    --draft 用低采样快速走通（约 2 分钟）；--probe 只重渲反射探针

# 3. 打包成游戏用的 GLB（每个文件 < 22 MiB，超了自动拆包）
node tools/blender/zhenhai/hangar/pack.mjs

# 4. 浏览器里检查运行时材质 → test-results/zhenhai/hangar/web-*.jpg
node tools/blender/zhenhai/hangar/preview.mjs pad,outlook,store
node tools/blender/zhenhai/hangar/preview.mjs pad --webgpu     # 同机位对比 WGSL 与 GLSL
```

`preview.html` 也可以直接用 `npm run dev` 打开：
`http://127.0.0.1:8000/tools/blender/zhenhai/hangar/preview.html?view=outlook&aperture=1&sun=0.3,0.25,0.92`
（WASD/QE 移动，按住鼠标拖动转向；参数见文件头注释）。

## 文件

| 文件 | 内容 |
| --- | --- |
| `plan.py` | 机库基准尺寸（地板、墙、门洞、屋架、侧间、停机坪）。 |
| `kit.py` | 几何工具箱：型钢、管、板、车削体、文字、灯具登记、行走障碍登记；调色板和 finish 编号。 |
| `stage.py` | Blender 场景：坐标换算、Cycles 设置、审图/烘焙两套材质、灯光、审图机位。 |
| `shell.py` | 壳体：地坪、承压拱架、吊车梁、侧墙、侧间、分层顶棚和线性灯组。 |
| `portal.py` | 门墙：门框、门楣、门槛、门坑、门袋和两扇内半门 `DoorUpper` / `DoorLower`，装甲轮廓与外门共用 `../shutter.py`。 |
| `aft.py` | 后墙：货运闸 C1、挑出的玻璃调度室、楼梯塔、货梯、后廊。 |
| `fitout.py` | 侧墙走道与楼梯、管线、钠灯泛光、分区编号、屋面风管桥架。 |
| `crane.py` | 双梁桥式起重机 QD-04（小车和吊钩停在飞行走廊之外）。 |
| `bays.py` | 东侧备件库、西侧燃料/冷却站。 |
| `apron.py` | 回转停机坪、标线、电缆沟、系留环、脐带臂和地面设备。 |
| `deck.py` | 独立运行 `python tools/blender/zhenhai/hangar/deck.py`，从 Poly Haven 下载两套扫描素材，生成 `deck.jpg` 和 `deck-normal.jpg`。 |
| `parts.py` | 共用小件：栏杆、楼梯、爬梯、阀门、桶、托盘、泛光灯、标牌等。 |
| `walk.py` | 步行平面（`zones` / `blocks` / `spawn`），每次构建写到 `assets/zhenhai/hangar-walk.json`。 |
| `bake.py` | 细分、自适应加密、四个烘焙通道、顶点属性打包，写出 `test-results/zhenhai/hangar/build/hangar.raw.glb`。 |
| `probe.py` | 反射探针全景和按粗糙度预滤波的图集 `assets/zhenhai/hangar-probe.hdr`。 |
| `pack.mjs` | meshopt 压缩、按大小拆包、写清单 `assets/zhenhai/hangar.json`。 |
| `preview.html` / `preview.mjs` | 独立预览页和截图脚本。 |

## 顶点数据

| 属性 | 格式 | 含义 |
| --- | --- | --- |
| `COLOR_0` | u8×4 | rgb = sqrt(反照率)（灯、警示灯、屏幕是发光色）；a = finish 编号×16 + 边缘磨损×15 |
| `_LIGHT` | u16×4 | rgb = sqrt(B / 16)，B 是主灯下白色漫反射面的辐亮度（关门状态）；a = AO |
| `_AUX` | u8×4 | r = sqrt(警示灯 / 4)，g = sqrt(开门后直接看到的天空份额)，b = sqrt(门洞二次反射 / 0.25)，a = 该点能看到的门洞比例（限制阳光光斑） |

门扇在关闭位置建模和烘焙，节点自身没有位移；运行时由港口类设置 `doors.upper/lower.position`（先向机库内退 0.22 m，再上下各滑 16.3 m）。门墙内表面在 z = −1.5，给退座留了余量。出生点在 z = −192 m，回转台中心在 z = −104 m。游戏从 `hangar-walk.json` 读取出生点和行走范围；机库和外部资源就绪后才开放着陆。

## 约束

- 飞行走廊 x∈[−30,30]、y∈[−16,16] 全程不放任何东西。
- 三角形预算约 150 万；改 `bake.py` 的 `COARSE`（基础边长）和 `ADAPT`（按光照梯度加密，含上限）来控制。
- 地坪明度、粗糙度、磨损和法线的来源见[素材清单](../../../../assets/zhenhai/SOURCES.md)。其他钢板和涂装细节复用 `assets/halcyon/surfacing/`，飞船投影复用 `assets/station/pad-shadow.png`。
- 随机数都走 `kit.Kit.rng` 的固定种子，重复构建结果一致。
