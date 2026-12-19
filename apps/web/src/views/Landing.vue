<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ArrowRight, CheckCircle2, Moon, RotateCcw, Sun } from "lucide-vue-next";
import {
  CHROMATIC_AXES,
  applyColorConfig,
  getColorConfig,
  getResolvedTheme,
  onThemeChange,
  prefersReducedMotion,
  toggleLightDark,
  type ChromaticAxisId,
  type ResolvedTheme,
} from "../glass/theme";

const landingRef = ref<HTMLElement | null>(null);
const recordEl = ref<HTMLElement | null>(null);
const stageStep = ref<1 | 2 | 3>(3);
const playRecord = ref(true);
const scrolled = ref(false);
const resolvedTheme = ref<ResolvedTheme>(getResolvedTheme());
const activeAxis = ref<ChromaticAxisId>(getColorConfig().axis);
const lightMode = computed(() => resolvedTheme.value === "paper");

let recordObserver: IntersectionObserver | undefined;
let stopThemeListen: (() => void) | undefined;
let demoTimers: number[] = [];

function clearDemoTimers() {
  for (const id of demoTimers) window.clearTimeout(id);
  demoTimers = [];
}

function onToggleTheme(event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  toggleLightDark(
    rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined,
  );
  resolvedTheme.value = getResolvedTheme();
}

function pickAxis(axis: ChromaticAxisId, event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  const preset = CHROMATIC_AXES.find((a) => a.id === axis);
  applyColorConfig(
    { axis, ...(preset ? { customHue: preset.primaryHue } : {}) },
    {
      origin: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined,
      animate: true,
    },
  );
  activeAxis.value = axis;
}

function selectStage(step: 1 | 2 | 3) {
  clearDemoTimers();
  stageStep.value = step;
  playRecord.value = step >= 2;
}

function runAutoSequence() {
  clearDemoTimers();
  if (prefersReducedMotion()) {
    stageStep.value = 3;
    playRecord.value = true;
    return;
  }
  stageStep.value = 1;
  playRecord.value = false;
  demoTimers.push(
    window.setTimeout(() => {
      stageStep.value = 2;
      playRecord.value = true;
    }, 850),
    window.setTimeout(() => {
      stageStep.value = 3;
    }, 2050),
  );
}

function replayRecord() {
  runAutoSequence();
}

const syncScrolled = () => {
  scrolled.value = window.scrollY > 12;
};

onMounted(() => {
  syncScrolled();
  window.addEventListener("scroll", syncScrolled, { passive: true });
  stopThemeListen = onThemeChange(() => {
    resolvedTheme.value = getResolvedTheme();
    activeAxis.value = getColorConfig().axis;
  });
  // 首屏即稳定展现最终签发闭环态，点击「重播」可按三步演示，避免首屏空白与高度跳动
  stageStep.value = 3;
  playRecord.value = true;
});

onBeforeUnmount(() => {
  clearDemoTimers();
  window.removeEventListener("scroll", syncScrolled);
  recordObserver?.disconnect();
  stopThemeListen?.();
});
</script>

<template>
  <div ref="landingRef" class="landing-page">
    <div class="landing-aurora-wrap" aria-hidden="true">
      <div class="landing-aurora landing-aurora-a"></div>
      <div class="landing-aurora landing-aurora-b"></div>
      <div class="landing-grid"></div>
    </div>

    <div class="wrap">
      <a href="#main-content" class="skip-link">跳到主要内容</a>
      <header class="landing-nav" :class="{ 'is-scrolled': scrolled }">
        <a href="#hero" class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <span>知因 CodeLab</span>
        </a>
        <nav aria-label="页面导航">
          <a href="#flow">怎么用</a>
          <a href="#bounds">它不做什么</a>
          <a href="#roles">教师与学生</a>
        </nav>
        <div class="nav-actions">
          <div class="axis-pills" role="group" aria-label="切换光谱色轴">
            <button
              v-for="preset in CHROMATIC_AXES"
              :key="preset.id"
              type="button"
              class="axis-dot-btn"
              :class="{ 'is-on': activeAxis === preset.id }"
              :aria-pressed="activeAxis === preset.id"
              :aria-label="`切换到${preset.name}色系`"
              :title="preset.name"
              @click="pickAxis(preset.id, $event)"
            >
              <i :style="{ background: preset.previewSwatches[2] }" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            class="icon-button theme-btn"
            :aria-label="lightMode ? '切换到夜间' : '切换到日间'"
            :title="lightMode ? '切换到夜间 · 黑曜棱镜' : '切换到日间 · 玄青光谱'"
            @click="onToggleTheme"
          >
            <Transition name="theme-icon" mode="out-in">
              <Moon v-if="lightMode" key="moon" :size="16" aria-hidden="true" />
              <Sun v-else key="sun" :size="16" aria-hidden="true" />
            </Transition>
          </button>
          <RouterLink v-magnetic to="/" class="nb-btn primary">登录工作台</RouterLink>
        </div>
      </header>

      <main id="main-content" tabindex="-1">
        <section id="hero" class="hero">
          <div class="hero-copy">
            <h1>
              <span class="sr-only">知因 CodeLab · </span>
              <span class="nw">批改编程作业，</span><span class="nw">先对代码，再写评语。</span>
            </h1>
            <p class="lede">
              学生提交后版本立即锁定。AI 只给出带行号的候选证据，任课教师逐条采纳、修订或驳回，亲手签发后才呈递学生。
            </p>
            <div class="cta">
              <RouterLink v-magnetic to="/" class="nb-btn primary lg cta-enter">
                进入工作台<ArrowRight class="cta-arrow" :size="16" aria-hidden="true" />
              </RouterLink>
              <a href="#flow" class="nb-btn lg">看看一次批改怎么走</a>
            </div>
            <p class="fine">无需配置付费模型，即可完成版本锁定、基础检查与人工评阅。</p>
          </div>

          <div class="record-stage">
            <figure
              ref="recordEl"
              v-spotlight
              class="record fx-plate"
              :class="{ play: playRecord, 'is-signed': stageStep === 3 }"
              aria-label="一条批改记录（交互演示快照）"
            >
              <!-- 四角 1px 光学对位十字准星 -->
              <div class="fx-plate-marks" aria-hidden="true">
                <i></i><i></i><i></i><i></i>
              </div>

              <div class="record-head">
                <span class="snap-pill mono">SHA · a94c1f2</span>
                <b>陈思源 · V2</b>
                <span class="record-task">列表筛选与空状态交互</span>
                <button
                  type="button"
                  class="replay-btn"
                  title="重播三步检定签发流程"
                  @click="replayRecord"
                >
                  <RotateCcw :size="12" aria-hidden="true" />
                  <span>重播</span>
                </button>
              </div>

              <!-- 交互式三态切换器 -->
              <div v-sliding-pill class="stage-tabs" role="group" aria-label="检定阶段演示切换">
                <button
                  type="button"
                  :aria-pressed="stageStep === 1"
                  :class="{ 'is-active': stageStep === 1 }"
                  @click="selectStage(1)"
                >
                  1. 快照寻证
                </button>
                <button
                  type="button"
                  :aria-pressed="stageStep === 2"
                  :class="{ 'is-active': stageStep === 2 }"
                  @click="selectStage(2)"
                >
                  2. 朱笔修订
                </button>
                <button
                  type="button"
                  :aria-pressed="stageStep === 3"
                  :class="{ 'is-active': stageStep === 3 }"
                  @click="selectStage(3)"
                >
                  3. 骑缝签发
                </button>
              </div>

              <div class="tether-viewport">
                <!-- 左侧独立定宽导轨 SVG 贝塞尔证据连线（不拉伸圆点、不压盖右侧文字） -->
                <svg class="hero-tether-svg" viewBox="0 0 26 146" aria-hidden="true">
                  <path
                    d="M 19 42 C 5 42, 5 104, 19 104"
                    fill="none"
                    stroke="var(--pen)"
                    stroke-width="1.6"
                    class="fx-beam-line"
                  />
                  <circle cx="19" cy="42" r="3" fill="var(--pen)" />
                  <circle cx="19" cy="104" r="3" fill="var(--pen)" />
                </svg>

                <div class="code" aria-hidden="true">
                  <div class="ln">
                    <span class="no">13</span>
                    <span>  <span class="k">const</span> normalizedQuery = computed(() =&gt;</span>
                  </div>
                  <div class="ln hl">
                    <span class="no">14</span>
                    <span>    keyword.value.trim().toLowerCase());</span>
                  </div>
                  <div class="ln hl">
                    <span class="no">15</span>
                    <span>  <span class="k">const</span> visibleItems = computed(() =&gt; items.filter(...));</span>
                  </div>
                </div>

                <div class="item">
                  <div class="top">
                    <span class="rid">R2</span>
                    <span class="crit-name">状态切换与搜索条件联动</span>
                    <span class="nb-cite">src/List.vue:14–15</span>
                    <span class="nb-tag pass">达标</span>
                  </div>
                  <p class="item-body">
                    <span class="src">AI 候选</span>
                    <span class="strike">建议为大量数据增加防抖。</span>
                    <span v-if="playRecord" class="rev revised">
                      本任务数据量无需防抖，computed 派生已足够清晰；下一步补充空结果计数提示即可。
                      <span class="initials">林 修订</span>
                    </span>
                  </p>
                </div>
              </div>

              <dl class="signoff record-signoff">
                <div>
                  <dt>固定快照</dt>
                  <dd class="mono">12/01 19:25 锁定</dd>
                </div>
                <div>
                  <dt>候选对位</dt>
                  <dd>3 条 · 行号已核验</dd>
                </div>
                <div class="seal-cell">
                  <dt>教师签发</dt>
                  <dd>
                    <span v-if="stageStep === 3" class="signed-seal fx-seal-stamp">
                      <CheckCircle2 :size="13" aria-hidden="true" />林致远 · 已签发
                    </span>
                    <span v-else class="muted">等待教师确认…</span>
                  </dd>
                </div>
              </dl>
            </figure>
          </div>
        </section>

        <section id="flow" class="band">
          <h2>一次提交，从固定版本到学生读到反馈</h2>
          <p class="intro">
            每一步谁负责都清晰留痕。模型只出现在中间一步，且它的输出永远只是待审候选。
          </p>
          <ol class="flow">
            <li v-spotlight>
              <span class="step-idx mono">01</span>
              <span class="who">学生</span>
              <b>锁定快照</b>
              <p>从 ZIP、代码片段、文件夹或 Git 仓库导入，确认后生成不可改动的版本快照。</p>
            </li>
            <li v-spotlight>
              <span class="step-idx mono">02</span>
              <span class="who">系统</span>
              <b>证据采集</b>
              <p>普通项目执行静态结构阅读；获准的固定模板在受控沙箱运行并留存截图与日志。</p>
            </li>
            <li v-spotlight class="model">
              <span class="step-idx mono">03</span>
              <span class="who">受限 Agent（可选）</span>
              <b>行级寻证</b>
              <p>通过受限工具读取源码，按评价标准生成附带精确文件与行号的候选意见。</p>
            </li>
            <li v-spotlight class="teacher">
              <span class="step-idx mono">04</span>
              <span class="who">任课教师</span>
              <b>朱笔签发</b>
              <p>对照源码逐条采纳、划除修订或驳回，填写总评与分数，亲手确认后正式发布。</p>
            </li>
            <li v-spotlight>
              <span class="step-idx mono">05</span>
              <span class="who">学生</span>
              <b>复提演进</b>
              <p>对照行号反馈改进代码后提交新版本，双版本源码差异并排直观比对。</p>
            </li>
          </ol>

          <div v-spotlight class="shot fx-plate">
            <div class="fx-plate-marks" aria-hidden="true">
              <i></i><i></i><i></i><i></i>
            </div>
            <img
              src="/media/grading-studio-v2.png"
              alt="批改台：左侧学生列表，中间是固定版本的源码并标出引用行，右侧是 AI 候选与教师的修订"
              width="1440"
              height="900"
              loading="lazy"
            />
          </div>
        </section>

        <section id="bounds" class="band">
          <h2>系统承诺的能力与恪守的边界</h2>
          <div class="bounds">
            <div v-spotlight class="bound-col is-do">
              <h3>明确承担的工作</h3>
              <ul>
                <li>锁定每一次提交快照，完整保留多轮迭代历史</li>
                <li>将每条候选与正式评语精准锚定到源码行号</li>
                <li>在受控执行器内运行获准模板并采集真实浏览器证据</li>
                <li>完整记录教师对 AI 候选的划除、修订与署名签发过程</li>
              </ul>
            </div>
            <div v-spotlight class="bound-col is-dont">
              <h3>严格拒绝的越界行为</h3>
              <ul>
                <li>绝不绕过教师向学生自动发布任何评价结论</li>
                <li>绝不在宿主机运行未经获准的任意上传代码</li>
                <li>绝不使用平台暗藏密钥替用户消耗付费模型额度</li>
                <li>绝不把“JSON 结构校验通过”等同于“教学判断正确”</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="roles" class="band">
          <h2>教师与学生在工作台中的各自视角</h2>
          <div class="roles">
            <div class="role-card role-teacher">
              <h3>教师：<span class="nw">统筹班级、</span><span class="nw">核对证据、</span><span class="nw">讲评共性</span></h3>
              <ul>
                <li>按教学班布置多阶段子任务与团队模式，实时预览学生端任务书</li>
                <li>在三栏批改台对照源码行一键采纳或红笔修订，支持批量预分析</li>
                <li>通过学情诊断看板查看全班标准达成谱图、重合线索与课堂讲评提纲</li>
              </ul>
            </div>
            <div class="role-card role-student">
              <h3>学生：<span class="nw">固定版本、</span><span class="nw">自主预查、</span><span class="nw">按行改进</span></h3>
              <ul>
                <li>正式提交前可使用个人或班级共享模型额度进行私下自查</li>
                <li>点击教师评语中的行号标签，直接定位到当次提交的对应源码</li>
                <li>提交修订版后自动关联上一版，清晰回顾每一次代码改进轨迹</li>
              </ul>
            </div>
          </div>
        </section>

        <div class="end">
          <div>
            <h2>进入编程实训提交与评阅工作台</h2>
            <p class="end-sub">实训账号由任课教师通过班级邀请码或名单导入统一开通。</p>
          </div>
          <RouterLink to="/" class="nb-btn primary lg">登录工作台</RouterLink>
        </div>
      </main>

      <footer class="landing-footer">
        <strong>知因 CodeLab</strong>
        <span>面向高校编程实训的固定快照提交与证据复核工作台</span>
      </footer>
    </div>
  </div>
</template>

<style scoped src="../styles/glass/landing.css"></style>
