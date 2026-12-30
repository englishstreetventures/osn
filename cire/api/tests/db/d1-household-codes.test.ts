import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, guests, imports, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createSessionRoutedClient } from "../../src/db/d1-session";
import { createD1Db, DbService } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import type { DesiredFamily } from "../../src/schemas/import";
import { claimChanges, commitClaimStatement } from "../../src/services/changes";
import { captureBeforeImage } from "../../src/services/checkpoint";
import { familyDeactivateService } from "../../src/services/family-deactivate";
import { applyImport, diffAgainstDb, insertHouseholds } from "../../src/services/import";
import { createR2Stub, R2Service } from "../../src/services/r2-imports";
import { regenerateCodeService } from "../../src/services/regenerate-code";
import { remintCodesService } from "../../src/services/remint-codes";
import { recordRemovedStatement } from "../../src/services/removed-households";
import { revertImport } from "../../src/services/revert";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { Miniflare } from "../test-helpers/miniflare";

/* eslint-disable no-await-in-loop */

setDefaultTimeout(60_000);

let mf: Miniflare;
let db: Db;
let d1: D1Database;

const run = <A, E>(eff: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const stmt of ddlStatements(DDL)) await d1.prepare(stmt).run();
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
  const now = Temporal.Now.instant();
  await db.insert(weddings).values({
    id: BOOTSTRAP_WEDDING_ID,
    slug: "w",
    displayName: "W",
    createdAt: now,
    updatedAt: now,
  });
});

afterAll(async () => {
  await mf?.dispose();
});

describe("the codes of deleted households over real D1 (Miniflare)", () => {
  const NAMES = ["Kept", "Off", "Named", "Replaced"];
  const codeFor = (name: string) => `GONE-${name.toUpperCase()}`;
  const households = async () =>
    (await db.select().from(families)).filter(
      (f) => f.weddingId === BOOTSTRAP_WEDDING_ID && f.kind === "guest",
    );
  const named = async (name: string) => (await households()).find((f) => f.familyName === name)!;
  const wedding = async () =>
    (await db.select().from(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)))[0]!;
  const list = async (without: readonly string[]): Promise<DesiredFamily[]> => {
    const people = await db.select().from(guests);
    return (await households())
      .filter((f) => !without.includes(f.familyName))
      .map((f) => ({
        id: f.id,
        familyName: f.familyName,
        settled: true,
        guests: people
          .filter((g) => g.familyId === f.id && g.plusOneOfGuestId === null)
          .map((g) => ({
            id: g.id,
            firstName: g.firstName,
            lastName: g.lastName,
            nickname: g.nickname,
            eventNames: [],
            sortOrder: g.sortOrder,
          })),
      }));
  };
  const plan = (desired: readonly DesiredFamily[]) =>
    run(diffAgainstDb([], desired, BOOTSTRAP_WEDDING_ID, { scope: "guests", removeManual: true }));

  it("come back as they were deleted, and as new ones after a re-mint", async () => {
    const now = Temporal.Now.instant();
    for (const name of NAMES) {
      await db.insert(families).values({
        id: `fam_gone_${name}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: codeFor(name),
        familyName: name,
        createdAt: now,
        updatedAt: now,
      });
    }
    const r2 = createR2Stub();
    const runWithR2 = <A, E>(eff: Effect.Effect<A, E, DbService | R2Service>): Promise<A> =>
      run(eff.pipe(Effect.provideService(R2Service, r2)));
    const remove = async (id: string) => {
      const before = await runWithR2(
        captureBeforeImage(
          id,
          BOOTSTRAP_WEDDING_ID,
          "guests",
          Temporal.Now.instant().epochMilliseconds,
        ),
      );
      await run(applyImport(id, await plan(await list(NAMES)), BOOTSTRAP_WEDDING_ID));
      await db.insert(imports).values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        uploadedAt: now.epochMilliseconds,
        format: "csv",
        eventsR2Key: "",
        guestsR2Key: "",
        summary: JSON.stringify({ scope: "guests" }),
        status: "applied",
        appliedAt: now.epochMilliseconds,
        beforeEventsR2Key: before.eventsKey,
        beforeGuestsR2Key: before.guestsKey,
      });
      expect((await households()).filter((f) => NAMES.includes(f.familyName))).toEqual([]);
    };
    const state = async () =>
      Object.fromEntries(
        await Promise.all(
          NAMES.map(async (name) => {
            const { publicId, deactivatedAt } = await named(name);
            return [name, { code: publicId, off: deactivatedAt !== null }] as const;
          }),
        ),
      );

    await run(familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, "fam_gone_Off", true));
    await remove("imp_gone_1");
    for (const name of ["Named", "Replaced"]) {
      await db.insert(families).values({
        id: `fam_again_${name}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: `AGAIN-${name.toUpperCase()}`,
        familyName: ` ${name.toLowerCase()} `,
        createdAt: now,
        updatedAt: now,
      });
    }
    await run(
      familyDeactivateService.setDeactivated(BOOTSTRAP_WEDDING_ID, "fam_again_Named", true),
    );
    await run(regenerateCodeService.regenerate(BOOTSTRAP_WEDDING_ID, "fam_again_Replaced"));

    await runWithR2(revertImport("imp_gone_1", BOOTSTRAP_WEDDING_ID));
    const returned = {
      Kept: { code: codeFor("Kept"), off: false },
      Off: { code: codeFor("Off"), off: true },
      Named: { code: codeFor("Named"), off: true },
      Replaced: { code: codeFor("Replaced"), off: true },
    };
    expect(await state()).toEqual(returned);

    await remove("imp_gone_2");
    await run(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    await runWithR2(revertImport("imp_gone_2", BOOTSTRAP_WEDDING_ID));
    const after = await state();
    for (const name of NAMES) {
      expect(after[name]).toMatchObject({ off: false });
      expect(after[name]!.code.split("-")).toHaveLength(3);
    }
    await run(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "secure"));
  });

  it("a re-mint waits for a long import, and an import made in another style is refused", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      familyName: `Long ${i}`,
      settled: true,
      guests: [],
    }));
    const long = await plan([...(await list([])), ...many]);
    const { changeRev } = await wedding();
    const claim = await run(claimChanges(BOOTSTRAP_WEDDING_ID, String(changeRev)));
    const batchable = db as unknown as { batch: (statements: unknown[]) => Promise<unknown[]> };
    const batch = batchable.batch.bind(db);
    let batches = 0;
    let refused: unknown;
    batchable.batch = async (statements) => {
      const results = await batch(statements);
      batches += 1;
      if (batches === 1) {
        refused = await run(Effect.flip(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple")));
      }
      return results;
    };
    try {
      await run(
        applyImport("imp_long", long, BOOTSTRAP_WEDDING_ID, [
          commitClaimStatement(db, claim, null),
        ]),
      );
    } finally {
      batchable.batch = batch;
    }
    expect(batches).toBeGreaterThan(1);
    expect(refused).toMatchObject({ _tag: "ChangeConflict", reason: "in_progress" });
    const made = (await households()).filter((f) => f.familyName.startsWith("Long "));
    expect(made).toHaveLength(60);
    expect(await wedding()).toMatchObject({
      codeStyle: "secure",
      changeRev: changeRev + 1,
      changeClaim: null,
    });

    const late = await plan([
      ...(await list([])),
      { familyName: "Late", settled: true, guests: [] },
    ]);
    await run(remintCodesService.remint(BOOTSTRAP_WEDDING_ID, "simple"));
    const failed = await run(Effect.flip(applyImport("imp_late", late, BOOTSTRAP_WEDDING_ID)));
    expect(failed._tag).toBe("ImportError");
    expect(await named("Late")).toBeUndefined();
  });

  it("cost a few rows each to keep and to give back, however long the list", async () => {
    const W = "wed_long_list";
    const COUNT = 300;
    const now = Temporal.Now.instant();
    await db
      .insert(weddings)
      .values({ id: W, slug: W, displayName: W, createdAt: now, updatedAt: now });
    const removed = Array.from({ length: COUNT }, (_, i) => ({
      id: `fam_list_${i}`,
      familyName: `List ${i}`,
      publicId: `LIST-${i}`,
    }));
    await d1.batch(
      removed.map((f) =>
        d1
          .prepare(
            "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)",
          )
          .bind(f.id, W, f.publicId, f.familyName),
      ),
    );
    const rowsRead = async (statement: unknown) => {
      const { sql, params } = (
        statement as { toSQL: () => { sql: string; params: unknown[] } }
      ).toSQL();
      const { meta } = await d1
        .prepare(sql)
        .bind(...params)
        .run();
      return meta.rows_read;
    };
    const keep = await rowsRead(recordRemovedStatement(db, W, removed, now));
    await db.delete(families).where(eq(families.weddingId, W));
    const creates = removed.map((f) => ({
      id: `${f.id}_again`,
      publicId: `UNUSED-${f.id}`,
      familyName: f.familyName,
      restores: { id: f.id, publicId: f.publicId },
    }));
    const giveBack = await rowsRead(insertHouseholds(db, creates, W, "secure", now));
    const back = await db.select().from(families).where(eq(families.weddingId, W));
    expect(back.map((f) => f.publicId).toSorted()).toEqual(
      removed.map((f) => f.publicId).toSorted(),
    );
    expect(keep).toBeLessThan(COUNT * 15);
    expect(giveBack).toBeLessThan(COUNT * 15);
  });
});
