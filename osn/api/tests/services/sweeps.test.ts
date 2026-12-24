import { it, expect, describe } from "@effect/vitest";
import { handleHolds } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Effect, Logger } from "effect";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { NO_DELETION_APPS } from "../../src/services/deletion-apps";
import { runLocalSweeps } from "../../src/services/sweeps";
import { createTestLayerWithSqlite } from "../helpers/db";

describe("runLocalSweeps", () => {
  it.effect("goes on past a failing sweep to the last one, the invite sweep", () => {
    const lines: { level: string; message: unknown }[] = [];
    const logged = Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        lines.push(line);
      }),
    ]);
    const { layer, sqlite } = createTestLayerWithSqlite();
    sqlite.run("DROP TABLE deletion_jobs");
    const nowSec = toEpochSeconds(now());
    sqlite.run(
      `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at)
       VALUES ('acc_inv', 'inv@example.com', 'pk-user-inv', 0, 0)`,
    );
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES ('usr_owner', 'acc_inv', 'owner', 1, 0, 0), ('usr_invitee', 'acc_inv', 'invitee', 0, 0, 0)`,
    );
    sqlite.run(
      `INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at)
       VALUES ('org_inv', 'acme', 'Acme', 'usr_owner', 0, 0)`,
    );
    sqlite.run(
      `INSERT INTO organisation_invites
         (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at)
       VALUES ('orgi_expired', 'org_inv', 'usr_invitee', 'usr_owner', 'member', 'member', 0, ?)`,
      [nowSec - 1],
    );

    return Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .insert(handleHolds)
          .values({ handle: "a".repeat(64), accountId: null, releaseAt: nowSec - 1, createdAt: 0 }),
      );

      yield* runLocalSweeps(NO_DELETION_APPS, 4);

      expect(yield* Effect.promise(() => db.select().from(handleHolds))).toEqual([]);
      expect(sqlite.query("SELECT id FROM organisation_invites").all()).toEqual([]);
      const failed = lines
        .filter((line) => line.level === "ERROR")
        .map((line) => (line.message as unknown[])[0])
        .filter((message) => typeof message === "string" && message.endsWith("sweep failed"));
      expect(failed).toEqual(["fan-out retry sweep failed", "hard-delete sweep failed"]);
    }).pipe(Effect.provide(layer), Effect.provide(logged));
  });
});
