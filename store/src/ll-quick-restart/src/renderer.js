const BUTTON_ID = "quick-restart-button";

const ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
    <polyline points="21 3 21 9 15 9"/>
</svg>`;

const STYLE = `
#${BUTTON_ID} { display: flex; justify-content: center; padding: 4px 0; }
#${BUTTON_ID}, #${BUTTON_ID} * { -webkit-app-region: no-drag; }
#${BUTTON_ID} .quick-restart-btn { width: 100%; height: 34px; display: flex; align-items: center; justify-content: center;
    border-radius: 8px; cursor: pointer; color: #e5484d; background: rgba(229, 72, 77, .12);
    transition: background .15s ease, color .15s ease; }
#${BUTTON_ID} .quick-restart-btn:hover { color: #ff5c5c; background: rgba(229, 72, 77, .24); }
#${BUTTON_ID} .quick-restart-btn:active { background: rgba(229, 72, 77, .34); }
#${BUTTON_ID} svg { display: block; }

.quick-restart-mask { position: fixed; inset: 0; z-index: 100000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .4); }
.quick-restart-dialog { width: 280px; padding: 20px 20px 16px; border-radius: 12px; box-shadow: 0 12px 32px rgba(0, 0, 0, .3);
    background: var(--bg_bottom_standard, var(--bg_top_light, #ffffff)); color: var(--text_primary, #1a1a1a); }
.quick-restart-title { font-size: 16px; font-weight: 600; }
.quick-restart-text { margin-top: 8px; font-size: 13px; color: var(--text_secondary, #808080); }
.quick-restart-actions { margin-top: 18px; display: flex; gap: 10px; justify-content: flex-end; }
.quick-restart-dialog-btn { min-width: 68px; height: 30px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px;
    background: var(--fill_light_primary, rgba(0, 0, 0, .06)); color: var(--text_primary, #1a1a1a); }
.quick-restart-dialog-btn:hover { background: var(--fill_standard_primary, rgba(0, 0, 0, .12)); }
.quick-restart-dialog-btn--yes { background: #e5484d; color: #ffffff; }
.quick-restart-dialog-btn--yes:hover { background: #f05252; }
`;

function createButton() {
    const node = document.createElement("div");
    node.id = BUTTON_ID;
    node.title = "快速重启";
    node.innerHTML = `<div class="quick-restart-btn" role="button" aria-label="快速重启">${ICON}</div>`;
    node.addEventListener("click", onClick);
    return node;
}

function confirmRestart() {
    if (document.querySelector(".quick-restart-mask")) return Promise.resolve(false);   // 单例，绝不叠弹窗
    return new Promise((resolve) => {
        const mask = document.createElement("div");
        mask.className = "quick-restart-mask";
        mask.innerHTML = `
            <div class="quick-restart-dialog">
                <div class="quick-restart-title">确认?</div>
                <div class="quick-restart-text">确定要立即重启 QQNT 吗？</div>
                <div class="quick-restart-actions">
                    <button class="quick-restart-dialog-btn" data-act="no">NO</button>
                    <button class="quick-restart-dialog-btn quick-restart-dialog-btn--yes" data-act="yes">YES</button>
                </div>
            </div>`;
        const close = (value) => {
            document.removeEventListener("keydown", onKey, true);
            mask.remove();
            resolve(value);
        };
        const onKey = (event) => { if (event.key === "Escape") close(false); };
        mask.addEventListener("click", (event) => {
            const act = event.target.closest("[data-act]")?.dataset.act;
            if (act === "yes") close(true);
            else if (act === "no") close(false);
        });                                             // 只有 YES / NO / Esc 能关弹窗：点遮罩不关，避免被重放或穿透的点击瞬间关掉
        document.addEventListener("keydown", onKey, true);
        document.body.append(mask);
        mask.querySelector('[data-act="yes"]').focus();
    });
}

let restarting = false;

async function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    if (restarting || !(await confirmRestart())) return;
    restarting = true;
    try { await window.quick_restart.restart(); }
    catch (error) { console.error("[quick_restart] 重启失败：preload 桥或主进程未生效", error); }
    restarting = false;                                 // 重启未生效时按钮恢复可用
}

function mount() {
    const lower = document.querySelector(".sidebar__lower");
    if (!lower || lower.querySelector(`#${BUTTON_ID}`)) return;
    (lower.querySelector(".func-menu") ?? lower).append(createButton());
}

const style = document.createElement("style");
style.textContent = STYLE;
document.head.append(style);
mount();
new MutationObserver(mount).observe(document, { childList: true, subtree: true });
