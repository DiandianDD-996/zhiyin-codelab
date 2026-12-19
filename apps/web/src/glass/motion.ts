/**
 * 知因 CodeLab · 戏剧化物理动效引擎（GSAP 3.15 + FLIP 布局变形 + 光学追踪）
 * --------------------------------------------------------------------------
 * - 严格尊重 prefers-reduced-motion: reduce（零位移、零延迟阻塞）
 * - 严格遵循 GPU 合成层原则（只动 transform / opacity / clip-path / CSS 变量）
 * - 所有指令与 Composable 均在组件卸载时彻底释放监听、Observer 与 GSAP 上下文
 */
import { nextTick, onBeforeUnmount, onMounted, type Directive, type Ref } from "vue";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { hasFinePointer, prefersReducedMotion } from "./theme";

gsap.registerPlugin(ScrollTrigger);

export { gsap, ScrollTrigger };

export interface GsapScopeTools {
  gsap: typeof gsap;
  ScrollTrigger: typeof ScrollTrigger;
  reduceMotion: boolean;
}

/**
 * Vue 3 安全的 GSAP 作用域 Hook：
 * - 自动用 gsap.matchMedia() 响应 prefers-reduced-motion
 * - 自动将选择器限定在 containerRef 内部
 * - 组件卸载时自动 revert() 清理所有补间与 ScrollTrigger
 */
export function useGsapScope(
  containerRef: Ref<HTMLElement | null>,
  setup: (tools: GsapScopeTools) => void | (() => void),
) {
  let mm: gsap.MatchMedia | null = null;

  onMounted(() => {
    const el = containerRef.value;
    if (!el) return;
    mm = gsap.matchMedia();
    mm.add(
      {
        reduceMotion: "(prefers-reduced-motion: reduce)",
        allowMotion: "(prefers-reduced-motion: no-preference)",
      },
      (context) => {
        const reduceMotion = Boolean(context.conditions?.reduceMotion);
        return setup({ gsap, ScrollTrigger, reduceMotion });
      },
      el,
    );
  });

  onBeforeUnmount(() => {
    mm?.revert();
    mm = null;
  });
}

/**
 * FLIP 布局变形重排引擎（用于看板模式切换、筛选重排时的 60fps 丝滑位置飞行）
 */
export function useFlipMorph(containerRef: Ref<HTMLElement | null>, itemSelector = "[data-flip-id]") {
  async function runMorph(mutateState: () => void | Promise<void>) {
    const host = containerRef.value;
    if (!host || prefersReducedMotion()) {
      await mutateState();
      return;
    }

    const beforeMap = new Map<string, DOMRect>();
    for (const el of Array.from(host.querySelectorAll<HTMLElement>(itemSelector))) {
      const id = el.dataset.flipId;
      if (id) beforeMap.set(id, el.getBoundingClientRect());
    }

    await mutateState();
    await nextTick();

    const entering: HTMLElement[] = [];
    for (const el of Array.from(host.querySelectorAll<HTMLElement>(itemSelector))) {
      const id = el.dataset.flipId;
      if (!id) continue;
      const prev = beforeMap.get(id);
      const next = el.getBoundingClientRect();
      if (!prev) {
        entering.push(el);
        continue;
      }
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      const sx = next.width > 0 ? prev.width / next.width : 1;
      const sy = next.height > 0 ? prev.height / next.height : 1;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.02) continue;

      const shapeChanged = Math.abs(sx - 1) > 0.25 || Math.abs(sy - 1) > 0.25;
      if (shapeChanged) {
        gsap.fromTo(
          el,
          { x: Math.max(-80, Math.min(80, dx * 0.35)), y: Math.max(-40, Math.min(40, dy * 0.35)), opacity: 0.45 },
          {
            x: 0,
            y: 0,
            opacity: 1,
            duration: 0.28,
            ease: "power3.out",
            clearProps: "transform,opacity",
          },
        );
      } else {
        gsap.fromTo(
          el,
          { x: dx, y: dy },
          {
            x: 0,
            y: 0,
            duration: 0.32,
            ease: "power3.out",
            clearProps: "transform",
          },
        );
      }
    }

    if (entering.length) {
      gsap.fromTo(
        entering.slice(0, 18),
        { opacity: 0, y: 10 },
        {
          opacity: 1,
          y: 0,
          duration: 0.28,
          stagger: 0.024,
          ease: "power3.out",
          clearProps: "transform,opacity",
        },
      );
    }
  }

  return { runMorph };
}

/**
 * 平滑数字增长动效（自动尊重 reduced-motion）
 */
export function animateCounter(
  el: HTMLElement | null | undefined,
  target: number,
  options: {
    duration?: number;
    decimals?: number;
    prefix?: string;
    suffix?: string;
    delay?: number;
  } = {},
) {
  if (!el || !Number.isFinite(target)) return;
  const { duration = 0.78, decimals = 0, prefix = "", suffix = "", delay = 0 } = options;
  const format = (v: number) =>
    `${prefix}${decimals > 0 ? v.toFixed(decimals) : Math.round(v).toLocaleString("zh-CN")}${suffix}`;

  if (prefersReducedMotion()) {
    el.textContent = format(target);
    return;
  }
  const state = { val: 0 };
  gsap.to(state, {
    val: target,
    duration,
    delay,
    ease: "expo.out",
    onUpdate: () => {
      el.textContent = format(state.val);
    },
    onComplete: () => {
      el.textContent = format(target);
    },
  });
}

/* ==========================================================================
   指令 1：v-spotlight（双层光学棱镜追踪：内散射光晕 + 边缘折射光环）
   ========================================================================== */
interface SpotlightCleanup {
  onMove: (e: PointerEvent) => void;
  onEnter: (e: PointerEvent) => void;
  onLeave: () => void;
  onInvalidate: () => void;
  rafId: number | null;
}

const spotlightMap = new WeakMap<HTMLElement, SpotlightCleanup>();

export const vSpotlight: Directive<HTMLElement, boolean | undefined> = {
  mounted(el, binding) {
    if (binding.value === false) return;
    el.classList.add("fx-spotlight");
    if (!hasFinePointer() || prefersReducedMotion()) return;

    let cachedRect: DOMRect | null = null;
    let pendingX = 0;
    let pendingY = 0;
    const state: SpotlightCleanup = {
      rafId: null,
      onInvalidate() {
        cachedRect = null;
      },
      onMove(e: PointerEvent) {
        if (!cachedRect) cachedRect = el.getBoundingClientRect();
        pendingX = e.clientX - cachedRect.left;
        pendingY = e.clientY - cachedRect.top;
        if (state.rafId !== null) return;
        state.rafId = window.requestAnimationFrame(() => {
          state.rafId = null;
          el.style.setProperty("--spot-x", `${pendingX.toFixed(1)}px`);
          el.style.setProperty("--spot-y", `${pendingY.toFixed(1)}px`);
        });
      },
      onEnter(e: PointerEvent) {
        cachedRect = el.getBoundingClientRect();
        el.classList.add("is-spot-hot");
        state.onMove(e);
      },
      onLeave() {
        cachedRect = null;
        el.classList.remove("is-spot-hot");
      },
    };

    el.addEventListener("pointerenter", state.onEnter, { passive: true });
    el.addEventListener("pointermove", state.onMove, { passive: true });
    el.addEventListener("pointerleave", state.onLeave, { passive: true });
    window.addEventListener("scroll", state.onInvalidate, { passive: true, capture: true });
    window.addEventListener("resize", state.onInvalidate, { passive: true });
    spotlightMap.set(el, state);
  },
  unmounted(el) {
    const state = spotlightMap.get(el);
    if (!state) return;
    if (state.rafId !== null) window.cancelAnimationFrame(state.rafId);
    el.removeEventListener("pointerenter", state.onEnter);
    el.removeEventListener("pointermove", state.onMove);
    el.removeEventListener("pointerleave", state.onLeave);
    window.removeEventListener("scroll", state.onInvalidate, { capture: true });
    window.removeEventListener("resize", state.onInvalidate);
    spotlightMap.delete(el);
  },
};

/* ==========================================================================
   指令 2：v-sliding-pill（物理弹性滑动激活胶囊 / 暗舱光标块）
   ========================================================================== */
interface SlidingPillState {
  pill: HTMLSpanElement;
  mo: MutationObserver;
  ro: ResizeObserver;
  initialized: boolean;
  sync: (instant?: boolean) => void;
}

const slidingPillMap = new WeakMap<HTMLElement, SlidingPillState>();

const ACTIVE_SELECTOR =
  ':scope > [aria-current="page"], :scope > [aria-pressed="true"], :scope > [aria-selected="true"], :scope > .is-on, :scope > .active, :scope > .is-active';

export const vSlidingPill: Directive<HTMLElement, { variant?: "segment" | "sidebar" } | undefined> = {
  mounted(el, binding) {
    const variant = binding.value?.variant ?? "segment";
    el.classList.add("fx-pill-host", variant === "sidebar" ? "is-sidebar-pill" : "is-segment-pill");

    const pill = document.createElement("span");
    pill.className = "fx-sliding-pill";
    pill.setAttribute("aria-hidden", "true");
    el.insertBefore(pill, el.firstChild);

    const state: SlidingPillState = {
      pill,
      initialized: false,
      mo: null as unknown as MutationObserver,
      ro: null as unknown as ResizeObserver,
      sync(instant = false) {
        const active = el.querySelector<HTMLElement>(ACTIVE_SELECTOR);
        if (!active || !active.offsetWidth || !active.offsetHeight) {
          gsap.set(pill, { opacity: 0 });
          return;
        }
        const hostRect = el.getBoundingClientRect();
        const itemRect = active.getBoundingClientRect();
        const x = itemRect.left - hostRect.left + el.scrollLeft;
        const y = itemRect.top - hostRect.top + el.scrollTop;
        const width = itemRect.width;
        const height = itemRect.height;

        if (!state.initialized || instant || prefersReducedMotion()) {
          state.initialized = true;
          gsap.set(pill, { x, y, width, height, opacity: 1 });
          return;
        }

        gsap.to(pill, {
          x,
          y,
          width,
          height,
          opacity: 1,
          duration: 0.22,
          ease: "power3.out",
          overwrite: "auto",
        });
      },
    };

    const scheduleSync = (instant = false) => {
      window.requestAnimationFrame(() => state.sync(instant));
    };

    state.mo = new MutationObserver(() => scheduleSync(false));
    state.mo.observe(el, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "aria-current", "aria-pressed", "aria-selected"],
    });

    state.ro = new ResizeObserver(() => scheduleSync(true));
    state.ro.observe(el);

    slidingPillMap.set(el, state);
    scheduleSync(true);
    window.setTimeout(() => state.sync(true), 120);
  },
  updated(el) {
    const state = slidingPillMap.get(el);
    if (state) window.requestAnimationFrame(() => state.sync(false));
  },
  unmounted(el) {
    const state = slidingPillMap.get(el);
    if (!state) return;
    state.mo.disconnect();
    state.ro.disconnect();
    gsap.killTweensOf(state.pill);
    state.pill.remove();
    slidingPillMap.delete(el);
  },
};

/* ==========================================================================
   指令 3：v-stagger（戏剧化编排错峰入场，结束后清理 inline transform）
   ========================================================================== */
export interface StaggerOptions {
  selector?: string;
  y?: number;
  scale?: number;
  duration?: number;
  stagger?: number;
  delay?: number;
}

const staggerTweenMap = new WeakMap<HTMLElement, gsap.core.Tween>();

function runStagger(el: HTMLElement, raw: string | StaggerOptions | undefined) {
  if (prefersReducedMotion()) return;
  const opts: StaggerOptions = typeof raw === "string" ? { selector: raw } : (raw ?? {});
  const targets = opts.selector
    ? Array.from(el.querySelectorAll<HTMLElement>(opts.selector))
    : Array.from(el.children).filter(
        (node): node is HTMLElement =>
          node instanceof HTMLElement && !node.classList.contains("fx-sliding-pill"),
      );
  if (!targets.length) return;

  const animated = targets.slice(0, 16);
  staggerTweenMap.get(el)?.kill();
  const tween = gsap.from(animated, {
    y: opts.y ?? 10,
    opacity: 0,
    duration: opts.duration ?? 0.32,
    stagger: opts.stagger ?? 0.032,
    delay: opts.delay ?? 0,
    ease: "power3.out",
    clearProps: "transform,opacity",
  });
  staggerTweenMap.set(el, tween);
}

export const vStagger: Directive<HTMLElement, string | StaggerOptions | undefined> = {
  mounted(el, binding) {
    runStagger(el, binding.value);
  },
  unmounted(el) {
    staggerTweenMap.get(el)?.kill();
    staggerTweenMap.delete(el);
  },
};

/* ==========================================================================
   指令 4：v-magnetic（核心行动按钮微磁吸物理牵引，仅精细指针生效）
   ========================================================================== */
interface MagneticCleanup {
  onEnter: () => void;
  onMove: (e: PointerEvent) => void;
  onLeave: () => void;
}
const magneticMap = new WeakMap<HTMLElement, MagneticCleanup>();

export const vMagnetic: Directive<HTMLElement, number | undefined> = {
  mounted(el, binding) {
    if (!hasFinePointer() || prefersReducedMotion()) return;
    const strength = binding.value ?? 0.18;
    const xTo = gsap.quickTo(el, "x", { duration: 0.25, ease: "power3.out" });
    const yTo = gsap.quickTo(el, "y", { duration: 0.25, ease: "power3.out" });
    let cachedRect: DOMRect | null = null;

    const state: MagneticCleanup = {
      onEnter() {
        cachedRect = el.getBoundingClientRect();
      },
      onMove(e: PointerEvent) {
        if (!cachedRect) cachedRect = el.getBoundingClientRect();
        const dx = (e.clientX - (cachedRect.left + cachedRect.width / 2)) * strength;
        const dy = (e.clientY - (cachedRect.top + cachedRect.height / 2)) * strength;
        xTo(Math.max(-5, Math.min(5, dx)));
        yTo(Math.max(-3, Math.min(3, dy)));
      },
      onLeave() {
        cachedRect = null;
        xTo(0);
        yTo(0);
      },
    };
    el.addEventListener("pointerenter", state.onEnter, { passive: true });
    el.addEventListener("pointermove", state.onMove, { passive: true });
    el.addEventListener("pointerleave", state.onLeave, { passive: true });
    magneticMap.set(el, state);
  },
  unmounted(el) {
    const state = magneticMap.get(el);
    if (!state) return;
    el.removeEventListener("pointerenter", state.onEnter);
    el.removeEventListener("pointermove", state.onMove);
    el.removeEventListener("pointerleave", state.onLeave);
    gsap.set(el, { clearProps: "x,y" });
    magneticMap.delete(el);
  },
};
