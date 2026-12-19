<script setup lang="ts">
function retry() {
  // Reload the current URL to obtain the latest asset manifest without resubmitting writes.
  window.location.reload();
}
</script>

<template>
  <section aria-labelledby="route-load-error" class="project-load-error">
    <h1 id="route-load-error">页面资源暂时未能加载</h1>
    <p role="alert">页面脚本可能因网络波动或版本更新而无法读取，已保存的记录不会因此丢失。</p>
    <p>恢复连接后重新加载页面即可继续操作，系统不会自动重发任何提交或分析请求。</p>
    <button type="button" @click="retry">重新加载页面</button>
  </section>
</template>

<style scoped>
.project-load-error { max-width: 48rem; padding: var(--space-lg); overflow-wrap: anywhere; }
.project-load-error h1 { font-size: var(--text-lg); }
.project-load-error p { margin-block: var(--space-sm); }
.project-load-error button { min-height: 44px; }
</style>
