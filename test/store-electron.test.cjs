'use strict';

// 用假的 electron 模块验证 store.cjs 的主进程逻辑（不启动 QQ）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const core = require('../src/inject/store-core.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qqstore-electron-'));
const configHome = path.join(root, 'config');
fs.mkdirSync(configHome, { recursive: true });

// 用仓库里真实的 index 与示例包
process.env.XDG_CONFIG_HOME = configHome;
process.env.QQ_STORE_INDEX_URL = path.resolve(__dirname, '..', 'store', 'index.json');
process.env.QQ_STORE_INDEX_OFFLINE = '1';
process.env.QQ_WAYLAND_FIX_VERSION = '0.2.43';

const fakeApp = new EventEmitter();
fakeApp.whenReady = () => Promise.resolve();
let capturedProtocolHandler = null;
const fakeElectron = {
    app: fakeApp,
    protocol: {
        registerSchemesAsPrivileged() {},
        isProtocolRegistered: () => false,
        handle(scheme, handler) { if (scheme === 'qqstore') capturedProtocolHandler = handler; },
    },
    ipcMain: new EventEmitter(),
    shell: { openExternal() {}, openPath() {} },
    net: { fetch: async () => new Response('') },
    session: { defaultSession: { protocol: { isProtocolRegistered: () => false, handle() {} } } },
    BrowserWindow: Object.assign(function BrowserWindow() {}, { getAllWindows: () => [] }),
    webContents: { getAllWebContents: () => [] },
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return origLoad.call(this, request, parent, isMain);
};

const storeMod = require('../src/inject/store.cjs');

const fakeCalls = [];
const fakeListeners = {};
const fakeWc = {
    id: 1,
    getURL: () => 'app://./renderer/index.html',
    isDestroyed: () => false,
    on(event, fn) { (fakeListeners[event] || (fakeListeners[event] = [])).push(fn); },
    executeJavaScript: async code => { fakeCalls.push(code); return { ok: true }; },
};
fakeElectron.webContents.getAllWebContents = () => [fakeWc];

test('store.cjs：注册协议、安装/应用/卸载主题与插件', async () => {
    storeMod.install();
    await new Promise(resolve => setImmediate(resolve)); // 等 whenReady().then 注册协议
    assert.equal(typeof capturedProtocolHandler, 'function', '应注册 qqstore 协议');

    // 模拟 QQ 渲染页 dom-ready：应注入商城脚本、应用主题、同步插件
    fakeApp.emit('web-contents-created', {}, fakeWc);
    for (const fn of fakeListeners['dom-ready'] || []) fn();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(fakeCalls.some(c => c.includes('window.__qqStoreConfig=')), '应注入商城配置');
    assert.ok(fakeCalls.some(c => c.includes('__qqStoreApplyTheme')), '应注入主题应用调用');

    await storeMod.store.refreshIndex();
    let snap = storeMod.snapshotWithExtras();
    assert.equal(snap.packages.length, 18);
    assert.equal(snap.packages.filter(p => p.type === 'theme').length, 6);
    assert.equal(snap.packages.filter(p => p.type === 'plugin').length, 12);
    assert.ok(snap.packages.every(p => p.hostCompatible));

    // 安装主题
    const r1 = await storeMod.handleAction('install', 'theme', 'mint-scroll');
    assert.equal(r1.ok, true);
    snap = storeMod.snapshotWithExtras();
    assert.equal(snap.activeTheme, 'mint-scroll');
    assert.match(snap.activeThemeCss, /webkit-scrollbar/);

    // 取消使用 & 重新应用
    await storeMod.handleAction('apply', 'theme', '-');
    assert.equal(storeMod.snapshotWithExtras().activeTheme, '');
    await storeMod.handleAction('apply', 'theme', 'mint-scroll');
    assert.equal(storeMod.snapshotWithExtras().activeTheme, 'mint-scroll');

    // 安装插件 → 主进程入口被加载；停用/启用；卸载
    const r2 = await storeMod.handleAction('install', 'plugin', 'demo-badge');
    assert.equal(r2.ok, true);
    snap = storeMod.snapshotWithExtras();
    assert.equal(snap.plugins['demo-badge'].enabled, true);
    assert.equal(fs.existsSync(path.join(configHome, 'linuxqq-wayland-fix/store/plugins/demo-badge/main.cjs')), true);

    await storeMod.handleAction('disable', 'plugin', 'demo-badge');
    assert.equal(storeMod.snapshotWithExtras().plugins['demo-badge'].enabled, false);
    await storeMod.handleAction('enable', 'plugin', 'demo-badge');
    assert.equal(storeMod.snapshotWithExtras().plugins['demo-badge'].enabled, true);

    await storeMod.handleAction('uninstall', 'plugin', 'demo-badge');
    snap = storeMod.snapshotWithExtras();
    assert.equal(fs.existsSync(path.join(configHome, 'linuxqq-wayland-fix/store/plugins/demo-badge')), false);
    assert.equal(snap.plugins['demo-badge'], undefined);

    await storeMod.handleAction('uninstall', 'theme', 'mint-scroll');
    snap = storeMod.snapshotWithExtras();
    assert.equal(snap.activeTheme, '');
    assert.equal(fs.existsSync(path.join(configHome, 'linuxqq-wayland-fix/store/themes/mint-scroll')), false);
});

test('store.cjs：协议拒绝没有 token 的请求', async () => {
    assert.equal(typeof capturedProtocolHandler, 'function');
    const req = new Request('qqstore://list');
    const res = await capturedProtocolHandler(req);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.ok, false);
});

test('store.cjs：带正确 token 的协议请求可读写', async () => {
    const payload = fakeCalls.find(c => c.includes('window.__qqStoreConfig='));
    assert.ok(payload, '需要先注入过商城配置');
    const raw = /window\.__qqStoreConfig=(\{.*?\});\n/s.exec(payload);
    assert.ok(raw, '应能从注入脚本里取出配置');
    const token = JSON.parse(raw[1]).token;
    assert.ok(token);

    const listRes = await capturedProtocolHandler(new Request(`qqstore://list?t=${token}`));
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.ok, true);
    assert.ok(Array.isArray(list.packages));
    assert.ok('activeThemeCss' in list);

    const installRes = await capturedProtocolHandler(new Request(`qqstore://action/install/theme/mint-scroll?t=${token}`));
    assert.equal(installRes.status, 200);
    const installed = await installRes.json();
    assert.equal(installed.ok, true);
    assert.equal(installed.activeTheme, 'mint-scroll');
    assert.match(installed.activeThemeCss, /webkit-scrollbar/);

    const clearRes = await capturedProtocolHandler(new Request(`qqstore://action/apply/theme/-?t=${token}`));
    const cleared = await clearRes.json();
    assert.equal(cleared.activeTheme, '');
});

test('store.cjs：渲染层 RPC 轮询通道可用（不依赖自定义协议 fetch）', async () => {
    const queue = [];
    const replies = [];
    const origExec = fakeWc.executeJavaScript;
    fakeWc.executeJavaScript = async code => {
        if (code.includes('window.__qqStorePoll')) return queue.splice(0);
        if (code.includes('window.__qqStoreReply')) { replies.push(code); return; }
        return origExec(code);
    };
    queue.push({ id: 42, path: 'list' });
    await storeMod.pollRendererRequests();
    assert.equal(replies.length, 1);
    assert.match(replies[0], /__qqStoreReply\(42,/);
    assert.match(replies[0], /"packages"/);
    fakeWc.executeJavaScript = origExec;
});

test.after(() => {
    Module._load = origLoad;
    fs.rmSync(root, { recursive: true, force: true });
});
