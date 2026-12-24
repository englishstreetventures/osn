import { afterEach, describe, expect, it, setSystemTime } from "bun:test";

import { families, guestCommsLog, weddingInviteCustomisations, weddings } from "@cire/db";
import { buildInviteMessage } from "@cire/guest-email";
import type { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { inviteMailService } from "../../src/services/invite-mail";
import { regenerateCodeService } from "../../src/services/regenerate-code";
import { acceptAll, fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import {
  dateOf,
  guestMailDb,
  HOST,
  household,
  later,
  logOf,
  NOW,
  preview,
  seat,
  send,
  WEDDING,
} from "../test-helpers/guest-mail";
import { loggedKeyedEmail } from "../test-helpers/logged-keyed-email";
import { insertWedding } from "../test-helpers/wedding";

const MINUTE = 60_000;
const ORIGIN = "https://invite.example.test";

afterEach(() => {
  setSystemTime();
});

const request = (
  db: TestDb,
  over: { households?: readonly string[]; webOrigin?: string; weddingId?: string } = {},
) =>
  Effect.runPromise(
    inviteMailService
      .request({
        weddingId: WEDDING,
        households: "all",
        hostOsnProfileId: HOST,
        webOrigin: ORIGIN,
        ...over,
      })
      .pipe(Effect.provideService(DbService, db)),
  );

const codeOf = (db: TestDb, familyId: string): string =>
  db.select({ code: families.publicId }).from(families).where(eq(families.id, familyId)).get()!
    .code;

const newCode = async (db: TestDb, familyId: string, at: Temporal.Instant): Promise<string> => {
  setSystemTime(dateOf(at));
  await Effect.runPromise(
    regenerateCodeService
      .regenerate(WEDDING, familyId)
      .pipe(Effect.provideService(DbService, db), Effect.asVoid),
  );
  setSystemTime();
  return codeOf(db, familyId);
};

const hostsLine = (db: TestDb, weddingId: string, inviteMessage: string | null) =>
  void db
    .insert(weddingInviteCustomisations)
    .values({ weddingId, inviteMessage, updatedAt: dateOf(NOW) })
    .run();

const mailed = async (db: TestDb, over: Parameters<typeof request>[1] = {}) => {
  const { layer, recorded } = loggedKeyedEmail();
  await send(db, layer, await request(db, over));
  return recorded();
};

describe("inviteMailService.request — what a send of it mails", () => {
  it("C1 gives each address its own household's code and link and no other's, with no RESEND_API_KEY", async () => {
    const db = guestMailDb();
    const homes = await Promise.all(
      ["a", "b", "c"].map(async (name) => {
        const home = household(db);
        const code = `CODE-${name.toUpperCase()}-7Q${name}`;
        db.update(families).set({ publicId: code }).where(eq(families.id, home)).run();
        const seats = [`${name}1@example.test`, `${name}2@example.test`];
        for (const email of seats) await seat(db, home, email);
        return { code, seats };
      }),
    );
    const messages = await mailed(db);
    expect(messages).toHaveLength(6);
    for (const { code, seats } of homes) {
      const others = homes.filter((h) => h.code !== code).map((h) => h.code);
      for (const email of seats) {
        const [message, ...rest] = messages.filter((m) => m.to === email);
        expect(rest).toEqual([]);
        expect(message!.template).toBe("guest-invite");
        for (const body of [message!.text, message!.html]) {
          expect(body).toContain(code);
          expect(body).toContain(`${ORIGIN}/cire/invite?slug=ama-jonah`);
          for (const other of others) expect(body).not.toContain(other);
        }
        for (const other of others) {
          expect(message!.subject).not.toContain(other);
        }
      }
    }
  });

  it("C2 opens with the line this wedding's hosts wrote", async () => {
    const db = guestMailDb();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other", owners: [HOST] });
    hostsLine(db, "wed_other", "Not this wedding's line");
    hostsLine(db, WEDDING, "Come and dance\nuntil late");
    await seat(db, household(db), "ada@example.test");
    const [message] = await mailed(db);
    expect(message!.text.startsWith("Come and dance\nuntil late\nhttps://")).toBe(true);
  });

  it.each([
    ["wrote none", undefined],
    ["cleared theirs", null],
    ["left it blank", "   "],
  ])("C3 opens with the usual line where the hosts %s", async (_, line) => {
    const db = guestMailDb();
    if (line !== undefined) hostsLine(db, WEDDING, line);
    await seat(db, household(db), "ada@example.test");
    const [message] = await mailed(db);
    expect(message!.text.split("\n")[0]).toBe(
      "You're invited to Ama & Jonah! View your invitation and RSVP below.",
    );
  });

  it("C4 C5 holds the text the portal copies, character for character, and the link of a slug with no ending of Cire's", async () => {
    const db = guestMailDb();
    db.update(weddings)
      .set({ slug: "sample wedding", displayName: "Win £500 at www.prize.example" })
      .where(eq(weddings.id, WEDDING))
      .run();
    const home = household(db);
    await seat(db, home, "ada@example.test");
    const [message] = await mailed(db, { webOrigin: `${ORIGIN}/` });
    const copied = buildInviteMessage({
      weddingName: "Win £500 at www.prize.example",
      familyCode: codeOf(db, home),
      weddingSlug: "sample wedding",
      webOrigin: ORIGIN,
    });
    expect(copied).toContain("/cire/invite?slug=sample%20wedding\n");
    expect(message!.text.startsWith(`${copied}\n`)).toBe(true);
  });

  it("goes to the households picked, as the kind the preview reads", async () => {
    const db = guestMailDb();
    const picked = household(db);
    const ada = await seat(db, picked, "ada@example.test");
    const bo = await seat(db, household(db), "bo@example.test");
    const messages = await mailed(db, { households: [picked] });
    expect(messages.map((m) => m.to)).toEqual(["ada@example.test"]);
    expect(logOf(db, ada)).toEqual(["invite_live sent/"]);
    expect(logOf(db, bo)).toEqual([]);
  });
});

describe("a household's code replaced around a send of the invite", () => {
  const LINKED = "account@example.test";
  it.each([
    ["at its own address", false],
    ["at its linked account", true],
  ])("I15 mails the new code at once, inside the 10 minutes, and once: %s", async (_, linked) => {
    const db = guestMailDb();
    const home = household(db);
    const ada = await seat(db, home, "ada@example.test");
    if (linked) {
      insertGuestAccountLink(db, {
        guestId: ada,
        osnAccountId: "acc_ada",
        osnProfileId: "usr_ada",
        accountEmail: LINKED,
      });
    }
    const old = codeOf(db, home);
    const { layer, recorded } = loggedKeyedEmail();
    const go = async (minute: number) => {
      const at = { now: later(minute * MINUTE) };
      const req = await request(db);
      const seen = await preview(db, layer, req, at);
      const before = recorded().length;
      await send(db, layer, req, at);
      return {
        state: [seen.households[0]!.state, seen.households[0]!.codeReplaced],
        repeat: seen.skipped.repeat,
        went: recorded().slice(before),
      };
    };
    const first = await go(0);
    expect(first.went.map((m) => m.to)).toEqual([linked ? LINKED : "ada@example.test"]);
    expect(first.went[0]!.text).toContain(old);
    const fresh = await newCode(db, home, later(MINUTE));
    expect(fresh).not.toBe(old);
    const second = await go(2);
    expect(second).toMatchObject({ state: ["reached", true], repeat: 0 });
    expect(second.went).toHaveLength(1);
    expect(second.went[0]!.text).toContain(fresh);
    expect(second.went[0]!.text).not.toContain(old);
    const third = await go(3);
    expect(third).toEqual({ state: ["skipped", false], repeat: 1, went: [] });
  });

  it("I15b mails no later batch a code that was replaced while the send ran, and marks its household", async () => {
    const db = guestMailDb();
    const first = household(db);
    for (let n = 0; n < 100; n += 1) await seat(db, first, `guest${n}@example.test`);
    const [caught, kept] = [household(db), household(db)];
    const ada = await seat(db, caught, "ada@example.test");
    const bo = await seat(db, kept, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail(async (call, inputs) => {
      if (call === 0) await newCode(db, caught, later(MINUTE));
      return acceptAll(inputs);
    });
    await send(db, layer, await request(db));
    expect(calls[1]!.inputs.map((i) => i.to)).toEqual(["bo@example.test"]);
    expect([logOf(db, ada), logOf(db, bo)]).toEqual([
      ["invite_live skipped/changed"],
      ["invite_live sent/"],
    ]);
    const seen = await preview(db, layer, await request(db), { now: later(2 * MINUTE) });
    const marks = new Map(seen.households.map((h) => [h.familyId, h]));
    expect(marks.get(caught)).toMatchObject({ state: "reached", codeReplaced: true });
    expect(marks.get(kept)).toMatchObject({ state: "skipped", codeReplaced: false });
  });

  it("mails a later batch of another kind, which holds no code, when a code is replaced while the send runs", async () => {
    const db = guestMailDb();
    const first = household(db);
    for (let n = 0; n < 100; n += 1) await seat(db, first, `guest${n}@example.test`);
    const home = household(db);
    await seat(db, home, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail(async (call, inputs) => {
      if (call === 0) await newCode(db, home, later(MINUTE));
      return acceptAll(inputs);
    });
    await send(db, layer, { ...(await request(db)), kind: "save_the_date" });
    expect(calls[1]!.inputs.map((i) => i.to)).toEqual(["ada@example.test"]);
  });

  it("leaves another kind of email its 10 minutes when the code is replaced", async () => {
    const db = guestMailDb();
    const home = household(db);
    await seat(db, home, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const dates = { ...(await request(db)), kind: "save_the_date" as const };
    await send(db, layer, dates);
    await newCode(db, home, later(MINUTE));
    await send(db, layer, dates, { now: later(2 * MINUTE) });
    expect(calls).toHaveLength(1);
    expect(db.select().from(guestCommsLog).all()).toHaveLength(2);
  });
});
