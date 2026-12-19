<script setup lang="ts">
import { ref } from "vue";
import CourseTaskOptions from "../CourseTaskOptions.vue";
import { courseDeadline } from "../../coursework-time";
import type {
  CourseLateGrantRecord,
  CourseSubjectRecord,
  CourseTaskConfig,
} from "../../lib/types/coursework";

const props = defineProps<{
  teacher: boolean;
  teacherTrial?: boolean;
  taskConfig: CourseTaskConfig;
  subjects: CourseSubjectRecord[];
  grants: CourseLateGrantRecord[];
  fmt: (v?: string | null) => string;
  busy: boolean;
  uncertain: boolean;
}>();

const emit = defineEmits<{
  revise: [config: CourseTaskConfig];
  openGrant: [
    payload: { subjectId: string; opensAt: string; closesAt: string; reason: string },
  ];
  revokeGrant: [grantId: string];
}>();

const edit = ref<CourseTaskConfig | null>(null);
const grant = ref({ subjectId: "", opensAt: "", closesAt: "", reason: "" });

function loadCurrentConfig() {
  edit.value = JSON.parse(JSON.stringify(props.taskConfig)) as CourseTaskConfig;
}

function submitRevise() {
  if (!edit.value) return;
  emit("revise", JSON.parse(JSON.stringify(edit.value)) as CourseTaskConfig);
  edit.value = null;
}

function submitGrant() {
  emit("openGrant", { ...grant.value });
}
</script>

<template>
  <template v-if="teacher">
    <details class="course-panel">
      <summary>修订任务要求与辅导政策</summary>
      <button type="button" @click="loadCurrentConfig">载入当前要求</button>
      <form v-if="edit" class="course-form" @submit.prevent="submitRevise">
        <label>标题<input v-model="edit.title" required /></label>
        <label>说明<textarea v-model="edit.description" required /></label>
        <label v-for="r in edit.requirements" :key="r.id">
          {{ r.id }}<input v-model="r.title" required />
        </label>
        <label>
          截止时间（北京时间，留空为不设截止）
          <input
            type="datetime-local"
            :value="
              edit.dueAt
                ? new Date(new Date(edit.dueAt).getTime() + 8 * 3600000)
                    .toISOString()
                    .slice(0, 16)
                : ''
            "
            @input="
              edit.dueAt = courseDeadline(
                ($event.target as HTMLInputElement).value,
              )
            "
          />
        </label>
        <CourseTaskOptions v-model="edit" :local-only="teacherTrial" />
        <label v-if="!teacherTrial" class="course-check">
          <input v-model="edit.allowCode" type="checkbox" />允许辅助代码
        </label>
        <button class="primary" :disabled="busy || uncertain">保存为新修订</button>
      </form>
    </details>

    <details class="course-panel">
      <summary>指定对象限时补交</summary>
      <p class="muted">
        以下时间均为北京时间，成功接受时间须严格早于补交截止。
      </p>
      <form class="course-form" @submit.prevent="submitGrant">
        <label>
          提交主体
          <select v-model="grant.subjectId" required>
            <option value="">选择个人或团队</option>
            <option v-for="s in subjects" :key="s.id" :value="s.id">
              {{ s.name }}
            </option>
          </select>
        </label>
        <label>
          开放时间<input v-model="grant.opensAt" type="datetime-local" required />
        </label>
        <label>
          补交截止<input v-model="grant.closesAt" type="datetime-local" required />
        </label>
        <label>原因<textarea v-model="grant.reason" required /></label>
        <button :disabled="busy || uncertain">开放指定补交</button>
      </form>
    </details>
  </template>

  <section v-if="grants.length" class="course-panel">
    <h2>补交窗口</h2>
    <p v-for="g in grants" :key="g.id">
      {{ subjects.find((s) => s.id === g.subject_id)?.name }} ·
      {{ fmt(g.opens_at) }} 至 {{ fmt(g.closes_at) }} ·
      {{ g.revoked_at ? "已撤销" : g.reason }}
      <button
        v-if="teacher && !g.revoked_at"
        :disabled="busy || uncertain"
        @click="$emit('revokeGrant', g.id)"
      >
        撤销未来补交
      </button>
    </p>
  </section>
</template>
