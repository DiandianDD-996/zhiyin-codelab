<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { AlertCircle, Eye, EyeOff, ArrowRight, Moon, Sun } from "lucide-vue-next";
import { useRouter } from "vue-router";
import { useSession } from "../api";
import {
  CHROMATIC_AXES,
  applyColorConfig,
  getColorConfig,
  getResolvedTheme,
  onThemeChange,
  toggleLightDark,
  type ChromaticAxisId,
  type ResolvedTheme,
} from "../glass/theme";

const router = useRouter();
const props = defineProps<{ embedded?: boolean }>();
const session = useSession();

const pageRef = ref<HTMLElement | null>(null);
const emailRef = ref<HTMLInputElement | null>(null);
const passwordRef = ref<HTMLInputElement | null>(null);
const showPassword = ref(false);
const email = ref("");
const password = ref("");
const error = ref("");
const loading = ref(false);

const resolvedTheme = ref<ResolvedTheme>(getResolvedTheme());
const activeAxis = ref<ChromaticAxisId>(getColorConfig().axis);
const lightMode = computed(() => resolvedTheme.value === "paper");
let stopTheme: (() => void) | undefined;

onMounted(() => {
  stopTheme = onThemeChange(() => {
    resolvedTheme.value = getResolvedTheme();
    activeAxis.value = getColorConfig().axis;
  });
});
onBeforeUnmount(() => {
  stopTheme?.();
});

function onToggleTheme(event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const r = el?.getBoundingClientRect();
  toggleLightDark(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined);
  resolvedTheme.value = getResolvedTheme();
}

function pickAxis(axis: ChromaticAxisId, event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const r = el?.getBoundingClientRect();
  const preset = CHROMATIC_AXES.find((a) => a.id === axis);
  applyColorConfig(
    { axis, ...(preset ? { customHue: preset.primaryHue } : {}) },
    { origin: r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined, animate: true },
  );
  activeAxis.value = axis;
}

const handleLogin = async () => {
  if (loading.value) return;
  if (!email.value || !password.value) {
    error.value = "请填写邮箱和密码";
    if (!email.value) emailRef.value?.focus();
    else passwordRef.value?.focus();
    return;
  }

  error.value = "";
  loading.value = true;

  try {
    await session.login(email.value, password.value);

    const user = session.user;
    if (!user) throw new Error("登录成功但未返回用户信息");
    if (props.embedded) return;

    const redirect = router.currentRoute.value.query.redirect as string | undefined;
    if (
      typeof redirect === "string" &&
      redirect.startsWith("/") &&
      !redirect.startsWith("//") &&
      !redirect.startsWith("/login")
    ) {
      await router.push(redirect);
    } else {
      await router.push("/");
    }
  } catch (err: unknown) {
    error.value =
      err instanceof TypeError
        ? "暂时无法连接服务，请检查网络后重新登录。"
        : (err as Error)?.message || "登录失败，请检查邮箱和密码";
    password.value = "";
    requestAnimationFrame(() => {
      passwordRef.value?.focus();
    });
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <main id="main-content" ref="pageRef" class="login-page" tabindex="-1">
    <div class="login-container">
      <section class="login-cover" aria-label="知因 CodeLab">
        <div class="cover-aurora cover-aurora-a" aria-hidden="true"></div>
        <div class="cover-aurora cover-aurora-b" aria-hidden="true"></div>
        <div class="cover-grid" aria-hidden="true"></div>

        <div class="cover-top">
          <RouterLink to="/welcome" class="brand">
            <span class="brand-mark" aria-hidden="true"></span>
            <span>知因 CodeLab</span>
          </RouterLink>

          <div class="cover-controls">
            <div class="cover-axes" role="group" aria-label="切换光谱色系">
              <button
                v-for="preset in CHROMATIC_AXES"
                :key="preset.id"
                type="button"
                class="cover-axis-dot"
                :class="{ 'is-on': activeAxis === preset.id }"
                :aria-pressed="activeAxis === preset.id"
                :aria-label="`切换${preset.name}色系`"
                :title="preset.name"
                @click="pickAxis(preset.id, $event)"
              >
                <i :style="{ background: preset.previewSwatches[2] }" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              class="cover-theme-btn"
              :aria-label="lightMode ? '切换到夜间' : '切换到日间'"
              @click="onToggleTheme"
            >
              <Moon v-if="lightMode" :size="15" aria-hidden="true" />
              <Sun v-else :size="15" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="cover-body">
          <h1>
            <span class="nw">学生交了哪一版，</span>
            <span class="nw">评语指向哪几行，</span>
            <span class="nw">都有记录。</span>
          </h1>
          <p class="cover-lead">
            编程实训课的提交与批改工作台。AI 只给出带行号的候选意见，教师确认后才发给学生。
          </p>

          <!-- 纯几何光学检定脉冲波形栅格 -->
          <div class="pulse-plate" aria-hidden="true">
            <svg class="pulse-lattice" viewBox="0 0 440 94" fill="none">
              <line x1="0" y1="82" x2="440" y2="82" stroke="currentColor" stroke-opacity="0.18" />
              <path d="M0 74 Q 55 74, 85 56 T 155 34 T 225 64 T 310 40 T 440 70" stroke="var(--sidebar-accent-bar)" stroke-width="1.6" />
              <path d="M0 78 Q 65 76, 105 64 T 175 48 T 255 70 T 340 54 T 440 76" stroke="currentColor" stroke-opacity="0.42" stroke-width="1.1" />
              <path d="M0 80 Q 75 78, 120 70 T 195 58 T 275 74 T 365 62 T 440 79" stroke="currentColor" stroke-opacity="0.22" stroke-width="1" />
              <line x1="155" y1="22" x2="155" y2="82" stroke="var(--sidebar-accent-bar)" stroke-dasharray="3 3" stroke-opacity="0.72" />
              <circle cx="155" cy="34" r="3.5" fill="var(--sidebar-accent-bar)" />
              <text x="164" y="18" fill="currentColor" fill-opacity="0.88" font-size="11.5" font-family="var(--font-mono)">快照锁定 · L14–15</text>
            </svg>
          </div>
        </div>

        <ul class="cover-facts">
          <li>
            <b>版本固定</b>
            提交即生成快照，之后不可改动
          </li>
          <li>
            <b>证据可查</b>
            每条意见都能跳到对应源码行
          </li>
          <li>
            <b>教师签发</b>
            不会自动发布任何结论
          </li>
        </ul>
      </section>

      <section class="login-form-side" aria-labelledby="login-title">
        <form v-spotlight class="login-form fx-plate" :aria-busy="loading" @submit.prevent="handleLogin">
          <div class="fx-plate-marks" aria-hidden="true">
            <i></i><i></i><i></i><i></i>
          </div>

          <h2 id="login-title">欢迎使用 CodeLab</h2>
          <p class="lead">使用学校分配的邮箱。学生账号由任课教师创建。</p>

          <div class="f">
            <label for="email">邮箱</label>
            <div class="input-wrap">
              <input
                id="email"
                ref="emailRef"
                v-model="email"
                class="login-input"
                type="email"
                autocomplete="username"
                :aria-invalid="!!error && !email ? 'true' : undefined"
                :aria-describedby="error ? 'login-error' : undefined"
                :disabled="loading"
                required
              />
            </div>
          </div>

          <div class="f">
            <label for="password">密码</label>
            <div class="input-wrap has-icon">
              <input
                id="password"
                ref="passwordRef"
                v-model="password"
                class="login-input"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="current-password"
                :aria-invalid="!!error ? 'true' : undefined"
                :aria-describedby="error ? 'login-error' : undefined"
                :disabled="loading"
                required
              />
              <button
                type="button"
                class="pw-toggle"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                :aria-pressed="showPassword"
                :disabled="loading"
                @click="showPassword = !showPassword"
              >
                <Transition name="theme-icon" mode="out-in">
                  <EyeOff v-if="showPassword" key="off" :size="16" aria-hidden="true" />
                  <Eye v-else key="on" :size="16" aria-hidden="true" />
                </Transition>
              </button>
            </div>
          </div>

          <p v-if="error" id="login-error" class="error-message" role="alert">
            <AlertCircle :size="15" aria-hidden="true" class="err-icon" />
            <span>{{ error }}</span>
          </p>

          <button type="submit" class="nb-btn primary lg btn-login" :disabled="loading">
            {{ loading ? "正在登录…" : "登录" }}
            <ArrowRight v-if="!loading" class="login-arrow" :size="16" aria-hidden="true" />
          </button>

          <div class="help">
            登录后按账号身份进入教师或学生工作台。<br />
            <RouterLink to="/welcome">先了解 CodeLab 是做什么的</RouterLink>
          </div>
        </form>
      </section>
    </div>
  </main>
</template>

<style scoped src="../styles/glass/login.css"></style>
