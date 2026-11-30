export const operationLabels: Record<string, string> = {
  model_summary: "整理基础建议",
  model_agent: "分析材料",
  model_repair: "修正输出格式",
  read_check_result: "读取检查结果",
  read_source_excerpt: "查阅源码片段",
  read_console_evidence: "查阅运行日志",
  inspect_page_evidence: "读取页面证据索引",
  compare_submission: "对比前次提交",
  run_probe: "执行固定筛选补查",
};

export const operationStates: Record<string, string> = {
  reserved: "等待执行",
  sent: "执行中",
  completed: "已完成",
  failed: "失败",
  unknown: "结果未确认",
};
