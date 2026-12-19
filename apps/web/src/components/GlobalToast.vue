<script setup lang="ts">
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from "lucide-vue-next";
import { useToast } from "../composables/useToast";

const toast = useToast();
const icons = {
  success: CheckCircle2,
  info: Info,
  warning: AlertTriangle,
  error: XCircle,
};
</script>

<template>
  <Teleport to="body">
    <div
      v-if="toast.items.value.length"
      class="toast-stack"
      aria-live="polite"
      aria-atomic="false"
    >
      <TransitionGroup name="toast-slide">
        <div
          v-for="item in toast.items.value"
          :key="item.id"
          class="toast-item"
          :class="`is-${item.kind}`"
          :role="item.kind === 'error' ? 'alert' : 'status'"
        >
          <component :is="icons[item.kind]" :size="17" aria-hidden="true" class="toast-icon" />
          <span class="toast-text">{{ item.text }}</span>
          <button
            type="button"
            class="toast-close"
            aria-label="关闭通知"
            @click="toast.dismiss(item.id)"
          >
            <X :size="15" aria-hidden="true" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  right: 20px;
  top: 68px;
  z-index: var(--gl-z-toast, 90);
  display: grid;
  gap: 10px;
  width: min(380px, calc(100vw - 24px));
  pointer-events: none;
}
.toast-item {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  color: var(--ink);
  box-shadow: var(--shadow-pop);
  font-size: var(--fs-14);
  line-height: 1.55;
}
.toast-icon {
  flex: none;
  margin-top: 2px;
}
.toast-item.is-success {
  border-color: rgb(var(--gl-success-rgb) / 0.45);
}
.toast-item.is-success .toast-icon {
  color: var(--gl-success);
}
.toast-item.is-info .toast-icon {
  color: var(--gl-info);
}
.toast-item.is-warning {
  border-color: rgb(var(--gl-warning-rgb) / 0.45);
}
.toast-item.is-warning .toast-icon {
  color: var(--gl-warning);
}
.toast-item.is-error {
  border-color: rgb(var(--gl-danger-rgb) / 0.5);
}
.toast-item.is-error .toast-icon {
  color: var(--gl-danger);
}
.toast-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.toast-close {
  flex: none;
  min-height: 28px;
  min-width: 28px;
  padding: 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gl-muted);
}
.toast-close:hover {
  background: var(--surface);
  color: var(--gl-text);
}
.toast-slide-enter-active {
  transition:
    opacity 280ms var(--ease-expo, cubic-bezier(0.16, 1, 0.3, 1)),
    transform 340ms var(--ease-spring, cubic-bezier(0.34, 1.56, 0.64, 1));
}
.toast-slide-leave-active {
  transition:
    opacity 180ms var(--ease, ease),
    transform 200ms var(--ease, ease);
}
.toast-slide-enter-from {
  opacity: 0;
  transform: translate3d(20px, 8px, 0) scale(0.95);
}
.toast-slide-leave-to {
  opacity: 0;
  transform: translate3d(24px, 0, 0) scale(0.96);
}
.toast-slide-move {
  transition: transform 280ms var(--ease-expo, cubic-bezier(0.16, 1, 0.3, 1));
}
</style>
