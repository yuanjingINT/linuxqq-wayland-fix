'use strict';

// 用假的 electron / store 验证 LiteLoader 兼容层的主进程部分：manifest 归一化后的插件表、
// main 入口加载与钩子、禁用后卸载、preload 快照格式。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qqll-test-'));
const pluginDir = path.join(root, 'data', 'plugins', 'll-demo');
fs.mkdirSync(pluginDir, { recursive: true });
fs.writeFileSync(path.join(pluginDir, 'manifest.json'), JSON.stringify({
    manifest_version: 4, type: 'extension', name: 'LL Demo', slug: 'demo', description: 'd',
    version: '1.0.0', authors: [{ name: 't', link: 'x' }], platform: ['linux', 'win32', 'darwin'],
    injects: { main: './main.js', preload: './preload.js', renderer: './renderer.js' },
}));
fs.writeFileSync(path.join(pluginDir, 'main.js'), `
globalThis.__llHooks = globalThis.__llHooks || [];
exports.onLoad = (instance) => globalThis.__llHooks.push('onLoad:' + instance.manifest.slug);
exports.onBrowserWindowCreated = (win) => globalThis.__llHooks.push('created:' + (win && win.id));
exports.onUnload = () => globalThis.__llHooks.push('onUnload');
`);
fs.writeFileSync(path.join(pluginDir, 'preload.js'), 'module.exports = {};');
fs.writeFileSync(path.join(pluginDir, 'renderer.js'), 'export default {};');

const fakeApp = new EventEmitter();
fakeApp.whenReady = () => Promise.resolve();
fakeApp.commandLine = { getSwitchValue: () => '', appendSwitch() {} };
const fakeIpc = new EventEmitter();
const fakeProtocol = {
    registerSchemesAsPrivileged() {},
    isProtocolRegistered: () => false,
    handle() {},
};
function FakeBrowserWindow() {
    this.id = 99;
    this.webContents = { send() {}, session: { protocol: fakeProtocol } };
}
FakeBrowserWindow.getAllWindows = () => [];
const fakeElectron = {
    app: fakeApp,
    protocol: fakeProtocol,
    ipcMain: fakeIpc,
    shell: { openExternal() {}, openPath() {} },
    net: { fetch: async () => new Response('') },
    session: { defaultSession: { protocol: fakeProtocol } },
    BrowserWindow: FakeBrowserWindow,
};
// 模拟 Electron 的真实情况：module.exports 是只有 getter 的属性
const fakeElectronModule = {};
Object.defineProperty(fakeElectronModule, 'exports', { get: () => fakeElectron });
require.cache['electron'] = fakeElectronModule;

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return origLoad.call(this, request, parent, isMain);
};

const state = { schema: 1, activeTheme: '', plugins: { 'll-demo': { enabled: true } } };
const fakeStore = {
    readState: () => JSON.parse(JSON.stringify(state)),
    scanInstalled: type => type === 'plugin' ? [{
        id: 'll-demo', type: 'plugin', format: 'liteloader', slug: 'demo', broken: false,
        name: 'LL Demo', version: '1.0.0', permissions: ['plugin:main', 'plugin:preload', 'plugin:renderer'],
    }] : [],
    dirFor: () => pluginDir,
    setPluginEnabled: async () => ({ ok: true }),
};

const litelloader = require('../src/inject/litelloader.cjs');

test('litelloader：加载 main、插件表、preload 快照与窗口钩子', () => {
    litelloader.install({ store: fakeStore, log: () => {}, debugLog: () => {}, dataDir: path.join(root, 'data') });
    litelloader.onReady();
    const ll = litelloader.LiteLoader;
    // electron module cache 应被替换成 Proxy，且 BrowserWindow 被包了一层
    assert.notEqual(require.cache['electron'], fakeElectronModule, '应替换 electron 模块缓存而不是改只读 exports');
    const proxiedExports = require.cache['electron'].exports;
    assert.notEqual(proxiedExports.BrowserWindow, fakeElectron.BrowserWindow, 'BrowserWindow 应被代理');
    const constructed = new proxiedExports.BrowserWindow();
    assert.ok(constructed.webContents, '代理后的 BrowserWindow 应能正常构造');
    assert.ok(globalThis.__llHooks.includes('created:99'), '构造窗口时应触发 onBrowserWindowCreated');
    assert.ok(globalThis.LiteLoader === ll);
    assert.ok(ll.plugins.demo, '应暴露 LiteLoader.plugins.demo');
    assert.equal(ll.plugins.demo.manifest.slug, 'demo');
    assert.equal(ll.plugins.demo.disabled, false);
    assert.equal(ll.plugins.demo.incompatible, false);
    assert.equal(ll.plugins.demo.path.injects.main, path.join(pluginDir, 'main.js'));
    assert.ok(globalThis.__llHooks.includes('onLoad:demo'), '应调用 main 的 onLoad');

    const snap = litelloader.snapshotForPreload();
    assert.ok(snap.plugins.demo);
    assert.match(snap.__compat.rendererBootstrapUrl, /^local:\/\//);

    // 模拟窗口创建：应补发 onBrowserWindowCreated
    const win = { id: 7, webContents: { send() {}, session: { protocol: fakeProtocol } } };
    fakeApp.emit('browser-window-created', {}, win);
    assert.ok(globalThis.__llHooks.includes('created:7'), '应触发 onBrowserWindowCreated');
});

test('litelloader：禁用插件后 main 被移除并调用 onUnload', () => {
    state.plugins['ll-demo'].enabled = false;
    litelloader.sync();
    assert.equal(litelloader.LiteLoader.plugins.demo.disabled, true);
    assert.ok(globalThis.__llHooks.includes('onUnload'), '禁用后应调用 onUnload');
});

test('litelloader：IPC 查询返回可序列化快照', () => {
    let returned = null;
    const fakeEvent = { returnValue: null };
    state.plugins['ll-demo'].enabled = true;
    litelloader.sync();
    fakeIpc.emit('LiteLoader.LiteLoader.LiteLoader', fakeEvent, [], []);
    returned = fakeEvent.returnValue;
    assert.ok(returned && returned.plugins && returned.plugins.demo);
    assert.equal(typeof returned.plugins.demo.manifest.version, 'string');
});

test.after(() => {
    Module._load = origLoad;
    fs.rmSync(root, { recursive: true, force: true });
});
