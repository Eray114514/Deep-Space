<h1 align="center">
  <a href="https://dp.eray.top">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset=".github/readme/hero.jpg">
      <source type="image/avif" srcset=".github/readme/hero.avif">
      <img src=".github/readme/hero.webp" width="100%" alt="深空：群山、云海、森林、海洋和行星，都由程序生成">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://dp.eray.top"><img alt="在线游玩" src="https://img.shields.io/badge/▶_在线游玩-dp.eray.top-7c3aed?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="package.json"><img alt="版本" height="20" src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.125.10-536a7c"></a>
  <img alt="WebGPU · Three.js" height="20" src="https://img.shields.io/badge/WebGPU-Three.js-267494?logo=threedotjs">
  <a href="LICENSE"><img alt="许可：MIT 加署名要求" height="20" src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-MIT%20%2B%20%E7%BD%B2%E5%90%8D-536a7c"></a>
  <a href="https://github.com/Eray114514/Deep-Space/stargazers"><img alt="Stars" height="20" src="https://img.shields.io/badge/GitHub-%E2%98%85%20Star-c08532?logo=github"></a>
</p>

<p align="center">
  <kbd>中</kbd>&nbsp;<strong>简体中文</strong>
  &nbsp; · &nbsp;
  <a href="README.en.md"><kbd>EN</kbd>&nbsp;English</a>
</p>

**深空是一个跑在浏览器里的程序化宇宙。** 银河里有 1,024 个恒星系、一万多颗能降落的星球，每一颗的山脉、河流、海洋、云层和森林都由种子生成。从轨道到草叶之间没有加载画面：你在太空里看到的那颗星球，就是能降落、能走上去的那颗。

从天阙港出发，驾驶 HALCYON VII 穿过云层，贴着林海低飞，停下来走进草原；或者打开星图，锁定另一颗恒星，一路飞过去。打开网页就能玩，不用安装。

## 画廊

<table>
  <tr>
    <td width="50%"><img src=".github/readme/range.webp" alt="雪山一路伸到海边"><br><sub>雪山一路伸到海边</sub></td>
    <td width="50%"><img src=".github/readme/cloudsea.webp" alt="日落前的云海"><br><sub>日落前的云海</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/readme/shafts.webp" alt="阳光斜进林谷"><br><sub>阳光斜进林谷</sub></td>
    <td width="50%"><img src=".github/readme/reeds.webp" alt="近看苇穗，枝叶都由程序长出"><br><sub>近看苇穗，枝叶都由程序长出</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/readme/ringrise.webp" alt="树林上空的带环行星"><br><sub>树林上空的带环行星</sub></td>
    <td width="50%"><img src=".github/readme/halo.webp" alt="太阳周围的日晕和幻日"><br><sub>太阳周围的日晕和幻日</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/readme/moon.webp" alt="从荒月看出去"><br><sub>从荒月看出去</sub></td>
    <td width="50%"><img src=".github/readme/sunsea.webp" alt="海上日落"><br><sub>海上日落</sub></td>
  </tr>
</table>

<sub>顶部短片和以上画面都是游戏引擎的实机渲染，取自项目的 4K 宣传片，由仓库里的<a href="tools/cinema/README.md">离线拍片工具</a>逐帧拍成。</sub>

## 可以做什么

- **从轨道一路降到地面**：<kbd>W</kbd> 推进，远路按 <kbd>G</kbd> 高速航行，飞得越高才能飞得越快，从行星全貌到树梢中间没有加载。去同一颗星球上的另一处，自己开或者按 <kbd>T</kbd> 交给自动驾驶都行，随时能接手；路上能转去看新发现的地方，也能去床上睡到目的地。突入大气时，空气会沿着船身的真实外形烧起来。
- **1,024 个恒星系**：八种类地行星（繁茂、海洋、荒漠、冰封、火山、荒芜、剧毒、异相），可以一头扎进风暴里的气态巨行星，还有银心的黑洞。
- **同一片天空**：云、雨和地面湿度来自同一个天气场；日出日落、雾气和远景的空气感来自同一套大气。
- **会变的风景**：森林、沼泽、苇荡、野花坡、瀑布和雪山，各处长着不同的植物；大雁成队飞过山谷，低低的太阳旁边会出现日晕和幻日。
- **走下飞船**：步行、游泳，从云顶跳伞，或者按 <kbd>Y</kbd> 让吊运艇从轨道上送一辆全地形车下来，边开边听电台。
- **星图与远航**：在两级银河星图里锁定目的地，按 <kbd>G</kbd> 出发。去旁边的行星和去别的恒星是同一段连续的飞行。
- **真实地形的地图**：星图里的每颗固体星球都能一直放大到山谷。随时按 <kbd>Tab</kbd> 抬起手腕，同一张地图会以全息图立在眼前：转动它、选下一个去处，看消息和委托，在地面上还能拍照、听电台、等日落。
- **两座轨道港**：从瑞亚星的天阙港出发，飞入居里星上空的三臂船坞，在镇海 D04 停靠、下船。
- **你是踏勘员**：在天阙港自己的房间里醒来，看完手环上的私信，坐电梯下到机库就能出发。论坛“远岸”上有人闲聊、抬杠、求助，也有人发委托：给调度台的空墙拍一张瀑布，替去不了的人看一眼草地。路过有意思的东西，手环会响一下，有人问你能不能顺手拍一张。做完的事会留在港里的墙上。
- **单板竞速**：滑雪时按 <kbd>G</kbd>，附近的山坡就成了赛道：光门、全息对手、名次和奖牌，做动作攒推进气。
- **边走边拍**：在地面上按 <kbd>P</kbd>，眼前就是取景框，照常走动，看到什么拍什么。拍到的瀑布、彩虹、日落会记进踏勘册，每颗星球一页，照片都留在图库里，想要哪张再下载。按 <kbd>V</kbd> 切到自由镜头，可以定格画面、随意取景、调色，还能临时提高一档画质。
- **中文与英文**：默认跟随浏览器语言，也可以在设置里切换。想加别的语言，只需要翻译一个文件。

## 开始玩

打开 **[dp.eray.top](https://dp.eray.top)**。需要支持 WebGPU 的浏览器，推荐桌面版 Chrome 或 Edge 搭配独立显卡，内存最好有 16 GB 以上。较新的核显可以用“性能”画质玩，1080p 下大约 14～35 帧。画质可以在暂停菜单里设成自动，或固定为性能、均衡、高、极致。

> **暂不支持手机和平板。** 游戏启动就要占几个 GB 内存，性能开销对移动设备也太大，界面也没有为小屏幕设计，所以现在用手机打开只会看到“请用电脑游玩”的提示页。如果你能把移动端适配好，非常欢迎[提 Pull Request](CONTRIBUTING.md)。

### 第一分钟

| 操作 | 键盘与鼠标 |
| --- | --- |
| 转向 / 推进、侧移 | <kbd>鼠标</kbd> / <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> |
| 加力 / 高速航行 / 刹停 | <kbd>Shift</kbd> / <kbd>G</kbd> / <kbd>X</kbd> |
| 自动驾驶去选好的地方（接手也是它）/ 转去前方的发现 | <kbd>T</kbd> / <kbd>Y</kbd> |
| 自动着陆 | <kbd>L</kbd> |
| 下船、交互、入座 | <kbd>F</kbd> |
| 切换视角 | <kbd>V</kbd> |
| 银河星图 / 手环（地图、委托、论坛） | <kbd>M</kbd> / <kbd>Tab</kbd> |
| 远航到锁定的目的地（出发 / 退出） | <kbd>G</kbd> |
| 召回飞船 / 呼叫全地形车 | <kbd>T</kbd> / <kbd>Y</kbd> |
| 拍照 / 隐藏界面 | <kbd>P</kbd> / <kbd>H</kbd> |
| 暂停菜单 | <kbd>Esc</kbd> |

按键可以在暂停菜单里改，也支持手柄。完整的按键说明在游戏里。

**去镇海船坞**：飞出天阙港后按 <kbd>M</kbd>，在右上角「本星系空间站」里点「镇海船坞 D04」（也可以用上下方向键选择、回车确认）锁定航标，再按 <kbd>G</kbd> 出发。飞船会在舱门前 620 米停稳，按 <kbd>L</kbd> 进港。返航时同样选择「天阙港 A01」。

## 本地运行

### 交给 AI 助手

把这句话贴给 Claude Code、Codex 或其他 AI 编程助手：

```text
克隆 https://github.com/Eray114514/Deep-Space ，安装依赖，在本地运行，然后用 Chrome 打开游戏。
```

### 手动

需要 [Git](https://git-scm.com/) 和 [Node.js](https://nodejs.org/)（18 或更新）。

```sh
git clone https://github.com/Eray114514/Deep-Space.git
cd Deep-Space
npm install
npm run dev
```

然后在浏览器里打开 <http://127.0.0.1:8000>。一部分扫描素材从单独的资源站流式加载，所以本地运行也需要联网；连不上时游戏会改用程序化材质，不会报错。

```sh
npm test            # 纯 Node 契约检查
npm run test:smoke  # 一次无头浏览器启动，检查着色器、生成、渲染和输入
npm run build       # 测试后生成可直接部署的 dist/
```

## 技术

- **每颗行星是一对纯函数。** 地形 LOD、步行时脚下的高度、水面、树和石头的摆放，都从同一对 `height` / `colorAt` 取样，所以从轨道看到的山就是脚下踩的山。离开再回来，同一块石头还在原地。
- **只用 WebGPU。** 地形、植被、云、大气和后处理都是手写的 WGSL 管线，植被在 GPU 上剔除和摆放。
- **绝大部分是程序化的。** 从大陆、河网、云和天气，到树木、灌木、花草的枝叶，再到沙滩、鹅卵石和月壤，都由代码生成，凑近了看也有真实的体量。岩石、枯木、部分树皮和林地、岩地的表面目前还用着扫描素材，之后会逐步换成程序化。
- **行星尺度的精度。** 宇宙坐标用 float64，渲染以相机为原点，加上对数深度缓冲，在几百公里的行星上依然保持毫米级精度。
- **确定性。** 整个宇宙由一个种子生成，同样的种子永远是同一个银河；存档只保存 ID 和玩家状态。

基于原生 ES 模块和 [Three.js](https://threejs.org/)，开发时不需要构建步骤。

## 参与

欢迎任何形式的参与：

- 遇到问题，[报告 Bug](https://github.com/Eray114514/Deep-Space/issues/new?template=bug.yml)；
- 有想法，[提建议](https://github.com/Eray114514/Deep-Space/issues/new?template=idea.yml)；
- 拍到好看的画面，[分享截图](https://github.com/Eray114514/Deep-Space/issues/new?template=shot.yml)；
- 想直接改代码，先看[贡献指南](CONTRIBUTING.md)，然后提 Pull Request。

## Star History

<a href="https://www.star-history.com/#Eray114514/Deep-Space&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Eray114514/Deep-Space&type=Date&theme=dark">
    <img alt="Star History" src="https://api.star-history.com/svg?repos=Eray114514/Deep-Space&type=Date" width="100%">
  </picture>
</a>

## 致谢与许可

代码可以自由使用、修改和商用，许可是 [MIT 加一条署名要求](LICENSE)：公开发布的作品或服务用了这里的代码，要在使用者找得到的地方（README、文档或「关于」页都行）写明出处，并链接到本仓库。可以直接用这一行：

```md
基于 Eray114514 的 [深空 Deep Space](https://github.com/Eray114514/Deep-Space)
```

以下内容不在这份许可范围内，详见 [第三方说明](THIRD_PARTY_NOTICES.md)：

- **配乐与电台**（`assets/audio/`）：由 Google DeepMind Lyria 与 Suno 生成，仅限非商业使用。Fork 后如需商用，请替换为自有或 CC0 曲目；删掉这个目录，游戏照常运行。
- **Quixel Megascans 扫描素材**：许可禁止单独再分发，所以不在本仓库里，由独立资源站 `dp-assets.eray.top` 提供。缺失时游戏回退到 CC0 或程序化效果。
- **CC0 贴图**来自 [Poly Haven](https://polyhaven.com/) 和 [ambientCG](https://ambientcg.com/)。
- **用到的开源代码**：[Three.js](https://threejs.org/) 等库原样使用；抗锯齿和超分辨率由 SMAA、AMD FSR 移植而来；草、树皮和树的一小部分由 [Solstice](https://github.com/SamG-Coder/solstice) 改写而来。每一处留下了多少、改了什么，都写在第三方说明里。
