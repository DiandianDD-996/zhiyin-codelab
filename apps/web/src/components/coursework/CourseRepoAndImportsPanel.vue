<script setup lang="ts">
import { ref } from "vue";
import type {
  CourseGitConnection,
  CourseGitIdentity,
  CourseImportRecord,
} from "../../lib/types/coursework";

defineProps<{
  teacherTrial?: boolean;
  connections: CourseGitConnection[];
  identities: CourseGitIdentity[];
  imports: CourseImportRecord[];
  statuses: Record<string, string>;
  busy: boolean;
  uncertain: boolean;
}>();

const emit = defineEmits<{
  saveConnection: [
    payload: { provider: string; label: string; token: string; confirmed: boolean },
  ];
  verifyConnection: [connectionId: string];
  revokeConnection: [connectionId: string];
  selectSnapshot: [snapshotId: string];
  retryImport: [importId: string];
  cancelImport: [importId: string];
}>();

const connection = ref({
  provider: "gitee",
  label: "",
  token: "",
  confirmed: false,
});

const sourceTypeNames: Record<string, string> = {
  snippet: "代码片段",
  files: "文件上传",
  zip: "ZIP 压缩包",
  gitee: "Gitee 仓库",
  github: "GitHub 仓库",
};

function fmtImportTime(v?: string | null): string {
  if (!v) return "";
  return new Date(v).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function submitConnection() {
  emit("saveConnection", { ...connection.value });
  connection.value.token = "";
}
</script>

<template>
  <details v-if="!teacherTrial" class="course-panel">
    <summary>仓库读取授权（与模型外发授权分开）</summary>
    <form class="course-form" @submit.prevent="submitConnection">
      <label>
        托管平台
        <select v-model="connection.provider">
          <option value="gitee">Gitee</option>
          <option value="github">GitHub</option>
        </select>
      </label>
      <label>授权名称<input v-model="connection.label" required /></label>
      <label>
        只读访问令牌
        <input
          v-model="connection.token"
          type="password"
          autocomplete="off"
          required
        />
      </label>
      <label class="course-check">
        <input v-model="connection.confirmed" type="checkbox" required />
        我有权读取此仓库，使用最小只读权限。撤销只停止未来读取，已交成果仍保留。
      </label>
      <button :disabled="busy || uncertain">加密保存读取授权</button>
    </form>
    <p v-for="c in connections" :key="c.id">
      {{ c.provider }} / {{ c.label }} · {{ c.revoked_at ? "已断开" : "有效" }}
      <button
        v-if="!c.revoked_at"
        :disabled="busy || uncertain"
        @click="$emit('verifyConnection', c.id)"
      >
        核验本人托管平台账号
      </button>
      <button
        v-if="!c.revoked_at"
        :disabled="busy || uncertain"
        @click="$emit('revokeConnection', c.id)"
      >
        断开
      </button>
    </p>
  </details>

  <p v-for="identity in identities" :key="identity.provider ?? identity.email">
    {{ identity.provider }}：{{ identity.login ?? identity.email }}（{{
      identity.revoked_at
        ? "授权已断开，未来提交不再采用"
        : "账号已核验；提交时固定映射"
    }}）
  </p>

  <section v-if="imports.length" class="course-panel">
    <h2>本任务导入记录</h2>
    <div v-for="(i, idx) in imports" :key="i.id" class="course-row import-row">
      <div class="import-row-info">
        <strong>{{ sourceTypeNames[i.source_type] ?? i.source_type }}</strong>
        <span
          class="nb-tag"
          :class="i.status === 'ready' ? 'pass' : i.status === 'failed' ? 'fix' : 'mute'"
        >
          {{ statuses[i.status] ?? i.status }}
        </span>
        <span class="mono muted import-meta">
          #{{ (i.snapshot_id ?? i.id).slice(0, 8) }}
          <template v-if="fmtImportTime(i.created_at)"> · {{ fmtImportTime(i.created_at) }}</template>
          <template v-else> · 第 {{ imports.length - idx }} 次导入</template>
          <template v-if="i.resolved_commit"> · {{ i.resolved_commit.slice(0, 10) }}</template>
        </span>
        <span v-if="i.failure_code" class="error-inline">{{ i.failure_code }}</span>
      </div>
      <div class="import-row-ops">
        <button
          v-if="i.snapshot_id"
          type="button"
          class="nb-btn sm quiet"
          :disabled="busy"
          @click="$emit('selectSnapshot', i.snapshot_id)"
        >
          选择此快照
        </button>
        <button
          v-if="i.status === 'failed' && ['gitee', 'github'].includes(i.source_type)"
          type="button"
          class="nb-btn sm"
          :disabled="busy || uncertain"
          @click="$emit('retryImport', i.id)"
        >
          按原版本重试
        </button>
        <button
          v-if="['created', 'fetching'].includes(i.status)"
          type="button"
          class="nb-btn sm"
          :disabled="busy || uncertain"
          @click="$emit('cancelImport', i.id)"
        >
          取消
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.import-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.import-row-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--fs-13);
}
.import-meta {
  font-size: var(--fs-12);
}
.import-row-ops {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.error-inline {
  color: var(--red);
  font-size: var(--fs-12);
}
</style>
