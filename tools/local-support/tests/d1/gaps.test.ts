import { describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { UNAVAILABLE } from "@musubi/support/contract";

import { recipientsOf } from "../../src/email";
import { type InProcess, inProcess } from "./support/in-process";
import { ROUTES, TEXT_FIELD, typedIn, wordsOf } from "./support/inbox";
import { OK, scenario, type Scenario, TICKET_FULL, TOO_MANY } from "./support/scenario";
import { type SeededTicket, signedOutAt } from "./support/seeds";
import { DAY as A_DAY, dayFromNow, dayStart, now } from "./support/time";

setDefaultTimeout(240_000);

const TICKET = "ticket_a";
const MINE = { profile: "usr_host", ticket: TICKET };
const ANSWER = "We put the list back.";
const LATE = "It is about my cousin now.";
const MAIL = "cire_mail";
const DAY = dayFromNow(0);
const { answerLimit, answerTicket, closeTicket, deleteTicket, limit, ticket } = ROUTES;

const groupOf = (count: number): readonly SeededTicket[] =>
  Array.from({ length: count }, (_, place) => ({
    id: `ticket_${place}`,
    profile: `usr_${place}`,
    replyTo: `host_${place}@example.test`,
    limitDay: DAY,
  }));

describe("what is written together", () => {
  const opening = () => ({
    sendKey: "key_open",
    profile: "usr_host",
    sender: "host",
    text: "The page will not open.",
    about: { page: "guests" },
    begunAt: now(),
  });
  const CALLS = [
    ["S1", "open", opening],
    ["S3", "writeAgain", () => ({ ...MINE, sendKey: "key_again", text: "Still gone." })],
    ["S6", "raiseLimit", () => ({ kind: MAIL, day: DAY, cap: 500 })],
  ] as const;
  const BREAK = `CREATE TRIGGER broken BEFORE INSERT ON outbox
    BEGIN SELECT RAISE(ABORT, 'broken'); END`;

  test.each(CALLS)(
    "%s: %s leaves nothing behind when its email cannot be written, and is whole when sent again",
    (number, method, inputOf) =>
      scenario(`${number} ${method}, all or nothing`, async (s) => {
        const input = inputOf();
        await s.seed({ id: TICKET, status: "answered", messages: [{}, { author: "support" }] });
        await s.seedLimits({ kind: MAIL, day: DAY, clearedAt: now(), lastAnswer: ANSWER });
        const before = await s.everything();
        await s.execute(BREAK);
        expect(await s.support.cire.attempt(method, input)).toEqual({ answer: UNAVAILABLE });
        expect(await s.everything()).toEqual(before);

        await s.execute("DROP TRIGGER broken");
        expect(await s.support.cire.attempt(method, input)).toEqual({
          answer: expect.objectContaining(OK),
        });
        await s.rests();
        const after = await s.everything();
        expect(after.outbox).toMatchObject([{ state: "sent" }]);
        expect(after).not.toEqual({ ...before, outbox: after.outbox });
      }),
  );

  const ANSWERS = [
    ["S3", "an answer", ticket(TICKET), answerTicket(TICKET), 1],
    ["S5", "an answer to a group", limit(MAIL, DAY), answerLimit(MAIL, DAY), 3],
  ] as const;

  test.each(ANSWERS)(
    "%s: %s leaves nothing behind when its email cannot be written, and is whole when sent again",
    (number, what, path, to, count) =>
      scenario(`${number} ${what}, all or nothing`, async (s) => {
        await s.seed({ id: TICKET, replyTo: "host@example.test" }, ...groupOf(3));
        await s.seedLimits({ kind: MAIL, day: DAY });
        const before = await s.everything();
        const page = await s.owner.open(path);
        await s.execute(BREAK);
        const failed = await s.owner.press(page, to, { [TEXT_FIELD]: ANSWER });
        expect(failed.status).toBeGreaterThanOrEqual(500);
        expect(await s.everything()).toEqual(before);

        await s.execute("DROP TRIGGER broken");
        expect((await s.owner.press(page, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
        await s.rests();
        const written = (await s.rows("messages")).filter(({ author }) => author === "support");
        expect(written).toHaveLength(count);
        expect(s.email.sent).toHaveLength(count);
      }),
  );
});

describe("an answer whose reply was lost", () => {
  const PRESSES = [
    ["S3", "a ticket", ticket(TICKET), answerTicket(TICKET), 1],
    ["S5", "a group", limit(MAIL, DAY), answerLimit(MAIL, DAY), 3],
  ] as const;

  test.each(PRESSES)(
    "%s: an answer to %s that was written though the owner was told it failed is emailed when they press again",
    (number, what, path, to, count) =>
      scenario(`${number} a lost reply to ${what}`, async (s) => {
        await s.seed({ id: TICKET, replyTo: "host@example.test" }, ...groupOf(3));
        await s.seedLimits({ kind: MAIL, day: DAY });
        const here = await inProcess(s.support);
        const page = await here.owner.open(path);
        here.afterNextWrite(() => Promise.reject(new Error("the reply was lost")));
        const press = () => here.owner.press(page, to, { [TEXT_FIELD]: ANSWER });
        expect((await press()).status).toBe(503);
        expect(s.email.tried).toEqual([]);
        expect((await s.rows("outbox")).map(({ state }) => state)).toEqual(
          Array.from({ length: count }, () => "pending"),
        );

        expect((await press()).status).toBe(303);
        expect((await s.rows("outbox")).map(({ state, tries }) => [state, tries])).toEqual(
          Array.from({ length: count }, () => ["sent", 1]),
        );
        expect((await press()).status).toBe(303);
        expect(s.email.tried).toHaveLength(count);
      }),
  );
});

type Everything = Awaited<ReturnType<Scenario["everything"]>>;

const landing = (s: Scenario, here: InProcess, commit: () => Promise<void>) => {
  const seen: { after?: Everything } = {};
  here.beforeNextWrite(async () => {
    await commit();
    seen.after = await s.everything();
  });
  return {
    expectNothingMore: async () => {
      expect(seen.after, "no write was seen").toBeDefined();
      expect(await s.everything()).toEqual(seen.after ?? (await s.everything()));
    },
  };
};

const writeLate = (s: Scenario, id = TICKET) =>
  s.seedMessage(id, { id: "message_late", body: LATE, createdAt: now() });

describe("what lands between a check and its write", () => {
  test("S3: an answer that lands while the person reads is not marked read unless they were given it", () =>
    scenario("S3 an answer inside a reading", async (s) => {
      await s.seed({
        id: TICKET,
        status: "answered",
        messages: [{}, { author: "support", body: "First answer." }],
      });
      const here = await inProcess(s.support);
      let landed = false;
      here.beforeNextWrite(async () => {
        await s.execute(
          `INSERT INTO messages (id, ticket_id, author, body, created_at)
            VALUES ('message_second', ?, 'support', ?, ?)`,
          TICKET,
          ANSWER,
          now(),
        );
        await s.execute("UPDATE tickets SET read_at = NULL WHERE id = ?", TICKET);
        landed = true;
      });
      const { answer: first } = await here.cire("read", MINE);
      expect(first).toMatchObject(OK);
      expect(landed, "no write was seen").toBe(true);
      const given = first.ok ? first.messages.map(({ text }) => text) : [];
      expect(given).toContain("First answer.");
      const readAt = async () => (await s.ticket(TICKET)).read_at;
      expect((await readAt()) !== null).toBe(given.includes(ANSWER));

      expect((await here.cire("read", MINE)).answer).toMatchObject({
        ok: true,
        messages: [{}, {}, { text: ANSWER }],
      });
      expect(await readAt()).toEqual(expect.any(Number));
    }));

  test("S4: an answer is refused when a message lands after the ticket was looked up, and the typed text stays", () =>
    scenario("S4 a message inside an answer", async (s) => {
      await s.seed({ id: TICKET, replyTo: "host@example.test" });
      const here = await inProcess(s.support);
      const page = await here.owner.open(ticket(TICKET));
      const { expectNothingMore } = landing(s, here, () => writeLate(s));
      const stale = await here.owner.press(page, answerTicket(TICKET), { [TEXT_FIELD]: ANSWER });
      expect(stale.status).toBe(409);
      await expectNothingMore();
      expect(typedIn(stale, answerTicket(TICKET), TEXT_FIELD)).toBe(ANSWER);
      expect(wordsOf(stale)).toContain(LATE);
      expect((await here.owner.press(stale, answerTicket(TICKET))).status).toBe(303);
      expect(s.email.sent.flatMap(recipientsOf)).toEqual(["host@example.test"]);
    }));

  test.each([
    ["close", ticket(TICKET), closeTicket(TICKET)],
    ["delete", deleteTicket(TICKET), deleteTicket(TICKET)],
  ] as const)(
    "S4: a %s is refused when a message lands after the ticket was looked up",
    (name, path, to) =>
      scenario(`S4 a message inside a ${name}`, async (s) => {
        await s.seed({ id: TICKET });
        const here = await inProcess(s.support);
        const page = await here.owner.open(path);
        const { expectNothingMore } = landing(s, here, () => writeLate(s));
        const stale = await here.owner.press(page, to);
        expect(stale.status).toBe(409);
        await expectNothingMore();
        expect(wordsOf(stale)).toContain(LATE);
        expect(wordsOf(stale), "it asks for words the form has none of").not.toContain(
          "send again",
        );
        expect((await here.owner.press(await here.owner.open(path), to)).status).toBe(303);
      }),
  );

  test("S5: a ticket whose message lands after its group was looked up is skipped, and the others are answered", () =>
    scenario("S5 a message inside a group's answer", async (s) => {
      await s.seedLimits({ kind: MAIL, day: DAY });
      await s.seed(...groupOf(3));
      const here = await inProcess(s.support);
      const page = await here.owner.open(limit(MAIL, DAY));
      let landed = false;
      here.beforeNextWrite(async () => {
        await writeLate(s, "ticket_1");
        landed = true;
      });
      const to = answerLimit(MAIL, DAY);
      expect((await here.owner.press(page, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
      expect(landed, "no write was seen").toBe(true);
      expect((await s.rows("tickets")).map(({ id, status }) => [id, status])).toEqual([
        ["ticket_0", "answered"],
        ["ticket_1", "new"],
        ["ticket_2", "answered"],
      ]);
      expect((await s.messages("ticket_1")).map(({ author }) => author)).toEqual([
        "customer",
        "customer",
      ]);
      expect(s.email.sent.flatMap(recipientsOf).toSorted()).toEqual([
        "host_0@example.test",
        "host_2@example.test",
      ]);
    }));

  test("S5: an answer that reached some of a group says so, keeps what was typed and is emailed though the page cannot be read again", () =>
    scenario("S5 a group's page that fails after its answer", async (s) => {
      await s.seed(...groupOf(3));
      const here = await inProcess(s.support);
      const page = await here.owner.open(limit(MAIL, DAY));
      await writeLate(s, "ticket_1");
      here.afterNextWrite(() => s.execute("ALTER TABLE limits RENAME TO limits_away"));
      const failed = await here.owner.press(page, answerLimit(MAIL, DAY), { [TEXT_FIELD]: ANSWER });
      await s.execute("ALTER TABLE limits_away RENAME TO limits");
      expect(failed.status).toBe(503);
      expect(wordsOf(failed)).toMatch(/\b2 of 3\b/);
      expect(wordsOf(failed)).toContain(ANSWER);
      expect(wordsOf(failed)).not.toContain("Nothing was changed");
      expect((await s.rows("tickets")).map(({ status }) => status)).toEqual([
        "answered",
        "new",
        "answered",
      ]);
      expect(s.email.sent.flatMap(recipientsOf).toSorted()).toEqual([
        "host_0@example.test",
        "host_2@example.test",
      ]);
    }));

  const LAST = [
    [
      "ticket",
      (here: InProcess) =>
        here.cire("open", {
          sendKey: "key_eleventh",
          profile: "usr_host",
          sender: "host",
          text: "Eleven.",
          about: { page: "guests" },
          begunAt: now(),
        }),
    ],
    [
      "message",
      (here: InProcess) =>
        here.cire("writeAgain", { ...MINE, sendKey: "key_eleventh", text: "Eleven." }),
    ],
  ] as const;

  test.each(LAST)(
    "S2: a %s is refused when the day's tenth message lands after the count",
    (what, send) =>
      scenario(`S2 the tenth message inside a ${what}`, async (s) => {
        const createdAt = dayStart();
        await s.seed({
          id: TICKET,
          createdAt,
          messages: Array.from({ length: 9 }, () => ({ createdAt })),
        });
        const here = await inProcess(s.support);
        const { expectNothingMore } = landing(s, here, () => writeLate(s));
        expect((await send(here)).answer).toEqual(TOO_MANY);
        await expectNothingMore();
      }),
  );

  test("S2: a message is refused when the ticket's 500th lands after the count", () =>
    scenario("S2 the 500th message inside a message", async (s) => {
      const createdAt = dayStart() - 2 * A_DAY;
      await s.seed({
        id: TICKET,
        createdAt,
        messages: Array.from({ length: 499 }, () => ({ createdAt })),
      });
      const here = await inProcess(s.support);
      const { expectNothingMore } = landing(s, here, () => writeLate(s));
      const sent = { ...MINE, sendKey: "key_over", text: "Over." };
      expect((await here.cire("writeAgain", sent)).answer).toEqual(TICKET_FULL);
      await expectNothingMore();
    }));

  test("S2: a signed-out ticket is refused when the day's 200th lands after the count", () =>
    scenario("S2 the 200th inside a signed-out ticket", async (s) => {
      const out = (place: number) => ({
        id: `ticket_${place}`,
        sender: "signed_out" as const,
        status: "closed" as const,
        createdAt: dayStart(),
      });
      await s.seed(...Array.from({ length: 199 }, (_, place) => out(place)));
      const here = await inProcess(s.support);
      let landed = false;
      here.beforeNextWrite(async () => {
        await s.seed(out(199));
        landed = true;
      });
      const { answer } = await here.cire("openSignedOut", {
        sendKey: "key_late",
        sender: "signed_out",
        text: "I cannot sign in.",
        about: { page: "help" },
        replyTo: "someone@example.test",
      });
      expect(answer).toEqual(TOO_MANY);
      expect(landed, "no write was seen").toBe(true);
      expect(await s.rows("tickets")).toHaveLength(200);
      expect(await s.rows("messages")).toHaveLength(200);
      expect(await s.rows("limits")).toMatchObject([
        { kind: "signed_out_tickets", day: dayFromNow(0) },
      ]);
    }));

  test("S2: a refusal whose alert lands after the owner made room and cleared it raises none and sends no email", () =>
    scenario("S2 an alert behind the owner", async (s) => {
      await s.seed(
        ...Array.from({ length: 200 }, (_, place) => ({
          id: `ticket_${place}`,
          sender: "signed_out" as const,
          status: "closed" as const,
          createdAt: dayStart(),
        })),
      );
      const here = await inProcess(s.support);
      const send = async (sendKey: string) =>
        (
          await here.cire("openSignedOut", {
            sendKey,
            sender: "signed_out",
            text: "I cannot sign in.",
            about: { page: "help" },
            replyTo: "someone@example.test",
          })
        ).answer;
      expect(await send("key_first")).toEqual(TOO_MANY);
      const [raised] = await s.rows("limits");
      expect(raised).toMatchObject({ kind: "signed_out_tickets", cleared_at: null });

      let landed = false;
      const makeRoom = async () => {
        await s.execute("DELETE FROM tickets WHERE id = 'ticket_0'");
        await s.execute("UPDATE limits SET cleared_at = ?", now());
        landed = true;
      };
      here.beforeNextWrite(() => Promise.resolve(here.beforeNextWrite(makeRoom)));
      expect(await send("key_second")).toEqual(TOO_MANY);
      expect(landed, "the alert was not seen").toBe(true);
      expect(await s.rows("limits")).toEqual([
        { ...raised, cleared_at: expect.any(Number) } as never,
      ]);
      expect(await s.rows("outbox")).toMatchObject([{ kind: "owner_limit", state: "sent" }]);
      expect(await send("key_third")).toMatchObject(OK);
    }));

  test("S2: a signed-out ticket refused as the UTC day ends raises that day's alert, and none for the day after", () =>
    scenario("S2 refused at midnight", async (s) => {
      const day = dayFromNow(0);
      const midnight = dayStart() + A_DAY;
      await s.seed(
        ...Array.from({ length: 200 }, (_, place) => ({
          id: `ticket_${place}`,
          sender: "signed_out" as const,
          status: "closed" as const,
          createdAt: dayStart(),
        })),
      );
      const here = await inProcess(s.support);
      here.beforeNextWrite(() => {
        setSystemTime(midnight);
        return Promise.resolve();
      });
      try {
        const { answer } = await here.cire("openSignedOut", {
          sendKey: "key_late",
          sender: "signed_out",
          text: "I cannot sign in.",
          about: { page: "help" },
          replyTo: "someone@example.test",
        });
        expect(answer).toEqual(TOO_MANY);
        expect(now()).toBeGreaterThanOrEqual(midnight);
      } finally {
        setSystemTime();
      }
      expect((await s.rows("limits")).map(({ kind, day: raised }) => [kind, raised])).toEqual([
        ["signed_out_tickets", day],
      ]);
    }));

  test("S2: a day's 200th signed-out ticket, stored as the UTC day ends, raises that day's alert", () =>
    scenario("S2 the 200th at midnight", async (s) => {
      const day = dayFromNow(0);
      const midnight = dayStart() + A_DAY;
      await s.seed(...signedOutAt(199, dayStart()));
      const here = await inProcess(s.support);
      here.afterNextWrite(() => {
        setSystemTime(midnight);
        return Promise.resolve();
      });
      try {
        const { answer } = await here.cire("openSignedOut", {
          sendKey: "key_last",
          sender: "signed_out",
          text: "I cannot sign in.",
          about: { page: "help" },
          replyTo: "someone@example.test",
        });
        expect(answer).toMatchObject(OK);
        expect(now()).toBeGreaterThanOrEqual(midnight);
      } finally {
        setSystemTime();
      }
      expect(await s.rows("tickets")).toHaveLength(200);
      expect((await s.rows("limits")).map(({ kind, day: raised }) => [kind, raised])).toEqual([
        ["signed_out_tickets", day],
      ]);
    }));
});
