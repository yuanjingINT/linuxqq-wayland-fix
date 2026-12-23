// 主题商城 / 插件商城（渲染层部分）。
//
// 由 store.cjs 在 app://./renderer/index.html 的 dom-ready 时注入。
// 负责：设置页里的「商城」入口与面板、qqstore:// 协议请求、主题 CSS 应用、
// 商城插件在渲染层的受限 API（清理函数、样式表、日志）。
(function () {
    'use strict';
    if (window.__qqStorePanelBooted) {
        try { if (window.__qqStoreWake) window.__qqStoreWake(); } catch (e) { /* ignore */ }
        return;
    }
    window.__qqStorePanelBooted = true;

    const TAG = '[qq-store]';
    const cfg = window.__qqStoreConfig || {};
    const token = cfg.token || '';
    const hostVersion = cfg.hostVersion || '';
    const warn = (...a) => console.log(TAG, ...a);

    const PERM_LABEL = {
        'theme:css': '主题样式',
        'plugin:main': 'QQ 主进程',
        'plugin:preload': '预加载',
        'plugin:renderer': 'QQ 界面',
        'network': '网络访问',
        'filesystem': '读写文件',
    };

    // ---------- 主题 CSS ----------
    const THEME_STYLE_ID = 'qq-store-theme';
    window.__qqStoreApplyTheme = function (id, css) {
        try {
            let style = document.getElementById(THEME_STYLE_ID);
            if (!css) {
                if (style) style.remove();
                delete document.documentElement.dataset.qqStoreTheme;
                return;
            }
            if (!style) {
                style = document.createElement('style');
                style.id = THEME_STYLE_ID;
                (document.head || document.documentElement).appendChild(style);
            }
            style.textContent = css;
            if (id) document.documentElement.dataset.qqStoreTheme = id;
            else delete document.documentElement.dataset.qqStoreTheme;
        } catch (e) { warn('应用主题失败', e && e.message || e); }
    };

    // ---------- 插件渲染层 API ----------
    const pluginRegistries = new Map(); // id -> { cleanups, styles, permissions }
    window.__qqStorePluginAPI = function (id, permissions) {
        let reg = pluginRegistries.get(id);
        if (reg) return reg.api;
        const cleanups = [];
        const styles = [];
        const api = {
            id,
            permissions: permissions || [],
            hostVersion,
            has(permission) { return (permissions || []).includes(permission); },
            log: (...args) => console.log(`[qq-store][plugin:${id}]`, ...args),
            addStyle(css) {
                const style = document.createElement('style');
                style.dataset.qqStorePlugin = id;
                style.textContent = String(css || '');
                (document.head || document.documentElement).appendChild(style);
                styles.push(style);
                return style;
            },
            registerCleanup(fn) { if (typeof fn === 'function') cleanups.push(fn); },
            onDispose(fn) { if (typeof fn === 'function') cleanups.push(fn); },
            // 只允许创建普通 DOM；面板数据本身一律用 textContent。
            createElement(tag) { return document.createElement(tag); },
        };
        reg = { api, cleanups, styles, permissions };
        pluginRegistries.set(id, reg);
        return api;
    };
    window.__qqStoreDisablePlugin = function (id) {
        const reg = pluginRegistries.get(id);
        if (!reg) return;
        pluginRegistries.delete(id);
        for (let i = reg.cleanups.length - 1; i >= 0; i--) {
            try { reg.cleanups[i](); } catch (e) { warn(`插件 ${id} 清理失败`, e && e.message || e); }
        }
        for (const s of reg.styles) { try { s.remove(); } catch (e) { /* ignore */ } }
    };
    window.__qqStorePluginError = function (id, error) {
        console.error(`[qq-store][plugin:${id}]`, error);
    };

    // ---------- 与主进程的 RPC（executeJavaScript 轮询） ----------
    // 不用 qqstore:// fetch：QQ 的 app:// 页面会拦掉自定义 scheme 的跨源 fetch（Failed to fetch），
    // 主进程根本收不到请求。这里改成和仓库里链接卡片/图片预览一样的轮询通道。
    const pendingRpc = new Map();
    let rpcSeq = 0;
    window.__qqStorePoll = function () {
        const out = [];
        for (const [id, req] of pendingRpc) {
            if (!req.sent) { req.sent = true; out.push({ id, path: req.path }); }
        }
        return out;
    };
    window.__qqStoreReply = function (id, body) {
        const req = pendingRpc.get(id);
        if (!req) return;
        pendingRpc.delete(id);
        clearTimeout(req.timer);
        if (!body || body.ok !== true) {
            const err = new Error((body && body.error) || '商城请求失败');
            err.body = body;
            req.reject(err);
        } else {
            req.resolve(body);
        }
    };
    function request(path) {
        return new Promise((resolve, reject) => {
            const id = ++rpcSeq;
            const timer = setTimeout(() => {
                if (pendingRpc.delete(id)) reject(new Error('商城请求超时'));
            }, 20000);
            pendingRpc.set(id, { id, path, sent: false, resolve, reject, timer });
        });
    }

    // ---------- 状态 ----------
    let snapshot = null;
    let tab = 'theme';
    let query = '';
    let busy = false;
    let message = '';
    let messageKind = '';
    let mounted = false;
    let panelEl = null;
    let listEl = null;
    let statusEl = null;
    let tabsEl = null;
    let searchEl = null;

    function setMessage(text, kind) {
        message = text || '';
        messageKind = kind || '';
        if (statusEl) {
            statusEl.textContent = message;
            statusEl.dataset.kind = messageKind;
        }
    }

    async function load() {
        try {
            const res = await request('list');
            snapshot = res;
            render();
        } catch (e) {
            warn('读取商城状态失败', e && e.message || e);
            setMessage('读取商城状态失败：' + (e && e.message || e), 'error');
        }
    }

    async function refreshIndex() {
        if (busy) return;
        busy = true;
        setMessage('正在刷新索引…', 'info');
        render();
        try {
            const res = await request('refresh');
            snapshot = res;
            setMessage('索引已更新', 'ok');
        } catch (e) {
            setMessage('刷新索引失败：' + (e && e.message || e), 'error');
            if (e && e.body && e.body.packages) snapshot = e.body;
        } finally {
            busy = false;
            render();
        }
    }

    async function runAction(op, type, id) {
        if (busy) return;
        busy = true;
        const label = { install: '安装', uninstall: '卸载', apply: '应用', enable: '启用', disable: '停用' }[op] || op;
        setMessage(`${label} ${id}…`, 'info');
        render();
        try {
            const body = await request(`action/${op}/${type}/${encodeURIComponent(id || '-')}`);
            if (body.result && body.result.warning) {
                setMessage(`${label}完成，但插件加载失败并已自动禁用：${body.result.warning}`, 'warn');
            } else {
                setMessage(`${label} ${id} 完成`, 'ok');
            }
            snapshot = body;
        } catch (e) {
            setMessage(`${label} ${id} 失败：${e && e.message || e}`, 'error');
            if (e && e.body && e.body.packages) snapshot = e.body;
        } finally {
            busy = false;
            render();
        }
    }

    // ---------- 面板 ----------
    const STYLE_TEXT = `
#qq-store-page { padding: 18px 24px 40px; color: var(--text_primary, #222); font-size: 13px; box-sizing: border-box; overflow: auto; height: 100%; }
#qq-store-page * { box-sizing: border-box; }
.qqs-head { display: flex; gap: 10px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
.qqs-title { font-size: 18px; font-weight: 600; margin-right: auto; }
.qqs-btn { border: 1px solid rgba(128,128,128,.35); background: rgba(128,128,128,.10); color: inherit; border-radius: 6px; padding: 5px 12px; cursor: pointer; font-size: 12px; }
.qqs-btn:hover:not(:disabled) { background: rgba(128,128,128,.22); }
.qqs-btn:disabled { opacity: .45; cursor: default; }
.qqs-btn.primary { background: #0099ff; border-color: #0099ff; color: #fff; }
.qqs-btn.danger { color: #d33; border-color: rgba(221,51,51,.5); }
.qqs-search { width: 200px; border: 1px solid rgba(128,128,128,.35); background: rgba(128,128,128,.08); color: inherit; border-radius: 6px; padding: 5px 9px; font-size: 12px; }
.qqs-tabs { display: flex; gap: 6px; margin: 8px 0; }
.qqs-tab { padding: 5px 14px; border-radius: 6px; cursor: pointer; border: 1px solid transparent; }
.qqs-tab[data-on="1"] { background: #0099ff; color: #fff; }
.qqs-status { min-height: 18px; margin: 6px 0 10px; font-size: 12px; opacity: .85; }
.qqs-status[data-kind="error"] { color: #ff4d4f; opacity: 1; }
.qqs-status[data-kind="warn"] { color: #e6a23c; opacity: 1; }
.qqs-status[data-kind="ok"] { color: #3fb950; opacity: 1; }
.qqs-meta { font-size: 11px; opacity: .55; margin-bottom: 12px; }
.qqs-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.qqs-card { border: 1px solid rgba(128,128,128,.25); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 7px; background: rgba(128,128,128,.05); }
.qqs-card[data-broken="1"] { border-color: rgba(221,51,51,.5); }
.qqs-name { font-size: 14px; font-weight: 600; }
.qqs-ver { font-size: 11px; opacity: .55; margin-left: 6px; font-weight: 400; }
.qqs-desc { font-size: 12px; opacity: .8; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
.qqs-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.qqs-tag { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(128,128,128,.18); }
.qqs-tag.perm { background: rgba(0,153,255,.16); color: #1e90ff; }
.qqs-tag.warn { background: rgba(230,162,60,.2); color: #e6a23c; }
.qqs-tag.bad { background: rgba(221,51,51,.18); color: #ff4d4f; }
.qqs-tag.ok { background: rgba(63,185,80,.18); color: #3fb950; }
.qqs-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; padding-top: 4px; }
.qqs-empty { opacity: .6; padding: 30px; text-align: center; }
.qqs-err { color: #ff4d4f; font-size: 11px; word-break: break-word; }
`;
    const STYLE_ID = 'qq-store-panel-style';

    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = STYLE_TEXT;
        (document.head || document.documentElement).appendChild(style);
    }

    function el(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(text, cls, disabled, handler) {
        const b = document.createElement('button');
        b.className = 'qqs-btn' + (cls ? ' ' + cls : '');
        b.textContent = text;
        b.disabled = !!disabled;
        b.addEventListener('click', ev => { ev.stopPropagation(); handler(); });
        return b;
    }

    function makeCard(pkg) {
        const card = el('div', 'qqs-card');
        if (pkg.broken) card.dataset.broken = '1';
        const name = el('div', 'qqs-name');
        name.appendChild(document.createTextNode(pkg.name || pkg.id));
        name.appendChild(el('span', 'qqs-ver', 'v' + (pkg.installedVersion || pkg.version || '?')));
        card.appendChild(name);
        if (pkg.author) card.appendChild(el('div', 'qqs-meta', '作者：' + pkg.author + (pkg.category ? ' · ' + pkg.category : '') + (pkg.license ? ' · ' + pkg.license : '')));
        if (pkg.description) card.appendChild(el('div', 'qqs-desc', pkg.description));
        const tags = el('div', 'qqs-tags');
        const state = (snapshot && snapshot.plugins && snapshot.plugins[pkg.id]) || {};
        if (pkg.type === 'theme' && snapshot && snapshot.activeTheme === pkg.id) tags.appendChild(el('span', 'qqs-tag ok', '使用中'));
        if (pkg.installed) tags.appendChild(el('span', 'qqs-tag ok', '已安装'));
        if (pkg.hasUpdate) tags.appendChild(el('span', 'qqs-tag warn', '可更新到 ' + pkg.version));
        if (pkg.unlisted) tags.appendChild(el('span', 'qqs-tag warn', '索引中已下架'));
        if (pkg.format === 'liteloader') tags.appendChild(el('span', 'qqs-tag', 'LiteLoader'));
        if (pkg.type === 'plugin' && pkg.installed && state.error) tags.appendChild(el('span', 'qqs-tag bad', '已自动禁用'));
        if (!pkg.hostCompatible) tags.appendChild(el('span', 'qqs-tag bad', '不兼容 ' + hostVersion));
        for (const p of pkg.permissions || []) tags.appendChild(el('span', 'qqs-tag perm', PERM_LABEL[p] || p));
        for (const t of pkg.tags || []) tags.appendChild(el('span', 'qqs-tag', t));
        if (tags.childNodes.length) card.appendChild(tags);
        if (pkg.broken && pkg.brokenError) card.appendChild(el('div', 'qqs-err', pkg.brokenError));
        if (pkg.type === 'plugin' && pkg.installed && state.error) card.appendChild(el('div', 'qqs-err', state.error));
        if (pkg.hostRange && pkg.hostRange !== '*' && pkg.hostRange !== pkg.hostRange.trim()) { /* noop */ }

        const actions = el('div', 'qqs-actions');
        if (pkg.type === 'theme') {
            if (pkg.installed) {
                if (snapshot.activeTheme === pkg.id) {
                    actions.appendChild(button('取消使用', '', busy, () => runAction('apply', 'theme', '-')));
                } else {
                    actions.appendChild(button('应用', 'primary', busy, () => runAction('apply', 'theme', pkg.id)));
                }
                if (pkg.hasUpdate && !pkg.broken) actions.appendChild(button('更新', 'primary', busy, () => runAction('install', 'theme', pkg.id)));
                actions.appendChild(button('卸载', 'danger', busy, () => runAction('uninstall', 'theme', pkg.id)));
            } else {
                actions.appendChild(button('安装', 'primary', busy || !pkg.hostCompatible || !pkg.download, () => runAction('install', 'theme', pkg.id)));
            }
        } else {
            if (pkg.installed) {
                const enabled = state.enabled !== false;
                actions.appendChild(button(enabled ? '停用' : '启用', enabled ? '' : 'primary', busy, () => runAction(enabled ? 'disable' : 'enable', 'plugin', pkg.id)));
                if (pkg.hasUpdate && !pkg.broken) actions.appendChild(button('更新', 'primary', busy, () => runAction('install', 'plugin', pkg.id)));
                actions.appendChild(button('卸载', 'danger', busy, () => runAction('uninstall', 'plugin', pkg.id)));
            } else {
                actions.appendChild(button('安装', 'primary', busy || !pkg.hostCompatible || !pkg.download, () => runAction('install', 'plugin', pkg.id)));
            }
        }
        if (actions.childNodes.length) card.appendChild(actions);
        return card;
    }

    function render() {
        if (!panelEl || !listEl) return;
        if (tabsEl) {
            for (const t of tabsEl.children) t.dataset.on = t.dataset.tab === tab ? '1' : '0';
        }
        if (searchEl && searchEl.value !== query) searchEl.value = query;
        if (statusEl) {
            statusEl.textContent = message;
            statusEl.dataset.kind = messageKind;
        }
        while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
        if (!snapshot) {
            listEl.appendChild(el('div', 'qqs-empty', '正在读取商城…'));
            return;
        }
        const q = query.trim().toLowerCase();
        const packages = (snapshot.packages || []).filter(p => {
            if (p.type !== tab) return false;
            if (!q) return true;
            const hay = [p.id, p.name, p.description, p.author, ...(p.tags || [])].join(' ').toLowerCase();
            return hay.includes(q);
        });
        // 已安装/使用中排在前面
        packages.sort((a, b) => Number(!!b.installed) - Number(!!a.installed));
        if (!packages.length) {
            listEl.appendChild(el('div', 'qqs-empty', q ? '没有匹配的包' : (tab === 'theme' ? '索引里还没有主题' : '索引里还没有插件')));
            return;
        }
        for (const p of packages) listEl.appendChild(makeCard(p));
    }

    function mountPage() {
        try {
            const nav = document.querySelector('.nav-bar');
            const main = document.querySelector('.setting-main');
            if (!nav || !main) return;
            const oldNav = document.getElementById('qq-store-nav');
            const oldPage = document.getElementById('qq-store-page');
            if (oldNav && oldPage) return;
            if (oldNav) oldNav.remove();
            if (oldPage) oldPage.remove();
            ensureStyle();
            let anchor = null;
            for (const item of nav.querySelectorAll('.nav-item'))
                if (/关于\s*QQ/i.test(item.textContent || '')) { anchor = item; break; }
            let navItem;
            if (anchor) {
                navItem = anchor.cloneNode(true);
                navItem.classList.remove('nav-item-active');
                let replaced = false;
                for (const node of navItem.childNodes) {
                    if (node.nodeType === 3 && (node.nodeValue || '').trim()) { node.nodeValue = '商城'; replaced = true; break; }
                }
                if (!replaced) {
                    for (const node of navItem.querySelectorAll('*')) {
                        if (node.children.length === 0 && (node.textContent || '').trim()) { node.textContent = '商城'; replaced = true; break; }
                    }
                }
                if (!replaced) navItem.textContent = '商城';
            } else {
                navItem = el('div', 'nav-item', '商城');
            }
            navItem.id = 'qq-store-nav';
            if (anchor) nav.insertBefore(navItem, anchor); else nav.appendChild(navItem);

            const page = el('div');
            page.id = 'qq-store-page';
            page.style.display = 'none';
            const head = el('div', 'qqs-head');
            head.appendChild(el('div', 'qqs-title', '商城'));
            searchEl = document.createElement('input');
            searchEl.className = 'qqs-search';
            searchEl.placeholder = '搜索主题 / 插件…';
            searchEl.addEventListener('input', () => { query = searchEl.value; render(); });
            head.appendChild(searchEl);
            head.appendChild(button('刷新索引', '', false, () => refreshIndex()));
            page.appendChild(head);
            const tabs = el('div', 'qqs-tabs');
            for (const [key, label] of [['theme', '主题'], ['plugin', '插件']]) {
                const t = el('div', 'qqs-tab', label);
                t.dataset.tab = key;
                t.addEventListener('click', () => { tab = key; render(); });
                tabs.appendChild(t);
            }
            tabsEl = tabs;
            page.appendChild(tabs);
            statusEl = el('div', 'qqs-status');
            page.appendChild(statusEl);
            const meta = el('div', 'qqs-meta', `宿主版本 ${hostVersion} · 数据目录与本机生效 · 安装前请核对权限`);
            page.appendChild(meta);
            listEl = el('div', 'qqs-grid');
            page.appendChild(listEl);
            main.appendChild(page);
            panelEl = page;

            const savedDisplays = new Map();
            let active = false;
            function snapshotDisplays() {
                for (const child of main.children) {
                    if (child === page) continue;
                    if (!savedDisplays.has(child)) savedDisplays.set(child, child.style.display || '');
                }
            }
            function restoreDisplays() {
                for (const [child, display] of savedDisplays) {
                    try { child.style.display = display; } catch (e) { /* ignore */ }
                }
                savedDisplays.clear();
            }
            function openPanel() {
                if (active) return;
                active = true;
                snapshotDisplays();
                for (const child of main.children) if (child !== page) child.style.display = 'none';
                page.style.display = 'block';
                load();
            }
            function closePanel() {
                if (!active) return;
                active = false;
                page.style.display = 'none';
                restoreDisplays();
                navItem.classList.remove('nav-item-active');
            }
            navItem.addEventListener('click', ev => {
                ev.stopPropagation();
                for (const item of nav.querySelectorAll('.nav-item')) item.classList.remove('nav-item-active');
                navItem.classList.add('nav-item-active');
                openPanel();
            });
            for (const item of nav.querySelectorAll('.nav-item')) {
                if (item === navItem) continue;
                item.addEventListener('click', closePanel, true);
            }
            mounted = true;
            render();
        } catch (e) { warn('挂载商城面板失败', e && e.message || e); }
    }

    let boots = 0;
    let bootTimer = null;
    let booting = false;
    function startBoot() {
        if (booting) { boots = 0; mountPage(); return; }
        booting = true;
        boots = 0;
        const boot = () => {
            mountPage();
            if (++boots < 400) bootTimer = setTimeout(boot, 1500);
            else booting = false;
        };
        boot();
    }
    window.__qqStoreWake = startBoot;
    window.addEventListener('hashchange', () => { boots = 0; mountPage(); });
    window.addEventListener('popstate', () => { boots = 0; mountPage(); });
    clearTimeout(bootTimer);
    startBoot();
    window.__qqStoreRefresh = function () {
        if (mounted) load();
        else mountPage();
    };
})();
