// 主题商城 / 插件商城（主进程部分）。
//
// 流程：
//   1. 商城数据放在 ~/.config/linuxqq-wayland-fix/store/：
//        themes/<id>/、plugins/<id>/、cache/index.json、state.json
//   2. 索引默认从 fork 仓库的 store/index.json 拉，失败退回缓存或随包索引；
//      可用 QQ_STORE_INDEX_URL 换源（支持 http(s) 与本地文件路径，方便调试）。
//   3. 设置页里注入 store-renderer.js，页面通过 qqstore:// 协议（随机 token 校验）
//      浏览、安装、启用/停用、卸载主题与插件。
//   4. 主题编译成 CSS 注入 app:// 页面；插件分主进程入口（require）与渲染层入口
//      （executeJavaScript 注入），加载失败或运行时抛错自动禁用并在面板里显示原因。
//
// 环境变量：
//   QQ_STORE_DISABLE=1         关闭整个商城（面板、协议、插件加载都不生效）
//   QQ_STORE_INDEX_URL         商城索引地址（http(s) URL、file:// 或本地路径）
//   QQ_STORE_INDEX_OFFLINE=1   启动时不自动刷新索引
//   QQ_STORE_DEBUG=1           打印更多调试日志
'use strict';

const { app, protocol } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('./store-core.cjs');
const litelloader = require('./litelloader.cjs');

const TAG = '[qq-store]';
const PAGE = 'app://./renderer/index.html';
const DEFAULT_INDEX_URL = 'https://raw.githubusercontent.com/yuanjingINT/linuxqq-wayland-fix/main/store/index.json';
const PROTOCOL_TOKEN = crypto.randomBytes(16).toString('hex');

const flagOn = name => !!process.env[name] && process.env[name] !== '0';
const debug = flagOn('QQ_STORE_DEBUG');
const log = (...args) => console.log(TAG, ...args);
const debugLog = (...args) => { if (debug) console.log(TAG, 'DEBUG', ...args); };

function configHome() {
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

const dataDir = path.join(configHome(), 'linuxqq-wayland-fix', 'store');
const pluginDataRoot = path.join(dataDir, 'plugin-data');
const bundledIndexPath = path.join(__dirname, '..', 'store', 'index.json');
const hostVersion = process.env.QQ_WAYLAND_FIX_VERSION || '0.2.43';
const indexUrl = process.env.QQ_STORE_INDEX_URL || DEFAULT_INDEX_URL;

const store = new core.PackageStore({
    dataDir,
    hostVersion,
    indexUrl,
    bundledIndexPath,
    log,
});

// 主进程插件：id -> { dispose }
const loadedMainPlugins = new Map();
// 渲染层插件已注入记录：webContents.id -> Set(pluginId)
const appliedRendererPlugins = new Map();
let rendererSource = '';

function snapshotWithExtras() {
    let theme = { id: '', css: '' };
    try {
        theme = store.compileInstalledTheme();
    } catch (error) {
        log('编译当前主题失败:', error && error.message || error);
        theme = { id: store.readState().activeTheme || '', css: '', error: String(error && error.message || error) };
    }
    return { ...store.listSnapshot(), activeThemeCss: theme.css, themeError: theme.error || '' };
}

function pluginDataDir(id) {
    const dir = path.join(pluginDataRoot, id);
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 插件自己写数据时还能报错 */ }
    return dir;
}

function pluginManifest(id) {
    return store.scanInstalled('plugin').find(p => p.id === id) || null;
}

function mainPluginApi(manifest, dir) {
    const id = manifest.id;
    return {
        id,
        version: manifest.version,
        hostVersion,
        dir,
        dataDir: pluginDataDir(id),
        permissions: manifest.permissions || [],
        logger: (...args) => console.log(`[qq-store][plugin:${id}]`, ...args),
        onDispose: fn => {
            if (typeof fn === 'function') {
                const entry = loadedMainPlugins.get(id);
                if (entry) entry.disposers.push(fn);
            }
        },
    };
}

function clearPluginRequireCache(dir) {
    const base = path.resolve(dir) + path.sep;
    for (const key of Object.keys(require.cache)) {
        if (key.startsWith(base)) {
            try { delete require.cache[key]; } catch { /* ignore */ }
        }
    }
}

async function failPlugin(id, error, why) {
    const message = String(error && error.message || error);
    log(`插件 ${id} ${why}失败，已自动禁用:`, message);
    try { await store.markPluginFailure(id, message); } catch (e) { log('写插件失败状态出错:', e && e.message || e); }
}

async function loadMainPlugin(manifest, opts = {}) {
    const id = manifest.id;
    if (loadedMainPlugins.has(id)) return { ok: true };
    if (!manifest.main) return { ok: true };
    if (!(manifest.permissions || []).includes('plugin:main')) {
        const error = new Error('缺少 plugin:main 权限');
        if (opts.auto) await failPlugin(id, error, '加载');
        return { ok: false, error: error.message };
    }
    const dir = store.dirFor('plugin', id);
    const entry = path.resolve(dir, manifest.main);
    if (!entry.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(entry)) {
        const error = new Error('main 入口不存在: ' + manifest.main);
        if (opts.auto) await failPlugin(id, error, '加载');
        return { ok: false, error: error.message };
    }
    const record = { disposers: [], api: null };
    loadedMainPlugins.set(id, record);
    try {
        const mod = require(entry);
        const install = typeof mod === 'function' ? mod : mod && (mod.install || mod.activate);
        if (typeof install === 'function') {
            const api = mainPluginApi(manifest, dir);
            record.api = api;
            const result = install(api);
            if (typeof result === 'function') record.disposers.push(result);
            else if (result && typeof result.dispose === 'function') record.disposers.push(result.dispose.bind(result));
        }
        log('主进程插件已加载: ' + id + '@' + manifest.version);
        return { ok: true };
    } catch (error) {
        loadedMainPlugins.delete(id);
        clearPluginRequireCache(dir);
        log(`主进程插件 ${id} 加载异常:`, error && error.stack || error);
        if (opts.auto || opts.disableOnError) await failPlugin(id, error, '加载');
        return { ok: false, error: String(error && error.message || error) };
    }
}

async function unloadMainPlugin(id) {
    const entry = loadedMainPlugins.get(id);
    if (!entry) return;
    loadedMainPlugins.delete(id);
    for (const fn of entry.disposers || []) {
        try { await fn(); } catch (error) { log(`插件 ${id} 卸载清理失败:`, error && error.message || error); }
    }
    try {
        const manifest = pluginManifest(id);
        const dir = manifest ? store.dirFor('plugin', id) : path.join(dataDir, 'plugins', id);
        clearPluginRequireCache(dir);
    } catch { /* ignore */ }
    log('主进程插件已卸载: ' + id);
}

async function loadEnabledPlugins() {
    let plugins = [];
    try { plugins = store.scanInstalled('plugin'); } catch (error) {
        log('扫描插件失败:', error && error.message || error);
        return;
    }
    const state = store.readState();
    for (const plugin of plugins) {
        if (plugin.broken) continue;
        const st = state.plugins[plugin.id];
        if (st && st.enabled === false) continue;
        if (!plugin.main) continue;
        await loadMainPlugin(plugin, { auto: true });
    }
}

function rendererPluginList() {
    const state = store.readState();
    const out = [];
    for (const plugin of store.scanInstalled('plugin')) {
        if (plugin.broken || !plugin.renderer) continue;
        const st = state.plugins[plugin.id];
        if (st && st.enabled === false) continue;
        if (!(plugin.permissions || []).includes('plugin:renderer')) continue;
        const dir = store.dirFor('plugin', plugin.id);
        const file = path.resolve(dir, plugin.renderer);
        if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file)) {
            failPlugin(plugin.id, new Error('renderer 入口不存在: ' + plugin.renderer), '加载');
            continue;
        }
        try {
            const code = fs.readFileSync(file, 'utf8');
            out.push({ id: plugin.id, version: plugin.version, permissions: plugin.permissions, code });
        } catch (error) {
            failPlugin(plugin.id, error, '读取');
        }
    }
    return out;
}

function wrapRendererPlugin(plugin) {
    const id = JSON.stringify(plugin.id);
    const perms = JSON.stringify(plugin.permissions || []);
    return `(function(){
        var id = ${id};
        try {
            var api = window.__qqStorePluginAPI && window.__qqStorePluginAPI(id, ${perms});
            if (!api) throw new Error('商城插件 API 不可用');
            (function(api){
${plugin.code}
            }).call(window, api);
            return { ok: true };
        } catch (e) {
            console.error('[qq-store][plugin:' + id + ']', e);
            if (window.__qqStorePluginError) window.__qqStorePluginError(id, String(e && e.stack || e));
            return { ok: false, error: String(e && e.message || e) };
        }
    })()`;
}

async function syncPluginsForWindow(wc) {
    let desired = [];
    try { desired = rendererPluginList(); } catch (error) { log('读取渲染层插件失败:', error && error.message || error); }
    const wanted = new Map(desired.map(p => [p.id, p]));
    let applied = appliedRendererPlugins.get(wc.id);
    if (!applied) { applied = new Set(); appliedRendererPlugins.set(wc.id, applied); }
    for (const id of [...applied]) {
        if (wanted.has(id)) continue;
        applied.delete(id);
        try {
            await wc.executeJavaScript(`window.__qqStoreDisablePlugin && window.__qqStoreDisablePlugin(${JSON.stringify(id)})`);
        } catch (error) { debugLog('停用渲染插件失败:', id, error && error.message || error); }
    }
    for (const plugin of desired) {
        if (applied.has(plugin.id)) continue;
        try {
            const result = await wc.executeJavaScript(wrapRendererPlugin(plugin));
            if (result && result.ok === false) {
                await failPlugin(plugin.id, new Error(result.error || '渲染层插件抛异常'), '运行');
                continue;
            }
            applied.add(plugin.id);
        } catch (error) {
            log(`渲染层插件 ${plugin.id} 注入失败:`, error && error.message || error);
            await failPlugin(plugin.id, error, '注入');
        }
    }
}

function configForPage() {
    return {
        token: PROTOCOL_TOKEN,
        hostVersion,
        debug,
    };
}

async function injectWindow(wc) {
    if (!wc || wc.isDestroyed() || !wc.getURL().startsWith(PAGE)) return;
    try {
        const payload = 'window.__qqStoreConfig=' +
            JSON.stringify(configForPage()).replace(/</g, '\\u003c') + ';\n' + rendererSource;
        await wc.executeJavaScript(payload);
    } catch (error) {
        log('注入商城面板失败:', error && error.message || error);
        return;
    }
    await applyThemeToWindow(wc);
    await syncPluginsForWindow(wc);
    try { await wc.executeJavaScript('window.__qqStoreRefresh && window.__qqStoreRefresh()'); } catch { /* ignore */ }
}

async function applyThemeToWindow(wc) {
    let theme = { id: '', css: '' };
    try { theme = store.compileInstalledTheme(); } catch (error) {
        log('编译主题失败:', error && error.message || error);
        theme = { id: store.readState().activeTheme || '', css: '' };
    }
    try {
        await wc.executeJavaScript(`window.__qqStoreApplyTheme && window.__qqStoreApplyTheme(${JSON.stringify(theme.id)}, ${JSON.stringify(theme.css)})`);
    } catch (error) { debugLog('应用主题失败:', error && error.message || error); }
}

async function broadcastAll() {
    const { webContents } = require('electron');
    for (const wc of webContents.getAllWebContents()) {
        try {
            if (wc.isDestroyed() || !wc.getURL().startsWith(PAGE)) continue;
            await applyThemeToWindow(wc);
            await syncPluginsForWindow(wc);
            await wc.executeJavaScript('window.__qqStoreRefresh && window.__qqStoreRefresh()');
        } catch (error) { debugLog('广播失败:', error && error.message || error); }
    }
}

// ---------- qqstore:// 协议 ----------

function isTrustedRequest(request, url) {
    try {
        const token = url.searchParams.get('t') || '';
        if (!token || token !== PROTOCOL_TOKEN) return false;
        const origin = request.headers.get('origin') || '';
        const referer = request.headers.get('referer') || request.referrer || '';
        if (origin && !origin.startsWith('app://')) return false;
        if (referer && referer !== 'about:client' && !referer.startsWith('app://')) return false;
        return true;
    } catch { return false; }
}

function jsonResponse(body, status = 200) {
    const code = status;
    return new Response(code === 204 ? null : JSON.stringify(body), {
        status: code,
        headers: {
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET,OPTIONS',
            'access-control-allow-headers': 'content-type',
            'access-control-expose-headers': 'content-type',
            'cache-control': 'no-store',
        },
    });
}

async function handleAction(op, type, id) {
    if (!['install', 'uninstall', 'apply', 'enable', 'disable'].includes(op))
        throw new Error('未知操作: ' + op);
    if (!['theme', 'plugin'].includes(type)) throw new Error('类型不合法: ' + type);
    const clearTheme = op === 'apply' && type === 'theme' && id === '-';
    if (id && !clearTheme && !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(id)) throw new Error('包 id 不合法');
    if (op === 'install') {
        if (!id) throw new Error('缺少包 id');
        const result = await store.install(id, { type });
        if (type === 'plugin') {
            const manifest = pluginManifest(id);
            if (manifest && manifest.main) {
                const loaded = await loadMainPlugin(manifest, { auto: true, disableOnError: true });
                if (!loaded.ok) return { ok: true, warning: loaded.error, id, type };
            }
        }
        return { ok: true, id, type, version: result.version };
    }
    if (op === 'uninstall') {
        if (!id) throw new Error('缺少包 id');
        if (type === 'plugin') await unloadMainPlugin(id);
        const result = await store.uninstall(id, type);
        return result;
    }
    if (op === 'apply') {
        if (type !== 'theme') throw new Error('只有主题可以应用');
        const result = await store.applyTheme(id === '-' ? '' : id);
        return result;
    }
    if (op === 'enable' || op === 'disable') {
        if (type !== 'plugin' || !id) throw new Error('启用/停用只支持插件');
        const enabled = op === 'enable';
        const result = await store.setPluginEnabled(id, enabled);
        if (enabled) {
            const manifest = pluginManifest(id);
            if (manifest && manifest.main) {
                const loaded = await loadMainPlugin(manifest, { auto: true, disableOnError: true });
                if (!loaded.ok) return { ok: true, warning: loaded.error, id, type, enabled: false };
            }
        } else {
            await unloadMainPlugin(id);
        }
        return result;
    }
    throw new Error('未处理的操作');
}

// 渲染层与主进程之间的统一入口：RPC 轮询和 qqstore:// 协议都走这里。
async function dispatchStorePath(fullPath) {
    try {
        const pathClean = String(fullPath || '').replace(/^\/+|\/+$/g, '');
        if (pathClean === 'list') return { ok: true, ...snapshotWithExtras() };
        if (pathClean === 'refresh') {
            await store.refreshIndex();
            await broadcastAll();
            return { ok: true, ...snapshotWithExtras() };
        }
        if (pathClean.startsWith('action/')) {
            const parts = pathClean.slice(7).split('/');
            const [op, type, rawId] = parts;
            const id = rawId === undefined ? '' : decodeURIComponent(rawId).toLowerCase();
            debugLog('action', op, type, id);
            const idFormat = pkgId => {
                if (!pkgId || pkgId === '-') return '';
                try { return (store.scanInstalled(type).find(item => item.id === pkgId) || {}).format || ''; } catch { return ''; }
            };
            const beforeFormat = idFormat(id);
            const beforeActive = store.readState().activeTheme;
            let result = await handleAction(op, type, id);
            const afterFormat = idFormat(id);
            let llTouched = beforeFormat === 'liteloader' || afterFormat === 'liteloader';
            if (!llTouched && op === 'apply' && type === 'theme') {
                const afterActive = store.readState().activeTheme;
                if ((beforeActive && idFormat(beforeActive) === 'liteloader') ||
                    (afterActive && idFormat(afterActive) === 'liteloader')) llTouched = true;
            }
            if (llTouched) {
                result = {
                    ...result,
                    warning: [result && result.warning, 'LiteLoader 包的 preload/renderer 改动需要重启 QQ 后生效'].filter(Boolean).join('；'),
                };
            }
            try { litelloader.onStoreChanged(); } catch (error) { log('同步 LiteLoader 状态失败:', error && error.message || error); }
            await broadcastAll();
            return { ok: true, result, ...snapshotWithExtras() };
        }
        return { ok: false, error: 'bad request' };
    } catch (error) {
        const message = String(error && error.message || error).slice(0, 800);
        log('请求失败:', message);
        try { await broadcastAll(); } catch { /* ignore */ }
        return { ok: false, error: message, ...snapshotWithExtras() };
    }
}

// 渲染层的 RPC 队列：页面把要请求的路径放进 __qqStorePoll 的返回数组，
// 主进程轮询取走、处理后用 __qqStoreReply 回填。用 executeJavaScript 轮询是仓库里已经
// 验证过的通道（链接卡片、图片预览都这么干），不依赖自定义 scheme 的 fetch/CSP 规则。
let pollBusy = false;
async function pollRendererRequests() {
    if (pollBusy) return;
    pollBusy = true;
    try {
        const { webContents } = require('electron');
        for (const wc of webContents.getAllWebContents()) {
            try {
                if (wc.isDestroyed() || !wc.getURL().startsWith(PAGE)) continue;
                const pending = await wc.executeJavaScript('window.__qqStorePoll ? window.__qqStorePoll() : []');
                if (!Array.isArray(pending) || !pending.length) continue;
                for (const item of pending) {
                    if (!item || typeof item.path !== 'string') continue;
                    const body = await dispatchStorePath(item.path);
                    const js = `window.__qqStoreReply && window.__qqStoreReply(${JSON.stringify(item.id)}, ${JSON.stringify(body).replace(/</g, '\\u003c')})`;
                    await wc.executeJavaScript(js).catch(error => debugLog('回填 RPC 响应失败:', error && error.message || error));
                }
            } catch (error) { debugLog('轮询渲染层请求失败:', error && error.message || error); }
        }
    } finally {
        pollBusy = false;
    }
}

function registerProtocol() {
    try {
        protocol.handle('qqstore', async request => {
            try {
                const url = new URL(request.url);
                debugLog('协议请求', url.hostname + url.pathname);
                if (!isTrustedRequest(request, url)) {
                    log('拒绝来源不可信的请求:', url.hostname + url.pathname);
                    return jsonResponse({ ok: false, error: 'forbidden origin' }, 403);
                }
                if (request.method === 'OPTIONS') return jsonResponse({ ok: true }, 204);
                if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'method not allowed' }, 405);
                const host = url.hostname;
                if (host === 'list') return jsonResponse(await dispatchStorePath('list'));
                if (host === 'refresh') return jsonResponse(await dispatchStorePath('refresh'));
                if (host === 'action') {
                    const path = url.pathname.replace(/^\/+|\/+$/g, '');
                    return jsonResponse(await dispatchStorePath('action/' + path));
                }
                return jsonResponse({ ok: false, error: 'bad request' }, 400);
            } catch (error) {
                const message = String(error && error.message || error).slice(0, 800);
                log('协议请求失败:', message);
                try { await broadcastAll(); } catch { /* ignore */ }
                return jsonResponse({ ok: false, error: message, ...snapshotWithExtras() }, 400);
            }
        });
    } catch (error) {
        log('注册协议失败:', error && error.message || error);
    }
}

function install() {
    if (flagOn('QQ_STORE_DISABLE')) {
        console.log(TAG, '已由 QQ_STORE_DISABLE 关闭');
        return;
    }
    try { fs.mkdirSync(dataDir, { recursive: true }); } catch (error) {
        log('无法创建商城数据目录，商城停用:', error && error.message || error);
        return;
    }
    try { rendererSource = fs.readFileSync(path.join(__dirname, 'store-renderer.js'), 'utf8'); }
    catch (error) { log('读取渲染层脚本失败，商城停用:', error && error.message || error); return; }

    let schemeOk = false;
    try {
        protocol.registerSchemesAsPrivileged([
            {
                scheme: 'qqstore',
                privileges: {
                    standard: true, secure: true, supportFetchAPI: true,
                    corsEnabled: true, bypassCSP: true, stream: true,
                },
            },
            {
                // LiteLoader 插件用 local:// 读自己目录里的预加载/渲染脚本
                scheme: 'local',
                privileges: {
                    standard: false, allowServiceWorkers: true, corsEnabled: false,
                    supportFetchAPI: true, stream: true, bypassCSP: true,
                },
            },
        ]);
        schemeOk = true;
    } catch (error) { log('注册 scheme 失败:', error && error.message || error); }

    try {
        litelloader.install({ store, log, debugLog, dataDir, localSchemePrivileged: schemeOk });
    } catch (error) {
        log('LiteLoader 兼容层初始化失败:', error && error.message || error);
    }

    app.whenReady().then(() => {
        registerProtocol();
        try { litelloader.onReady(); } catch (error) { log('LiteLoader 兼容层启动失败:', error && error.message || error); }
        // 渲染层 RPC 轮询（主通道；不依赖自定义协议 fetch）。
        const pollTimer = setInterval(() => { pollRendererRequests().catch(() => {}); }, 250);
        if (pollTimer && typeof pollTimer.unref === 'function') pollTimer.unref();
        // 启动时加载启用的主进程插件；每个插件都隔离异常，不能挡住 QQ 启动。
        loadEnabledPlugins().catch(error => log('加载插件失败:', error && error.message || error));
        if (!flagOn('QQ_STORE_INDEX_OFFLINE')) {
            setTimeout(() => {
                store.refreshIndex()
                    .then(() => broadcastAll())
                    .catch(error => debugLog('启动刷新索引失败:', error && error.message || error));
            }, 2500);
        }
    }).catch(error => log('等待 app ready 失败:', error && error.message || error));

    app.on('web-contents-created', (_event, wc) => {
        wc.on('console-message', (...args) => {
            const ev = args[0];
            const msg = (typeof args[2] === 'string' ? args[2] : (ev && ev.message) || '');
            if (msg && (msg.includes(TAG) || msg.includes('[qq-store]') || msg.includes('[qqll]') || msg.includes('[LiteLoader]'))) console.log(msg.slice(0, 2000));
        });
        wc.on('dom-ready', () => {
            try {
                if (wc.isDestroyed() || !wc.getURL().startsWith(PAGE)) return;
                appliedRendererPlugins.delete(wc.id);
                injectWindow(wc).catch(error => log('注入失败:', error && error.message || error));
            } catch (error) { log('dom-ready 处理失败:', error && error.message || error); }
        });
        wc.on('destroyed', () => appliedRendererPlugins.delete(wc.id));
    });

    const readyNow = typeof app.isReady === 'function' ? app.isReady() : false;
    log(`商城已加载：数据目录 ${dataDir}，宿主版本 ${hostVersion}，索引 ${indexUrl}，scheme=${schemeOk ? 'ok' : 'fail'}，appReady=${readyNow}`);
}

module.exports = { install, store, handleAction, dispatchStorePath, pollRendererRequests, loadMainPlugin, unloadMainPlugin, snapshotWithExtras };
