<script setup lang="ts">
import { courseTime } from "../coursework-time";
import type { CourseTaskConfig } from "../lib/types/coursework";

defineProps<{ task: CourseTaskConfig; heading?: boolean; localOnly?: boolean }>();

const sources: Record<string, string> = {
  snippet: "代码片段",
  files: "文件 / 文件夹",
  zip: "ZIP",
  gitee: "Gitee",
  github: "GitHub",
};
</script>

<template>
  <section class="course-panel course-task-brief">
    <template v-if="heading">
      <h2>{{ task.title || "未填写任务名称" }}</h2>
      <p>{{ task.description || "未填写目标与说明" }}</p>
      <p class="muted">
        截止 {{ courseTime(task.dueAt) }}（北京时间）
        <template v-if="!localOnly">
          · {{ task.allowCode ? "允许主动请求辅助代码" : "辅助代码已关闭" }}
        </template>
      </p>
    </template>

    <h3>任务要求</h3>
    <ol class="req-list">
      <li v-for="r in task.requirements" :key="r.id">
        <span class="req-id mono">{{ r.id }}</span>
        <span>{{ r.title }}</span>
      </li>
    </ol>

    <div class="brief-meta">
      <span>
        允许来源：{{
          task.allowedSources.map((s: string) => sources[s]).join("、") ||
          "至少选择一种来源"
        }}
      </span>
      <span v-if="task.requiredPaths.length">
        必需文件：<code class="mono">{{ task.requiredPaths.join("、") }}</code>
      </span>
      <span v-if="task.scope.length">
        重点范围：<code class="mono">{{ task.scope.join("、") }}</code>
      </span>
    </div>

    <details v-if="task.starter" style="margin-top: 10px">
      <summary>起始材料</summary>
      <pre>{{ task.starter }}</pre>
    </details>

    <p class="muted brief-foot">
      成功接受时间须早于截止时间，导入完成后须确认正式提交<span v-if="!localOnly">；模型服务波动不影响已提交版本</span>。
    </p>
  </section>
</template>

<style scoped>
.req-list {
  list-style: none;
  padding-left: 0;
  margin: 8px 0 12px;
  border-top: 1px solid var(--rule);
}
.req-list li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--rule);
}
.req-id {
  font-weight: 700;
  color: var(--ink);
  flex: none;
}
.brief-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: var(--fs-13);
  color: var(--ink-2);
}
.brief-foot {
  margin-top: 10px;
  font-size: var(--fs-12);
  text-wrap: pretty;
}
</style>
