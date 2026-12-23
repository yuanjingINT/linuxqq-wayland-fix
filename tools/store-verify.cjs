#!/usr/bin/env node
// 校验索引里的每个包：download 地址是否可读、大小/sha256 是否匹配、manifest 是否合法、主题 CSS 是否可编译。
//
//   node tools/store-verify.cjs [store/index.json | https://.../index.json]
//
// 输出每条 entry 的对应关系，任何一条失败退出码非 0。
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const core = require('../src/inject/store-core.cjs');

function resolve(base, rel) {
    if (/^https?:\/\//i.test(rel)) return rel;
    if (/^https?:\/\//i.test(base)) return new URL(rel, base).href;
    if (/^file:\/\//i.test(base)) return path.resolve(path.dirname(require('node:url').fileURLToPath(base)), rel);
    return path.resolve(path.dirname(base), rel);
}

async function readBuf(src, maxBytes) {
    if (/^https?:\/\//i.test(src)) {
        const res = await fetch(src, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) throw new Error('超过大小限制');
        return buf;
    }
    const file = /^file:\/\//i.test(src) ? require('node:url').fileURLToPath(src) : src;
    return fsp.readFile(file);
}

async function main() {
    const target = process.argv[2] || path.resolve(__dirname, '..', 'store', 'index.json');
    let buf;
    if (/^https?:\/\//i.test(target)) {
        const res = await fetch(target, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error('索引 HTTP ' + res.status);
        buf = Buffer.from(await res.arrayBuffer());
    } else {
        buf = await fsp.readFile(target);
    }
    const checkedIndex = core.validateIndex(JSON.parse(buf.toString('utf8')));
    if (!checkedIndex.ok) throw new Error('索引不合法: ' + checkedIndex.errors.join('; '));
    const index = checkedIndex.index;
    let ok = 0;
    const failures = [];
    const seenTypes = { theme: 0, plugin: 0 };
    for (const entry of index.packages) {
        const src = resolve(target, entry.download);
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qqstore-verify-'));
        try {
            const pkg = await readBuf(src, core.MAX_PACKAGE_BYTES);
            if (entry.size !== undefined && pkg.length !== entry.size)
                throw new Error(`大小不符: 索引 ${entry.size} 实际 ${pkg.length}`);
            const digest = core.sha256(pkg);
            if (digest !== entry.sha256) throw new Error(`sha256 不符: 期望 ${entry.sha256} 实际 ${digest}`);
            core.extractTarGz(pkg, tmp);
            const manifestRaw = JSON.parse(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
            const m = core.validateManifest(manifestRaw, entry.type);
            if (!m.ok) throw new Error('manifest 不合法: ' + m.errors.join('; '));
            if (m.manifest.id !== entry.id || m.manifest.version !== entry.version)
                throw new Error(`manifest id/version 与索引不一致: ${m.manifest.id}@${m.manifest.version}`);
            if (m.manifest.format === 'liteloader') {
                for (const key of ['main', 'preload', 'renderer']) {
                    const rel = m.manifest.injects && m.manifest.injects[key];
                    if (rel && !fs.existsSync(path.join(tmp, rel))) throw new Error(`injects.${key} 不存在: ${rel}`);
                }
            } else if (entry.type === 'theme') core.compileThemeCss(tmp, m.manifest);
            else {
                for (const key of ['main', 'renderer']) {
                    if (m.manifest[key] && !fs.existsSync(path.join(tmp, m.manifest[key])))
                        throw new Error(`${key} 入口不存在: ${m.manifest[key]}`);
                }
            }
            ok++;
            seenTypes[entry.type]++;
            console.log(`OK   ${entry.type.padEnd(6)} ${entry.id}@${entry.version}  ${src}  sha256=${digest.slice(0, 12)}…  license=${entry.license || '-'}`);
        } catch (error) {
            failures.push(`${entry.id}: ${error.message}`);
            console.log(`FAIL ${entry.type.padEnd(6)} ${entry.id}@${entry.version}  ${src}  ${error.message}`);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
    console.log(`\n总计 ${index.packages.length} 条：主题 ${seenTypes.theme}，插件 ${seenTypes.plugin}；通过 ${ok}，失败 ${failures.length}`);
    if (failures.length) {
        for (const f of failures) console.error('  ' + f);
        process.exit(1);
    }
}

main().catch(error => { console.error(error && error.message || error); process.exit(1); });
