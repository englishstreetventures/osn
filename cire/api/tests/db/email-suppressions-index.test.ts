import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { claimService } from "../../src/services/claim";
import {
  holdsOwnOptOut,
  suppressedAmong,
  undoOptOutStatement,
} from "../../src/services/email-suppression";
import { planGuestMail } from "../../src/services/guest-comms-plan";
import { guestEmailService } from "../../src/services/guest-email";

interface Captured {
  sql: string;
  params: unknown[];
}

function capture(db: TestDb): Captured[] {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const seen: Captured[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["all", "values", "run", "get"] as const) {
        const original = statement[method].bind(statement) as (...p: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            seen.push({ sql, params });
            return original(...params);
          },
        });
      }
      return statement;
    },
  });
  return seen;
}

function weddingWideReads(db: TestDb, statements: readonly Captured[]): string[] {
  const reads: string[] = [];
  for (const { sql, params } of statements) {
    if (!/email_suppressions/.test(sql)) continue;
    const plan = db.$client
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as never[])) as Array<{ detail: string }>;
    for (const { detail } of plan) {
      if (
        /^SCAN email_suppressions\b/.test(detail) ||
        /^SEARCH email_suppressions .*\(wedding_id=\?\)$/.test(detail)
      ) {
        reads.push(`${detail}  ←  ${sql.slice(0, 80)}`);
      }
    }
  }
  return reads;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const UNSUBSCRIBES_READ = /^select substr\("email_suppressions"\."email_hash", -64\) as "hash"/;

const W = "wedding-index";
const HASH = `${"a".repeat(64)}${"b".repeat(64)}`;

describe("a seat's suppression rows are reached by its address, not by reading the wedding's", () => {
  it("in the guest list, a send's plan, the household's view, a seat's own removal and the warnings of an import, with one read of the wedding's unsubscribes a send matches linked accounts against", async () => {
    const db = createDb(":memory:");
    const seen = capture(db);
    await run(db, claimService.getAllGuests(W));
    await run(
      db,
      planGuestMail(
        { weddingId: W, kind: "save_the_date", households: "all" },
        Temporal.Instant.fromEpochMilliseconds(0),
        true,
      ),
    );
    await run(db, guestEmailService.memberMail("family", "guest"));
    await run(db, holdsOwnOptOut({ weddingId: W, emailHash: HASH, guestId: "guest" }));
    await run(db, suppressedAmong(W, [HASH, `${"c".repeat(64)}${"d".repeat(64)}`]));
    await run(
      db,
      Effect.gen(function* () {
        const handle = yield* DbService;
        yield* Effect.promise(async () => {
          await undoOptOutStatement(handle, { weddingId: W, emailHash: HASH, guestId: "guest" });
        });
      }),
    );

    const lookups = seen.filter(({ sql }) => /email_suppressions/.test(sql));
    expect(lookups.filter(({ sql }) => UNSUBSCRIBES_READ.test(sql))).toHaveLength(1);
    expect(lookups.length).toBeGreaterThanOrEqual(7);
    expect(
      weddingWideReads(
        db,
        lookups.filter(({ sql }) => !UNSUBSCRIBES_READ.test(sql)),
      ),
    ).toEqual([]);
  });
});
