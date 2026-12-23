// 主题商城 / 插件商城的纯 Node 核心：不依赖 Electron，方便单独测试。
//
// 负责：索引与 manifest 校验、semver 兼容范围、sha256、tar.gz 安全解包、
// 安装/更新/卸载事务与回滚、状态落盘、主题 CSS 编译。
//
// 测试：node --test test/store.test.cjs
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SCHEMA = 1;
const TYPES = ['theme', 'plugin'];
const ALLOWED_PERMISSIONS = ['theme:css', 'plugin:main', 'plugin:preload', 'plugin:renderer', 'network', 'filesystem'];
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const MAX_INDEX_BYTES = 1 << 20;
const MAX_PACKAGE_BYTES = 8 << 20;
const MAX_EXTRACTED_BYTES = 32 << 20;
const MAX_FILES = 4096;
const MAX_CSS_BYTES = 1 << 20;
const MAX_ASSET_BYTES = 1 << 20;
const ASSET_MIME = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};

function isObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

// ---------- semver ----------

function parseVersion(v) {
    if (typeof v !== 'string') return null;
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
    if (!m) return null;
    return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' };
}

function compareVersion(a, b) {
    const x = parseVersion(a);
    const y = parseVersion(b);
    if (!x || !y) throw new Error(`不是合法的版本号: ${!x ? a : b}`);
    for (const k of ['major', 'minor', 'patch'])
        if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
    if (x.pre === y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    const xa = x.pre.split('.');
    const ya = y.pre.split('.');
    for (let i = 0; i < Math.max(xa.length, ya.length); i++) {
        if (xa[i] === undefined) return -1;
        if (ya[i] === undefined) return 1;
        if (xa[i] === ya[i]) continue;
        const xn = /^\d+$/.test(xa[i]);
        const yn = /^\d+$/.test(ya[i]);
        if (xn && yn) return Number(xa[i]) < Number(ya[i]) ? -1 : 1;
        return xn ? -1 : yn ? 1 : (xa[i] < ya[i] ? -1 : 1);
    }
    return 0;
}

function satisfies(version, range) {
    if (!parseVersion(version)) return false;
    const text = String(range === undefined || range === null ? '*' : range).trim();
    if (!text || text === '*') return true;
    for (const branch of text.split('||')) {
        const parts = branch.trim().split(/\s+/).filter(Boolean);
        let ok = true;
        for (const part of parts) {
            if (!oneComparator(version, part)) { ok = false; break; }
        }
        if (ok) return true;
    }
    return false;
}

function oneComparator(version, token) {
    const m = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(token);
    if (!m) return false;
    const op = m[1] || '=';
    const raw = m[2];
    if (raw === '*' || raw === 'x' || raw === 'X') return true;
    const base = parseVersion(raw);
    if (!base) return false;
    if (op === '=') return compareVersion(version, raw) === 0;
    if (op === '>' || op === '>=' || op === '<' || op === '<=') {
        const c = compareVersion(version, raw);
        return op === '>' ? c > 0 : op === '>=' ? c >= 0 : op === '<' ? c < 0 : c <= 0;
    }
    if (op === '^') {
        const upper = base.major > 0
            ? `${base.major + 1}.0.0`
            : base.minor > 0
                ? `0.${base.minor + 1}.0`
                : `0.0.${base.patch + 1}`;
        return compareVersion(version, raw) >= 0 && compareVersion(version, upper) < 0;
    }
    // ~
    const upper = `${base.major}.${base.minor + 1}.0`;
    return compareVersion(version, raw) >= 0 && compareVersion(version, upper) < 0;
}

// ---------- 路径 / 校验 ----------

function safeRelativePath(p) {
    if (typeof p !== 'string' || !p || p.length > 300) return null;
    if (p.includes('\0') || p.includes('\\')) return null;
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return null;
    const segs = p.split('/');
    if (segs.some(s => s === '..' || s === '' || s === '.')) return null;
    return segs.join('/');
}

function normalizePermissions(list, fallback) {
    const arr = Array.isArray(list) ? list : fallback;
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const p of arr) {
        if (typeof p !== 'string' || !ALLOWED_PERMISSIONS.includes(p)) return null;
        if (!out.includes(p)) out.push(p);
    }
    return out;
}

function isLiteLoaderManifest(raw) {
    return isObject(raw) && raw.manifest_version === 4;
}

// LiteLoaderQQNT 的 manifest.json 原样留在包里，不改上游文件；运行时由 litelloader.cjs 读取。
// 这里把它归一化成商城的 manifest 字段，id 用 ll-<slug> 避免和商城自己的包冲突。
function validateLiteLoaderManifest(raw, expectedType) {
    const errors = [];
    const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
    if (!slug || !/^[A-Za-z0-9._-]{1,60}$/.test(slug)) errors.push('slug 不合法');
    // LiteLoader 主题有时在 manifest 里写成 extension（例如琉璃），类型以索引/source-meta 为准，
    // 这里不按 expectedType 拒绝；目录由商城 type 决定，运行时只认 slug 和 injects。
    const type = expectedType && TYPES.includes(expectedType) ? expectedType
        : (raw.type === 'theme' ? 'theme' : 'plugin');
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) errors.push('name 不合法');
    if (!parseVersion(raw.version)) errors.push(`version 不是合法 semver: ${raw.version}`);
    const injects = {};
    if (raw.injects !== undefined && !isObject(raw.injects)) errors.push('injects 必须是对象');
    for (const key of ['main', 'preload', 'renderer']) {
        const value = raw.injects && raw.injects[key];
        if (value === undefined) continue;
        // LiteLoader manifest 常见写法是 "./src/main.js"，去掉开头的 ./ 再按商城的安全路径规则校验
        const rel = safeRelativePath(typeof value === 'string' ? value.replace(/^\.\//, '') : value);
        if (!rel) { errors.push(`injects.${key} 路径不合法`); continue; }
        injects[key] = rel;
    }
    if (!Object.keys(injects).length) errors.push('injects 里至少要有一个入口');
    const permissions = [];
    if (injects.main) permissions.push('plugin:main');
    if (injects.preload) permissions.push('plugin:preload');
    if (injects.renderer) permissions.push('plugin:renderer');
    let author = '';
    if (Array.isArray(raw.authors)) author = raw.authors.map(a => a && a.name || '').filter(Boolean).join(', ');
    else if (raw.author && typeof raw.author === 'object') author = raw.author.name || '';
    else if (typeof raw.author === 'string') author = raw.author;
    const id = ('ll-' + slug.toLowerCase().replace(/[^a-z0-9._-]/g, '-')).slice(0, 63);
    return {
        ok: errors.length === 0,
        errors,
        manifest: {
            schema: SCHEMA, id, type, name: raw.name, version: raw.version,
            author: author.slice(0, 500), description: String(raw.description || '').slice(0, 500),
            homepage: String(raw.homepage || (raw.repository && raw.repository.repo) || '').slice(0, 500),
            source: raw.homepage || '',
            license: String(raw.license || '').slice(0, 500),
            hostRange: typeof raw.hostRange === 'string' ? raw.hostRange : '>=0.2.0 <1.0.0',
            permissions,
            format: 'liteloader',
            slug,
            injects,
            platform: Array.isArray(raw.platform) ? raw.platform : ['win32', 'linux', 'darwin'],
        },
    };
}

function validateManifest(raw, expectedType) {
    const errors = [];
    if (!isObject(raw)) return { ok: false, errors: ['manifest 不是对象'] };
    if (isLiteLoaderManifest(raw)) return validateLiteLoaderManifest(raw, expectedType);
    if (raw.schema !== undefined && raw.schema !== SCHEMA) errors.push(`不支持的 manifest schema: ${raw.schema}`);
    const id = raw.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) errors.push('id 不合法');
    const type = raw.type;
    if (!TYPES.includes(type)) errors.push('type 只能是 theme 或 plugin');
    else if (expectedType && type !== expectedType) errors.push(`包类型是 ${type}，期望 ${expectedType}`);
    const version = raw.version;
    if (!parseVersion(version)) errors.push(`version 不是合法 semver: ${version}`);
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) errors.push('name 不合法');
    for (const k of ['author', 'description', 'homepage', 'preview']) {
        if (raw[k] !== undefined && (typeof raw[k] !== 'string' || raw[k].length > 500))
            errors.push(`${k} 不合法`);
    }
    const hostRange = raw.hostRange === undefined ? '*' : raw.hostRange;
    if (typeof hostRange !== 'string' || hostRange.length > 100) errors.push('hostRange 不合法');
    const permissions = normalizePermissions(raw.permissions, type === 'theme' ? ['theme:css'] : []);
    if (permissions === null) errors.push('permissions 含未知权限');
    if (type === 'theme') {
        const css = raw.css === undefined ? 'style.css' : raw.css;
        if (typeof css !== 'string' || !safeRelativePath(css)) errors.push('css 入口路径不合法');
        if (permissions && !permissions.includes('theme:css')) errors.push('主题必须声明 theme:css 权限');
    }
    if (type === 'plugin') {
        if (!raw.main && !raw.renderer) errors.push('插件至少要提供 main 或 renderer 入口');
        if (raw.main !== undefined) {
            if (typeof raw.main !== 'string' || !safeRelativePath(raw.main)) errors.push('main 入口路径不合法');
            if (permissions && !permissions.includes('plugin:main')) errors.push('有 main 入口就必须声明 plugin:main');
        }
        if (raw.renderer !== undefined) {
            if (typeof raw.renderer !== 'string' || !safeRelativePath(raw.renderer)) errors.push('renderer 入口路径不合法');
            if (permissions && !permissions.includes('plugin:renderer')) errors.push('有 renderer 入口就必须声明 plugin:renderer');
        }
    }
    return { ok: errors.length === 0, errors, manifest: { ...raw, hostRange, permissions: permissions || [] } };
}

function validateIndexEntry(raw) {
    const errors = [];
    if (!isObject(raw)) return { ok: false, errors: ['条目不是对象'] };
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) errors.push('id 不合法');
    if (!TYPES.includes(raw.type)) errors.push('type 只能是 theme 或 plugin');
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) errors.push('name 不合法');
    if (!parseVersion(raw.version)) errors.push('version 不是合法 semver');
    if (typeof raw.download !== 'string' || !raw.download || raw.download.length > 1000) errors.push('download 不合法');
    if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.sha256)) errors.push('sha256 不合法');
    if (raw.size !== undefined && (!Number.isInteger(raw.size) || raw.size < 0 || raw.size > MAX_PACKAGE_BYTES)) errors.push('size 不合法');
    const hostRange = raw.hostRange === undefined ? '*' : raw.hostRange;
    const permissions = normalizePermissions(raw.permissions, raw.type === 'theme' ? ['theme:css'] : []);
    if (permissions === null) errors.push('permissions 含未知权限');
    for (const k of ['author', 'description', 'homepage', 'preview', 'category', 'source', 'license', 'format']) {
        if (raw[k] !== undefined && (typeof raw[k] !== 'string' || raw[k].length > 500)) errors.push(`${k} 不合法`);
    }
    if (raw.tags !== undefined && (!Array.isArray(raw.tags) || raw.tags.some(t => typeof t !== 'string' || t.length > 40)))
        errors.push('tags 不合法');
    if (errors.length) return { ok: false, errors };
    return {
        ok: true,
        errors: [],
        entry: {
            id: raw.id, type: raw.type, name: raw.name, version: raw.version,
            author: raw.author || '', description: raw.description || '',
            homepage: raw.homepage || '', preview: raw.preview || '', category: raw.category || '',
            source: raw.source || '', license: raw.license || '', format: raw.format || '',
            tags: raw.tags || [], download: raw.download, sha256: raw.sha256.toLowerCase(),
            size: raw.size, hostRange, permissions: permissions || [],
        },
    };
}

function validateIndex(raw) {
    const errors = [];
    if (!isObject(raw)) return { ok: false, errors: ['索引不是对象'], index: null };
    if (raw.schema !== SCHEMA) errors.push(`不支持的索引 schema: ${raw.schema}`);
    if (!Array.isArray(raw.packages)) errors.push('packages 必须是数组');
    const packages = [];
    const seen = new Set();
    if (Array.isArray(raw.packages)) {
        raw.packages.forEach((item, i) => {
            const r = validateIndexEntry(item);
            if (!r.ok) { errors.push(`packages[${i}]: ${r.errors.join('; ')}`); return; }
            if (seen.has(r.entry.id)) { errors.push(`packages[${i}]: id 重复 ${r.entry.id}`); return; }
            seen.add(r.entry.id);
            packages.push(r.entry);
        });
    }
    return { ok: errors.length === 0, errors, index: { schema: SCHEMA, updatedAt: raw.updatedAt || '', packages } };
}

// ---------- tar.gz ----------

function writeTarHeader(block, name, size, type) {
    block.fill(0);
    block.write(name.slice(0, 100), 0, 'utf8');
    block.write('0000644\0', 100, 'ascii');
    block.write('0000000\0', 108, 'ascii');
    block.write('0000000\0', 116, 'ascii');
    block.write(size.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
    block.write('00000000000\0', 136, 'ascii');
    block.fill(0x20, 148, 156);
    block[156] = type.charCodeAt(0);
    block.write('ustar\0', 257, 'ascii');
    block.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += block[i];
    block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
}

function createTarGz(files) {
    const chunks = [];
    for (const [name, content] of Object.entries(files)) {
        const rel = safeRelativePath(name);
        if (!rel) throw new Error('打包路径不合法: ' + name);
        const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
        const header = Buffer.alloc(512);
        writeTarHeader(header, rel, data.length, '0');
        chunks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    chunks.push(Buffer.alloc(1024));
    return zlib.gzipSync(Buffer.concat(chunks));
}

function parseTarNumber(buf) {
    // tar 数值字段：常规是八进制；最高位为 1 时是 GNU base-256。
    if (buf[0] & 0x80) {
        let n = 0;
        for (let i = 1; i < buf.length; i++) n = n * 256 + buf[i];
        return n;
    }
    const s = buf.toString('ascii').replace(/\0.*$/, '').trim();
    if (!s) return 0;
    if (!/^[0-7]+$/.test(s)) return NaN;
    return parseInt(s, 8);
}

function extractTarGz(buffer, destDir, opts = {}) {
    const maxBytes = opts.maxBytes || MAX_EXTRACTED_BYTES;
    const maxFiles = opts.maxFiles || MAX_FILES;
    if (buffer.length > MAX_PACKAGE_BYTES) throw new Error('压缩包太大');
    let tar;
    try {
        tar = zlib.gunzipSync(buffer, { maxOutputLength: maxBytes + 1024 * 1024 });
    } catch (error) {
        throw new Error('不是合法的 tar.gz: ' + (error && error.message || error));
    }
    const root = path.resolve(destDir);
    fs.mkdirSync(root, { recursive: true });
    const files = [];
    let offset = 0;
    let total = 0;
    let fileCount = 0;
    let longName = null;
    while (offset + 512 <= tar.length) {
        const header = tar.subarray(offset, offset + 512);
        offset += 512;
        if (header.every(b => b === 0)) break;
        const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
        const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
        const name = longName || (prefix ? prefix + '/' + rawName : rawName);
        longName = null;
        const size = parseTarNumber(header.subarray(124, 136));
        const type = String.fromCharCode(header[156] || 48);
        if (!Number.isFinite(size) || size < 0 || size > maxBytes) throw new Error('tar 条目大小非法');
        const padded = Math.ceil(size / 512) * 512;
        if (offset + padded > tar.length) throw new Error('tar 包被截断');
        const data = tar.subarray(offset, offset + size);
        offset += padded;
        if (type === 'L') {
            longName = data.toString('utf8').replace(/\0.*$/, '');
            continue;
        }
        if (type === 'x' || type === 'g' || type === 'K') continue; // PAX 扩展头，不需要
        if (type !== '0' && type !== '5' && type !== '\0') throw new Error(`不支持的 tar 条目类型: ${type}`);
        const rel = safeRelativePath(name.replace(/\/+$/, ''));
        if (!rel) throw new Error('包内路径不合法: ' + name);
        if (type === '5' || name.endsWith('/')) {
            fs.mkdirSync(path.join(root, rel), { recursive: true });
            continue;
        }
        if (++fileCount > maxFiles) throw new Error('包内文件数超过上限');
        total += size;
        if (total > maxBytes) throw new Error('解包后总大小超过上限');
        const out = path.resolve(root, rel);
        if (out !== root && !out.startsWith(root + path.sep)) throw new Error('包内路径越界: ' + name);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, data, { mode: 0o644 });
        files.push(rel);
    }
    return files;
}

// ---------- 主题 CSS ----------

function readAssetDataUrl(themeDir, rel) {
    const base = path.resolve(themeDir);
    const file = path.resolve(base, rel);
    if (!file.startsWith(base + path.sep)) return null;
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    if (!st.isFile() || st.size > MAX_ASSET_BYTES) return null;
    const ext = path.extname(file).toLowerCase();
    const mime = ASSET_MIME[ext];
    if (!mime) return null;
    return `data:${mime};base64,` + fs.readFileSync(file).toString('base64');
}

// 把主题目录里的 CSS 编译成可直接注入的样式：只允许本地相对资源（转成 data URL），拒绝外链与脚本入口。
function compileThemeCss(themeDir, manifest) {
    const cssRel = (manifest && manifest.css) || 'style.css';
    const safe = safeRelativePath(cssRel);
    if (!safe) throw new Error('css 入口路径不合法');
    const cssFile = path.resolve(themeDir, safe);
    const base = path.resolve(themeDir);
    if (!cssFile.startsWith(base + path.sep)) throw new Error('css 入口越界');
    const st = fs.statSync(cssFile);
    if (!st.isFile() || st.size > MAX_CSS_BYTES) throw new Error('CSS 太大或不是文件');
    let css = fs.readFileSync(cssFile, 'utf8');
    if (/@import\b/i.test(css)) throw new Error('主题 CSS 不允许 @import');
    if (/expression\s*\(|javascript\s*:|-moz-binding|behavior\s*:|\bid\s*=\s*["']?qq-store/i.test(css))
        throw new Error('主题 CSS 含禁止的内容');
    if (/<\/style/i.test(css)) throw new Error('主题 CSS 不能包含 </style>');
    const cssDir = path.posix.dirname(safe);
    css = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (whole, _quote, target) => {
        const t = String(target).trim();
        if (/^data:/i.test(t)) return whole;
        // QQ 自己的本地资源占位符（Telegram 主题默认用它当壁纸占位）；不是外链，原样保留。
        if (t === 'local:///') return whole;
        if (/^[a-z][a-z0-9+.-]*:/i.test(t)) throw new Error('主题 CSS 不允许外链资源: ' + t.slice(0, 80));
        const clean = t.replace(/^\.\//, '');
        const rel = safeRelativePath(cssDir === '.' ? clean : cssDir + '/' + clean);
        if (!rel) throw new Error('主题 CSS 资源路径不合法: ' + t.slice(0, 80));
        const data = readAssetDataUrl(themeDir, rel);
        if (!data) throw new Error('主题 CSS 引用的资源不存在或类型不允许: ' + t.slice(0, 80));
        return `url("${data}")`;
    });
    return css;
}

// ---------- 文件与状态 ----------

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function atomicWrite(file, data) {
    const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    try {
        ensureDir(path.dirname(file));
        fs.writeFileSync(tmp, data, { mode: 0o644 });
        fs.renameSync(tmp, file);
    } catch (error) {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        throw error;
    }
}

function atomicWriteJson(file, obj) {
    atomicWrite(file, JSON.stringify(obj, null, 2) + '\n');
}

function rmrf(p) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ }
}

function defaultFetch(url, options) {
    if (typeof fetch !== 'function') throw new Error('当前环境没有 fetch');
    return fetch(url, options);
}

function fetchWithTimeout(fetchImpl, url, options = {}, ms = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    return Promise.resolve(fetchImpl(url, { ...options, signal: ctrl.signal }))
        .finally(() => clearTimeout(timer));
}

async function readResponseLimited(res, maxBytes) {
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '无响应'}`);
    const len = Number(res.headers && res.headers.get && res.headers.get('content-length'));
    if (Number.isFinite(len) && len > maxBytes) throw new Error('下载内容超过大小上限');
    if (res.arrayBuffer) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) throw new Error('下载内容超过大小上限');
        return buf;
    }
    if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
        const chunks = [];
        let total = 0;
        for await (const chunk of res.body) {
            total += chunk.length;
            if (total > maxBytes) throw new Error('下载内容超过大小上限');
            chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
    }
    throw new Error('响应不支持读取');
}

class PackageStore {
    constructor(opts = {}) {
        this.dataDir = path.resolve(opts.dataDir);
        this.hostVersion = opts.hostVersion || '0.0.0';
        this.indexUrl = opts.indexUrl || '';
        this.bundledIndexPath = opts.bundledIndexPath || '';
        this.fetchImpl = opts.fetchImpl || defaultFetch;
        this.log = opts.log || (() => {});
        this.themesDir = path.join(this.dataDir, 'themes');
        this.pluginsDir = path.join(this.dataDir, 'plugins');
        this.cacheDir = path.join(this.dataDir, 'cache');
        this.statePath = path.join(this.dataDir, 'state.json');
        this.indexCachePath = path.join(this.cacheDir, 'index.json');
        this.indexSourcePath = path.join(this.cacheDir, 'index.source');
        this._lock = Promise.resolve();
    }

    // 同一时间只做一个写操作，避免并发安装互相踩目录。
    exclusive(fn) {
        const run = this._lock.then(fn, fn);
        this._lock = run.then(() => {}, () => {});
        return run;
    }

    readState() {
        const raw = readJson(this.statePath);
        const state = isObject(raw) && raw.schema === SCHEMA ? raw : { schema: SCHEMA };
        if (!isObject(state.plugins)) state.plugins = {};
        if (typeof state.activeTheme !== 'string') state.activeTheme = '';
        return state;
    }

    writeState(state) {
        state.schema = SCHEMA;
        state.updatedAt = new Date().toISOString();
        atomicWriteJson(this.statePath, state);
    }

    dirFor(type, id) {
        if (!ID_RE.test(id)) throw new Error('包 id 不合法');
        return path.join(type === 'theme' ? this.themesDir : this.pluginsDir, id);
    }

    scanInstalled(type) {
        const base = type === 'theme' ? this.themesDir : this.pluginsDir;
        const out = [];
        let names = [];
        try { names = fs.readdirSync(base); } catch { return out; }
        for (const name of names) {
            if (!ID_RE.test(name)) continue;
            const dir = path.join(base, name);
            const manifestRaw = readJson(path.join(dir, 'manifest.json'));
            const checked = manifestRaw ? validateManifest(manifestRaw, type) : { ok: false, errors: ['没有 manifest.json'] };
            const meta = readJson(path.join(dir, '.store-meta.json')) || {};
            if (!checked.ok) {
                out.push({ id: name, type, broken: true, error: checked.errors.join('; '), dir });
                continue;
            }
            out.push({
                ...checked.manifest,
                id: name,
                type,
                dir,
                installedAt: meta.installedAt || '',
                source: meta.source || '',
                sha256: meta.sha256 || '',
                compatible: satisfies(this.hostVersion, checked.manifest.hostRange),
            });
        }
        return out;
    }

    // 相对 download 必须相对“实际使用的索引来源”解析：远程 URL、本地索引文件、随包索引各是各的 base。
    // 以前回退到随包索引时还拿 this.indexUrl（远程 main 分支）当 base，装包直接 404。
    resolveDownload(url, baseOverride) {
        const u = String(url || '');
        if (/^https?:\/\//i.test(u)) return u;
        if (/^file:\/\//i.test(u)) return u;
        const base = baseOverride !== undefined ? String(baseOverride || '') : (this.indexUrl || '');
        if (/^https?:\/\//i.test(base)) return new URL(u, base).href;
        if (/^file:\/\//i.test(base)) {
            const file = require('node:url').fileURLToPath(base);
            return path.resolve(path.dirname(file), u);
        }
        if (base) return path.resolve(path.dirname(base), u);
        return path.resolve(u);
    }

    async loadIndexFromFile(file) {
        const buf = await require('node:fs/promises').readFile(file);
        if (buf.length > MAX_INDEX_BYTES) throw new Error('索引文件太大');
        const parsed = JSON.parse(buf.toString('utf8'));
        const checked = validateIndex(parsed);
        if (!checked.ok) throw new Error('索引不合法: ' + checked.errors.join('; '));
        return checked.index;
    }

    bundledIndex() {
        if (!this.bundledIndexPath) return null;
        try {
            const parsed = readJson(this.bundledIndexPath);
            const checked = validateIndex(parsed);
            return checked.ok ? checked.index : null;
        } catch { return null; }
    }

    // 先拿缓存；缓存没有就退回随包索引。不联网。base 是解析相对 download 的基准。
    currentIndex() {
        const cached = readJson(this.indexCachePath);
        const c = cached && validateIndex(cached);
        if (c && c.ok) {
            let cachedSource = '';
            try { cachedSource = fs.readFileSync(this.indexSourcePath, 'utf8').trim(); } catch { /* 旧缓存没有 source，下次刷新会补 */ }
            return { index: c.index, source: 'cache', base: cachedSource || this.indexUrl || '' };
        }
        const bundled = this.bundledIndex();
        if (bundled) return { index: bundled, source: 'bundled', base: this.bundledIndexPath };
        return { index: { schema: SCHEMA, updatedAt: '', packages: [] }, source: 'empty', base: this.indexUrl || '' };
    }

    async refreshIndex() {
        const url = this.indexUrl;
        if (!url) {
            const bundled = this.bundledIndex();
            if (!bundled) throw new Error('没有配置索引地址');
            atomicWriteJson(this.indexCachePath, bundled);
            atomicWrite(this.indexSourcePath, this.bundledIndexPath || '');
            return { index: bundled, source: 'bundled' };
        }
        let buf;
        if (/^file:\/\//i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
            const file = /^file:\/\//i.test(url) ? require('node:url').fileURLToPath(url) : url;
            buf = await require('node:fs/promises').readFile(file);
        } else {
            const res = await fetchWithTimeout(this.fetchImpl, url, { cache: 'no-store' }, 15000);
            buf = await readResponseLimited(res, MAX_INDEX_BYTES);
        }
        if (buf.length > MAX_INDEX_BYTES) throw new Error('索引文件太大');
        const parsed = JSON.parse(buf.toString('utf8'));
        const checked = validateIndex(parsed);
        if (!checked.ok) throw new Error('索引不合法: ' + checked.errors.join('; '));
        atomicWriteJson(this.indexCachePath, checked.index);
        atomicWrite(this.indexSourcePath, url);
        return { index: checked.index, source: url };
    }

    async getIndex(force) {
        if (force) return this.refreshIndex();
        return this.currentIndex();
    }

    findEntry(id, type) {
        const { index, base } = this.currentIndex();
        const entry = index.packages.find(p => p.id === id && (!type || p.type === type));
        if (!entry) throw new Error('索引里没有这个包: ' + id);
        return { entry, base };
    }

    async downloadPackage(entry, base) {
        const src = this.resolveDownload(entry.download, base);
        let buf;
        if (/^https?:\/\//i.test(src)) {
            const res = await fetchWithTimeout(this.fetchImpl, src, { cache: 'no-store' }, 30000);
            buf = await readResponseLimited(res, MAX_PACKAGE_BYTES);
        } else {
            const file = /^file:\/\//i.test(src) ? require('node:url').fileURLToPath(src) : src;
            buf = await require('node:fs/promises').readFile(file);
        }
        if (buf.length > MAX_PACKAGE_BYTES) throw new Error('安装包太大');
        if (entry.size !== undefined && buf.length !== entry.size)
            throw new Error(`包大小不符：索引 ${entry.size}，实际 ${buf.length}`);
        const digest = sha256(buf);
        if (digest !== entry.sha256)
            throw new Error(`校验失败：sha256 期望 ${entry.sha256}，实际 ${digest}`);
        return buf;
    }

    async install(id, opts = {}) {
        return this.exclusive(async () => {
            const { entry, base: indexBase } = this.findEntry(id, opts.type);
            if (!satisfies(this.hostVersion, entry.hostRange))
                throw new Error(`不兼容当前宿主版本 ${this.hostVersion}（要求 ${entry.hostRange}）`);
            const buf = await this.downloadPackage(entry, indexBase);
            const type = entry.type;
            const base = type === 'theme' ? this.themesDir : this.pluginsDir;
            ensureDir(base);
            const stamp = `${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
            const tmpDir = path.join(base, `.tmp-${id}-${stamp}`);
            const finalDir = path.join(base, id);
            const backupDir = path.join(base, `.bak-${id}-${stamp}`);
            let backup = false;
            let installed = false;
            try {
                fs.mkdirSync(tmpDir, { recursive: true });
                extractTarGz(buf, tmpDir);
                const manifestRaw = readJson(path.join(tmpDir, 'manifest.json'));
                const checked = validateManifest(manifestRaw, type);
                if (!checked.ok) throw new Error('manifest 不合法: ' + checked.errors.join('; '));
                const m = checked.manifest;
                if (m.id !== entry.id) throw new Error(`manifest id (${m.id}) 与索引不一致`);
                if (m.version !== entry.version) throw new Error(`manifest 版本 (${m.version}) 与索引不一致`);
                if (!satisfies(this.hostVersion, m.hostRange))
                    throw new Error(`manifest 声明不兼容当前宿主版本 ${this.hostVersion}（要求 ${m.hostRange}）`);
                const allowed = new Set(entry.permissions || []);
                for (const p of m.permissions)
                    if (!allowed.has(p)) throw new Error(`manifest 申请了索引未列出的权限: ${p}`);
                if (m.format === 'liteloader') {
                    // LiteLoader 包原样保留上游 manifest.json，只检查 injects 入口都在包里。
                    for (const key of ['main', 'preload', 'renderer']) {
                        if (!m.injects || !m.injects[key]) continue;
                        const file = path.resolve(tmpDir, m.injects[key]);
                        if (!file.startsWith(path.resolve(tmpDir) + path.sep) || !fs.existsSync(file))
                            throw new Error(`injects.${key} 入口不存在: ${m.injects[key]}`);
                    }
                } else if (type === 'theme') {
                    // 提前编译一次，确保 CSS/资源可用，避免装上之后才在应用时失败。
                    compileThemeCss(tmpDir, m);
                } else {
                    for (const key of ['main', 'renderer']) {
                        if (!m[key]) continue;
                        const file = path.resolve(tmpDir, m[key]);
                        if (!file.startsWith(path.resolve(tmpDir) + path.sep) || !fs.existsSync(file))
                            throw new Error(`${key} 入口不存在: ${m[key]}`);
                    }
                }
                atomicWriteJson(path.join(tmpDir, '.store-meta.json'), {
                    id, type, version: entry.version, sha256: entry.sha256,
                    source: entry.download, installedAt: new Date().toISOString(), hostVersion: this.hostVersion,
                });
                if (fs.existsSync(finalDir)) {
                    fs.renameSync(finalDir, backupDir);
                    backup = true;
                }
                fs.renameSync(tmpDir, finalDir);
                installed = true;
                const state = this.readState();
                if (type === 'theme') {
                    if (!state.activeTheme) state.activeTheme = id;
                } else {
                    const prev = state.plugins[id];
                    state.plugins[id] = {
                        enabled: prev && prev.enabled === false ? false : true,
                        failures: 0, error: '', updatedAt: new Date().toISOString(),
                    };
                }
                this.writeState(state);
                if (backup) rmrf(backupDir);
                return { ok: true, id, type, version: entry.version };
            } catch (error) {
                rmrf(tmpDir);
                if (backup) {
                    // 已经换上新目录就删掉，再把旧版本换回来；没换上则直接还原备份。
                    if (installed) rmrf(finalDir);
                    try { fs.renameSync(backupDir, finalDir); } catch { /* 还原失败时保留备份目录 */ }
                } else if (installed) {
                    rmrf(finalDir);
                }
                throw error;
            }
        });
    }

    uninstall(id, type) {
        if (!ID_RE.test(id)) throw new Error('包 id 不合法');
        if (type && !TYPES.includes(type)) throw new Error('类型不合法');
        return this.exclusive(async () => {
            const types = type ? [type] : TYPES;
            let removed = false;
            for (const t of types) {
                const dir = this.dirFor(t, id);
                if (fs.existsSync(dir)) {
                    const trash = path.join(path.dirname(dir), `.trash-${id}-${Date.now()}`);
                    fs.renameSync(dir, trash);
                    rmrf(trash);
                    removed = true;
                }
            }
            const state = this.readState();
            if (state.activeTheme === id) state.activeTheme = '';
            if (state.plugins[id]) delete state.plugins[id];
            this.writeState(state);
            if (!removed) throw new Error('没有安装这个包: ' + id);
            return { ok: true, id };
        });
    }

    async applyTheme(id) {
        if (id) {
            const dir = this.dirFor('theme', id);
            if (!fs.existsSync(dir)) throw new Error('没有安装主题: ' + id);
        }
        return this.exclusive(async () => {
            const state = this.readState();
            state.activeTheme = id || '';
            this.writeState(state);
            return { ok: true, activeTheme: state.activeTheme };
        });
    }

    setPluginEnabled(id, enabled) {
        return this.exclusive(async () => {
            const dir = this.dirFor('plugin', id);
            if (!fs.existsSync(dir)) throw new Error('没有安装插件: ' + id);
            const state = this.readState();
            const old = state.plugins[id] || {};
            state.plugins[id] = { ...old, enabled: !!enabled, error: enabled ? '' : old.error || '', updatedAt: new Date().toISOString() };
            this.writeState(state);
            return { ok: true, id, enabled: !!enabled };
        });
    }

    markPluginFailure(id, error) {
        return this.exclusive(async () => {
            const state = this.readState();
            const old = state.plugins[id] || {};
            state.plugins[id] = {
                ...old,
                enabled: false,
                failures: (old.failures || 0) + 1,
                error: String(error && error.message || error).slice(0, 500),
                updatedAt: new Date().toISOString(),
            };
            this.writeState(state);
            return state.plugins[id];
        });
    }

    compileInstalledTheme() {
        const state = this.readState();
        if (!state.activeTheme) return { id: '', css: '' };
        const dir = this.dirFor('theme', state.activeTheme);
        const manifestRaw = readJson(path.join(dir, 'manifest.json'));
        const checked = manifestRaw ? validateManifest(manifestRaw, 'theme') : { ok: false, errors: ['manifest 丢失'] };
        if (!checked.ok) throw new Error('当前主题损坏: ' + checked.errors.join('; '));
        // LiteLoader 主题由兼容层直接注入 CSS/JS，不走商城的纯 CSS 编译。
        if (checked.manifest.format === 'liteloader') return { id: state.activeTheme, css: '' };
        return { id: state.activeTheme, css: compileThemeCss(dir, checked.manifest) };
    }

    listSnapshot() {
        const state = this.readState();
        const { index, source } = this.currentIndex();
        const installedThemes = this.scanInstalled('theme');
        const installedPlugins = this.scanInstalled('plugin');
        const installedMap = new Map();
        for (const item of [...installedThemes, ...installedPlugins])
            installedMap.set(item.type + ':' + item.id, item);
        const packages = index.packages.map(p => {
            const inst = installedMap.get(p.type + ':' + p.id);
            let hasUpdate = false;
            if (inst && !inst.broken) {
                try { hasUpdate = compareVersion(p.version, inst.version) > 0; } catch { hasUpdate = false; }
            }
            return {
                ...p,
                hostCompatible: satisfies(this.hostVersion, p.hostRange),
                installed: !!inst,
                format: (inst && inst.format) || p.format || '',
                installedVersion: inst && !inst.broken ? inst.version : '',
                hasUpdate,
                broken: !!(inst && inst.broken),
                brokenError: inst && inst.broken ? (inst.error || '') : '',
            };
        });
        // 已安装但索引里已经下架的包也列出来，让用户可以卸载。
        const indexed = new Set(index.packages.map(p => p.type + ':' + p.id));
        for (const item of [...installedThemes, ...installedPlugins]) {
            if (indexed.has(item.type + ':' + item.id)) continue;
            packages.push({
                id: item.id, type: item.type, name: item.name || item.id, version: item.version || '',
                author: item.author || '', description: item.description || '', tags: item.tags || [],
                permissions: item.permissions || [], hostRange: item.hostRange || '*',
                hostCompatible: item.broken ? false : !!item.compatible,
                installed: true, installedVersion: item.version || '', hasUpdate: false,
                format: item.format || '', broken: !!item.broken, brokenError: item.error || '', download: '', sha256: '', unlisted: true,
            });
        }
        return {
            hostVersion: this.hostVersion,
            indexSource: source,
            indexUpdatedAt: index.updatedAt || '',
            activeTheme: state.activeTheme || '',
            packages,
            installed: { themes: installedThemes.map(publicInstalled), plugins: installedPlugins.map(publicInstalled) },
            plugins: state.plugins,
        };
    }
}

function publicInstalled(item) {
    return {
        id: item.id, type: item.type, name: item.name || item.id, version: item.version || '',
        author: item.author || '', description: item.description || '',
        permissions: item.permissions || [], hostRange: item.hostRange || '*',
        format: item.format || '', slug: item.slug || '',
        compatible: !!item.compatible, broken: !!item.broken, error: item.error || '',
        installedAt: item.installedAt || '', sha256: item.sha256 || '',
    };
}

module.exports = {
    SCHEMA, TYPES, ALLOWED_PERMISSIONS,
    MAX_INDEX_BYTES, MAX_PACKAGE_BYTES, MAX_EXTRACTED_BYTES, MAX_FILES,
    isObject, sha256, parseVersion, compareVersion, satisfies,
    safeRelativePath, validateManifest, validateIndex, validateIndexEntry,
    createTarGz, extractTarGz, compileThemeCss, atomicWriteJson, readJson, rmrf,
    PackageStore,
};
