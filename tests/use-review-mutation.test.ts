import { describe, expect, it, vi } from "vitest";
import { useReviewMutation } from "../apps/web/src/composables/useReviewMutation.js";

describe("useReviewMutation", () => {
  it("reuses Idempotency-Key for identical retry payload after unknown network failure and rotates on change", async () => {
    const seenKeys: string[] = [];
    let attempt = 0;
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      const key = new Headers(init?.headers).get("Idempotency-Key") ?? "";
      seenKeys.push(key);
      attempt++;
      if (attempt === 1) throw new TypeError("Failed to fetch");
      return { ok: true, attempt };
    });

    const { writeUnknown, mutate } = useReviewMutation({ request, timeoutMs: 200 });

    await expect(
      mutate("/runs/1/review", { method: "POST", body: JSON.stringify({ v: 1 }) }),
    ).rejects.toThrow("尚未收到操作回执");
    expect(writeUnknown.value).toBe(true);

    // Same payload retries with identical Idempotency-Key
    const second = await mutate("/runs/1/review", {
      method: "POST",
      body: JSON.stringify({ v: 1 }),
    });
    expect(second).toEqual({ ok: true, attempt: 2 });
    expect(writeUnknown.value).toBe(false);
    expect(seenKeys[0]).toBeTruthy();
    expect(seenKeys[1]).toBe(seenKeys[0]);

    // Subsequent new write rotates key
    await mutate("/runs/1/review", {
      method: "POST",
      body: JSON.stringify({ v: 2 }),
    });
    expect(seenKeys[2]).not.toBe(seenKeys[1]);
  });

  it("marks writeUnknown when a request exceeds timeoutMs", async () => {
    const request = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    const { writeUnknown, mutate } = useReviewMutation({ request, timeoutMs: 30 });
    await expect(
      mutate("/runs/2/publish", { method: "POST", body: "{}" }),
    ).rejects.toThrow("尚未收到操作回执");
    expect(writeUnknown.value).toBe(true);
  });
});
