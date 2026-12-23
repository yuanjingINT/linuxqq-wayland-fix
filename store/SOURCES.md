# 商城包来源与许可

索引里的每个包都来自实际核对过的仓库或本项目自建，打包内容与改动都列在这里。

| 商城 id | 类型 | 名称 | 上游来源 | 版本 | 许可 | 打包方式 |
| --- | --- | --- | --- | --- | --- | --- |
| `mint-scroll` | 主题 | 薄荷滚动条 | 本项目 | 1.0.0 | 同仓库 | 自写纯 CSS |
| `mspring-theme` | 主题 | MSpring Theme | https://github.com/MUKAPP/mspring-theme | 2.1.3 | MIT | 取 release `mspring-theme.zip` 里的 `src/style.min.css`，补上默认 `--theme-color` 等变量；包含原 LICENSE |
| `telegram-theme` | 主题 | Telegram Theme | https://github.com/festoney8/LiteLoaderQQNT-Telegram-Theme | 4.5.3 | MIT | 取 `v4` 分支 `src/style/telegram.css` 原样作为 `style.css`；包含原 LICENSE |
| `demo-badge` | 插件 | 示例角标 | 本项目 | 1.0.0 | 同仓库 | 自写主进程 + 渲染层示例 |
| `demo-mode` | 插件 | 演示模式 | https://github.com/qianxuu/LiteLoaderQQNT-Plugin-Demo-Mode | 2.2.3 | MIT | 把渲染层逻辑移植为商城插件：去掉 LiteLoader 的 preload/main IPC 和设置页，改用默认模糊区域 + 侧边栏眼睛按钮切换；包含原 LICENSE |
| `kill-update` | 插件 | 彻底禁用更新 | https://github.com/xh321/LiteLoaderQQNT-Kill-Update | 0.1.6 | MIT | 移植主进程 `webContents.send` 拦截与渲染层关闭更新弹窗逻辑到商城插件 API；包含原 LICENSE |
| `ll-mspring-theme` | 主题 | MSpring Theme（LiteLoader 完整版） | https://github.com/MUKAPP/mspring-theme | 2.1.3 | MIT | 原样打包 release `mspring-theme.zip`，不改代码；由 LiteLoader 兼容层加载 |
| `ll-telegram_theme` | 主题 | Telegram Theme（LiteLoader 完整版） | https://github.com/festoney8/LiteLoaderQQNT-Telegram-Theme | 4.5.3 | MIT | 原样打包 release zip，不改代码；由 LiteLoader 兼容层加载 |
| `ll-liuli-dsh-theme` | 主题 | 琉璃 Liuli（LiteLoader 版） | https://github.com/LilycleHeart/qqnt-liuli-theme (`liteloader` 分支) | 1.3.5 | MIT（README 徽标，仓库无 LICENSE 文件） | 原样打包分支源码，不改代码；manifest 的 `type` 是 extension，商城按主题展示 |
| `ll-anti_recall` | 插件 | 防撤回 | https://github.com/xh321/LiteLoaderQQNT-Anti-Recall | 0.3.0 | MIT | release `qq-anti-recall.zip` 原样打包（含上游自带的 `node_modules`，`level-party` 才能加载），不改代码 |
| `ll-background_plugin` | 插件 | 背景插件 | https://github.com/xh321/LiteLoaderQQNT-Background-Plugin | 0.2.24 | MIT | 浅克隆 master 原样打包，不改代码；由 LiteLoader 兼容层加载 |
| `ll-quick_restart` | 插件 | 快速重启 | https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart | 1.0.0 | EPL-2.0 | 浅克隆 main 原样打包，不改代码；由 LiteLoader 兼容层加载 |
| `ll-directly_jump` | 插件 | 使用自定义浏览器打开链接并跳过拦截页 | https://github.com/xh321/LiteLoaderQQNT-Directly-Jump | 0.1.3 | MIT | master 原样打包，不改代码 |
| `ll-qr_code` | 插件 | 二维码解析 | https://github.com/xh321/LiteLoaderQQNT-QR-Decode | 1.3.12 | MIT | master 原样打包，不改代码 |
| `ll-media_local_view` | 插件 | 本地查看图片和视频 | https://github.com/xh321/LiteLoaderQQNT-Media-Local-View | 0.1.15 | MIT | master 原样打包，不改代码 |
| `ll-forward-search` | 插件 | 合并转发搜索 | https://github.com/fushengzhenjun/LiteLoaderQQNT-Plugin-ForwardSearch | 1.0.14 | MIT | main 的 manifest/LICENSE/src/assets 原样打包，不改代码 |
| `ll-echo_message` | 插件 | Echo Message | https://github.com/WJZ-P/LiteLoaderQQNT-Echo-Message | 2.0.1 | EPL-2.0 | main 原样打包，不改代码 |
| `ll-change_summary` | 插件 | 修改图片概要 | https://github.com/WJZ-P/LiteLoaderQQNT-Change-Summary | 3.0.0 | EPL-2.0 | main 原样打包，不改代码 |

## 为什么 GitHub 上一堆 QQNT 主题/插件没有全部进来

GitHub 上的 QQNT 美化生态绝大多数是给 **LiteLoaderQQNT / QwQNT / SnowLora** 写的插件包，格式是 `manifest_version: 4` + `injects.main/preload/renderer.js`，运行时依赖 `LiteLoader.plugins[...]`、`ipcRenderer`、LiteLoader 的 preload 注入和插件间依赖（例如轻量工具箱依赖 `ipc_interceptor`）。

- 商店自己格式的主题：纯 CSS + 本地资源（`theme:css`），编译成 `<style>` 注入
- 商店自己格式的插件：`plugin:main` / `plugin:renderer` 入口，走商城自己的 `api`
- **LiteLoader 兼容层**（`src/inject/litelloader.cjs` + `ll-preload-*.js` + `ll-renderer-bootstrap.js`）：识别 `manifest_version: 4`，原样保留上游 `manifest.json`，模拟 `LiteLoader.plugins` / `path` / `versions` / `os` / `api.config`，加载 `injects.main` / `preload` / `renderer`，提供 `local://` 协议、BrowserWindow preload 注入和主进程钩子（`onLoad`、`onBrowserWindowCreated`、`onLogin` 等）。`injects` 依赖的复杂插件（例如轻量工具箱依赖 `ipc_interceptor`）目前仍可能不兼容。

所以不能把所有 LiteLoader 插件无脑塞进索引：需要兼容层支持、许可明确、包体可下载。现在还收录了 LiteLoader 原样包：主题 MSpring/Telegram/琉璃，插件防撤回/背景插件/快速重启。LiteLoader 包改动后，带 preload/renderer 的部分需要重启 QQ 才生效。

## 刷新上游内容

`store/src/<包目录>/` 是打包源。更新某个上游版本时：

1. 按上表取出新的 CSS / 源码，更新 `store/src/<包目录>/` 与 `manifest.json` 里的版本、说明
2. 运行 `node tools/store-build.cjs` 重新生成 `store/packages/*.tar.gz` 和 `store/index.json`
3. 运行 `node tools/store-verify.cjs` 逐条校验下载地址、大小、sha256、manifest、主题 CSS 编译
