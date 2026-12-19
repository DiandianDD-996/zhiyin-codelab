<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Command,
  Compass,
  Contrast,
  FileText,
  FlaskConical,
  LogOut,
  Moon,
  Palette,
  Search,
  SlidersHorizontal,
  Sun,
  Users,
} from "lucide-vue-next";
import { useSession } from "../../api";
import {
  applyColorConfig,
  getColorConfig,
  getLatestSynthesis,
  getResolvedTheme,
  toggleLightDark,
} from "../../glass/theme";

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  openChroma: [];
}>();

const router = useRouter();
const session = useSession();
const query = ref("");
const activeIdx = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);
const dialogRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
let prevActiveEl: HTMLElement | null = null;

interface PaletteCommand {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  keywords: string;
  icon: unknown;
  swatch?: string;
  shortcut?: string;
  run: () => void | Promise<unknown>;
}

const isTeacher = computed(() => session.user?.role === "teacher");
const isTrial = computed(() => session.teacherTrial);

const allCommands = computed<PaletteCommand[]>(() => {
  const cmds: PaletteCommand[] = [];

  if (session.businessVersion === 2) {
    cmds.push({
      id: "nav-assignments",
      group: "工作台导航",
      title: "前往课程作业",
      subtitle: "查看全班作业台账与三阶段流转看板",
      keywords: "assignments zuoye 课程 作业 看板 列表",
      icon: BookOpen,
      run: () => router.push("/assignments"),
    });
  }
  if (session.businessVersion === 2 && !isTrial.value) {
    cmds.push({
      id: "nav-classes",
      group: "工作台导航",
      title: "前往班级管理",
      subtitle: "管理教学班、学生名单与邀请码",
      keywords: "classes banji 班级 成员 邀请码",
      icon: Users,
      run: () => router.push("/classes"),
    });
  }
  if (session.businessVersion === 2 && isTeacher.value && !isTrial.value) {
    cmds.push({
      id: "nav-analytics",
      group: "工作台导航",
      title: "前往学情诊断",
      subtitle: "查看全班达成分布、热力矩阵与课堂讲评提纲",
      keywords: "analytics xueqing 学情 诊断 热力 矩阵 讲评 投影",
      icon: BarChart3,
      run: () => router.push("/teacher/analytics"),
    });
  }
  if (!isTrial.value) {
    cmds.push(
      {
        id: "nav-tasks",
        group: "工作台导航",
        title: "前往实训任务",
        subtitle: "开放项目与固定模板验收任务",
        keywords: "tasks shixun 实训 任务 矩阵",
        icon: FlaskConical,
        run: () => router.push("/tasks"),
      },
      {
        id: "nav-projects",
        group: "工作台导航",
        title: "前往 AI 项目解读",
        subtitle: "导入项目源码生成架构导读与证据链路",
        keywords: "projects xiangmu 项目 解读 源码 ai",
        icon: FileText,
        run: () => router.push("/projects"),
      },
    );
  }
  cmds.push(
    {
      id: "nav-settings",
      group: "工作台导航",
      title: isTrial.value ? "前往账号与外观" : "前往账号与模型",
      subtitle: "管理个人模型密钥与配色偏好",
      keywords: "settings shezhi 设置 账号 模型 外观 主题",
      icon: SlidersHorizontal,
      run: () => router.push("/settings"),
    },
    {
      id: "nav-welcome",
      group: "工作台导航",
      title: "打开公开产品首屏",
      subtitle: "预览批改流程演示与系统承诺边界",
      keywords: "welcome home 首页 欢迎 公开",
      icon: Compass,
      run: () => router.push("/welcome"),
    },
  );

  // 外观与配色动作
  const isPaper = getResolvedTheme() === "paper";
  const cfg = getColorConfig();
  const centerOrigin = {
    x: Math.round(window.innerWidth / 2),
    y: Math.round(window.innerHeight * 0.25),
  };

  cmds.push(
    {
      id: "theme-toggle",
      group: "外观与配色",
      title: isPaper ? "切换到夜间模式" : "切换到日间模式",
      subtitle: "切换深色黑曜底面或浅色纸面",
      keywords: "dark light theme 夜间 日间 暗色 亮色 主题",
      icon: isPaper ? Moon : Sun,
      run: () => {
        toggleLightDark(centerOrigin);
      },
    },
    {
      id: "theme-chroma-popover",
      group: "外观与配色",
      title: "打开主题配色台",
      subtitle: "切换主题色轴（玄青光谱 / 松烟墨韵 / 孔雀苍青 / 钛金石墨）或微调色相",
      keywords: "palette chroma oklch 光谱 调色 配色 色相 主题 色轴",
      icon: Palette,
      swatch: getLatestSynthesis().audit.primaryHex,
      run: () => {
        emit("openChroma");
      },
    },
    {
      id: "theme-contrast-toggle",
      group: "外观与配色",
      title: cfg.contrast === "crisp" ? "恢复标准柔和对比" : "开启高对比模式",
      subtitle: "增强边框与文字对比清晰度",
      keywords: "contrast gaoduibi 反差 高对比 对比度 无障碍",
      icon: Contrast,
      run: () => {
        applyColorConfig(
          { contrast: cfg.contrast === "crisp" ? "balanced" : "crisp" },
          { origin: centerOrigin, animate: true },
        );
      },
    },
  );

  cmds.push({
    id: "session-logout",
    group: "账号会话",
    title: "退出当前登录账号",
    subtitle: session.user?.email,
    keywords: "logout exit signout 退出 注销 切换账号",
    icon: LogOut,
    run: () => session.logout(),
  });

  return cmds;
});

const filteredCommands = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return allCommands.value;
  return allCommands.value.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      (c.subtitle?.toLowerCase().includes(q) ?? false) ||
      c.group.toLowerCase().includes(q) ||
      c.keywords.toLowerCase().includes(q),
  );
});

const groupedCommands = computed(() => {
  const groups = new Map<string, { name: string; items: Array<PaletteCommand & { flatIndex: number }> }>();
  filteredCommands.value.forEach((cmd, idx) => {
    let bucket = groups.get(cmd.group);
    if (!bucket) {
      bucket = { name: cmd.group, items: [] };
      groups.set(cmd.group, bucket);
    }
    bucket.items.push({ ...cmd, flatIndex: idx });
  });
  return Array.from(groups.values());
});

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      prevActiveEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      query.value = "";
      activeIdx.value = 0;
      await nextTick();
      inputRef.value?.focus();
    } else if (prevActiveEl?.isConnected) {
      prevActiveEl.focus({ preventScroll: true });
      prevActiveEl = null;
    }
  },
  { immediate: true },
);

watch(filteredCommands, (list) => {
  if (activeIdx.value >= list.length) {
    activeIdx.value = Math.max(0, list.length - 1);
  }
});

function scrollActiveIntoView() {
  nextTick(() => {
    const el = listRef.value?.querySelector(`[data-cmd-idx="${activeIdx.value}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest" });
  });
}

function executeCommand(cmd: PaletteCommand) {
  emit("close");
  void cmd.run();
}

function onInputKeydown(e: KeyboardEvent) {
  const total = filteredCommands.value.length;
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
    return;
  }
  if (!total) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    activeIdx.value = (activeIdx.value + 1) % total;
    scrollActiveIntoView();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    activeIdx.value = (activeIdx.value - 1 + total) % total;
    scrollActiveIntoView();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const chosen = filteredCommands.value[activeIdx.value];
    if (chosen) executeCommand(chosen);
  }
}

function onGlobalEsc(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
    return;
  }
  if (e.key === "Tab" && dialogRef.value) {
    const focusables = Array.from(
      dialogRef.value.querySelectorAll<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

onMounted(() => {
  document.addEventListener("keydown", onGlobalEsc);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onGlobalEsc);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="cmd-fade">
      <div
        v-if="open"
        class="cmd-backdrop"
        role="presentation"
        @pointerdown.self="emit('close')"
      >
        <section
          ref="dialogRef"
          class="cmd-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="全局命令面板"
        >
          <div class="cmd-search-bar">
            <Search :size="16" class="cmd-search-icon" aria-hidden="true" />
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              class="cmd-input nb-bare-input"
              role="combobox"
              aria-expanded="true"
              aria-controls="cmd-palette-list"
              :aria-activedescendant="filteredCommands[activeIdx] ? `cmd-opt-${filteredCommands[activeIdx].id}` : undefined"
              placeholder="输入页面、配色或动作名称（如：学情、夜间、设置）…"
              @keydown="onInputKeydown"
            />
            <kbd class="cmd-esc">Esc</kbd>
          </div>

          <div id="cmd-palette-list" ref="listRef" class="cmd-list" role="listbox" aria-label="可用命令">
            <p v-if="!filteredCommands.length" class="cmd-empty">
              未找到匹配「{{ query }}」的命令。
            </p>
            <div v-for="group in groupedCommands" :key="group.name" class="cmd-group">
              <div class="cmd-group-title">{{ group.name }}</div>
              <button
                v-for="item in group.items"
                :id="`cmd-opt-${item.id}`"
                :key="item.id"
                type="button"
                role="option"
                :aria-selected="activeIdx === item.flatIndex"
                :data-cmd-idx="item.flatIndex"
                class="cmd-item"
                :class="{ 'is-active': activeIdx === item.flatIndex }"
                @mouseenter="activeIdx = item.flatIndex"
                @click="executeCommand(item)"
              >
                <span v-if="item.swatch" class="cmd-swatch" :style="{ background: item.swatch }" aria-hidden="true" />
                <component :is="item.icon" v-else :size="15" class="cmd-item-icon" aria-hidden="true" />
                <span class="cmd-item-copy">
                  <strong>{{ item.title }}</strong>
                  <small v-if="item.subtitle">{{ item.subtitle }}</small>
                </span>
                <kbd v-if="item.shortcut" class="cmd-kbd mono">{{ item.shortcut }}</kbd>
                <ArrowRight v-else class="cmd-go" :size="14" aria-hidden="true" />
              </button>
            </div>
          </div>

          <footer class="cmd-foot">
            <span><Command :size="12" aria-hidden="true" /> 全局命令台</span>
            <span class="cmd-hints">↑↓ 选择 · Enter 执行 · Esc 关闭</span>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.cmd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 110;
  background: rgb(10 20 28 / 0.44);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  display: grid;
  justify-items: center;
  align-items: start;
  padding: min(6vh, 42px) 16px 24px;
}

.cmd-dialog {
  width: min(580px, 100%);
  max-height: min(88vh, 760px);
  display: flex;
  flex-direction: column;
  background: var(--sheet);
  color: var(--ink);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
}

.cmd-search-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--rule);
  background: var(--sheet);
}

.cmd-search-icon {
  color: var(--pen);
  flex: none;
}

.cmd-search-bar:focus-within {
  box-shadow: inset 0 -2px 0 var(--pen);
}

.cmd-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  min-height: 34px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--fs-14);
  padding: 0;
  outline: none;
  box-shadow: none;
}
.cmd-input:focus-visible,
.cmd-input:focus {
  outline: none;
}
.cmd-input::placeholder {
  color: var(--ink-3);
}

.cmd-esc,
.cmd-kbd {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--rule-strong);
  background: var(--sheet-2);
  color: var(--ink-2);
  line-height: 1.3;
  flex: none;
}

.cmd-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 8px;
}

.cmd-empty {
  margin: 0;
  padding: 28px 16px;
  text-align: center;
  font-size: var(--fs-13);
  color: var(--ink-3);
}

.cmd-group + .cmd-group {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--rule);
}

.cmd-group-title {
  padding: 2px 10px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-3);
  letter-spacing: 0.02em;
}

.cmd-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 5px 10px;
  border-radius: var(--r-ctl);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms var(--ease), border-color 120ms var(--ease);
}

.cmd-item.is-active {
  background: var(--pen-tint);
  border-color: color-mix(in srgb, var(--pen) 32%, transparent);
}

.cmd-item-icon {
  color: var(--ink-2);
  flex: none;
}

.cmd-item.is-active .cmd-item-icon {
  color: var(--pen);
}

.cmd-swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--ink) 20%, transparent);
}

.cmd-item-copy {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cmd-item-copy strong {
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--ink);
  line-height: 1.3;
}

.cmd-item-copy small {
  font-size: 12px;
  color: var(--ink-3);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cmd-go {
  color: var(--ink-3);
  flex: none;
  opacity: 0;
  transition: opacity 120ms var(--ease), transform 120ms var(--ease);
}

.cmd-item.is-active .cmd-go {
  opacity: 1;
  color: var(--pen);
  transform: translateX(2px);
}

.cmd-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 16px;
  border-top: 1px solid var(--rule);
  background: var(--sheet-2);
  font-size: 12px;
  color: var(--ink-2);
}
.cmd-hints {
  font-family: var(--font-mono);
  font-size: 12px;
}
@media (max-width: 760px) {
  .cmd-input {
    font-size: 16px;
  }
}

.cmd-foot > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.cmd-fade-enter-active,
.cmd-fade-leave-active {
  transition: opacity 160ms var(--ease);
}
.cmd-fade-enter-active .cmd-dialog,
.cmd-fade-leave-active .cmd-dialog {
  transition:
    transform 200ms var(--ease-expo),
    opacity 160ms var(--ease);
}
.cmd-fade-enter-from,
.cmd-fade-leave-to {
  opacity: 0;
}
.cmd-fade-enter-from .cmd-dialog,
.cmd-fade-leave-to .cmd-dialog {
  opacity: 0;
  transform: translateY(-10px) scale(0.98);
}
</style>
