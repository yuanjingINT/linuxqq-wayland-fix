// LiteLoader 兼容层的第二个 preload：加载所有启用插件的 preload 脚本，再把渲染层引导模块
// 送进页面主世界。自定义模块加载器改自 LiteLoaderQQNT（MIT）的 src/preload/module.js：
// 沙盒预加载只能 require('electron')，本地 JS 通过 local:// 同步 XHR 读进来用 new Function 执行。
'use strict';

const { contextBridge } = require('electron');
const LiteLoader = globalThis.LiteLoader || { plugins: {} };

class File {
    static request(path, method) {
        const xhr = new XMLHttpRequest();
        xhr.open(method, `local:///${path}`, false);
        xhr.send();
        return xhr.status === 200 && xhr.responseText;
    }
    static read(path) { return File.request(path, 'GET'); }
    static exists(path) { return !!File.request(path, 'HEAD'); }
}

class Path {
    static isWindows(p) { return /^[a-zA-Z]:[\\/]/.test(p); }
    static isUnix(p) { return String(p).startsWith('/'); }
    static isAbsolute(p) { return Path.isUnix(p) || Path.isWindows(p); }
    static getDrive(p) { return Path.isWindows(p) ? `${p.slice(0, 2)}/` : Path.isUnix(p) ? '/' : ''; }
    static normalize(p) {
        const drive = Path.getDrive(p);
        const parts = String(p).slice(drive.length).split(/[\\/]/);
        const stack = [];
        for (const part of parts) if (part && part !== '.') part === '..' ? stack.pop() : stack.push(part);
        return `${drive}${stack.join('/')}` || '.';
    }
    static dirname(p) {
        const parts = Path.normalize(p).split('/').slice(0, -1);
        return parts.length ? parts.join('/') : '.';
    }
    static extname(p) { return (String(p).match(/\.[^/.]+$/) || [''])[0]; }
}

class Module {
    static cache = {};
    constructor(parent) {
        this.id = null;
        this.exports = {};
        this.parent = parent;
    }
    require(id) {
        try {
            this.id = id;
            return (this.exports = module.require(id));
        } catch (error) {
            this.id = this.#resolve(id, Path.dirname(this.parent && this.parent.id || '.'));
            if (!Module.cache[this.id]) {
                Module.cache[this.id] = new Module(this);
                Module.cache[this.id].#load(this.id);
            }
            return Module.cache[this.id].exports;
        }
    }
    #resolve(id, base) {
        const resolved = Path.normalize(Path.isAbsolute(id) ? id : `${base}/${id}`);
        for (const ext of ['', '.js', '.json']) if (File.exists(resolved + ext)) return resolved + ext;
        throw new Error(`Module not found: ${id} (from ${base})`);
    }
    #load(file) {
        const context = {
            module: this, require: this.require.bind(this), exports: this.exports,
            global, process, Buffer, setImmediate, clearImmediate,
            __filename: file, __dirname: Path.dirname(file),
            LiteLoader,
        };
        switch (Path.extname(file)) {
            case '.js':
                return new Function(...Object.keys(context), File.read(file))(...Object.values(context));
            case '.json':
                return (this.exports = JSON.parse(File.read(file)));
            default:
                throw new Error(`Unsupported module extension: ${file}`);
        }
    }
}

for (const plugin of Object.values(LiteLoader.plugins || {})) {
    if (plugin.disabled || plugin.incompatible) continue;
    const preload = plugin.path && plugin.path.injects && plugin.path.injects.preload;
    if (!preload) continue;
    try {
        new Module(null).require(preload);
        console.log('[qqll][preload] loaded', plugin.manifest && plugin.manifest.slug);
    } catch (error) {
        console.error('[qqll][preload] failed', plugin.manifest && plugin.manifest.slug, error);
    }
}

// 让页面主世界加载渲染层引导模块（ESM 需要走 import，不能 new Function）。
const boot = LiteLoader.__compat && LiteLoader.__compat.rendererBootstrapUrl;
if (boot) {
    try {
        contextBridge.executeInMainWorld({
            func: url => {
                import(url).catch(error => console.error('[qqll] renderer bootstrap failed:', error));
                return true;
            },
            args: [boot],
        });
    } catch (error) {
        console.error('[qqll] executeInMainWorld failed:', error);
    }
}
