import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { inProcess } from "./support/in-process";
import { linksOf, ROUTES, TEXT_FIELD, ticketsOn } from "./support/inbox";
import type { MeasuredStatement } from "./support/measured-d1";
import { OK, scenario, type Scenario } from "./support/scenario";
import { type SeededTicket, signedOutAt } from "./support/seeds";
import { DAY as A_DAY, dayFromNow, dayStart, HOUR, now } from "./support/time";

setDefaultTimeout(240_000);

const MAIL = "cire_mail";
const DAY = dayFromNow(0);
const TICKET = "ticket_a";
const { answerLimit, limit, waiting } = ROUTES;

const many = (
  count: number,
  each: (place: number) => Partial<SeededTicket> = () => ({}),
): readonly SeededTicket[] =>
  Array.from({ length: count }, (_, place) => ({
    id: `ticket_${String(place).padStart(5, "0")}`,
    createdAt: now() - A_DAY + place,
    ...each(place),
  }));

const readBy = (s: Scenario, statements: readonly MeasuredStatement[], what = /./): number => {
  const found = statements.filter(({ sql }) => what.test(sql));
  expect(found.length, `no statement matched ${what}`).toBeGreaterThan(0);
  const read = found.reduce((sum, { sql, rowsRead }) => {
    expect(rowsRead, `D1 counted no rows for ${sql.slice(0, 60)}`).toEqual(expect.any(Number));
    return sum + (rowsRead ?? 0);
  }, 0);
  s.note("rows read", read);
  return read;
};

describe("S20: how many rows a statement may read", () => {
  test("S20: an answer to 40 of a limit's 400 tickets looks the 40 up, and reads no other", () =>
    scenario("S20 rows of a group's answer", async (s) => {
      await s.seed(...many(400, () => ({ limitDay: DAY })));
      const here = await inProcess(s.support);
      const page = await here.owner.open(limit(MAIL, DAY));
      const pressed = await here.owner.press(page, answerLimit(MAIL, DAY), {
        [TEXT_FIELD]: "They go out tomorrow.",
      });
      expect(pressed.status).toBe(303);
      const statements = here.requests.at(-1)?.statements ?? [];
      expect(readBy(s, statements, /^\s*INSERT INTO messages/)).toBeLessThanOrEqual(400);
    }));

  test("S20: a limit's page reads each ticket that cites it once, to count them, and 40 of them to draw", () =>
    scenario("S20 rows of a group's page", async (s) => {
      await s.seed(...many(400, () => ({ limitDay: DAY })));
      const here = await inProcess(s.support);
      expect(ticketsOn(await here.owner.open(limit(MAIL, DAY)))).toHaveLength(40);
      expect(readBy(s, here.requests.at(-1)?.statements ?? [])).toBeLessThanOrEqual(1_000);
    }));

  test("S20: a page of the waiting list reads its own tickets and those that cite a limit, however many plain ones wait", () =>
    scenario("S20 rows of the waiting list", async (s) => {
      await s.seed(...many(500));
      const here = await inProcess(s.support);
      const first = await here.owner.open(waiting);
      expect(ticketsOn(first)).toHaveLength(50);
      expect(readBy(s, here.requests.at(-1)?.statements ?? [])).toBeLessThanOrEqual(1_000);
      const next = linksOf(first).find((link) => link.startsWith("/?")) ?? "/missing";
      expect(ticketsOn(await here.owner.open(next))).toHaveLength(50);
      expect(readBy(s, here.requests.at(-1)?.statements ?? [])).toBeLessThanOrEqual(1_000);
    }));

  test("S20: a page of the waiting list finds a limit's tickets without reading the plain ones that wait", () =>
    scenario("S20 rows of the waiting list's groups", async (s) => {
      const cited = (place: number) => ({
        id: `grouped_${place}`,
        limitDay: DAY,
        createdAt: now() - 2 * A_DAY + place,
      });
      await s.seed(...many(1_000), ...many(30, cited));
      const here = await inProcess(s.support);
      const first = await here.owner.open(waiting);
      expect(linksOf(first)).toContain(limit(MAIL, DAY));
      expect(ticketsOn(first)).toHaveLength(49);
      expect(readBy(s, here.requests.at(-1)?.statements ?? [])).toBeLessThanOrEqual(500);
    }));

  test("S20: a person's unread count and list read their own tickets, however many others of that sender there are", () =>
    scenario("S20 rows of a person's tickets", async (s) => {
      await s.seed(...many(500, (place) => ({ profile: `usr_other_${place}` })), {
        id: TICKET,
        status: "answered",
        messages: [{}, { author: "support" }],
      });
      const here = await inProcess(s.support);
      const asker = { profile: "usr_host", sender: "host" } as const;
      const counted = await here.cire("unread", asker);
      expect(counted.answer).toEqual({ ok: true, count: 1 });
      expect(readBy(s, counted.statements)).toBeLessThanOrEqual(20);
      const listed = await here.cire("list", asker);
      expect(listed.answer.ok && listed.answer.tickets.map(({ id }) => id)).toEqual([TICKET]);
      expect(readBy(s, listed.statements)).toBeLessThanOrEqual(20);
    }));

  test("S20: whether the day is full reads the day's guest and signed-out tickets, however many came before", () =>
    scenario("S20 rows of the status", async (s) => {
      await s.seed(...signedOutAt(500, dayStart() - 1), ...signedOutAt(200, dayStart()));
      const here = await inProcess(s.support);
      const { answer, statements } = await here.cire("status");
      expect(answer).toEqual({ ok: true, signedOutFull: true });
      expect(readBy(s, statements)).toBeLessThanOrEqual(250);
    }));

  test("S20: the tidy-up finds the owner's old emails without reading the answers that were sent", () =>
    scenario("S20 rows of the tidy-up", async (s) => {
      const old = now() - 8 * A_DAY;
      const sent = (place: number) => ({
        id: `ticket_${place}`,
        replyTo: "host@example.test",
        email: { state: "sent" as const, createdAt: old },
      });
      await s.seedWaitingAnswers(...Array.from({ length: 1_000 }, (_, place) => sent(place)));
      await s.seedEmails({
        key: "owner_tickets:old",
        kind: "owner_tickets",
        state: "sent",
        createdAt: old,
      });
      const here = await inProcess(s.support);
      const { answer, statements } = await here.musubi("tidy");
      expect(answer).toEqual(OK);
      expect(await s.emailRow("owner_tickets:old")).toEqual({});
      expect(await s.rows("outbox")).toHaveLength(1_000);
      const drops = /^\s*DELETE FROM outbox[^]*created_at </;
      expect(readBy(s, statements.slice(0, 4), drops)).toBeLessThanOrEqual(20);
    }));

  test("S20: a page of an export measures the tickets it may hold, however many the person has", () =>
    scenario("S20 rows of an export", async (s) => {
      const lastFirst = (place: number) => ({
        messages: [{}, {}, {}],
        status: "closed" as const,
        createdAt: now() - A_DAY - place,
      });
      await s.seed(...many(1_000, lastFirst));
      const here = await inProcess(s.support);
      const { answer, statements } = await here.musubi("exportRows", { profiles: ["usr_host"] });
      expect(answer.ok && [answer.tickets.length, answer.next]).toEqual([200, "ticket_00199"]);
      expect(readBy(s, statements.slice(0, 1))).toBeLessThanOrEqual(4_000);
    }));

  test("S20: forgetting a person looks their tickets up, and reads no one else's", () =>
    scenario("S20 rows of forgetPeople", async (s) => {
      const theirs = (place: number) => ({ profile: `usr_${place}` });
      await s.seed(...many(1_000, theirs), { id: TICKET });
      const here = await inProcess(s.support);
      const people = [{ profile: "usr_host", before: now() }];
      const { answer, statements } = await here.cire("forgetPeople", { people });
      expect(answer).toEqual(OK);
      expect(await s.ticket(TICKET)).toEqual({});
      expect(await s.rows("tickets")).toHaveLength(1_000);
      expect(readBy(s, statements)).toBeLessThanOrEqual(40);
    }));
});

describe("S20: how many round trips a write takes", () => {
  const HOST = { profile: "usr_host", sendKey: "key_one", text: "The page will not open." };
  const about = { page: "guests" };
  const WRITES = [
    ["open", "tickets", { ...HOST, sender: "host", about }],
    [
      "openSignedOut",
      "tickets",
      {
        sendKey: "key_out",
        sender: "signed_out",
        text: "Hello.",
        about,
        replyTo: "me@example.test",
      },
    ],
    ["writeAgain", "messages", { ...HOST, ticket: TICKET }],
  ] as const;

  test.each(WRITES)(
    "S20: %s writes in its first round trip, of four statements",
    (method, table, input) =>
      scenario(`S20 trips of ${method}`, async (s) => {
        await s.seed({ id: TICKET, createdAt: now() - HOUR });
        const here = await inProcess(s.support);
        const { answer, statements } = await here.cire(method, {
          ...input,
          begunAt: now(),
        } as never);
        expect(answer).toMatchObject(OK);
        const first = statements.filter(({ trip }) => trip === 1);
        expect(first).toHaveLength(4);
        expect(first[0]?.sql.trim()).toStartWith(`INSERT INTO ${table}`);
      }),
  );
});
