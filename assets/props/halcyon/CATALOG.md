# 飞船专用道具登记 · `assets/props/halcyon/`

规格见 `docs/minimax-task-small-props.md`，陈列页是 `tools/prop-gallery.html`，
机器可读的同一份清单在 `catalog.json`（陈列页读它）。

尺寸是宽 × 高 × 深，单位米，量的是整件包围盒。坐标按游戏约定：+Y 向上，−Z 是正面。

## 道具

| 名字 | 用途 | 预定位置 | 尺寸 | 三角面 | 贴图 | 安装点 / 可动节点 | 截图 |
|---|---|---|---|---|---|---|---|
| `workstation-display` | 生活舱工作站显示器：24 英寸 16:10 加固屏，连壁装双关节支臂 | 生活舱工作台，壁板装在桌后的舱壁上，屏幕中心在壁板右侧 0.52 m | 0.874 × 0.436 × 0.418 | 25 380 | 一张 1024 贴图集：baseColor(JPEG) + ORM(JPEG) + normal(PNG)；磨损由几何导出，图案来自 Poly Haven CC0（`SOURCES.md`） | `mount`（壁板背面中心，贴墙点）；`post-collar` 沿立柱滑动（Y，±57 mm）；`arm-1` 绕肩部竖轴；`arm-2` 绕肘部竖轴；`display` 绕腕部横轴俯仰（建议 ±15°）；`screen-0` 屏幕，UV 0–1，材质 `screen-emissive`；`screen-0-glass` 防眩光玻璃，材质 `prop-glass`；`hinge-1/2/3` 三个转轴；`grip` 屏幕下沿中点 | `test-results/props/workstation-display/` |
| `task-chair` | 生活舱工作台前的船员任务椅：锁在甲板滑轨上，带腰带、可上翻扶手、腰托和可调头枕 | 生活舱工作台前，滑轨沿椅子前后方向装在甲板上，椅子正面朝工作台 | 0.642 × 1.148 × 0.701 | 29 519 | 同上（一张 1024 贴图集） | `mount`（滑轨底面中心，贴甲板）；`slide` 沿滑轨前后滑动（Z，±175 mm）；`swivel` 绕立柱旋转（Y，带转向锁）；`recline` 靠背后仰（绕 X，静止 10°，可再后仰约 10°）；`headrest` 沿靠背上下滑动（靠背自身 Y 轴，约 ±30 mm）；`armrest-0`（左）/ `armrest-1`（右）上翻（绕 X，0–90°）；`hinge-1` 靠背转轴、`hinge-2/3` 扶手转轴；`seat` 座面中心（坐姿参考点）；`grip` 座面前沿中点 | `test-results/props/task-chair/` |

## 节点层级

```
body            壁板、立柱、支架、线缆        原点 = mount
├─ mount        空节点，壁板背面中心
├─ post-collar  套在立柱上的滑套 + 肩部耳片   沿 Y 滑动
│  ├─ hinge-1   肩部转轴
│  └─ arm-1     第一段臂 + 肘部耳片          绕 hinge-1 竖轴
│     ├─ hinge-2 肘部转轴
│     └─ arm-2  第二段臂 + 腕部耳片          绕 hinge-2 竖轴
│        ├─ hinge-3 腕部俯仰轴
│        └─ display  倾斜头 + 显示器         绕 hinge-3 横轴
│           ├─ grip
│           ├─ screen-0        屏幕
│           └─ screen-0-glass  玻璃，在屏幕前 1.5 mm
```

```
body            甲板底板、两根座椅滑轨、限位块        原点 = mount
├─ mount        空节点，滑轨底面中心（贴甲板）
└─ slide        滑座、锁紧手柄、立柱、气弹簧护套      沿 Z 滑动
   └─ swivel    转台、倾仰机构、座面、腰带、扶手支架  绕 Y 旋转
      ├─ hinge-1   靠背转轴
      ├─ seat      座面中心
      ├─ grip      座面前沿中点
      ├─ recline   靠背、腰托、J 形支架、阻尼器      绕 hinge-1（X）
      │  └─ headrest  头枕和立杆                    沿靠背自身 Y 轴滑动
      ├─ hinge-2   左扶手转轴
      ├─ armrest-0 左扶手                           绕 hinge-2（X）上翻
      ├─ hinge-3   右扶手转轴
      └─ armrest-1 右扶手                           绕 hinge-3（X）上翻
```

## 材质名

带贴图集的：`basalt-lacquer`、`graphite-satin`、`blasted-titanium`、`prop-anodized`、`prop-rubber`、`prop-fabric`（软垫）、`prop-webbing`（安全带织带）
（同一套 baseColor / ORM / normal，材质 factor 仍是色板值）。
平色：`prop-ink`（印字）、`prop-thread`（缝线）、`prop-ice`（冰蓝标记）、`prop-orange`（卡扣按钮）、`prop-ice-lit`（指示灯）、`screen-emissive`（屏幕）、`prop-glass`（玻璃）。
屏幕材质是运行时唯一要贴动态画面的那一个；`prop-glass` 故意不叫 `screen-*`，
因为运行时会给所有 `screen` 开头的材质画上显示画面。
