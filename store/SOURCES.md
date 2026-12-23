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

## 为什么 GitHub 上一堆 QQNT 主题/插件没有全部进来

GitHub 上的 QQNT 美化生态绝大多数是给 **LiteLoaderQQNT / QwQNT / SnowLora** 写的插件包，格式是 `manifest_version: 4` + `injects.main/preload/renderer.js`，运行时依赖 `LiteLoader.plugins[...]`、`ipcRenderer`、LiteLoader 的 preload 注入和插件间依赖（例如轻量工具箱依赖 `ipc_interceptor`）。本项目的商城格式是：

- 主题：纯 CSS + 本地资源（`theme:css`），编译成 `<style>` 注入
- 插件：`plugin:main` / `plugin:renderer` 两个入口，走商城自己的 `api`，没有 LiteLoader 兼容层

所以不能把 LiteLoader 插件原样打包进来，需要逐个移植或以后加兼容层。目前只收录：

1. 许可明确、能直接静态化的 CSS 主题（MSpring、Telegram）
2. 逻辑简单、能干净移植到商城 API 的插件（演示模式、禁用更新）
3. 本项目的示例包

像 `LilycleHeart/qqnt-liuli-theme`（320KB 渲染层 JS + SnowLora/LiteLoader 宿主）、`xiyuesaves/lite-tools`（依赖 ipc-interceptor 和 LiteLoader 注入）、`xh321/LiteLoaderQQNT-Anti-Recall` 等复杂插件，没有兼容层之前不会强行塞进索引。

## 刷新上游内容

`store/src/<包目录>/` 是打包源。更新某个上游版本时：

1. 按上表取出新的 CSS / 源码，更新 `store/src/<包目录>/` 与 `manifest.json` 里的版本、说明
2. 运行 `node tools/store-build.cjs` 重新生成 `store/packages/*.tar.gz` 和 `store/index.json`
3. 运行 `node tools/store-verify.cjs` 逐条校验下载地址、大小、sha256、manifest、主题 CSS 编译
