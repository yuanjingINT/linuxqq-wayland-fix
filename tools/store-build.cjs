#!/usr/bin/env node
// 把 store/src/<包目录> 打包成 store/packages/<id>-<version>.tar.gz，并重新生成 store/index.json。
//
// 用法：
//   node tools/store-build.cjs
//
// 打包结果是确定性的（同样的源文件得到同样的 sha256），索引里的 download 用相对路径，
// 默认由客户端按索引地址解析成 raw.githubusercontent.com/.../store/packages/...。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const core = require('../src/inject/store-core.cjs');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'store', 'src');
const outDir = path.join(root, 'store', 'packages');
const indexPath = path.join(root, 'store', 'index.json');

function walk(dir, base, out) {
    for (const name of fs.readdirSync(dir).sort()) {
        if (name === '.DS_Store' || name === 'source-meta.json') continue;
        const full = path.join(dir, name);
        const rel = path.relative(base, full).split(path.sep).join('/');
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full, base, out);
        else if (st.isFile()) out.push({ rel, full });
    }
    return out;
}

function main() {
    fs.mkdirSync(outDir, { recursive: true });
    const packages = [];
    const names = fs.readdirSync(srcDir).sort();
    for (const name of names) {
        const dir = path.join(srcDir, name);
        if (!fs.statSync(dir).isDirectory()) continue;
        const manifestFile = path.join(dir, 'manifest.json');
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        const checked = core.validateManifest(manifest);
        if (!checked.ok) throw new Error(`${name}: manifest 不合法: ${checked.errors.join('; ')}`);
        const m = checked.manifest;
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'source-meta.json'), 'utf8')) || {}; } catch { /* 可选 */ }
        if (m.type === 'theme' && m.format !== 'liteloader') {
            // 提前编译一遍 CSS，外链/坏资源在打包时就失败，别等用户点了安装才报错。
            core.compileThemeCss(dir, m);
        }
        const files = {};
        for (const f of walk(dir, dir, [])) files[f.rel] = fs.readFileSync(f.full);
        const buf = core.createTarGz(files);
        const filename = `${m.id}-${m.version}.tar.gz`;
        const outFile = path.join(outDir, filename);
        fs.writeFileSync(outFile, buf, { mode: 0o644 });
        packages.push({
            id: m.id,
            type: meta.type || m.type,
            name: meta.name || m.name,
            version: m.version,
            author: meta.author || m.author || '',
            description: meta.description || m.description || '',
            homepage: meta.homepage || m.homepage || '',
            source: meta.source || m.source || '',
            license: meta.license || m.license || '',
            format: m.format || '',
            category: meta.category || m.category || (m.format === 'liteloader' ? 'LiteLoader' : ''),
            tags: [...new Set([...(meta.tags || m.tags || []), ...(m.format === 'liteloader' ? ['LiteLoader'] : [])])],
            hostRange: m.hostRange,
            permissions: m.permissions,
            download: 'packages/' + filename,
            sha256: core.sha256(buf),
            size: buf.length,
        });
        console.log(`built ${filename} (${buf.length} bytes, ${core.sha256(buf).slice(0, 12)}…)`);
    }
    packages.sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
    const index = {
        schema: 1,
        updatedAt: new Date().toISOString(),
        packages,
    };
    const checked = core.validateIndex(index);
    if (!checked.ok) throw new Error('生成的索引不合法: ' + checked.errors.join('; '));
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
    console.log(`wrote ${path.relative(root, indexPath)} with ${packages.length} package(s)`);
}

main();
