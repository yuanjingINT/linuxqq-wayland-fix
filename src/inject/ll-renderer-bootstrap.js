// LiteLoader 兼容层的渲染层引导（ESM，通过 local:// 载入页面主世界）。
// 读取预加载暴露的 LiteLoader.plugins，把启用插件的 renderer 入口按 ESM 动态 import 进来，
// 导出的 onSettingWindowCreated 等钩子留在 window.__qqLLModules 里供设置页使用。
const LL = globalThis.LiteLoader || window.LiteLoader;

(async () => {
    if (!LL) {
        console.error('[qqll][renderer] LiteLoader 全局不存在，无法加载插件');
        return;
    }
    if (window.__qqLLRendererBooted) return;
    window.__qqLLRendererBooted = true;
    window.__qqLLModules = window.__qqLLModules || new Map();
    const plugins = Object.values(LL.plugins || {});
    for (const plugin of plugins) {
        if (plugin.disabled || plugin.incompatible) continue;
        const slug = plugin.manifest && plugin.manifest.slug;
        const file = plugin.path && plugin.path.injects && plugin.path.injects.renderer;
        if (!slug || !file) continue;
        if (window.__qqLLModules.has(slug)) continue;
        try {
            const mod = await import('local://' + file);
            window.__qqLLModules.set(slug, mod);
            console.log('[qqll][renderer] loaded', slug);
        } catch (error) {
            console.error('[qqll][renderer] failed', slug, error);
        }
    }
    try { window.dispatchEvent(new CustomEvent('qqll-modules-loaded')); } catch (error) { /* ignore */ }
})();
