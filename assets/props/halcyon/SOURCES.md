# 飞船道具的第三方素材来源 · `assets/props/halcyon/`

只列真正第三方的东西。本目录下的模型、材质色板和烘焙贴图都是本项目自己生成的。

## CC0 贴图

| 文件 | 用途 | 来源 | 许可 |
|---|---|---|---|
| `textures/blue_metal_plate_rough_1k.jpg` | 磨损层的基础图案：真实划痕和擦痕的分布，用来打散由曲率导出的磨损遮罩，并微调粗糙度 | Poly Haven · Blue Metal Plate · Rough 1k · <https://polyhaven.com/a/blue_metal_plate>（文件 `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/blue_metal_plate/blue_metal_plate_rough_1k.jpg`） | CC0 |
| `textures/blue_metal_plate_disp_1k.jpg` | 同一张扫描的位移图，给法线贴图提供真实的划痕起伏 | Poly Haven · Blue Metal Plate · Displacement 1k · 同上页面 | CC0 |

两张都是 1k JPG，2026-12-04 从 Poly Haven 官方 API 取得，没有改动过。

## 怎么用

`tools/blender/props/common.py` 的 `bake_textures()` 把这两张图读进来，按**世界坐标做三平面投影**采样
（不是按 UV 采样），所以图案跨 UV 岛是连续的；采样前先降到 512，避免低于贴图集纹素尺寸而混叠。
它们只是**图案来源**：哪里磨损、磨多少，仍然由几何决定（倒角曲率、AO、世界坐标）。
文件缺失时合成器退回自带的噪声，构建照常进行。
