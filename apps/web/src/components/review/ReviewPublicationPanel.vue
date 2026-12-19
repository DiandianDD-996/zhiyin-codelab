<script setup lang="ts">
import type { Evidence, Publication, ReportRevision } from "@codelab/contracts/v2";

const props = defineProps<{
  confirmedCount: number;
  criteriaTotal: number;
  publishableEvidence: Evidence[];
  publicIds: string[];
  latestPublication: Publication | null | undefined;
  correctionReason: string;
  revision: ReportRevision;
  editable: boolean;
  busy: boolean;
  hasRecoverableDraft: boolean;
  publicationBlockers: string[];
}>();

const emit = defineEmits<{
  "update:publicIds": [ids: string[]];
  "update:correctionReason": [value: string];
  createCorrection: [];
  publish: [];
}>();

function toggleEvidence(evidenceId: string, checked: boolean) {
  const next = new Set(props.publicIds);
  if (checked) next.add(evidenceId);
  else next.delete(evidenceId);
  emit("update:publicIds", [...next]);
}
</script>

<template>
  <section class="panel v2-publication">
    <h2>发布给学生</h2>
    <p>
      已确认 {{ confirmedCount }}/{{ criteriaTotal }}
      条。确认表示教师认可当前反馈内容，检查未通过的条目可以照实发布。
    </p>
    <details>
      <summary>随报告公开的证据（{{ publicIds.length }}）</summary>
      <label v-for="item in publishableEvidence" :key="item.evidenceId" class="v2-check">
        <input
          type="checkbox"
          :checked="publicIds.includes(item.evidenceId)"
          :value="item.evidenceId"
          :disabled="!editable || busy || hasRecoverableDraft"
          @change="toggleEvidence(item.evidenceId, ($event.target as HTMLInputElement).checked)"
        />
        {{ item.caseId ?? "构建记录" }} · {{ item.mediaType }} · {{ item.evidenceId.slice(0, 8) }}
      </label>
    </details>
    <p v-if="latestPublication">
      <RouterLink :to="'/publications/' + latestPublication.publicationId">
        查看已发布版本 {{ latestPublication.publicationNo }}
      </RouterLink>
    </p>
    <label v-if="latestPublication">
      更正原因
      <textarea
        :value="correctionReason"
        :disabled="busy || hasRecoverableDraft"
        rows="2"
        placeholder="说明原反馈何处需要更正"
        @input="$emit('update:correctionReason', ($event.target as HTMLTextAreaElement).value)"
      />
    </label>
    <button
      v-if="latestPublication && !editable"
      :disabled="publicationBlockers.length > 0"
      aria-describedby="publication-next-steps"
      @click="$emit('createCorrection')"
    >
      从已发布版本建立更正草稿
    </button>
    <button
      v-else
      class="primary"
      :disabled="publicationBlockers.length > 0"
      aria-describedby="publication-next-steps"
      @click="$emit('publish')"
    >
      {{ revision.originPublicationId ? "发布更正报告" : "发布报告" }}
      {{ confirmedCount }}/{{ criteriaTotal }}
    </button>
    <div id="publication-next-steps" role="region" aria-live="polite" aria-label="发布前待办">
      <ul v-if="publicationBlockers.length">
        <li v-for="reason in publicationBlockers" :key="reason">{{ reason }}</li>
      </ul>
      <p v-else>当前页面已满足操作条件。提交时仍会核对最新修订、提交资格与公开证据。</p>
    </div>
  </section>
</template>

<style scoped>
.v2-publication {
  margin-top: 1.5rem;
  border-radius: 1.2rem;
  overflow-wrap: anywhere;
}
.v2-publication h2 {
  font-size: 1.2rem;
}
.v2-check {
  flex-direction: row;
  align-items: center;
  gap: 0.6rem;
}
.v2-check input {
  width: auto;
}
</style>
