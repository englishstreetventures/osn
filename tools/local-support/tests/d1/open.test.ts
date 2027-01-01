import { describe, expect, setDefaultTimeout, setSystemTime, spyOn, test } from "bun:test";

import { UNAVAILABLE } from "@musubi/support/contract";

import { addressOf, recipientsOf } from "../../src/email";
import { DEFAULTS } from "../../src/runner";
import { expectOwnerEmail, toOwner } from "./support/emails";
import { inProcess } from "./support/in-process";
import { ROUTES, TEXT_FIELD } from "./support/inbox";
import { counterGains } from "./support/metrics";
import { BAD_REQUEST, OK, REFERENCE, scenario, type Scenario, TOO_MANY } from "./support/scenario";
import { referenceOf, type SeededTicket, signedOutAt } from "./support/seeds";
import { dayFromNow, dayStart, HOUR, hourName, MINUTE, nextHour, now } from "./support/time";

setDefaultTimeout(240_000);

const ownerRows = async (s: Scenario) =>
  (await s.rows("outbox")).filter(({ kind }) => kind === "owner_tickets");

describe("S1: opening a ticket", () => {
  const ABOUT = {
    page: "guests/import",
    subject: { id: "wed_spring", name: "Ana & Ben" },
    reason: "plan_full",
  } as const;

  test("S1: a ticket is stored as new with its first message, and the owner gets one email that holds nothing of it", () =>
    scenario("S1 open", async (s) => {
      const begunAt = now() - 5_000;
      const answer = await s.open({
        begunAt,
        text: "  My import stopped halfway.\n",
        about: ABOUT,
        replyTo: "host@example.test",
      });
      expect(answer).toEqual({
        ok: true,
        id: expect.any(String),
        reference: expect.stringMatching(REFERENCE),
      });
      if (!answer.ok) return;
      const row = await s.ticket(answer.id);
      expect(row).toMatchObject({
        reference: answer.reference,
        product: "cire",
        sender: "host",
        profile_id: "usr_host",
        reply_to: "host@example.test",
        page: "guests/import",
        subject_kind: "wedding",
        subject_id: "wed_spring",
        subject_name: "Ana & Ben",
        reason: "plan_full",
        limit_kind: null,
        limit_day: null,
        status: "new",
        read_at: null,
        created_at: begunAt,
        waiting_since: row.last_message_at,
      });
      const messages = await s.messages(answer.id);
      expect(messages).toMatchObject([
        { author: "customer", body: "My import stopped halfway.", created_at: row.last_message_at },
      ]);
      expect(messages[0]?.id).not.toBe(answer.id);

      await s.rests();
      const outbox = await s.rows("outbox");
      expect(outbox).toMatchObject([
        {
          key: expect.stringMatching(/^owner_tickets:./),
          kind: "owner_tickets",
          message_id: null,
          state: "sent",
          tries: 1,
          unsure: 0,
        },
      ]);
      expect(s.email.sent).toHaveLength(1);
      expectOwnerEmail(s.email.sent[0], [
        "import stopped",
        "Ana",
        "host@example.test",
        answer.reference,
        answer.id,
        "usr_host",
        "wed_spring",
      ]);
    }));

  test("S1: the subject's kind comes from the sender, and each class stores its own product", () =>
    scenario("S1 senders", async (s) => {
      const subject = { id: "subject_1", name: "A name" };
      const about = { page: "help" };
      const answers = [
        await s.open({ sender: "vendor", about: { ...about, subject } }),
        await s.openSignedOut({ sender: "guest", about: { ...about, subject } }),
        await s.openSignedOut({ about }),
        await s.musubi.call("open", {
          sendKey: "key_account",
          profile: "usr_account",
          sender: "account",
          text: "My photo is gone.",
          about,
        }),
        await s.musubi.call("openSignedOut", {
          sendKey: "key_out",
          sender: "signed_out",
          text: "No email came.",
          about,
          replyTo: "out@example.test",
        }),
      ];
      expect(answers).toMatchObject(answers.map(() => OK));
      expect(
        (await s.rows("tickets")).map(({ product, sender, profile_id, reply_to, subject_kind }) => [
          product,
          sender,
          profile_id,
          reply_to,
          subject_kind,
        ]),
      ).toEqual([
        ["cire", "vendor", "usr_host", null, "listing"],
        ["cire", "guest", null, "someone@example.test", "wedding"],
        ["cire", "signed_out", null, "someone@example.test", null],
        ["musubi", "account", "usr_account", null, null],
        ["musubi", "signed_out", null, "out@example.test", null],
      ]);
    }));

  test("S1: tickets that arrive while the hour's email waits add none, and one after it has gone adds the next hour's, not due until then", () =>
    scenario("S1 the hour's email", async (s) => {
      s.email.next({ kind: "refused", code: "E_RATE_LIMIT_EXCEEDED" });
      await s.opened();
      await s.rests();
      expect(await ownerRows(s)).toMatchObject([{ state: "pending", tries: 1 }]);
      await s.opened();
      await s.rests();
      const waiting = await ownerRows(s);
      expect(waiting).toHaveLength(1);

      await s.execute("UPDATE outbox SET send_after = ?", now() - 1);
      await s.opened();
      await s.rests();
      expect(await ownerRows(s)).toMatchObject([{ key: waiting[0]?.key, state: "sent" }]);
      expect(toOwner(s.email.sent)).toHaveLength(1);

      const start = nextHour();
      await s.opened();
      await s.opened();
      await s.rests();
      const both = await ownerRows(s);
      expect(both).toMatchObject([
        { key: waiting[0]?.key, state: "sent" },
        {
          key: expect.stringMatching(/^owner_tickets:./),
          state: "pending",
          tries: 0,
          send_after: start,
        },
      ]);
      expect(both[1]?.key).not.toBe(both[0]?.key);
      expect(toOwner(s.email.sent)).toHaveLength(1);
    }));

  test("S1: a ticket that arrives while the hour's email is being sent is announced by the next hour's", () =>
    scenario("S1 during the hour's email", async (s) => {
      await s.opened();
      await s.rests();
      await s.execute("UPDATE outbox SET state = 'sending', claimed_at = ?", now());
      const [sending] = await ownerRows(s);
      expect(sending).toMatchObject({ state: "sending" });
      s.leaves(String(sending?.key));
      await s.opened();
      expect(await ownerRows(s)).toMatchObject([
        { key: sending?.key, state: "sending" },
        { state: "pending", send_after: nextHour() },
      ]);
      await s.execute("UPDATE outbox SET state = 'sent'");
    }));

  const hostTicket = (sendKey: string) => ({
    sendKey,
    profile: "usr_host",
    sender: "host" as const,
    text: "The page will not open.",
    about: { page: "guests" },
    begunAt: now(),
  });

  const states = async (s: Scenario) =>
    (await ownerRows(s)).map(({ key, state, send_after }) => [key, state, send_after]);

  test("S1: an email claimed as the hour turns uses up the hour it is named for, so a ticket later in that hour is announced by the next one's", () =>
    scenario("S1 a claim as the hour turns", async (s) => {
      const hour = nextHour();
      const here = await inProcess(s.support);
      const early = `owner_tickets:${hourName(hour)}`;
      let landed = false;
      const onThirdWrite = async () => {
        setSystemTime(hour + 5);
        await s.seed({ id: "ticket_early", createdAt: hour + 5 });
        await s.seedEmails({ key: early, kind: "owner_tickets", createdAt: hour + 5 });
        landed = true;
      };
      const onSecondWrite = () => Promise.resolve(here.beforeNextWrite(onThirdWrite));
      here.beforeNextWrite(() => Promise.resolve(here.beforeNextWrite(onSecondWrite)));
      setSystemTime(hour - 10);
      try {
        expect((await here.musubi("tidy")).answer).toEqual(OK);
        expect(landed, "the claim was not seen").toBe(true);
        expect(await states(s)).toEqual([[early, "sent", null]]);
        setSystemTime(hour + 5 * MINUTE);
        expect((await here.cire("open", hostTicket("key_later"))).answer).toMatchObject(OK);
      } finally {
        setSystemTime();
      }
      expect(await states(s)).toEqual([
        [early, "sent", null],
        [`owner_tickets:${hourName(hour + HOUR)}`, "pending", hour + HOUR],
      ]);
    }));

  test("S1: a ticket stamped before the hour and committed once the next hour's email has gone is announced by the one after", () =>
    scenario("S1 a ticket as the hour turns", async (s) => {
      const hour = nextHour();
      const here = await inProcess(s.support);
      here.beforeNextWrite(async () => {
        setSystemTime(hour + 20);
        expect((await here.cire("open", hostTicket("key_second"))).answer).toMatchObject(OK);
      });
      setSystemTime(hour - 10);
      try {
        expect((await here.cire("open", hostTicket("key_first"))).answer).toMatchObject(OK);
      } finally {
        setSystemTime();
      }
      expect(await s.rows("tickets")).toHaveLength(2);
      expect(await states(s)).toEqual([
        [`owner_tickets:${hourName(hour)}`, "sent", null],
        [`owner_tickets:${hourName(hour + HOUR)}`, "pending", hour + HOUR],
      ]);
    }));
});

describe("S1: opening again with the same key", () => {
  test("S1: a second send answers with the first ticket and adds nothing, whatever else it says", () =>
    scenario("S1 the same key", async (s) => {
      const first = await s.open({ sendKey: "key_one", text: "First words." });
      expect(first).toMatchObject({ ok: true, reference: expect.stringMatching(REFERENCE) });
      await s.rests();
      const before = await s.everything();
      expect(before.tickets).toHaveLength(1);
      const again = { sendKey: "key_one", text: "Other words.", about: { page: "seating" } };
      expect(await s.open(again)).toEqual(first);
      expect(await s.everything()).toEqual(before);

      const out = await s.openSignedOut({ sendKey: "key_out" });
      expect(out).toMatchObject({ ok: true, reference: expect.stringMatching(REFERENCE) });
      expect(await s.openSignedOut({ sendKey: "key_out", text: "Again." })).toEqual(out);
      expect(await s.rows("tickets")).toHaveLength(2);
      expect(await s.rows("messages")).toHaveLength(2);
    }));

  test("S1: a second send that would be refused as it now stands answers with the first ticket, and adds nothing", () =>
    scenario("S1 the same key, sent short", async (s) => {
      const first = await s.open({ sendKey: "key_one" });
      const out = await s.openSignedOut({ sendKey: "key_out" });
      expect([first, out]).toMatchObject([OK, OK]);
      await s.rests();
      const before = await s.everything();
      const farDay = { page: "guests", limit: { kind: "cire_mail", day: dayFromNow(-9) } } as const;
      for (const over of [{ text: " " }, { about: farDay }]) {
        expect(await s.open({ ...over, sendKey: "key_one" })).toEqual(first);
        expect(await s.openSignedOut({ ...over, sendKey: "key_out" })).toEqual(out);
        expect(await s.open({ ...over, sendKey: "key_one", profile: "usr_other" })).toEqual(
          BAD_REQUEST,
        );
        expect(await s.open({ ...over, sendKey: "key_new" })).toEqual(BAD_REQUEST);
      }
      expect(await s.everything()).toEqual(before);
    }));

  test("S1: a reference another ticket has is drawn again, and the ticket is stored", () =>
    scenario("S1 a reference drawn again", async (s) => {
      await s.seed({ id: "ticket_first" });
      const [held] = await s.rows("tickets");
      expect(held?.reference).toBe(referenceOf(1));
      const here = await inProcess(s.support);
      const draw = crypto.getRandomValues.bind(crypto);
      let drawn = 0;
      const drawing = spyOn(crypto, "getRandomValues").mockImplementation(
        <Numbers extends ArrayBufferView | null>(numbers: Numbers): Numbers => {
          if (!(numbers instanceof Uint32Array)) return draw(numbers);
          drawn += 1;
          if (drawn > 1) return draw(numbers);
          numbers.set([0, 0, 0, 0, 0, 1]);
          return numbers;
        },
      );
      try {
        const { answer } = await here.cire("open", {
          sendKey: "key_second",
          profile: "usr_host",
          sender: "host",
          text: "The page will not open.",
          about: { page: "guests" },
          begunAt: now(),
        });
        expect(answer).toMatchObject({ ok: true, reference: expect.stringMatching(REFERENCE) });
        expect(answer.ok && answer.reference).not.toBe(referenceOf(1));
        expect(drawn).toBe(2);
        expect(await s.rows("tickets")).toHaveLength(2);
        expect(await s.messages(answer.ok ? answer.id : "")).toHaveLength(1);
      } finally {
        drawing.mockRestore();
      }
    }));

  test("S1: a ticket the database refuses for any other reason is sent to it once", () =>
    scenario("S1 refused by the database", async (s) => {
      await s.execute(
        `CREATE TRIGGER broken BEFORE INSERT ON tickets
          BEGIN SELECT RAISE(ABORT, 'broken'); END`,
      );
      const here = await inProcess(s.support);
      const { answer, statements } = await here.cire("open", {
        sendKey: "key_one",
        profile: "usr_host",
        sender: "host",
        text: "The page will not open.",
        about: { page: "guests" },
        begunAt: now(),
      });
      expect(answer).toEqual(UNAVAILABLE);
      expect(
        statements.filter(({ sql }) => /^insert into tickets\b/i.test(sql.trim())),
      ).toHaveLength(1);
    }));

  test("S1: a ticket is counted once however often it is sent, and each refusal is counted", () =>
    scenario("S1 the count of tickets", async (s) => {
      const here = await inProcess(s.support);
      const gained = await counterGains("musubi.support.tickets");
      const input = {
        sendKey: "key_one",
        profile: "usr_host",
        sender: "host",
        text: "The page will not open.",
        about: { page: "guests" },
        begunAt: now(),
      } as const;
      const out = {
        sendKey: "key_out",
        sender: "signed_out",
        text: "I cannot sign in.",
        about: { page: "help" },
        replyTo: "someone@example.test",
      } as const;
      const sends = [
        await here.cire("open", input),
        await here.cire("open", input),
        await here.cire("openSignedOut", out),
        await here.cire("openSignedOut", out),
        await here.cire("open", { ...input, profile: "usr_other" }),
        await here.cire("open", { ...input, profile: "usr_other" }),
      ];
      expect(sends.map(({ answer }) => answer.ok)).toEqual([true, true, true, true, false, false]);
      const counts = await gained();
      const host = { product: "cire", sender: "host" };
      expect(counts).toHaveLength(3);
      expect(counts).toContainEqual({ attributes: { ...host, outcome: "ok" }, value: 1 });
      expect(counts).toContainEqual({
        attributes: { product: "cire", sender: "signed_out", outcome: "ok" },
        value: 1,
      });
      expect(counts).toContainEqual({ attributes: { ...host, outcome: "bad_request" }, value: 2 });
    }));

  test("S1: five sends of one key at once make one ticket, and all five get it", () =>
    scenario("S1 the same key at once", async (s) => {
      const answers = await Promise.all(
        Array.from({ length: 5 }, () => s.open({ sendKey: "key_one" })),
      );
      expect(answers[0]).toMatchObject({ ok: true, id: expect.any(String) });
      expect(answers).toEqual(answers.map(() => answers[0] ?? BAD_REQUEST));
      expect(await s.rows("tickets")).toHaveLength(1);
      expect(await s.rows("messages")).toHaveLength(1);
    }));

  test("S1: a key another profile used is refused, and the other product's keys are its own", () =>
    scenario("S1 another's key", async (s) => {
      const mine = await s.open({ sendKey: "key_one" });
      expect(mine).toMatchObject({ ok: true });
      expect(await s.openSignedOut({ sendKey: "key_out" })).toMatchObject({ ok: true });
      await s.rests();
      const before = await s.everything();
      expect(await s.open({ sendKey: "key_one", profile: "usr_other" })).toEqual(BAD_REQUEST);
      expect(await s.openSignedOut({ sendKey: "key_one" })).toEqual(BAD_REQUEST);
      expect(await s.open({ sendKey: "key_out" })).toEqual(BAD_REQUEST);
      expect(await s.everything()).toEqual(before);

      const theirs = await s.musubi.call("open", {
        sendKey: "key_one",
        profile: "usr_host",
        sender: "account",
        text: "Another product.",
        about: { page: "settings" },
      });
      expect(theirs).toMatchObject({ ok: true });
      expect(theirs).not.toEqual(mine);
      expect(await s.rows("tickets")).toHaveLength(3);
    }));
});

const writtenBefore = (count: number, createdAt: number, over: Partial<SeededTicket> = {}) => ({
  id: `ticket_of_${over.profile ?? "usr_host"}_${createdAt}`,
  createdAt,
  messages: Array.from({ length: count }, () => ({ createdAt })),
  ...over,
});

const AT_ONCE = Array.from({ length: 12 }, (_, place) => `key_at_once_${place}`);

// WARNING: send the twelve unrecorded; which one is taken is chance, and would change the results file.
const expectOne = (answers: readonly { readonly ok: boolean }[]) => {
  expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
  expect(answers.filter(({ ok }) => !ok)).toEqual(AT_ONCE.slice(1).map(() => TOO_MANY));
};

describe("S2: ten messages a day from one profile", () => {
  test("S2: the tenth message of the UTC day is taken and the eleventh is not, on a new ticket and on an old one, counted over both products", () =>
    scenario("S2 a profile's day", async (s) => {
      await s.seed(
        writtenBefore(12, dayStart() - 1),
        writtenBefore(10, dayStart(), { profile: "usr_other" }),
        writtenBefore(3, dayStart(), { sender: "account" }),
        {
          id: "ticket_today",
          createdAt: dayStart(),
          status: "answered",
          messages: [
            ...Array.from({ length: 5 }, () => ({ createdAt: dayStart() })),
            { author: "support" as const, createdAt: dayStart() },
            { author: "support" as const, createdAt: dayStart() },
          ],
        },
      );
      const again = { profile: "usr_host", ticket: "ticket_today" };
      const ninth = { ...again, sendKey: "key_ninth", text: "Nine." };
      expect(await s.cire.call("writeAgain", ninth)).toEqual(OK);
      const tenth = await s.open({ sendKey: "key_tenth" });
      expect(tenth).toMatchObject({ ok: true });
      await s.rests();
      await s.execute("UPDATE tickets SET status = 'answered' WHERE id = 'ticket_today'");
      const before = await s.everything();

      expect(await s.open()).toEqual(TOO_MANY);
      expect(
        await s.cire.call("writeAgain", { ...again, sendKey: "key_eleventh", text: "Eleven." }),
      ).toEqual(TOO_MANY);
      const theirs = {
        sendKey: "key_other_product",
        profile: "usr_host",
        sender: "account",
        text: "Eleven.",
        about: { page: "settings" },
      } as const;
      expect(await s.musubi.call("open", theirs)).toEqual(TOO_MANY);
      expect(await s.open({ sendKey: "key_tenth" })).toEqual(tenth);
      expect(await s.cire.call("writeAgain", ninth)).toEqual(OK);
      expect(await s.everything()).toEqual(before);
      expect(await s.openSignedOut()).toMatchObject({ ok: true });
      expect(await s.open({ profile: "usr_third" })).toMatchObject({ ok: true });
    }));

  test.each([["ticket"], ["message"]] as const)(
    "S2: of twelve sent at once with one left in the day, one %s is taken",
    (what) =>
      scenario(`S2 a profile's last ${what}`, async (s) => {
        await s.seed(writtenBefore(9, dayStart()));
        const [seeded] = await s.rows("tickets");
        const mine = { profile: "usr_host", text: "At once." };
        const answers = await Promise.all(
          AT_ONCE.map((sendKey) =>
            what === "ticket"
              ? s.support.cire.call("open", {
                  ...mine,
                  sendKey,
                  sender: "host",
                  about: { page: "guests" },
                  begunAt: now(),
                })
              : s.support.cire.call("writeAgain", { ...mine, sendKey, ticket: String(seeded?.id) }),
          ),
        );
        expectOne(answers);
        expect(await s.rows("messages")).toHaveLength(10);
        expect(await s.rows("tickets")).toHaveLength(what === "ticket" ? 2 : 1);
        await s.rests();
      }),
  );

  test("S2: messages of the hours before are counted by the UTC day, never by the last 24 hours", () =>
    scenario("S2 the day and not 24 hours", async (s) => {
      await s.seed(writtenBefore(10, dayStart() - HOUR / 2));
      expect(await s.open()).toMatchObject({ ok: true });
    }));
});

const signedOutLimit = async (s: Scenario) =>
  (await s.rows("limits")).filter(({ kind }) => kind === "signed_out_tickets");

describe("S2: two hundred signed-out tickets a day", () => {
  test("S2: the 200th is taken and the 201st is not, in both products, and the owner hears of it once, when the 200th arrives", () =>
    scenario("S2 the signed-out day", async (s) => {
      await s.seed(...signedOutAt(30, dayStart() - 1), ...signedOutAt(199, dayStart()));
      const last = await s.openSignedOut({ sendKey: "key_last", sender: "guest" });
      expect(last).toMatchObject({ ok: true });
      await s.rests();
      const raised = await signedOutLimit(s);
      expect(raised).toMatchObject([{ day: dayFromNow(0), cap: 200, cleared_at: null }]);
      const key = `owner_limit:signed_out_tickets:${dayFromNow(0)}:${raised[0]?.raised_at}`;
      expect(await s.emailRow(key)).toMatchObject({ kind: "owner_limit", state: "sent" });
      expect(await s.openSignedOut()).toEqual(TOO_MANY);

      const out = { sender: "signed_out", text: "Locked out.", about: { page: "help" } } as const;
      expect(
        await s.musubi.call("openSignedOut", {
          ...out,
          sendKey: "key_musubi",
          replyTo: "out@example.test",
        }),
      ).toEqual(TOO_MANY);
      expect(await s.openSignedOut({ sender: "guest" })).toEqual(TOO_MANY);
      await s.rests();
      expect(await signedOutLimit(s)).toEqual(raised);
      expect((await s.rows("outbox")).filter(({ kind }) => kind === "owner_limit")).toHaveLength(1);
      expect(await s.openSignedOut({ sendKey: "key_last", sender: "guest" })).toEqual(last);
      expect(await s.open()).toMatchObject({ ok: true });
      expect(await s.rows("tickets")).toHaveLength(231);
    }));

  test("S2: the 199th tells the owner nothing, and a 200th whose alert cannot be written is still taken", () =>
    scenario("S2 the last ticket with no alert", async (s) => {
      await s.seed(...signedOutAt(198, dayStart()));
      expect(await s.openSignedOut()).toMatchObject({ ok: true });
      await s.rests();
      expect(await s.rows("limits")).toEqual([]);
      await s.execute("ALTER TABLE limits RENAME TO limits_away");
      const last = await s.openSignedOut({ sendKey: "key_last" });
      await s.execute("ALTER TABLE limits_away RENAME TO limits");
      expect(last).toMatchObject({ ok: true });
      expect(await s.rows("tickets")).toHaveLength(200);
      expect(await s.rows("limits")).toEqual([]);
      const failed = "the full day's alert was not written";
      const logs = await s.until(
        () => Promise.resolve(s.support.logs()),
        (text) => text.includes(failed),
      );
      expect(logs.slice(logs.indexOf(failed))).toMatch(/\bmethod\W+openSignedOut\b/);
    }));

  test("S2: a repeat of a 200th whose alert was not written writes it once and emails the owner, and the ticket is counted once", () =>
    scenario("S2 a repeat writes the alert", async (s) => {
      await s.seed(...signedOutAt(199, dayStart()));
      const here = await inProcess(s.support);
      const gained = await counterGains("musubi.support.tickets");
      const send = async () =>
        (
          await here.cire("openSignedOut", {
            sendKey: "key_last",
            sender: "signed_out",
            text: "I cannot sign in.",
            about: { page: "help" },
            replyTo: "someone@example.test",
          })
        ).answer;
      await s.execute("ALTER TABLE limits RENAME TO limits_away");
      const first = await send();
      await s.execute("ALTER TABLE limits_away RENAME TO limits");
      expect(first).toMatchObject({ ok: true });
      expect(await s.rows("limits")).toEqual([]);

      expect(await send()).toEqual(first);
      const raised = await signedOutLimit(s);
      expect(raised).toMatchObject([{ day: dayFromNow(0), cap: 200, cleared_at: null }]);
      const alerts = async () =>
        (await s.rows("outbox"))
          .filter(({ kind }) => kind === "owner_limit")
          .map(({ key, state }) => [key, state]);
      const sent = [
        [`owner_limit:signed_out_tickets:${dayFromNow(0)}:${raised[0]?.raised_at}`, "sent"],
      ];
      expect(await alerts()).toEqual(sent);

      expect(await send()).toEqual(first);
      expect(await signedOutLimit(s)).toEqual(raised);
      expect(await alerts()).toEqual(sent);
      expect(await s.rows("tickets")).toHaveLength(200);
      expect(await gained()).toEqual([
        { attributes: { product: "cire", sender: "signed_out", outcome: "ok" }, value: 1 },
      ]);
    }));

  test("S2: of twelve signed-out tickets sent at once with one left in the day, one is taken", () =>
    scenario("S2 the last signed-out ticket", async (s) => {
      await s.seed(...signedOutAt(199, dayStart()));
      const answers = await Promise.all(
        AT_ONCE.map((sendKey) =>
          s.support.cire.call("openSignedOut", {
            sendKey,
            sender: "signed_out",
            text: "At once.",
            about: { page: "help" },
            replyTo: "someone@example.test",
          }),
        ),
      );
      expectOne(answers);
      expect(await s.rows("tickets")).toHaveLength(200);
      await s.rests();
      expect(await signedOutLimit(s)).toHaveLength(1);
      expect((await s.rows("outbox")).filter(({ kind }) => kind === "owner_limit")).toHaveLength(1);
    }));

  test("S2: once the owner has cleared the alert and deleted a ticket, the form opens, and the owner hears again when it shuts", () =>
    scenario("S2 the form reopened", async (s) => {
      await s.seed(...signedOutAt(200, dayStart()));
      expect(await s.openSignedOut()).toEqual(TOO_MANY);
      await s.rests();
      const [first] = await signedOutLimit(s);
      const { limit, clearLimit, ticket, deleteTicket } = ROUTES;
      const day = dayFromNow(0);
      const page = await s.owner.open(limit("signed_out_tickets", day));
      expect((await s.owner.press(page, clearLimit("signed_out_tickets", day))).status).toBe(303);
      const target = `ticket_${dayStart()}_0`;
      await s.owner.open(ticket(target));
      const asks = await s.owner.open(deleteTicket(target));
      expect((await s.owner.press(asks, deleteTicket(target))).status).toBe(303);
      expect(await signedOutLimit(s)).toMatchObject([{ cleared_at: expect.any(Number) }]);

      const filling = { sendKey: "key_filling" };
      const filled = await s.openSignedOut(filling);
      expect(filled).toMatchObject({ ok: true });
      await s.rests();
      const again = await signedOutLimit(s);
      expect(again).toMatchObject([{ day, cap: 200, cleared_at: null }]);
      expect(await s.openSignedOut()).toEqual(TOO_MANY);
      await s.rests();
      expect(await signedOutLimit(s)).toEqual(again);
      expect(Number(again[0]?.raised_at)).toBeGreaterThan(Number(first?.raised_at));
      expect(
        (await s.rows("outbox"))
          .filter(({ kind }) => kind === "owner_limit")
          .map(({ key, state }) => [key, state]),
      ).toEqual(
        [first, again[0]].map((row) => [
          `owner_limit:signed_out_tickets:${day}:${row?.raised_at}`,
          "sent",
        ]),
      );

      const second = await s.owner.open(limit("signed_out_tickets", day));
      expect((await s.owner.press(second, clearLimit("signed_out_tickets", day))).status).toBe(303);
      const cleared = await s.everything();
      expect(await s.openSignedOut(filling)).toEqual(filled);
      await s.rests();
      expect(await s.everything()).toEqual(cleared);
    }));

  test("S2: a page drawn before another ticket filled the day again cannot clear the alert, and the owner gets no second email", () =>
    scenario("S2 the day filled again", async (s) => {
      await s.seed(...signedOutAt(200, dayStart()));
      expect(await s.openSignedOut()).toEqual(TOO_MANY);
      await s.rests();
      const { limit, clearLimit, ticket, deleteTicket } = ROUTES;
      const day = dayFromNow(0);
      const [first] = await signedOutLimit(s);
      const page = await s.owner.open(limit("signed_out_tickets", day));
      const target = `ticket_${dayStart()}_0`;
      await s.owner.open(ticket(target));
      const asks = await s.owner.open(deleteTicket(target));
      expect((await s.owner.press(asks, deleteTicket(target))).status).toBe(303);

      expect(await s.openSignedOut()).toMatchObject({ ok: true });
      await s.rests();
      const again = await signedOutLimit(s);
      expect(again).toMatchObject([{ day, cap: 200, cleared_at: null }]);
      expect(Number(again[0]?.raised_at)).toBeGreaterThan(Number(first?.raised_at));
      const press = async (drawn: typeof page) =>
        (await s.owner.press(drawn, clearLimit("signed_out_tickets", day))).status;
      expect(await press(page)).toBe(409);
      expect(await signedOutLimit(s)).toEqual(again);
      expect((await s.rows("outbox")).filter(({ kind }) => kind === "owner_limit")).toHaveLength(1);

      expect(await press(await s.owner.open(limit("signed_out_tickets", day)))).toBe(303);
      expect(await signedOutLimit(s)).toMatchObject([{ cleared_at: expect.any(Number) }]);
    }));
});

describe("S19: each class takes its own senders", () => {
  test("S19: a sender that is the other class's, or the other call's, is refused and stores nothing", () =>
    scenario("S19", async (s) => {
      const signedIn = (sender: string) => ({
        sendKey: `key_in_${sender}`,
        profile: "usr_host",
        sender,
        text: "Hello.",
        about: { page: "help" },
        begunAt: now(),
      });
      const signedOut = (sender: string) => ({
        sendKey: `key_out_${sender}`,
        sender,
        text: "Hello.",
        about: { page: "help" },
        replyTo: "someone@example.test",
      });
      const SENDERS = ["host", "vendor", "account", "guest", "signed_out"];
      const taken: string[] = [];
      const answers: [string, unknown][] = [];
      for (const of of ["cire", "musubi"] as const) {
        for (const sender of SENDERS) {
          for (const [method, input] of [
            ["open", signedIn(sender)],
            ["openSignedOut", signedOut(sender)],
          ] as const) {
            const name = `${of}.${method} ${sender}`;
            const outcome = await s.support[of].attempt(method, input);
            await s.rests();
            const answer = "answer" in outcome ? outcome.answer : outcome;
            if ((answer as { readonly ok?: unknown }).ok === true) taken.push(name);
            else answers.push([name, answer]);
          }
        }
      }
      expect(taken).toEqual([
        "cire.open host",
        "cire.open vendor",
        "cire.openSignedOut guest",
        "cire.openSignedOut signed_out",
        "musubi.open account",
        "musubi.openSignedOut signed_out",
      ]);
      expect(answers).toEqual(answers.map(([name]) => [name, BAD_REQUEST]));
      expect(
        (await s.rows("tickets")).map(({ product, sender }) => `${product} ${sender}`),
      ).toEqual([
        "cire host",
        "cire vendor",
        "cire guest",
        "cire signed_out",
        "musubi account",
        "musubi signed_out",
      ]);
    }));
});

describe("S21: the two senders", () => {
  test("S21: every email's From is one of the two senders, and an answer's is its own product's", () =>
    scenario("S21", async (s) => {
      expect(await s.openSignedOut({ replyTo: "cire@example.test" })).toMatchObject({ ok: true });
      await s.rests();
      expect(
        await s.musubi.call("openSignedOut", {
          sendKey: "key_musubi",
          sender: "signed_out",
          text: "No email came.",
          about: { page: "help" },
          replyTo: "musubi@example.test",
        }),
      ).toMatchObject({ ok: true });
      expect(
        await s.cire.call("raiseLimit", { kind: "cire_mail", day: dayFromNow(0), cap: 100 }),
      ).toEqual(OK);
      await s.rests();
      for (const { id } of await s.rows("tickets")) {
        const page = await s.owner.open(ROUTES.ticket(String(id)));
        const to = ROUTES.answerTicket(String(id));
        expect((await s.owner.press(page, to, { [TEXT_FIELD]: "It works again." })).status).toBe(
          303,
        );
      }
      await s.rests();
      const senders = new Set<string>([DEFAULTS.SUPPORT_FROM_CIRE, DEFAULTS.SUPPORT_FROM_MUSUBI]);
      expect(s.email.wrongSenders).toEqual([]);
      expect(s.email.sent.filter(({ from }) => !senders.has(addressOf(from)))).toEqual([]);
      const fromOf = (address: string) =>
        s.email.sent
          .filter((email) => recipientsOf(email).includes(address))
          .map(({ from }) => from);
      expect(fromOf("cire@example.test")).toEqual([
        { name: "Cire support", email: DEFAULTS.SUPPORT_FROM_CIRE },
      ]);
      expect(fromOf("musubi@example.test")).toEqual([
        { name: "Musubi support", email: DEFAULTS.SUPPORT_FROM_MUSUBI },
      ]);
      expect(toOwner(s.email.sent)).toHaveLength(2);
      expect(s.support.strayFetches).toEqual([]);
    }));
});
