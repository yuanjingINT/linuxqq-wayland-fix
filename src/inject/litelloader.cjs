// LiteLoaderQQNT 兼容层（主进程部分）。
//
// 目标：让 manifest_version: 4 的 LiteLoader 主题/插件（injects.main / preload / renderer）
// 不改代码就能在本商城里安装运行。只模拟 LiteLoader 实际提供的 API，不做无用的空壳：
//   - 全局 LiteLoader：plugins / path / versions / os / api（openExternal、openPath、config、plugin）
//   - 主进程：require(plugin.main) + onBrowserWindowCreating/Created/onLogin 钩子
//   - 预加载：通过 BrowserWindow/WebContents 的 preload 列表注入 ll-preload-api.js +
//     ll-preload-module.js，提供 local:// 协议、contextBridge 暴露的 LiteLoader、插件 preload 加载
//   - 渲染层：ll-renderer-bootstrap.js 以 ESM 动态 import 插件的 renderer 入口
//
// 代码结构参考 LiteLoaderQQNT（MIT，https://github.com/LiteLoaderQQNT/LiteLoaderQQNT）的加载流程。
'use strict';

const electron = require('electron');
const { app, protocol, ipcMain, shell, net, BrowserWindow } = electron;
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let storeRef = null;
let log = (...args) => console.log('[qqll]', ...args);
let debugLog = () => {};
let rendererBootstrapPath = '';
let hookInstalled = false;
let protocolRegistered = new WeakSet();
let localSchemePrivileged = false;

const mainExports = new Map(); // slug -> module.exports
const mainInstances = new Map(); // slug -> plugin instance
let lastLoadedSlugs = new Set();

const LiteLoader = Object.create(null);
LiteLoader.plugins = Object.create(null);
LiteLoader.path = Object.create(null);
LiteLoader.package = Object.create(null);
LiteLoader.versions = Object.create(null);
LiteLoader.os = Object.create(null);
LiteLoader.api = Object.create(null);

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function qqntPackage() {
    try {
        return JSON.parse(fs.readFileSync(path.join(process.resourcesPath, 'app', 'package.json'), 'utf8'));
    } catch { return { version: '0.0.0' }; }
}

function dataDirFor(slug) {
    return path.join(LiteLoader.path.data, slug);
}

function configPath(slug) {
    return path.join(dataDirFor(slug), 'config.json');
}

LiteLoader.api.openExternal = url => { try { shell.openExternal(String(url)); } catch (e) { log('openExternal 失败:', e && e.message || e); } return true; };
LiteLoader.api.openPath = p => { try { shell.openPath(String(p)); } catch (e) { log('openPath 失败:', e && e.message || e); } return true; };

LiteLoader.api.config = {
    get(slug, defaults) {
        try {
            const file = configPath(slug);
            let base = defaults;
            if (base === undefined) base = {};
            let saved = null;
            if (fs.existsSync(file)) saved = readJson(file);
            if (!saved) {
                // 和 LiteLoader 行为一致：第一次读取时把默认值写下来
                try {
                    fs.mkdirSync(path.dirname(file), { recursive: true });
                    fs.writeFileSync(file, JSON.stringify(defaults === undefined ? {} : defaults, null, 4), 'utf8');
                } catch { /* ignore */ }
                return JSON.parse(JSON.stringify(base === undefined ? {} : base));
            }
            return Object.assign({}, JSON.parse(JSON.stringify(base || {})), saved);
        } catch (error) {
            log('config.get 失败', slug, error && error.message || error);
            return defaults;
        }
    },
    set(slug, config) {
        try {
            const file = configPath(slug);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(config, null, 4), 'utf8');
            return true;
        } catch (error) {
            log('config.set 失败', slug, error && error.message || error);
            return false;
        }
    },
};

LiteLoader.api.plugin = {
    install() { log('api.plugin.install 未实现（请用商城安装）'); return false; },
    delete() { log('api.plugin.delete 未实现（请用商城卸载）'); return false; },
    disable(slug, disabled) {
        try {
            const item = findInstalledBySlug(slug);
            if (!item || !storeRef) return false;
            storeRef.setPluginEnabled(item.id, !!disabled).catch(() => {});
            return true;
        } catch (error) { log('api.plugin.disable 失败', error && error.message || error); return false; }
    },
};

function findInstalledBySlug(slug) {
    if (!storeRef) return null;
    for (const type of ['plugin', 'theme']) {
        for (const item of storeRef.scanInstalled(type)) {
            if (item.format === 'liteloader' && item.slug === slug) return item;
        }
    }
    return null;
}

function registerSchemes() {
    if (localSchemePrivileged) return;
    try {
        protocol.registerSchemesAsPrivileged([{
            scheme: 'local',
            privileges: {
                standard: false, allowServiceWorkers: true, corsEnabled: false,
                supportFetchAPI: true, stream: true, bypassCSP: true,
            },
        }]);
        localSchemePrivileged = true;
    } catch (error) {
        log('注册 local scheme 失败:', error && error.message || error);
    }
}

function registerLocalProtocol(proto) {
    if (!proto || protocolRegistered.has(proto)) return;
    protocolRegistered.add(proto);
    try {
        if (typeof proto.isProtocolRegistered === 'function' && proto.isProtocolRegistered('local')) return;
        proto.handle('local', async request => {
            try {
                const url = new URL(decodeURI(request.url));
                const rawPath = decodeURIComponent(url.pathname);
                let file;
                if (url.hostname === 'root') file = path.join(LiteLoader.path.root, rawPath);
                else if (url.hostname === 'profile') {
                    // LiteLoader 的插件原来放在 profile/plugins/<slug>/；商城把它们装在 store/{themes,plugins}/ll-<slug>/，
                    // 这里把 profile/plugins/<slug>/... 映射回真正的插件目录（琉璃主题的 CSS/JS 都这么读）。
                    const m = /^\/plugins\/([^/]+)\/(.*)$/.exec(rawPath);
                    const inst = m && LiteLoader.plugins && LiteLoader.plugins[m[1]];
                    if (m && inst && inst.path && inst.path.plugin) file = path.join(inst.path.plugin, m[2]);
                    else file = path.join(LiteLoader.path.profile, rawPath);
                }
                else if (!url.hostname) file = path.normalize(rawPath);
                else file = path.normalize('/' + url.hostname + rawPath);
                if (request.method === 'HEAD') {
                    return new Response(null, { status: fs.existsSync(file) ? 200 : 404 });
                }
                if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('not found', { status: 404 });
                return await net.fetch(pathToFileURL(file).href);
            } catch (error) {
                debugLog('local 协议读取失败:', error && error.message || error);
                return new Response('not found', { status: 404 });
            }
        });
    } catch (error) {
        log('注册 local 协议失败:', error && error.message || error);
    }
}

function triggerHooks(name, ...args) {
    for (const [slug, exports] of mainExports) {
        try {
            if (exports && typeof exports[name] === 'function') exports[name](...args);
        } catch (error) {
            log(`插件 ${slug} ${name} 钩子异常:`, error && error.stack || error);
        }
    }
}

function proxySend(wc) {
    const original = wc.send;
    if (!original || original.__qqllWrapped) return;
    const wrapped = new Proxy(original, {
        apply(target, thisArg, argArray) {
            try {
                const [channel, ...args] = argArray;
                if (typeof channel === 'string' && channel.includes('RM_IPCFROM_')) {
                    const payload = args[1];
                    if (payload && payload.cmdName === 'nodeIKernelSessionListener/onSessionInitComplete' && payload.payload) {
                        triggerHooks('onLogin', payload.payload.uid);
                    }
                }
            } catch (error) { debugLog('proxySend 钩子异常:', error && error.message || error); }
            return Reflect.apply(target, thisArg, argArray);
        },
    });
    wrapped.__qqllWrapped = true;
    wc.send = wrapped;
}

function preloadList() {
    const out = [];
    out.push(path.join(__dirname, 'll-preload-api.js'));
    out.push(path.join(__dirname, 'll-preload-module.js'));
    return out;
}

function proxyPreload(func) {
    if (!func) return func;
    const name = func.name;
    if (name === '_getPreloadPaths') {
        return new Proxy(func, {
            apply(target, thisArg, argArray) {
                return [...preloadList(), ...Reflect.apply(target, thisArg, argArray)];
            },
        });
    }
    if (name === 'getPreloadScripts') {
        return new Proxy(func, {
            apply(target, thisArg, argArray) {
                return [...preloadList().map(filePath => ({ filePath, type: 'frame' })), ...Reflect.apply(target, thisArg, argArray)];
            },
        });
    }
    return func;
}

function patchWindow(win) {
    try {
        if (!win || !win.webContents || win.webContents.__qqllPatched) return;
        win.webContents.__qqllPatched = true;
        registerLocalProtocol(win.webContents.session && win.webContents.session.protocol);
        proxySend(win.webContents);
        if (typeof win.webContents._getPreloadPaths === 'function')
            win.webContents._getPreloadPaths = proxyPreload(win.webContents._getPreloadPaths);
        if (win.webContents.session && typeof win.webContents.session.getPreloadScripts === 'function')
            win.webContents.session.getPreloadScripts = proxyPreload(win.webContents.session.getPreloadScripts);
    } catch (error) {
        log('patchWindow 失败:', error && error.message || error);
    }
}

function proxyWindow(BrowserWindowCtor) {
    if (!BrowserWindowCtor) return BrowserWindowCtor;
    return new Proxy(BrowserWindowCtor, {
        construct(target, argArray, newTarget) {
            triggerHooks('onBrowserWindowCreating', target, argArray, newTarget);
            const win = Reflect.construct(target, argArray, newTarget);
            patchWindow(win);
            triggerHooks('onBrowserWindowCreated', win);
            return win;
        },
    });
}

function installElectronHook() {
    if (hookInstalled) return;
    hookInstalled = true;
    try {
        const cached = require.cache['electron'];
        if (cached && cached.exports && !cached.__qqllPatched) {
            const realExports = cached.exports;
            let exportsProxy = null;
            let browserWindowProxy = null;
            const getExportsProxy = () => {
                if (!exportsProxy) {
                    exportsProxy = new Proxy(realExports, {
                        get(target, prop, receiver) {
                            if (prop === 'BrowserWindow') {
                                if (!browserWindowProxy) {
                                    try { browserWindowProxy = proxyWindow(target.BrowserWindow); } catch { /* ignore */ }
                                }
                                return browserWindowProxy || target.BrowserWindow;
                            }
                            return Reflect.get(target, prop, receiver);
                        },
                    });
                }
                return exportsProxy;
            };
            // Electron 的模块对象 exports 是只读 getter，不能直接改 .exports；
            // 和 LiteLoader 一样把 require.cache["electron"] 整个换成 Proxy，require('electron')
            // 后续取 .exports 时再返回包了 BrowserWindow 的代理。
            require.cache['electron'] = new Proxy(cached, {
                get(target, prop, receiver) {
                    if (prop === 'exports') return getExportsProxy();
                    return Reflect.get(target, prop, receiver);
                },
            });
            log('electron hook 已安装（BrowserWindow 代理）');
        } else {
            debugLog('require.cache["electron"] 不存在，退回 app 事件监听');
        }
    } catch (error) {
        log('hook electron 失败:', error && error.message || error);
    }
    // 兜底：某些窗口不是通过被代理的 BrowserWindow 构造的
    app.on('browser-window-created', (_event, win) => {
        patchWindow(win);
        triggerHooks('onBrowserWindowCreated', win);
    });
}

function clearRequireCache(dir) {
    const base = path.resolve(dir) + path.sep;
    for (const key of Object.keys(require.cache)) {
        if (key.startsWith(base)) { try { delete require.cache[key]; } catch { /* ignore */ } }
    }
}

function buildInstances() {
    const plugins = Object.create(null);
    if (!storeRef) return plugins;
    const state = storeRef.readState();
    const items = [];
    try { items.push(...storeRef.scanInstalled('theme')); } catch (e) { debugLog('扫描主题失败', e && e.message || e); }
    try { items.push(...storeRef.scanInstalled('plugin')); } catch (e) { debugLog('扫描插件失败', e && e.message || e); }
    for (const item of items) {
        if (item.broken || item.format !== 'liteloader' || !item.slug) continue;
        const dir = storeRef.dirFor(item.type, item.id);
        const raw = readJson(path.join(dir, 'manifest.json'));
        if (!raw || raw.manifest_version !== 4) continue;
        let enabled;
        if (item.type === 'theme') enabled = state.activeTheme === item.id;
        else enabled = !(state.plugins[item.id] && state.plugins[item.id].enabled === false);
        const injects = {};
        for (const key of ['main', 'preload', 'renderer']) {
            const rel = raw.injects && raw.injects[key];
            injects[key] = rel ? path.join(dir, rel) : null;
        }
        const incompatible = Array.isArray(raw.platform) && !raw.platform.includes(process.platform);
        plugins[raw.slug] = {
            manifest: raw,
            incompatible,
            disabled: !enabled,
            path: {
                plugin: dir,
                data: dataDirFor(raw.slug),
                injects,
            },
        };
    }
    return plugins;
}

function loadMainForInstance(slug, instance) {
    if (mainExports.has(slug)) return;
    if (!instance.path.injects.main) return;
    try {
        const mod = require(instance.path.injects.main);
        mainExports.set(slug, mod || {});
        mainInstances.set(slug, instance);
        if (mod && typeof mod.onLoad === 'function') {
            try { mod.onLoad(instance); } catch (error) { log(`插件 ${slug} onLoad 异常:`, error && error.stack || error); }
        }
        log('main 已加载:', slug + '@' + (instance.manifest.version || ''));
    } catch (error) {
        log(`插件 ${slug} main 加载失败:`, error && error.message || error);
    }
}

function unloadMain(slug, dir) {
    const mod = mainExports.get(slug);
    if (mod && typeof mod.onUnload === 'function') {
        try { mod.onUnload(); } catch (error) { debugLog('onUnload 异常', slug, error && error.message || error); }
    }
    mainExports.delete(slug);
    mainInstances.delete(slug);
    if (dir) clearRequireCache(dir);
}

function sync() {
    const plugins = buildInstances();
    // 停掉不再存在或被禁用的 main
    for (const slug of [...mainExports.keys()]) {
        const next = plugins[slug];
        if (!next || next.disabled || next.incompatible) {
            const old = mainInstances.get(slug);
            unloadMain(slug, old && old.path.plugin);
        }
    }
    LiteLoader.plugins = plugins;
    // 加载新启用的 main
    for (const [slug, instance] of Object.entries(plugins)) {
        if (instance.disabled || instance.incompatible) continue;
        if (!instance.path.injects.main) continue;
        loadMainForInstance(slug, instance);
    }
    // 对已经存在的窗口补发新加载插件的 onBrowserWindowCreated
    const loadedSlugs = new Set(mainExports.keys());
    const newSlugs = [...loadedSlugs].filter(slug => !lastLoadedSlugs.has(slug));
    if (newSlugs.length) {
        try {
            for (const win of BrowserWindow.getAllWindows()) {
                for (const slug of newSlugs) {
                    const exports = mainExports.get(slug);
                    const instance = mainInstances.get(slug);
                    if (exports && typeof exports.onBrowserWindowCreated === 'function') {
                        try { exports.onBrowserWindowCreated(win, instance); } catch (error) { log(`插件 ${slug} onBrowserWindowCreated 异常:`, error && error.message || error); }
                    }
                }
            }
        } catch (error) { debugLog('补发窗口钩子失败', error && error.message || error); }
    }
    lastLoadedSlugs = loadedSlugs;
    return plugins;
}

function snapshotForPreload() {
    const plugins = LiteLoader.plugins || {};
    const safePlugins = {};
    for (const [slug, p] of Object.entries(plugins)) {
        safePlugins[slug] = {
            manifest: p.manifest,
            incompatible: !!p.incompatible,
            disabled: !!p.disabled,
            path: p.path,
        };
    }
    return {
        plugins: safePlugins,
        path: LiteLoader.path,
        package: LiteLoader.package,
        versions: LiteLoader.versions,
        os: LiteLoader.os,
        __compat: {
            rendererBootstrapUrl: 'local://' + rendererBootstrapPath,
        },
    };
}

function registerIpc() {
    ipcMain.on('LiteLoader.LiteLoader.LiteLoader', (event, method, args) => {
        try {
            if (!Array.isArray(method) || method.length === 0) {
                event.returnValue = JSON.parse(JSON.stringify(snapshotForPreload()));
                return;
            }
            let target = LiteLoader;
            for (let i = 0; i < method.length - 1; i++) target = target && target[method[i]];
            const fn = target && target[method[method.length - 1]];
            event.returnValue = typeof fn === 'function' ? fn.apply(target, Array.isArray(args) ? args : []) : null;
        } catch (error) {
            log('IPC 处理失败:', error && error.message || error);
            event.returnValue = null;
        }
    });
}

function install(opts = {}) {
    storeRef = opts.store;
    log = opts.log || log;
    debugLog = opts.debugLog || debugLog;
    if (opts.localSchemePrivileged) localSchemePrivileged = true;
    rendererBootstrapPath = path.join(__dirname, 'll-renderer-bootstrap.js');
    const dataRoot = opts.dataDir || path.join(require('node:os').homedir(), '.config', 'linuxqq-wayland-fix', 'store');
    const profile = path.join(dataRoot, 'litelloader');
    try { fs.mkdirSync(path.join(profile, 'data'), { recursive: true }); fs.mkdirSync(path.join(profile, 'plugins'), { recursive: true }); } catch { /* ignore */ }

    LiteLoader.path.root = path.join(__dirname, '..');
    LiteLoader.path.profile = profile;
    LiteLoader.path.data = path.join(profile, 'data');
    LiteLoader.path.plugins = path.join(profile, 'plugins');
    LiteLoader.package.liteloader = { version: '1.4.1-qqstore-compat' };
    LiteLoader.package.qqnt = qqntPackage();
    LiteLoader.versions.liteloader = '1.4.1-qqstore-compat';
    LiteLoader.versions.qqnt = LiteLoader.package.qqnt.version || '0.0.0';
    LiteLoader.versions.electron = process.versions.electron;
    LiteLoader.versions.node = process.versions.node;
    LiteLoader.versions.chrome = process.versions.chrome;
    LiteLoader.os.platform = process.platform;

    try {
        Object.defineProperty(globalThis, 'LiteLoader', { value: LiteLoader, writable: true, configurable: true });
    } catch { globalThis.LiteLoader = LiteLoader; }

    registerSchemes();
    installElectronHook();
    registerIpc();

    app.on('ready', () => {
        try {
            const old = app.commandLine.getSwitchValue('fetch-schemes');
            const list = old ? old.split(',') : [];
            if (!list.includes('local')) app.commandLine.appendSwitch('fetch-schemes', [...list, 'local'].join(','));
        } catch { /* ignore */ }
    });
}

function onReady() {
    try { registerLocalProtocol(electron.session && electron.session.defaultSession && electron.session.defaultSession.protocol); } catch { /* ignore */ }
    registerLocalProtocol(protocol);
    try { sync(); } catch (error) { log('首次同步 LiteLoader 插件失败:', error && error.message || error); }
}

function onStoreChanged() {
    try { sync(); } catch (error) { log('同步 LiteLoader 插件失败:', error && error.message || error); }
}

module.exports = { install, onReady, onStoreChanged, sync, LiteLoader, snapshotForPreload, _patchWindow: patchWindow };
