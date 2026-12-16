import { afterEach, describe, it, expect, setSystemTime } from "bun:test";

import { guestAccountLinks, guests, organiserSessions } from "@cire/db";
import { eq, sql } from "drizzle-orm";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService, dbQuery } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  organiserSessionService,
  OrganiserSessionInvalid,
} from "../../src/services/organiser-session";
import type { OrganiserIdentity } from "../../src/services/organiser-session";
import type { OsnProfileDisplay, OsnProfileDisplayResolver } from "../../src/services/osn-bridge";
import { TestDbLayer } from "../db/test-layer";
import { effWith } from "../test-helpers";
import { accountEmails, insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";

const withDb = effWith(TestDbLayer);

const identity = (overrides: Partial<OrganiserIdentity> = {}): OrganiserIdentity => ({
  osnProfileId: "usr_organiser",
  osnSub: "pw_organiser",
  email: "organiser@example.test",
  handle: "organiser",
  displayName: "Test Organiser",
  avatarUrl: "https://cdn.test.invalid/a.png",
  ...overrides,
});

describe("organiserSessionService.create", () => {
  it(
    "issues a token that validates back to the identity it was minted from",
    withDb(
      Effect.gen(function* () {
        const created = yield* organiserSessionService.create(identity(), new Date());
        const session = yield* organiserSessionService.validate(created.token);
        expect(session.osnProfileId).toBe("usr_organiser");
        expect(session.osnSub).toBe("pw_organiser");
        expect(session.email).toBe("organiser@example.test");
        expect(session.handle).toBe("organiser");
        expect(session.displayName).toBe("Test Organiser");
        expect(session.avatarUrl).toBe("https://cdn.test.invalid/a.png");
        expect(Math.floor(session.expiresAt.getTime() / 1000)).toBe(
          Math.floor(created.expiresAt.getTime() / 1000),
        );
      }),
    ),
  );

  it(
    "stores only the hash — a leaked table cannot be replayed as a cookie",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const created = yield* organiserSessionService.create(identity(), new Date());
        const rows = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(organiserSessions).all()),
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]!.token).not.toBe(created.token);
        expect(rows[0]!.token).toMatch(/^[0-9a-f]{64}$/);
        expect(rows[0]!.id).toMatch(/^oss_/);
      }),
    ),
  );

  it(
    "defaults to a seven-day window",
    withDb(
      Effect.gen(function* () {
        const before = Date.now();
        const created = yield* organiserSessionService.create(identity(), new Date());
        const sevenDays = 7 * 24 * 60 * 60 * 1000;
        expect(created.expiresAt.getTime()).toBeGreaterThanOrEqual(before + sevenDays);
        expect(created.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + sevenDays);
      }),
    ),
  );

  it(
    "keeps a null-claim identity as nulls rather than empty strings",
    withDb(
      Effect.gen(function* () {
        const created = yield* organiserSessionService.create(
          identity({ email: null, handle: null, displayName: null, avatarUrl: null }),
          new Date(),
        );
        const session = yield* organiserSessionService.validate(created.token);
        expect(session.email).toBeNull();
        expect(session.handle).toBeNull();
        expect(session.displayName).toBeNull();
        expect(session.avatarUrl).toBeNull();
      }),
    ),
  );

  it(
    "mints a distinct token per sign-in so one browser's session is not another's",
    withDb(
      Effect.gen(function* () {
        const first = yield* organiserSessionService.create(identity(), new Date());
        const second = yield* organiserSessionService.create(identity(), new Date());
        expect(first.token).not.toBe(second.token);
        const db = yield* DbService;
        expect(db.select().from(organiserSessions).all()).toHaveLength(2);
      }),
    ),
  );
});

describe("organiserSessionService.validate", () => {
  it(
    "rejects an unknown token as missing",
    withDb(
      Effect.gen(function* () {
        const error = yield* Effect.flip(organiserSessionService.validate("nope"));
        expect(error).toBeInstanceOf(OrganiserSessionInvalid);
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it(
    "rejects an empty token as missing",
    withDb(
      Effect.gen(function* () {
        const error = yield* Effect.flip(organiserSessionService.validate(""));
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it(
    "reports an elapsed session as expired, not missing",
    withDb(
      Effect.gen(function* () {
        const created = yield* organiserSessionService.create(identity(), new Date(), -1);
        const error = yield* Effect.flip(organiserSessionService.validate(created.token));
        expect(error.reason).toBe("expired");
      }),
    ),
  );
});

describe("organiserSessionService.revoke", () => {
  it(
    "makes the revoked token unusable and leaves other sessions alone",
    withDb(
      Effect.gen(function* () {
        const browser = yield* organiserSessionService.create(identity(), new Date());
        const phone = yield* organiserSessionService.create(identity(), new Date());
        yield* organiserSessionService.revoke(browser.token);

        const error = yield* Effect.flip(organiserSessionService.validate(browser.token));
        expect(error.reason).toBe("missing");
        const stillLive = yield* organiserSessionService.validate(phone.token);
        expect(stillLive.osnProfileId).toBe("usr_organiser");
      }),
    ),
  );

  it(
    "is a no-op for a token that was never issued",
    withDb(
      Effect.gen(function* () {
        yield* organiserSessionService.create(identity(), new Date());
        yield* organiserSessionService.revoke("never-issued");
        const db = yield* DbService;
        expect(db.select().from(organiserSessions).all()).toHaveLength(1);
      }),
    ),
  );
});

describe("organiserSessionService.revokeAllForProfile", () => {
  it(
    "signs one profile out everywhere without touching another's sessions",
    withDb(
      Effect.gen(function* () {
        const browser = yield* organiserSessionService.create(identity(), new Date());
        const phone = yield* organiserSessionService.create(identity(), new Date());
        const other = yield* organiserSessionService.create(
          identity({ osnProfileId: "usr_other", osnSub: "pw_other" }),
          new Date(),
        );

        yield* organiserSessionService.revokeAllForProfile("usr_organiser");

        expect((yield* Effect.flip(organiserSessionService.validate(browser.token))).reason).toBe(
          "missing",
        );
        expect((yield* Effect.flip(organiserSessionService.validate(phone.token))).reason).toBe(
          "missing",
        );
        const survivor = yield* organiserSessionService.validate(other.token);
        expect(survivor.osnProfileId).toBe("usr_other");
      }),
    ),
  );
});

describe("the mark a revoke leaves", () => {
  const all = Effect.gen(function* () {
    const db = yield* DbService;
    return yield* dbQuery(() => db.select().from(organiserSessions).all());
  });

  it(
    "is one row that names the profile and nothing else about the person, however often it is revoked",
    withDb(
      Effect.gen(function* () {
        yield* organiserSessionService.create(identity(), new Date());
        yield* organiserSessionService.revokeAllForProfile("usr_organiser", "acc_organiser");
        yield* organiserSessionService.revokeAllForProfile("usr_organiser", "acc_organiser");

        const rows = yield* all;
        expect(rows).toHaveLength(1);
        const { osnProfileId, osnSub, email, handle, displayName, avatarUrl } = rows[0]!;
        expect({ osnProfileId, osnSub, email, handle, displayName, avatarUrl }).toEqual({
          osnProfileId: "usr_organiser",
          osnSub: "",
          email: null,
          handle: null,
          displayName: null,
          avatarUrl: null,
        });
        expect(JSON.stringify(rows)).not.toContain("acc_organiser");
      }),
    ),
  );

  it(
    "signs nobody in: no value in it is a token the service accepts",
    withDb(
      Effect.gen(function* () {
        yield* organiserSessionService.revokeAllForProfile("usr_organiser");
        const [mark] = yield* all;
        for (const token of [mark!.id, mark!.token, "usr_organiser"]) {
          const error = yield* Effect.flip(organiserSessionService.validate(token));
          expect(error.reason).toBe("missing");
        }
      }),
    ),
  );

  it(
    "outlasts the life of an ID token, then goes with the next sweep",
    withDb(
      Effect.gen(function* () {
        yield* organiserSessionService.revokeAllForProfile("usr_organiser");
        const inMinutes = (n: number) => new Date(Date.now() + n * 60 * 1000);
        expect(yield* organiserSessionService.sweepExpired(inMinutes(30))).toBe(0);
        expect(yield* all).toHaveLength(1);
        expect(yield* organiserSessionService.sweepExpired(inMinutes(61))).toBe(1);
        expect(yield* all).toEqual([]);
      }),
    ),
  );

  it(
    "counts the sign-in it refuses as revoked, and a failed write as an error",
    withDb(
      Effect.gen(function* () {
        const counted = (result: string) =>
          counterValue(CIRE_METRICS.organiserSessionCreated, { result });
        const before = yield* Effect.promise(() =>
          Promise.all(["revoked", "error", "ok"].map(counted)),
        );
        const began = new Date();
        yield* organiserSessionService.revokeAllForProfile("usr_organiser");
        const refused = yield* Effect.flip(organiserSessionService.create(identity(), began));
        expect(refused._tag).toBe("OrganiserSessionRevoked");
        const after = yield* Effect.promise(() =>
          Promise.all(["revoked", "error", "ok"].map(counted)),
        );
        expect(after.map((n, i) => n - before[i]!)).toEqual([1, 0, 0]);

        const db = yield* DbService;
        yield* dbQuery(() => db.run(sql`DROP TABLE organiser_sessions`));
        const failed = yield* Effect.flip(organiserSessionService.create(identity(), new Date()));
        expect(failed._tag).toBe("OrganiserSessionWriteError");
        const afterFailure = yield* Effect.promise(() =>
          Promise.all(["revoked", "error", "ok"].map(counted)),
        );
        expect(afterFailure.map((n, i) => n - after[i]!)).toEqual([0, 1, 0]);
      }),
    ),
  );
});

describe("revokes that commit out of order, or twice", () => {
  const START = Date.UTC(2026, 0, 1);
  const [A, B, C] = ["a", "b", "c"].map(
    (c) => `${c.repeat(8)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(12)}`,
  ) as [string, string, string];

  afterEach(() => {
    setSystemTime();
  });

  const at = (second: number) =>
    Effect.sync(() => void setSystemTime(new Date(START + second * 1000)));
  const revoke = (second: number, requestId?: string, osnAccountId?: string) =>
    at(second).pipe(
      Effect.andThen(
        organiserSessionService.revokeAllForProfile("usr_organiser", osnAccountId, requestId),
      ),
    );
  const signIn = (second: number, began = second) =>
    at(second).pipe(
      Effect.andThen(
        organiserSessionService.create(
          identity({ email: `at-${second}@example.test` }),
          new Date(START + began * 1000),
        ),
      ),
    );
  const held = Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() => db.select().from(organiserSessions).all());
    const marks = rows.filter((row) => row.id.startsWith("osr_"));
    return {
      sessions: rows.filter((row) => row.id.startsWith("oss_")).map((row) => row.email),
      marks: marks.map((row) => ({
        at: (row.createdAt.getTime() - START) / 1000,
        until: (row.expiresAt.getTime() - START) / 1000,
      })),
    };
  });
  const withLink = (
    osnProfileId: string,
    test: (
      address: () => string | null | undefined,
      link: (name: string, profile: string, accountEmail: string) => string,
    ) => Effect.Effect<void, unknown, DbService>,
  ) => {
    const db = createDb(":memory:");
    seedDb(db);
    const link = (name: string, profile: string, accountEmail: string) => {
      const guestId = db
        .select({ id: guests.id })
        .from(guests)
        .where(eq(guests.firstName, name))
        .all()[0]!.id;
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId: "acc_organiser",
        osnProfileId: profile,
        accountEmail,
      });
      return guestId;
    };
    setSystemTime(new Date(START));
    const ada = link("Ada", osnProfileId, "old@example.test");
    return Effect.runPromise(
      test(() => accountEmails(db)[ada], link).pipe(Effect.provideService(DbService, db)),
    );
  };

  it(
    "keeps the later time when an older request commits last, so a sign-in between the two stays refused",
    withDb(
      Effect.gen(function* () {
        yield* revoke(62, B);
        yield* revoke(60, A);
        expect(yield* held).toEqual({ sessions: [], marks: [{ at: 62, until: 62 + 3600 }] });

        const refused = yield* Effect.flip(signIn(63, 61));
        expect(refused._tag).toBe("OrganiserSessionRevoked");
        expect((yield* held).sessions).toEqual([]);
      }),
    ),
  );

  it(
    "ends no session made after the newer request when an older one commits last",
    withDb(
      Effect.gen(function* () {
        yield* signIn(5);
        yield* revoke(10, B);
        yield* signIn(11);
        yield* revoke(9, A);
        expect(yield* held).toEqual({
          sessions: ["at-11@example.test"],
          marks: [{ at: 10, until: 10 + 3600 }],
        });
      }),
    ),
  );

  it(
    "ends what stood at the first of two requests in one second, and nothing made since at the second",
    withDb(
      Effect.gen(function* () {
        yield* signIn(10);
        yield* revoke(10, A);
        expect((yield* held).sessions).toEqual([]);
        yield* signIn(11);
        yield* revoke(10, B);
        expect((yield* held).sessions).toEqual(["at-11@example.test"]);
      }),
    ),
  );

  it("clears the account's addresses for an older request that commits last, when the newer one named no account", () =>
    withLink("usr_organiser_other", (address) =>
      Effect.gen(function* () {
        yield* revoke(10, B);
        expect(address()).toBe("old@example.test");
        yield* revoke(9, A, "acc_organiser");
        expect(address()).toBeNull();
      }),
    ));

  it("leaves the address a sign-in has stored since the newer request when an older one commits last", () =>
    withLink("usr_organiser", (address) =>
      Effect.gen(function* () {
        yield* revoke(10, B, "acc_organiser");
        expect(address()).toBeNull();
        yield* signIn(11);
        yield* revoke(9, A, "acc_organiser");
        expect(address()).toBe("at-11@example.test");
        yield* revoke(12, C, "acc_organiser");
        expect(address()).toBeNull();
      }),
    ));

  it("clears every address for an older request when the profile made its link since the newer one", () =>
    withLink("usr_organiser_other", (address, link) =>
      Effect.gen(function* () {
        yield* revoke(10, B);
        yield* signIn(11);
        yield* at(12);
        link("Bo", "usr_organiser", "at-11@example.test");
        yield* revoke(9, A, "acc_organiser");
        expect(address()).toBeNull();
        expect((yield* held).sessions).toEqual(["at-11@example.test"]);
      }),
    ));

  it("does nothing for a request it has seen: the sign-in and the address since then stand, and one under way goes through", () =>
    withLink("usr_organiser", (address) =>
      Effect.gen(function* () {
        yield* revoke(10, A, "acc_organiser");
        expect(address()).toBeNull();
        yield* signIn(13);
        yield* revoke(15, A, "acc_organiser");
        expect(address()).toBe("at-13@example.test");
        yield* signIn(16, 14);
        expect(yield* held).toEqual({
          sessions: ["at-13@example.test", "at-16@example.test"],
          marks: [{ at: 10, until: 10 + 3600 }],
        });
      }),
    ));

  it(
    "still knows a request after others have come between its two tries",
    withDb(
      Effect.gen(function* () {
        yield* revoke(10, A);
        yield* revoke(11, B);
        yield* revoke(9, C);
        yield* signIn(13);
        for (const id of [A, B, C]) yield* revoke(15, id);
        expect(yield* held).toEqual({
          sessions: ["at-13@example.test"],
          marks: [{ at: 11, until: 11 + 3600 }],
        });
      }),
    ),
  );

  it(
    "takes two requests that carry no id for two requests",
    withDb(
      Effect.gen(function* () {
        yield* revoke(10);
        yield* signIn(13);
        yield* revoke(15);
        expect(yield* held).toEqual({ sessions: [], marks: [{ at: 15, until: 15 + 3600 }] });
      }),
    ),
  );

  it(
    "remembers the last eight requests and no more",
    withDb(
      Effect.gen(function* () {
        const ids = Array.from({ length: 10 }, () => crypto.randomUUID());
        for (const [second, id] of ids.entries()) yield* revoke(second, id);
        const db = yield* DbService;
        const [mark] = yield* dbQuery(() => db.select().from(organiserSessions).all());
        expect(mark!.token.split(" ")).toEqual([
          "osr_usr_organiser",
          ...ids.slice(-8).toReversed(),
        ]);
      }),
    ),
  );

  it(
    "keeps a mark for each of two profiles revoked under one id",
    withDb(
      Effect.gen(function* () {
        yield* revoke(10, A);
        yield* organiserSessionService.revokeAllForProfile("usr_other", undefined, A);
        expect((yield* held).marks).toHaveLength(2);
      }),
    ),
  );
});

describe("a revoke that names the profile its guest links go to", () => {
  const START = Date.UTC(2026, 0, 1);
  const OLD = "old@example.test";
  const ACCOUNT = "acc_person";
  const [GONE, HEIR, OTHER] = ["usr_gone", "usr_heir", "usr_other"] as const;

  afterEach(() => {
    setSystemTime();
  });

  const setup = () => {
    const db = createDb(":memory:");
    seedDb(db);
    const guestNamed = (name: string) =>
      db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, name)).all()[0]!.id;
    const at = (second: number) => setSystemTime(new Date(START + second * 1000));
    const run = <A, E>(work: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(work.pipe(Effect.provideService(DbService, db)));
    return {
      at,
      link: (name: string, osnProfileId: string, osnAccountId: string = ACCOUNT) =>
        insertGuestAccountLink(db, {
          guestId: guestNamed(name),
          osnAccountId,
          osnProfileId,
          accountEmail: OLD,
        }),
      revoke: (
        second: number,
        osnProfileId: string,
        to: { account?: string; links?: string; id?: string } = {},
      ) => {
        at(second);
        return run(
          organiserSessionService.revokeAllForProfile(
            osnProfileId,
            to.account,
            to.id ?? crypto.randomUUID(),
            to.links,
          ),
        );
      },
      signIn: (second: number, osnProfileId: string, email: string, began = second) => {
        at(second);
        return run(
          organiserSessionService.create(
            identity({ osnProfileId, email }),
            new Date(START + began * 1000),
          ),
        );
      },
      links: () =>
        Object.fromEntries(
          db
            .select({
              name: guests.firstName,
              profile: guestAccountLinks.osnProfileId,
              email: guestAccountLinks.accountEmail,
            })
            .from(guestAccountLinks)
            .innerJoin(guests, eq(guests.id, guestAccountLinks.guestId))
            .all()
            .map(({ name, profile, email }) => [name, [profile, email]]),
        ),
      sessions: () =>
        db
          .select()
          .from(organiserSessions)
          .all()
          .filter((row) => row.id.startsWith("oss_"))
          .map((row) => row.osnProfileId),
    };
  };

  it("moves that profile's links and keeps their address, ends its sessions alone, and touches no other link", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    w.link("Bo", OTHER);
    w.link("Cleo", "usr_bystander", "acc_bystander");
    await w.signIn(1, GONE, OLD);
    await w.signIn(1, HEIR, OLD);

    await w.revoke(10, GONE, { links: HEIR });

    expect(w.links()).toEqual({
      Ada: [HEIR, OLD],
      Bo: [OTHER, OLD],
      Cleo: ["usr_bystander", OLD],
    });
    expect(w.sessions()).toEqual([HEIR]);
    await expect(w.signIn(11, GONE, OLD, 10)).rejects.toThrow();
  });

  it("lets the profile that took the links store the account's next address", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    await w.signIn(1, HEIR, OLD);
    await w.revoke(10, GONE, { links: HEIR });

    await w.revoke(20, HEIR, { account: ACCOUNT });
    expect(w.links()).toEqual({ Ada: [HEIR, null] });
    await w.signIn(21, HEIR, "new@example.test");
    expect(w.links()).toEqual({ Ada: [HEIR, "new@example.test"] });
  });

  it("still clears the account's addresses for an older request of that profile that names the account", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    await w.revoke(10, GONE, { links: HEIR });
    await w.revoke(9, GONE, { account: ACCOUNT });
    expect(w.links()).toEqual({ Ada: [HEIR, null] });
  });

  it("clears every address of the account when that profile holds a sign-in and the one that takes over was revoked", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    w.link("Bo", OTHER);
    w.link("Cleo", "usr_bystander", "acc_bystander");
    await w.revoke(10, HEIR, { account: ACCOUNT });
    await w.signIn(11, GONE, OLD, 9);
    expect(w.links()).toMatchObject({ Ada: [GONE, OLD], Bo: [OTHER, OLD] });

    await w.revoke(12, GONE, { links: HEIR });
    expect(w.links()).toEqual({
      Ada: [HEIR, null],
      Bo: [OTHER, null],
      Cleo: ["usr_bystander", OLD],
    });
  });

  it.each([
    ["it holds no sign-in", false],
    ["the one that takes over was not revoked", true],
  ] as const)("keeps the addresses when %s", async (_, signedIn) => {
    const w = setup();
    w.at(0);
    w.link("Bo", OTHER);
    if (!signedIn) await w.revoke(5, HEIR);
    w.link("Ada", GONE);
    if (signedIn) await w.signIn(6, GONE, OLD);
    await w.revoke(10, GONE, { links: HEIR });
    expect(w.links()).toEqual({ Ada: [HEIR, OLD], Bo: [OTHER, OLD] });
  });

  it.each([
    ["clears", "five minutes", 310, null],
    ["keeps", "more than five minutes", 311, "new@example.test"],
  ] as const)(
    "%s the addresses when that profile signed in %s after the one that takes over was revoked",
    async (_, __, second, kept) => {
      const w = setup();
      w.at(0);
      w.link("Ada", GONE);
      await w.revoke(10, HEIR, { account: ACCOUNT });
      await w.signIn(second, GONE, "new@example.test");
      await w.revoke(400, GONE, { links: HEIR });
      expect(w.links()).toEqual({ Ada: [HEIR, kept] });
    },
  );

  it("keeps the account's new address when both profiles signed in again well before the delete", async () => {
    const [MINUTE, HOUR] = [60, 60 * 60];
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    w.link("Bo", HEIR);
    await w.revoke(10, GONE, { account: ACCOUNT });
    await w.revoke(10, HEIR, { account: ACCOUNT });
    await w.signIn(15 * MINUTE, GONE, "new@example.test");
    await w.signIn(16 * MINUTE, HEIR, "new@example.test");
    expect(w.links()).toEqual({
      Ada: [GONE, "new@example.test"],
      Bo: [HEIR, "new@example.test"],
    });

    await w.revoke(20 * HOUR, GONE, { links: HEIR });
    expect(w.links()).toEqual({
      Ada: [HEIR, "new@example.test"],
      Bo: [HEIR, "new@example.test"],
    });
    expect(w.sessions()).toEqual([HEIR]);
  });

  it("ends the sessions alone when the links stay where they are", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    await w.revoke(5, GONE);
    await w.signIn(6, GONE, OLD);
    await w.revoke(10, GONE, { links: GONE });
    expect(w.sessions()).toEqual([]);
    expect(w.links()).toEqual({ Ada: [GONE, OLD] });
    await expect(w.signIn(11, GONE, OLD, 10)).rejects.toThrow();
  });

  it("clears the addresses for an older request after one that left the links alone", async () => {
    const w = setup();
    w.at(0);
    w.link("Ada", GONE);
    await w.revoke(10, GONE, { links: GONE });
    await w.revoke(9, GONE, { account: ACCOUNT });
    expect(w.links()).toEqual({ Ada: [GONE, null] });
  });

  it.each([
    ["after it signed in", 12],
    ["before its last revoke, and commits after it signed in", 8],
  ] as const)(
    "clears every address for an older request of a profile that took a link over in a request received %s",
    async (_, received) => {
      const w = setup();
      w.at(0);
      w.link("Bo", OTHER);
      w.link("Ada", GONE);
      await w.revoke(10, HEIR);
      await w.signIn(11, HEIR, "new@example.test");
      await w.revoke(received, GONE, { links: HEIR });
      expect(w.links()).toEqual({ Ada: [HEIR, OLD], Bo: [OTHER, OLD] });

      await w.revoke(9, HEIR, { account: ACCOUNT });
      expect(w.links()).toEqual({ Ada: [HEIR, null], Bo: [OTHER, null] });
      expect(w.sessions()).toEqual([HEIR]);
    },
  );
});

describe("the guest links a revoke and a sign-in write", () => {
  const OLD = "old@example.test";
  const NEW = "new@example.test";

  const written = async (
    stored: string | null,
    write: Effect.Effect<unknown, unknown, DbService>,
  ) => {
    const db = createDb(":memory:");
    seedDb(db);
    const guestId = db
      .select({ id: guests.id })
      .from(guests)
      .where(eq(guests.firstName, "Ada"))
      .all()[0]!.id;
    insertGuestAccountLink(db, {
      guestId,
      osnAccountId: "acc_organiser",
      osnProfileId: "usr_organiser",
      accountEmail: stored,
    });
    db.run(sql`CREATE TABLE written (n integer)`);
    db.run(
      sql`CREATE TRIGGER count_written AFTER UPDATE ON guest_account_links BEGIN INSERT INTO written VALUES (1); END`,
    );
    await Effect.runPromise(write.pipe(Effect.provideService(DbService, db)));
    return {
      rows: db.all<{ n: number }>(sql`SELECT count(*) AS n FROM written`)[0]!.n,
      address: accountEmails(db)[guestId],
    };
  };
  const revoke = organiserSessionService.revokeAllForProfile("usr_organiser", "acc_organiser");
  const signIn = (email: string | null) =>
    organiserSessionService.create(identity({ email }), new Date());

  it.each([
    ["a revoke clears a kept address", OLD, revoke, { rows: 1, address: null }],
    ["a revoke leaves a link with no address alone", null, revoke, { rows: 0, address: null }],
    [
      "a revoke that leaves the links where they are writes none",
      OLD,
      organiserSessionService.revokeAllForProfile(
        "usr_organiser",
        undefined,
        undefined,
        "usr_organiser",
      ),
      { rows: 0, address: OLD },
    ],
    ["a sign-in fills an empty address", null, signIn(NEW), { rows: 1, address: NEW }],
    ["a sign-in replaces another address", OLD, signIn(NEW), { rows: 1, address: NEW }],
    ["a sign-in leaves the address it brings alone", NEW, signIn(NEW), { rows: 0, address: NEW }],
    ["a sign-in with no address clears one", OLD, signIn(null), { rows: 1, address: null }],
    ["a sign-in with no address leaves none alone", null, signIn(null), { rows: 0, address: null }],
  ] as const)("%s", async (_, stored, write, expected) => {
    expect(await written(stored, write)).toEqual(expected);
  });
});

describe("organiserSessionService.sweepExpired", () => {
  it(
    "deletes every elapsed row, keeps live ones, and returns the count",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        yield* organiserSessionService.create(identity(), new Date(), -1);
        yield* organiserSessionService.create(identity(), new Date(), -1);
        const live = yield* organiserSessionService.create(identity(), new Date());

        const deleted = yield* organiserSessionService.sweepExpired();
        expect(deleted).toBe(2);

        const rows = db.select().from(organiserSessions).all();
        expect(rows).toHaveLength(1);
        const survivor = yield* organiserSessionService.validate(live.token);
        expect(survivor.osnProfileId).toBe("usr_organiser");
      }),
    ),
  );

  it(
    "sweeps against the clock it is handed",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const created = yield* organiserSessionService.create(identity(), new Date());
        const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
        expect(yield* organiserSessionService.sweepExpired(later)).toBe(1);
        expect(db.select().from(organiserSessions).all()).toHaveLength(0);
        expect((yield* Effect.flip(organiserSessionService.validate(created.token))).reason).toBe(
          "missing",
        );
      }),
    ),
  );
});

describe("organiserSessionService.refreshProfile", () => {
  const T0 = new Date("2026-12-01T10:00:00.000Z");
  const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);
  const renamed: OsnProfileDisplay = {
    handle: "organiser2",
    displayName: "Organiser Renamed",
    avatarUrl: "https://id.example.test/b.png",
  };

  const resolverAnswering = (display: OsnProfileDisplay | null) => {
    const calls: (readonly string[])[] = [];
    const resolve: OsnProfileDisplayResolver = async (ids) => {
      calls.push(ids);
      return new Map(display ? [["usr_organiser", display]] : []);
    };
    return { resolve, calls };
  };

  const sessionCheckedAt = (checkedAt: Date | null) =>
    Effect.gen(function* () {
      const { token } = yield* organiserSessionService.create(identity(), new Date());
      const db = yield* DbService;
      yield* dbQuery(() => db.update(organiserSessions).set({ profileCheckedAt: checkedAt }).run());
      return { token, session: yield* organiserSessionService.validate(token) };
    });

  const storedRow = Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() => db.select().from(organiserSessions).all());
    return rows[0]!;
  });

  const moveCheckpoint = (to: Date) =>
    Effect.gen(function* () {
      const db = yield* DbService;
      yield* dbQuery(() => db.update(organiserSessions).set({ profileCheckedAt: to }).run());
    });

  it(
    "create stamps the checkpoint, so a fresh sign-in asks OSN nothing",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(renamed);
        const { token } = yield* organiserSessionService.create(identity(), new Date());
        const session = yield* organiserSessionService.validate(token);
        expect(session.profileCheckedAt).not.toBeNull();
        const answer = yield* organiserSessionService.refreshProfile(session, resolve);
        expect(answer.displayName).toBe("Test Organiser");
        expect(calls).toHaveLength(0);
      }),
    ),
  );

  it(
    "serves columns checked 4 min 59 s ago as they are, with no OSN call",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(renamed);
        const { session } = yield* sessionCheckedAt(T0);
        const answer = yield* organiserSessionService.refreshProfile(
          session,
          resolve,
          new Date(T0.getTime() + 299_000),
        );
        expect(answer.displayName).toBe("Test Organiser");
        expect(calls).toHaveLength(0);
      }),
    ),
  );

  const refreshed = (result: "ok" | "unavailable") =>
    Effect.promise(() => counterValue(CIRE_METRICS.organiserSessionProfileRefreshed, { result }));

  it(
    "takes OSN's name, handle and photo once the columns are five minutes old",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(renamed);
        const { session } = yield* sessionCheckedAt(T0);
        const before = yield* refreshed("ok");
        const answer = yield* organiserSessionService.refreshProfile(session, resolve, minutes(5));
        expect(calls).toEqual([["usr_organiser"]]);
        expect(answer).toMatchObject(renamed);
        expect(yield* storedRow).toMatchObject({ ...renamed, profileCheckedAt: minutes(5) });
        expect(yield* refreshed("ok")).toBe(before + 1);
      }),
    ),
  );

  it(
    "a failed try on a row with no checkpoint sets one, so the next read asks no more",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(null);
        const { token, session } = yield* sessionCheckedAt(null);
        const before = yield* refreshed("unavailable");
        yield* organiserSessionService.refreshProfile(session, resolve, T0);
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);
        expect(yield* refreshed("unavailable")).toBe(before + 1);

        const again = yield* organiserSessionService.validate(token);
        yield* organiserSessionService.refreshProfile(again, resolve, T0);
        expect(calls).toHaveLength(1);
      }),
    ),
  );

  it(
    "still answers OSN's values when the row will not take them, and asks again next time",
    withDb(
      Effect.gen(function* () {
        const { resolve } = resolverAnswering(renamed);
        const { session } = yield* sessionCheckedAt(T0);
        const db = yield* DbService;
        yield* dbQuery(() =>
          db.run(
            sql`CREATE TRIGGER refuse_session_update BEFORE UPDATE ON organiser_sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`,
          ),
        );
        const answer = yield* organiserSessionService.refreshProfile(session, resolve, minutes(10));
        expect(answer.displayName).toBe("Organiser Renamed");
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);
      }),
    ),
  );

  it(
    "refreshes a row from before the checkpoint column, and then asks no more",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(renamed);
        const { token, session } = yield* sessionCheckedAt(null);
        const answer = yield* organiserSessionService.refreshProfile(session, resolve, T0);
        expect(answer.displayName).toBe("Organiser Renamed");
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);

        const again = yield* organiserSessionService.validate(token);
        yield* organiserSessionService.refreshProfile(again, resolve, T0);
        expect(calls).toHaveLength(1);
      }),
    ),
  );

  it(
    "keeps the stored columns when OSN does not answer, and waits five minutes to ask again",
    withDb(
      Effect.gen(function* () {
        const { resolve, calls } = resolverAnswering(null);
        const { token, session } = yield* sessionCheckedAt(T0);
        const answer = yield* organiserSessionService.refreshProfile(session, resolve, minutes(10));
        expect(answer.displayName).toBe("Test Organiser");
        const row = yield* storedRow;
        expect(row.displayName).toBe("Test Organiser");
        expect(row.profileCheckedAt).toEqual(minutes(10));

        const again = yield* organiserSessionService.validate(token);
        yield* organiserSessionService.refreshProfile(
          again,
          resolve,
          new Date(minutes(10).getTime() + 299_000),
        );
        expect(calls).toHaveLength(1);
      }),
    ),
  );

  it(
    "keeps the stored columns when the resolver throws",
    withDb(
      Effect.gen(function* () {
        const { session } = yield* sessionCheckedAt(T0);
        const answer = yield* organiserSessionService.refreshProfile(
          session,
          () => Promise.reject(new Error("down")),
          minutes(10),
        );
        expect(answer.displayName).toBe("Test Organiser");
        expect((yield* storedRow).profileCheckedAt).toEqual(minutes(10));
      }),
    ),
  );

  it(
    "with no resolver configured, serves the stored columns and writes nothing",
    withDb(
      Effect.gen(function* () {
        const { session } = yield* sessionCheckedAt(T0);
        const answer = yield* organiserSessionService.refreshProfile(
          session,
          undefined,
          minutes(10),
        );
        expect(answer.displayName).toBe("Test Organiser");
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);
      }),
    ),
  );

  it(
    "waits one second for OSN, then aborts the lookup and keeps the stored columns",
    withDb(
      Effect.gen(function* () {
        let sent: AbortSignal | undefined;
        const hanging: OsnProfileDisplayResolver = (_ids, options) => {
          sent = options?.signal;
          return new Promise(() => {});
        };
        const { session } = yield* sessionCheckedAt(T0);
        const refreshing = yield* Effect.forkChild(
          organiserSessionService.refreshProfile(session, hanging, minutes(10)),
        );
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("999 millis");
        expect(refreshing.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 millis");
        const answer = yield* TestClock.withLive(
          Fiber.join(refreshing).pipe(Effect.timeout("1 second")),
        );
        expect(answer.displayName).toBe("Test Organiser");
        expect(sent?.aborted).toBe(true);
        expect((yield* storedRow).profileCheckedAt).toEqual(minutes(10));
      }).pipe(Effect.provide(TestClock.layer())),
    ),
  );

  it(
    "a failed try writes nothing once another request has moved the checkpoint",
    withDb(
      Effect.gen(function* () {
        const { resolve } = resolverAnswering(null);
        const { session } = yield* sessionCheckedAt(T0);
        yield* moveCheckpoint(minutes(6));
        yield* organiserSessionService.refreshProfile(session, resolve, minutes(7));
        expect((yield* storedRow).profileCheckedAt).toEqual(minutes(6));
      }),
    ),
  );

  it(
    "a failed try that read no checkpoint writes nothing once another has set one",
    withDb(
      Effect.gen(function* () {
        const { resolve } = resolverAnswering(null);
        const { session } = yield* sessionCheckedAt(null);
        yield* moveCheckpoint(minutes(6));
        yield* organiserSessionService.refreshProfile(session, resolve, minutes(7));
        expect((yield* storedRow).profileCheckedAt).toEqual(minutes(6));
      }),
    ),
  );

  it(
    "OSN's answer lands even after another request's failed try moved the checkpoint",
    withDb(
      Effect.gen(function* () {
        const { resolve } = resolverAnswering(renamed);
        const { session } = yield* sessionCheckedAt(T0);
        yield* moveCheckpoint(minutes(6));
        yield* organiserSessionService.refreshProfile(session, resolve, minutes(7));
        const row = yield* storedRow;
        expect(row.displayName).toBe("Organiser Renamed");
        expect(row.profileCheckedAt).toEqual(minutes(7));
      }),
    ),
  );

  it(
    "never brings back a session signed out while OSN was answering",
    withDb(
      Effect.gen(function* () {
        const { resolve } = resolverAnswering(renamed);
        const { token, session } = yield* sessionCheckedAt(T0);
        yield* organiserSessionService.revoke(token);
        yield* organiserSessionService.refreshProfile(session, resolve, minutes(10));
        const db = yield* DbService;
        const rows = yield* dbQuery(() =>
          db.select().from(organiserSessions).where(eq(organiserSessions.id, session.id)).all(),
        );
        expect(rows).toHaveLength(0);
      }),
    ),
  );
});
