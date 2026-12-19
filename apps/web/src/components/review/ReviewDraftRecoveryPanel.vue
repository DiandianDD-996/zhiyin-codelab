<script setup lang="ts">
import type { ReportRevision } from "@codelab/contracts/v2";
import type { ReviewDraft } from "../../review-draft-storage";

defineProps<{
  teacher: boolean;
  sessionExpired: boolean;
  userEmail?: string;
  sessionPassword: string;
  revisionConflict: boolean;
  writeUnknown: boolean;
  preservedDrafts: ReviewDraft[];
  criteria: Array<{ criterionId: string; title: string }>;
  revision: ReportRevision | null;
  recoverableDraft: ReviewDraft | null;
  localDraftSavedAt: string;
  localDraftError: string;
  editable: boolean;
  busy: boolean;
  mode: "banners" | "recovery";
}>();

defineEmits<{
  "update:sessionPassword": [value: string];
  restoreSession: [];
  downloadCurrentDraft: [];
  recoverRevision: [];
  downloadPreservedDraft: [draft: ReviewDraft];
  restoreLocalDraft: [];
  keepRecoveredCopy: [];
  discardLocalDraft: [];
}>();
</script>

<template>
  <template v-if="mode === 'banners'">
    <section v-if="teacher && sessionExpired" class="panel" aria-label="重新登录并保留草稿">
      <h2>登录已过期，当前输入仍在</h2>
      <p>无需刷新页面。为 {{ userEmail }} 重新登录后，再保存修改；不会自动提交或覆盖新修订。</p>
      <form @submit.prevent="$emit('restoreSession')">
        <label>
          当前账号密码
          <input
            :value="sessionPassword"
            type="password"
            autocomplete="current-password"
            required
            :disabled="busy"
            @input="$emit('update:sessionPassword', ($event.target as HTMLInputElement).value)"
          />
        </label>
        <button type="submit" :disabled="busy || !sessionPassword">重新登录并继续编辑</button>
      </form>
      <button v-if="revision" :disabled="busy" @click="$emit('downloadCurrentDraft')">
        下载当前未保存草稿
      </button>
      <p class="muted">草稿包含未发布的教师内容，请妥善保存。下方显示本机备份状态；存储受限时请下载备份。</p>
    </section>

    <section v-if="teacher && (revisionConflict || writeUnknown)" class="panel" aria-label="修订冲突处理">
      <h2>{{ writeUnknown ? "操作结果待核对" : "报告已有新修订" }}</h2>
      <p>你的输入仍保留在页面中。先保留本地草稿并载入最新内容，再对照合并；不会自动覆盖其他人的修改。</p>
      <button :disabled="busy" @click="$emit('recoverRevision')">保留草稿并载入最新修订</button>
    </section>

    <section v-if="teacher && preservedDrafts.length" class="panel" aria-label="保留的本地草稿">
      <h2>保留的本地草稿</h2>
      <p class="muted">副本随本机草稿保留，未提交到服务器。需要长期保留时请下载；公共电脑使用后请删除本机副本。</p>
      <details v-for="backup in preservedDrafts" :key="backup.id">
        <summary>{{ new Date(backup.savedAt).toLocaleString("zh-CN") }} 的未保存内容</summary>
        <button @click="$emit('downloadPreservedDraft', backup)">下载此草稿副本</button>
        <article v-for="item in backup.feedback" :key="item.criterionId">
          <h3>{{ criteria.find((c) => c.criterionId === item.criterionId)?.title ?? item.criterionId }}</h3>
          <p>事实与观察：{{ item.observation }}</p>
          <p>可能原因：{{ item.possibleCause || "未填写" }}</p>
          <p>建议的下一步：{{ item.nextStep }}</p>
        </article>
        <p class="muted">教师判断、证据选择和更正理由同时保留在下载副本中；不会自动应用到新修订。</p>
      </details>
    </section>
  </template>

  <section
    v-else-if="teacher && revision"
    class="panel draft-recovery"
    :class="{ 'draft-recovery-quiet': !recoverableDraft && !localDraftError }"
    aria-label="本机草稿恢复"
  >
    <div>
      <h2>{{ recoverableDraft ? "找到了未保存的草稿" : "本机草稿保护" }}</h2>
      <p v-if="recoverableDraft">
        {{ new Date(recoverableDraft.savedAt).toLocaleString("zh-CN") }} 保存于此浏览器。
        {{
          recoverableDraft.revisionId === revision.revisionId && editable
            ? "版本一致，可恢复到编辑区后核对。"
            : "服务器版本已变化或已发布，请保留为副本，逐项对照合并。"
        }}
      </p>
      <p v-else-if="localDraftSavedAt">
        未保存内容已备份到本机 · {{ new Date(localDraftSavedAt).toLocaleTimeString("zh-CN") }}
      </p>
      <p v-else class="muted">
        编辑时自动备份，7天未更新后再次读取时清除。仅限本浏览器，不是服务器保存；同一浏览器配置的使用者可能读取这些内容。
      </p>
      <p v-if="localDraftError" class="error" role="alert">{{ localDraftError }}</p>
    </div>
    <div class="draft-recovery-actions">
      <button
        v-if="recoverableDraft && recoverableDraft.revisionId === revision.revisionId && editable"
        :disabled="busy"
        @click="$emit('restoreLocalDraft')"
      >
        恢复到编辑区
      </button>
      <button
        v-if="recoverableDraft"
        :disabled="busy || preservedDrafts.length >= 10"
        @click="$emit('keepRecoveredCopy')"
      >
        保留为副本并继续
      </button>
      <button v-if="recoverableDraft" @click="$emit('downloadPreservedDraft', recoverableDraft)">
        下载待恢复草稿
      </button>
      <button v-if="localDraftError" @click="$emit('downloadCurrentDraft')">下载当前未保存草稿</button>
      <button v-if="recoverableDraft || preservedDrafts.length" :disabled="busy" @click="$emit('discardLocalDraft')">
        删除本机草稿副本
      </button>
    </div>
  </section>
</template>

<style scoped>
.draft-recovery {
  border: 1px solid var(--line);
  display: grid;
  gap: 12px;
}
.draft-recovery-quiet {
  background: transparent;
  padding: var(--space-sm);
  margin-bottom: var(--space-md);
  box-shadow: none;
}
.draft-recovery h2 {
  font-size: 1rem;
  margin: 0 0 8px;
}
.draft-recovery p {
  font-size: 0.85rem;
  line-height: 1.7;
  margin: 6px 0;
}
.draft-recovery-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.draft-recovery-actions button {
  min-height: 40px;
}
</style>
