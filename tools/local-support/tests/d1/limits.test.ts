import { describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { OPERATOR } from "../../src/access";
import { recipientsOf } from "../../src/email";
import { expectOwnerEmail, toOwner } from "./support/emails";
import { inProcess } from "./support/in-process";
import {
  entriesTo,
  hasFormTo,
  linksOf,
  ROUTES,
  TEXT_FIELD,
  ticketsOn,
  typedIn,
  wordsBeside,
  wordsOf,
} from "./support/inbox";
import { BAD_REQUEST, OK, scenario, type Scenario } from "./support/scenario";
import { messageOf, type SeededTicket, signedOutAt } from "./support/seeds";
import { codeOf, dayFromNow, dayStart, HOUR, MINUTE, now } from "./support/time";

setDefaultTimeout(240_000);

const ANSWER = "The emails go out again from midnight UTC.";
const { answerLimit, clearLimit, limit, ticket } = ROUTES;

const groupOf = (count: number, over: Partial<SeededTicket> = {}): readonly SeededTicket[] =>
  Array.from({ length: count }, (_, place) => ({
    id: `ticket_${place}`,
    profile: `usr_${place}`,
    limitDay: dayFromNow(0),
    createdAt: now() - HOUR + place * MINUTE,
    ...over,
  }));

const statuses = async (s: Scenario) =>
  Object.fromEntries((await s.rows("tickets")).map(({ id, status }) => [id, status]));

const answersOn = async (s: Scenario, id: string) =>
  (await s.messages(id)).filter(({ author }) => author === "support").map(({ body }) => body);

const emailsAbout = async (s: Scenario) =>
  (await s.rows("outbox")).filter(({ kind }) => kind === "owner_limit");

const MAIL = "cire_mail";

describe("S5: answering a group", () => {
  test("S5: the tickets that cite one day's limit are one row, and one answer reaches each of them and is kept on the limit", () =>
    scenario("S5 answer all", async (s) => {
      const day = dayFromNow(0);
      expect(await s.cire.call("raiseLimit", { kind: MAIL, day, cap: 100 })).toEqual(OK);
      for (const place of [0, 1, 2, 3, 4, 5]) {
        await s.opened({
          profile: `usr_${place}`,
          about: { page: "guests", limit: { kind: MAIL, day } },
          ...(place % 2 === 0 ? { replyTo: `host_${place}@example.test` } : {}),
        });
      }
      await s.seed({ id: "ticket_plain" }, { id: "ticket_yesterday", limitDay: dayFromNow(-1) });
      await s.rests();
      const cited = (await s.rows("tickets"))
        .filter(({ limit_day }) => limit_day === day)
        .map(({ id }) => String(id));
      expect(cited).toHaveLength(6);

      const list = await s.owner.open(ROUTES.waiting);
      expect(linksOf(list)).toContain(limit(MAIL, day));
      expect(linksOf(list)).toContain(limit(MAIL, dayFromNow(-1)));
      expect(ticketsOn(list)).toEqual(["ticket_plain"]);
      expect(wordsBeside(list, limit(MAIL, day)).filter((row) => /\b6\b/.test(row))).not.toEqual(
        [],
      );

      const page = await s.owner.open(limit(MAIL, day));
      expect(wordsOf(page)).toContain("Answer about the limit, never about one guest or address.");
      expect(wordsOf(page), "how long the owner's session lasts").toContain("24 hours");
      const carried = JSON.stringify(entriesTo(page, answerLimit(MAIL, day)));
      const newest = (await s.rows("messages"))
        .filter(({ ticket_id }) => cited.includes(String(ticket_id)))
        .map(({ id }) => String(id));
      expect([...cited, ...newest].filter((id) => !carried.includes(id))).toEqual([]);
      const pressed = await s.owner.press(page, answerLimit(MAIL, day), { [TEXT_FIELD]: ANSWER });
      expect(pressed.status).toBe(303);
      await s.owner.open(pressed.location ?? "");

      expect(await statuses(s)).toEqual({
        ...Object.fromEntries(cited.map((id) => [id, "answered"])),
        ticket_plain: "new",
        ticket_yesterday: "new",
      });
      for (const id of cited) expect([id, await answersOn(s, id)]).toEqual([id, [ANSWER]]);
      expect(await s.rows("limits")).toMatchObject([{ kind: MAIL, day, last_answer: ANSWER }]);
      await s.rests();
      const emailed = s.email.sent.flatMap(recipientsOf).filter((to) => to !== OPERATOR);
      expect(emailed.toSorted()).toEqual([
        "host_0@example.test",
        "host_2@example.test",
        "host_4@example.test",
      ]);
      expect((await s.rows("outbox")).filter(({ kind }) => kind === "answer")).toHaveLength(3);
    }));

  test("S5: the same form sent twice, at once or later, adds nothing the second time", () =>
    scenario("S5 a second click", async (s) => {
      const day = dayFromNow(0);
      await s.seedLimits({ kind: MAIL, day });
      await s.seed(...groupOf(3, { replyTo: "host@example.test" }));
      const page = await s.owner.open(limit(MAIL, day));
      const to = answerLimit(MAIL, day);
      const press = () => s.owner.press(page, to, { [TEXT_FIELD]: ANSWER });
      const clicks = await Promise.all([press(), press()]);
      expect(clicks.map(({ status }) => status)).toEqual([303, 303]);
      await s.rests();
      expect(s.email.sent).toHaveLength(3);
      const before = await s.everything();
      expect(before.messages).toHaveLength(6);
      expect((await press()).status).toBe(303);
      expect(await s.everything()).toEqual(before);

      const again = { profile: "usr_0", ticket: "ticket_0", sendKey: "key_more", text: "Still?" };
      expect(await s.cire.call("writeAgain", again)).toEqual(OK);
      expect((await press()).status).toBe(303);
      expect(await statuses(s)).toMatchObject({ ticket_0: "new", ticket_1: "answered" });
      expect(await answersOn(s, "ticket_0")).toEqual([ANSWER]);
    }));

  test("S5: a ticket with a later message than the form names, one answered meanwhile, one closed meanwhile with no later message and one that joined later are skipped, and the next page starts from the last answer", () =>
    scenario("S5 what the owner has not seen", async (s) => {
      const day = dayFromNow(0);
      await s.seedLimits({ kind: MAIL, day });
      await s.seed(...groupOf(5));
      await s.seedMessage("ticket_3", {
        id: "message_in_time",
        createdAt: now() - 3 * HOUR,
        body: "And another thing.",
      });
      const page = await s.owner.open(limit(MAIL, day));
      await s.seedMessage("ticket_1", {
        id: "message_late",
        createdAt: now() - 2 * HOUR,
        body: "It is about my cousin now.",
      });
      const own = await s.owner.open(ticket("ticket_2"));
      await s.owner.press(own, ROUTES.answerTicket("ticket_2"), { [TEXT_FIELD]: "Just for you." });
      const theirs = { profile: "usr_4", ticket: "ticket_4" };
      expect(await s.cire.call("close", theirs)).toEqual(OK);
      await s.seed({ id: "ticket_joined", limitDay: day });

      const to = answerLimit(MAIL, day);
      expect((await s.owner.press(page, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
      expect(await statuses(s)).toEqual({
        ticket_0: "answered",
        ticket_1: "new",
        ticket_2: "answered",
        ticket_3: "answered",
        ticket_4: "closed",
        ticket_joined: "new",
      });
      expect(await answersOn(s, "ticket_1")).toEqual([]);
      expect(await answersOn(s, "ticket_2")).toEqual(["Just for you."]);
      expect(await answersOn(s, "ticket_3")).toEqual([ANSWER]);
      expect(await answersOn(s, "ticket_4")).toEqual([]);

      const next = await s.owner.open(limit(MAIL, day));
      expect(typedIn(next, to, TEXT_FIELD)).toBe(ANSWER);
      expect(wordsOf(next)).toContain("It is about my cousin now.");
      expect((await s.owner.press(next, to)).status).toBe(303);
      expect(await statuses(s)).toMatchObject({ ticket_1: "answered", ticket_joined: "answered" });
      expect(await answersOn(s, "ticket_0")).toEqual([ANSWER]);
    }));

  test("S5: a form with nothing left to answer is stale, alert or none, and keeps what was typed even when no ticket waits", () =>
    scenario("S5 all of it stale", async (s) => {
      const day = dayFromNow(0);
      await s.seedLimits({ kind: MAIL, day });
      await s.seed(...groupOf(2, { replyTo: "host@example.test" }));
      const to = answerLimit(MAIL, day);
      const drawn = await s.owner.open(limit(MAIL, day));
      for (const id of ["ticket_0", "ticket_1"]) {
        await s.seedMessage(id, {
          id: `${id}_late`,
          createdAt: now(),
          body: "It is about my cousin now.",
        });
      }
      const before = await s.everything();
      const stale = await s.owner.press(drawn, to, { [TEXT_FIELD]: ANSWER });
      expect(stale.status).toBe(409);
      expect(await s.everything()).toEqual(before);
      expect(typedIn(stale, to, TEXT_FIELD)).toBe(ANSWER);
      expect(wordsOf(stale)).toContain("It is about my cousin now.");

      const other = { [TEXT_FIELD]: "Just for you." };
      for (const id of ["ticket_0", "ticket_1"]) {
        const own = await s.owner.open(ticket(id));
        expect((await s.owner.press(own, ROUTES.answerTicket(id), other)).status).toBe(303);
      }
      await s.rests();
      await s.execute("DELETE FROM limits");
      const answered = await s.everything();
      const none = await s.owner.press(stale, to);
      expect(none.status).toBe(409);
      expect(await s.everything()).toEqual(answered);
      expect(hasFormTo(none, to)).toBe(false);
      expect(wordsOf(none)).toContain(ANSWER);
    }));

  test("S5: with no alert to keep the answer on, a form that reaches some of its tickets says how many, keeps what was typed, and says so again when sent twice", () =>
    scenario("S5 part of it stale, no alert", async (s) => {
      const day = dayFromNow(0);
      await s.seed(...groupOf(3, { replyTo: "host@example.test" }));
      const to = answerLimit(MAIL, day);
      const drawn = await s.owner.open(limit(MAIL, day));
      await s.seedMessage("ticket_1", {
        id: "message_late",
        createdAt: now(),
        body: "It is about my cousin now.",
      });
      const press = () => s.owner.press(drawn, to, { [TEXT_FIELD]: ANSWER });
      const part = await press();
      expect(part.status).toBe(409);
      expect(wordsOf(part)).toMatch(/\b2 of 3\b/);
      expect(typedIn(part, to, TEXT_FIELD)).toBe(ANSWER);
      expect(ticketsOn(part)).toEqual(["ticket_1"]);
      expect(await statuses(s)).toEqual({
        ticket_0: "answered",
        ticket_1: "new",
        ticket_2: "answered",
      });
      await s.rests();
      expect(s.email.sent).toHaveLength(2);

      const before = await s.everything();
      const twice = await press();
      expect([twice.status, typedIn(twice, to, TEXT_FIELD)]).toEqual([409, ANSWER]);
      expect(await s.everything()).toEqual(before);

      expect((await s.owner.press(part, to)).status).toBe(303);
      expect(await answersOn(s, "ticket_1")).toEqual([ANSWER]);
      expect(await answersOn(s, "ticket_0")).toEqual([ANSWER]);
    }));

  test("S5: a form that reached every ticket it names is no stale one when it is sent again, with no alert either", () =>
    scenario("S5 a second click, no alert", async (s) => {
      const day = dayFromNow(0);
      await s.seed(...groupOf(2));
      const page = await s.owner.open(limit(MAIL, day));
      const press = () => s.owner.press(page, answerLimit(MAIL, day), { [TEXT_FIELD]: ANSWER });
      const clicks = await Promise.all([press(), press()]);
      expect(clicks.map(({ status }) => status)).toEqual([303, 303]);
      const again = { profile: "usr_0", ticket: "ticket_0", sendKey: "key_more", text: "Still?" };
      expect(await s.cire.call("writeAgain", again)).toEqual(OK);
      const before = await s.everything();
      expect((await press()).status).toBe(303);
      expect(await s.everything()).toEqual(before);
    }));

  test("S5: a group of 41 with no alert is answered 40 at a time", () =>
    scenario("S5 in turns", async (s) => {
      const day = dayFromNow(-1);
      await s.seed(...groupOf(41, { limitDay: day }));
      const to = answerLimit(MAIL, day);
      const page = await s.owner.open(limit(MAIL, day));
      const carried = JSON.stringify(entriesTo(page, to));
      const named = (await s.rows("tickets")).filter(({ id }) =>
        carried.includes(messageOf(String(id))),
      );
      expect(named).toHaveLength(40);
      expect((await s.owner.press(page, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
      const waiting = async () =>
        (await s.rows("tickets")).filter(({ status }) => status === "new").length;
      expect(await waiting()).toBe(1);
      expect(await s.rows("limits")).toEqual([]);
      const next = await s.owner.open(limit(MAIL, day));
      expect((await s.owner.press(next, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
      expect(await waiting()).toBe(0);
      expect(await s.rows("messages")).toHaveLength(82);
    }));
});

const WORDS = {
  cire_mail: "Cire's emails for the day are used up. Buy Resend Pro, then raise the cap.",
  cire_free_ai: "Free weddings used today's shared AI. Raise the daily amount if you want more.",
  signed_out_tickets:
    "200 signed-out tickets arrived today. The form is closed until 00:00 UTC, or until you delete some.",
} as const;

describe("S6: a limit that was reached", () => {
  test("S6: raising it tells the owner once, the same or a lower cap changes nothing, and a higher one tells them again", () =>
    scenario("S6 raise", async (s) => {
      const day = dayFromNow(0);
      const raise = (cap: number) => s.cire.call("raiseLimit", { kind: MAIL, day, cap });
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: null });
      expect(await Promise.all([raise(100), raise(100), raise(100)])).toEqual([OK, OK, OK]);
      await s.rests();
      const [first] = await s.rows("limits");
      expect(first).toMatchObject({ kind: MAIL, day, cap: 100, cleared_at: null });
      const keyOf = (raisedAt: unknown) => `owner_limit:${MAIL}:${day}:${String(raisedAt)}`;
      expect(await emailsAbout(s)).toMatchObject([
        { key: keyOf(first?.raised_at), state: "sent", tries: 1 },
      ]);
      expect(s.email.sent.map(recipientsOf)).toEqual([[OPERATOR]]);
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: codeOf(day) });
      expect(await s.cire.call("limit", { day: dayFromNow(-1) })).toEqual({ ok: true, code: null });

      const before = await s.everything();
      expect([await raise(100), await raise(60)]).toEqual([OK, OK]);
      expect(await s.everything()).toEqual(before);

      expect(await raise(500)).toEqual(OK);
      await s.rests();
      const [second] = await s.rows("limits");
      expect(second).toMatchObject({ cap: 500, cleared_at: null });
      expect(second?.raised_at).not.toBe(first?.raised_at);
      expect((await emailsAbout(s)).map(({ key }) => key)).toEqual([
        keyOf(first?.raised_at),
        keyOf(second?.raised_at),
      ]);
      expect(s.email.sent).toHaveLength(2);
    }));

  test("S6: the owner's email about a limit names the tier, links to the inbox and holds nothing of a ticket that cites it", () =>
    scenario("S6 the owner's email", async (s) => {
      const day = dayFromNow(0);
      const raise = (cap: number) => s.cire.call("raiseLimit", { kind: MAIL, day, cap });
      expect(await raise(100)).toEqual(OK);
      const id = await s.opened({
        text: "The lilac tent never got its email.",
        replyTo: "host@example.test",
        about: {
          page: "guests",
          subject: { id: "wed_spring", name: "Ana & Ben" },
          limit: { kind: MAIL, day },
        },
      });
      expect(await raise(500)).toEqual(OK);
      await s.rests();
      expect((await emailsAbout(s)).map(({ state }) => state)).toEqual(["sent", "sent"]);
      const emails = toOwner(s.email.sent);
      expect(emails).toHaveLength(3);
      const { reference } = await s.ticket(id);
      const hidden = ["lilac tent", "Ana", "host@example.test", "usr_host", "wed_spring"];
      for (const email of emails) expectOwnerEmail(email, [...hidden, id, String(reference)]);
    }));

  test("S6: a cleared limit stays cleared through a retry, keeps its tickets, and comes back with a higher cap, which a page drawn before cannot clear", () =>
    scenario("S6 clear", async (s) => {
      const day = dayFromNow(0);
      const raise = (cap: number) => s.cire.call("raiseLimit", { kind: MAIL, day, cap });
      expect(await raise(100)).toEqual(OK);
      await s.seed(...groupOf(2));
      await s.rests();
      const page = await s.owner.open(limit(MAIL, day));
      const clear = () => s.owner.press(page, clearLimit(MAIL, day));
      const cleared = await clear();
      expect(cleared.status).toBe(303);
      await s.owner.open(cleared.location ?? "");
      const [row] = await s.rows("limits");
      expect(row).toMatchObject({ cap: 100, cleared_at: expect.any(Number) });
      expect(await statuses(s)).toEqual({ ticket_0: "new", ticket_1: "new" });
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: null });
      expect(wordsOf(await s.owner.open(ROUTES.waiting))).not.toContain(WORDS.cire_mail);

      await s.execute("UPDATE limits SET cleared_at = cleared_at - 5");
      const before = await s.everything();
      expect((await clear()).status).toBe(303);
      expect(await raise(100)).toEqual(OK);
      expect(await s.everything()).toEqual(before);

      expect(await raise(500)).toEqual(OK);
      await s.rests();
      expect(await s.rows("limits")).toMatchObject([{ cap: 500, cleared_at: null }]);
      expect(await emailsAbout(s)).toHaveLength(2);
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: codeOf(day) });

      const raised = await s.everything();
      const stale = await clear();
      expect(stale.status).toBe(409);
      expect(await s.everything()).toEqual(raised);
      expect(hasFormTo(stale, clearLimit(MAIL, day))).toBe(true);
      const fresh = await s.owner.open(limit(MAIL, day));
      expect((await s.owner.press(fresh, clearLimit(MAIL, day))).status).toBe(303);
      expect(await s.rows("limits")).toMatchObject([{ cleared_at: expect.any(Number) }]);
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: null });
    }));

  test("S6: an alert says how many tickets cite it beside those that wait, in the list and on its page, before they are answered and after", () =>
    scenario("S6 how many cite it", async (s) => {
      const day = dayFromNow(0);
      await s.seedLimits(
        { kind: MAIL, day },
        { kind: MAIL, day: dayFromNow(-1) },
        { kind: "cire_free_ai", day },
      );
      await s.seed(
        ...groupOf(3),
        { id: "ticket_closed", limitDay: day, status: "closed" },
        { id: "ticket_yesterday", limitDay: dayFromNow(-1) },
        { id: "ticket_plain" },
      );
      const said = async () => {
        const list = await s.owner.open(ROUTES.waiting);
        const alerts = [...list.document.querySelectorAll(".alert .meta")].map(
          ({ textContent }) => textContent,
        );
        return [alerts, wordsOf(await s.owner.open(limit(MAIL, day)))] as const;
      };
      const [before, page] = await said();
      expect(before).toEqual([
        "No ticket waiting",
        "3 tickets waiting, of 4 that cite it",
        "1 ticket waiting, of 1 that cites it",
      ]);
      expect(page).toContain("3 waiting, of 4 that cite it.");

      const to = answerLimit(MAIL, day);
      const form = await s.owner.open(limit(MAIL, day));
      expect((await s.owner.press(form, to, { [TEXT_FIELD]: ANSWER })).status).toBe(303);
      const [after, answered] = await said();
      expect(after[1]).toBe("No ticket waiting, of 4 that cite it");
      expect(answered).toContain("No ticket that cites this limit is waiting. 4 tickets cite it.");
    }));

  test("S6: two caps raised in one millisecond are two alerts with an email each, and a page drawn between them cannot clear the second", () =>
    scenario("S6 two caps at one moment", async (s) => {
      const day = dayFromNow(0);
      const here = await inProcess(s.support);
      const raise = async (cap: number) =>
        (await here.cire("raiseLimit", { kind: MAIL, day, cap })).answer;
      setSystemTime(now());
      try {
        expect(await raise(100)).toEqual(OK);
        const [first] = await s.rows("limits");
        const page = await here.owner.open(limit(MAIL, day));
        expect(await raise(500)).toEqual(OK);
        const [second] = await s.rows("limits");
        expect(second).toMatchObject({ cap: 500, raised_at: Number(first?.raised_at) + 1 });
        const stale = await here.owner.press(page, clearLimit(MAIL, day));
        expect(stale.status).toBe(409);
        expect(await s.rows("limits")).toEqual([second ?? {}]);
        expect((await emailsAbout(s)).map(({ key, state }) => [key, state])).toEqual(
          [first, second].map((row) => [`owner_limit:${MAIL}:${day}:${row?.raised_at}`, "sent"]),
        );
      } finally {
        setSystemTime();
      }
    }));

  test("S6: each alert says what was reached and what to do, first on the page, and only Cire's emails have a code", () =>
    scenario("S6 the alerts", async (s) => {
      const day = dayFromNow(0);
      expect(
        await s.cire.call("raiseLimit", { kind: "cire_free_ai", day, cap: 1_000_000 }),
      ).toEqual(OK);
      expect(await s.cire.call("limit", { day })).toEqual({ ok: true, code: null });
      await s.seedLimits(
        { kind: "cire_mail", day },
        { kind: "signed_out_tickets", day, cap: 200 },
        { kind: "cire_mail", day: dayFromNow(-1), clearedAt: now() },
      );
      await s.seed({ id: "ticket_plain", messages: [{ body: "Where is the seating plan?" }] });
      const list = await s.owner.open(ROUTES.waiting);
      const words = wordsOf(list);
      for (const [kind, said] of Object.entries(WORDS)) {
        expect([kind, words.includes(said)]).toEqual([kind, true]);
        expect(linksOf(list)).toContain(limit(kind, day));
        expect(wordsOf(await s.owner.open(limit(kind, day)))).toContain(said);
      }
      const links = linksOf(list);
      const lastAlert = Math.max(
        ...Object.keys(WORDS).map((kind) => links.indexOf(limit(kind, day))),
      );
      expect(links.indexOf(ticket("ticket_plain"))).toBeGreaterThan(lastAlert);
      expect(links).not.toContain(limit("cire_mail", dayFromNow(-1)));
    }));

  test("S6: a day is taken from 2 days before today to 1 day after it, for an alert and for a ticket that cites one", () =>
    scenario("S6 the days", async (s) => {
      const near = [-2, -1, 0, 1];
      const far = [-3, 2];
      const raise = (days: number) =>
        s.cire.call("raiseLimit", { kind: MAIL, day: dayFromNow(days), cap: 100 });
      const cite = (days: number) =>
        s.open({ about: { page: "guests", limit: { kind: MAIL, day: dayFromNow(days) } } });
      for (const days of near) {
        expect([days, await raise(days)]).toEqual([days, OK]);
        expect([days, await cite(days)]).toMatchObject([days, OK]);
      }
      for (const days of far) {
        expect([days, await raise(days)]).toEqual([days, BAD_REQUEST]);
        expect([days, await cite(days)]).toEqual([days, BAD_REQUEST]);
      }
      const days = near.map(dayFromNow);
      expect((await s.rows("limits")).map(({ day }) => day)).toEqual(days);
      expect((await s.rows("tickets")).map(({ limit_day }) => limit_day)).toEqual(days);
    }));
});

describe("S6: whether the day takes another signed-out ticket", () => {
  test("S6: both products say the day is full at its 200th guest or signed-out ticket, and that it has room again once the owner deletes one", () =>
    scenario("S6 the full day", async (s) => {
      const says = async () => [await s.cire.call("status"), await s.musubi.call("status")];
      const bothSay = (signedOutFull: boolean) =>
        Array.from({ length: 2 }, () => ({ ok: true as const, signedOutFull }));
      const today = dayStart();
      await s.seed(...signedOutAt(200, today - 1), ...signedOutAt(199, today), {
        id: "ticket_host",
        createdAt: today,
      });
      expect(await says()).toEqual(bothSay(false));

      const last = { id: "ticket_last", sender: "signed_out", createdAt: today } as const;
      await s.seed(last);
      expect(await says()).toEqual(bothSay(true));

      const asks = await s.owner.open(ROUTES.deleteTicket(last.id));
      expect((await s.owner.press(asks, ROUTES.deleteTicket(last.id))).status).toBe(303);
      expect(await says()).toEqual(bothSay(false));
    }));
});
