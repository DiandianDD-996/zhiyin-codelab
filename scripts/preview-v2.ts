// 本地 V2.0 全功能体验启动脚本（独立目录 .data/preview-v2，不触碰其他本地数据）
import { createHash, randomUUID } from "node:crypto";
import { testDB } from "../tests/db.js";
import { migrate } from "../apps/api/src/db.js";
import { hashPasswordAsync } from "../apps/api/src/auth.js";
import { createApp } from "../apps/api/src/app.js";
import {
  createUserModelService,
  loadModelVaultKey,
} from "../apps/api/src/user-model-settings.js";
import { scanSubmissionSimilarity } from "../apps/api/src/coursework/similarity.js";

const dbDir = process.env.LOCAL_DB_DIR ?? ".data/preview-v2";
const demoPassword = process.env.SEED_PASSWORD ?? "CodeLab-Demo-2026!";
const db = await testDB(dbDir);
await migrate(db);

async function seedPreviewData() {
  const existing = (await db.query("SELECT id FROM users LIMIT 1")).rows.length;
  if (existing) return;

  const pwdHash = await hashPasswordAsync(demoPassword);
  const teacherId = randomUUID();
  const s1 = randomUUID();
  const s2 = randomUUID();
  const s3 = randomUUID();
  const s4 = randomUUID();
  const s5 = randomUUID();
  const classId = randomUUID();
  const assignmentId = randomUUID();
  const taskId = randomUUID();
  const revId = randomUUID();

  await db.transaction(async (tx) => {
    const users = [
      [teacherId, "teacher@codelab.local", "林致远老师", "teacher"],
      [s1, "student@codelab.local", "陈思源", "student"],
      [s2, "wang@codelab.local", "王梓涵", "student"],
      [s3, "li@codelab.local", "李明轩", "student"],
      [s4, "zhao@codelab.local", "赵雨桐", "student"],
      [s5, "zhou@codelab.local", "周嘉豪", "student"],
    ] as const;

    for (const [id, email, name, role] of users) {
      await tx.query("INSERT INTO users VALUES($1,$2,$3,$4,$5)", [
        id,
        email,
        name,
        role,
        pwdHash,
      ]);
    }

    await tx.query("INSERT INTO classes(id,name,teacher_id) VALUES($1,$2,$3)", [
      classId,
      "2026秋 · 软件工程 1 班（Vue 项目实训）",
      teacherId,
    ]);
    await tx.query(
      "INSERT INTO class_invites(class_id,code,enabled) VALUES($1,'CL2688',true)",
      [classId],
    );
    for (const sid of [s1, s2, s3, s4, s5]) {
      await tx.query("INSERT INTO memberships(class_id,user_id) VALUES($1,$2)", [
        classId,
        sid,
      ]);
    }

    const taskConfig = {
      title: "任务一：列表筛选与空状态交互",
      description:
        "完成关键词模糊筛选、状态分组切换与空列表兜底引导。要求代码结构清晰，能处理空格输入与边界空数组。",
      requirements: [
        { id: "R1", title: "关键词筛选忽略大小写并去除首尾空格", maxScore: 40 },
        { id: "R2", title: "状态标签切换与搜索条件联动生效", maxScore: 30 },
        { id: "R3", title: "无匹配结果时展示清晰空状态与重置筛选按钮", maxScore: 30 },
      ],
      dueAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
      allowCode: true,
      allowedSources: ["snippet", "files", "zip", "gitee", "github"],
      requiredPaths: [],
      scope: ["src"],
      predecessorTaskId: null,
      starter: "",
    };

    await tx.query(
      "INSERT INTO course_assignments(id,class_id,title,subject_mode,status) VALUES($1,$2,$3,'individual','published')",
      [assignmentId, classId, "Vue 组件实训：任务列表筛选与空状态"],
    );
    await tx.query(
      "INSERT INTO tasks(id,class_id,title,description,kind,due_at,rubric) VALUES($1,$2,$3,$4,'project',$5,$6)",
      [
        taskId,
        classId,
        taskConfig.title,
        taskConfig.description,
        taskConfig.dueAt,
        JSON.stringify(taskConfig.requirements),
      ],
    );
    await tx.query(
      "INSERT INTO course_tasks(task_id,assignment_id,position) VALUES($1,$2,0)",
      [taskId, assignmentId],
    );
    await tx.query(
      "INSERT INTO course_task_revisions(id,task_id,sequence,config) VALUES($1,$2,1,$3)",
      [revId, taskId, JSON.stringify(taskConfig)],
    );
    await tx.query(
      "UPDATE course_tasks SET current_revision_id=$2 WHERE task_id=$1",
      [taskId, revId],
    );

    const makeSub = async (
      ownerId: string,
      ownerName: string,
      seq: number,
      files: Record<string, string>,
      note: string,
    ) => {
      let subjectId = (
        await tx.query(
          "SELECT id FROM course_subjects WHERE assignment_id=$1 AND user_id=$2",
          [assignmentId, ownerId],
        )
      ).rows[0]?.id as string | undefined;
      if (!subjectId) {
        subjectId = randomUUID();
        await tx.query(
          "INSERT INTO course_subjects(id,assignment_id,user_id,name) VALUES($1,$2,$3,$4)",
          [subjectId, assignmentId, ownerId, ownerName],
        );
      }
      const importId = randomUUID();
      const snapshotId = randomUUID();
      const manifest = Object.entries(files).map(([p, c]) => ({
        path: p,
        bytes: Buffer.byteLength(c),
        hash: createHash("sha256").update(c).digest("hex"),
        language: p.split(".").pop() ?? "ts",
      }));
      const contentHash = createHash("sha256")
        .update(JSON.stringify(manifest))
        .digest("hex");

      await tx.query(
        "INSERT INTO course_imports(id,task_id,owner_id,source_type,status,source,snapshot_id) VALUES($1,$2,$3,'files','ready','{\"type\":\"files\"}',NULL)",
        [importId, taskId, ownerId],
      );
      await tx.query(
        "INSERT INTO course_snapshots(id,import_id,owner_id,files,manifest,content_hash,source,omitted) VALUES($1,$2,$3,$4,$5,$6,'{\"type\":\"files\"}','[]')",
        [
          snapshotId,
          importId,
          ownerId,
          JSON.stringify(files),
          JSON.stringify(manifest),
          contentHash,
        ],
      );
      await tx.query(
        "UPDATE course_imports SET snapshot_id=$2 WHERE id=$1",
        [importId, snapshotId],
      );
      const subId = randomUUID();
      await tx.query(
        `INSERT INTO course_submissions(
           id,task_id,subject_id,sequence,snapshot_id,task_revision_id,
           base_submission_id,accepted_at,late_grant_id,submitted_by,
           member_snapshot,note,request_key,request_hash
         ) VALUES($1,$2,$3,$4,$5,$6,NULL,clock_timestamp(),NULL,$7,$8,$9,$10,$11)`,
        [
          subId,
          taskId,
          subjectId,
          seq,
          snapshotId,
          revId,
          ownerId,
          JSON.stringify([{ userId: ownerId, name: ownerName, role: "submitter" }]),
          note,
          `seed-${ownerId}-v${seq}`,
          contentHash,
        ],
      );
      return { subId, snapshotId, subjectId };
    };

    // 陈思源 V1（存在空状态缺失与未去空格） -> V2（完整修复，用于演示红绿 Diff 与进步之星！）
    const s1CodeV1 = `import { computed, ref } from 'vue';

export interface TaskItem {
  id: string;
  title: string;
  status: 'todo' | 'done';
}

export function useTaskFilter(items: TaskItem[]) {
  const keyword = ref('');
  const status = ref<'all' | 'todo' | 'done'>('all');

  const visibleItems = computed(() => {
    return items.filter((item) => {
      if (status.value !== 'all' && item.status !== status.value) {
        return false;
      }
      return item.title.includes(keyword.value);
    });
  });

  return { keyword, status, visibleItems };
}
`;
    const s1ViewV1 = `<script setup lang="ts">
import { useTaskFilter, type TaskItem } from './useTaskFilter';
const props = defineProps<{ items: TaskItem[] }>();
const { keyword, status, visibleItems } = useTaskFilter(props.items);
</script>

<template>
  <section class="task-board">
    <input v-model="keyword" placeholder="搜索任务" />
    <select v-model="status">
      <option value="all">全部</option>
      <option value="todo">进行中</option>
      <option value="done">已完成</option>
    </select>
    <ul>
      <li v-for="item in visibleItems" :key="item.id">{{ item.title }}</li>
    </ul>
  </section>
</template>
`;

    const s1CodeV2 = `import { computed, ref } from 'vue';

export interface TaskItem {
  id: string;
  title: string;
  status: 'todo' | 'done';
}

export function useTaskFilter(items: TaskItem[]) {
  const keyword = ref('');
  const status = ref<'all' | 'todo' | 'done'>('all');

  const normalizedQuery = computed(() => keyword.value.trim().toLowerCase());

  const visibleItems = computed(() => {
    return items.filter((item) => {
      if (status.value !== 'all' && item.status !== status.value) {
        return false;
      }
      if (!normalizedQuery.value) return true;
      return item.title.toLowerCase().includes(normalizedQuery.value);
    });
  });

  function resetFilters() {
    keyword.value = '';
    status.value = 'all';
  }

  return { keyword, status, visibleItems, resetFilters };
}
`;
    const s1ViewV2 = `<script setup lang="ts">
import { useTaskFilter, type TaskItem } from './useTaskFilter';
const props = defineProps<{ items: TaskItem[] }>();
const { keyword, status, visibleItems, resetFilters } = useTaskFilter(props.items);
</script>

<template>
  <section class="task-board">
    <input v-model="keyword" placeholder="搜索任务关键词" />
    <select v-model="status">
      <option value="all">全部</option>
      <option value="todo">进行中</option>
      <option value="done">已完成</option>
    </select>
    <div v-if="!visibleItems.length" class="empty-state" role="status">
      <p>当前筛选条件下没有匹配的任务。</p>
      <button type="button" @click="resetFilters">清空筛选条件</button>
    </div>
    <ul v-else>
      <li v-for="item in visibleItems" :key="item.id">{{ item.title }}</li>
    </ul>
  </section>
</template>
`;

    const s1v1 = await makeSub(
      s1,
      "陈思源",
      1,
      { "src/useTaskFilter.ts": s1CodeV1, "src/TaskBoard.vue": s1ViewV1 },
      "首次提交：实现基础搜索与状态筛选",
    );
    const s1v2 = await makeSub(
      s1,
      "陈思源",
      2,
      { "src/useTaskFilter.ts": s1CodeV2, "src/TaskBoard.vue": s1ViewV2 },
      "V2 复提：修复大小写/空格搜索问题，并补充空状态与一键重置",
    );

    // 给陈思源 V1 写入「需修改」历史评价，给 V2 写入已就绪 AI 预检报告（待教师在沉浸批改台一键采纳！）
    await tx.query(
      `INSERT INTO course_evaluations(
         id,submission_id,teacher_id,revision,status,feedback,outcome,
         criterion_reviews,inline_comments,score,max_score,published_at
       ) VALUES($1,$2,$3,1,'published',$4,'needs_revision',$5,$6,60,100,clock_timestamp())`,
      [
        randomUUID(),
        s1v1.subId,
        teacherId,
        "基础筛选可用，但大小写未归一化，且缺少无结果时的空状态提示。",
        JSON.stringify([
          { requirementId: "R1", status: "partial", score: 25, maxScore: 40, comment: "未 trim 和忽略大小写", source: "manual", evidence: [] },
          { requirementId: "R2", status: "achieved", score: 30, maxScore: 30, comment: "状态联动正确", source: "manual", evidence: [] },
          { requirementId: "R3", status: "needs_revision", score: 5, maxScore: 30, comment: "缺少空列表兜底与重置按钮", source: "manual", evidence: [] },
        ]),
        JSON.stringify([
          { id: randomUUID(), path: "src/useTaskFilter.ts", startLine: 18, endLine: 18, body: "建议对 keyword.value 做 trim().toLowerCase() 处理", severity: "warning", origin: "teacher" },
        ]),
      ],
    );

    const aiReportV2 = {
      summary: "V2 版本已全面修复 R1 的大小写/空格匹配及 R3 的空列表兜底与重置交互，各项核心目标均有清晰源码依据。",
      findings: [
        {
          requirementId: "R1",
          verdict: "met",
          explanation: "通过 normalizedQuery 统一对搜索词执行 trim() 和 toLowerCase()，并在匹配时将 item.title 转为小写比较。",
          impact: "满足大小写无关与去空格检索要求。",
          evidence: [{ path: "src/useTaskFilter.ts", start: 13, end: 22 }],
          suggestion: "保持当前清晰实现即可。",
          verification: "输入含首尾空格和大写字母的关键词观察筛选结果。",
        },
        {
          requirementId: "R2",
          verdict: "met",
          explanation: "visibleItems 同时判断 status 状态过滤与关键词过滤，双向绑定触发即时重算。",
          impact: "多条件联动正常。",
          evidence: [{ path: "src/useTaskFilter.ts", start: 15, end: 23 }],
          suggestion: "可考虑为大量数据增加防抖。",
          verification: "先切状态再输入关键词检查列表变化。",
        },
        {
          requirementId: "R3",
          verdict: "met",
          explanation: "模板通过 v-if='!visibleItems.length' 渲染空状态提示，并绑定 resetFilters 清空所有条件。",
          impact: "显著改善空列表下的可恢复性体验。",
          evidence: [{ path: "src/TaskBoard.vue", start: 15, end: 18 }],
          suggestion: "可区分“原本无数据”与“筛选无结果”两类提示。",
          verification: "输入不存在的关键词并点击清空筛选条件按钮。",
        },
      ],
      limitations: ["静态代码分析，未实际运行浏览器构建与交互测试。"],
      coveredPaths: ["src/useTaskFilter.ts", "src/TaskBoard.vue"],
      unreadPaths: [],
    };
    const traceEvents = [
      { stage: "auth_verified", label: "权限与快照核验", at: new Date(Date.now() - 8000).toISOString() },
      { stage: "scope_locked", label: "读取 2/2 个文件（1,180 B）", at: new Date(Date.now() - 6000).toISOString() },
      { stage: "model_invoked", label: "按 3 项标准比对源码", at: new Date(Date.now() - 3000).toISOString() },
      { stage: "policy_verified", label: "行号校验通过", at: new Date().toISOString() },
    ];
    const s1v2AnalysisId = randomUUID();
    await tx.query(
      `INSERT INTO course_analyses(
         id,snapshot_id,task_revision_id,submission_id,self_check_id,
         billing_user_id,level,question,status,model_config,consent,report,usage,trace_events,finished_at
       ) VALUES($1,$2,$3,$4,NULL,$5,1,'','succeeded',$6,$7,$8,$9,$10,clock_timestamp())`,
      [
        s1v2AnalysisId,
        s1v2.snapshotId,
        revId,
        s1v2.subId,
        teacherId,
        JSON.stringify({ provider: "deepseek", model: "deepseek-chat" }),
        JSON.stringify({ confirmed: true }),
        JSON.stringify(aiReportV2),
        JSON.stringify({ inputTokens: 486, outputTokens: 312 }),
        JSON.stringify(traceEvents),
      ],
    );
    await tx.query(
      `INSERT INTO course_evaluations(
         id,submission_id,teacher_id,analysis_id,revision,status,feedback,outcome,
         criterion_reviews,inline_comments,score,max_score
       ) VALUES($1,$2,$3,$4,1,'draft',$5,'achieved',$6,'[]',92,100)`,
      [
        randomUUID(),
        s1v2.subId,
        teacherId,
        s1v2AnalysisId,
        "三项要求都已完成，复提修复到位。下一次可以试着给空状态补一句“当前筛选条件”，让用户知道为什么没有结果。",
        JSON.stringify([
          {
            requirementId: "R1",
            status: "achieved",
            comment: "通过 normalizedQuery 统一对搜索词执行 trim() 和 toLowerCase()，并在匹配时将 item.title 转为小写比较。 建议：保持当前清晰实现即可。",
            source: "ai_adopted",
            decision: "adopted",
            evidence: [{ path: "src/useTaskFilter.ts", start: 13, end: 22 }],
          },
          {
            requirementId: "R2",
            status: "achieved",
            comment: "建议：本任务数据量不需要防抖，computed 已经足够；下一步可以给筛选结果加计数提示。",
            source: "ai_edited",
            decision: "revised",
            originalAiText: "建议：可考虑为大量数据增加防抖。",
            revisedBy: "林",
            revisedAt: "19:31",
            evidence: [{ path: "src/useTaskFilter.ts", start: 15, end: 23 }],
          },
          {
            requirementId: "R3",
            status: "achieved",
            comment: "",
            source: "manual",
            decision: "pending",
            evidence: [{ path: "src/TaskBoard.vue", start: 15, end: 18 }],
          },
        ]),
      ],
    );

    // 王梓涵与李明轩（两份结构高度相似但改了变量名的提交，且都缺 R3 空状态 -> 演示学情热力图 + 代码相似度核实！）
    const s2Code = `import { computed, ref } from 'vue';

export function filterTasks(rows: Array<{ id: string; title: string; state: string }>) {
  const queryText = ref('');
  const activeState = ref('all');

  const filtered = computed(() => {
    const out = [];
    const q = queryText.value.trim().toLowerCase();
    for (let i = 0; i < rows.length; i++) {
      const current = rows[i];
      if (activeState.value !== 'all' && current.state !== activeState.value) {
        continue;
      }
      if (!q || current.title.toLowerCase().includes(q)) {
        out.push(current);
      }
    }
    return out;
  });

  return { queryText, activeState, filtered };
}
`;
    const s3Code = `import { computed, ref } from 'vue';

// 仅修改变量名与注释的相似实现
export function searchRecords(list: Array<{ id: string; title: string; state: string }>) {
  const kw = ref('');
  const tab = ref('all');

  const matched = computed(() => {
    const res = [];
    const needle = kw.value.trim().toLowerCase();
    for (let idx = 0; idx < list.length; idx++) {
      const item = list[idx];
      if (tab.value !== 'all' && item.state !== tab.value) {
        continue;
      }
      if (!needle || item.title.toLowerCase().includes(needle)) {
        res.push(item);
      }
    }
    return res;
  });

  return { kw, tab, matched };
}
`;
    const s2v1 = await makeSub(s2, "王梓涵", 1, { "src/filterTasks.ts": s2Code }, "提交筛选逻辑，空状态组件暂未补全");
    const s3v1 = await makeSub(s3, "李明轩", 1, { "src/searchRecords.ts": s3Code }, "完成关键词与状态筛选");

    // 赵雨桐：已完成且教师已发布的优秀范例
    const s4v1 = await makeSub(
      s4,
      "赵雨桐",
      1,
      { "src/useTaskFilter.ts": s1CodeV2, "src/TaskBoard.vue": s1ViewV2 },
      "完整实现筛选、联动与无障碍空状态引导",
    );
    await tx.query(
      `INSERT INTO course_evaluations(
         id,submission_id,teacher_id,revision,status,feedback,outcome,
         criterion_reviews,inline_comments,score,max_score,published_at
       ) VALUES($1,$2,$3,1,'published',$4,'achieved',$5,$6,96,100,clock_timestamp())`,
      [
        randomUUID(),
        s4v1.subId,
        teacherId,
        "实现完整规范，空状态增加了 role='status' 无障碍语义，可作为课堂示范案例。",
        JSON.stringify([
          { requirementId: "R1", status: "achieved", score: 40, maxScore: 40, comment: "规范", source: "manual", evidence: [] },
          { requirementId: "R2", status: "achieved", score: 30, maxScore: 30, comment: "联动准确", source: "manual", evidence: [] },
          { requirementId: "R3", status: "achieved", score: 26, maxScore: 30, comment: "空状态清晰", source: "manual", evidence: [] },
        ]),
        JSON.stringify([
          { id: randomUUID(), path: "src/TaskBoard.vue", startLine: 15, endLine: 18, body: "空状态区域补充了 role='status' 非常加分！", severity: "info", origin: "teacher" },
        ]),
      ],
    );

    // 给王梓涵和李明轩挂上已发布的“需修改”评价（均卡在 R3 空状态），让学情台热力图立刻饱满！
    for (const sub of [s2v1, s3v1]) {
      await tx.query(
        `INSERT INTO course_evaluations(
           id,submission_id,teacher_id,revision,status,feedback,outcome,
           criterion_reviews,inline_comments,score,max_score,published_at
         ) VALUES($1,$2,$3,1,'published',$4,'needs_revision',$5,'[]',68,100,clock_timestamp())`,
        [
          randomUUID(),
          sub.subId,
          teacherId,
          "筛选逻辑基本正确，但缺少空列表状态 UI 与一键重置按钮，请对照 R3 补充后复提。",
          JSON.stringify([
            { requirementId: "R1", status: "achieved", score: 38, maxScore: 40, comment: "大小写与空格处理正确", source: "manual", evidence: [] },
            { requirementId: "R2", status: "achieved", score: 30, maxScore: 30, comment: "状态筛选正常", source: "manual", evidence: [] },
            { requirementId: "R3", status: "needs_revision", score: 0, maxScore: 30, comment: "未实现无匹配空状态与重置操作", source: "manual", evidence: [] },
          ]),
        ],
      );
    }

    // 预计算同班结构相似度线索
    const pairs = scanSubmissionSimilarity(
      [
        { submissionId: s2v1.subId, subjectId: s2v1.subjectId, subjectName: "王梓涵", sequence: 1, files: { "src/filterTasks.ts": s2Code } },
        { submissionId: s3v1.subId, subjectId: s3v1.subjectId, subjectName: "李明轩", sequence: 1, files: { "src/searchRecords.ts": s3Code } },
      ],
      "",
      0.55,
    );
    for (const p of pairs) {
      await tx.query(
        "INSERT INTO course_similarity_signals(id,task_id,left_submission_id,right_submission_id,score,matched_files) VALUES($1,$2,$3,$4,$5,$6)",
        [randomUUID(), taskId, p.leftSubmissionId, p.rightSubmissionId, p.score, JSON.stringify(p.matchedFiles)],
      );
    }

    // 教师常用评语模板
    for (const [label, content, cat] of [
      ["空状态缺失", "无匹配结果时缺少明确的空状态引导和重置筛选按钮，请对照 R3 补充。", "issue"],
      ["忽略大小写与空格", "检索前建议对关键词统一执行 trim().toLowerCase() 归一化处理。", "suggestion"],
      ["无障碍与代码整洁", "组件职责清晰且兼顾了无障碍语义，值得作为范例参考！", "praise"],
    ]) {
      await tx.query(
        "INSERT INTO teacher_comment_templates(id,teacher_id,class_id,label,content,category,use_count) VALUES($1,$2,NULL,$3,$4,$5,3)",
        [randomUUID(), teacherId, label, content, cat],
      );
    }
  });
}

await seedPreviewData();

const userModels = createUserModelService(db, await loadModelVaultKey(db));
const app = await createApp(db, {
  userModels,
  origin: process.env.APP_ORIGIN ?? "http://127.0.0.1:5174",
  additionalOrigins: ["http://localhost:5174", "http://127.0.0.1:5173", "http://localhost:5173"],
  secure: false,
  executionApproved: false,
  businessVersion: 2,
  model: "unconfigured",
  image: "not-configured",
});

const port = Number(process.env.API_PORT ?? 3100);
await app.listen({ port, host: "127.0.0.1" });
console.log(`知因 CodeLab V2.0 体验 API 已就绪：http://127.0.0.1:${port}`);
console.log(`教师体验账号：teacher@codelab.local / ${demoPassword}`);
console.log(`学生体验账号：student@codelab.local / ${demoPassword}`);

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
