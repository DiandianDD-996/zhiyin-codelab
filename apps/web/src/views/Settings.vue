<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from "vue";
import { Settings2, RefreshCw, ShieldCheck, Cpu } from "lucide-vue-next";
import { modelVendors } from "@codelab/contracts/model-settings";
import { useSession } from "../api";
import GlThemeSwitcher from "../components/glass/GlThemeSwitcher.vue";
import { accountDisplayName } from "../lib/account-display";
import { usePersonalModelSummary } from "../lib/use-personal-model-summary";

const PersonalModelDialog = defineAsyncComponent(
  () => import("../components/PersonalModelDialog.vue"),
);

const session = useSession();
const modelDialog = ref<{ open: () => void } | null>(null);
const { state, loading, error, refresh } = usePersonalModelSummary(!session.teacherTrial);
const configurationStatus = computed(() =>
  !state.value?.enabled
    ? "服务未启用"
    : state.value.configured && state.value.settings
      ? "已配置"
      : "未配置",
);
</script>

<template>
  <div class="page-heading">
    <div>
      <h1>{{ session.teacherTrial ? "账号与外观" : "账号与模型" }}</h1>
      <p>{{ session.teacherTrial ? "查看当前账号身份，调整界面明暗与主题配色偏好。" : "管理实训账号身份、个人 AI 模型密钥与界面外观偏好。" }}</p>
    </div>
  </div>

  <div class="settings-layout">
    <div class="settings-grid-2">
      <section class="nb-panel settings-card" aria-labelledby="account-title">
        <div class="nb-panel-head">
          <ShieldCheck :size="16" class="head-ico" aria-hidden="true" />
          <h2 id="account-title">账号身份凭证</h2>
          <span class="aside">学校统一分配</span>
        </div>
        <div class="nb-panel-body">
          <dl class="account-details">
            <div>
              <dt>姓名</dt>
              <dd><strong>{{ accountDisplayName(session.user?.name) }}</strong></dd>
            </div>
            <div>
              <dt>邮箱</dt>
              <dd class="mono">{{ session.user?.email }}</dd>
            </div>
            <div>
              <dt>实训身份</dt>
              <dd>
                <span class="nb-tag info">{{ session.user?.role === "teacher" ? "教师" : "学生" }}</span>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section
        v-if="!session.teacherTrial"
        class="nb-panel settings-card"
        aria-labelledby="model-title"
      >
        <div class="nb-panel-head">
          <Cpu :size="16" class="head-ico" aria-hidden="true" />
          <h2 id="model-title">个人 AI 模型</h2>
          <button type="button" class="nb-btn primary sm" style="margin-left: auto" @click="modelDialog?.open()">
            <Settings2 :size="14" aria-hidden="true" />模型设置
          </button>
        </div>
        <div class="nb-panel-body">
          <div class="model-summary" :aria-busy="loading" aria-live="polite">
            <p v-if="loading" role="status" class="muted">正在读取模型配置…</p>
            <div v-else-if="error" class="model-load-error" role="alert">
              <p>{{ error }}</p>
              <button type="button" class="nb-btn sm" @click="refresh">
                <RefreshCw :size="14" aria-hidden="true" />重新读取
              </button>
            </div>
            <template v-else-if="state">
              <dl class="model-details">
                <div>
                  <dt>配置状态</dt>
                  <dd>
                    <span
                      class="nb-tag"
                      :class="state.enabled && state.configured && state.settings ? 'pass' : 'mute'"
                    >
                      {{ configurationStatus }}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>服务商</dt>
                  <dd>
                    {{
                      state.settings
                        ? modelVendors[state.settings.vendor]?.label ?? state.settings.vendor
                        : "尚未设置"
                    }}
                  </dd>
                </div>
                <div>
                  <dt>模型</dt>
                  <dd class="mono">{{ state.settings?.model || "尚未设置" }}</dd>
                </div>
              </dl>
              <p v-if="state.active" class="model-active">
                当前有分析任务正在运行，完成后可修改模型配置。
              </p>
            </template>
          </div>
          <p class="settings-foot">
            配置自己的模型与 API Key，用于项目源码解读与课程候选生成。密钥加密存储，保存后不会回显。
          </p>
        </div>
      </section>
    </div>

    <section class="nb-panel settings-card chroma-panel" aria-labelledby="appearance-title">
      <div class="nb-panel-head">
        <h2 id="appearance-title">外观与配色</h2>
        <span class="aside">自动保存在当前浏览器</span>
      </div>
      <div class="nb-panel-body">
        <GlThemeSwitcher variant="list" />
      </div>
    </section>
  </div>
  <PersonalModelDialog v-if="!session.teacherTrial" ref="modelDialog" @changed="refresh" />
</template>

<style scoped>
.settings-layout {
  display: grid;
  gap: var(--sp-5);
  max-width: 66rem;
}
.settings-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-5);
  align-items: stretch;
}
.head-ico {
  color: var(--pen);
  flex: none;
}
.account-details,
.model-details {
  display: grid;
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.85fr) minmax(0, 0.8fr);
  gap: var(--sp-4);
  margin: 0;
}
.settings-layout dt {
  color: var(--ink-3);
  font-size: var(--fs-12);
  margin-bottom: 4px;
}
.settings-layout dd {
  margin: 0;
  color: var(--ink);
  font-size: var(--fs-14);
  overflow-wrap: anywhere;
  line-height: 1.6;
}
.model-summary {
  margin-bottom: var(--sp-3);
}
.model-active {
  margin: var(--sp-3) 0 0;
  color: var(--amber);
  font-size: var(--fs-13);
}
.settings-foot {
  margin: 0;
  padding-top: var(--sp-3);
  border-top: 1px solid var(--rule);
  color: var(--ink-2);
  font-size: var(--fs-13);
  line-height: 1.65;
}
.model-load-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.model-load-error p {
  margin: 0;
  color: var(--red);
}
@media (max-width: 960px) {
  .settings-grid-2 {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 640px) {
  .account-details,
  .model-details {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .account-details > div,
  .model-details > div {
    display: grid;
    grid-template-columns: 4.5rem minmax(0, 1fr);
    gap: 8px;
    align-items: baseline;
  }
  .settings-layout dt {
    margin: 0;
  }
}
</style>
