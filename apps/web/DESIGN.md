---
name: "知因 CodeLab · 玄青光谱（Prismatic Calibration Lab · v3.1.0）"
description: "面向高校编程实训的光学光谱检定工作台：深海玄青承诺式暗舱壳层配微暖矿石纸面、实时 OKLCH 程序化多光谱合成引擎、双模态 FLIP 看板与动态 SVG 证据对位光束。"
colors:
  page: "#f3f5f7"
  sheet: "#fcfdfe"
  sheet-2: "#edf1f5"
  cover: "#0f222d"
  cover-2: "#193241"
  ink: "#0e1821"
  ink-2: "#2e3e4e"
  ink-3: "#516375"
  rule: "#dde4ec"
  rule-strong: "#ccd6e2"
  control: "#9fb0c2"
  pen: "#1d56d8"
  pen-hover: "#1644b2"
  pen-tint: "#edf3ff"
  red: "#c93326"
  red-tint: "#fef1ef"
  green: "#0a7253"
  green-tint: "#eafaf3"
  amber: "#9e5608"
  amber-tint: "#fff8e8"
  marker: "#fef2c0"
  lamp-page: "#0a1218"
  lamp-sheet: "#111d27"
  lamp-cover: "#080f15"
  lamp-ink: "#eef4f8"
  lamp-pen: "#64a6ff"
  lamp-red: "#f87268"
  lamp-green: "#38d69f"
  lamp-amber: "#fcbf3a"
typography:
  display:
    fontFamily: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "clamp(32px, 3.6vw, 48px)"
    fontWeight: 800
    lineHeight: 1.22
    letterSpacing: "-0.025em"
  headline:
    fontFamily: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.45
    letterSpacing: "0"
  body:
    fontFamily: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "0"
  label:
    fontFamily: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0"
  mono:
    fontFamily: '"JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, "Courier New", monospace'
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.68
rounded:
  r-tag: "4px"
  r-ctl: "7px"
  r-panel: "12px"
spacing:
  sp-1: "4px"
  sp-2: "8px"
  sp-3: "12px"
  sp-4: "16px"
  sp-5: "20px"
  sp-6: "24px"
  sp-8: "32px"
  sp-10: "40px"
components:
  button-primary:
    backgroundColor: "{colors.pen}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.r-ctl}"
    padding: "0 14px"
    height: "38px"
  button-primary-hover:
    backgroundColor: "{colors.pen-hover}"
  button-secondary:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-ctl}"
    padding: "0 14px"
    height: "38px"
  panel-card:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-panel}"
    padding: "20px"
---

# Design System: 知因 CodeLab · 玄青光谱（Prismatic Calibration Lab）

## Overview

**Creative North Star: "Prismatic Spectrometry Calibration Desk（精密光学光谱检定台）"**

知因 CodeLab 将高校编程实训的「固定代码快照、AI 行级候选寻证、教师逐条修订与签发」转化为一台精密、沉稳且富有戏剧张力的光学检定工作台。系统彻底拒绝千篇一律的浅灰白底配标准蓝 SaaS 卡片模板，以承诺式的深玄青矿石暗舱导航栏（238px）锚定工作空间，搭配微暖矿物白阅读纸面（夜间无缝切换为黑曜棱镜场）。

视觉表现力全部服务于产品真实机制：通过零外部依赖的 CIE Oklab / OKLCH 程序化感知色彩合成引擎（`color-engine.ts`）提供四大策展色轴与 `0°–360°` 实时连续色相合成；通过四角 `1px` 光学对位十字准星象征快照锁定；通过三栏批改台的实时动态 SVG 贝塞尔光学证据连线束直观连接评语卡片与目标源码行。

**Key Characteristics:**
- **承诺式深玄青矿石壳层**：左侧固定深色导航暗舱（`238px`）与亮白工作纸面形成高辨识度非对称张力；进入三栏批改台且桌面宽 `≤ 1440px` 时自动折叠为 `56px` 迷你图标轨，优先归还源码与 Diff 阅读宽度。
- **OKLCH 程序化色彩科学 & 语义隔离**：默认主笔色严格对齐电光靛青 `#1d56d8`（OKLCH `H=263°`）；内置 WCAG 2.1 相对亮度闭环求解器，不仅校验纯白底面，亦在 `*-tint` 浅底与 `--sheet-2` 次表面上校验所有语义色 `≥ 4.6:1`，并对四大策展色轴强制实施主笔/语义色相隔离（绝不与朱砂校勘红、翡翠达标绿、琥珀待办黄撞车）。
- **分层动效与稳定工作台**：高频工作台与批改区严守稳定静止悬停（仅变底色/边框，无缩放位移抖动）；首屏主标题与核心 CTA 必须首帧可见（禁止先显后隐重播）；View Transitions 棱镜换肤收敛在 `400ms` 内。
- **严守业务、教学与无障碍底线**：100% 保留「教师签发、绝不自动发布（0 auto-publish）」、代码阅读器禁用连字（`font-variant-ligatures: none`）、全站原生 `<details>` 统一展开箭头指示、移动端输入 `16px` 防缩放与 `≥ 44×44px` 触控热区、320px–1920px 零横向溢出与 `prefers-reduced-motion: reduce` 精确 `0s` 降级。

## Colors

色彩架构由静态基线令牌（`tokens.css`）与运行时 OKLCH 程序化色彩合成器（`color-engine.ts` + `theme.ts`）协同驱动，支持「玄青光谱」「朱墨校勘」「孔雀天体」「钛金星盘」四套策展光谱及连续色相自定义。

### Primary
- **电光靛青 Optical Indigo**（`--pen`）：主操作按钮、当前激活焦点环、光学证据连线束与选中态锚点。

### Secondary
- **深海玄青暗舱 Mineral Petrol Shell**（`--cover`）：全局工作台左侧导航暗舱、公开首屏收官横幅、登录门户左侧脉冲谱线封面与阶梯教室全屏讲评投影舞台底色。
- **翡翠核准绿 Calibration Emerald**（`--green`）：标准达标、已签发状态与核准印章。

### Tertiary
- **朱砂校勘红 Collated Vermilion**（`--red`）：教师划除 AI 泛化原句的修订删除线（`.struck`）、修订署名印签（`.initials`）与需修改警示。
- **琥珀棱镜金 Prism Amber & Marker**（`--amber` / `--marker`）：待复核队列提示及源码阅读器引用行荧光底色。

### Neutral
- **矿石微冷画布 Mineral Alabaster**（`--page`）与 **光学白单页 Optical Sheet**（`--sheet`）：承载代码阅读、表单与数据谱图的高对比度基底（夜间对应 `--lamp-page` 与 `--lamp-sheet`）。
- **玄石深墨三级阶梯 Ink Ramp**（`--ink` / `--ink-2` / `--ink-3`）：确保辅助元信息在任何色轴下稳超 WCAG AA。

### Named Rules
**The Programmatic Contrast Lock Rule.** 任何通过光谱滑块合成的色相与渐变高光顶色都必须经过 `solveAccessibleLightness()` 闭环验算（覆盖 `--sheet`、`--sheet-2` 与各 `*-tint` 实底），夜间模式同步求解语义色与按钮文字对比度，严禁出现 `< 4.5:1` 组合。
**The Semantic Ink Discipline & Separation Rule.** 朱砂红专司校勘划除与错误，翡翠绿专司达标与已签发，琥珀黄专司待复核/待批改，荧光黄专司代码行定位；中性数量标签一律用中性灰签。四大策展色轴的主交互色与焦点锚点须避开红/绿/琥珀语义禁区（例如朱墨校勘用松烟玄墨/深青作主交互锚点，留纯正朱砂专司校勘修订），严禁主按钮与警示/达标色撞车。

## Typography

**Display & Body Font:** HarmonyOS Sans SC / MiSans / PingFang SC / Noto Sans SC 系统现代无衬线字体栈（零外部网络字体请求）。
**Mono Font:** JetBrains Mono / Cascadia Code / SF Mono 等宽代码与表格数字字体栈。

**Character:** 中文无衬线排印干净利落、字怀开阔；等宽字体严格限定于源码行、Git/SHA 快照指纹、分值与统计分子分母（`tabular-nums`），并在全部源码阅读器与 Diff 视图中显式禁用编程连字（`font-variant-ligatures: none`），避免 `=>`/`!==` 变形误导编程初学者。

### Hierarchy
- **Display**（800, `clamp(32px, 3.6vw, 48px)`, `1.22`）：仅用于公开首屏英雄主张与登录封面宣言。
- **Headline**（700, `24px`, `1.3`）：工作台各模块一级页头（`h1`）与全息台账核心指标读数。
- **Title**（700, `16px`, `1.45`）：面板标题、作业与实训任务卡片标题（`h2`）。
- **Body**（400, `14px`, `1.65`）：评语正文、任务说明与表单输入，阅读行宽控制在 `65–75ch`。
- **Label**（600, `12px`, `0` 字距）：表格表头、分组导航小标与状态徽章，一律使用自然字距，禁用全大写宽字距英文眉标。

### Named Rules
**The Zero Eyebrow Rule.** 标题上方严禁堆叠全大写宽字距小标（eyebrow），让标题自身承担层级重量。

## Layout

- **全局工作台壳层**：桌面端采用 `238px` 固定深玄青暗舱侧栏（进入三栏批改台且视口 `≤ 1440px` 时自动折叠为 `56px` 迷你图标轨，可随时展开）+ 右侧粘性 `56px` 顶栏（含动态面包屑、命令面板入口、实时光谱调色浮层与明暗光圈切换器）+ 最大宽度 `1280px`（超宽屏居中）的主内容容器；`≤ 760px` 自动收拢为底部固定导航栏（按角色提供完整核心入口与更多菜单），窄屏浮层以高 z-index 可滚抽屉呈现，全视口（`320px–1920px`）零横向溢出（`overflow-x: clip`）。全局通知 `GlobalToast` 锚定于右上顶栏下方（`top: 68px`），永不遮挡批改台底部签发栏与移动端底栏。
- **双模态看板空间**：课程作业页支持「紧凑台账列表 ↔ 三阶段流转看板（Kanban）」切换（泳道为无边框等高浅槽，严禁套娃边框）；实训任务页支持「单栏详情流 ↔ 双栏矩阵卡」切换。
- **三栏全出血批改台**：`CourseGradingStudio.vue` 采用 `224px` 学生队列 + 自适应源码/Diff 视口 + `396px` 候选复核面板 + 底部常驻四格骑缝签发栏（关键警戒项「待定 N」锁定不截断）；切换「左右并排」Diff 时自动收起学生队列提供双栏全宽对照；`≤ 1180px` 折算为紧凑分栏/切换视图。

## Elevation & Depth

采用克制的物理偏移微影与表面明度阶梯结合，拒绝零偏移彩色霓虹光晕与嵌套套娃卡片。

### Shadow Vocabulary
- **Card Rest**（`0 2px 4px -1px rgb(14 24 33 / 0.04), 0 8px 20px -8px rgb(14 24 33 / 0.06)`）：一等业务面板与看板卡片默认微影。
- **Card Hover**（`0 6px 16px -4px rgb(14 24 33 / 0.08), 0 16px 34px -10px rgb(var(--gl-c1-rgb) / 0.14)`）：交互卡片指针悬停微抬升阴影。
- **Floating Popover & Dialog**（`0 16px 40px -10px rgb(14 24 33 / 0.18), 0 4px 12px -3px rgb(14 24 33 / 0.08)`）：光谱调色台浮层、模型配置对话框与首屏检定舞台。

### Named Rules
**The Single Container Elevation Rule.** 严禁面板内部再套带边框与阴影的子卡片；内部子区块一律使用 `1px` 分隔线或 `--sheet-2` 浅凹槽表面承载。

## Shapes

- **圆角阶梯**：外层面板统一 `12px`（`--r-panel`），按钮、输入框、下拉框与分段器统一 `7px`（`--r-ctl`），状态方签统一 `4px`（`--r-tag`）。
- **光学对位准星（`.fx-plate`）**：严格限定于三大核心检定舞台（公开首屏演示快照台、登录表单卡、学情全息总览带），四角布置 `9px × 9px` 的 `1px` 十字对位标并保证安全避让边距不压字；普通列表卡、命令面板与表单不贴准星。
- **穿孔骑缝线**：三方签发栏与光谱遥测底栏采用 `1px dashed` 精密骑缝分隔线。

## Components

### Buttons
- **Shape:** 紧凑圆角矩形（`7px`），桌面端基准高度 `38px`（大号 `44px`，密集工具台小号 `30–32px`）；触屏/移动端（`≤ 760px` 或 `pointer: coarse`）交互热区强制 `≥ 44×44px`。全站统一圆角，严禁个别弹窗混用 `999px` 大药丸按钮。
- **Primary:** 纵深同色相微渐变背景配顶部 `1px` 内高光；高频工作台按钮保持稳定静止悬停（仅变明度/阴影，不漂移位移），品牌首屏按钮可保留轻流光扫掠。
- **Secondary / Quiet:** 纯白实底配 `--rule-strong` 边框，或无框透明底悬停转 `--sheet-2`。

### Chips & Tags
- **Style:** `22px` 高方角状态小签（`4px` 圆角），同色系 `24%` 描边配浅色底（达标 `pass`、待复核/待批改 `wait`、需修改 `fix`、信息 `info`、中性计数 `mute`），禁用圆角框单侧粗竖条。

### Cards / Containers & Disclosures
- **Style:** `--sheet` 光学白底配 `1px` `--rule-strong` 边界，单层容器，内部子区块用 `1px` 细线或无描边 `--sheet-2` 浅凹槽承载。
- **Disclosures (`<details>`):** 全站所有 `<details><summary>` 统一配备右侧清晰可见的旋转折角展开指示图标，严禁因 `display: flex` 吞掉原生三角而呈现空白条框。

### Inputs / Fields
- **Style:** 桌面端 `38px–44px` 单层清晰边界（`--rule-strong`），彻底消除嵌套双层搜索框；移动端（`≤ 760px`）输入框与下拉框字号强制 `16px` 杜绝 iOS 聚焦放大。
- **Focus:** 即时显现 `2px solid var(--pen)` 实线焦点轮廓（`outline-offset: 2px`）。

### Navigation
- **Style:** 左侧暗舱导航与全站 `.nb-seg` 分段控件统一由 `v-sliding-pill`（`MutationObserver` + `ResizeObserver` + GSAP 弹性插值）驱动共享激活滑块。

### Optical Evidence Tether & Sign-off Bar（签名组件）
- **动态 SVG 贝塞尔光学证据连线（`.desk-tether-svg`）**：批改台点击或聚焦评语引用时，实时计算右栏卡片与中栏代码目标行的视口坐标，绘制流动虚线脉冲光束与双端靶心圆环。
- **修订痕迹与三方骑缝签发栏（`.struck` / `.revised` / `.signoff`）**：AI 原句以朱砂红线动态划除，下方呈现教师红字修订与署名时间戳，底部固定展示「记录 │ 候选 │ 复核 │ 发布」四栏存根。

## Do's and Don'ts

### Do:
- **Do** 严格遵守 CSS 确定性层序 `@layer tokens, legacy, base, components, domain;`，避免 unlayered 全局裸标签样式覆盖组件与滑块。
- **Do** 通过 `tokens.css` 与 `color-engine.ts` 管理全部色彩令牌，保证明暗双场、四大色轴语义避让与代码高亮对比度均 `≥ 4.5:1`。
- **Do** 在一切自定义动画上遵守 GPU 合成层原则（仅驱动 `transform`、`opacity`、`clip-path` 与 `@property` 变量），由 `motion.css` 全站唯一提供 `prefers-reduced-motion: reduce` 零秒降级。
- **Do** 保持原生 `<select>`、`<details>`（带清晰展开箭头）、`<dialog>` 与键盘焦点陷阱/回跳语义完整无损；站内跳转使用 `→`（`ArrowRight`），外链/新窗口才用 `↗`（`ArrowUpRight`）。

### Don't:
- **Don't** 使用紫蓝渐变、渐变裁切文字、卡片套卡片、圆角框单侧粗竖条或全大写宽字距眉标。
- **Don't** 编写 `transition: all` 或对 `width`、`height`、`top`、`left` 做补间动画。
- **Don't** 捏造任何未经核实的商业指标、用户证言或绕过教师确认的自动发布逻辑。
