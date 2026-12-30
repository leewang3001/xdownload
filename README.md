<div align="center">

<img src="docs/screenshots/main.png" alt="XDownload 主界面" width="880" />

# XDownload

**把 X（Twitter）上的视频与图片，批量、高清、自动地保存到本地。**

Windows 桌面应用 · 单文件便携版 · 无需安装 Node.js

[![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4?style=for-the-badge&logo=windows&logoColor=white)](#)
[![Electron 45](https://img.shields.io/badge/Electron-45-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)](LICENSE)

</div>

<div align="center">

[![Download XDownload.exe](https://img.shields.io/badge/Download-XDownload.exe-2ea44f?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/leewang3001/xdownload/releases/latest/download/XDownload.exe)
[![Latest Release](https://img.shields.io/github/v/release/leewang3001/xdownload?style=for-the-badge&label=release)](https://github.com/leewang3001/xdownload/releases/latest)
[![GitHub Stars](https://img.shields.io/github/stars/leewang3001/xdownload?style=for-the-badge&logo=github)](https://github.com/leewang3001/xdownload/stargazers)

</div>

> **把 XDownload 放在后台，打开「自动刷剪贴板」和「自动下载（扫货）」——之后你只需要一只手。** 在 X 上选中喜欢的图片/视频，右键复制链接（`copy_url`）：它会自动进入待下载列表并被自动提交。等你回头时，它可能已经落盘，或正在落盘的路上。

XDownload 是一个**本地运行**的 Windows 桌面应用：把 X（Twitter）推文里的**视频与图片**批量保存到电脑，视频默认选择**最高码率 MP4**，图片保存**原图**。它的设计目标是让“收藏 X 上的媒体”变成一件顺手的事：

- **看到就复制**：打开「自动刷剪贴板」后，每一次复制只要包含推文链接，就会自动进入待下载列表；
- **复制就落盘**：再打开「自动下载（扫货）」，每 5 秒（可调）自动把待下载列表提交并清空。你只需在 X 上右键 `copy_url`，不用切回 XDownload、不用按快捷键、不用点「提交下载」；等你想起它时，那张图片/视频可能已经躺在硬盘里，或正在落盘的路上；
- **自动扫货不打扰**：列表有内容才提交，空列表静默跳过并从头计时；开始时不弹提示，整批下载完成后才通知；
- **一键开下**：按 `Ctrl+Alt+D`，列表立即清空并转入后台下载；开始、空列表、完成都会弹出系统通知；
- **不用守着**：后台队列自动解析、选择最高清晰度、重试失败项，整批完成后汇总结果。

**不登录 X 也能使用**；登录是可选项，仅在需要提高受限推文解析成功率时使用。本应用没有自己的服务器，没有广告，也不会把媒体或 Cookie 中转给作者。

> [!NOTE]
> 本项目与 X Corp. 无关联。请仅下载你有权保存的内容，遵守 X 的服务条款和当地法律。

## 目录

- [功能亮点](#功能亮点)
- [界面预览](#界面预览)
- [快速开始](#快速开始)
- [使用指南](#使用指南)
- [默认设置](#默认设置)
- [它是如何工作的](#它是如何工作的)
- [登录与隐私](#登录与隐私)
- [常见问题](#常见问题)
- [已知限制](#已知限制)
- [从源码构建](#从源码构建)
- [项目结构](#项目结构)
- [贡献与反馈](#贡献与反馈)
- [License](#license)

## 功能亮点

- **批量提取链接**：粘贴任意文本，自动识别其中的 X/Twitter 推文链接——支持 `x.com` / `twitter.com`、`mobile.` / `m.`、`/i/web/status/...`、裸 `/status/<id>`、带 query 参数，以及 `fxtwitter.com` / `vxtwitter.com` / `fixupx.com` / `fixvx.com` 等镜像域名；按推文 ID 去重。
- **自动刷剪贴板**：打开开关后，每一次复制只要文本里含推文链接，就会自动追加到待下载列表——不用粘贴、不用点按钮。默认每 **100ms** 轮询一次，可在设置中调整（50–2000ms）；列表内自动去重；超过 100KB 的文本会跳过。
- **自动下载（扫货）**：右上角开关，默认关闭。开启后每 **5 秒**（设置页可调 1–300 秒）定时扫描“仓库”（待下载列表）：列表非空则一次性提交全部并清空（后台批量下载），空列表则静默跳过，并从该次扫描重新计算下一个完整间隔。自动扫货不弹开始提示，整批下载完成后照常弹完成通知；开关状态与间隔都会持久化。配合「自动刷剪贴板」，你只需在 X 上右键 `copy_url`，“入库 → 排队 → 落盘”全自动完成。
- **全局快捷键提交**：默认 `Ctrl+Alt+D`（可修改或禁用）。按下后，待下载列表立即清空并转为后台批量任务；**开始、列表为空、整批完成都会弹系统通知**，不用等下载完才知道快捷键生效；之后的新复制会进入全新的列表。
- **最高清晰度**：视频选择所有 MP4 变体中**码率最高**的一个（忽略 m3u8/HLS 流）；图片取**原图**（`name=orig`）；一条推文含多个图片/视频时逐条下载。
- **可靠的后台下载**：解析并发 2、下载并发 3（均可调）；失败不阻塞其他任务；最多 3 次指数退避重试（1s/2s/4s + 抖动）；404、空文件、非媒体内容等永久错误不重试；失败原因保留在失败列表，不会被静默丢弃。
- **批量完成汇总**：整批结束后弹出系统通知，并显示成功/失败推文数、文件数、失败 URL 摘要。
- **多种解析来源自动回退**：未登录时依次尝试 `fxtwitter` → `X GraphQL（游客）` → `vxtwitter`；登录后优先尝试携带 Cookie 的 X 官方 GraphQL，失败时自动回退并在任务里给出提示。
- **可选登录**：应用内打开 X 登录窗口，或导入包含 `auth_token` 与 `ct0` 的 Cookie；未登录也能正常下载公开推文。
- **本地持久化**：保存目录、剪贴板开关与间隔、快捷键、并发数、待下载列表、失败列表都会持久化；日志写入前统一脱敏。
- **单文件便携版**：打包为一个 `XDownload.exe`，无需安装 Node.js 或任何运行时；自动遵循 Windows 系统代理设置。

## 界面预览

| 待下载列表 | 下载完成 |
| :---: | :---: |
| ![待下载列表](docs/screenshots/pending.png) | ![下载完成](docs/screenshots/completed.png) |

左：剪贴板自动追加后的待下载列表；右：整批下载完成后的队列与汇总。顶图为主界面。

## 快速开始

### 下载可执行文件

前往 [Releases](https://github.com/leewang3001/xdownload/releases) 下载最新版 `XDownload.exe`，双击运行即可（Windows x64，单文件，无需安装）。

> [!TIP]
> 当前 exe 尚未做代码签名，首次启动时 Windows SmartScreen 可能提示“Windows 已保护你的电脑”。点击“更多信息” → “仍要运行”即可；如果你不放心，可以按[从源码构建](#从源码构建)自行打包。

### 第一次使用

1. 打开 XDownload，可在「设置」中修改保存目录（默认 `%USERPROFILE%\Downloads\XDownload`）。
2. 在 X 网页或 App 中复制推文链接，或把链接粘贴到「添加链接」输入框。
3. 打开右上角的「自动刷剪贴板」，之后复制的推文链接会自动进入「待下载列表」。
4. （可选）打开右上角的「自动下载（扫货）」，让应用每隔几秒自动把列表里的链接提交下载；间隔可在「设置」中修改。
5. 想立刻下载时，按 `Ctrl+Alt+D` 或点击「提交下载」；如果已经打开「自动下载（扫货）」，也可以什么都不做，等它自动提交。
6. 下载完成后会弹出系统通知；在「下载队列」查看进度、清晰度、文件名，在「失败列表」查看失败原因。

### 从源码运行

需要 Node.js ≥ 22 与 pnpm ≥ 10，操作步骤见[从源码构建](#从源码构建)。

## 使用指南

### 手动批量添加

在「添加链接」文本框中粘贴内容（可以一次多行、多条链接、带文字），点击「加入待下载列表」或按 `Ctrl+Enter`。应用会提取所有有效推文链接并按推文 ID 去重；没有有效链接时会给出提示，不影响已经加入的内容。

### 自动刷剪贴板（推荐工作流）

1. 点击右上角「自动刷剪贴板」开关（状态会持久化）。
2. 之后每次复制的任何文本，只要包含推文链接，就会自动加入「待下载列表」：
   - 一次复制里有多条链接会全部加入，已在列表里的链接自动去重；
   - 打开开关时会以当前剪贴板内容作为基线，**不会**把打开之前复制的内容加入；
   - 超过 100KB 的文本会跳过并写入日志；
   - 轮询间隔默认 **100ms**，可在「设置 → 剪贴板轮询间隔」调整为 50–2000ms。
3. 关闭开关后立即停止监听。

> [!NOTE]
> Electron 主进程没有剪贴板变化事件，因此这里采用定时轮询；Windows 剪贴板只有一个“槽位”，极短时间内被后一次复制覆盖的内容无法再被读到。想要更灵敏可以把间隔调到 50ms，或把链接粘贴到「添加链接」输入框。

### 自动下载（扫货）：复制链接，剩下的交给它

设置好保存目录后，让 XDownload 在后台开着，并打开右上角的「自动刷剪贴板」和「自动下载（扫货）」。之后你几乎不需要再回到 XDownload：

1. 在 X 上看到中意的图片/视频，鼠标选中它，右键复制链接（`copy_url`）；
2. 剪贴板一出现推文链接，「自动刷剪贴板」立刻把它加入「待下载列表」；
3. 最多 **5 秒**（可在「设置 → 自动下载（扫货）」调整 1–300 秒）后，「扫货」把列表中的所有链接一次性提交到后台队列，并清空列表；
4. 你还没切回 XDownload，那张图片或那段视频就可能已经躺在保存目录里了——或者正在落盘的路上。

> **一句话：你在 X 上负责“看到、右键、复制”，XDownload 负责“入库、排队、落盘”。**

开关与规则：

- 默认关闭；关闭时不会自动消耗列表。开关状态与间隔都会持久化。
- 开启后每隔 **5 秒** 扫描一次；修改间隔后从当前时刻重新计时。
- 每次扫描：
  - **列表非空**：一次性提交当前所有链接并立即清空列表，转入后台批量下载（解析、最高清晰度、重试、汇总与快捷键提交一致）；
  - **列表为空**：直接跳过，并从这次扫描重新计算下一个完整间隔，不会因为空列表而连续乱跳。
- 自动扫货开始时不弹系统通知，也不弹应用内开始提示，避免每几秒打扰一次；**整批下载完成后照常弹出完成通知**，并在「下载队列」顶部显示本批汇总。
- 可以和手动添加配合：两次扫描之间复制或加入的链接会累积在仓库里，下一次扫货统一提交。如果上一批还在下载，新提交的任务会追加到同一个后台队列继续下载（与快捷键提交的行为一致，只是不弹开始提示）。
- 想立刻下载时，随时按 `Ctrl+Alt+D` 或点击「提交下载」即可；自动扫货只是额外的定时自动提交。

> [!NOTE]
> 剪贴板监听识别的是**推文链接**（`x.com/.../status/...`，带 `/photo/1`、`/video/1` 后缀也可以）；`pbs.twimg.com` 的图片直链目前不会被识别。右键菜单如果没有“复制链接”选项，可以用帖子的「分享 → 复制链接」。链接入库后，应用会按整条推文解析并下载其中的媒体（同帖多张图会全部下载，视频取最高码率 MP4，图片取原图）。

### 全局快捷键提交

- 默认快捷键 **`Ctrl+Alt+D`**，应用在后台或未聚焦时也可以使用。
- 按下后**立即弹出系统通知**：
  - 成功提交：标题“XDownload 批量下载已开始”，正文写明提交条数；
  - 列表为空：标题“XDownload 未开始下载”，正文提示“待下载列表为空，未提交下载。”；
  - 点击通知可把主窗口带到前台。
- 待下载列表立即清空，其中每条推文作为后台任务进入队列；之后的新复制/新手动添加进入全新的列表。
- 上一批仍在下载时再次提交：界面和快捷键都会提示当前任务数，新任务追加到同一队列继续下载。
- 整批结束后弹出完成通知（成功/失败数量与失败摘要），应用内「下载队列」顶部显示上一批汇总。
- 快捷键可在设置中修改或禁用；如果新快捷键被其他程序占用、注册失败，应用会提示并恢复原快捷键。

### 设置与日志

- **设置页**：保存目录（输入/浏览/打开）、解析并发（1–4）、下载并发（1–5）、剪贴板轮询间隔、自动下载（扫货）间隔（1–300 秒）、全局快捷键、登录状态与登录/导入/退出。
- **日志页**：最近 300 条应用日志；Cookie、`auth_token`、`ct0`、`Bearer` 等敏感值写入前会被替换为 `[REDACTED]`。
- **失败列表**：解析/下载失败均显示明确原因（哪个解析源、什么错误），可一键清除。

## 默认设置

| 项目 | 默认值 | 说明 |
| --- | --- | --- |
| 保存目录 | `%USERPROFILE%\Downloads\XDownload` | 可在设置页修改，需为绝对路径 |
| 文件命名 | `{screen_name}_{tweet_id}_{media_index}.{ext}` | 例：`NASAArtemis_2137973761336905920_1.mp4`；`media_index` 从 1 开始（GIF 也占位）；同名文件不覆盖，自动追加 `-2`、`-3`… |
| 解析并发 | `2` | 可调 1–4 |
| 下载并发 | `3` | 可调 1–5 |
| 重试策略 | 最多 3 次重试，指数退避 1s / 2s / 4s + 最多 25% 抖动 | 404、非媒体内容、空文件等永久错误不重试；5xx、429、408、超时、连接重置等会重试 |
| 全局快捷键 | `Ctrl+Alt+D` | 可改或禁用 |
| 剪贴板轮询间隔 | `100ms` | 可调 50–2000ms |
| 剪贴板超长文本 | 超过 100KB（UTF-8）跳过 | 跳过并写日志 |
| 自动下载（扫货） | 关闭 | 右上角开关；开启后按间隔自动提交并清空待下载列表 |
| 自动下载间隔 | `5 秒` | 可调 1–300 秒；空列表扫描后从该次扫描重新计时 |
| 解析源顺序 | 登录时先 X 直连 → `fxtwitter` → `X GraphQL（游客）` → `vxtwitter` | 任一成功即止；失败自动回退并在任务中提示 |

## 它是如何工作的

```text
复制链接 / 手动粘贴
        ↓
提取推文 ID（去重） → 待下载列表（“仓库”，可持久化）
        ↓  自动下载（扫货）每 5 秒 / 按 Ctrl+Alt+D / 点击“提交下载”
提交并清空列表 → 后台队列：解析推文 → 选择媒体 → 下载 → 校验 → 重命名
        ↓
完成汇总 + 系统通知；失败项进入失败列表
```

1. **解析推文**：未登录时使用公开解析源——`fxtwitter`（`GET https://api.fxtwitter.com/<user>/status/<id>`）、X GraphQL 游客接口、`vxtwitter`；登录后优先使用携带 Cookie 的 X 官方 GraphQL，失败则自动回退到公开源。
2. **选择媒体**：视频从候选的 `video/mp4` 变体中选择 `bitrate` 最高的一个（忽略 m3u8/HLS）；图片把 `pbs.twimg.com` 的地址统一改为 `name=orig` 取原图。
3. **下载与校验**：媒体直链走 Electron 的 Chromium 网络栈，自动遵循 Windows 系统代理；先写入 `.part` 临时文件，校验 HTTP 状态、`Content-Type`（HTML 错误页会被判为永久失败）、`Content-Length` 与空文件后，再重命名为最终文件名。失败会自动重试，并清理临时文件。
4. **队列与通知**：解析/下载各有并发上限；任务之间互不阻塞；整批完成后汇总成功/失败数量并弹系统通知。

> [!IMPORTANT]
> 解析所用的 `fxtwitter`、`vxtwitter` 与 X 游客接口都是第三方公开接口，不属于 X 官方 API，可能随时变更、限流或变更响应格式；应用会按顺序回退，全部失败时给出每个源的具体原因。

## 登录与隐私

不登录也能正常下载公开推文。需要访问“登录后才可见”的推文时，可以在设置中登录：

- **方式 A：应用内登录窗口**：点击“打开 X 登录窗口”，在 X 官方页面完成登录。应用检测到会话 Cookie（`auth_token` 与 `ct0`）后自动保存并关闭窗口；会话保存在独立的持久化 Electron 分区 `persist:x-login` 中。
- **方式 B：导入 Cookie**：把包含 `auth_token=...` 与 `ct0=...` 的 Cookie 内容粘贴到“导入 Cookie”文本框，点击导入。

**隐私承诺**

- 携带 Cookie 的请求**只发往 `x.com` / `api.x.com`**，不会发送给 `fxtwitter`、`vxtwitter` 或媒体 CDN。
- Cookie 不会写入源码、设置文件或日志；设置里只记录登录来源（`session` 或 `imported`），日志写入前统一脱敏。
- 退出登录会清除登录分区中的 Cookie 与登录来源标记。
- **不承诺绕过任何访问控制**：登录只是提高解析成功率；受限内容仍取决于 X 侧策略（账号权限、敏感内容设置、推文被删除/仅粉丝可见等），失败时会明确报错并回退公开源。
- 请勿把自己的 Cookie 发给他人或提交到任何仓库；它等同于你的 X 登录会话。

**数据位置**

- 应用数据：`%APPDATA%\XDownload\`（`settings.json`、`pending.json`、`failures.json`、`login.json`、`logs\xdownload.log`）
- 登录会话：`%APPDATA%\XDownload\Partitions\x-login`
- portable 版每次运行会解压到 `%TEMP%\XDownload\`，但**用户数据与下载文件不在这里**。

## 常见问题

### 不登录能用吗？

可以。公开推文可以通过公开解析源正常下载；登录只是提高受限推文的解析成功率。

### 登录后为什么仍显示“已回退公开源”？

任务卡片会出现类似“已登录 X，但携带 Cookie 的 X 直连解析失败（原因），已回退公开源。”的提示，来源标签变为 `fxtwitter` 等。常见原因是 Cookie 失效/过期、账号无权查看该推文，或 X 接口发生变化。此时下载仍会继续，只是没有用到登录会话。

### 为什么文件名带 `_1`、`_2`？

`media_index` 是媒体在推文里的原始顺序（从 1 开始）；没有文件被覆盖，同名冲突会自动追加 `-2`、`-3`。

### 为什么“最高清晰度”不是 4K？

X 对不同视频提供的 MP4 变体不同；XDownload 选择**当前推文提供的所有 MP4 变体中码率最高的一个**，不下载 m3u8/HLS 流。如果推文只提供 HLS，就会给出失败/警告。

### 剪贴板监听会不会漏掉复制？

剪贴板监听是轮询式（默认 100ms），极短时间内的多次复制如果被后一次覆盖，只能读到最新内容——这是 Windows 剪贴板单槽位决定的。可以调低间隔，或用手动粘贴兜底。

### 自动下载（扫货）会频繁弹提示吗？会不会空转？

不会。自动扫货只有在列表**非空**时才提交，而且不弹开始提示；列表为空就跳过并从该次扫描重新开始计时。整批下载完成后才弹出完成通知。扫描次数不会消耗链接；每条链接在提交前仍按推文 ID 去重。

### 复制链接之后还需要按快捷键或点「提交下载」吗？

不需要。同时打开「自动刷剪贴板」和「自动下载（扫货）」后，复制到的推文链接会自动进入待下载列表，最多一个扫货间隔（默认 5 秒）后自动提交并清空列表。你唯一要做的是在 X 上看到喜欢的图片/视频时复制链接——等你回头时，它可能已经落盘，或正在落盘的路上。

### Windows 提示“未知发布者”？

便携版 exe 未做代码签名，SmartScreen 可能提示。点击“更多信息”→“仍要运行”；也可以从源码自行构建。

### 数据会上传到哪？

本应用没有自建服务器；解析请求直接发往公开接口或 X，媒体文件从 X CDN 直接下载到本机。不会把媒体、设置或 Cookie 上传给作者。

### 下载失败怎么办？

查看「失败列表」中的原因；失败项不会阻塞其他任务。可调整并发、检查网络/代理后重试。第三方接口变更时可能需要等待项目更新。

## 已知限制

- 仅支持公开推文的**视频与图片**；GIF、MP3/音频、直播、Spaces 暂不支持（含 GIF 的推文会跳过 GIF 并下载其余媒体）。
- 依赖第三方公开接口，不是 X 官方 API，接口可能变化或限流。受保护账号、已删除或仅粉丝可见的推文在无权限时会失败。
- 仅提供 Windows x64 打包；单文件 exe 未签名；使用单实例锁（测试可用 `--xdownload-multi` 绕过）。
- 不做转码、不做去重（同一媒体不同推文会各自保存）、无断点续传（重试会重新下载该文件）。
- 剪贴板监听为轮询式，极端情况下可能漏掉被覆盖的复制。
- 自动下载（扫货）按固定间隔扫描（默认 5 秒），不是实时触发；想立即提交请按快捷键或点击“提交下载”。
- 系统通知依赖 Windows 通知设置；若通知被关闭，应用内汇总与失败列表仍然可用。
- 请仅用于保存你有权保存的内容，并遵守 X 的服务条款与当地法律。

## 从源码构建

**环境**：Windows x64、Node.js ≥ 22、pnpm ≥ 10。

```powershell
pnpm install          # 安装依赖（Electron 二进制需要网络/代理）
pnpm test             # Vitest 单元测试（全部 mock，不依赖真实网络）
pnpm run build        # 类型检查 + 构建渲染进程 + 打包主进程/preload 到 dist/
pnpm run package      # build + electron-builder portable → release/XDownload.exe
pnpm run dev          # 开发模式（Vite dev server + Electron）
```

### 测试

- `pnpm test`：当前 **13 个单元测试文件、160 个用例通过**（另有 1 个真实网络 smoke 文件默认跳过，内含 3 个用例）。覆盖 URL 提取/去重、媒体选择、解析源回退、Cookie 解析、并发队列、重试、命名、设置校验、剪贴板、自动下载调度、热键通知等纯逻辑。
- 真实网络冒烟测试（可选）：

```powershell
$env:XDOWNLOAD_SMOKE = '1'
# 如果 Node 原生 fetch 需要走代理：
$env:NODE_USE_ENV_PROXY = '1'
$env:HTTPS_PROXY = 'http://127.0.0.1:7890'
$env:HTTP_PROXY  = 'http://127.0.0.1:7890'
pnpm run smoke:real
```

测试默认使用两条公开的 NASA 示例推文，可通过 `XDOWNLOAD_SMOKE_VIDEO_ID` / `XDOWNLOAD_SMOKE_PHOTO_ID` 覆盖。

### 调试与端到端参数

应用内置用于自动化验证的启动参数：`--xdownload-user-data=<dir>`（隔离数据目录）、`--xdownload-multi`（多实例）、`--xdownload-diagnostics=<json>`（输出窗口/快捷键/状态诊断）、`--xdownload-screenshot=<png>`、`--xdownload-exit-after-diagnostics`，以及 `--xdownload-e2e=clipboard-download|hotkey|auto-download|invalid-and-empty`（端到端场景）。这些参数在开发版和打包版中均可用，详见 `src/main/main.ts` 与 `src/main/e2e.ts`。

<details>
<summary>构建/打包常见问题</summary>

- **请使用真正的 Node.js 执行构建/打包**。如果 `node` 实际是 Electron 自带的 Node（`process.versions.electron` 存在），electron-builder 的 yargs CLI 可能报 `Unknown argument: ...cli.js`，其 asar 操作也会受到 Electron asar 钩子干扰。本仓库的 `scripts/package.mjs` 已改用 electron-builder 的编程式 API 来规避 CLI 问题。
- 如果 `node_modules/electron/dist/electron.exe` 缺失，可执行 `node node_modules/electron/install.js`；网络受限时可设置 `ELECTRON_MIRROR` 或代理。
- 打包使用 portable 目标；构建产物位于 `release/XDownload.exe`，运行时解压到 `%TEMP%\XDownload`。
- 若在 Electron 运行时中启动 GUI，请先移除 `ELECTRON_RUN_AS_NODE` 环境变量。

</details>

## 项目结构

```text
xdownload/
├─ src/
│  ├─ core/                 # 纯逻辑（无 Electron 依赖，可单测）
│  │  ├─ url.ts             # 推文链接提取/去重/规范化
│  │  ├─ media.ts           # 媒体选择：最高码率 MP4、原图
│  │  ├─ sources/           # fxtwitter、X GraphQL（游客/登录）、vxtwitter、解析回退
│  │  ├─ download.ts        # .part 下载、进度、重试、校验
│  │  ├─ engine.ts          # 待下载列表、批次、任务状态机、并发、汇总
│  │  ├─ naming.ts / retry.ts / queue.ts / clipboard.ts / pending.ts
│  │  └─ cookies.ts / settings.ts / redact.ts / hotkey-notice.ts
│  ├─ main/                 # Electron 主进程：窗口、服务、登录、剪贴板、自动扫货、热键、日志
│  ├─ preload/preload.ts    # contextBridge 暴露 window.xdownload
│  ├─ renderer/             # Vite 渲染进程（TypeScript + HTML/CSS）
│  └─ shared/api.ts         # 共享 API 类型
├─ tests/                   # Vitest 单元测试 + smoke.real.test.ts
├─ scripts/                 # 构建、开发、打包、图标生成
├─ docs/screenshots/        # 界面截图
├─ build/icon.ico           # 应用图标
├─ electron-builder.yml     # portable 单文件打包配置
└─ package.json
```

## 贡献与反馈

- 发现 Bug 或有新需求：欢迎在 [Issues](https://github.com/leewang3001/xdownload/issues) 中提出，并附上 Windows 版本、操作步骤、相关日志（请先隐藏个人信息）。
- 想提交代码：Fork 后新建分支，确保 `pnpm test` 与 `pnpm run build` 通过，再发起 Pull Request。
- 如果这个项目对你有帮助，欢迎点一个 ⭐ **Star**，让更多人看到它。

## English

**XDownload** is a local Windows desktop app for batch-downloading videos and photos from X (Twitter) in the highest available quality. It watches your clipboard for tweet links; with the optional “auto-download” (扫货) mode enabled, copying a tweet link is all you do — it enters the queue automatically and may already be on disk (or on its way) before you switch back to the app. You can also submit manually with the global hotkey (`Ctrl+Alt+D`). Downloads run in the background with automatic fallbacks and retries, and the app notifies you when the batch is done. Login is optional; public tweets work without an account. Built with Electron, TypeScript and Vite, and packaged as a single portable `.exe`. See the Chinese sections above for details. MIT licensed.

## License

MIT © 2026 XDownload contributors. 详见 [LICENSE](LICENSE)。
