# MAXLecture

English | [简体中文](README.zh-CN.md)

MAXLecture turns lecture files into chapters and cards on a canvas, on your Mac. There is also a Windows trial version that has not been tested on a real PC yet. You read the cards beside the original pages, add your own notes, and ask AI about what you do not understand.

![The guide that opens on first launch](screenshot-en.png)

## What it does

- **Import** PDF, Word, PowerPoint and Markdown files, or a web page. Drop a folder and each file becomes a lecture of one course. Bilibili and YouTube links are kept as video cards.
- **Read scans.** Scanned PDF pages are read with the text recognition built into macOS, on your Mac. Not available on Windows.
- **Three views** of the same lecture: a tree, nested boxes, and the original pages beside the cards. You choose how much text the cards show.
- **Mark and write.** Highlight, underline, add notes, and link cards by hand or let AI suggest links.
- **Ask AI** about a card, a lecture or a whole course. Answers in Ask AI show the pages they come from. The chat can also edit the canvas.
- **Interactive demos** that AI makes for a card.
- **Past exam papers** are split into questions and linked to the lectures.
- **Export** to an offline web page or a PDF. PDF export uses Chrome or Edge if you have one, otherwise the print dialog.
- **Trash and backups.** Deleted documents stay for 30 days. The app backs up once a day.
- The interface is in English and Chinese.

## What you need

- A Mac with Apple silicon, or a 64-bit Windows 10 or 11 PC for the [Windows trial version](#windows-trial-version). The Windows version has been built but never run on a real PC. Intel Macs and Linux have not been tested.
- Node.js 24.15 or later in the 24 series (checked with 24.21.0) and npm.
- For the AI features, one of:
  - [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli), installed and signed in with your own account. The Antigravity CLI is supported too.
  - An API key from Anthropic, OpenAI, Google Gemini or DeepSeek. It is used when none of the apps above can be used.

AI use counts towards your own plan or bill. Whether your plan may be used this way is set by the provider's terms, so please check them. Reading, notes, marks and your own links work without AI.

## Build the Mac app

```bash
npm ci
npm run desktop:app
```

The app is written to `release/mac-arm64/MAXLecture.app`. Drag it into Applications. It is signed for the Mac that built it only.

If your shell sets `NODE_ENV=production`, use `npm ci --include=dev`.

## Windows trial version

```bash
npm ci
npm run desktop:win
```

The installer is written to `release/MAXLecture-Setup-<version>-x64.exe`. It has been built on a Mac; building it on Windows has not been tried.

This is a first version for 64-bit Windows 10 and 11. **It has not been tested on a real PC**, so expect problems and keep your original files. If something does not work, please open an issue.

- The installer is not signed. Windows SmartScreen will probably warn about an unknown publisher.
- Scanned PDF pages cannot be read, because that uses macOS.
- Exports show the original's words, not pictures of the PDF pages.
- Antigravity takes only short prompts on Windows, so use Claude Code, Codex or an API key to import files.

## Develop

```bash
npm ci
npm run dev
```

Open http://localhost:5173. The local server listens on 127.0.0.1:3020.

```bash
npm run typecheck
npm test
npm run build
```

## Where your data is

| | Folder |
|---|---|
| Mac app | `~/Library/Application Support/MaxLec` (MaxLec is the app's earlier name) |
| Windows trial version | `%APPDATA%\MaxLec` |
| `npm run dev` | `data/` in this repository, or the folder in `MAXLEC_DATA_DIR` |

The Mac app keeps its daily backups in iCloud Drive when iCloud Drive is on, otherwise in the data folder. The Windows version keeps them in the data folder. `npm run dev` never writes to iCloud Drive.

## Privacy

- There is no MAXLecture server or account. Your library is stored on your computer.
- When you use AI, including when you import a file, text from your lectures, cards and questions goes to the provider you use. Pictures and documents you attach to a message are sent as well.
- API keys are saved unencrypted in `model-config.json` in the data folder, readable only by your macOS user. On Windows the file has no protection beyond that of your user folder. They are not included in backups.
- Importing a web page downloads it from its site. Video cards load the player of YouTube or Bilibili.

## Licence

Copyright (C) 2026 Max

MAXLecture is free software under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). It comes without any warranty. See [LICENSE](LICENSE).

MAXLecture is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI or any other provider named here.
