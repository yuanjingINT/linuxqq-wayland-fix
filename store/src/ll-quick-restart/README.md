# LiteLoaderQQNT-QuickRestart

> 在主窗口左下角放一个红色按钮,点一下就能重启 QQNT

<!-- PROJECT SHIELDS -->

<p align="center">
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/graphs/contributors"><img src="https://img.shields.io/github/contributors/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?style=flat-square" alt="Contributors"></a>
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/network/members"><img src="https://img.shields.io/github/forks/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?style=flat-square" alt="Forks"></a>
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/stargazers"><img src="https://img.shields.io/github/stars/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/issues"><img src="https://img.shields.io/github/issues/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?style=flat-square" alt="Issues"></a>
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/blob/main/LICENSE"><img src="https://img.shields.io/github/license/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?style=flat-square" alt="License"></a>
</p>

<h1 align="center">Quick Restart</h1>

<p align="center">
  不用再开任务管理器,也不用翻设置菜单
</p>

<p align="center">
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/releases">下载</a>
  ·
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/issues">报告 Bug</a>
  ·
  <a href="https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/issues">提出新特性</a>
</p>

<p align="center">
  <img src="docs/preview.png" alt="预览" width="300">
</p>

## 目录

- [它是什么](#它是什么)
- [功能](#功能)
- [环境](#环境)
- [安装](#安装)
- [文件说明](#文件说明)
- [实现](#实现)
- [常见问题](#常见问题)
- [许可](#许可)
- [Star 历史](#star-历史)

## 它是什么

一个 LiteLoaderQQNT 插件,在 QQ 主窗口左下角的侧边栏功能项下方加一个红色按钮,点了就重启 QQNT

按钮长在 QQ 自己的侧边栏里(`.sidebar__lower .func-menu`),不是 LiteLoader 的附属设置 Tab,所以不占设置页,也不用点开「更多」再找它

## 功能

| 行为 | 说明 |
| --- | --- |
| 红色按钮 | 主窗口左下角,原生功能项正下方,34 × 34 圆角方块,可直接点 |
| 确认弹窗 | 点击后弹出「确认?」,按钮为 `YES` / `NO` |
| YES | 主进程执行 `app.relaunch()` + `app.exit(0)`,整进程重启 QQNT |
| NO | 关闭弹窗,什么都不做 |
| Esc | 等同 NO |
| 点遮罩 | 不关弹窗,避免误触和穿透点击 |
| 防连点 | 确认后按钮进入锁定,避免连点触发多次重启 |
| 单例弹窗 | 不会叠出多个确认框 |
| 拖拽区 | 按钮自身声明 `-webkit-app-region: no-drag`,不会被窗口拖拽区域吞掉点击 |

## 环境

- 验证环境:QQ 9.9.27-45758 + LiteLoaderQQNT 1.4.1 (Windows)
- 需要 LiteLoaderQQNT manifest_version 4 的加载器,项目地址 <https://github.com/LiteLoaderQQNT/LiteLoaderQQNT>
- 只要 QQ 侧边栏仍是 `.sidebar__lower` + `.func-menu` 结构就能用

## 安装

1. 从 [Releases](https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/releases) 下载 `LiteLoaderQQNT-QuickRestart.zip`
2. 解压,得到 `quick_restart` 文件夹
3. 把整个文件夹放进 LiteLoader 的插件目录(`plugins`)
4. 重启 QQ,LiteLoader 会自动加载

也可以直接 `git clone` 本仓库,把仓库目录放进 `plugins`,效果一样

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | 插件清单,manifest_version 4,声明 main / preload / renderer 三个入口 |
| `src/main.js` | 主进程,注册 `quick_restart.restart` 通道,收到请求就重启 |
| `src/preload.js` | 桥接层,用 `contextBridge` 把 `restart()` 暴露给渲染进程 |
| `src/renderer.js` | 渲染层,挂按钮、挂样式、弹确认框 |

## 实现

三层各干一件事,加起来不到 100 行

- **按钮位置**:`MutationObserver` 等 `.sidebar__lower` 出现,把按钮追加进 `.func-menu`,QQ 重渲染把它冲掉时会自动补回来
- **外观**:自己写 markup 加一段内联 `<style>`,不克隆 QQ 的 DOM 模板 —— 克隆会连带继承被隐藏项的 `display: none`,重启一次按钮就消失了
- **交互**:点击后先弹确认框,确认后才调用 `window.quick_restart.restart()`,渲染进程没有 `require`,所以必须走 preload 桥
- **重启**:主进程 `app.relaunch()` 让 Electron 在退出后按原命令行重新拉起自己,`app.exit(0)` 立刻退出当前实例

## 常见问题

- **按钮没出现**:多半是 QQ 改版动了侧边栏结构,改 `src/renderer.js` 里 `mount()` 的选择器即可
- **点了没反应**:先看窗口拖拽区域,再看 `windows.quick_restart` 是否存在(即 preload 有没有跑起来),F12 之类的调试器在 QQ 里不可用,可以直接看 LiteLoader 日志
- **改完代码没生效**:插件清单在 QQ 启动时就固定了,必须重启 QQ 才会重新扫描插件目录
- **重开会丢数据吗**:`app.exit(0)` 是硬退出,和任务管理器结束进程同级别,QQ 的消息是落库的,日常使用没问题,但正在上传的文件之类会被打断
- **和别的插件冲突吗**:本插件只往侧边栏追加一个节点,不改 QQ 的 IPC 槽位,也不 hook 任何内核接口

## 许可

EPL-2.0,详见 [LICENSE](https://github.com/MPGFTeam/LiteLoaderQQNT-QuickRestart/blob/main/LICENSE)

## Star 历史

[![Stargazers over time](https://starchart.cc/MPGFTeam/LiteLoaderQQNT-QuickRestart.svg?variant=adaptive)](https://starchart.cc/MPGFTeam/LiteLoaderQQNT-QuickRestart)

<p align="center">
  如果它帮你省了几次手动重启,给个 Star 吧 (๑•̀ㅂ•́)و
</p>
