// LiteLoader 兼容层的第一个 preload：同步向主进程要插件快照，构造 LiteLoader 对象并暴露给页面。
'use strict';

const { ipcRenderer, contextBridge } = require('electron');

function sendSync(method, args) {
    try { return ipcRenderer.sendSync('LiteLoader.LiteLoader.LiteLoader', method, args); }
    catch (error) { return null; }
}

const snapshot = sendSync([], []) || {};
const LiteLoader = snapshot;
LiteLoader.plugins = LiteLoader.plugins || {};
LiteLoader.path = LiteLoader.path || {};
LiteLoader.api = LiteLoader.api || {};
LiteLoader.api.config = {
    get: async (...args) => sendSync(['api', 'config', 'get'], args),
    set: async (...args) => sendSync(['api', 'config', 'set'], args),
};
LiteLoader.api.plugin = {
    install: async (...args) => sendSync(['api', 'plugin', 'install'], args),
    delete: async (...args) => sendSync(['api', 'plugin', 'delete'], args),
    disable: async (...args) => sendSync(['api', 'plugin', 'disable'], args),
};
LiteLoader.api.openExternal = async (...args) => sendSync(['api', 'openExternal'], args);
LiteLoader.api.openPath = async (...args) => sendSync(['api', 'openPath'], args);

globalThis.LiteLoader = LiteLoader;
try {
    contextBridge.exposeInMainWorld('LiteLoader', LiteLoader);
} catch (error) {
    // 页面里已经有同名全局时忽略
}
