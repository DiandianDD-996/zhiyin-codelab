import { ref } from "vue";
import { apiV2 } from "../api";

const UNKNOWN_OUTCOME_MESSAGE =
  "尚未收到操作回执，结果未知；服务器可能已经处理。输入已保留，请先核对最新修订。没有自动重发，模型分析可能已计费。";

export interface ReviewMutationOptions {
  timeoutMs?: number;
  request?: (url: string, options?: RequestInit) => Promise<unknown>;
}

/**
 * Manages idempotent teacher review mutations with bounded timeouts and
 * conservative unknown-outcome locking so network uncertainty never triggers blind replay.
 */
export function useReviewMutation(options: ReviewMutationOptions = {}) {
  const timeoutMs = options.timeoutMs ?? 15000;
  const invoke = options.request ?? apiV2;
  const writeUnknown = ref(false);
  let activeController: AbortController | undefined;
  const pendingWrites = new Map<string, { signature: string; key: string }>();

  async function mutate<T = any>(url: string, init: RequestInit): Promise<T> {
    const signature = `${init.method ?? "POST"}:${String(init.body ?? "")}`;
    const previous = pendingWrites.get(url);
    const identity =
      previous?.signature === signature
        ? previous
        : { signature, key: crypto.randomUUID() };
    pendingWrites.set(url, identity);
    const headers = new Headers(init.headers);
    headers.set("Idempotency-Key", identity.key);
    const controller = new AbortController();
    activeController = controller;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = (await invoke(url, {
        ...init,
        headers,
        signal: controller.signal,
      })) as T;
      controller.signal.throwIfAborted();
      pendingWrites.delete(url);
      writeUnknown.value = false;
      return result;
    } catch (failure) {
      if (controller.signal.aborted || failure instanceof TypeError) {
        writeUnknown.value = true;
        throw new Error(UNKNOWN_OUTCOME_MESSAGE);
      }
      throw failure;
    } finally {
      clearTimeout(timer);
      if (activeController === controller) activeController = undefined;
    }
  }

  function abortPendingWrite() {
    activeController?.abort();
  }

  return { writeUnknown, mutate, abortPendingWrite };
}
