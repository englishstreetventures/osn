import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, guests } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { ImportPlan, ParsedFamily } from "../../src/schemas/import";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { countingDb, setTier } from "../test-helpers";

function planCreatingNGuests(n: number): ParsedFamily[] {
  return [
    {
      familyName: "QueryCountFamily",
      guests: Array.from({ length: n }, (_, i) => ({
        firstName: `Guest${i}`,
        lastName: "Count",
        nickname: null,
        eventNames: [],
      })),
    },
  ];
}

describe("diffAgainstDb's capacity pre-check", () => {
  it("reads the tier on the wedding row it already reads, so crossing the floor costs nothing", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    const { db: counted, selectCount } = countingDb(raw);

    const before = selectCount();
    const plan = await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(5), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, counted),
      ),
    );
    const afterSmall = selectCount() - before;

    const raw2 = createDb(":memory:");
    seedBootstrapWedding(raw2);
    const { db: counted2, selectCount: selectCount2 } = countingDb(raw2);
    const before2 = selectCount2();
    await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(101), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, counted2),
      ),
    );
    const afterLarge = selectCount2() - before2;

    expect(afterLarge - afterSmall).toBe(0);
    expect(plan.derivedCap).toBeUndefined();
    expect(plan.warnings).toEqual([]);
  });

  it("still runs the query — and still warns — right at the threshold boundary (101 > 100)", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    const plan = await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(101), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, raw),
      ),
    );
    expect(plan.derivedCap).toBe(100);
    expect(plan.warnings.some((w) => /capped at 100/i.test(w))).toBe(true);
  });

  it("skipping the query never skips the warning check — exactly 100 (not over) stays silent, no query needed", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    const { db: counted, selectCount } = countingDb(raw);
    const before = selectCount();
    const plan = await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(100), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, counted),
      ),
    );
    expect(plan.warnings).toEqual([]);
    expect(plan.derivedCap).toBeUndefined();
    expect(selectCount() - before).toBeGreaterThan(0);
  });
});

describe("applyImport reuses diffAgainstDb's derivedCap", () => {
  it("checks the plan's derivedCap before writing, and the live tier inside the write", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    setTier(raw, BOOTSTRAP_WEDDING_ID, "gold");
    const plan = await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(101), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, raw),
      ),
    );
    expect(plan.derivedCap).toBe(500);
    setTier(raw, BOOTSTRAP_WEDDING_ID, "ivory");

    const refusedInWrite = await Effect.runPromise(
      Effect.flip(applyImport("imp_derived_cap", plan, BOOTSTRAP_WEDDING_ID)).pipe(
        Effect.provideService(DbService, raw),
      ),
    );
    expect(refusedInWrite._tag).toBe("ImportError");
    expect(
      refusedInWrite._tag === "ImportError" ? refusedInWrite.capacity : undefined,
    ).toMatchObject({ limit: 100, requiredTier: "gold" });

    const rawBaseline = createDb(":memory:");
    seedBootstrapWedding(rawBaseline);
    const { derivedCap: _derivedCap, ...planWithoutCap } = plan;
    void _derivedCap;
    const refusedBefore = await Effect.runPromise(
      Effect.flip(
        applyImport("imp_no_derived_cap", planWithoutCap as ImportPlan, BOOTSTRAP_WEDDING_ID),
      ).pipe(Effect.provideService(DbService, rawBaseline)),
    );
    expect(refusedBefore._tag).toBe("CapacityExceeded");
    expect(rawBaseline.select().from(guests).all()).toHaveLength(0);
  });

  it("costs the same statements with or without derivedCap: the fallback tier read rides the count", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    setTier(raw, BOOTSTRAP_WEDDING_ID, "gold");
    const plan = await Effect.runPromise(
      diffAgainstDb([], planCreatingNGuests(101), BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, raw),
      ),
    );
    const { db: counted, selectCount } = countingDb(raw);
    const before = selectCount();
    await Effect.runPromise(
      applyImport("imp_with_cap", plan, BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, counted),
      ),
    );
    const withCap = selectCount() - before;

    const rawBaseline = createDb(":memory:");
    seedBootstrapWedding(rawBaseline);
    setTier(rawBaseline, BOOTSTRAP_WEDDING_ID, "gold");
    const { derivedCap: _derivedCap, ...planWithoutCap } = plan;
    void _derivedCap;
    const { db: countedBaseline, selectCount: selectCountBaseline } = countingDb(rawBaseline);
    const beforeBaseline = selectCountBaseline();
    await Effect.runPromise(
      applyImport("imp_without_cap", planWithoutCap as ImportPlan, BOOTSTRAP_WEDDING_ID).pipe(
        Effect.provideService(DbService, countedBaseline),
      ),
    );
    expect(selectCountBaseline() - beforeBaseline).toBe(withCap);
  });

  it("keeps enforcing the cap when derivedCap is ABSENT from the plan — never a way to skip the check", async () => {
    const raw = createDb(":memory:");
    seedBootstrapWedding(raw);
    const now = Temporal.Now.instant();
    const familyId = crypto.randomUUID();
    raw
      .insert(families)
      .values({
        id: familyId,
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "NO-CAP-FAM",
        familyName: "NoCapFamily",
        kind: "guest",
        source: "import",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const plan: ImportPlan = {
      eventCreates: [],
      eventUpdates: [],
      eventRemoves: [],
      familyCreates: [],
      familyUpdates: [],
      familyRemoves: [],
      guestCreates: Array.from({ length: 101 }, (_, i) => ({
        id: crypto.randomUUID(),
        familyId,
        firstName: `NoCapGuest${i}`,
        lastName: "Absent",
        nickname: null,
        sortOrder: i,
      })),
      guestUpdates: [],
      guestRemoves: [],
      eventLinkCreates: [],
      eventLinkRemoves: [],
      warnings: [],
    };
    expect(plan.derivedCap).toBeUndefined();

    const error = await Effect.runPromise(
      Effect.flip(
        applyImport("imp_absent_cap", plan, BOOTSTRAP_WEDDING_ID).pipe(
          Effect.provideService(DbService, raw),
        ),
      ),
    );
    expect(error._tag).toBe("CapacityExceeded");
    const n = (raw.$client.query("SELECT COUNT(*) AS n FROM guests").get() as { n: number }).n;
    expect(n).toBe(0);
  });
});
