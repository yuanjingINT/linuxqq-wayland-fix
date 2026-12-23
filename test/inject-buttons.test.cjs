'use strict';

// 注入按钮与主题样式的护栏：
// 琉璃主题（ll-liuli-dsh-theme）的 layout.css 会隐藏没有原生结构的工具栏项：
//   .bar-icon:not(:has(.icon-item[aria-label]:not([aria-label=""]))) { display: none !important; }
// 插件的麦克风按钮必须保留 .icon-item + aria-label，否则在皮肤主题里会消失。
// 这类问题不靠口头提醒，直接在这里失败。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('pttsend 麦克风按钮保留 QQ/琉璃主题需要的 .icon-item + aria-label 结构', () => {
    const src = fs.readFileSync(path.join(root, 'src/inject/pttsend-renderer.js'), 'utf8');
    assert.match(src, /btn\.className\s*=\s*['"][^'"]*\bicon-item\b[^'"]*['"]/,
        '麦克风按钮必须带 icon-item 类，否则琉璃等主题的 .bar-icon:not(:has(.icon-item[aria-label])) 会隐藏它');
    assert.match(src, /setAttribute\(['"]aria-label['"],\s*['"]发送语音['"]\)/,
        '麦克风按钮必须带 aria-label');
    assert.match(src, /liuliLabel\s*=\s*['"]发送语音['"]/, '应写 data-liuli-label 让主题能画出按钮文字');
});

test('琉璃主题的隐藏规则仍然存在时，注入侧的防护不能被删掉（回归提醒）', () => {
    const themeCss = path.join(root, 'store/src/ll-liuli-dsh-theme/assets/layout.css');
    if (!fs.existsSync(themeCss)) return; // 主题源码不在时跳过
    const css = fs.readFileSync(themeCss, 'utf8');
    if (!css.includes('.bar-icon:not(:has(.icon-item[aria-label]')) return;
    const ptt = fs.readFileSync(path.join(root, 'src/inject/pttsend-renderer.js'), 'utf8');
    assert.ok(ptt.includes('icon-item') && ptt.includes('aria-label'),
        '主题仍按 .icon-item[aria-label] 识别工具栏项，pttsend 注入必须保持该结构');
});

test('闪传/移出拉黑菜单项克隆原生菜单项，商城导航项克隆原生导航项（自身带主题样式）', () => {
    const files = {
        flash: fs.readFileSync(path.join(root, 'src/inject/flashcard-renderer.js'), 'utf8'),
        kick: fs.readFileSync(path.join(root, 'src/inject/kickblock-renderer.js'), 'utf8'),
        store: fs.readFileSync(path.join(root, 'src/inject/store-renderer.js'), 'utf8'),
    };
    assert.match(files.flash, /tpl\.cloneNode\(true\)/);
    assert.match(files.kick, /kickItem\.cloneNode\(true\)/);
    assert.match(files.store, /anchor\.cloneNode\(true\)/);
});
