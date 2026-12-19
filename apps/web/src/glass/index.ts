/**
 * 知因 CodeLab · 「玄青光谱」程序化色彩与戏剧动效初始化入口
 * - 初始化日间「玄青光谱」/ 夜间「黑曜棱镜」及 OKLCH 程序化色轴引擎
 * - 全局注册 v-spotlight / v-sliding-pill / v-stagger / v-magnetic 交互动效指令
 */
import type { App } from "vue";
import { initTheme } from "./theme";
import { vMagnetic, vSlidingPill, vSpotlight, vStagger } from "./motion";

export * from "./color-engine";
export * from "./theme";
export * from "./motion";

export const GlassLab = {
  install(app: App) {
    app.directive("spotlight", vSpotlight);
    app.directive("sliding-pill", vSlidingPill);
    app.directive("stagger", vStagger);
    app.directive("magnetic", vMagnetic);
    if (typeof window === "undefined") return;
    initTheme();
  },
};
