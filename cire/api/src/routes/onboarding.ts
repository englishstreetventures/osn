import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { weddingOwner } from "../middleware/wedding-owner";
import { runCire } from "../observability";
import { decodeOnboardingBody } from "../schemas/onboarding";
import { onboardingService } from "../services/onboarding";

export const createOnboardingRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .put("/onboarding", { parse: () => ({}) }, async ({ weddingId, request, set }) => {
          if (!weddingId) {
            set.status = 500;
            return { error: "internal" };
          }
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            decodeOnboardingBody(raw).pipe(
              Effect.flatMap((body) => onboardingService.save(weddingId, body)),
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => {
                set.status = 400;
                return Effect.succeed({ error: "Missing or invalid fields" });
              }),
              Effect.catchTag("OnboardingWriteError", () => {
                set.status = 500;
                return Effect.succeed({ error: "internal" });
              }),
            ),
          );
        }),
    );
