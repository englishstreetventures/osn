import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { Layer, Logger } from "effect";
import { Miniflare } from "miniflare";

import { createDisplayNameSweepRoutes } from "../../src/routes/display-name-sweep";
import { holdQueries } from "../helpers/held-query";

/**
 * The display-name run on real D1 (Miniflare). It reads a stored value's type,
 * its length in bytes and whether it holds a NUL in SQL, and writes each name
 * in one batch with the run's cursor, every write conditional on the value it
 * read and on the cursor. This proves those expressions and that batch on the
 * driver production runs, where the route tests prove them on bun:sqlite.
 */

setDefaultTimeout(30_000);

const SECRET = "display-name-secret-for-tests-0123456789abcdef";
const T0 = Date.UTC(2026, 11, 1) / 1_000;
const NOW = T0 + 86_400;

let mf: Miniflare;
let d1: DrizzleD1;
let hold: ReturnType<typeof holdQueries>["hold"];
let app: ReturnType<typeof createDisplayNameSweepRoutes>;
const logs: { readonly message: unknown }[] = [];

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  const held = holdQueries(createD1Db(d1));
  hold = held.hold;
  app = createDisplayNameSweepRoutes(
    { secret: SECRET },
    Layer.succeed(Db, { db: held.db }),
    Logger.layer([
      Logger.map(Logger.formatStructured, (line) => {
        logs.push(line as { readonly message: unknown });
      }),
    ]),
    undefined,
    { now: () => new Date(NOW * 1_000) },
  );
});

afterAll(async () => {
  await mf?.dispose();
});

async function profile(id: string, name: string | ArrayBuffer): Promise<void> {
  await d1
    .prepare(
      "INSERT INTO accounts (id, email, passkey_user_id, max_profiles, created_at, updated_at) VALUES (?, ?, ?, 5, ?, ?)",
    )
    .bind(`acc_${id}`, `${id}@example.test`, crypto.randomUUID(), T0, T0)
    .run();
  await d1
    .prepare(
      "INSERT INTO users (id, account_id, handle, display_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
    )
    .bind(id, `acc_${id}`, `h_${id}`, name, T0, T0)
    .run();
}

const row = (id: string) =>
  d1
    .prepare(
      "SELECT typeof(display_name) AS type, display_name AS name, updated_at AS updated FROM users WHERE id = ?",
    )
    .bind(id)
    .first<{ type: string; name: unknown; updated: number }>();

async function call(body: Record<string, unknown>) {
  const response = await app.handle(
    new Request("http://osn.test/internal/display-names/normalise", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("display-name run on D1", () => {
  it("decides over-long, NUL-holding and non-text values unread, and writes each change once", async () => {
    await profile("usr_d1", "é".repeat(160)); // 320 bytes
    await profile("usr_d2", "Ada\u0000Lovelace");
    await profile("usr_d3", new Uint8Array([0x41, 0x64, 0x61]).buffer);
    await profile("usr_d4", "  Grace  ");
    await profile("usr_d5", "\u202Enimda");
    await profile("usr_d6", "Kai Sørensen");
    expect((await row("usr_d2"))?.type).toBe("text");
    expect((await row("usr_d3"))?.type).toBe("blob");

    const dry = await call({ dryRun: true });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({
      finished: true,
      scanned: 6,
      kept: 1,
      trimmed: 1,
      tooLong: 1,
      hidden: 2,
      notText: 1,
      written: 0,
    });
    expect((await row("usr_d1"))?.updated).toBe(T0);

    const applied = await call({ dryRun: false });
    expect(applied.body).toMatchObject({ finished: true, scanned: 6, written: 5 });
    for (const id of ["usr_d1", "usr_d2", "usr_d3", "usr_d5"]) {
      expect({ id, ...(await row(id)) }).toEqual({ id, type: "null", name: null, updated: NOW });
    }
    expect(await row("usr_d4")).toEqual({ type: "text", name: "Grace", updated: NOW });
    expect(await row("usr_d6")).toEqual({ type: "text", name: "Kai Sørensen", updated: T0 });

    const again = await call({ dryRun: false });
    expect(again.body).toMatchObject({ finished: true, scanned: 2, kept: 2, written: 0 });
  });

  it("writes nothing from a batch whose run moved on after the call read it", async () => {
    for (let i = 0; i < 201; i += 1) {
      await profile(`usr_e${String(i).padStart(4, "0")}`, i === 200 ? "\u200B" : `Person ${i}`);
    }
    // The first call reads a full page, so the run goes on past it.
    const first = await call({ dryRun: false });
    expect(first.body).toMatchObject({ finished: false });

    const held = hold(/^update "users"/);
    const pending = call({ dryRun: false, runId: first.body.runId });
    await held.reached;
    await d1.prepare("UPDATE display_name_sweeps SET cursor = 'usr_zzzz'").run();
    held.release();
    expect(await pending).toEqual({ status: 409, body: { error: "busy" } });
    expect(await row("usr_e0200")).toEqual({ type: "text", name: "\u200B", updated: T0 });
  });

  it("puts no name and no profile id in the log line of a write D1 refuses", async () => {
    await d1.prepare("DELETE FROM display_name_sweeps").run();
    await d1.prepare("DELETE FROM users").run();
    await profile("usr_redact_failed", "Zelda\u202Esecret-name-failed");
    await d1
      .prepare(
        "CREATE TRIGGER refuse_update BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'refused'); END",
      )
      .run();
    logs.length = 0;
    expect(await call({ dryRun: false })).toEqual({ status: 500, body: { error: "internal" } });
    await d1.prepare("DROP TRIGGER refuse_update").run();
    expect(logs.filter((line) => line.message === "display name sweep failed")).toHaveLength(1);
    const text = JSON.stringify(logs);
    for (const value of ["secret-name", "usr_redact_failed", "Zelda"]) {
      expect({ value, present: text.includes(value) }).toEqual({ value, present: false });
    }
  });
});
