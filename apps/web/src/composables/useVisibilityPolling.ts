import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from "vue";

export interface VisibilityPollingOptions {
  /** 轮询间隔（毫秒） */
  intervalMs: number;
  /**
   * 'after-settle'：等待本次异步回调结束后再延迟 intervalMs 调度下一次（防慢请求堆积）；
   * 'interval'：固定周期触发，跳过隐藏态。
   */
  mode?: "after-settle" | "interval";
  /** 是否在挂载/start 时立刻执行一次（默认 false） */
  immediate?: boolean;
  /** 动态启停开关；返回 false 时不调度定时器 */
  enabled?: () => boolean;
}

/**
 * 页面可见性感知轮询：
 * - 前台保持精确周期，兼容故障恢复与时钟测试；
 * - 切到后台标签页时立即停止计时器，零无效网络请求；
 * - 切回前台时若已超过间隔则立即补刷一次。
 */
export function useVisibilityPolling(
  task: () => unknown | Promise<unknown>,
  options: VisibilityPollingOptions,
) {
  const mode = options.mode ?? "after-settle";
  let timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval> | undefined;
  let running = false;
  let started = false;
  let disposed = false;
  let lastRunAt = 0;

  const isEnabled = () => (options.enabled ? options.enabled() : true);
  const isHidden = () => typeof document !== "undefined" && document.hidden;

  function clearTimer() {
    if (timer !== undefined) {
      if (mode === "interval") clearInterval(timer);
      else clearTimeout(timer);
      timer = undefined;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (disposed || !started || !isEnabled() || isHidden()) return;
    if (mode === "interval") {
      timer = setInterval(() => {
        if (disposed || !started || !isEnabled() || isHidden()) return;
        lastRunAt = Date.now();
        void task();
      }, options.intervalMs);
    } else {
      timer = setTimeout(() => {
        timer = undefined;
        void runOnce();
      }, options.intervalMs);
    }
  }

  async function runOnce() {
    if (disposed || !started || !isEnabled() || isHidden()) return;
    if (mode === "after-settle") {
      if (running) return;
      running = true;
      lastRunAt = Date.now();
      try {
        await task();
      } finally {
        running = false;
        if (!disposed && started && isEnabled() && !isHidden()) {
          scheduleNext();
        }
      }
    } else {
      lastRunAt = Date.now();
      void task();
    }
  }

  function onVisibilityChange() {
    if (disposed || !started) return;
    if (isHidden()) {
      clearTimer();
      return;
    }
    if (!isEnabled()) return;
    const elapsed = Date.now() - lastRunAt;
    if (elapsed >= options.intervalMs) {
      if (mode === "interval") {
        void runOnce();
        scheduleNext();
      } else {
        void runOnce();
      }
    } else {
      scheduleNext();
    }
  }

  function start() {
    if (disposed || started) return;
    started = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    if (options.immediate) {
      if (mode === "interval") {
        void runOnce();
        scheduleNext();
      } else {
        void runOnce();
      }
    } else {
      lastRunAt = Date.now();
      scheduleNext();
    }
  }

  function stop() {
    started = false;
    clearTimer();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  }

  if (options.enabled) {
    watch(
      options.enabled,
      (active) => {
        if (!started || disposed) return;
        if (!active) clearTimer();
        else if (!isHidden() && timer === undefined && !running) scheduleNext();
      },
    );
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      stop();
    });
  }

  return { start, stop };
}

/**
 * 按需秒级时钟：仅在 active() 为 true 且页面可见时更新 now，
 * 终态或后台时零定时器、零响应式重算。
 */
export function useLiveClock(active: () => boolean, intervalMs = 1000): Ref<number> {
  const now = ref(Date.now());
  let timer: ReturnType<typeof setInterval> | undefined;

  function stop() {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function sync() {
    const hidden = typeof document !== "undefined" && document.hidden;
    if (!active() || hidden) {
      stop();
      return;
    }
    now.value = Date.now();
    if (timer === undefined) {
      timer = setInterval(() => {
        if (!active() || (typeof document !== "undefined" && document.hidden)) {
          stop();
          return;
        }
        now.value = Date.now();
      }, intervalMs);
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", sync);
  }
  watch(active, sync, { immediate: true });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stop();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", sync);
      }
    });
  }

  return now;
}
