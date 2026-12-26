# MAXLecture

[English](README.md) | 简体中文

MAXLecture 是一个 Mac 应用，把课件整理成画布上的章节和卡片。你可以对着原文读卡片、写自己的笔记，不懂的地方直接问 AI。另有 Windows 试用版，还没有在真实的 Windows 电脑上测试过。

![第一次打开时的引导](screenshot-zh.png)

## 能做什么

- **导入**：支持 PDF、Word、PowerPoint、Markdown 和网页。拖进一个文件夹，每个文件变成一讲，合成一门课程。B 站和 YouTube 链接会存成视频卡片。
- **识别扫描件**：扫描版 PDF 用 macOS 自带的文字识别来读，在你的 Mac 上完成。Windows 上没有这个功能。
- **三种看法**：树状图、嵌套框，以及原文和卡片左右对照。卡片显示多少文字由你选。
- **记号和笔记**：高亮、画下划线、写笔记；卡片之间可以自己连线，也可以让 AI 找联系。
- **问 AI**：可以问一张卡片、一讲或整门课程。「问 AI」的回答会标出课件页码，也能直接改画布。
- **互动图解**：让 AI 为一张卡片做一个可以操作的图解。
- **往年考题**：试卷会拆成一道道题，并和课件连起来。
- **导出**：存成离线网页或 PDF。导出 PDF 时用电脑上的 Chrome 或 Edge，没有就用打印对话框。
- **回收站和备份**：删掉的文档保留 30 天，应用每天备份一次。
- 界面有中文和英文。

## 需要什么

- Apple 芯片的 Mac；或者 64 位 Windows 10 / 11 电脑，用 [Windows 试用版](#windows-试用版)。Windows 版已经能打包，但还没有在真实电脑上运行过。Intel Mac 和 Linux 没有测试过。
- Node.js 24.15 或更新的 24.x 版本（用 24.21.0 验证过）和 npm。
- AI 功能需要下面其中一样：
  - 装好并用你自己的账号登录的 [Claude Code](https://code.claude.com/docs/en/setup) 或 [Codex](https://developers.openai.com/codex/cli)，也支持 Antigravity CLI。
  - Anthropic、OpenAI、Google Gemini 或 DeepSeek 的 API Key。上面几个应用都用不了时才会用它。

AI 用量算在你自己的套餐或账单里。你的套餐能不能这样用，以服务商的条款为准，请自行确认。读卡片、写笔记、做记号和自己连线不需要 AI。

## 打包 Mac 应用

```bash
npm ci
npm run desktop:app
```

应用会生成在 `release/mac-arm64/MAXLecture.app`，把它拖进「应用程序」。它的签名只供打包它的这台 Mac 使用。

如果你的终端设了 `NODE_ENV=production`，请改用 `npm ci --include=dev`。

## Windows 试用版

```bash
npm ci
npm run desktop:win
```

安装包会生成在 `release/MAXLecture-Setup-<版本号>-x64.exe`。目前是在 Mac 上打包的，还没有试过在 Windows 上打包。

这是给 64 位 Windows 10 和 11 的第一个版本，**还没有在真实的 Windows 电脑上测试过**，可能会有问题，请保留好原文件。遇到问题欢迎提 issue。

- 安装包没有签名，Windows SmartScreen 很可能会提示「未知发布者」。
- 不能识别扫描版 PDF，这个功能用的是 macOS。
- 导出的文件里是原文的文字，没有 PDF 页面的图片。
- Antigravity 在 Windows 上只能处理很短的内容，导入课件请用 Claude Code、Codex 或 API Key。

## 开发

```bash
npm ci
npm run dev
```

打开 http://localhost:5173 。本机服务监听 127.0.0.1:3020。

```bash
npm run typecheck
npm test
npm run build
```

## 数据存在哪里

| | 文件夹 |
|---|---|
| Mac 应用 | `~/Library/Application Support/MaxLec`（MaxLec 是应用以前的名字） |
| Windows 试用版 | `%APPDATA%\MaxLec` |
| `npm run dev` | 本仓库里的 `data/`，或 `MAXLEC_DATA_DIR` 指定的文件夹 |

Mac 应用的每日备份在 iCloud 云盘开着时存到 iCloud 云盘，否则存在数据文件夹里。Windows 版存在数据文件夹里。`npm run dev` 不会写入 iCloud 云盘。

## 隐私

- MAXLecture 没有自己的服务器，也没有账号。你的资料存在你自己的电脑上。
- 使用 AI 时（包括导入课件），课件、卡片和问题里的文字会发给你所用的服务商。你在消息里附上的图片和文档也会发过去。
- API Key 不加密，存在数据文件夹的 `model-config.json` 里，只有你的 macOS 用户能读；在 Windows 上，除了用户文件夹本身的权限，没有别的保护。备份里不含 API Key。
- 导入网页时会从该网站下载内容。视频卡片会加载 YouTube 或 B 站的播放器。

## 许可证

Copyright (C) 2026 Max

MAXLecture 是自由软件，按 GNU Affero 通用公共许可证第 3 版（AGPL-3.0-only）发布，不提供任何担保。全文见 [LICENSE](LICENSE)。

MAXLecture 是独立项目，与 Anthropic、OpenAI 以及文中提到的其他服务商没有隶属或背书关系。
