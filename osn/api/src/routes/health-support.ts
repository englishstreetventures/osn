import {
  createWorkerHealthRoutes,
  type WorkerHealthGuards,
  type WorkerHealthProbe,
} from "./health-worker";

/**
 * `GET /health/support`: whether the Musubi support Worker, whose own host
 * answers its owner alone, can read its database (`createWorkerHealthRoutes`).
 * Dev's post-deploy smoke check asks it; no Worker is bound on production, and
 * nothing asks there.
 */
export const createSupportHealthRoutes = (
  support: WorkerHealthProbe | null,
  ...guards: WorkerHealthGuards
) =>
  createWorkerHealthRoutes(
    {
      path: "/health/support",
      limiterPrefix: "support",
      service: "Musubi support",
      probe: support,
    },
    ...guards,
  );
