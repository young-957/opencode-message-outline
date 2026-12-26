# Message Outline · 消息导航

在 **OpenCode Desktop V2** 里找回之前的回答。每条提问对应一枚刻度或一个数字。悬停预览问答，点击回到原文，也可以按关键词或序号搜索当前会话的提问。

Find an earlier answer in OpenCode Desktop V2. Search prompts, hover to preview replies and click to jump. [English guide](#english)

![左图为浅色主题下的左侧序号，右图为深色主题下的右侧刻度。两侧都能悬停预览问答。](./message-outline-preview.png)

## 安装

在终端运行下面的命令，从 [npm](https://www.npmjs.com/package/opencode-message-outline) 安装到 OpenCode 全局配置。

```sh
opencode plugin add opencode-message-outline
```

也可以用 `opencode plugin add github:young-957/opencode-message-outline`，或[下载 v0.3.0 ZIP](https://github.com/young-957/opencode-message-outline/releases/download/v0.3.0/opencode-message-outline-0.3.0.zip)，解压后将 `message-outline` 文件夹放入 `~/.config/opencode/plugins/`。三种方式选一种即可。手动升级时替换原目录，保留同一插件 ID。

在「设置 → 扩展 → 插件」找到 **Message Outline**，核对来源后启用。打开有提问的会话即可使用。已在 macOS 上的官方 OpenCode Desktop 2.6.4 和 2.6.7 验证，使用实验性 GUI 接口 `1.22`，仅支持桌面端。

## 使用

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 显示或隐藏导航条 | `⌘⇧O` | `Ctrl+Shift+O` |
| 搜索历史提问 | `⌘⌥O` | `Ctrl+Alt+O` |
| 上一条 / 下一条提问 | `⌘⌥↑` / `⌘⌥↓` | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |

- 点击放大镜，输入提问里的关键词或 `#12` 这样的序号。选择结果并按回车定位。搜索范围为每条提问展示文本的前 2048 个 UTF-16 码元，回复仅用于预览。
- 点击上箭头回到第一条提问，点击下箭头滚到会话底部。在刻度上滚动可浏览更多提问，正文保持原位。悬停查看提问、回复摘录、时间和附件信息。
- 默认保留右侧刻度。插件设置里可切换左右位置、刻度或数字，调整宽度和间距。拖动靠近正文的边缘也能调宽。窄窗口自动隐藏。界面跟随 OpenCode 的语言设置，中文以外使用英文。
- 左侧使用浮层，无法自动跟随项目侧栏宽度。若挡住正文，在设置里调整「左侧偏移」，默认 264，收起侧栏时可试 8。系统快捷键冲突时，可在 OpenCode 的快捷键设置里搜索 `Message Outline` 改键。

长会话的正文由桌面端分页加载，极早的消息可能需要再点一次。出现 `↻` 时可点击重试。如果旧提问被原地编辑，运行命令面板里的「消息导航 · 重新加载历史」可清空缓存并重读当前会话。

## 数据与卸载

插件从当前连接的 OpenCode 服务读取历史，过滤推理片段和工具调用。每个窗口在内存中额外缓存最近 10 个已完整读取的非活动会话，合计最多 16000 个消息 ID。切回时先展示缓存，再增量更新。隐藏导航会清空缓存。只持久化显隐、位置、左侧偏移、样式、宽度和间距。插件不调用模型，也不向第三方发送会话内容，清单声明 `capabilities = []`。

从 npm 安装可运行 `opencode plugin remove opencode-message-outline`。使用 GitHub 或指定版本安装时，将命令末尾替换为安装时的完整标识。手动安装则移走 `message-outline` 文件夹。

## English

Tested on macOS with official OpenCode Desktop 2.6.4 and 2.6.7, experimental GUI contract `1.22`. Desktop only. Labels follow the app language, with Chinese and English support.

```sh
opencode plugin add opencode-message-outline
```

Alternatively, run `opencode plugin add github:young-957/opencode-message-outline` or extract the [v0.3.0 ZIP](https://github.com/young-957/opencode-message-outline/releases/download/v0.3.0/opencode-message-outline-0.3.0.zip) into `~/.config/opencode/plugins/`. Choose one method. Review and enable **Message Outline** under **Settings → Extensions → Plugins**.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Show or hide | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| Find a prompt | `Cmd+Option+O` | `Ctrl+Alt+O` |
| Previous / next prompt | `Cmd+Option+↑` / `↓` | `Ctrl+Alt+↑` / `↓` |

Use the magnifier to search the first 2048 UTF-16 units of each displayed prompt by keyword or number, such as `#12`. Press Enter to jump. Hover for a reply excerpt, click to highlight a turn, or scroll over the outline to browse without moving the chat. The arrows go to the first prompt and the bottom of the conversation. Very old messages may take a second click while Desktop loads earlier pages. Click `↻` to retry an incomplete load.

Right-side marks are the default. Choose a side and switch between marks and numbers in plugin settings. Drag the inner edge to resize. The left overlay has a manual offset of 264 points. Try 8 with the sidebar collapsed. Narrow windows hide the outline. You can rebind commands in Settings → Shortcuts.

History comes from the current OpenCode server. No third-party requests or model calls. Each window keeps up to 10 complete inactive sessions in memory, capped at 16,000 message IDs in total. Hiding the outline clears the cache. Run **Message Outline · Reload history** after in-place edits to old prompts. Only display preferences persist. To uninstall, run `opencode plugin remove` with the original package specifier or remove the manually installed folder.

## Development

Desktop loads the TypeScript source directly. Run these checks with Node.js 22.18+ and npm.

```sh
npm install --ignore-scripts
npm run typecheck
npm test
npm pack --dry-run
```

Thanks to [@lblblong](https://github.com/lblblong/opencode-message-outline/commit/f3c9c8e306fbc54d3a8972d15332521d2e2c31bb) for exploring left-side navigation and bounded session caching.

[Report an issue](https://github.com/young-957/opencode-message-outline/issues) · [OpenCode GUI API](https://opencode.ai/docs/build/plugins/gui/) · [Plugin installation](https://opencode.ai/docs/plugins/) · [MIT License](./LICENSE)
