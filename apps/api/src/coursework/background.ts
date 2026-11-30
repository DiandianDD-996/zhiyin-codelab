import { setTimeout as delay } from "node:timers/promises";
import type { FastifyInstance } from "fastify";
import {
  courseAnalysisTick,
  parseCourseworkConcurrency,
} from "../coursework-agent.js";
import { courseImportTick } from "../coursework-sources.js";
import type { CourseworkRouteDeps } from "./access.js";

export function registerCourseworkBackground(
  api: FastifyInstance,
  { db, resolve, vault }: CourseworkRouteDeps,
) {
  const controller = new AbortController();
  const concurrency = parseCourseworkConcurrency(
    process.env.COURSEWORK_ANALYSIS_CONCURRENCY,
    4,
  );
  let work: Promise<void> | undefined;

  api.addHook("onReady", async () => {
    const importLoop = (async () => {
      while (!controller.signal.aborted) {
        try {
          await courseImportTick(db, controller.signal, vault);
        } catch {
          api.log.error("COURSEWORK_IMPORT_WORKER_UNAVAILABLE");
        }
        try {
          await delay(1000, undefined, { signal: controller.signal });
        } catch {
          break;
        }
      }
    })();

    const analysisSlots = Array.from({ length: concurrency }, () =>
      (async () => {
        while (!controller.signal.aborted) {
          let claimed = false;
          try {
            claimed = await courseAnalysisTick(db, resolve, controller.signal, {
              maxConcurrency: concurrency,
            });
          } catch {
            api.log.error("COURSEWORK_ANALYSIS_WORKER_UNAVAILABLE");
          }
          if (claimed) continue;
          try {
            await delay(1000, undefined, { signal: controller.signal });
          } catch {
            break;
          }
        }
      })(),
    );

    work = Promise.all([importLoop, ...analysisSlots]).then(() => undefined);
  });

  api.addHook("onClose", async () => {
    controller.abort();
    await work;
  });
}
