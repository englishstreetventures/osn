import { describe, expect, it } from "bun:test";

import {
  events,
  families,
  guestEvents,
  guests,
  imports,
  removedHouseholds,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect, Exit, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import type { DesiredFamily, DesiredGuest } from "../../src/schemas/import";
import { captureBeforeImage } from "../../src/services/checkpoint";
import { claimService } from "../../src/services/claim";
import type { CodeStyle } from "../../src/services/family-code";
import { familyDeactivateService } from "../../src/services/family-deactivate";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { createR2Stub, R2Service } from "../../src/services/r2-imports";
import { regenerateCodeService } from "../../src/services/regenerate-code";
import { remintCodesService } from "../../src/services/remint-codes";
import { revertImport } from "../../src/services/revert";
import { beforeStatement } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_removed";
const OTHER = "wed_other";
const now = Temporal.Now.instant();

const codeOf = (name: string) => `${name.toUpperCase()}-OAK-AB12C-DE34F`;

function household(db: TestDb, name: string, guestNames: readonly string[], weddingId = W): void {
  db.insert(families)
    .values({
      id: `fam_${weddingId}_${name}`,
      weddingId,
      publicId: codeOf(name),
      familyName: name,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  guestNames.forEach((firstName, sortOrder) => {
    const id = `g_${weddingId}_${firstName}`;
    db.insert(guests)
      .values({
        id,
        familyId: `fam_${weddingId}_${name}`,
        firstName,
        lastName: name,
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guestEvents)
      .values({ guestId: id, eventId: `evt_${weddingId}` })
      .run();
  });
}

function wedding(db: TestDb, id: string): void {
  insertWedding(db, {
    id,
    slug: id,
    displayName: id,
    tier: "crimson",
    createdAt: now,
    updatedAt: now,
    owners: [`usr_${id}`],
  });
  db.insert(events)
    .values({
      id: `evt_${id}`,
      weddingId: id,
      slug: "ceremony",
      name: "Ceremony",
      startAt: "2027-01-01T10:00",
      endAt: "2027-01-01T11:00",
      timezone: "UTC",
      sortOrder: 0,
    })
    .run();
}

function portal(list: Readonly<Record<string, readonly string[]>>) {
  const db = createDb(":memory:");
  wedding(db, W);
  for (const [name, people] of Object.entries(list)) household(db, name, people);
  const r2 = createR2Stub();
  const layer = Layer.merge(Layer.succeed(DbService, db), Layer.succeed(R2Service, r2));
  const run = <A, E>(effect: Effect.Effect<A, E, DbService | R2Service>): Promise<A> =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  const find = (name: string) =>
    db
      .select()
      .from(families)
      .where(and(eq(families.weddingId, W), eq(families.familyName, name)))
      .all();
  const one = (name: string) => {
    const rows = find(name);
    if (rows.length !== 1) throw new Error(`${rows.length} households are named ${name}`);
    return rows[0]!;
  };
  const current = (weddingId = W): DesiredFamily[] =>
    db
      .select()
      .from(families)
      .where(eq(families.weddingId, weddingId))
      .all()
      .map((f) => ({
        id: f.id,
        familyName: f.familyName,
        settled: true,
        guests: db
          .select()
          .from(guests)
          .where(eq(guests.familyId, f.id))
          .all()
          .map((g): DesiredGuest => ({
            id: g.id,
            firstName: g.firstName,
            lastName: g.lastName,
            nickname: g.nickname,
            eventNames: [],
            eventIds: [`evt_${weddingId}`],
            sortOrder: g.sortOrder,
          })),
      }));
  let at = 0;
  const save = async (id: string, desired: readonly DesiredFamily[], weddingId = W) => {
    await run(
      Effect.gen(function* () {
        const plan = yield* diffAgainstDb([], desired, weddingId, {
          scope: "guests",
          removeManual: true,
        });
        const before = yield* captureBeforeImage(
          id,
          weddingId,
          "guests",
          Temporal.Now.instant().epochMilliseconds,
        );
        yield* applyImport(id, plan, weddingId);
        at += 1;
        db.insert(imports)
          .values({
            id,
            weddingId,
            uploadedAt: at,
            format: "csv",
            eventsR2Key: "",
            guestsR2Key: "",
            summary: JSON.stringify({ scope: "guests" }),
            status: "applied",
            appliedAt: at,
            beforeEventsR2Key: before.eventsKey,
            beforeGuestsR2Key: before.guestsKey,
          })
          .run();
      }),
    );
  };
  return {
    db,
    run,
    one,
    current,
    save,
    named: (name: string) => find(name).length,
    remove: (id: string, ...names: string[]) =>
      save(
        id,
        current().filter((f) => !names.includes(f.familyName)),
      ),
    removeId: (id: string, familyId: string) =>
      save(
        id,
        current().filter((f) => f.id !== familyId),
      ),
    add: (id: string, familyName: string, firstName: string, publicId?: string) =>
      save(id, [
        ...current(),
        {
          familyName,
          settled: true,
          ...(publicId === undefined ? {} : { publicId }),
          guests: [{ firstName, lastName: familyName, nickname: null, eventNames: ["Ceremony"] }],
        },
      ]),
    touch: async (id: string, name: string) => {
      const desired = current();
      const place = desired.findIndex((f) => f.familyName === name);
      const { guests: people, ...rest } = desired[place]!;
      desired[place] = {
        ...rest,
        guests: people.map((g) => Object.assign({}, g, { nickname: "Nick" })),
      };
      await save(id, desired);
    },
    turnOff: (id: string, off = true) => run(familyDeactivateService.setDeactivated(W, id, off)),
    newCode: async (id: string) => (await run(regenerateCodeService.regenerate(W, id))).publicId,
    remint: (style: CodeStyle) => run(remintCodesService.remint(W, style)),
    revert: (id: string) => run(revertImport(id, W)),
    state: (name: string) => {
      const { publicId, deactivatedAt } = one(name);
      return { code: publicId, off: deactivatedAt !== null };
    },
    opens: async (code: string) =>
      Exit.isSuccess(
        await Effect.runPromiseExit(claimService.lookup(code).pipe(Effect.provide(layer))),
      ),
  };
}

const isFresh = (code: string, style: CodeStyle) =>
  code.split("-").length === (style === "simple" ? 3 : 4);

describe("a household a revert makes again", () => {
  it.each([
    ["with guests", ["Ana"]],
    ["without a guest", []],
  ])("keeps its code, on or off as it was when it was deleted: %s", async (_, people) => {
    const p = portal({ Smith: people, Lee: ["Cy"] });
    await p.remove("chg_on", "Smith");
    await p.revert("chg_on");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: false });

    const { deactivatedAt } = await p.turnOff(p.one("Smith").id);
    await p.remove("chg_off", "Smith");
    await p.revert("chg_off");

    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
    expect(p.one("Smith").deactivatedAt?.epochMilliseconds).toBe(
      Math.floor(deactivatedAt! / 1_000) * 1_000,
    );
    expect(await p.opens(codeOf("Smith"))).toBe(false);
  });

  it.each([
    ["the same style", "secure", ["Smith"]],
    ["another style", "simple", ["Smith"]],
    ["no household left", "simple", ["Smith", "Lee"]],
  ] as const)("has a new code after a re-mint: %s", async (_, style, gone) => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg", ...gone);
    await p.remint(style);
    await p.revert("chg");

    for (const name of gone) {
      const { code, off } = p.state(name);
      expect({ old: code === codeOf(name), off }).toEqual({ old: false, off: false });
      expect(isFresh(code, style)).toBe(true);
      expect(await p.opens(codeOf(name))).toBe(false);
      expect(await p.opens(code)).toBe(true);
    }
  });

  it("has the code it held last, not the one an earlier change was saved with", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.touch("chg_older", "Lee");
    const second = await p.newCode(p.one("Smith").id);
    await p.remove("chg_delete", "Smith");
    await p.revert("chg_older");
    expect(p.state("Smith")).toEqual({ code: second, off: false });
    expect(await p.opens(codeOf("Smith"))).toBe(false);
  });

  it("is the live household that has its last code, when an upload brought that back", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.touch("chg_older", "Lee");
    const second = await p.newCode(p.one("Smith").id);
    await p.remove("chg_delete", "Smith");
    await p.add("chg_upload", "Smith", "Ana", second);
    const { id } = p.one("Smith");
    await p.revert("chg_older");
    expect(p.one("Smith")).toMatchObject({ id, publicId: second });
  });

  it("is off when its invite was turned off after the change that is reverted", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.touch("chg_older", "Lee");
    await p.turnOff(p.one("Smith").id);
    await p.remove("chg_delete", "Smith");
    await p.revert("chg_older");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
  });

  it("is off when an upload brought its code back and that household was turned off and deleted", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_first", "Smith");
    await p.add("chg_upload", "Smith", "Ana", codeOf("Smith"));
    await p.turnOff(p.one("Smith").id);
    await p.remove("chg_second", "Smith");
    await p.revert("chg_first");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
  });

  it("keeps its code through two deletes reverted one after the other", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_1", "Smith");
    await p.remove("chg_2", "Lee");
    await p.revert("chg_2");
    await p.revert("chg_1");
    expect([p.state("Smith"), p.state("Lee")]).toEqual([
      { code: codeOf("Smith"), off: false },
      { code: codeOf("Lee"), off: false },
    ]);
  });

  it("comes back as it was at its second delete, not its first", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.turnOff(p.one("Smith").id);
    await p.remove("chg_1", "Smith");
    await p.revert("chg_1");
    await p.turnOff(p.one("Smith").id, false);
    const long = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
    p.db.update(removedHouseholds).set({ removedAt: long }).run();
    await p.remove("chg_2", "Smith");
    const [kept] = p.db.select().from(removedHouseholds).all();
    expect(kept!.removedAt.epochMilliseconds).toBeGreaterThan(long.epochMilliseconds);
    await p.revert("chg_2");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: false });
  });

  it("has a new code when the one it came back with was replaced", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_delete", "Smith");
    const image = p.db.select().from(imports).where(eq(imports.id, "chg_delete")).get()!;
    await p.revert("chg_delete");
    await p.newCode(p.one("Smith").id);
    p.db.delete(families).where(eq(families.familyName, "Smith")).run();
    p.db.update(imports).set({ status: "applied" }).where(eq(imports.id, image.id)).run();
    await p.revert("chg_delete");
    expect(p.state("Smith").code).not.toBe(codeOf("Smith"));
  });

  it("has a new code, on, when no record of its old one is left", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg", "Smith");
    expect(p.db.delete(removedHouseholds).returning().all()).toHaveLength(1);
    await p.revert("chg");
    const { code, off } = p.state("Smith");
    expect({ old: code === codeOf("Smith"), off }).toEqual({ old: false, off: false });
    expect(isFresh(code, "secure")).toBe(true);
  });
});

describe("a household of the same name, added by hand after the delete", () => {
  const readded = async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_delete", "Smith");
    await p.add("chg_add", "Smith", "Ana");
    return p;
  };

  it.each([
    ["left alone", false, async () => {}],
    [
      "turned off",
      true,
      async (p: Awaited<ReturnType<typeof readded>>, id: string) => p.turnOff(id),
    ],
    [
      "given a new code",
      true,
      async (p: Awaited<ReturnType<typeof readded>>, id: string) => p.newCode(id),
    ],
  ] as const)("%s", async (_, off, act) => {
    const p = await readded();
    await act(p, p.one("Smith").id);
    await p.revert("chg_delete");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off });
  });

  it.each([
    ["Smith", " SMITH "],
    ["Zoë Ångström", "ZOË  ÅNGSTRÖM"],
  ])("is matched whatever the case and the spaces: %s", async (name, spelling) => {
    for (const end of ["turnOff", "newCode"] as const) {
      const p = portal({ [name]: ["Ana"], Lee: ["Cy"] });
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await p.remove("chg_delete", name);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await p.add("chg_add", spelling, "Ana");
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await p[end](p.one(spelling).id);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await p.revert("chg_delete");
      expect(p.state(name).off).toBe(true);
    }
  });

  it("turned on again leaves the deleted one off", async () => {
    const p = await readded();
    const { id } = p.one("Smith");
    await p.turnOff(id);
    await p.turnOff(id, false);
    await p.revert("chg_delete");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
  });

  it("leaves a deleted household that was off with its code and its time", async () => {
    const p = await readded();
    const at = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);
    p.db.update(removedHouseholds).set({ deactivatedAt: at }).run();
    await p.turnOff(p.one("Smith").id);
    await p.revert("chg_delete");
    expect(p.one("Smith")).toMatchObject({ publicId: codeOf("Smith") });
    expect(p.one("Smith").deactivatedAt).toEqual(at);
  });

  it("changes nothing for a household of another name, or of another wedding", async () => {
    const p = await readded();
    wedding(p.db, OTHER);
    household(p.db, "Smith-B", ["Ana"], OTHER);
    p.db.update(families).set({ familyName: "Smith" }).where(eq(families.weddingId, OTHER)).run();
    await p.save("chg_other", [], OTHER);
    await p.remove("chg_lee", "Lee");

    await p.turnOff(p.one("Smith").id);
    await p.newCode(p.one("Smith").id);

    const rows = p.db.select().from(removedHouseholds).all();
    expect(Object.fromEntries(rows.map((r) => [r.publicId, r.deactivatedAt !== null]))).toEqual({
      [codeOf("Smith")]: true,
      [codeOf("Lee")]: false,
      [codeOf("Smith-B")]: false,
    });
  });

  it("keeps the deleted one as it was when its new code is refused", async () => {
    const p = await readded();
    const before = p.db.select().from(removedHouseholds).all();
    beforeStatement(p.db, /^update "families"/i, () => {
      p.db.update(weddings).set({ codeStyle: "simple" }).run();
    });
    const refused = await p.run(
      Effect.flip(regenerateCodeService.regenerate(W, p.one("Smith").id)),
    );
    expect(refused._tag).toBe("CodeReplaced");
    expect(p.db.select().from(removedHouseholds).all()).toEqual(before);
  });
});

describe("what lands while a change is saved", () => {
  it.each([
    ["turned off", { deactivatedAt: now }, { code: codeOf("Smith"), off: true }],
    ["given a new code", { publicId: "SMITH-NEW-CODE" }, { code: "SMITH-NEW-CODE", off: false }],
  ])("a household %s just before the delete comes back so", async (_, write, state) => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    beforeStatement(p.db, /^delete from "families"/i, () => {
      p.db.update(families).set(write).where(eq(families.familyName, "Smith")).run();
    });
    await p.remove("chg", "Smith");
    await p.revert("chg");
    expect(p.state("Smith")).toEqual(state);
  });

  it("a code ended after the revert read the list is not brought back", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_smith", "Smith");
    beforeStatement(p.db, /^insert into "families"/i, () => {
      p.db.update(removedHouseholds).set({ deactivatedAt: now }).run();
    });
    await p.revert("chg_smith");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });

    await p.remove("chg_lee", "Lee");
    beforeStatement(p.db, /^insert into "families"/i, () => {
      p.db.delete(removedHouseholds).run();
    });
    await p.revert("chg_lee");
    expect(p.state("Lee").code).not.toBe(codeOf("Lee"));
  });
});

describe("a household a change has just deleted", () => {
  const kept = (db: TestDb) => db.select().from(removedHouseholds).all();
  const deleteNow = (
    db: TestDb,
    id: string,
    more: { nameKey?: string; publicId?: string } = {},
  ) => {
    const { publicId, createdAt } = db.select().from(families).where(eq(families.id, id)).get()!;
    db.insert(removedHouseholds)
      .values({
        weddingId: W,
        publicId,
        householdId: id,
        nameKey: "smith",
        createdAt,
        removedAt: now,
        ...more,
      })
      .run();
    db.delete(families).where(eq(families.id, id)).run();
  };

  it("comes back off once it is turned off, though the answer is that it is gone", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    await p.remove("chg", "Smith");
    const gone = await p.run(Effect.flip(familyDeactivateService.setDeactivated(W, id, true)));
    expect(gone._tag).toBe("FamilyNotInWedding");
    await p.revert("chg");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
  });

  it("comes back with a new code once it is given one, and one of its name is off", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    await p.remove("chg", "Smith");
    p.db
      .insert(removedHouseholds)
      .values({
        weddingId: W,
        publicId: "NAMESAKE",
        householdId: "fam_namesake",
        nameKey: "smith",
        createdAt: now,
        removedAt: now,
      })
      .run();
    const gone = await p.run(Effect.flip(regenerateCodeService.regenerate(W, id)));
    expect(gone._tag).toBe("FamilyNotInWedding");
    expect(kept(p.db).map((r) => [r.publicId, r.deactivatedAt !== null])).toEqual([
      ["NAMESAKE", true],
    ]);
    await p.revert("chg");
    expect(p.state("Smith").off).toBe(false);
    expect(await p.opens(codeOf("Smith"))).toBe(false);
  });

  it("stays as it is when it is turned on", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    await p.turnOff(id);
    await p.remove("chg", "Smith");
    const before = kept(p.db);
    await p.run(Effect.flip(familyDeactivateService.setDeactivated(W, id, false)));
    expect(kept(p.db)).toEqual(before);
  });

  it("loses its code when the delete lands just before its new code is written", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    beforeStatement(p.db, /^update "families"/i, () => deleteNow(p.db, id));
    const gone = await p.run(Effect.flip(regenerateCodeService.regenerate(W, id)));
    expect(gone._tag).toBe("FamilyNotInWedding");
    expect(kept(p.db)).toEqual([]);
  });

  it("is off when it was renamed, given a code and deleted just before it is turned off", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    beforeStatement(p.db, /^update "families"/i, () =>
      deleteNow(p.db, id, { nameKey: "smythe", publicId: "SMYTHE-NEW" }),
    );
    await p.run(Effect.flip(familyDeactivateService.setDeactivated(W, id, true)));
    expect(kept(p.db).map((r) => r.deactivatedAt !== null)).toEqual([true]);
  });

  it("is not reached from another wedding", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const { id } = p.one("Smith");
    await p.remove("chg", "Smith");
    wedding(p.db, OTHER);
    const before = kept(p.db);
    await p.run(Effect.flip(familyDeactivateService.setDeactivated(OTHER, id, true)));
    await p.run(Effect.flip(regenerateCodeService.regenerate(OTHER, id)));
    expect(kept(p.db)).toEqual(before);
  });
});

describe("a code kept for a deleted household that a live one has under another name", () => {
  const renamed = async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg_delete", "Smith");
    await p.add("chg_upload", "Smythe", "Ana", codeOf("Smith"));
    return p;
  };
  const kept = (db: TestDb) => db.select().from(removedHouseholds).all();

  it("is off once that one is turned off", async () => {
    const p = await renamed();
    await p.turnOff(p.one("Smythe").id);
    expect(kept(p.db).map((r) => r.deactivatedAt !== null)).toEqual([true]);
  });

  it("goes with a new code, and stays when the new code is refused", async () => {
    const p = await renamed();
    const { id } = p.one("Smythe");
    beforeStatement(p.db, /^update "families"/i, () => {
      p.db.update(weddings).set({ codeStyle: "simple" }).run();
    });
    await p.run(Effect.flip(regenerateCodeService.regenerate(W, id)));
    expect(kept(p.db).map((r) => r.publicId)).toEqual([codeOf("Smith")]);
    await p.newCode(id);
    expect(kept(p.db)).toEqual([]);
  });
});

describe("the row of a household a revert makes again", () => {
  it("has the times of the one that was deleted, so its code keeps its age", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    const at = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
    p.db
      .update(families)
      .set({ createdAt: at(1_600_000_000_000), codeChangedAt: at(1_700_000_000_000) })
      .where(eq(families.familyName, "Smith"))
      .run();
    await p.remove("chg", "Smith", "Lee");
    await p.revert("chg");
    expect(p.one("Smith").createdAt).toEqual(at(1_600_000_000_000));
    expect(p.one("Smith").codeChangedAt).toEqual(at(1_700_000_000_000));
    expect(p.one("Lee").codeChangedAt).toBeNull();
  });

  it("takes the code kept under its id before one kept under the code it was saved with", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.touch("chg_older", "Lee");
    const second = await p.newCode(p.one("Smith").id);
    await p.remove("chg_first", "Smith");
    await p.add("chg_upload", "Smith", "Ana", codeOf("Smith"));
    await p.remove("chg_second", "Smith");
    await p.revert("chg_older");
    expect(p.state("Smith").code).toBe(second);
  });
});

describe("another wedding with the same code", () => {
  it("keeps its codes through this one's re-mint, and this one's new code", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.save("chg_none", []);
    p.db.delete(removedHouseholds).run();
    wedding(p.db, OTHER);
    household(p.db, "Smith", ["Ana"], OTHER);
    await p.save("chg_other", [], OTHER);
    const before = p.db.select().from(removedHouseholds).all();
    expect(before).toHaveLength(1);
    household(p.db, "Smith", []);
    await p.newCode(p.one("Smith").id);
    await p.remint("simple");
    expect(p.db.select().from(removedHouseholds).all()).toEqual(before);
  });

  it("has no code kept by a change of this one that names its household", async () => {
    const p = portal({ Lee: ["Cy"] });
    wedding(p.db, OTHER);
    household(p.db, "Smith", ["Ana"], OTHER);
    const plan = await p.run(diffAgainstDb([], p.current(), W, { scope: "guests" }));
    const named = { id: `fam_${OTHER}_Smith`, familyName: "Smith" };
    await p.run(applyImport("chg", { ...plan, familyRemoves: [named] }, W));
    expect(p.db.select().from(removedHouseholds).all()).toEqual([]);
  });

  it("neither reads this one's record nor changes it", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.turnOff(p.one("Smith").id);
    await p.remove("chg", "Smith");
    wedding(p.db, OTHER);
    household(p.db, "Smith", ["Ana"], OTHER);
    await p.save("chg_other", [], OTHER);
    expect(p.db.select().from(removedHouseholds).all()).toHaveLength(2);
    await p.revert("chg");
    expect(p.state("Smith")).toEqual({ code: codeOf("Smith"), off: true });
  });

  it("gives this one's household a new code while its own is in use", async () => {
    const p = portal({ Smith: ["Ana"], Lee: ["Cy"] });
    await p.remove("chg", "Smith");
    wedding(p.db, OTHER);
    household(p.db, "Smith", ["Ana"], OTHER);
    await p.revert("chg");
    expect(p.state("Smith").code).not.toBe(codeOf("Smith"));
    expect(isFresh(p.state("Smith").code, "secure")).toBe(true);
  });
});

describe("a household an upload makes", () => {
  const newGuest: DesiredGuest = {
    firstName: "Ana",
    lastName: "Smith",
    nickname: null,
    eventNames: ["Ceremony"],
  };
  it("is not stored once the wedding's code style has moved", async () => {
    const p = portal({ Lee: ["Cy"] });
    const plan = await p.run(
      diffAgainstDb([], [...p.current(), { familyName: "Smith", settled: true, guests: [] }], W, {
        scope: "guests",
      }),
    );
    expect(plan.codeStyle).toBe("secure");
    p.db.update(weddings).set({ codeStyle: "simple" }).where(eq(weddings.id, W)).run();
    const failed = await p.run(Effect.flip(applyImport("chg", plan, W)));
    expect(failed._tag).toBe("ImportError");
    expect(p.named("Smith")).toBe(0);
  });

  it.each([
    ["a new guest", 0, () => [newGuest]],
    ["a guest of another household", 1, (g: DesiredGuest) => [{ ...g, moved: true }]],
  ])("is not stored once the style has moved, when it comes with %s", async (_, moves, people) => {
    const p = portal({ Lee: ["Cy", "Di"] });
    const [lee] = p.current();
    const [first, ...rest] = lee!.guests;
    const plan = await p.run(
      diffAgainstDb(
        [],
        [
          { ...lee!, guests: moves === 0 ? lee!.guests : rest },
          { familyName: "Smith", settled: true, guests: people(first!) },
        ],
        W,
        { scope: "guests" },
      ),
    );
    expect(plan.guestMoves ?? []).toHaveLength(moves);
    expect(plan.codeStyle).toBe("secure");
    p.db.update(weddings).set({ codeStyle: "simple" }).where(eq(weddings.id, W)).run();
    const failed = await p.run(Effect.flip(applyImport("chg", plan, W)));
    expect(failed._tag).toBe("ImportError");
    expect(p.named("Smith")).toBe(0);
  });

  it.each([
    ["one", ["Smith"], "1 household will use the invite code in this file."],
    ["two", ["Smith", "Lee"], "2 households will use the invite codes in this file."],
  ])("says so in the preview when it brings its code: %s", async (_, names, start) => {
    const p = portal({ Hall: ["Di"] });
    const bring = names.map((familyName) => ({
      familyName,
      publicId: codeOf(familyName),
      settled: true,
      guests: [],
    }));
    const said = async (more: readonly DesiredFamily[], warnings = true) =>
      (
        await p.run(diffAgainstDb([], [...p.current(), ...more], W, { scope: "guests", warnings }))
      ).warnings.filter((w) => w.includes("in this file"));
    expect(await said(bring)).toEqual([
      `${start} A code you have since deactivated or replaced will work again.`,
    ]);
    expect(await said(bring, false)).toEqual([]);
    expect(await said([{ familyName: "Fresh", settled: true, guests: [] }])).toEqual([]);
    expect(
      await said([{ familyName: "Hall Two", publicId: codeOf("Hall"), settled: true, guests: [] }]),
    ).toEqual([]);
  });

  it("says so for a caller that leaves warnings unset, as the preview does", async () => {
    const p = portal({ Hall: ["Di"] });
    const smith = { familyName: "Smith", publicId: codeOf("Smith"), settled: true, guests: [] };
    const plan = await p.run(diffAgainstDb([], [...p.current(), smith], W, { scope: "guests" }));
    expect(plan.warnings).toContain(
      "1 household will use the invite code in this file. A code you have since deactivated or replaced will work again.",
    );
  });
});
