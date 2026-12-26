# 离线镜头

从仓库根目录运行，要求和游戏测试相同的 Node、系统 Chrome、硬件 WebGPU。用本机 ffmpeg 和 ffprobe 输出无声 H.264。没有这两个命令时保留 PNG 序列。服务器只监听临时回环端口。共享机器上按主控给出的排队命令包住以下命令，工具本身不需要本地私有脚本。

```sh
node tools/cinema.js tools/cinema/examples/01-flyby.json --estimate
node tools/cinema.js tools/cinema/examples/01-flyby.json --draft
node tools/cinema.js tools/cinema/examples/01-flyby.json --still 315 --out overhead
node tools/cinema.js tools/cinema/examples/06-marsh.json --quality cinema --still 0 --out dawn
node tools/cinema.js tools/cinema/examples/01-flyby.json
node tools/cinema.js tools/cinema/examples/04-wood.json --frames --out forest-png
node tools/cinema.js tools/cinema/examples/06-marsh.json --draft --resume auto
node tools/cinema/cinematest.js
node tools/cinema/qualitytest.js
```

先看草稿的 contact.png、视频和连续帧，再启动正式渲染。一次可传多个 JSON，串行执行。所有结果在 `test-results/cinema/<名称>/`，保留 job.json、report.json、frames/0000000.png 和每帧同名 JSON（时间、机位、焦距对应的竖向视角、船速、等待次数、耗时、校验和）。片段按顺序接在一起，联系表从左到右、从上到下，帧号见 report.json 的 ids。帧编号从 0 开始。不会覆盖已经交付的目录。

- `--estimate` 只检查脚本并报粗估。耗时按像素数估计，未计排队、首次编译和不同地表的等待。以本次实际输出为准。
- `--draft` 用最高 640 像素宽、12 fps、均衡。可用 `--quality` 单独指定档位。草稿另加 -draft 后缀。
- `--still N` 按本次帧率输出第 N 帧。会从所在切点重演之前的帧，保留连续片段的历史。
- `--frames` 只输出 PNG 序列。`--out NAME` 指定结果名，用字母、数字、点、下划线和短横线。
- 中断后保留 `<名称>.partial`。原命令附加 `--resume auto` 从最后一对有效 PNG 和元数据之后继续。也可用 `--resume 315` 重算第 315 帧起的部分。先检查脚本参数和所有前缀帧的校验和，再从上一个切点重演历史，核对接缝前一帧。不同设备、版本、资源或时域结果偏差过大时停止。可以从切点编号重新开始。请保留原始输入、游戏版本和资产。
- 正式结果仅在帧数齐全、编码及解码计数通过后发布。若只差编码，恢复时不再启动浏览器。
- 逐帧 JSON 中的 position、orientation 分别是星球本地位置和相机四元数，clearance 是相对地形、海面及当前浪峰的净空。sequence 用于检查时域历史中断。ms 是本帧从仿真到 GPU 队列和回读结束的墙钟耗时，含流式等待，不含落盘与最终编码。
- 固定步长与种子保证路径可复演。GPU 绘制次序和时域滤波仍可能有亚像素差异，跨版本请重拍。续拍用未压缩的重叠帧比对，8 位 RGB 平均绝对差超过 1 或均方根差超过 4 时中止。

## 脚本

```json
{
  "seed": "river",
  "output": { "width": 2560, "height": 1440, "fps": 24, "crf": 15, "quality": "ultra" },
  "shots": [{
    "duration": 8, "planet": 0, "dir": [0.123912, 0.646946, 0.752401],
    "sun": 16, "phase": "evening", "rate": [[0, 60], [4, 600], [8, 120]],
    "camera": [
      { "t": 0, "pos": [0, 80, 0], "yaw": 20, "pitch": -10, "mm": 24 },
      { "t": 4, "pos": [10, 70, 30], "yaw": 14, "pitch": -6, "mm": 28 },
      { "t": 8, "pos": [15, 65, 50], "yaw": 10, "pitch": -4, "mm": 35 }
    ]
  }]
}
```

`seed` 是手持晃动种子，默认 cinema。星球仍由游戏种子生成。`output` 可省略。

| output 字段 | 默认与单位 |
|---|---|
| width、height | 3840 × 2160，偶数，各 64 至 4096 |
| fps、crf | 60，整数 1 至 240。CRF 默认 15，0 至 51，越小质量越高 |
| mode | video、frames 或 still，默认 video。still 默认取第 0 帧 |
| quality | performance、balanced、high、ultra、cinema，默认 ultra。锁住动态画质，FSR 原生分辨率 |
| samples、shutter | 每帧在快门打开的时间里分几步拍（1 至 64，默认 16，草稿 1。近处有东西扇动、转动时用 32）和快门打开占一帧的比例（默认 0.5，即 180 度快门）。各步按线性光强叠加，边缘的锯齿和细叶的闪烁由此消失，运动带真实的拖影。耗时大致随步数增加，试拍可用 `--samples 1` |
| warmup | 每次切镜丢弃的累积帧数，正式默认 72，草稿默认 44。树冠密集、曝光变化大的镜头要给历史留出收敛时间 |

`cinema` 仅供离线拍摄。它沿用极致的画面设置和 96 步云采样，将级联阴影边长从 1536 提至 2560，间接光与反射从隔像素采样改为逐像素采样。云渲染从半宽半高、上限 94 万像素提高到原生尺寸、上限约 419 万像素。显存与耗时随画幅增加，拍摄前可用 `--still` 试拍。这个选项不会出现在玩家菜单或存档里。

`shots` 至少一个片段。每个片段都从独立的页面状态开始。场景坐标使用米，角度使用度。

| 片段字段 | 含义 |
|---|---|
| duration | 秒，乘帧率应为整数，区间左闭右开 |
| star | 可选，恒星系编号，如 `MW-0002`。省略时留在开局的恒星系 |
| planet、dir | 当前恒星系的行星索引，默认 0。dir 是星球本地坐标的非零方向数组，会归一化 |
| above | ground 随当地地面或海面，sea 相对海平面，plane 相对起点的固定半径，path 从每个关键点各自的地面算起、关键点之间走平滑的线，贴地走的镜头不会随每个土包起伏。相机始终留有 0.45 米地表净空。陡峭地形用 plane 并留足高度 |
| hours、sun、phase | 宇宙小时，默认 0。指定太阳高度后从 hours 开始搜寻一天中最接近的时刻，phase 可限 morning 或 evening，返回实际高度 |
| rate | 每秒推进的天文秒数，默认 60，0 固定天体时间。也可传按时间升序的 [秒, 倍率] 数组，首项从 0 秒开始，按曲线精确积分 |
| weatherHours | 自然天气按哪个时刻算，缺省等于 hours。先在某个时刻看中一片天空、再换太阳高度时用它把云留住，之后云仍随 rate 流动 |
| stars | 星空（银河和星点）单独多曝光几倍，缺省 1，即游戏里眼睛看到的亮度。画面里有明亮的星球时仍会自动压暗 |
| high | 指定天气里高空薄冰云的多少（0 到 1）。约 0.7 以上、太阳低时，太阳周围会出现日晕和幻日 |
| aperture | 光圈（f 值，如 2）。配合镜头关键帧里的 focus（对焦距离，米）得到真实的景深：每帧的多次曝光各从镜头的不同位置拍，samples 要给到 48 以上 |
| low | 镜头离地最低多少米，缺省 0.45。拍贴地近景时调小 |
| weather、coverage、clouds | 缺省沿用自然天气。可设 clear、cumulus、stratus、storm、snow、fog。coverage 为 0 至 1 的天气预设覆盖率，单独使用基于 cumulus。clouds 设 false 隐藏云 |
| camera、ship | 相机和可选的飞船关键帧数组。省略 ship 时隐藏船 |
| relative、station | surface 使用星球坐标，ship 和 station 使用对应物体自身的 XYZ 轴，飞船机首为 -Z。station 是空间站下标，默认 0 |
| look | angles 默认按角度构图，ship、station、sun、motion 分别跟踪飞船、空间站、太阳或运动方向，也可填地表坐标 [x,y,z]。跟踪时角度叠加在瞄准方向上。避免穿过目标、正天顶或在静止段使用 motion |
| flow | true 时首尾保持旁边那段的速度，不从静止起步也不停下来。要剪进连续影片的镜头用它，默认 false |
| rover | `{ "path": [[x,z], …] }`，全地形车从第一点自己开到最后一点，至少两点。镜头可用 `relative: "rover"`（+Z 在车尾后）和 `look: "rover"` 跟拍 |
| handheld、pad | 手持角度幅度，默认 0。pad 为 true 时在原点附近找三点支撑的干燥停机位，落地关键帧设 [0,2.26,0] 和 gear 为 1 |

每个关键帧必需 `t` 和 `pos`。首帧在 0 秒，时间严格递增。地表位置 [x,y,z] 中，x 沿归一化的 [-dir.z,0,dir.x]，y 向上，z 沿 dir 与 x 轴的叉积。yaw 从 +z 转向 +x 为正，pitch 抬头为正，roll 绕相机本地 +Z，均默认 0。跨过 360° 时写连续角度，例如 350 到 370。未填写的通道按该通道自己的关键点插值。默认首尾静止，内点共用一阶导数。

- 相机的 mm 为焦距，按 24 mm 画幅高度换算，默认 24，范围 6 至 600。
- 飞船的 velocity 数组指定对应关键点的切向速度，单位米每秒。直线匀速段两端填相同速度，位移等于速度乘时长。gear 是起落架进度，drive 是主推力，lift 是垂直推力，范围均为 0 至 1，默认分别是 0、0.6、0。着陆时按时间反转起飞示例的关键帧，并反转速度。低空洗流使用实际速度和净空。
- 参见 examples 的 01 至 06，依次为地面掠飞、山谷延时、穿云下降、林下前移、环绕起飞、沼泽晨光。

## 一局连拍

`session.js` 的 `inStudio` 交给回调的 `prepare` 可带 `keep: true`：下一条镜头还在同一个恒星系时沿用这一局游戏，不重新载入，省掉大半等待。天空和雁群每条都会重新布置。试镜、粗剪用它；正式成片从新页面开始更稳妥。

- 切镜之后地形、海面、植被和着色程序全部就绪才开拍，超时报错，不拍半成品。等待期间画面不渲染，全部线程用来算地形。
- `tick(i, true)` 返回 `{ data, png }`。`data` 是刚拍好的像素，`png` 是在后台线程压缩的 Promise，下一帧可以立刻接着拍，写盘前再 `await`。
- 长片按镜头分段拍，再按时间表接起来。一条不满意只重拍那一条，换到同一恒星系的下一条不必重开浏览器。

## 雁群镜头

片段可以带一个 `flock`。不写时不会向镜头添加雁群。示例 07 至 10 是俯拍、侧后升高、逆光伴飞、地面仰望。它们按游戏里的常规尺度生成，按镜头秒数播放。草稿帧率只有 12，最终请用 24 fps 或更高。

```json
{
  "flock": {
    "species": "goose", "count": 19, "formation": "uneven",
    "start": [-50, 165, -16], "heading": 35, "speed": 17.1,
    "seed": "pass-4", "follow": 0
  },
  "relative": "flock", "look": "flock",
  "camera": [{ "t": 0, "pos": [-2.5, 0.3, 0.4], "mm": 38 }]
}
```

- `goose` 是斑头雁。每队 15 至 40 只，默认 21 只。队形可取 `v`、`uneven`、`line`，分别为人字、长短不等的人字和斜列。默认人字。种子可为字符串或数，省略时使用镜头种子。
- `start` 与地表摄像机的单位和坐标一致。航向 `heading` 从 +z 转向 +x 为正，单位度。把这两个字段一起换为 `"path": [[0,120,0],[12,130,80],[40,127,180]]` 即可按空间关键点转弯。相邻点的水平距离至少 1 米，建议留数十米以上给雁群转弯。路径两端沿切线延长。速度为 10 至 28 米每秒，默认 17.1。路线按全队横向范围探地，遇到山脊会提前爬升，实际高度可以高于关键点。
- `soar` 为 0 至 1，默认 0。越大越多的雁展翅滑翔，只偶尔沿队伍传过几下扇翅。俯拍远景时比一直扇翅更安静。
- `follow` 是从零起的固定个体编号，默认跟起初的领头雁。相机用 `relative: "flock"` 时，+X 在目标右侧，+Y 向上，+Z 落在目标身后。跟随的是个体的飞行方向，翼拍不带动相机。用 `look: "flock"` 可跟踪该个体，再用 yaw 和 pitch 调整取景。地面机位只设置 look 和固定位置即可。
- 上述两个开关可分别使用。自然光与天气仍然影响雁群的可见度，深夜、大风和下雪时不会强制把雁群显示出来。起拍前会等待三档网格。运行 `node tools/cinema/cinematest.js` 检查路径、间距、时刻复现和异常字段。

斑头雁的[体长和翼展](https://animaldiversity.org/accounts/Anser_indicus/)、[飞行速度](https://pmc.ncbi.nlm.nih.gov/articles/PMC3574432/)与[风洞翼拍和慢放](https://elifesciences.org/articles/44986/figures)分别约束网格尺度、默认速度和动作。间距借鉴[加拿大雁编队研究](https://pubmed.ncbi.nlm.nih.gov/23261397/)，相位延迟借鉴[北方秃鹮编队实验](https://doi.org/10.1038/nature12939)。后两项是跨物种近似。
