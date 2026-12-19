<script setup lang="ts">
import { defineAsyncComponent, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { apiV2 } from '../api';
import RouteLoadError from '../components/RouteLoadError.vue';
import WorkspaceSkeleton from '../components/WorkspaceSkeleton.vue';

import type { TaskV2Detail } from '../lib/types/review';

const TaskV2 = defineAsyncComponent({ loader: () => import('./TaskV2.vue'), errorComponent: RouteLoadError });
const ProjectTask = defineAsyncComponent({ loader: () => import('./ProjectTask.vue'), errorComponent: RouteLoadError });

const route = useRoute();
const kind = ref<'template' | 'project'>();
const initialTask = ref<TaskV2Detail | null>(null);
const error = ref('');
let request = 0;
let controller: AbortController | undefined;
async function load() {
  const sequence = ++request;
  controller?.abort();
  const current = new AbortController();
  controller = current;
  const timeout = window.setTimeout(() => current.abort(), 15000);
  kind.value = undefined;
  initialTask.value = null;
  error.value = '';
  try {
    const task = await apiV2<TaskV2Detail>(`/tasks/${String(route.params.id)}`, { signal: current.signal });
    current.signal.throwIfAborted();
    if (sequence === request) {
      initialTask.value = task;
      kind.value = task.kind === 'project' ? 'project' : 'template';
    }
  } catch (failure) {
    if (sequence === request) error.value = current.signal.aborted
      ? '读取等待超过15秒，请检查连接后重试。已有内容不会因此删除。'
      : (failure as Error).message;
  } finally {
    window.clearTimeout(timeout);
  }
}
watch(() => route.params.id, load, { immediate: true });
onUnmounted(() => { request++; controller?.abort(); });
</script>

<template>
  <ProjectTask v-if="kind === 'project'" :key="`project-${route.params.id}`" />
  <TaskV2 v-else-if="kind === 'template'" :key="`template-${route.params.id}`" :initial-task="initialTask" />
  <section v-else-if="error" class="panel">
    <p class="error" role="alert">{{ error }}</p>
    <button @click="load">重新读取任务</button>
    <RouterLink class="button" to="/tasks">返回实训任务</RouterLink>
  </section>
  <WorkspaceSkeleton v-else variant="detail" label="正在读取任务…" />
</template>
