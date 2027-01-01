import { describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { OPERATOR } from "../../src/access";
import { holdEmail, recipientsOf } from "../../src/email";
import { inProcess } from "./support/in-process";
import { ROUTES, TEXT_FIELD, wordsOf } from "./support/inbox";
import type { MeasuredStatement } from "./support/measured-d1";
import { counterGains } from "./support/metrics";
import { OK, scenario, type Scenario } from "./support/scenario";
import { messageOf } from "./support/seeds";
import {
  aYearAgo,
  aYearBefore,
  DAY,
  dayFromNow,
  HOUR,
  MINUTE,
  nextHour,
  now,
} from "./support/time";

setDefaultTimeout(240_000);

const TICKET = "ticket_a";
const KEY = `answer:${messageOf(TICKET, 2)}`;
const PERSON = "person@example.test";

const tidy = async (s: Scenario) => {
  expect(await s.musubi.call("tidy")).toEqual(OK);
};

const makeDue = (s: Scenario) =>
  s.execute("UPDATE outbox SET send_after = ? WHERE key = ?", now() - 1, KEY);

const triedFor = (s: Scenario, address: string) =>
  s.email.tried.filter((message) => recipientsOf(message).includes(address)).length;

const sentFor = (s: Scenario, address: string) =>
  s.email.sent.filter((message) => recipientsOf(message).includes(address)).length;

const triedBy = (s: Scenario, count: number) =>
  s.until(
    () => Promise.resolve(s.email.tried.length),
    (tried) => tried >= count,
  );

const waitingFor = (s: Scenario, state: string) =>
  s.until(
    () => s.emailRow(KEY),
    (row) => row.state === state,
  );

describe("S7: an email that is refused", () => {
  test("S7: it is tried again an hour on, then two, then four at most, and never sooner, until it goes", () =>
    scenario("S7 refused", async (s) => {
      await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON });
      const HOURS = [1, 2, 4, 4];
      for (const [place, hours] of HOURS.entries()) {
        s.email.next({ kind: "refused", code: "E_DAILY_LIMIT_EXCEEDED" });
        const from = now();
        await tidy(s);
        await s.rests();
        const row = await s.emailRow(KEY);
        expect(row).toMatchObject({
          state: "pending",
          tries: place + 1,
          unsure: 0,
          last_code: "E_DAILY_LIMIT_EXCEEDED",
        });
        expect(Number(row.send_after)).toBeGreaterThanOrEqual(from + hours * HOUR);
        expect(Number(row.send_after)).toBeLessThanOrEqual(now() + hours * HOUR);
        await tidy(s);
        await s.aMoment();
        expect(triedFor(s, PERSON)).toBe(place + 1);
        await makeDue(s);
      }
      await tidy(s);
      await s.rests();
      expect(await s.emailRow(KEY)).toMatchObject({ state: "sent", tries: HOURS.length + 1 });
      await tidy(s);
      await s.aMoment();
      expect([triedFor(s, PERSON), sentFor(s, PERSON)]).toEqual([HOURS.length + 1, 1]);
    }));

  test("S7: 72 hours after it was made it is given up, tried or not, and the ticket says it was not delivered", () =>
    scenario("S7 given up", async (s) => {
      const old = { createdAt: now() - 72 * HOUR - MINUTE };
      const young = { createdAt: now() - 71 * HOUR };
      await s.seedWaitingAnswers(
        { id: "ticket_old", replyTo: "old@example.test", email: old },
        { id: "ticket_young", replyTo: "young@example.test", email: young },
      );
      for (const address of ["old@example.test", "young@example.test"]) {
        s.email.always(address, { kind: "refused", code: "E_RECIPIENT_NOT_ALLOWED" });
      }
      const rowOf = (id: string) => s.emailRow(`answer:${messageOf(id, 2)}`);
      await s.opened();
      await s.rests();
      const code = "E_RECIPIENT_NOT_ALLOWED";
      expect(await rowOf("ticket_old")).toMatchObject({
        state: "failed",
        tries: 1,
        last_code: code,
      });
      expect(await rowOf("ticket_young")).toMatchObject({ state: "pending", tries: 1 });
      const page = await s.owner.open(ROUTES.ticket("ticket_old"));
      expect(wordsOf(page).toLowerCase()).toContain("not delivered");
      expect(
        wordsOf(await s.owner.open(ROUTES.ticket("ticket_young"))).toLowerCase(),
      ).not.toContain("not delivered");

      await s.execute(
        "UPDATE outbox SET created_at = ? WHERE key = ?",
        old.createdAt,
        `answer:${messageOf("ticket_young", 2)}`,
      );
      await tidy(s);
      await s.rests();
      expect(await rowOf("ticket_young")).toMatchObject({ state: "failed", tries: 1 });
      expect(triedFor(s, "young@example.test")).toBe(1);
    }));

  test("S7: a code is kept when it is capitals and underscores, and any other is written as UNKNOWN", () =>
    scenario("S7 codes", async (s) => {
      const CODES: readonly (readonly [string | undefined, string])[] = [
        ["E_DELIVERY_FAILED", "E_DELIVERY_FAILED"],
        ["A".repeat(64), "A".repeat(64)],
        ["A".repeat(65), "UNKNOWN"],
        ["", "UNKNOWN"],
        [undefined, "UNKNOWN"],
        ["E_NO person_5@example.test", "UNKNOWN"],
        ["E_DELIVERY_FAILED\n", "UNKNOWN"],
      ];
      const people = CODES.map(([code], place) => ({
        id: `ticket_${place}`,
        replyTo: `person_${place}@example.test`,
        reply: { kind: "refused", ...(code === undefined ? {} : { code }) } as const,
      }));
      await s.seedWaitingAnswers(...people.map(({ id, replyTo }) => ({ id, replyTo })));
      for (const { replyTo, reply } of people) s.email.always(replyTo, reply);
      await tidy(s);
      await s.rests();
      expect((await s.rows("outbox")).map(({ state, last_code }) => [state, last_code])).toEqual(
        CODES.map(([, kept]) => ["pending", kept]),
      );
    }));

  test("S7: five answers that are always refused do not hold up a good one behind them, and none is tried twice in a run", () =>
    scenario("S7 a good one behind", async (s) => {
      const bad = Array.from({ length: 5 }, (_, place) => ({
        id: `ticket_${place}`,
        replyTo: `refused_${place}@example.test`,
        email: { createdAt: now() - 2 * HOUR },
      }));
      await s.seedWaitingAnswers(...bad, { id: TICKET, replyTo: PERSON });
      for (const { replyTo } of bad) {
        s.email.always(replyTo, { kind: "refused", code: "E_RECIPIENT_NOT_ALLOWED" });
      }
      await tidy(s);
      await s.rests();
      expect(await s.emailRow(KEY)).toMatchObject({ state: "sent", tries: 1 });
      expect((await s.rows("outbox")).map(({ state, tries }) => [state, tries])).toEqual([
        ...bad.map(() => ["pending", 1]),
        ["sent", 1],
      ]);
      expect(s.email.tried).toHaveLength(6);
    }));
});

const MAY_HAVE_GONE = "Email may not have arrived";

const saidOf = async (s: Scenario, id: string) => {
  const { document } = await s.owner.open(ROUTES.ticket(id));
  return document.querySelector(".ours .meta")?.textContent;
};

describe("S7: an email whose end is not seen", () => {
  test("S7: a send that takes over 5 seconds is tried once more, and after a second it is given up", () =>
    scenario("S7 slow", async (s) => {
      await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON });
      const [first, second] = [holdEmail(), holdEmail()];
      s.email.next(first, second);
      const from = now();
      await tidy(s);
      expect(await triedBy(s, 1)).toBe(1);
      await s.rests();
      const row = await s.emailRow(KEY);
      expect(row).toMatchObject({ state: "pending", tries: 1, unsure: 1, last_code: "TIMEOUT" });
      expect(Number(row.send_after)).toBeGreaterThanOrEqual(from + HOUR);
      first.end({ kind: "sent" });
      await s.aMoment();
      expect(await s.emailRow(KEY)).toEqual(row);

      await makeDue(s);
      await tidy(s);
      const failed = await waitingFor(s, "failed");
      expect(failed).toMatchObject({ state: "failed", tries: 2, unsure: 2, last_code: "TIMEOUT" });
      second.end({ kind: "refused", code: "E_DELIVERY_FAILED" });
      await makeDue(s);
      await tidy(s);
      await s.aMoment();
      expect(s.email.tried).toHaveLength(2);
      expect(await s.emailRow(KEY)).toMatchObject({ state: "failed", tries: 2 });
      expect(await saidOf(s, TICKET)).toBe(MAY_HAVE_GONE);
    }));

  test("S7: a send that ends after 3 seconds is waited for, and goes once", () =>
    scenario("S7 slow but in time", async (s) => {
      await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON });
      const held = holdEmail();
      s.email.next(held);
      await tidy(s);
      expect(await triedBy(s, 1)).toBe(1);
      await Bun.sleep(3_000);
      held.end({ kind: "sent" });
      await s.rests();
      expect(await s.emailRow(KEY)).toMatchObject({ state: "sent", tries: 1, unsure: 0 });
      await tidy(s);
      await s.aMoment();
      expect([triedFor(s, PERSON), sentFor(s, PERSON)]).toEqual([1, 1]);
    }));

  test("S7: a claim lost for over 5 minutes is taken again once, and a second time it is given up unsent; a younger one is left", () =>
    scenario("S7 lost claims", async (s) => {
      const lost = { state: "sending", tries: 1, claimedAt: now() - 6 * MINUTE } as const;
      await s.seedWaitingAnswers(
        { id: "ticket_once", replyTo: "once@example.test", email: lost },
        { id: "ticket_twice", replyTo: "twice@example.test", email: { ...lost, unsure: 1 } },
        {
          id: "ticket_young",
          replyTo: "young@example.test",
          email: { ...lost, claimedAt: now() - MINUTE },
        },
      );
      const keyOf = (id: string) => `answer:${messageOf(id, 2)}`;
      s.leaves(keyOf("ticket_young"));
      await tidy(s);
      await s.rests();
      expect(await s.emailRow(keyOf("ticket_once"))).toMatchObject({
        state: "sent",
        tries: 2,
        unsure: 1,
      });
      expect(await s.emailRow(keyOf("ticket_twice"))).toMatchObject({
        state: "failed",
        last_code: "LOST",
      });
      expect(await s.emailRow(keyOf("ticket_young"))).toMatchObject({
        state: "sending",
        tries: 1,
        unsure: 0,
      });
      expect(s.email.tried.flatMap(recipientsOf)).toEqual(["once@example.test"]);
      expect(await saidOf(s, "ticket_once")).toBe("Email accepted");
      expect(await saidOf(s, "ticket_twice")).toBe(MAY_HAVE_GONE);
    }));

  test("S7: an email given up with a refusal after a send whose end was not seen may have arrived too", () =>
    scenario("S7 not seen, then refused", async (s) => {
      const old = now() - 72 * HOUR - MINUTE;
      await s.seedWaitingAnswers(
        { id: "ticket_unsure", replyTo: PERSON, email: { unsure: 1, createdAt: old } },
        {
          id: "ticket_lost",
          replyTo: PERSON,
          email: { state: "sending", tries: 1, claimedAt: now() - 6 * MINUTE, createdAt: old },
        },
        { id: "ticket_refused", replyTo: PERSON, email: { tries: 3, createdAt: old } },
      );
      await tidy(s);
      expect((await s.rows("outbox")).map(({ state }) => state)).toEqual([
        "failed",
        "failed",
        "failed",
      ]);
      expect(await saidOf(s, "ticket_unsure")).toBe(MAY_HAVE_GONE);
      expect(await saidOf(s, "ticket_lost")).toBe(MAY_HAVE_GONE);
      expect(await saidOf(s, "ticket_refused")).toBe("Email not delivered");
    }));

  const lose = async (s: Scenario) => {
    await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON });
    const first = holdEmail();
    s.email.next(first);
    await tidy(s);
    expect(await triedBy(s, 1)).toBe(1);
    await s.execute("UPDATE outbox SET claimed_at = claimed_at - ?", 6 * MINUTE);
    return first;
  };

  test("S7: an old claim that ends after a new one has settled changes nothing", () =>
    scenario("S7 an old claim ends last", async (s) => {
      const first = await lose(s);
      await tidy(s);
      const sent = await waitingFor(s, "sent");
      expect(sent).toMatchObject({ state: "sent", tries: 2, unsure: 1 });
      first.end({ kind: "refused", code: "E_DELIVERY_FAILED" });
      await s.aMoment();
      expect(await s.emailRow(KEY)).toEqual(sent);
    }));

  test("S7: an old claim that ends while a new one is sending changes nothing, and the new one settles", () =>
    scenario("S7 an old claim ends first", async (s) => {
      const first = await lose(s);
      const second = holdEmail();
      s.email.next(second);
      await tidy(s);
      expect(await triedBy(s, 2)).toBe(2);
      const claimed = await s.emailRow(KEY);
      expect(claimed).toMatchObject({ state: "sending", tries: 2, unsure: 1 });
      first.end({ kind: "refused", code: "E_DELIVERY_FAILED" });
      await s.aMoment();
      expect(await s.emailRow(KEY)).toEqual(claimed);
      second.end({ kind: "sent" });
      expect(await waitingFor(s, "sent")).toMatchObject({ state: "sent", tries: 2, unsure: 1 });
    }));

  test("S7: a send that ends after its claim was marked lost leaves the email given up", () =>
    scenario("S7 an old claim ends after it was given up", async (s) => {
      const at = now();
      const here = await inProcess(s.support);
      await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON, email: { unsure: 1 } });
      const held = holdEmail();
      s.email.next(held);
      setSystemTime(at);
      try {
        const sending = here.musubi("tidy");
        expect(await triedBy(s, 1)).toBe(1);
        setSystemTime(at + 6 * MINUTE);
        expect((await here.musubi("tidy")).answer).toEqual(OK);
        const lost = await s.emailRow(KEY);
        expect(lost).toMatchObject({ state: "failed", tries: 1, last_code: "LOST" });
        held.end({ kind: "refused", code: "E_DELIVERY_FAILED" });
        await sending;
        expect(await s.emailRow(KEY)).toEqual(lost);
      } finally {
        setSystemTime();
      }
    }));

  test("S7: three runs at once send each email once", () =>
    scenario("S7 three runs", async (s) => {
      const people = Array.from({ length: 12 }, (_, place) => ({
        id: `ticket_${place}`,
        replyTo: `person_${place}@example.test`,
      }));
      await s.seedWaitingAnswers(...people);
      await Promise.all([tidy(s), tidy(s), tidy(s)]);
      await s.rests();
      expect(s.email.tried.flatMap(recipientsOf).toSorted()).toEqual(
        people.map(({ replyTo }) => replyTo).toSorted(),
      );
      expect((await s.rows("outbox")).map(({ state, tries }) => [state, tries])).toEqual(
        people.map(() => ["sent", 1]),
      );
    }));
});

describe("S7: what is counted", () => {
  const EMAILS = "musubi.support.emails";
  const answers = (outcome: string, value = 1) => ({
    attributes: { kind: "answer", outcome },
    value,
  });

  test("S7: each try is counted by how it ended, and an email no one will send again once more, as given up", () =>
    scenario("S7 the count of emails", async (s) => {
      const here = await inProcess(s.support);
      const old = now() - 72 * HOUR + MINUTE;
      await s.seedWaitingAnswers(
        { id: "ticket_sent", replyTo: "sent@example.test" },
        { id: "ticket_failed", replyTo: "failed@example.test" },
        { id: "ticket_slow", replyTo: "slow@example.test" },
        { id: TICKET, replyTo: PERSON, email: { createdAt: old } },
      );
      const slow = holdEmail();
      const refusal = { kind: "refused", code: "E_DELIVERY_FAILED" } as const;
      s.email.always("sent@example.test", { kind: "sent" });
      s.email.always("failed@example.test", refusal);
      s.email.always(PERSON, refusal);
      s.email.next(slow);
      const gained = await counterGains(EMAILS);
      expect((await here.musubi("tidy")).answer).toEqual(OK);
      expect(await gained()).toEqual([answers("failed", 2), answers("sent"), answers("timed_out")]);

      await s.execute("UPDATE outbox SET created_at = created_at - ?", 2 * MINUTE);
      expect((await here.musubi("tidy")).answer).toEqual(OK);
      expect(await s.emailRow(KEY)).toMatchObject({ state: "failed", tries: 1 });
      expect(await gained()).toEqual([
        answers("failed", 2),
        answers("given_up"),
        answers("sent"),
        answers("timed_out"),
      ]);
    }));

  const lastTry = async (s: Scenario, meanwhile: () => Promise<void>) => {
    const at = now();
    const here = await inProcess(s.support);
    await s.seedWaitingAnswers({
      id: TICKET,
      replyTo: PERSON,
      email: { createdAt: at - 71 * HOUR },
    });
    const held = holdEmail();
    s.email.next(held);
    const gained = await counterGains(EMAILS);
    setSystemTime(at);
    try {
      const sending = here.musubi("tidy");
      expect(await triedBy(s, 1)).toBe(1);
      await meanwhile();
      setSystemTime(at + 2 * HOUR);
      held.end({ kind: "refused", code: "E_DELIVERY_FAILED" });
      await sending;
    } finally {
      setSystemTime();
    }
    return gained();
  };

  test("S7: an email whose last try is refused is counted as given up once it is marked so", () =>
    scenario("S7 the last try", async (s) => {
      expect(await lastTry(s, () => Promise.resolve())).toEqual([
        answers("failed"),
        answers("given_up"),
      ]);
      expect(await s.emailRow(KEY)).toMatchObject({ state: "failed" });
    }));

  test("S7: an email deleted with its ticket during its last try is not counted as given up", () =>
    scenario("S7 deleted in the last try", async (s) => {
      const gone = () => s.execute("DELETE FROM tickets WHERE id = ?", TICKET);
      expect(await lastTry(s, gone)).toEqual([answers("failed")]);
      expect(await s.rows("outbox")).toEqual([]);
    }));
});

const alertsOn = (...days: readonly number[]) =>
  days.map(
    (away) => ({ kind: "cire_mail", day: dayFromNow(away), raisedAt: now() - 9 * HOUR }) as const,
  );

const alertEmails = (alerts: ReturnType<typeof alertsOn>) =>
  alerts.map(({ kind, day, raisedAt }) => ({
    key: `owner_limit:${kind}:${day}:${raisedAt}`,
    kind: "owner_limit" as const,
    createdAt: raisedAt,
  }));

describe("S7: which email goes first", () => {
  test("S7: answers go before the owner's emails, the earliest due first", () =>
    scenario("S7 the order", async (s) => {
      const alerts = alertsOn(-2, -1, 0);
      await s.seedLimits(...alerts);
      await s.seedEmails(...alertEmails(alerts));
      const people = Array.from({ length: 7 }, (_, place) => ({
        id: `ticket_${place}`,
        replyTo: `person_${place}@example.test`,
        email: { createdAt: now() - HOUR - place * MINUTE },
      }));
      await s.seedWaitingAnswers(...people);
      await tidy(s);
      await s.rests();
      const order = s.email.tried.flatMap(recipientsOf);
      expect(order).toHaveLength(10);
      expect(order.slice(0, 5).toSorted()).toEqual(
        [2, 3, 4, 5, 6].map((place) => `person_${place}@example.test`),
      );
      expect(order.slice(5).toSorted()).toEqual([
        OPERATOR,
        OPERATOR,
        OPERATOR,
        "person_0@example.test",
        "person_1@example.test",
      ]);
    }));

  test("S7: with no address for the owner their emails wait untouched, and answers still go", () =>
    scenario(
      "S7 no owner",
      async (s) => {
        const alerts = alertsOn(0);
        const emails = alertEmails(alerts);
        await s.seedLimits(...alerts);
        await s.seedEmails(...emails);
        await s.seedWaitingAnswers({ id: TICKET, replyTo: PERSON });
        s.leaves(...emails.map(({ key }) => key));
        await tidy(s);
        await s.rests();
        expect(await s.emailRow(KEY)).toMatchObject({ state: "sent" });
        expect(await s.emailRow(emails[0]?.key ?? "")).toMatchObject({
          state: "pending",
          tries: 0,
          claimed_at: null,
        });
        expect(s.email.tried).toHaveLength(1);
      },
      { SUPPORT_OPERATOR_EMAIL: null },
    ));

  test("S7: a backlog of waiting-ticket emails goes as one, the newest, and as none once no ticket waits", () =>
    scenario("S7 a backlog", async (s) => {
      const hour = (hoursAgo: number) => ({
        key: `owner_tickets:${dayFromNow(-1)}T1${9 - hoursAgo}`,
        kind: "owner_tickets" as const,
        createdAt: now() - hoursAgo * HOUR,
      });
      const backlog = [hour(3), hour(2), hour(1)];
      const later = { ...hour(0), sendAfter: nextHour() };
      await s.seed({ id: TICKET });
      await s.seedEmails(...backlog, later);
      await tidy(s);
      await s.rests();
      expect(s.email.sent.map(recipientsOf)).toEqual([[OPERATOR]]);
      expect((await s.rows("outbox")).map(({ key, state }) => [key, state])).toEqual([
        [backlog[2]?.key, "sent"],
        [later.key, "pending"],
      ]);

      await s.execute("DELETE FROM outbox");
      await s.execute("UPDATE tickets SET status = 'answered'");
      await s.seedEmails(...backlog, later);
      await tidy(s);
      await s.rests();
      expect((await s.rows("outbox")).map(({ key }) => key)).toEqual([later.key]);
      expect(s.email.sent).toHaveLength(1);
    }));

  const heldOver = {
    key: `owner_tickets:${dayFromNow(-1)}T07`,
    kind: "owner_tickets",
    tries: 1,
    sendAfter: now() - 3 * HOUR,
    createdAt: now() - 5 * HOUR,
  } as const;

  test("S7: a waiting-ticket email held over from an earlier hour uses up the hour it goes in", () =>
    scenario("S7 a held-over email goes first", async (s) => {
      await s.seed({ id: TICKET });
      await s.seedEmails(heldOver);
      await tidy(s);
      await s.rests();
      expect(await s.emailRow(heldOver.key)).toMatchObject({ state: "sent", tries: 2 });
      await s.opened();
      await s.rests();
      expect(s.email.sent.map(recipientsOf)).toEqual([[OPERATOR]]);
      expect(await s.rows("outbox")).toMatchObject([
        { key: heldOver.key },
        { kind: "owner_tickets", state: "pending", tries: 0, send_after: nextHour() },
      ]);
    }));

  test("S7: a waiting-ticket email held over from an earlier hour waits for the next one when this hour's has gone", () =>
    scenario("S7 a held-over email goes second", async (s) => {
      await s.opened();
      await s.rests();
      await s.seedEmails(heldOver);
      s.leaves(heldOver.key);
      await tidy(s);
      await s.aMoment();
      expect(await s.emailRow(heldOver.key)).toMatchObject({ state: "pending", tries: 1 });
      expect(s.email.tried).toHaveLength(1);

      await s.execute("UPDATE outbox SET claimed_at = claimed_at - ?", HOUR);
      await tidy(s);
      const row = await s.until(
        () => s.emailRow(heldOver.key),
        ({ state }) => state === "sent",
      );
      expect(row).toMatchObject({ state: "sent", tries: 2 });
      expect(s.email.sent.map(recipientsOf)).toEqual([[OPERATOR], [OPERATOR]]);
    }));

  const lostClaim = { ...heldOver, state: "sending", claimedAt: now() - 2 * HOUR } as const;
  const newer = {
    key: `owner_tickets:${dayFromNow(-1)}T09`,
    kind: "owner_tickets",
    createdAt: now() - 3 * HOUR,
  } as const;

  test("S7: a lost claim on a waiting-ticket email is dropped once a newer one is due, and once no ticket waits", () =>
    scenario("S7 a lost claim in a backlog", async (s) => {
      await s.seed({ id: TICKET });
      await s.seedEmails(lostClaim, newer);
      s.leaves(lostClaim.key);
      await tidy(s);
      await s.rests();
      expect((await s.rows("outbox")).map(({ key, state }) => [key, state])).toEqual([
        [newer.key, "sent"],
      ]);
      expect(s.email.tried).toHaveLength(1);

      await s.execute("DELETE FROM outbox");
      await s.execute("UPDATE tickets SET status = 'answered'");
      await s.seedEmails(lostClaim);
      await tidy(s);
      const left = await s.until(
        () => s.rows("outbox"),
        (rows) => rows.length === 0,
      );
      expect(left).toEqual([]);
      expect(s.email.tried).toHaveLength(1);
    }));

  test("S7: a claim on a waiting-ticket email lost within the hour may have gone, so a newer one waits for the next hour", () =>
    scenario("S7 a lost claim of this hour", async (s) => {
      const midHour = nextHour() - HOUR / 2;
      const here = await inProcess(s.support);
      await s.seed({ id: TICKET });
      await s.seedEmails({ ...lostClaim, claimedAt: midHour - 6 * MINUTE }, newer);
      const tidyAt = async (at: number) => {
        setSystemTime(at);
        try {
          expect((await here.musubi("tidy")).answer).toEqual(OK);
        } finally {
          setSystemTime();
        }
      };
      await tidyAt(midHour);
      expect(s.email.tried).toEqual([]);
      await tidyAt(midHour + HOUR);
      expect((await s.rows("outbox")).map(({ key, state }) => [key, state])).toEqual([
        [newer.key, "sent"],
      ]);
      expect(s.email.tried).toHaveLength(1);
    }));

  test("S7: with a setting missing, a claim lost for over 5 minutes is given up 72 hours after the email was made, and any other is left", () =>
    scenario(
      "S7 a lost claim and no settings",
      async (s) => {
        const lost = { state: "sending", tries: 1, claimedAt: now() - 6 * MINUTE } as const;
        const old = now() - 72 * HOUR - MINUTE;
        await s.seedWaitingAnswers(
          { id: "ticket_old", replyTo: PERSON, email: { ...lost, createdAt: old } },
          { id: "ticket_young", replyTo: PERSON, email: { ...lost, createdAt: old + HOUR } },
          {
            id: "ticket_claimed",
            replyTo: PERSON,
            email: { ...lost, createdAt: old, claimedAt: now() - MINUTE },
          },
        );
        const keyOf = (id: string) => `answer:${messageOf(id, 2)}`;
        s.leaves(keyOf("ticket_young"), keyOf("ticket_claimed"));
        await tidy(s);
        expect(await s.emailRow(keyOf("ticket_old"))).toMatchObject({
          state: "failed",
          tries: 1,
          last_code: "LOST",
        });
        for (const id of ["ticket_young", "ticket_claimed"]) {
          expect(await s.emailRow(keyOf(id))).toMatchObject({ state: "sending", last_code: null });
        }
        expect(s.email.tried).toEqual([]);
      },
      { SUPPORT_FROM_CIRE: null },
    ));
});

describe("S15: the tidy-up", () => {
  test("S15: a ticket goes 12 months after its last message and a limit 12 months after its day, and a day before then both stay", () =>
    scenario("S15", async (s) => {
      const past = aYearAgo() - MINUTE;
      const [gone, kept] = [aYearBefore(-1), aYearBefore(1)];
      await s.seedWaitingAnswers(
        {
          id: "ticket_past",
          replyTo: PERSON,
          createdAt: past - DAY,
          lastMessageAt: past,
          email: { state: "sent", createdAt: past },
        },
        {
          id: "ticket_day_before",
          replyTo: PERSON,
          createdAt: past - 30 * DAY,
          lastMessageAt: past + DAY,
          email: { state: "sent", createdAt: past + DAY },
        },
      );
      await s.seed({ id: "ticket_reopened", createdAt: past - 90 * DAY, lastMessageAt: now() });
      await s.seedLimits(
        { kind: "cire_mail", day: gone.day, raisedAt: gone.start },
        { kind: "cire_mail", day: kept.day, raisedAt: kept.start },
      );
      await tidy(s);
      expect((await s.rows("tickets")).map(({ id }) => id)).toEqual([
        "ticket_day_before",
        "ticket_reopened",
      ]);
      expect(await s.columnsHolding("ticket_past")).toEqual([]);
      expect((await s.rows("limits")).map(({ day }) => day)).toEqual([kept.day]);
      await s.rests();
      expect(await s.emailRow(`answer:${messageOf("ticket_day_before", 2)}`)).toMatchObject({
        state: "sent",
      });
    }));

  test("S15: a run deletes 500 old tickets and 500 old limits at most, and the next one goes on", () =>
    scenario("S15 a backlog", async (s) => {
      const past = aYearAgo() - DAY;
      await s.seed(
        ...Array.from({ length: 503 }, (_, place) => ({
          id: `ticket_${place}`,
          createdAt: past - place,
        })),
        { id: "ticket_kept" },
      );
      await s.seedLimits(
        ...Array.from({ length: 502 }, (_, place) => {
          const { day, start } = aYearBefore(-1, place);
          return { kind: "cire_mail", day, raisedAt: start } as const;
        }),
      );
      await tidy(s);
      expect(await s.rows("tickets")).toHaveLength(4);
      expect(await s.rows("limits")).toHaveLength(2);
      await tidy(s);
      expect(await s.rows("limits")).toEqual([]);
      expect((await s.rows("tickets")).map(({ id }) => id)).toEqual(["ticket_kept"]);
    }));

  test("S15: the owner's emails go 7 days after they were made, sent or not, and an answer's stays with its ticket", () =>
    scenario("S15 old emails", async (s) => {
      const old = now() - 7 * DAY - MINUTE;
      await s.seed({ id: "ticket_waiting" });
      await s.seedEmails(
        { key: "owner_tickets:old", kind: "owner_tickets", state: "sent", createdAt: old },
        {
          key: "owner_limit:cire_mail:old:1",
          kind: "owner_limit",
          state: "failed",
          createdAt: old,
        },
        {
          key: "owner_tickets:young",
          kind: "owner_tickets",
          state: "sent",
          createdAt: old + DAY,
        },
      );
      await s.seedWaitingAnswers({
        id: TICKET,
        replyTo: PERSON,
        email: { state: "sent", createdAt: old },
      });
      await tidy(s);
      await s.rests();
      expect((await s.rows("outbox")).map(({ key }) => key)).toEqual(["owner_tickets:young", KEY]);
    }));
});

const MOST_STATEMENTS = 50;
const MOST_PARAMETERS = 100;

const expectWithinDev = (s: Scenario, what: string, statements: readonly MeasuredStatement[]) => {
  const parameters = Math.max(0, ...statements.map((statement) => statement.parameters));
  s.note(`statements of ${what}, and the most one bound`, [statements.length, parameters]);
  expect(statements.length, `${what} sent no statement this process saw`).toBeGreaterThan(0);
  expect(statements.length).toBeLessThanOrEqual(MOST_STATEMENTS);
  expect(parameters).toBeLessThanOrEqual(MOST_PARAMETERS);
};

describe("S20: what one call may cost on dev", () => {
  test("S20: a group of 40 with addresses is answered and emailed within 50 statements", () =>
    scenario("S20 a group of 40", async (s) => {
      const day = dayFromNow(0);
      await s.seedLimits({ kind: "cire_mail", day });
      await s.seed(
        ...Array.from({ length: 40 }, (_, place) => ({
          id: `ticket_${place}`,
          replyTo: `person_${place}@example.test`,
          limitDay: day,
        })),
      );
      const here = await inProcess(s.support);
      const page = await here.owner.open(ROUTES.limit("cire_mail", day));
      const to = ROUTES.answerLimit("cire_mail", day);
      const pressed = await here.owner.press(page, to, { [TEXT_FIELD]: "They go out tomorrow." });
      expect(pressed.status).toBe(303);
      expect((await s.rows("tickets")).filter(({ status }) => status === "answered")).toHaveLength(
        40,
      );
      expect(s.email.sent).toHaveLength(40);
      expectWithinDev(s, "the answer", here.requests.at(-1)?.statements ?? []);
    }));

  test("S20: a tidy-up with more than 40 emails waiting sends 40, within 50 statements, and is all held open from the start", () =>
    scenario("S20 a tidy-up", async (s) => {
      await s.seedWaitingAnswers(
        ...Array.from({ length: 41 }, (_, place) => ({
          id: `ticket_${place}`,
          replyTo: `person_${place}@example.test`,
        })),
      );
      await s.seed({ id: "ticket_past", createdAt: aYearAgo() - DAY });
      const here = await inProcess(s.support);
      const { answer, statements, waitingAtOnce } = await here.musubi("tidy");
      expect(answer).toEqual(OK);
      expect(waitingAtOnce).toBeGreaterThan(0);
      expect(await s.ticket("ticket_past")).toEqual({});
      expect(s.email.sent).toHaveLength(40);
      const states = (await s.rows("outbox")).map(({ state }) => state);
      expect(states.filter((state) => state === "pending")).toHaveLength(1);
      expectWithinDev(s, "the tidy-up", statements);
      await s.execute("DELETE FROM outbox");
    }));

  test("S20: 200 profiles are forgotten within 50 statements, and 201 are refused", () =>
    scenario("S20 forget", async (s) => {
      const profiles = Array.from({ length: 200 }, (_, place) => `usr_${place}`);
      await s.seedWaitingAnswers(
        ...profiles.map((profile, place) => ({
          id: `ticket_${place}`,
          profile,
          replyTo: `person_${place}@example.test`,
          ...(place % 2 === 0 ? {} : { sender: "account" as const }),
        })),
        { id: "ticket_kept", profile: "usr_kept", replyTo: "kept@example.test" },
      );
      expect(await s.rows("tickets")).toHaveLength(201);
      const here = await inProcess(s.support);
      const { answer, statements } = await here.musubi("forget", { profiles });
      expect(answer).toEqual(OK);
      expect((await s.rows("tickets")).map(({ id }) => id)).toEqual(["ticket_kept"]);
      expect(await s.rows("messages")).toHaveLength(2);
      expect(await s.rows("outbox")).toHaveLength(1);
      expectWithinDev(s, "forget", statements);
      const many = [...profiles, "usr_kept"];
      const refusal = { ok: false, error: "bad_request" };
      expect((await here.musubi("forget", { profiles: many })).answer).toEqual(refusal as never);
      expect(await s.rows("tickets")).toHaveLength(1);
      s.leaves(`answer:${messageOf("ticket_kept", 2)}`);
    }));

  test("S20: 200 people, each with a time of their own, are forgotten within 50 statements", () =>
    scenario("S20 forgetPeople", async (s) => {
      const before = now() - HOUR;
      const people = Array.from({ length: 200 }, (_, place) => ({
        profile: `usr_${place}`,
        before: before + place,
      }));
      await s.seed(
        ...people.flatMap(({ profile, before: at }) => [
          { id: `gone_${profile}`, profile, createdAt: at },
          { id: `kept_${profile}`, profile, createdAt: at + 1 },
        ]),
      );
      const here = await inProcess(s.support);
      const { answer, statements } = await here.cire("forgetPeople", { people });
      expect(answer).toEqual(OK);
      expect((await s.rows("tickets")).map(({ id }) => id)).toEqual(
        people.map(({ profile }) => `kept_${profile}`),
      );
      expect(await s.rows("messages")).toHaveLength(200);
      expectWithinDev(s, "forgetPeople", statements);
    }));

  test("S20: while every send hangs, the tidy-up has deleted what is past 12 months by the time it answers, which is before a send ends, and starts no round after 20 seconds", () =>
    scenario("S20 every send hangs", async (s) => {
      await s.seedWaitingAnswers(
        ...Array.from({ length: 40 }, (_, place) => ({
          id: `ticket_${place}`,
          replyTo: `person_${place}@example.test`,
        })),
      );
      await s.seed({ id: "ticket_past", createdAt: aYearAgo() - DAY });
      s.email.hang();
      await tidy(s);
      const answeredAfter = s.email.tried.length;
      expect(answeredAfter, "it waited for a send").toBeLessThanOrEqual(5);
      expect(await s.ticket("ticket_past")).toEqual({});
      expect(await triedBy(s, 5)).toBeGreaterThanOrEqual(5);

      const noneSending = async () =>
        (await s.rows("outbox")).every(({ state }) => state !== "sending");
      const resting = async () => {
        const before = s.email.tried.length;
        if (!(await noneSending())) return false;
        await s.aMoment();
        return (await noneSending()) && before === s.email.tried.length;
      };
      expect(await s.until(resting, Boolean, 60_000)).toBe(true);
      expect(s.email.tried.length).toBeLessThanOrEqual(25);
      expect(s.email.sent).toEqual([]);
      const tried = (await s.rows("outbox")).filter(({ tries }) => tries === 1);
      expect(tried).toHaveLength(s.email.tried.length);
      expect(
        tried.filter(({ last_code, unsure }) => last_code !== "TIMEOUT" || unsure !== 1),
      ).toEqual([]);
      await s.execute("DELETE FROM outbox");
    }));
});
