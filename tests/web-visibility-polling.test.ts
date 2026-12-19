import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveClock, useVisibilityPolling } from "../apps/web/src/composables/useVisibilityPolling";

const webRequire = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { effectScope, ref } = webRequire("vue");

function createFakeDocument() {
  let hidden = false;
  const listeners = new Map<string, Set<() => void>>();
  return {
    get hidden() {
      return hidden;
    },
    setHidden(value: boolean) {
      hidden = value;
      for (const fn of listeners.get("visibilitychange") ?? []) fn();
    },
    addEventListener(event: string, fn: () => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeEventListener(event: string, fn: () => void) {
      listeners.get(event)?.delete(fn);
    },
    listenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

describe("useVisibilityPolling & useLiveClock", () => {
  const originalDocument = globalThis.document;
  let fakeDoc: ReturnType<typeof createFakeDocument>;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeDoc = createFakeDocument();
    Object.defineProperty(globalThis, "document", {
      value: fakeDoc,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "document", {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
  });

  it("pauses after-settle polling when hidden and immediately refreshes when returning after interval", async () => {
    const task = vi.fn(async () => {});
    const scope = useVisibilityPolling(task, {
      intervalMs: 2500,
      mode: "after-settle",
      immediate: true,
    });

    scope.start();
    expect(task).toHaveBeenCalledTimes(1);
    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(2500);
    expect(task).toHaveBeenCalledTimes(2);

    // Hide tab: no polls should run even after 15 seconds.
    fakeDoc.setHidden(true);
    await vi.advanceTimersByTimeAsync(15000);
    expect(task).toHaveBeenCalledTimes(2);

    // Return to foreground: since > 2500ms elapsed, refresh immediately and resume schedule.
    fakeDoc.setHidden(false);
    expect(task).toHaveBeenCalledTimes(3);
    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(2500);
    expect(task).toHaveBeenCalledTimes(4);

    scope.stop();
    expect(fakeDoc.listenerCount("visibilitychange")).toBe(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(task).toHaveBeenCalledTimes(4);
  });

  it("prevents overlapping runs in after-settle mode while a slow request is pending", async () => {
    let release!: () => void;
    let count = 0;
    const task = vi.fn(() => {
      count++;
      if (count === 1) {
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return Promise.resolve();
    });

    const scope = useVisibilityPolling(task, {
      intervalMs: 2500,
      mode: "after-settle",
      immediate: true,
    });

    scope.start();
    expect(task).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10000);
    expect(task).toHaveBeenCalledTimes(1);

    release();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2500);
    expect(task).toHaveBeenCalledTimes(2);

    scope.stop();
  });

  it("pauses interval polling when hidden and resumes cleanly", async () => {
    const task = vi.fn();
    const scope = useVisibilityPolling(task, {
      intervalMs: 4000,
      mode: "interval",
    });

    scope.start();
    expect(task).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(1);

    fakeDoc.setHidden(true);
    await vi.advanceTimersByTimeAsync(12000);
    expect(task).toHaveBeenCalledTimes(1);

    fakeDoc.setHidden(false);
    expect(task).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(4000);
    expect(task).toHaveBeenCalledTimes(3);

    scope.stop();
  });

  it("useLiveClock only ticks when active and visible", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const active = ref(false);
    let nowRef!: { value: number };

    const scope = effectScope();
    scope.run(() => {
      nowRef = useLiveClock(() => active.value, 1000);
    });

    const t0 = nowRef.value;
    await vi.advanceTimersByTimeAsync(5000);
    expect(nowRef.value).toBe(t0);

    active.value = true;
    await Promise.resolve();
    expect(nowRef.value).toBe(t0 + 5000);

    await vi.advanceTimersByTimeAsync(3000);
    expect(nowRef.value).toBe(t0 + 8000);

    // Hide tab while active: clock stops advancing.
    fakeDoc.setHidden(true);
    await vi.advanceTimersByTimeAsync(4000);
    expect(nowRef.value).toBe(t0 + 8000);

    // Return to foreground: clock catches up immediately and resumes.
    fakeDoc.setHidden(false);
    expect(nowRef.value).toBe(t0 + 12000);

    active.value = false;
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(4000);
    expect(nowRef.value).toBe(t0 + 12000);

    scope.stop();
    expect(fakeDoc.listenerCount("visibilitychange")).toBe(0);
  });
});
