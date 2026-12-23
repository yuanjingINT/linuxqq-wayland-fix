// 渲染层后备：主进程拦截生效时这里通常不会触发；发现更新弹窗就点关闭。
var killTimer = setInterval(function () {
    try {
        var buttons = document.querySelectorAll('.update-dialog .q-dialog-footer button');
        for (var i = 0; i < buttons.length; i++) {
            var btn = buttons[i];
            if ((btn.textContent || '').trim() === '立即更新') {
                var close = document.querySelector('.update-dialog .q-dialog-header i');
                if (close) close.click();
                api.log('发现更新弹窗，已关闭');
                break;
            }
        }
    } catch (e) { /* ignore */ }
}, 1000);
api.registerCleanup(function () { clearInterval(killTimer); });
