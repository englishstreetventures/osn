import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { weddingOwner } from "../middleware/wedding-owner";
import { runCire } from "../observability";
import { decodeOnboardingBody } from "../schemas/onboarding";
import { onboardingService } from "../services/onboarding";

const MAX_ONBOARDING_BYTES = 1024;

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
          const raw = await readBoundedJson(request, MAX_ONBOARDING_BYTES);
          if (raw === null) {
            set.status = 413;
            return PAYLOAD_TOO_LARGE;
          }
          return runCire(
            decodeOnboardingBody(raw.value).pipe(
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
              Effect.tapDefect((cause) =>
                Effect.logError("onboarding handler defect", cause).pipe(
                  Effect.annotateLogs({ weddingId }),
                ),
              ),
              Effect.catchDefect(() => {
                set.status = 500;
                return Effect.succeed({ error: "internal" });
              }),
            ),
          );
        }),
    );
