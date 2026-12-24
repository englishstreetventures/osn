import type { D1Database, D1PreparedStatement, D1Result } from "@cloudflare/workers-types";
import { makeResendEmailLive } from "@shared/email";
import { Effect } from "effect";

import { createD1Db, DbService } from "../../../src/db";
import { guestLinkKeysFor } from "../../../src/lib/guest-comms-links";
import { runCire } from "../../../src/observability";
import { guestCommsService } from "../../../src/services/guest-comms";

/** What one send made D1 do, as D1 reports it. */
export interface SendCost {
  calls: number;
  statements: number;
  rowsRead: number;
  rowsWritten: number;
}

/** The fixture's answer: what came of the send, by result, and what it cost. */
export interface SendReport {
  readonly results: Readonly<Record<string, number>>;
  readonly d1: SendCost;
}

function counted(d1: D1Database, cost: SendCost): Pick<D1Database, "prepare" | "batch"> {
  const add = <T extends D1Result>(result: T): T => {
    cost.statements += 1;
    cost.rowsRead += result.meta.rows_read;
    cost.rowsWritten += result.meta.rows_written;
    return result;
  };
  return {
    prepare: (query) => d1.prepare(query),
    batch: async <T>(statements: D1PreparedStatement[]) => {
      cost.calls += 1;
      return (await d1.batch<T>(statements)).map(add);
    },
  };
}

export default {
  async fetch(
    request: Request,
    env: { readonly DB: D1Database; readonly LINK_SECRET: string },
  ): Promise<Response> {
    const weddingId = new URL(request.url).searchParams.get("wedding") ?? "";
    const cost: SendCost = { calls: 0, statements: 0, rowsRead: 0, rowsWritten: 0 };
    const sent = await runCire(
      guestCommsService
        .send(
          {
            weddingId,
            kind: "save_the_date",
            households: "all",
            hostOsnProfileId: `usr_${weddingId}`,
            compose: () => ({
              template: "guest-address-confirmation",
              data: { confirmUrl: "https://kind.example.test" },
            }),
          },
          {
            links: {
              apiOrigin: "https://api.example.test",
              keys: guestLinkKeysFor(env.LINK_SECRET)!,
              privacyNoticeUrl: "https://invite.example.test/privacy",
            },
            restoreStop: { bucket: undefined, deployed: false },
          },
        )
        .pipe(
          Effect.provideService(DbService, createD1Db(counted(env.DB, cost))),
          Effect.provide(
            makeResendEmailLive({ apiKey: "re_stub", fromAddress: "hello@example.test" }),
          ),
        ),
    );
    const results: Record<string, number> = {};
    for (const o of sent.outcomes) {
      const key = `${o.kind}/${o.result}`;
      results[key] = (results[key] ?? 0) + 1;
    }
    return Response.json({ results, d1: cost } satisfies SendReport);
  },
};
