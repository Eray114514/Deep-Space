# 飞船专用道具登记 · `assets/props/halcyon/`

规格见 `docs/minimax-task-small-props.md`，陈列页是 `tools/prop-gallery.html`，
机器可读的同一份清单在 `catalog.json`（陈列页读它）。

尺寸是宽 × 高 × 深，单位米，量的是整件包围盒。坐标按游戏约定：+Y 向上，−Z 是正面。

## 道具

| 名字 | 用途 | 预定位置 | 尺寸 | 三角面 | 贴图 | 安装点 / 可动节点 | 截图 |
|---|---|---|---|---|---|---|---|
| `workstation-display` | 生活舱工作站显示器：24 英寸 16:10 加固屏，连壁装双关节支臂 | 生活舱工作台，壁板装在桌后的舱壁上，屏幕中心在壁板右侧 0.52 m | 0.874 × 0.436 × 0.418 | 25 380 | 一张 1024 贴图集：baseColor(JPEG) + ORM(JPEG) + normal(PNG)；磨损由几何导出，图案来自 Poly Haven CC0（`SOURCES.md`） | `mount`（壁板背面中心，贴墙点）；`post-collar` 沿立柱滑动（Y，±57 mm）；`arm-1` 绕肩部竖轴；`arm-2` 绕肘部竖轴；`display` 绕腕部横轴俯仰（建议 ±15°）；`screen-0` 屏幕，UV 0–1，材质 `screen-emissive`；`screen-0-glass` 防眩光玻璃，材质 `prop-glass`；`hinge-1/2/3` 三个转轴；`grip` 屏幕下沿中点 | `test-results/props/workstation-display/` |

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

## 材质名

带贴图集的：`basalt-lacquer`、`graphite-satin`、`blasted-titanium`、`prop-anodized`、`prop-rubber`
（同一套 baseColor / ORM / normal，材质 factor 仍是色板值）。
平色：`prop-ink`（印字）、`prop-ice-lit`（指示灯）、`screen-emissive`（屏幕）、`prop-glass`（玻璃）。
屏幕材质是运行时唯一要贴动态画面的那一个；`prop-glass` 故意不叫 `screen-*`，
因为运行时会给所有 `screen` 开头的材质画上显示画面。
