// 渲染层入口：api 由商城注入，页面卸载/禁用时执行 cleanup。
var badge = document.createElement('div');
badge.textContent = '商城示例插件已启用';
badge.style.cssText = [
    'position:fixed', 'right:12px', 'bottom:12px', 'z-index:2147483000',
    'padding:6px 10px', 'border-radius:8px', 'font-size:12px',
    'background:rgba(0,153,255,.88)', 'color:#fff', 'pointer-events:none',
    'box-shadow:0 2px 8px rgba(0,0,0,.25)',
].join(';');
document.body.appendChild(badge);
api.registerCleanup(function () {
    try { badge.remove(); } catch (e) { /* ignore */ }
});
api.log('渲染层入口已加载');
