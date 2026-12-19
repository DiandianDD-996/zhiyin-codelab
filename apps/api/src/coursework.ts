import type { FastifyInstance } from "fastify";
import type { DB } from "./db.js";
import type { SourceProviderResolver } from "./user-model-settings.js";
import { courseFail as fail } from "./coursework-common.js";
import type { CourseVault } from "./coursework-sources.js";
import { registerAssignmentRoutes } from "./coursework/assignments.js";
import { registerImportRoutes } from "./coursework/imports.js";
import { registerSubmissionRoutes } from "./coursework/submissions.js";
import { registerEvaluationRoutes } from "./coursework/evaluations.js";
import { registerWorkbenchRoutes } from "./coursework/workbench.js";
import { registerClassesHubRoutes } from "./coursework/classes-hub.js";
import { registerAnalyticsAndPoolRoutes } from "./coursework/analytics.js";
import { registerCourseworkBackground } from "./coursework/background.js";

export {
  courseAssignmentAccess,
  courseTaskAccess,
  courseSubjectAccess,
  courseSubmissionAccess,
  courseWindow,
} from "./coursework/access.js";

export async function registerCoursework(
  api: FastifyInstance,
  db: DB,
  options: {
    resolve?: SourceProviderResolver;
    vault?: CourseVault;
    enabled?: boolean;
    background?: boolean;
  } = {},
) {
  const enabled =
    options.enabled ?? process.env.CODELAB_COURSEWORK_ENABLED !== "false";
  api.get("/coursework/status", async () => ({ enabled }));
  const deps = { db, resolve: options.resolve, vault: options.vault };
  await api.register(async (routes) => {
    routes.addHook("preHandler", async () => {
      if (!enabled) fail("COURSEWORK_DISABLED", "任务化升级入口暂未开放", 404);
    });
    registerAssignmentRoutes(routes, deps);
    registerImportRoutes(routes, deps);
    registerSubmissionRoutes(routes, deps);
    registerEvaluationRoutes(routes, deps);
    registerWorkbenchRoutes(routes, deps);
    registerClassesHubRoutes(routes, deps);
    registerAnalyticsAndPoolRoutes(routes, deps);
  });
  if (enabled && options.background !== false) {
    registerCourseworkBackground(api, deps);
  }
}
