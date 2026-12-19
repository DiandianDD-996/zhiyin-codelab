# 工作台样式责任（玄青光谱 · Prismatic Calibration Lab v3.1.0）

当前唯一正式设计规范以 [DESIGN.md](../../DESIGN.md) 为准，视觉体系为 **玄青光谱（Prismatic Calibration Lab）**，支持日间 **矿物纸面（`paper`）**、夜间 **黑曜棱镜（`lamp`）** 与 **跟随系统（`system`）**，以及四大策展 OKLCH 色轴与 `0°–359°` 连续色相合成；全局样式入口为 `apps/web/src/main-codelab.ts`。

## 责任与确定性层叠顺序

基础设计系统通过原生 CSS `@layer tokens, legacy, base, components, domain;` 锁定确定性层叠优先级；组件 `<style scoped>` 与 `motion.css` 无障碍护栏位于 unlayered 顶层，彻底消除全局裸元素样式碾压局部控件的问题。

| 顺序 | 层级 / CSS Layer | 文件 | 责任 |
| :---: | :--- | :--- | :--- |
| 1 | `@layer tokens` | `glass/tokens.css` | 声明全局层序、日/夜双主题电光靛青基线令牌（`#1d56d8`）与旧令牌兼容桥 |
| 2 | `@layer legacy` | `glass/legacy-base.css` | 历史路由布局基底（仅保留现存实训任务与 V1/V2 报告仍在使用的结构类） |
| 3 | `@layer base` | `glass/base.css` | 纸面排版基线、统一页头、共享控件（`.nb-btn/.nb-field/.nb-tag/.nb-panel`）、全局 `<details>` 展开指示箭头与两大签名动作（`.struck/.revised/.initials` 与 `.signoff`） |
| 4 | `@layer components` | `glass/components.css` | `238px` 深玄青暗舱侧栏（批改台 `≤1440px` 自动折叠 `56px` 图标轨）、`56px` 粘性顶栏、单层边框搜索框、移动端导航与全局基础表单/面板 |
| 5 | `@layer domain` | `glass/coursework.css` | 课程作业行列表、创建表单、版本与来源准备、批改反馈区 |
| 6 | unlayered 顶层 | `glass/motion.css` | GPU 合成层动效曲线、View Transitions 光圈换肤与全站唯一权威 `prefers-reduced-motion: reduce` 零秒过渡护栏 |
| 局部 | 组件级 scoped | 各视图 `*.css` / `<style scoped>` | 仅属于单一视图或组件的局部布局，天然高于 `@layer` 层级，无需滥用 `!important` |

## 改动规则

1. **单一事实来源**：一切色板、尺寸、组件语法与无障碍底线以 `apps/web/DESIGN.md` 为准；严禁出现卡片套卡片、圆角框单侧粗竖条、渐变裁切文字与未隔离的语义色撞车。
2. **层叠与隔离**：禁止在 unlayered 全局样式中直接修饰裸 `button` / `input` / `select` 标签；表单样式必须排除 `input[type="range"]`、`input[type="color"]` 与 `.nb-bare-input`。
3. **分层动效原则**：高频工作台与批改区（导航、表格行、作业行、批改按钮）坚守稳定静止悬停（仅变底色或边框色，不做漂移缩放）；品牌展示舞台可保留短促克制微动效，但首屏主标题与主 CTA 必须首帧可见。
4. **分层触控与移动适配**：`≤ 760px` 与粗指针设备交互目标强制 `≥ 44×44px`，所有输入控件强制 `16px` 防止 iOS 自动放大；桌面端高密度工具台允许 `30–38px` 紧凑控件。
5. **唯一无障碍护栏**：全站仅在 `glass/motion.css` 维护 `prefers-reduced-motion: reduce` 精确 `0s` 护栏，严禁在各组件重复书写。
6. **轻度毛玻璃边界**：`backdrop-filter` 仅允许用于滚动吸顶顶栏（`.is-scrolled`）与顶级模态遮罩，并保留无透明回退与 `forced-colors` 兜底。
