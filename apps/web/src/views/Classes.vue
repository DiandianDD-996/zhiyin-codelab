<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Plus, Copy, RefreshCw, Upload, Check, Download, ChevronRight } from "lucide-vue-next";
import { api, apiV2, useSession } from "../api";
import { useToast } from "../composables/useToast";
import WorkspaceSkeleton from "../components/WorkspaceSkeleton.vue";

const session = useSession();
const toast = useToast();
const isTeacher = computed(() => session.user?.role === "teacher");

interface ClassHubItem {
  id: string;
  name: string;
  student_count?: number;
  assignment_count?: number;
  teacher_name?: string;
  invite_code?: string | null;
  invite_enabled?: boolean;
  classAiConsentActive?: boolean;
  teacherRecipient?: {
    hash: string;
    provider?: string;
    model?: string;
    endpoint?: string;
  } | null;
}

interface StudentBatchImportItem {
  name: string;
  email: string;
  status: "created" | "enrolled_existing" | "skipped" | string;
  initialPassword?: string | null;
}

interface StudentBatchImportResult {
  className: string;
  createdCount: number;
  enrolledCount: number;
  items: StudentBatchImportItem[];
}

interface ClassMemberItem {
  id: string;
  name: string;
  email: string;
}

interface ClassModelPoolState {
  enabled: boolean;
  dailyLimitPerStudent: number;
  allowL3Code: boolean;
  teacherModelReady: boolean;
  teacherModel?: string | null;
  todayUsage?: {
    total_calls: number;
    active_students: number;
  } | null;
}

const loading = ref(true);
const error = ref("");
const classes = ref<ClassHubItem[]>([]);
const busy = ref(false);

const newClassName = ref("");
const showCreate = ref(false);

const activeImportClassId = ref("");
const rawStudentLines = ref("");
const importResult = ref<StudentBatchImportResult | null>(null);

const activeMemberClassId = ref("");
const members = ref<ClassMemberItem[]>([]);
const membersLoading = ref(false);

const activePoolClassId = ref("");
const poolState = ref<ClassModelPoolState | null>(null);
const poolForm = ref({
  enabled: false,
  dailyLimitPerStudent: 5,
  allowL3Code: false,
});

const joinCode = ref("");

async function openModelPool(classId: string) {
  if (activePoolClassId.value === classId) {
    activePoolClassId.value = "";
    return;
  }
  activePoolClassId.value = classId;
  poolState.value = null;
  try {
    const res = await apiV2(`/classes/${classId}/model-pool`);
    poolState.value = res;
    poolForm.value = {
      enabled: !!res.enabled,
      dailyLimitPerStudent: res.dailyLimitPerStudent ?? 5,
      allowL3Code: !!res.allowL3Code,
    };
  } catch (e) {
    toast.error((e as Error).message);
  }
}

async function saveModelPool(classId: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    await apiV2(`/classes/${classId}/model-pool`, {
      method: "PUT",
      body: JSON.stringify(poolForm.value),
    });
    toast.success(
      poolForm.value.enabled
        ? `已启用共享模型额度（每生每日 ${poolForm.value.dailyLimitPerStudent} 次）`
        : "已关闭共享模型额度",
    );
    const res = await apiV2(`/classes/${classId}/model-pool`);
    poolState.value = res;
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const res = await apiV2("/classes-hub");
    classes.value = res.items ?? [];
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function createClass() {
  if (!newClassName.value.trim() || busy.value) return;
  busy.value = true;
  try {
    await api("/classes", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ name: newClassName.value.trim() }),
    });
    newClassName.value = "";
    showCreate.value = false;
    toast.success("已创建教学班");
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

async function manageInvite(classId: string, opts: { enabled?: boolean; regenerate?: boolean }) {
  if (busy.value) return;
  busy.value = true;
  try {
    const row = await apiV2(`/classes/${classId}/invite`, {
      method: "POST",
      body: JSON.stringify({
        enabled: opts.enabled ?? true,
        regenerate: opts.regenerate ?? false,
      }),
    });
    toast.success(opts.enabled === false ? "邀请码已停用" : `邀请码已更新：${row.code}`);
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

async function copyInvite(code: string, className: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success(`已复制「${className}」邀请码：${code}`);
  } catch {
    toast.warning(`请手动复制邀请码：${code}`);
  }
}

async function joinByCode() {
  if (!joinCode.value.trim() || busy.value) return;
  busy.value = true;
  try {
    const res = await apiV2("/classes/join", {
      method: "POST",
      body: JSON.stringify({ code: joinCode.value.trim() }),
    });
    joinCode.value = "";
    toast.success(`已加入班级「${res.className}」`);
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

function parseStudentBatch(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed: Array<{ name: string; email: string; password?: string }> = [];
  for (const line of lines) {
    if (/^(姓名|name)[,\t\s]+(邮箱|email)/i.test(line)) continue;
    const cols = line
      .split(/[,\t;，]+/)
      .map((c) => c.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    if (cols.length < 2) continue;
    const emailIdx = cols.findIndex((c) => c.includes("@"));
    if (emailIdx < 0) continue;
    const email = cols[emailIdx];
    const name = cols[emailIdx === 0 ? 1 : 0];
    const password = cols[2] && cols[2].length >= 12 && cols[2] !== email ? cols[2] : undefined;
    parsed.push({ name, email, ...(password ? { password } : {}) });
  }
  return parsed;
}

function onCsvFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    rawStudentLines.value = String(reader.result ?? "");
  };
  reader.readAsText(file, "utf-8");
}

async function runBatchImport() {
  if (!activeImportClassId.value || busy.value) return;
  const list = parseStudentBatch(rawStudentLines.value);
  if (!list.length) {
    toast.warning("未识别到有效学生行，请按「姓名,邮箱」每行一条填写或选择 CSV");
    return;
  }
  busy.value = true;
  try {
    const res = await apiV2(`/classes/${activeImportClassId.value}/students/batch`, {
      method: "POST",
      body: JSON.stringify({ students: list }),
    });
    importResult.value = res;
    rawStudentLines.value = "";
    toast.success(`导入完成：新建 ${res.createdCount} 人，已有账号入班 ${res.enrolledCount} 人`);
    await load();
    if (activeMemberClassId.value === activeImportClassId.value) {
      await viewMembers(activeImportClassId.value);
    }
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

function downloadCredentialsCsv() {
  if (!importResult.value?.items?.length) return;
  const lines = [
    "姓名,邮箱,导入结果,初始密码（请妥善告知学生）",
    ...importResult.value.items.map((item) =>
      [
        item.name,
        item.email,
        item.status === "created"
          ? "新建账号"
          : item.status === "enrolled_existing"
            ? "已有账号直接入班"
            : "跳过",
        item.initialPassword ?? "（保留原密码）",
      ]
        .map((c) => `"${String(c).replaceAll('"', '""')}"`)
        .join(","),
    ),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${importResult.value.className}-学生初始账号凭条.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function viewMembers(classId: string) {
  if (activeMemberClassId.value === classId && members.value.length) {
    activeMemberClassId.value = "";
    return;
  }
  activeMemberClassId.value = classId;
  membersLoading.value = true;
  try {
    const res = await api(`/classes/${classId}/students`);
    members.value = res.items ?? [];
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    membersLoading.value = false;
  }
}

async function toggleClassAiConsent(cls: ClassHubItem) {
  if (!cls.teacherRecipient || busy.value) return;
  busy.value = true;
  try {
    if (cls.classAiConsentActive) {
      await apiV2(`/classes/${cls.id}/ai-consent`, { method: "DELETE" });
      toast.info(`已关闭「${cls.name}」的默认外发授权`);
    } else {
      await apiV2(`/classes/${cls.id}/ai-consent`, {
        method: "PUT",
        body: JSON.stringify({
          recipientHash: cls.teacherRecipient.hash,
          confirmed: true,
        }),
      });
      toast.success(`已开启「${cls.name}」课程外发授权`);
    }
    await load();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="course-page classes-page" aria-label="班级管理">
    <header class="nb-page-head">
      <div>
        <h1>班级管理</h1>
        <p>
          {{
            isTeacher
              ? "管理教学班名单、6 位入班邀请码与课程共享自查额度。"
              : "输入任课教师提供的 6 位邀请码加入班级，管理课程源码外发授权。"
          }}
        </p>
      </div>
      <div v-if="isTeacher" class="actions">
        <button type="button" class="nb-btn primary" @click="showCreate = !showCreate">
          <Plus :size="15" aria-hidden="true" />{{ showCreate ? "收起表单" : "新建班级" }}
        </button>
      </div>
    </header>

    <p v-if="error" class="error" role="alert">
      {{ error }} <button type="button" @click="load">重试</button>
    </p>

    <!-- 教师：新建班级折叠表单 -->
    <form v-if="isTeacher && showCreate" class="nb-panel inline-create" @submit.prevent="createClass">
      <div class="inline-field">
        <label for="new-class-name">班级名称</label>
        <input
          id="new-class-name"
          v-model="newClassName"
          type="text"
          maxlength="120"
          placeholder="例如：2026秋 · 软件工程 1 班（Vue 项目实训）"
          required
        />
      </div>
      <button type="button" class="nb-btn" @click="showCreate = false">取消</button>
      <button type="submit" class="nb-btn primary" :disabled="busy">确认创建</button>
    </form>

    <!-- 学生：邀请码入班 -->
    <form v-if="!isTeacher" class="nb-panel inline-create join-create" @submit.prevent="joinByCode">
      <div class="inline-field code-field">
        <label for="join-code">6 位班级邀请码</label>
        <input
          id="join-code"
          v-model="joinCode"
          type="text"
          maxlength="12"
          placeholder="例如：CL2688"
          class="mono code-input"
          required
        />
      </div>
      <button type="submit" class="nb-btn primary" :disabled="busy">加入班级</button>
    </form>

    <WorkspaceSkeleton v-if="loading" variant="list" :rows="3" label="正在读取班级列表…" />

    <div v-else-if="!classes.length" class="empty-box">
      <p>{{ isTeacher ? "尚未创建任何教学班。" : "尚未加入任何班级，向任课教师获取邀请码后可在上方输入加入。" }}</p>
      <button v-if="isTeacher" type="button" class="nb-btn primary" @click="showCreate = true">
        <Plus :size="15" aria-hidden="true" />新建班级
      </button>
    </div>

    <!-- 班级行列表 -->
    <ul v-else class="class-rows">
      <li v-for="cls in classes" :key="cls.id" class="class-item">
        <div class="class-row-main">
          <div class="class-info">
            <h2>{{ cls.name }}</h2>
            <p class="muted">
              <template v-if="isTeacher">
                学生 <b class="mono">{{ cls.student_count ?? 0 }}</b> 人 · 作业
                <b class="mono">{{ cls.assignment_count ?? 0 }}</b> 项
              </template>
              <template v-else>
                任课教师：{{ cls.teacher_name }} · 已发布作业
                <b class="mono">{{ cls.assignment_count ?? 0 }}</b> 项
              </template>
            </p>
          </div>

          <div class="class-actions">
            <template v-if="isTeacher">
              <button
                type="button"
                class="nb-btn sm quiet"
                :aria-expanded="activeMemberClassId === cls.id"
                @click="viewMembers(cls.id)"
              >
                名单 ({{ cls.student_count ?? 0 }})
              </button>
              <button
                type="button"
                class="nb-btn sm quiet"
                :aria-expanded="activeImportClassId === cls.id"
                @click="
                  activeImportClassId = activeImportClassId === cls.id ? '' : cls.id;
                  importResult = null;
                "
              >
                <Upload :size="13" aria-hidden="true" />导入学生
              </button>
              <button
                type="button"
                class="nb-btn sm quiet"
                :aria-expanded="activePoolClassId === cls.id"
                @click="openModelPool(cls.id)"
              >
                自查额度
              </button>
            </template>
            <RouterLink to="/assignments" class="nb-btn sm class-go-btn">
              查看作业 <ChevronRight :size="14" aria-hidden="true" />
            </RouterLink>
          </div>
        </div>

        <!-- 教师端独立邀请码功能条（收纳复制/换码/停用为 1 个认知组） -->
        <div v-if="isTeacher" class="invite-strip">
          <div class="invite-cell">
            <span class="xs muted">6 位入班邀请码</span>
            <template v-if="cls.invite_code && cls.invite_enabled">
              <code class="invite-code">{{ cls.invite_code }}</code>
            </template>
            <span v-else class="nb-tag mute">未启用</span>
          </div>
          <div class="invite-ops">
            <button
              v-if="cls.invite_code && cls.invite_enabled"
              type="button"
              class="nb-btn sm quiet"
              aria-label="复制邀请码"
              @click="copyInvite(cls.invite_code, cls.name)"
            >
              <Copy :size="13" aria-hidden="true" />复制
            </button>
            <button
              type="button"
              class="nb-btn sm quiet"
              :disabled="busy"
              @click="manageInvite(cls.id, { enabled: true, regenerate: !!cls.invite_code })"
            >
              <RefreshCw :size="13" aria-hidden="true" />
              {{ cls.invite_code && cls.invite_enabled ? "换码" : "启用邀请码" }}
            </button>
            <button
              v-if="cls.invite_code && cls.invite_enabled"
              type="button"
              class="nb-btn sm quiet invite-disable-btn"
              :disabled="busy"
              @click="manageInvite(cls.id, { enabled: false })"
            >
              停用
            </button>
          </div>
        </div>

        <!-- 学生端课程级授权行 -->
        <div v-if="!isTeacher" class="sub-drawer consent-bar">
          <div>
            <strong>本课程源码外发授权</strong>
            <span class="muted xs" style="margin-left: 8px">
              <template v-if="cls.teacherRecipient">
                接收模型：{{ cls.teacherRecipient.provider }} /
                <code>{{ cls.teacherRecipient.model }}</code> ·
                {{
                  cls.classAiConsentActive
                    ? "已开启，提交本班作业时自动允许教师生成候选意见"
                    : "开启后，本班后续提交自动允许教师生成候选意见（仍由教师复核签发）"
                }}
              </template>
              <template v-else>任课教师未配置模型，作业按人工流程评阅。</template>
            </span>
          </div>
          <button
            v-if="cls.teacherRecipient"
            type="button"
            class="nb-btn sm"
            :class="{ primary: !cls.classAiConsentActive }"
            :disabled="busy"
            @click="toggleClassAiConsent(cls)"
          >
            {{ cls.classAiConsentActive ? "撤销授权" : "开启授权" }}
          </button>
        </div>

        <!-- 教师展开区：共享自查额度 -->
        <div v-if="isTeacher && activePoolClassId === cls.id" class="sub-drawer">
          <h3>班级共享自查额度</h3>
          <p class="muted xs">
            未配置个人密钥的本班学生可使用教师模型自查，按日限流；已配个人密钥的学生仍使用自有配置。
          </p>
          <p v-if="!poolState" class="muted xs">正在读取配置…</p>
          <template v-else>
            <p v-if="!poolState.teacherModelReady" class="error">
              请先在「账号与模型」配置教师个人模型密钥。
            </p>
            <form class="pool-form" @submit.prevent="saveModelPool(cls.id)">
              <label class="course-check">
                <input
                  v-model="poolForm.enabled"
                  type="checkbox"
                  :disabled="!poolState.teacherModelReady"
                />
                启用共享额度（模型：<code>{{ poolState.teacherModel || "未配置" }}</code>）
              </label>
              <div class="pool-row">
                <label>
                  每生每日上限（次）
                  <input
                    v-model.number="poolForm.dailyLimitPerStudent"
                    type="number"
                    min="1"
                    max="50"
                    required
                  />
                </label>
                <label class="course-check">
                  <input v-model="poolForm.allowL3Code" type="checkbox" />
                  允许 L3 局部参考代码
                </label>
                <span class="muted xs mono">
                  今日已用 {{ poolState.todayUsage?.total_calls ?? 0 }} 次（{{
                    poolState.todayUsage?.active_students ?? 0
                  }}
                  人）
                </span>
                <button type="submit" class="nb-btn sm primary" :disabled="busy">保存</button>
              </div>
            </form>
          </template>
        </div>

        <!-- 教师展开区：批量导入学生 -->
        <div v-if="isTeacher && activeImportClassId === cls.id" class="sub-drawer">
          <h3>批量导入学生 · {{ cls.name }}</h3>
          <p class="muted xs">
            每行一条 <code>姓名,邮箱</code>，或选择 CSV 文件。未填密码时自动生成 14 位初始密码，导入后可下载凭条分发。
          </p>
          <input type="file" accept=".csv,.txt" @change="onCsvFile" />
          <textarea
            v-model="rawStudentLines"
            rows="4"
            placeholder="张三,zhangsan@edu.cn&#10;李四,lisi@edu.cn"
          />
          <div class="drawer-actions">
            <button type="button" class="nb-btn sm primary" :disabled="busy" @click="runBatchImport">
              <Check :size="14" aria-hidden="true" />开始导入
            </button>
            <template v-if="importResult">
              <span class="xs">
                新建 <b>{{ importResult.createdCount }}</b> 人 · 已有账号入班
                <b>{{ importResult.enrolledCount }}</b> 人
              </span>
              <button type="button" class="nb-btn sm" @click="downloadCredentialsCsv">
                <Download :size="14" aria-hidden="true" />下载初始密码凭条 CSV
              </button>
            </template>
          </div>
        </div>

        <!-- 教师展开区：学生行列表 -->
        <div v-if="isTeacher && activeMemberClassId === cls.id" class="sub-drawer">
          <p v-if="membersLoading" class="muted xs">正在读取成员名单…</p>
          <p v-else-if="!members.length" class="muted xs">当前班级暂无学生。</p>
          <ul v-else class="member-rows">
            <li v-for="m in members" :key="m.id">
              <strong>{{ m.name }}</strong>
              <span class="mono muted xs">{{ m.email }}</span>
            </li>
          </ul>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.inline-create {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: var(--sp-3);
  padding: var(--sp-4);
  margin-bottom: var(--sp-5);
}
.inline-field {
  flex: 1 1 260px;
}
.join-create {
  max-width: 440px;
}
.code-field {
  flex: 1 1 200px;
  max-width: 240px;
}
.code-input {
  text-transform: uppercase;
  letter-spacing: 0.12em;
}
.empty-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-3);
  padding: var(--sp-5);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  color: var(--ink-2);
}

.class-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  overflow: hidden;
}
.class-item + .class-item {
  border-top: 1px solid var(--rule-strong);
}
.class-row-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-4);
  padding: 16px var(--sp-5);
}
.class-info {
  flex: 1 1 240px;
  min-width: 0;
}
.class-info h2 {
  font-size: var(--fs-16);
  margin: 0 0 5px;
}
.class-info p {
  margin: 0;
  font-size: var(--fs-13);
}
.class-info b {
  color: var(--ink);
}

.class-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}
.class-actions .nb-btn.sm {
  min-height: 34px;
  padding: 0 12px;
}
.class-actions .nb-btn.sm[aria-expanded="true"] {
  background: var(--sheet-2);
  color: var(--pen);
  border-color: var(--rule-strong);
}
.class-go-btn {
  color: var(--pen);
  background: var(--pen-tint);
  border-color: color-mix(in srgb, var(--pen) 28%, var(--rule-strong));
}
.class-go-btn:hover {
  background: color-mix(in srgb, var(--pen) 14%, var(--sheet));
}

.invite-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 9px var(--sp-5);
  border-top: 1px solid var(--rule);
  background: color-mix(in srgb, var(--sheet-2) 60%, var(--sheet));
}
.invite-cell {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.invite-code {
  padding: 3px 10px;
  border-radius: var(--r-tag);
  border: 0;
  background: var(--pen-tint);
  color: var(--pen);
  font-size: var(--fs-13);
  font-weight: 700;
  letter-spacing: 0.14em;
  box-shadow: none;
}
.invite-ops {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.invite-disable-btn {
  color: var(--red);
}
.invite-disable-btn:hover:not(:disabled) {
  color: var(--red);
  background: var(--red-tint);
}

.sub-drawer {
  padding: 14px var(--sp-5);
  border-top: 1px solid var(--rule);
  background: var(--sheet-2);
  display: grid;
  gap: 10px;
}
.sub-drawer h3 {
  margin: 0;
  font-size: var(--fs-14);
}
.consent-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.pool-form {
  display: grid;
  gap: 8px;
}
.pool-row {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 14px;
}
.pool-row input[type="number"] {
  width: 96px;
  min-height: 34px;
}
.drawer-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.member-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet);
}
.member-rows li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--rule);
  font-size: var(--fs-13);
}
.member-rows li:last-child {
  border-bottom: 0;
}
.xs {
  font-size: var(--fs-12);
}
</style>
