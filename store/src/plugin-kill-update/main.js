// 彻底禁用更新（移植自 xh321/LiteLoaderQQNT-Kill-Update v0.1.6，MIT）
// 改动：用我们商城的 install(api) 入口替代 LiteLoader 的 onBrowserWindowCreated 钩子。
exports.install = function (api) {
    const { app, BrowserWindow } = require('electron');

    function patchWindow(win) {
        try {
            const wc = win && win.webContents;
            if (!wc || wc.__qqfixKillUpdatePatched) return;
            wc.__qqfixKillUpdatePatched = true;
            const originalSend = wc.send;
            wc.send = function (channel, ...args) {
                try {
                    const targetArg = args.find(arg => arg && arg.cmdName &&
                        String(arg.cmdName).includes('onUnitedConfigUpdate'));
                    if (targetArg) {
                        const content = targetArg.payload && targetArg.payload.configData && targetArg.payload.configData.content;
                        if (content) {
                            const parsed = JSON.parse(content);
                            if (Array.isArray(parsed) && parsed.some(item => item && item.releaseVersion && item.lowestVersion && item.jumpUrl)) {
                                api.logger('发现更新包配置，已拦截');
                                targetArg.payload.configData.content = '[]';
                            }
                        }
                    }
                } catch (error) {
                    api.logger('拦截更新配置出错:', error && error.message || error);
                }
                return originalSend.call(wc, channel, ...args);
            };
        } catch (error) {
            api.logger('patch 窗口失败:', error && error.message || error);
        }
    }

    const onCreated = (_event, win) => patchWindow(win);
    app.on('browser-window-created', onCreated);
    for (const win of BrowserWindow.getAllWindows()) patchWindow(win);
    api.logger('更新拦截已启用');
    return function dispose() {
        app.removeListener('browser-window-created', onCreated);
    };
};
