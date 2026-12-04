# HALCYON VII「等深线」外形粗模

第 7.9 节收进推进器舱的下唇与外侧下缘，上罩斜向后下方包住喷口。每侧三道冰蓝喷缝之间有两层导流叶片，安装在带侧壁的内腔中。截图采用游戏默认的喷流关闭状态，尾端形体待主控复核。[01 正午追尾](ship-exterior-nozzles/raw/01-chase-noon.png) · [15 后上方](ship-exterior-nozzles/raw/15-stern-materials.png) · [16 喷口正后近景](ship-exterior-nozzles/raw/16-nozzle-aft.png)

第 7.8 节顶板和尾斜面已通过复核。[15 号实机图和尺寸对照](ship-exterior-form/review.md) · [三视图轮廓叠图](ship-exterior-form/07-three-view-overlay.png)

2026-12-04 · 尾部形体已通过第 7.5 节复审。阶段二的机头、材质和机构见[最终评审报告](ship-exterior-stage2/review.md)、[同机位船尾对照](ship-exterior-stage2/15-stern-materials-compare.png)和[飞行动作短片](ship-exterior-stage2/flight-cycle.mp4)。

2026-12-04 · 初版评审未通过。第 7.4 节的硬折面重做见[本轮评审报告](ship-exterior-facets/review.md)和[14 个实机机位](ship-exterior-facets/00-overview.png)。

[12 个游戏机位总览](ship-exterior/00-overview.png)。每张左侧是硬件 WebGPU 游戏画面，右侧是上一轮 Codex「等深线」方案。方案使用棚拍光，正午、日落、太空共用方案中的同一张追尾图。驾驶位对照右侧是方案的视线分析图。

| 从哪里看 | 对照 |
|---|---|
| 玩家追尾 | [正午](ship-exterior/01-chase-noon-compare.png) · [日落](ship-exterior/02-chase-sunset-compare.png) · [太空](ship-exterior/03-chase-space-compare.png) |
| 地面人眼，眼高 1.7 m | [前 3/4](ship-exterior/04-ground-front34-compare.png) · [正侧](ship-exterior/05-ground-side-compare.png) · [后 3/4](ship-exterior/06-ground-rear34-compare.png) |
| 进船与驾驶 | [站在坡道前](ship-exterior/07-ground-ramp-open-compare.png) · [驾驶员第一人称](ship-exterior/08-cockpit-fpv-compare.png) |
| 从外部观察机构 | [停放](ship-exterior/09-state-parked-compare.png) · [悬停](ship-exterior/10-state-hover-compare.png) · [大气展翼](ship-exterior/11-state-atmosphere-compare.png) · [真空收翼](ship-exterior/12-state-vacuum-compare.png) |

## 形体与机构

- 从原方案截面重建了两条肩脊、尾肩之间的内收面和折角翼尖。导出网格的船长为 40.19 m，固定壳和机翼上下跨度为 5.54 m。后掠 0°、29°、46° 的实测翼展分别为 36.37、27.20、24.22 m，包含翼尖光学件。
- 座舱罩只覆盖驾驶舱，到船体纵坐标 −4.5 m 截止。生活舱上方为实面。地面侧视图能同时看罩顶、向船尾贯通的折棱和下腹。黑色基础材质已替换旧白绿涂装的提亮参数。
- 尾檐固定，外勤舱下方的尾腹板绕 15.15 m 站位向下放。内侧是可步行的平面，坡底由实体趾缘接地，内层另有压力塞门。三组起落架保留原着地点，重建了拖曳臂与脚垫。四组腹部升力口由悬停状态驱动，真空巡航时打开两排共 16 片散热百叶。
- 原分层布局和驾驶员眼点保留，已重新烘焙舱内顶点辐照及两张反射探针。对最终导出模型的外壳、仪表和座舱一起做 1° 间隔射线检查。正前下视到 10°，左右偏航 30° 时下视到 18°，后者在下视 4–5° 处各穿过一根窗框。

## 资产与自测

| GLB 指标 | 上一版 | 本次粗模 |
|---|---:|---:|
| 打包体积 | 28,024,912 B | 14,013,048 B |
| 全部打包三角面（含舱内） | 1,380,486 | 930,934 |
| 近景固定外壳 | 442,112 | 67,244 |
| 单独的远景固定外壳 | — | 716 |

远景在离船 165 m 时启用，回到 145 m 时恢复近景，活动翼与坡道保留。表内是 GLB 统计，帧时间留到阶段二按同次运行的同功耗对照测量。

在最终导出的 GLB 上，`npm test`、WebGPU 的 `npm run test:ship`，以及 WebGPU、WebGL 2 各一次 `npm run test:smoke` 均自测通过。飞船专项覆盖地面走上坡道、穿过压力门、进出驾驶座、起降切换、两侧铰链封板和驾驶员下视线。截图命令为 `node tools/ship-shots.js --isobath`，使用系统 Chrome、RTX 5080 Laptop GPU 和 1600 × 900 画幅。

熔岩星和沙漠星各抽查一个真实落点，坡度分别为 0.52° 和 1.29°。三组脚垫中心与碰撞地面的差均在 0.3 mm 内，但脚垫实体最低点相对渲染地面仍有差异。熔岩样本为 −30 至 +13 cm，沙漠样本为 −15 至 +5 cm，正值表示悬空。这两个落点只覆盖缓坡，陡坡贴合仍在问题清单中。

## 看图时值得留意的地方

正午追尾能同时看清黑色背甲、两道尾肩和白色横喷口，日落有暖色边缘，太空里主要靠行星轮廓光和喷口读形。合拢的坡道已和肩部接面，铰链下方不再透出地面；从正后方看，中央大面仍偏方。冰原侧视里，抬高的短座舱和实体生活舱顶分得开，收窄的前几米机鼻仍显薄，近地视角下起落架的体量也偏小。这三点留给这一轮外形评审。

四张机构图来自游戏的停放、强制高悬停、大气、真空状态。为看清腹面和翼展，它们使用外部检查机位；三张追尾、三张绕船、坡道前和驾驶位使用玩家相机。原始实机截图在 [raw/](ship-exterior/raw/)，按图记录的飞船状态、日照、相机和画幅见 [status.json](ship-exterior/status.json)。

12 个机位都等到了目标机构姿态，截图期间记录到 0 个运行时或着色器错误。其中正午、日落、地面前 3/4、悬停和大气展翼这 5 张在等待窗口内仍有场景流送，状态文件已逐张标记。
