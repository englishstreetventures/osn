import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { osnArcAdmits, OSN_ARC_SCOPES, type CireOsnArc } from "../lib/osn-arc";
import { metricAccountExport } from "../metrics";
import { runCire } from "../observability";
import { accountExportService } from "../services/account-export";

const MAX_PROFILE_IDS = 100;

const ProfileId = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^usr_[A-Za-z0-9_]+$/),
);

const ExportBody = Schema.Struct({
  profile_ids: Schema.Array(ProfileId).check(Schema.isMaxLength(MAX_PROFILE_IDS)),
});

export interface InternalAccountExportOptions {
  /** Where osn-api's keys are, and the secret that gates fetching them. */
  readonly osnArc: CireOsnArc;
  /** The organiser portal, where a wedding's download page is. */
  readonly organiserOrigin: string;
}

export const createInternalAccountExportRoutes = (
  db: Db,
  { osnArc, organiserOrigin }: InternalAccountExportOptions,
) =>
  new Elysia({ prefix: "/internal" }).post(
    "/account-export",
    async ({ request, set }) => {
      if (
        !(await osnArcAdmits(request.headers.get("authorization"), osnArc, OSN_ARC_SCOPES.export))
      ) {
        set.status = 401;
        return { error: "unauthorized" };
      }
      const raw: unknown = await request.json().catch(() => null);
      const body = Schema.decodeUnknownOption(ExportBody)(raw);
      if (Option.isNone(body)) {
        set.status = 400;
        return { error: "invalid_request" };
      }

      const lines = await runCire(
        accountExportService.weddingSeats(body.value.profile_ids, organiserOrigin).pipe(
          Effect.provideService(DbService, db),
          Effect.catchDefect(() => Effect.logError("account export failed").pipe(Effect.as(null))),
        ),
      );
      if (lines === null) {
        metricAccountExport("error");
        set.status = 500;
        return { error: "internal_error" };
      }
      metricAccountExport("ok");
      return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), {
        headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
      });
    },
    { parse: () => ({}) },
  );
