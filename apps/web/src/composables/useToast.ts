import { readonly, ref } from "vue";

export type ToastKind = "success" | "info" | "warning" | "error";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

const items = ref<ToastItem[]>([]);
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function dismiss(id: number) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  items.value = items.value.filter((item) => item.id !== id);
}

function push(text: string, kind: ToastKind = "info", durationMs = 3400) {
  const id = nextId++;
  items.value = [...items.value.slice(-3), { id, kind, text }];
  if (durationMs > 0) {
    timers.set(
      id,
      setTimeout(() => dismiss(id), durationMs),
    );
  }
  return id;
}

export function useToast() {
  return {
    items: readonly(items),
    push,
    dismiss,
    success: (text: string, ms = 3200) => push(text, "success", ms),
    info: (text: string, ms = 3200) => push(text, "info", ms),
    warning: (text: string, ms = 4200) => push(text, "warning", ms),
    error: (text: string, ms = 5200) => push(text, "error", ms),
  };
}
