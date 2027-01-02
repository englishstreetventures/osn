import {
  createWorkerHealthRoutes,
  type WorkerHealthGuards,
  type WorkerHealthProbe,
} from "./health-worker";

/**
 * `GET /health/ai`: whether the Musubi AI Worker, which has no public host of
 * its own, can read its database (`createWorkerHealthRoutes`). The answer says
 * nothing of whether AI is on or keyed, which the Worker reports beside `ok`.
 * Dev's post-deploy smoke check asks it; no Worker is bound on production, and
 * nothing asks there.
 */
export const createAiHealthRoutes = (ai: WorkerHealthProbe | null, ...guards: WorkerHealthGuards) =>
  createWorkerHealthRoutes(
    { path: "/health/ai", limiterPrefix: "ai", service: "Musubi AI", probe: ai },
    ...guards,
  );
