# 工作台样式责任（6 层统一架构）

当前唯一正式视觉体系为 **Glass Lab**，全局入口为 `apps/web/src/main-codelab.ts`（原 14 层零散 CSS 已收口为严格有序的 6 层）。

## 责任与加载顺序

| 顺序 | 层级 | 文件 | 责任 |
| :---: | :--- | :--- | :--- |
| 1 | 视觉令牌 | `glass/tokens.css` | 四主题颜色、材质、尺寸、语义令牌与旧令牌桥 |
| 2 | 历史兼容基底 | `glass/legacy-base.css` | 保留旧路由结构与历史功能类（由旧 `style.css` / `studio.css` / `manuscript.css` 收口，不再新增规则） |
| 3 | 当前基础 | `glass/base.css` | 文本、页面容器、原生表单控件基础 |
| 4 | 共享组件 | `glass/components.css` | 可复用 Glass 组件、共享搜索框、壳层与收尾细节 |
| 5 | 课程领域 | `glass/coursework.css` | 任务化课程表单、作业列表、版本与来源准备 |
| 6 | 动效与无障碍 | `glass/motion.css` | 统一动效曲线与 `prefers-reduced-motion` 保护 |
| 局部 | 页面专属 | 各视图 `*.css` / `<style scoped>` | 仅属于单一视图（如 `Landing.vue`、`Login.vue`、`ReportV2.vue`、`Projects.vue`）的局部布局与样式 |

## 改动规则

1. 修改主责层，禁止再往 `main-codelab.ts` 追加新的全局覆写层或 reset。
2. 局部页面样式放入对应视图的 scoped CSS，不要塞入 `glass/components.css`。
3. 清理 `legacy-base.css` 中的历史规则时，先核对所有路由使用者及桌面/移动端视口回归。
