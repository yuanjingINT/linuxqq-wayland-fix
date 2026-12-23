'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const core = require('../src/inject/store-core.cjs');

function tmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'qqstore-test-'));
}

function makePackage(files) {
    return core.createTarGz(files);
}

function writePackage(dir, id, version, files) {
    const buf = makePackage(files);
    const name = `${id}-${version}.tar.gz`;
    fs.mkdirSync(path.join(dir, 'packages'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages', name), buf);
    return { buf, download: 'packages/' + name, name };
}

function writeIndex(dir, packages) {
    const index = { schema: 1, updatedAt: new Date().toISOString(), packages };
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 2));
    return path.join(dir, 'index.json');
}

function themeFiles(id, version, css) {
    return {
        'manifest.json': JSON.stringify({
            schema: 1, id, type: 'theme', name: '测试主题', version,
            hostRange: '>=0.2.0 <1.0.0', permissions: ['theme:css'], css: 'style.css',
        }),
        'style.css': css || '::-webkit-scrollbar{width:8px}',
        'assets/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    };
}

function pluginFiles(id, version) {
    return {
        'manifest.json': JSON.stringify({
            schema: 1, id, type: 'plugin', name: '测试插件', version,
            hostRange: '>=0.2.0 <1.0.0',
            permissions: ['plugin:main', 'plugin:renderer'],
            main: 'main.cjs', renderer: 'renderer.js',
        }),
        'main.cjs': 'exports.install = () => {};\n',
        'renderer.js': 'api.log("hi");\n',
    };
}

function entryFor(id, type, version, pkg, extra) {
    return {
        id, type, name: '测试包', version, author: 'tester', description: 'desc',
        hostRange: '>=0.2.0 <1.0.0',
        permissions: type === 'theme' ? ['theme:css'] : ['plugin:main', 'plugin:renderer'],
        download: pkg.download,
        sha256: core.sha256(pkg.buf),
        size: pkg.buf.length,
        ...extra,
    };
}

test('semver 范围判断', () => {
    assert.equal(core.satisfies('0.2.43', '>=0.2.0 <1.0.0'), true);
    assert.equal(core.satisfies('1.0.0', '>=0.2.0 <1.0.0'), false);
    assert.equal(core.satisfies('0.2.3', '^0.2.0'), true);
    assert.equal(core.satisfies('0.3.0', '^0.2.0'), false);
    assert.equal(core.satisfies('1.2.9', '~1.2.0'), true);
    assert.equal(core.satisfies('1.3.0', '~1.2.0'), false);
    assert.equal(core.satisfies('0.2.43-13-g043d23e', '>=0.2.43'), false);
    assert.equal(core.satisfies('0.2.43-13-g043d23e', '>=0.2.40'), true);
    assert.equal(core.satisfies('9.9.9', '*'), true);
    assert.equal(core.satisfies('1.0.0', '1.0.0 || >=2.0.0'), true);
    assert.equal(core.satisfies('1.5.0', '1.0.0 || >=2.0.0'), false);
    assert.equal(core.satisfies('bad', '*'), false);
});

test('路径与 manifest 校验', () => {
    assert.equal(core.safeRelativePath('a/b.css'), 'a/b.css');
    for (const bad of ['../x', '/x', 'a/../b', 'a\\b', 'a//b', '', '.', 'a/./b'])
        assert.equal(core.safeRelativePath(bad), null, bad);

    const ok = core.validateManifest({
        id: 'my-theme', type: 'theme', name: 'T', version: '1.0.0',
        permissions: ['theme:css'], css: 'style.css',
    });
    assert.equal(ok.ok, true);

    const noPerm = core.validateManifest({
        id: 'my-plugin', type: 'plugin', name: 'P', version: '1.0.0',
        permissions: [], main: 'main.cjs',
    });
    assert.equal(noPerm.ok, false);

    const unknown = core.validateManifest({
        id: 'my-plugin', type: 'plugin', name: 'P', version: '1.0.0',
        permissions: ['plugin:renderer', 'root:everything'], renderer: 'r.js',
    });
    assert.equal(unknown.ok, false);

    const badEntry = core.validateIndexEntry({
        id: 'Bad ID', type: 'theme', name: 'x', version: '1.0.0',
        download: 'a', sha256: 'nope',
    });
    assert.equal(badEntry.ok, false);
});

test('tar.gz 安全解包：正常包与恶意包', () => {
    const dir = tmpDir();
    const buf = makePackage({ 'a.txt': 'hello', 'sub/b.txt': 'world' });
    const files = core.extractTarGz(buf, dir);
    assert.deepEqual(files.sort(), ['a.txt', 'sub/b.txt']);
    assert.equal(fs.readFileSync(path.join(dir, 'sub/b.txt'), 'utf8'), 'world');

    const badDir = tmpDir();
    assert.throws(() => core.extractTarGz(makePackage({ '../evil.txt': 'x' }), badDir), /路径不合法|越界/);
    assert.equal(fs.existsSync(path.join(badDir, '..', 'evil.txt')), false);

    // 手工造一个 symlink 条目
    const header = Buffer.alloc(512);
    header.write('link', 0, 'ascii');
    header.write('0000777\0', 100, 'ascii');
    header.write('00000000000\0', 124, 'ascii');
    header[156] = '2'.charCodeAt(0);
    header.write('ustar\0', 257, 'ascii');
    const symlinkTar = zlib.gzipSync(Buffer.concat([header, Buffer.alloc(1024)]));
    assert.throws(() => core.extractTarGz(symlinkTar, tmpDir()), /不支持的 tar 条目类型/);

    assert.throws(() => core.extractTarGz(Buffer.from('not gzip'), tmpDir()), /不是合法的 tar\.gz/);
});

test('主题 CSS：本地图片转 data URL，拒绝外链与 @import', () => {
    const dir = tmpDir();
    for (const [name, content] of Object.entries(themeFiles('css-test', '1.0.0', '')))
        if (name !== 'manifest.json') {
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            fs.writeFileSync(path.join(dir, name), content);
        }
    const manifest = JSON.parse(themeFiles('css-test', '1.0.0')['manifest.json']);
    fs.writeFileSync(path.join(dir, 'style.css'), 'body{background:url("assets/dot.svg")}');
    const css = core.compileThemeCss(dir, manifest);
    assert.match(css, /data:image\/svg\+xml;base64,/);
    fs.writeFileSync(path.join(dir, 'style.css'), '@import "x.css";');
    assert.throws(() => core.compileThemeCss(dir, manifest), /@import/);
    fs.writeFileSync(path.join(dir, 'style.css'), 'body{background:url(https://example.com/a.png)}');
    assert.throws(() => core.compileThemeCss(dir, manifest), /外链/);
    fs.writeFileSync(path.join(dir, 'style.css'), 'body{background:url(../secret.png)}');
    assert.throws(() => core.compileThemeCss(dir, manifest), /路径不合法/);
    // QQ 自己的本地资源占位符原样保留（Telegram 主题用到）
    fs.writeFileSync(path.join(dir, 'style.css'), 'body{background:url("local:///")}');
    assert.match(core.compileThemeCss(dir, manifest), /local:\/\/\//);
});

test('PackageStore：安装、应用、更新、卸载主题全链路', async () => {
    const root = tmpDir();
    const indexDir = path.join(root, 'index');
    fs.mkdirSync(indexDir, { recursive: true });
    const pkg = writePackage(indexDir, 'theme-a', '1.0.0', themeFiles('theme-a', '1.0.0'));
    const indexFile = writeIndex(indexDir, [entryFor('theme-a', 'theme', '1.0.0', pkg)]);
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43', indexUrl: indexFile,
    });
    await store.refreshIndex();
    let snap = store.listSnapshot();
    assert.equal(snap.packages.length, 1);
    assert.equal(snap.packages[0].installed, false);
    assert.equal(snap.packages[0].hostCompatible, true);

    await store.install('theme-a');
    snap = store.listSnapshot();
    assert.equal(snap.activeTheme, 'theme-a');
    assert.equal(snap.packages[0].installed, true);
    assert.equal(fs.existsSync(path.join(root, 'data/themes/theme-a/style.css')), true);
    const theme = await store.compileInstalledTheme();
    assert.equal(theme.id, 'theme-a');
    assert.match(theme.css, /webkit-scrollbar/);

    await store.applyTheme('');
    assert.equal(store.listSnapshot().activeTheme, '');
    await store.applyTheme('theme-a');
    assert.equal(store.listSnapshot().activeTheme, 'theme-a');

    // 更新到 1.1.0
    const pkg2 = writePackage(indexDir, 'theme-a', '1.1.0', themeFiles('theme-a', '1.1.0', 'body{color:red}'));
    writeIndex(indexDir, [entryFor('theme-a', 'theme', '1.1.0', pkg2)]);
    await store.refreshIndex();
    snap = store.listSnapshot();
    assert.equal(snap.packages[0].hasUpdate, true);
    await store.install('theme-a');
    assert.match((await store.compileInstalledTheme()).css, /color:red/);
    assert.equal(store.listSnapshot().activeTheme, 'theme-a');

    await store.uninstall('theme-a', 'theme');
    snap = store.listSnapshot();
    assert.equal(fs.existsSync(path.join(root, 'data/themes/theme-a')), false);
    assert.equal(snap.activeTheme, '');
    assert.deepEqual(snap.installed.themes, []);
});

test('PackageStore：插件安装、启停、失败自动禁用', async () => {
    const root = tmpDir();
    const indexDir = path.join(root, 'index');
    fs.mkdirSync(indexDir, { recursive: true });
    const pkg = writePackage(indexDir, 'plugin-a', '1.0.0', pluginFiles('plugin-a', '1.0.0'));
    const indexFile = writeIndex(indexDir, [entryFor('plugin-a', 'plugin', '1.0.0', pkg)]);
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43', indexUrl: indexFile,
    });
    await store.refreshIndex();
    await store.install('plugin-a');
    assert.equal(store.listSnapshot().plugins['plugin-a'].enabled, true);
    await store.setPluginEnabled('plugin-a', false);
    assert.equal(store.listSnapshot().plugins['plugin-a'].enabled, false);
    await store.setPluginEnabled('plugin-a', true);
    assert.equal(store.listSnapshot().plugins['plugin-a'].enabled, true);
    const state = await store.markPluginFailure('plugin-a', new Error('boom'));
    assert.equal(state.enabled, false);
    assert.equal(state.failures, 1);
    assert.match(state.error, /boom/);
    assert.equal(store.listSnapshot().plugins['plugin-a'].enabled, false);
});

test('安装拒绝：哈希不符、版本不兼容、结构破损，且不留半截文件', async () => {
    const root = tmpDir();
    const indexDir = path.join(root, 'index');
    fs.mkdirSync(indexDir, { recursive: true });
    const pkg = writePackage(indexDir, 'bad-hash', '1.0.0', themeFiles('bad-hash', '1.0.0'));
    const good = writePackage(indexDir, 'incompat', '1.0.0', themeFiles('incompat', '1.0.0'));
    const broken = writePackage(indexDir, 'broken', '1.0.0', { 'style.css': 'body{}' });
    const indexFile = writeIndex(indexDir, [
        entryFor('bad-hash', 'theme', '1.0.0', pkg, { sha256: '0'.repeat(64) }),
        entryFor('incompat', 'theme', '1.0.0', good, { hostRange: '>=9.0.0' }),
        entryFor('broken', 'theme', '1.0.0', broken),
    ]);
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43', indexUrl: indexFile,
    });
    await store.refreshIndex();
    await assert.rejects(store.install('bad-hash'), /校验失败/);
    await assert.rejects(store.install('incompat'), /不兼容/);
    await assert.rejects(store.install('broken'), /manifest/);
    const themesDir = path.join(root, 'data/themes');
    const leftover = fs.existsSync(themesDir) ? fs.readdirSync(themesDir) : [];
    assert.deepEqual(leftover, []);
    assert.equal(store.listSnapshot().activeTheme, '');
});

test('更新失败时回滚到旧版本', async () => {
    const root = tmpDir();
    const indexDir = path.join(root, 'index');
    fs.mkdirSync(indexDir, { recursive: true });
    const v1 = writePackage(indexDir, 'theme-r', '1.0.0', themeFiles('theme-r', '1.0.0', 'body{color:green}'));
    const indexFile = writeIndex(indexDir, [entryFor('theme-r', 'theme', '1.0.0', v1)]);
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43', indexUrl: indexFile,
    });
    await store.refreshIndex();
    await store.install('theme-r');

    const v2 = writePackage(indexDir, 'theme-r', '1.1.0', themeFiles('theme-r', '1.1.0', 'body{color:blue}'));
    writeIndex(indexDir, [entryFor('theme-r', 'theme', '1.1.0', v2, { sha256: 'f'.repeat(64) })]);
    await store.refreshIndex();
    await assert.rejects(store.install('theme-r'), /校验失败/);
    assert.equal(store.listSnapshot().activeTheme, 'theme-r');
    assert.match((await store.compileInstalledTheme()).css, /color:green/);
    assert.equal(store.listSnapshot().installed.themes[0].version, '1.0.0');
});

test('索引不可达/损坏时退回随包索引，不影响运行', async () => {
    const root = tmpDir();
    const bundled = path.join(root, 'bundled.json');
    fs.writeFileSync(bundled, JSON.stringify({
        schema: 1,
        packages: [{
            id: 'offline-theme', type: 'theme', name: '离线主题', version: '1.0.0',
            download: 'x.tar.gz', sha256: 'a'.repeat(64), permissions: ['theme:css'],
        }],
    }));
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43',
        bundledIndexPath: bundled,
        indexUrl: path.join(root, 'does-not-exist.json'),
    });
    await assert.rejects(store.refreshIndex());
    const snap = store.listSnapshot();
    assert.equal(snap.indexSource, 'bundled');
    assert.equal(snap.packages.length, 1);
    assert.equal(snap.packages[0].id, 'offline-theme');
});

test('LiteLoader manifest：归一化字段、权限与安装（原始 manifest.json 不改）', async () => {
    const raw = {
        manifest_version: 4, type: 'extension', name: 'LL 测试插件', slug: 'MyPlugin',
        description: 'd', version: '1.2.3', authors: [{ name: '作者', link: 'https://example.com' }],
        platform: ['win32', 'linux', 'darwin'],
        injects: { main: './src/main.js', preload: './src/preload.js', renderer: './src/renderer.js' },
    };
    const checked = core.validateManifest(raw, 'plugin');
    assert.equal(checked.ok, true, checked.errors.join('; '));
    assert.equal(checked.manifest.id, 'll-myplugin');
    assert.equal(checked.manifest.format, 'liteloader');
    assert.equal(checked.manifest.slug, 'MyPlugin');
    assert.deepEqual(checked.manifest.permissions, ['plugin:main', 'plugin:preload', 'plugin:renderer']);
    assert.equal(checked.manifest.hostRange, '>=0.2.0 <1.0.0');

    const themeChecked = core.validateManifest({ ...raw, type: 'theme', slug: 'MyTheme', injects: { renderer: './r.js' } }, 'theme');
    assert.equal(themeChecked.ok, true);
    assert.equal(themeChecked.manifest.type, 'theme');
    assert.deepEqual(themeChecked.manifest.permissions, ['plugin:renderer']);

    const root = tmpDir();
    const indexDir = path.join(root, 'index');
    fs.mkdirSync(indexDir, { recursive: true });
    const files = {
        'manifest.json': JSON.stringify(raw),
        'src/main.js': 'exports.onLoad = () => {};\n',
        'src/preload.js': 'module.exports = {};\n',
        'src/renderer.js': 'export default {};\n',
    };
    const pkg = writePackage(indexDir, 'll-myplugin', '1.2.3', files);
    const indexFile = writeIndex(indexDir, [{
        id: 'll-myplugin', type: 'plugin', name: 'LL 测试插件', version: '1.2.3',
        permissions: ['plugin:main', 'plugin:preload', 'plugin:renderer'],
        hostRange: '>=0.2.0 <1.0.0', format: 'liteloader',
        download: pkg.download, sha256: core.sha256(pkg.buf), size: pkg.buf.length,
    }]);
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43', indexUrl: indexFile,
    });
    await store.refreshIndex();
    await store.install('ll-myplugin', { type: 'plugin' });
    const installed = store.scanInstalled('plugin');
    assert.equal(installed.length, 1);
    assert.equal(installed[0].format, 'liteloader');
    assert.equal(installed[0].slug, 'MyPlugin');
    // 磁盘上的 LiteLoader manifest 原样保留，没有被改写成商城格式
    const onDisk = JSON.parse(fs.readFileSync(path.join(root, 'data/plugins/ll-myplugin/manifest.json'), 'utf8'));
    assert.equal(onDisk.manifest_version, 4);
    assert.equal(onDisk.slug, 'MyPlugin');
});

test('远程索引 404 回退到随包索引后，相对 download 仍按随包索引解析（回归）', async () => {
    // 复现线上 404：indexUrl 指向不存在的远程 main 分支，实际用的是随包索引；
    // download 是相对路径，必须相对 bundledIndexPath 解析，而不是 indexUrl。
    const root = tmpDir();
    const bundledDir = path.join(root, 'bundled');
    fs.mkdirSync(bundledDir, { recursive: true });
    const pkg = writePackage(bundledDir, 'local-theme', '1.0.0', themeFiles('local-theme', '1.0.0'));
    const bundledIndex = writeIndex(bundledDir, [entryFor('local-theme', 'theme', '1.0.0', pkg)]);
    let fetchCalls = 0;
    const store = new core.PackageStore({
        dataDir: path.join(root, 'data'), hostVersion: '0.2.43',
        indexUrl: 'https://example.invalid/qqnt/main/store/index.json',
        bundledIndexPath: bundledIndex,
        fetchImpl: async () => { fetchCalls++; return { ok: false, status: 404 }; },
    });
    // 模拟离线状态下，refresh 失败但 currentIndex 退回 bundled
    const r = await store.refreshIndex().catch(e => e);
    assert.ok(r instanceof Error);
    assert.equal(fetchCalls, 1);
    const snap = store.listSnapshot();
    assert.equal(snap.indexSource, 'bundled');
    await store.install('local-theme');
    assert.equal(store.listSnapshot().activeTheme, 'local-theme');
    assert.match(store.compileInstalledTheme().css, /webkit-scrollbar/);
});
