<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useSession } from "./api";
import RouteLoadError from "./components/RouteLoadError.vue";
import GlobalToast from "./components/GlobalToast.vue";
import WorkspaceSkeleton from "./components/WorkspaceSkeleton.vue";
import GlThemeSwitcher from "./components/glass/GlThemeSwitcher.vue";
import { useBreadcrumb, type BreadcrumbItem } from "./composables/useBreadcrumb";
import { accountDisplayName } from "./lib/account-display";
import {
  getResolvedTheme,
  getLatestSynthesis,
  onThemeChange,
  toggleLightDark,
  type ResolvedTheme,
} from "./glass/theme";
import {
  BookOpen,
  LogOut,
  FlaskConical,
  SlidersHorizontal,
  Sun,
  Moon,
  FileText,
  Users,
  BarChart3,
  Palette,
  Search,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  MoreHorizontal,
} from "lucide-vue-next";

const Login = defineAsyncComponent({
  loader: () => import("./views/Login.vue"),
  errorComponent: RouteLoadError,
});

const loadCommandPalette = () => import("./components/glass/GlCommandPalette.vue");
const GlCommandPalette = defineAsyncComponent({
  loader: loadCommandPalette,
});

const s = useSession();
const route = useRoute();
const router = useRouter();
const { customCrumbs, clearBreadcrumbs } = useBreadcrumb();

const trialRouteAllowed = computed(
  () =>
    !s.teacherTrial ||
    /^\/(assignments|course-tasks|course-submissions|settings)(\/|$)/.test(route.path),
);
watch(
  [() => s.teacherTrial, () => route.path],
  () => {
    if (!trialRouteAllowed.value) void router.replace("/assignments");
  },
  { immediate: true },
);
watch(
  () => route.path,
  () => {
    clearBreadcrumbs();
    chromaOpen.value = false;
    paletteOpen.value = false;
    mobileMoreOpen.value = false;
  },
);

const routeLoading = ref(false);
const removeBeforeHook = router.beforeEach((to, from) => {
  if (to.path !== from.path) routeLoading.value = true;
});
const removeAfterHook = router.afterEach(() => {
  routeLoading.value = false;
});
const removeErrorHook = router.onError(() => {
  routeLoading.value = false;
});

const home = computed(() => (s.teacherTrial ? "/assignments" : "/"));
const settingsLabel = computed(() => (s.teacherTrial ? "账号与外观" : "账号与模型"));

watch(
  () => s.user?.role,
  (role) => {
    document.body.dataset.role = role ?? "teacher";
  },
  { immediate: true },
);

const displayName = computed(() => accountDisplayName(s.user?.name));
const roleLabel = computed(() => (s.user?.role === "teacher" ? "教师" : "学生"));
const accountSubline = computed(() => {
  if (!s.user) return "";
  return displayName.value === roleLabel.value ? `${roleLabel.value} · ${s.user.email}` : roleLabel.value;
});

const inCoursework = computed(() =>
  /^\/(assignments|course-tasks|course-submissions)(\/|$)/.test(route.path),
);
const inTasks = computed(
  () => route.path === "/" || /^\/(tasks|runs|publications|legacy)(\/|$)/.test(route.path),
);
const isFullBleed = computed(() => /^\/course-tasks\/[^/]+\/grade(\/|$)/.test(route.path));
const viewportWidth = ref(typeof window !== "undefined" ? window.innerWidth : 1440);
const railUserOverride = ref<boolean | null>(null);
const railMini = computed(() => {
  if (viewportWidth.value <= 760) return false;
  if (railUserOverride.value !== null) return railUserOverride.value;
  return isFullBleed.value && viewportWidth.value <= 1480;
});
watch(isFullBleed, () => {
  railUserOverride.value = null;
});
function toggleRail() {
  railUserOverride.value = !railMini.value;
}
const mobileMoreOpen = ref(false);

const fallbackCrumbs = computed<BreadcrumbItem[]>(() => {
  const p = route.path;
  if (p === "/assignments") return [{ label: "课程作业" }];
  if (p.startsWith("/assignments/"))
    return [{ label: "课程作业", to: "/assignments" }, { label: "作业详情" }];
  if (isFullBleed.value)
    return [{ label: "课程作业", to: "/assignments" }, { label: "任务批改" }];
  if (p.startsWith("/course-tasks/"))
    return [{ label: "课程作业", to: "/assignments" }, { label: "任务详情" }];
  if (p.startsWith("/course-submissions/"))
    return [{ label: "课程作业", to: "/assignments" }, { label: "提交详情" }];
  if (p.startsWith("/classes")) return [{ label: "班级管理" }];
  if (p.startsWith("/teacher/analytics")) return [{ label: "学情诊断" }];
  if (p === "/projects") return [{ label: "AI 项目解读" }];
  if (p.startsWith("/projects/"))
    return [{ label: "AI 项目解读", to: "/projects" }, { label: "项目报告" }];
  if (p === "/" || p === "/tasks") return [{ label: "实训任务" }];
  if (p.includes("/tasks/"))
    return [{ label: "实训任务", to: "/tasks" }, { label: "任务与提交" }];
  if (p === "/settings") return [{ label: settingsLabel.value }];
  if (inTasks.value) return [{ label: "实训任务", to: "/tasks" }, { label: "验收报告" }];
  return [{ label: "页面不可用" }];
});

const breadcrumbs = computed(() => customCrumbs.value ?? fallbackCrumbs.value);

const resolvedTheme = ref<ResolvedTheme>(getResolvedTheme());
const lightMode = computed(() => resolvedTheme.value === "paper");
const activePrimaryHex = ref(getLatestSynthesis().audit.primaryHex);
const chromaOpen = ref(false);
const paletteOpen = ref(false);
const popoverWrapRef = ref<HTMLElement | null>(null);

function onToggleTheme(event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  toggleLightDark(
    rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined,
  );
  resolvedTheme.value = getResolvedTheme();
}

function onDocPointerDown(e: PointerEvent) {
  if (!chromaOpen.value) return;
  const wrap = popoverWrapRef.value;
  if (wrap && !wrap.contains(e.target as Node)) {
    chromaOpen.value = false;
  }
}

function onDocKeyDown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    if (!s.user || route.meta.public) return;
    e.preventDefault();
    chromaOpen.value = false;
    paletteOpen.value = !paletteOpen.value;
    return;
  }
  if (e.key === "Escape") {
    if (chromaOpen.value) chromaOpen.value = false;
    if (mobileMoreOpen.value) mobileMoreOpen.value = false;
  }
}

onMounted(() => s.load());
const scrolled = ref(false);
const syncScrolled = () => {
  scrolled.value = window.scrollY > 8;
};
const syncViewport = () => {
  viewportWidth.value = window.innerWidth;
};
let stopThemeListen: (() => void) | undefined;
onMounted(() => {
  syncScrolled();
  syncViewport();
  window.addEventListener("scroll", syncScrolled, { passive: true });
  window.addEventListener("resize", syncViewport, { passive: true });
  document.addEventListener("pointerdown", onDocPointerDown);
  document.addEventListener("keydown", onDocKeyDown);
  stopThemeListen = onThemeChange((_p, _id, syn) => {
    resolvedTheme.value = getResolvedTheme();
    if (syn) activePrimaryHex.value = syn.audit.primaryHex;
  });
});
onBeforeUnmount(() => {
  removeBeforeHook();
  removeAfterHook();
  removeErrorHook();
  window.removeEventListener("scroll", syncScrolled);
  window.removeEventListener("resize", syncViewport);
  document.removeEventListener("pointerdown", onDocPointerDown);
  document.removeEventListener("keydown", onDocKeyDown);
  stopThemeListen?.();
});
</script>

<template>
  <a href="#main-content" class="skip-link">跳转到主要内容</a>
  <GlobalToast />
  <RouterView v-if="route.meta.public" />
  <WorkspaceSkeleton v-else-if="!s.ready" variant="shell" label="正在加载工作台…" />
  <main v-else-if="s.loadError" id="main-content" class="loading" tabindex="-1">
    <section
      class="login-card"
      aria-labelledby="connection-title"
      :aria-busy="s.loading"
    >
      <h1 id="connection-title">工作台暂时无法连接</h1>
      <p role="alert">{{ s.loadError }}</p>
      <p class="muted">恢复连接后会重新读取当前账号，无需重新上传项目。</p>
      <button class="primary" :disabled="s.loading" @click="s.load()">
        {{ s.loading ? "正在重试…" : "重试连接" }}
      </button>
      <RouterLink to="/welcome">先了解 CodeLab 是做什么的</RouterLink>
    </section>
  </main>
  <Login v-else-if="!s.user" embedded />
  <div
    v-else
    class="workspace"
    :class="{ 'teacher-trial': s.teacherTrial, 'is-grading-bleed': isFullBleed, 'is-rail-mini': railMini }"
  >
    <aside class="sidebar">
      <RouterLink :to="home" class="brand" title="知因 CodeLab">
        <span class="brand-mark" aria-hidden="true"></span>
        <span class="brand-word">
          <span>知因 CodeLab</span>
          <small class="brand-sub">{{ s.user.role === "teacher" ? "教师评阅舱" : "实训学习舱" }}</small>
        </span>
      </RouterLink>

      <nav v-sliding-pill="{ variant: 'sidebar' }" aria-label="工作台主导航">
        <p class="nav-caption">
          {{ s.user.role === "teacher" ? "教学与复核" : "课程与提交" }}
        </p>
        <RouterLink
          v-if="s.businessVersion === 2"
          to="/assignments"
          class="nav-item"
          title="课程作业"
          :aria-current="inCoursework ? 'page' : undefined"
        >
          <BookOpen aria-hidden="true" :size="16" /><span class="nav-label">课程作业</span>
        </RouterLink>
        <RouterLink
          v-if="s.businessVersion === 2 && !s.teacherTrial"
          to="/classes"
          class="nav-item"
          title="班级管理"
          :aria-current="route.path.startsWith('/classes') ? 'page' : undefined"
        >
          <Users aria-hidden="true" :size="16" /><span class="nav-label">班级管理</span>
        </RouterLink>
        <RouterLink
          v-if="s.businessVersion === 2 && s.user.role === 'teacher' && !s.teacherTrial"
          to="/teacher/analytics"
          class="nav-item"
          title="学情诊断"
          :aria-current="route.path.startsWith('/teacher/analytics') ? 'page' : undefined"
        >
          <BarChart3 aria-hidden="true" :size="16" /><span class="nav-label">学情诊断</span>
        </RouterLink>
        <RouterLink
          v-if="!s.teacherTrial"
          to="/"
          class="nav-item"
          title="实训任务"
          :aria-current="inTasks ? 'page' : undefined"
        >
          <FlaskConical aria-hidden="true" :size="16" /><span class="nav-label">实训任务</span>
        </RouterLink>

        <p v-if="!s.teacherTrial" class="nav-caption">源码与个人配置</p>
        <RouterLink
          v-if="!s.teacherTrial"
          to="/projects"
          class="nav-item"
          title="AI 项目解读"
          :aria-current="route.path.startsWith('/projects') ? 'page' : undefined"
        >
          <FileText aria-hidden="true" :size="16" /><span class="nav-label">AI 项目解读</span>
        </RouterLink>
        <RouterLink
          to="/settings"
          class="nav-item"
          :title="settingsLabel"
          :aria-current="route.path === '/settings' ? 'page' : undefined"
        >
          <SlidersHorizontal aria-hidden="true" :size="16" /><span class="nav-label">{{ settingsLabel }}</span>
        </RouterLink>
      </nav>

      <div class="account">
        <div class="avatar" aria-hidden="true">{{ displayName.slice(0, 1) }}</div>
        <div class="account-who">
          <strong>{{ displayName }}</strong>
          <small :title="accountSubline">{{ accountSubline }}</small>
        </div>
        <button
          type="button"
          class="icon-button"
          aria-label="退出登录"
          title="退出登录"
          :disabled="s.loggingOut || s.authenticating"
          :aria-busy="s.loggingOut"
          @click="s.logout"
        >
          <LogOut aria-hidden="true" :size="16" />
        </button>
      </div>
    </aside>

    <div class="workspace-main">
      <header class="topbar" :class="{ 'is-scrolled': scrolled }">
        <div v-if="routeLoading" class="route-progress" role="progressbar" aria-label="页面加载中" />
        <div class="topbar-left">
          <button
            type="button"
            class="icon-button rail-toggle-btn"
            :aria-label="railMini ? '展开左侧导航栏' : '收起左侧导航栏'"
            :title="railMini ? '展开导航栏' : '收起导航栏以获得更宽阅读区'"
            @click="toggleRail"
          >
            <PanelLeftOpen v-if="railMini" :size="16" aria-hidden="true" />
            <PanelLeftClose v-else :size="16" aria-hidden="true" />
          </button>
          <nav class="topbar-path" aria-label="位置">
            <template v-for="(item, idx) in breadcrumbs" :key="idx">
              <span v-if="idx > 0" class="crumb-sep" aria-hidden="true">/</span>
              <RouterLink v-if="item.to && idx < breadcrumbs.length - 1" :to="item.to">
                {{ item.label }}
              </RouterLink>
              <strong v-else>{{ item.label }}</strong>
            </template>
          </nav>
        </div>

        <div class="topbar-right">
          <!-- 全局命令面板入口（Ctrl+K / ⌘K） -->
          <button
            type="button"
            class="cmd-trigger"
            aria-label="打开全局命令面板"
            title="全局命令面板（Ctrl+K）"
            @mouseenter="loadCommandPalette"
            @focus="loadCommandPalette"
            @click="chromaOpen = false; paletteOpen = true"
          >
            <Search :size="14" aria-hidden="true" />
            <span class="cmd-trigger-label">快捷命令</span>
            <kbd class="cmd-trigger-kbd mono">Ctrl K</kbd>
          </button>

          <!-- 实时 OKLCH 光谱调色台快捷浮层 -->
          <div ref="popoverWrapRef" class="chroma-pop-wrap">
            <button
              type="button"
              class="chroma-trigger"
              :aria-expanded="chromaOpen"
              aria-label="打开实时光谱调色台"
              title="OKLCH 实时光谱调色台"
              @click="chromaOpen = !chromaOpen"
            >
              <span class="chroma-orb" :style="{ background: activePrimaryHex }" aria-hidden="true" />
              <Palette :size="15" aria-hidden="true" />
              <span class="chroma-trigger-label">光谱</span>
            </button>

            <Transition name="chroma-pop">
              <div
                v-if="chromaOpen"
                class="chroma-popover"
                role="dialog"
                aria-label="实时光谱调色台"
              >
                <div class="chroma-popover-head">
                  <strong>外观与光谱配色</strong>
                  <button
                    type="button"
                    class="close-pop"
                    aria-label="关闭光谱调色台"
                    @click="chromaOpen = false"
                  >
                    <X :size="15" aria-hidden="true" />
                  </button>
                </div>
                <GlThemeSwitcher variant="popover" />
              </div>
            </Transition>
            <div v-if="chromaOpen" class="chroma-mobile-backdrop" aria-hidden="true" @click="chromaOpen = false" />
          </div>

          <button
            type="button"
            class="icon-button theme-toggle"
            :aria-label="lightMode ? '切换到夜间' : '切换到日间'"
            :title="lightMode ? '切换到夜间 · 黑曜棱镜' : '切换到日间 · 玄青光谱'"
            @click="onToggleTheme"
          >
            <Transition name="theme-icon" mode="out-in">
              <Moon v-if="lightMode" key="moon" aria-hidden="true" :size="16" />
              <Sun v-else key="sun" aria-hidden="true" :size="16" />
            </Transition>
          </button>
          <button
            type="button"
            class="mobile-logout icon-button"
            aria-label="退出登录"
            :disabled="s.loggingOut || s.authenticating"
            :aria-busy="s.loggingOut"
            @click="s.logout"
          >
            <LogOut aria-hidden="true" :size="16" />
          </button>
        </div>
      </header>

      <nav class="mobile-workspace-nav" aria-label="工作台导航">
        <RouterLink
          v-if="s.businessVersion === 2"
          to="/assignments"
          :aria-current="inCoursework ? 'page' : undefined"
        >课程作业</RouterLink>
        <RouterLink
          v-if="s.businessVersion === 2 && !s.teacherTrial"
          to="/classes"
          :aria-current="route.path.startsWith('/classes') ? 'page' : undefined"
        >班级</RouterLink>
        <RouterLink
          v-if="s.businessVersion === 2 && s.user.role === 'teacher' && !s.teacherTrial"
          to="/teacher/analytics"
          :aria-current="route.path.startsWith('/teacher/analytics') ? 'page' : undefined"
        >学情诊断</RouterLink>
        <RouterLink
          v-else-if="!s.teacherTrial"
          to="/projects"
          :aria-current="route.path.startsWith('/projects') ? 'page' : undefined"
        >项目解读</RouterLink>
        <RouterLink
          v-if="s.teacherTrial"
          to="/settings"
          :aria-current="route.path === '/settings' ? 'page' : undefined"
        >{{ settingsLabel }}</RouterLink>
        <button
          v-else
          type="button"
          class="mobile-more-trigger"
          :aria-expanded="mobileMoreOpen"
          aria-controls="mobile-more-sheet"
          @click="mobileMoreOpen = !mobileMoreOpen"
        >
          <MoreHorizontal :size="16" aria-hidden="true" />
          <span>更多</span>
        </button>
      </nav>

      <div v-if="mobileMoreOpen" class="mobile-more-backdrop" @click="mobileMoreOpen = false" />
      <div v-if="mobileMoreOpen" id="mobile-more-sheet" class="mobile-more-sheet" role="dialog" aria-label="更多导航入口">
        <RouterLink to="/tasks" :aria-current="inTasks ? 'page' : undefined" @click="mobileMoreOpen = false">
          <FlaskConical :size="16" aria-hidden="true" />实训任务
        </RouterLink>
        <RouterLink
          v-if="s.user.role === 'teacher'"
          to="/projects"
          :aria-current="route.path.startsWith('/projects') ? 'page' : undefined"
          @click="mobileMoreOpen = false"
        >
          <FileText :size="16" aria-hidden="true" />AI 项目解读
        </RouterLink>
        <RouterLink to="/settings" :aria-current="route.path === '/settings' ? 'page' : undefined" @click="mobileMoreOpen = false">
          <SlidersHorizontal :size="16" aria-hidden="true" />{{ settingsLabel }}
        </RouterLink>
      </div>

      <main id="main-content" tabindex="-1" class="content" :class="{ 'is-bleed': isFullBleed }">
        <div v-if="s.loggingOut" class="session-notice" role="status">
          正在退出登录…
        </div>
        <div v-else-if="s.logoutError" class="session-notice" role="alert">
          <p>{{ s.logoutError }}</p>
          <button type="button" @click="s.logout">重试退出</button>
        </div>
        <RouterView v-if="trialRouteAllowed" v-slot="{ Component }">
          <Transition name="gl-page" mode="out-in">
            <div class="gl-page-view" :key="$route.fullPath">
              <component :is="Component" />
            </div>
          </Transition>
        </RouterView>
      </main>
    </div>

    <GlCommandPalette
      :open="paletteOpen"
      @close="paletteOpen = false"
      @open-chroma="chromaOpen = true"
    />
  </div>
</template>

<style scoped>
.brand-word {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
  gap: 2px;
}
.workspace.is-rail-mini .brand-word,
.workspace.is-rail-mini .account-who {
  display: none;
}
.brand-sub {
  font-size: 11px;
  font-weight: 500;
  color: var(--on-cover-2);
}
.crumb-sep {
  opacity: 0.48;
}
.session-notice {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 16px;
  border: 1px solid var(--amber);
  border-radius: var(--r-ctl);
  background: var(--amber-tint);
  color: var(--ink);
}
.session-notice p {
  flex: 1 1 16rem;
  margin: 0;
}
.topbar-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.rail-toggle-btn {
  flex: none;
}
.route-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--pen), transparent) 0 0 / 45% 100% no-repeat;
  animation: nb-loading-bar 1.1s var(--ease) infinite;
  pointer-events: none;
}
.topbar-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.cmd-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  min-height: 38px;
  padding: 0 10px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  color: var(--ink-3);
  font-size: var(--fs-13);
  font-weight: 500;
}
.cmd-trigger:hover {
  color: var(--ink);
  border-color: var(--control);
  background: var(--sheet-2);
}
.cmd-trigger-kbd {
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--rule-strong);
  background: var(--sheet-2);
  color: var(--ink-3);
  line-height: 1.3;
}
@media (max-width: 760px) {
  .rail-toggle-btn {
    display: none;
  }
  .cmd-trigger-label,
  .cmd-trigger-kbd {
    display: none;
  }
  .cmd-trigger {
    width: 44px;
    height: 44px;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    justify-content: center;
  }
}

.chroma-pop-wrap {
  position: relative;
}
.chroma-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  min-height: 38px;
  padding: 0 11px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  color: var(--ink-2);
  font-size: var(--fs-13);
  font-weight: 600;
}
.chroma-trigger:hover {
  background: var(--sheet-2);
  color: var(--ink);
  border-color: var(--control);
}
.chroma-orb {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex: none;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--pen) 24%, transparent);
}
.chroma-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: min(410px, calc(100vw - 24px));
  padding: 14px 16px 16px;
  border-radius: var(--r-panel);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  box-shadow: var(--shadow-pop);
  z-index: var(--gl-z-dropdown);
}
.chroma-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  font-size: var(--fs-14);
  color: var(--ink);
}
.chroma-popover-head .close-pop {
  width: 30px;
  height: 30px;
  min-width: 30px;
  min-height: 30px;
  padding: 0;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  box-shadow: none;
  color: var(--ink-3);
  display: inline-grid;
  place-items: center;
  cursor: pointer;
}
.chroma-popover-head .close-pop:hover {
  background: var(--sheet-2);
  color: var(--ink);
}
.chroma-mobile-backdrop {
  display: none;
}
.mobile-more-backdrop,
.mobile-more-sheet {
  display: none;
}

.chroma-pop-enter-active {
  transition: opacity 220ms var(--ease-expo), transform 240ms var(--ease-expo);
}
.chroma-pop-leave-active {
  transition: opacity 140ms var(--ease), transform 140ms var(--ease);
}
.chroma-pop-enter-from,
.chroma-pop-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.96);
}

.account-who {
  min-width: 0;
  flex: 1;
}
.account-who small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar .topbar-right .mobile-logout {
  display: none;
}
.mobile-workspace-nav {
  display: none;
}
@media (max-width: 760px) {
  .chroma-trigger-label {
    display: none;
  }
  .chroma-trigger {
    width: 44px;
    height: 44px;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    justify-content: center;
  }
  .chroma-orb {
    display: none;
  }
  .chroma-mobile-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgb(8 15 21 / 0.44);
    z-index: 75;
  }
  .chroma-popover {
    position: fixed;
    top: 62px;
    right: 12px;
    left: 12px;
    width: auto;
    max-height: calc(100dvh - 80px);
    overflow-y: auto;
    overscroll-behavior: contain;
    z-index: var(--gl-z-dialog, 80);
  }
  .workspace.teacher-trial .mobile-workspace-nav {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .mobile-workspace-nav {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }
  .mobile-workspace-nav :is(a, button) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 6px 2px;
    line-height: 1.35;
    text-align: center;
    text-decoration: none;
    text-wrap: balance;
  }
  .mobile-more-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 70;
    background: rgb(8 15 21 / 0.36);
  }
  .mobile-more-sheet {
    display: grid;
    gap: 4px;
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: calc(68px + env(safe-area-inset-bottom));
    z-index: 75;
    padding: 8px;
    border-radius: var(--r-panel);
    border: 1px solid var(--rule-strong);
    background: var(--sheet);
    box-shadow: var(--shadow-pop);
  }
  .mobile-more-sheet a {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 12px;
    border-radius: var(--r-ctl);
    color: var(--ink);
    font-size: var(--fs-14);
    font-weight: 600;
    text-decoration: none;
  }
  .mobile-more-sheet a[aria-current="page"] {
    background: var(--pen-tint);
    color: var(--pen);
  }
  .topbar .topbar-right .mobile-logout {
    display: inline-grid;
  }
}
</style>
