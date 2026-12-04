# 飞船专用道具登记 · `assets/props/halcyon/`

规格见 `docs/minimax-task-small-props.md`，陈列页是 `tools/prop-gallery.html`，
机器可读的同一份清单在 `catalog.json`（陈列页读它）。

尺寸是宽 × 高 × 深，单位米，量的是整件包围盒。坐标按游戏约定：+Y 向上，−Z 是正面。

## 道具

| 名字 | 用途 | 预定位置 | 尺寸 | 三角面 | 贴图 | 安装点 / 可动节点 | 截图 |
|---|---|---|---|---|---|---|---|
| `workstation-display` | 生活舱工作站显示器：24 英寸 16:10 加固屏，连壁装双关节支臂 | 生活舱工作台，壁板装在桌后的舱壁上，屏幕中心在壁板右侧 0.52 m | 0.869 × 0.436 × 0.418 | 24 002 | 无（几何 + 色板材质；屏幕由运行时贴图） | `mount`（壁板背面中心，贴墙点）；`post-collar` 沿立柱滑动（Y，±57 mm）；`arm-1` 绕肩部竖轴；`arm-2` 绕肘部竖轴；`display` 绕腕部横轴俯仰（建议 ±15°）；`screen-0` 屏幕，UV 0–1，材质 `screen-emissive`；`hinge-1/2/3` 三个转轴；`grip` 屏幕下沿中点 | `test-results/props/workstation-display/` |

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
│           └─ screen-0
```

## 材质名

`basalt-lacquer`、`graphite-satin`、`carbon-laminate`、`blasted-titanium`、`prop-anodized`、
`prop-rubber`、`prop-ink`、`prop-amber`、`prop-ice`、`prop-orange`、`screen-emissive`。
屏幕材质是唯一自发光的那一个，运行时按名字找到它并贴动态画面。
