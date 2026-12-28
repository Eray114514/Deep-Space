# 参与深空 · Contributing

<kbd>中</kbd>&nbsp;简体中文 &nbsp; · &nbsp; [<kbd>EN</kbd>&nbsp;English](#english)

谢谢你愿意帮忙。报 Bug、提建议、分享截图都走 [Issues](https://github.com/Eray114514/Deep-Space/issues/new/choose)；想改代码，就按下面的方式提 Pull Request。

## 跑起来

```sh
git clone https://github.com/Eray114514/Deep-Space.git
cd Deep-Space
npm install
npm run dev        # http://127.0.0.1:8000
```

开发时直接改 `src/` 下的 ES 模块，刷新浏览器就生效，不需要构建。游戏只用 WebGPU；`?quality=performance` 固定画质。浏览器控制台里的 `window.NMS` 是调试接口，比如 `NMS.land(0)` 降落到母星、`NMS.teleport(0, 0.5)` 飞到半个半径的高度、`NMS.warpToStar(id)` 跃迁。

## 提交之前

- **测试跟改动大小走。** 小改动跑 `npm test` 加一条相关的专项（专项命令见 `package.json`）；跨系统的改动再跑 `npm run test:smoke`。浏览器测试默认用本机 Chrome 和显卡。
- **看过画面再提交。** 测试通过不代表画面对。视觉改动请自己截图看过，并附在 PR 里；`node tools/visual-audit.js` 可以一次拍一组固定机位。
- **保持确定性。** 宇宙由种子生成，不要用 `Math.random()`；新内容从种子和 `src/rng.js` 派生，尽量用新的 RNG 命名空间，免得改写已有的星系。
- **不提交扫描素材。** Quixel Megascans 的原始文件和转换结果都不能进仓库（`assets-src/`、`assets/fab/` 已在 `.gitignore` 里）。缺这些文件时游戏必须能回退，不能报错。
- **代码风格**：ES 模块，两空格缩进，分号，单引号；变量和函数用 `camelCase`，类用 `PascalCase`，文件名用 kebab-case。
- **提交信息**用 Conventional Commits，例如 `fix: keep the horizon level in planetary flight`。一次提交只做一件事。

PR 里请写清楚玩家能看到什么变化、动了哪些系统、跑了哪些验证命令。

## 怎样加一门语言

只需要翻译，不用改游戏代码。

1. `node tools/i18ncheck.js --new ja "日本語"` 生成空模板 `src/i18n/ja.js`（代码换成你的语言，名称用这门语言自己的写法）。
2. 照 `src/i18n/GLOSSARY.md` 里的术语翻译每个空字符串。每条上面的注释是英文原文；花括号占位符要保留；没填的条目会显示英文。
3. 把命令打印出的那一行加进 `src/i18n/languages.js`。
4. 跑 `node tools/i18ncheck.js`，再用 `node tools/ui-shots.js --lang ja` 看版面有没有挤出框。

## 想适配手机和平板

现在不支持，但非常欢迎有人把它做好。几个起点：

- **先放行**：手机会被 `index.html` 里 `mobile-gate` 那一小段脚本拦下，开发时先去掉它。
- **最难的是内存和性能**：游戏启动要占几个 GB 内存，手机浏览器常常直接把页面刷新掉。先解决这个，再做界面。
- **触屏操作**：旧的虚拟摇杆和按键已经在提交 `22210500` 里删掉，它没有好好适配过小屏幕，可以参考，不必照搬。

## 许可

你写的代码，版权仍然是你的。提交 PR 就表示你同意它按项目的[许可](LICENSE)发布：MIT，外加署名要求。

- **不用改许可文件，也不用把名字加进去。** 别人署名时写 Deep Space 并链接到本仓库，这一行就代表所有贡献者。你的名字留在提交记录和 GitHub 的贡献者列表里。
- **PR 里有别人的代码或素材时**，在 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 写明来源、许可，以及改了多少。

---

## English

Thanks for helping. Bug reports, ideas and screenshots go to [Issues](https://github.com/Eray114514/Deep-Space/issues/new/choose); for code, open a pull request as below.

### Run it

```sh
git clone https://github.com/Eray114514/Deep-Space.git
cd Deep-Space
npm install
npm run dev        # http://127.0.0.1:8000
```

Edit the ES modules in `src/` and reload; there is no build step. The game runs on WebGPU only; add `?quality=performance` to pin the quality. `window.NMS` in the console is the debug API: `NMS.land(0)` lands on the homeworld, `NMS.teleport(0, 0.5)` puts you half a radius up, `NMS.warpToStar(id)` warps.

### Before you open a pull request

- **Test in proportion.** For a small change, run `npm test` plus one related suite (see `package.json`); for changes across systems, also run `npm run test:smoke`. Browser tests use your local Chrome and GPU.
- **Look at the result.** Passing tests don't mean it looks right. Screenshot visual changes yourself and attach them; `node tools/visual-audit.js` shoots a fixed set of views.
- **Stay deterministic.** The universe grows from a seed, so never use `Math.random()`. Derive new content from the seed through `src/rng.js`, ideally in a new RNG namespace so existing systems don't change.
- **Never commit scanned assets.** Quixel Megascans source files and anything converted from them stay out of git (`assets-src/` and `assets/fab/` are ignored). The game must fall back without them, not fail.
- **Style:** ES modules, two-space indent, semicolons, single quotes; `camelCase` for variables and functions, `PascalCase` for classes, kebab-case file names.
- **Commits** follow Conventional Commits, such as `fix: keep the horizon level in planetary flight`. One change per commit.

In the pull request, describe what players will see, which systems you touched and which checks you ran.

### Add a language

It only takes translating; no game code changes.

1. `node tools/i18ncheck.js --new ja "日本語"` writes an empty template, `src/i18n/ja.js` (use your language's code and its own name).
2. Fill in the empty strings, following the terms in `src/i18n/GLOSSARY.md`. The comment above each entry is the English; keep the `{placeholders}`; whatever stays empty is shown in English.
3. Add the line the command printed to `src/i18n/languages.js`.
4. Run `node tools/i18ncheck.js`, then `node tools/ui-shots.js --lang ja` to see that nothing spills out of its box.

### Bringing it to phones and tablets

They aren't supported today, and a good port is very welcome. Where to start:

- **Let them in.** A phone is stopped by the short `mobile-gate` script in `index.html`; take it out while you work.
- **Memory and speed are the hard part.** The game needs several gigabytes just to boot, and mobile browsers often reload the page instead. Solve that before the interface.
- **Touch controls.** The old on-screen stick and buttons were removed in commit `22210500`. They never fitted a small screen well, so borrow from them rather than restore them.

### License

What you write stays yours. By opening a pull request you agree to release it under the project's [license](LICENSE): MIT with an attribution requirement.

- **You don't need to touch the license or add your name to it.** People credit Deep Space and link to this repository, and that one line stands for everyone who has contributed. Your name stays in the commit history and in GitHub's list of contributors.
- **If a pull request brings in someone else's code or assets**, say in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) where they come from, under what license, and how much was changed.
