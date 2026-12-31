# 空间站外壳

`enamel.jpg`：由 `node tools/blender/pack-station-finish.mjs` 合并以下 Poly Haven CC0 扫描数据。RG 为切线法线的横向分量，B 为粗糙度偏差，按线性数据读取。打包时扣除贯穿整行、整列的粗糙度偏差，避免斜光下出现周期性亮纹。

- [Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate)：取两道压筋之间的漆面法线和粗糙度，粗糙度原图随 [HALCYON 道具](../props/halcyon/SOURCES.md) 提供。
- [Rusty Metal 04](https://polyhaven.com/a/rusty_metal_04)：合金表面的细微凹坑、氧化粗糙度。未使用铁锈颜色。

细划痕和漆面光泽共用 [HALCYON 的 finish-grain.jpg](../halcyon/surfacing/SOURCES.md)。

# 舱内的使用痕迹

`room-wear.jpg`：由 `node tools/blender/tianque/interior/wear.mjs` 合并以下 ambientCG CC0 扫描数据，只作遮罩用，按线性数据读取，不直接当颜色贴上去。

- R，擦拭和油污的深浅：[Surface Imperfections 008](https://ambientcg.com/view?id=SurfaceImperfections008)
- G，竖直方向的流痕：[Surface Imperfections 003](https://ambientcg.com/view?id=SurfaceImperfections003)
- B，细划痕：[Scratches 003](https://ambientcg.com/view?id=Scratches003)、[Scratches 005](https://ambientcg.com/view?id=Scratches005)
