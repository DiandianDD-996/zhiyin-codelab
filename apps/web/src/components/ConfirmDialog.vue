<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
import { AlertTriangle } from "lucide-vue-next";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "default";
}

const dialogRef = ref<HTMLDialogElement>();
const open = ref(false);
const options = ref<Required<ConfirmOptions>>({
  title: "确认操作",
  message: "",
  confirmLabel: "确认",
  cancelLabel: "取消",
  tone: "default",
});

let resolver: ((accepted: boolean) => void) | undefined;
let trigger: HTMLElement | undefined;

function finish(accepted: boolean) {
  const resolve = resolver;
  resolver = undefined;
  open.value = false;
  if (dialogRef.value?.open) dialogRef.value.close();
  const returnTo = trigger;
  trigger = undefined;
  void nextTick(() => {
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  });
  resolve?.(accepted);
}

function confirm(input: ConfirmOptions): Promise<boolean> {
  if (resolver) finish(false);
  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  options.value = {
    title: input.title,
    message: input.message,
    confirmLabel: input.confirmLabel ?? "确认",
    cancelLabel: input.cancelLabel ?? "取消",
    tone: input.tone ?? "default",
  };
  open.value = true;
  return new Promise<boolean>((resolve) => {
    resolver = resolve;
    void nextTick(() => {
      const el = dialogRef.value;
      if (el && !el.open) el.showModal();
    });
  });
}

onBeforeUnmount(() => {
  if (resolver) {
    const resolve = resolver;
    resolver = undefined;
    resolve(false);
  }
});

defineExpose({ confirm });
</script>

<template>
  <dialog
    ref="dialogRef"
    class="confirm-dialog"
    :class="`confirm-dialog--${options.tone}`"
    aria-labelledby="confirm-dialog-title"
    aria-describedby="confirm-dialog-message"
    @cancel.prevent="finish(false)"
    @click.self="finish(false)"
  >
    <div v-if="open" class="confirm-dialog__body">
      <header class="confirm-dialog__head">
        <span class="confirm-dialog__icon" aria-hidden="true">
          <AlertTriangle :size="20" />
        </span>
        <h2 id="confirm-dialog-title">{{ options.title }}</h2>
      </header>
      <p id="confirm-dialog-message" class="confirm-dialog__message">
        {{ options.message }}
      </p>
      <div class="confirm-dialog__actions">
        <button type="button" autofocus @click="finish(false)">
          {{ options.cancelLabel }}
        </button>
        <button
          type="button"
          class="confirm-dialog__confirm"
          :class="options.tone === 'danger' ? 'danger' : 'primary'"
          @click="finish(true)"
        >
          {{ options.confirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.confirm-dialog {
  width: min(28rem, calc(100vw - 2rem));
  max-width: calc(100vw - 2rem);
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  color: var(--ink);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
}
.confirm-dialog::backdrop {
  background: rgb(18 21 25 / 0.48);
}
.confirm-dialog__body {
  padding: 24px;
  display: grid;
  gap: 16px;
}
.confirm-dialog__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.confirm-dialog__icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--amber-tint);
  color: var(--amber);
}
.confirm-dialog--danger .confirm-dialog__icon {
  background: var(--red-tint);
  color: var(--red);
}
.confirm-dialog__head h2 {
  margin: 0;
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.4;
}
.confirm-dialog__message {
  margin: 0;
  font-size: 0.9375rem;
  line-height: 1.7;
  color: var(--gl-text-2, var(--ink));
  overflow-wrap: anywhere;
}
.confirm-dialog__actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
}
.confirm-dialog__actions button {
  min-height: 40px;
  padding-inline: 16px;
  border-radius: var(--r-ctl);
}
.confirm-dialog__confirm.danger {
  background: var(--red-btn);
  border-color: var(--red-btn);
  color: var(--on-red-btn);
}
.confirm-dialog__confirm.danger:hover {
  filter: brightness(0.94);
}
</style>
