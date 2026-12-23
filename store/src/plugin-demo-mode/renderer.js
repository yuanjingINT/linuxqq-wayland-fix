// 演示模式（移植自 qianxuu/LiteLoaderQQNT-Plugin-Demo-Mode v2.2.3，MIT）
// 改动：去掉 LiteLoader 的 preload/main IPC 与设置页，直接使用默认模糊区域 + 侧边栏按钮切换。
var BLUR_PX = 10;
var BLUR_SELECTORS = [
    '.group-user__avatar',
    '.group-member-title > span',
    '.group-user__name',
    '.group-notice > .content',
    '.group-box__container .group-user__label > :is(.level, .title)',
    '.message-container__avatar, .avatar-row > .avatar-white-border',
    '.chat-header__contact-name > .text-ellipsis > span',
    '.ck-content > p',
    '.chat-header__contact-name > .text-ellipsis + span',
    '.user-name > .text-ellipsis, .text-element--at, .reply-title > .reply-info > .text-ellipsis, .av-call-info > .name-text',
    '.babble',
    '.message-container .group-member-label > :is(.level, .title)',
    '.gray-tip-content',
    ':is(.item__avatar, .list-item__avatar) > :is(.avatar, .recent-contact-item__phone)',
    '.summary-bubble > :is(div, i)',
    '.summary-main.text-ellipsis',
    ':is(.item__title, .list-item__title) > .secondary-info.text-ellipsis',
    ':is(.recent-contact-item, .list-item__container) > :is(.item__content, .list-item__content) > :is(.item__info, .list-item__info) > :is(.item__title, .list-item__title) > .main-info.text-ellipsis > :is(.text-ellipsis, .member-count)',
    '.user-avatar'
];
var demoOn = false;
var style = api.addStyle(BLUR_SELECTORS.join(',') + '{filter:blur(' + BLUR_PX + 'px)!important}');
style.disabled = true;

var BTN_ID = 'qqsd-demo-btn';
function applyDemo() {
    style.disabled = !demoOn;
    var btn = document.getElementById(BTN_ID);
    if (btn) btn.style.color = demoOn ? 'var(--brand_standard)' : 'var(--icon_primary)';
}
var menuTimer = setInterval(function () {
    if (!document.body) return;
    if (document.getElementById(BTN_ID)) { applyDemo(); return; }
    var menu = document.querySelector('.func-menu.sidebar__menu');
    if (!menu) return;
    var btn = document.createElement('div');
    btn.id = BTN_ID;
    btn.title = '演示模式（模糊聊天里的敏感信息）';
    btn.style.cssText = 'app-region:no-drag;display:flex;justify-content:center;margin-bottom:6px;cursor:pointer;color:var(--icon_primary);';
    btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" height="18" viewBox="0 0 24 24" width="18" fill="currentColor"><path d="M12 6c3.79 0 7.17 2.13 8.82 5.5C19.17 14.87 15.79 17 12 17s-7.17-2.13-8.82-5.5C4.83 8.13 8.21 6 12 6m0-2C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 5a2.5 2.5 0 0 1 0 5 2.5 2.5 0 0 1 0-5zm0-2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z"/></svg>';
    btn.addEventListener('click', function () { demoOn = !demoOn; applyDemo(); });
    menu.insertBefore(btn, menu.firstChild);
    applyDemo();
}, 1000);

api.registerCleanup(function () {
    clearInterval(menuTimer);
    try { style.remove(); } catch (e) { /* ignore */ }
    var btn = document.getElementById(BTN_ID);
    if (btn) btn.remove();
});
api.log('演示模式已加载，点击侧边栏眼睛按钮切换');
