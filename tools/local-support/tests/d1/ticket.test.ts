import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { epochMillisecondsToIso } from "@shared/temporal/iso";

import { recipientsOf } from "../../src/email";
import { DEFAULTS } from "../../src/runner";
import { contentOf } from "./support/emails";
import {
  linksOf,
  type Page,
  ROUTES,
  TEXT_FIELD,
  ticketsOn,
  typedIn,
  wordsOf,
} from "./support/inbox";
import {
  BAD_REQUEST,
  NOT_FOUND,
  OK,
  refused,
  scenario,
  type Scenario,
  TICKET_FULL,
  TOO_MANY,
} from "./support/scenario";
import { messageOf, QUESTION } from "./support/seeds";
import { DAY, dayFromNow, dayStart, HOUR, MINUTE, now } from "./support/time";

setDefaultTimeout(240_000);

const TICKET = "ticket_a";
const ANSWER = "We put the list back. Open the page again.";
const HOST = { profile: "usr_host" };
const IN_PORTAL = { ...HOST, sender: "host" } as const;
const MINE = { ...HOST, ticket: TICKET };

const { answerTicket, closeTicket, deleteTicket, ticket } = ROUTES;

const sentTo = (s: Scenario, address: string) =>
  s.email.sent.filter((message) => recipientsOf(message).includes(address));

const answerRows = async (s: Scenario) =>
  (await s.rows("outbox")).filter(({ kind }) => kind === "answer");

const expectTaken = async (s: Scenario, page: Page) => {
  expect(page.status).toBe(303);
  expect(page.location).toMatch(/^\//);
  await s.owner.open(page.location ?? "");
};

const answer = async (s: Scenario, id = TICKET, text = ANSWER) => {
  const page = await s.owner.open(ticket(id));
  await expectTaken(s, await s.owner.press(page, answerTicket(id), { [TEXT_FIELD]: text }));
};

const statusOf = async (s: Scenario) => (await s.ticket(TICKET)).status ?? "gone";

describe("S3: answering", () => {
  test("S3: an answer moves a new ticket to answered and unread, and emails a signed-in person a link and none of the answer", () =>
    scenario("S3 answer", async (s) => {
      const id = await s.opened({ text: QUESTION, replyTo: "host@example.test" });
      const list = await s.owner.open(ROUTES.waiting);
      expect(ticketsOn(list)).toEqual([id]);
      const page = await s.owner.open(ticket(id));
      expect(wordsOf(page)).toContain(QUESTION);
      expect(wordsOf(page), "how long the owner's session lasts").toContain("24 hours");
      const pressed = await s.owner.press(page, answerTicket(id), { [TEXT_FIELD]: `  ${ANSWER} ` });
      await expectTaken(s, pressed);

      expect(await s.ticket(id)).toMatchObject({ status: "answered", read_at: null });
      const messages = await s.messages(id);
      expect(messages).toMatchObject([
        { author: "customer", body: QUESTION },
        { author: "support", body: ANSWER, send_key: expect.any(String) },
      ]);
      expect((await s.ticket(id)).last_message_at).toBe(messages[1]?.created_at);
      await s.rests();
      expect(await answerRows(s)).toMatchObject([
        { key: `answer:${messages[1]?.id}`, message_id: messages[1]?.id, state: "sent", tries: 1 },
      ]);
      const emails = sentTo(s, "host@example.test");
      expect(emails).toHaveLength(1);
      const words = contentOf(emails[0] ?? { from: "", to: "", subject: "" });
      expect(words).toContain(DEFAULTS.SUPPORT_HOST_ORIGIN);
      expect([QUESTION, ANSWER].filter((text) => words.includes(text))).toEqual([]);
      expect(ticketsOn(await s.owner.open(ROUTES.waiting))).toEqual([]);
      expect(await s.cire.call("read", { ...HOST, ticket: id })).toMatchObject({
        ok: true,
        ticket: { id, status: "answered" },
        messages: [
          { author: "customer", text: QUESTION },
          { author: "support", text: ANSWER },
        ],
      });
    }));

  test("S3: a signed-out person's email holds the answer and the reference, and none of their own words", () =>
    scenario("S3 the emailed answer", async (s) => {
      await s.seed(
        { id: "ticket_guest", sender: "guest", replyTo: "guest@example.test" },
        { id: "ticket_vendor", sender: "vendor", profile: "usr_v", replyTo: "vendor@example.test" },
        { id: "ticket_account", sender: "account", profile: "usr_m", replyTo: "me@example.test" },
        { id: "ticket_quiet" },
      );
      for (const id of ["ticket_guest", "ticket_vendor", "ticket_account", "ticket_quiet"]) {
        await answer(s, id);
      }
      await s.rests();
      const [guest] = sentTo(s, "guest@example.test").map(contentOf);
      expect(guest).toContain(ANSWER);
      expect(guest).toContain(String((await s.ticket("ticket_guest")).reference));
      expect(guest).not.toContain(QUESTION);
      const [vendor] = sentTo(s, "vendor@example.test").map(contentOf);
      expect(vendor).toContain(DEFAULTS.SUPPORT_VENDOR_ORIGIN);
      expect(vendor).not.toContain(ANSWER);
      const [account] = sentTo(s, "me@example.test").map(contentOf);
      expect(account).toContain(DEFAULTS.SUPPORT_ACCOUNT_ORIGIN);
      expect(account).not.toContain(ANSWER);
      expect(await answerRows(s)).toHaveLength(3);
      expect(await s.ticket("ticket_quiet")).toMatchObject({ status: "answered" });
    }));

  test("S3: a form sent twice adds one answer and gets the same redirect both times, at once or after the person has written again", () =>
    scenario("S3 a second click", async (s) => {
      await s.seed({ id: TICKET, replyTo: "host@example.test" });
      const page = await s.owner.open(ticket(TICKET));
      const press = () => s.owner.press(page, answerTicket(TICKET), { [TEXT_FIELD]: ANSWER });
      const clicks = await Promise.all([press(), press(), press()]);
      expect(clicks.map(({ status }) => status)).toEqual([303, 303, 303]);
      expect(new Set(clicks.map(({ location }) => location)).size).toBe(1);
      await s.rests();
      expect(await s.messages(TICKET)).toHaveLength(2);
      expect(await answerRows(s)).toHaveLength(1);
      expect(sentTo(s, "host@example.test")).toHaveLength(1);

      expect(
        await s.cire.call("writeAgain", { ...MINE, sendKey: "key_again", text: "Still gone." }),
      ).toEqual(OK);
      const late = await press();
      expect([late.status, late.location]).toEqual([303, clicks[0]?.location ?? ""]);
      expect(await statusOf(s)).toBe("new");
      expect((await s.messages(TICKET)).map(({ author }) => author)).toEqual([
        "customer",
        "support",
        "customer",
      ]);
      expect(await answerRows(s)).toHaveLength(1);
    }));

  test("S3: an answered ticket and a closed one can each be answered again, and each answer is emailed", () =>
    scenario("S3 a second answer", async (s) => {
      await s.seed({ id: TICKET, replyTo: "host@example.test" });
      await answer(s, TICKET, "First answer.");
      await answer(s, TICKET, "Second answer.");
      expect(await statusOf(s)).toBe("answered");
      expect(await s.cire.call("close", MINE)).toEqual(OK);
      expect(await statusOf(s)).toBe("closed");
      await answer(s, TICKET, "Third answer.");
      expect(await statusOf(s)).toBe("answered");
      expect((await s.messages(TICKET)).map(({ body }) => body)).toEqual([
        QUESTION,
        "First answer.",
        "Second answer.",
        "Third answer.",
      ]);
      await s.rests();
      expect((await answerRows(s)).map(({ state }) => state)).toEqual(["sent", "sent", "sent"]);
    }));
});

describe("S3: reading", () => {
  const unread = async (s: Scenario) => {
    const listed = await s.cire.call("list", IN_PORTAL);
    return [
      await s.cire.call("unread", IN_PORTAL),
      listed.ok ? listed.tickets.map((row) => row.unread) : listed,
    ];
  };

  test("S3: an answer is unread until it is read, a second reading keeps the first time, and a later answer is unread again", () =>
    scenario("S3 read", async (s) => {
      await s.seed({ id: TICKET });
      const read = () => s.cire.call("read", MINE);
      expect(await read()).toMatchObject({ ok: true, messages: [{ text: QUESTION }] });
      expect(await unread(s)).toEqual([{ ok: true, count: 0 }, [false]]);
      await answer(s);
      expect(await unread(s)).toEqual([{ ok: true, count: 1 }, [true]]);

      expect(await read()).toMatchObject({ ok: true, messages: [{}, { text: ANSWER }] });
      expect(await unread(s)).toEqual([{ ok: true, count: 0 }, [false]]);
      const { read_at: first } = await s.ticket(TICKET);
      expect(first).toEqual(expect.any(Number));
      await s.execute("UPDATE tickets SET read_at = read_at - 5");
      expect(await read()).toMatchObject({ ok: true });
      expect((await s.ticket(TICKET)).read_at).toBe(Number(first) - 5);

      await answer(s, TICKET, "One more thing.");
      expect(await statusOf(s)).toBe("answered");
      expect((await s.ticket(TICKET)).read_at).toBeNull();
      expect(await unread(s)).toEqual([{ ok: true, count: 1 }, [true]]);
    }));

  test("S3: an answer that is not read stays unread when the person closes the ticket or writes again, and reading it then is enough", () =>
    scenario("S3 unread whatever the status", async (s) => {
      await s.seed({ id: TICKET }, { id: "ticket_unanswered", status: "closed" });
      const read = () => s.cire.call("read", MINE);
      const states = async () => [await statusOf(s), ...(await unread(s))];
      await answer(s);
      expect(await s.cire.call("close", MINE)).toEqual(OK);
      expect(await states()).toEqual(["closed", { ok: true, count: 1 }, [true, false]]);
      expect(await read()).toMatchObject({ ok: true });
      expect(await states()).toEqual(["closed", { ok: true, count: 0 }, [false, false]]);

      await answer(s, TICKET, "One more thing.");
      const again = { ...MINE, sendKey: "key_again", text: "Still gone." };
      expect(await s.cire.call("writeAgain", again)).toEqual(OK);
      expect(await states()).toEqual(["new", { ok: true, count: 1 }, [true, false]]);
      expect(await read()).toMatchObject({ ok: true });
      expect(await states()).toEqual(["new", { ok: true, count: 0 }, [false, false]]);
    }));

  test("S3: a ticket is given back whole, and a list holds the newest 50 with the latest first", () =>
    scenario("S3 list", async (s) => {
      const about = {
        page: "guests",
        subject: { id: "wed_1", name: "Ana & Ben" },
        reason: "plan_full",
      } as const;
      const opened = await s.open({ about, text: QUESTION });
      expect(opened).toMatchObject({ ok: true });
      if (!opened.ok) return;
      const { created_at: at } = await s.ticket(opened.id);
      const shown = {
        id: opened.id,
        reference: opened.reference,
        sender: "host",
        status: "new",
        about,
        createdAt: at,
        lastMessageAt: at,
      };
      expect(await s.cire.call("list", IN_PORTAL)).toEqual({
        ok: true,
        tickets: [{ ...shown, unread: false }],
      } as never);
      const [message] = await s.messages(opened.id);
      expect(await s.cire.call("read", { ...HOST, ticket: opened.id })).toEqual({
        ok: true,
        ticket: shown,
        messages: [{ id: message?.id, author: "customer", text: QUESTION, createdAt: at }],
      } as never);

      const older = Array.from({ length: 51 }, (_, place) => ({
        id: `ticket_old_${place}`,
        lastMessageAt: now() - HOUR - place * MINUTE,
      }));
      await s.seed(...older.toReversed());
      const listed = await s.cire.call("list", IN_PORTAL);
      expect(listed.ok && listed.tickets.map(({ id }) => id)).toEqual([
        opened.id,
        ...older.slice(0, 49).map(({ id }) => id),
      ]);
    }));
});

describe("S3: writing again", () => {
  test("S3: writing again puts an answered, a closed and a waiting ticket back in the owner's list, and the owner is emailed", () =>
    scenario("S3 write again", async (s) => {
      await s.seed(
        { id: "ticket_answered", status: "answered", messages: [{}, { author: "support" }] },
        { id: "ticket_closed", status: "closed" },
        { id: "ticket_waiting" },
      );
      expect((await s.owner.open(ROUTES.waiting)).status).toBe(200);
      for (const id of ["ticket_answered", "ticket_closed", "ticket_waiting"]) {
        const sent = { ...HOST, ticket: id, sendKey: "key_again", text: "  Still broken. " };
        expect(await s.cire.call("writeAgain", sent)).toEqual(OK);
        const row = await s.ticket(id);
        const messages = await s.messages(id);
        expect(row.status).toBe("new");
        expect(messages.at(-1)).toMatchObject({
          author: "customer",
          body: "Still broken.",
          send_key: "key_again",
          created_at: row.last_message_at,
        });
        expect(messages.at(-1)?.id).not.toBe("key_again");
      }
      const waiting = ticketsOn(await s.owner.open(ROUTES.waiting));
      expect(waiting.toSorted()).toEqual(["ticket_answered", "ticket_closed", "ticket_waiting"]);
      await s.rests();
      const [first] = await s.rows("outbox");
      expect(first).toMatchObject({ kind: "owner_tickets", state: "sent" });
    }));

  test("S3: a message sent again with words that would be refused answers as the first did, and adds nothing", () =>
    scenario("S3 write again, sent short", async (s) => {
      await s.seed({ id: TICKET });
      const again = { ...MINE, sendKey: "key_again", text: "Still broken." };
      expect(await s.cire.call("writeAgain", { ...again, text: " " })).toEqual(BAD_REQUEST);
      expect(await s.cire.call("writeAgain", again)).toEqual(OK);
      await s.rests();
      const before = await s.everything();
      expect(await s.cire.call("writeAgain", { ...again, text: " " })).toEqual(OK);
      expect(await s.cire.call("writeAgain", { ...again, sendKey: "key_more", text: " " })).toEqual(
        BAD_REQUEST,
      );
      expect(
        await s.cire.call("writeAgain", { ...again, profile: "usr_other", text: " " }),
      ).toEqual(BAD_REQUEST);
      expect(await s.everything()).toEqual(before);
    }));

  test("S3: a message sent again after the owner answered adds nothing and does not reopen the ticket, and one sent again before does not either", () =>
    scenario("S3 write again, retried", async (s) => {
      await s.seed({ id: TICKET, status: "answered", messages: [{}, { author: "support" }] });
      const again = { ...MINE, sendKey: "key_again", text: "Still broken." };
      const write = () => s.cire.call("writeAgain", again);
      expect(await Promise.all([write(), write(), write()])).toEqual([OK, OK, OK]);
      expect(await write()).toEqual(OK);
      expect(await statusOf(s)).toBe("new");
      expect(await s.messages(TICKET)).toHaveLength(3);

      await answer(s);
      await s.rests();
      const before = await s.everything();
      expect(before.tickets).toMatchObject([{ status: "answered" }]);
      expect(await write()).toEqual(OK);
      expect(await s.everything()).toEqual(before);

      expect(await s.cire.call("writeAgain", { ...again, sendKey: "key_more" })).toEqual(OK);
      expect(await statusOf(s)).toBe("new");
      expect(await s.messages(TICKET)).toHaveLength(5);
    }));
});

describe("S2: five hundred messages in one ticket", () => {
  const written = (count: number, author: "customer" | "support") =>
    Array.from({ length: count }, () => ({ author, createdAt: now() - 40 * DAY }));

  test("S2: a person's 500th message in a ticket is taken and the 501st is not, whatever support has written there, and support can still answer", () =>
    scenario("S2 a full ticket", async (s) => {
      await s.seed({
        id: TICKET,
        createdAt: now() - 40 * DAY,
        messages: [...written(499, "customer"), ...written(20, "support")],
      });
      const write = (sendKey: string, over = {}) =>
        s.cire.call("writeAgain", { ...MINE, sendKey, text: "Still gone.", ...over });
      expect(await write("key_last")).toEqual(OK);
      await s.rests();
      const before = await s.everything();
      expect(await write("key_over")).toEqual(TICKET_FULL);
      expect(await write("key_last")).toEqual(OK);
      expect(await write("key_other", { profile: "usr_other" })).toEqual(NOT_FOUND);
      expect(await s.everything()).toEqual(before);

      await answer(s);
      expect(await write("key_after")).toEqual(TICKET_FULL);
      expect(await statusOf(s)).toBe("answered");
      expect(await s.open()).toMatchObject(OK);
    }));

  test("S2: a full ticket says so on a day whose messages are used up too", () =>
    scenario("S2 a full ticket on a full day", async (s) => {
      const today = Array.from({ length: 10 }, () => ({ createdAt: dayStart() }));
      await s.seed({
        id: TICKET,
        createdAt: now() - 40 * DAY,
        lastMessageAt: dayStart(),
        messages: [...written(490, "customer"), ...today],
      });
      expect(await s.open()).toEqual(TOO_MANY);
      expect(
        await s.cire.call("writeAgain", { ...MINE, sendKey: "key_over", text: "Still gone." }),
      ).toEqual(TICKET_FULL);
    }));
});

describe("S3: when a ticket last had a message", () => {
  test("S3: a message or an answer stamped before the ticket's last one leaves that time where it is", () =>
    scenario("S3 the last message's time", async (s) => {
      const ahead = now() + 10 * MINUTE;
      await s.seed({
        id: TICKET,
        status: "answered",
        messages: [{}, { author: "support" }],
        lastMessageAt: ahead,
      });
      expect(
        await s.cire.call("writeAgain", { ...MINE, sendKey: "key_again", text: "Still gone." }),
      ).toEqual(OK);
      expect(await s.ticket(TICKET)).toMatchObject({ status: "new", last_message_at: ahead });
      await answer(s);
      expect(await s.ticket(TICKET)).toMatchObject({ status: "answered", last_message_at: ahead });
    }));
});

describe("S3: closing", () => {
  test("S3: the person closes a waiting ticket and an answered one, and closing twice changes nothing", () =>
    scenario("S3 closed by the person", async (s) => {
      await s.seed(
        { id: "ticket_waiting" },
        { id: "ticket_answered", status: "answered", messages: [{}, { author: "support" }] },
        { id: "ticket_kept" },
      );
      for (const id of ["ticket_waiting", "ticket_answered"]) {
        expect(await s.cire.call("close", { ...HOST, ticket: id })).toEqual(OK);
        expect(await s.ticket(id)).toMatchObject({ status: "closed" });
      }
      const before = await s.everything();
      expect(await s.cire.call("close", { ...HOST, ticket: "ticket_waiting" })).toEqual(OK);
      expect(await s.everything()).toEqual(before);
      expect(ticketsOn(await s.owner.open(ROUTES.waiting))).toEqual(["ticket_kept"]);
    }));

  test("S3: the owner closes a waiting ticket and an answered one, and closing twice changes nothing", () =>
    scenario("S3 closed by the owner", async (s) => {
      await s.seed(
        { id: "ticket_waiting" },
        { id: "ticket_answered", status: "answered", messages: [{}, { author: "support" }] },
      );
      for (const id of ["ticket_waiting", "ticket_answered"]) {
        const page = await s.owner.open(ticket(id));
        await expectTaken(s, await s.owner.press(page, closeTicket(id)));
        expect(await s.ticket(id)).toMatchObject({ status: "closed" });
        const before = await s.everything();
        await expectTaken(s, await s.owner.press(page, closeTicket(id)));
        expect(await s.everything()).toEqual(before);
      }
    }));
});

describe("S3: the owner's list", () => {
  test("S3: it holds the waiting tickets alone, the longest waiting first, 50 a page", () =>
    scenario("S3 the waiting list", async (s) => {
      const waiting = Array.from({ length: 53 }, (_, place) => ({
        id: `ticket_${place}`,
        product: place % 2 === 0 ? ("cire" as const) : ("musubi" as const),
        createdAt: now() - 60 * HOUR,
        lastMessageAt: now() - HOUR + place * MINUTE,
        waitingSince: now() - 2 * HOUR - place * MINUTE,
      }));
      await s.seed(
        ...waiting,
        { id: "ticket_done", status: "answered", messages: [{}, { author: "support" }] },
        { id: "ticket_over", status: "closed" },
      );
      const order = waiting.map(({ id }) => id).toReversed();
      const first = await s.owner.open(ROUTES.waiting);
      expect(ticketsOn(first)).toEqual(order.slice(0, 50));
      const onward = linksOf(first).filter((link) => link.startsWith("/?"));
      expect(new Set(onward).size).toBe(1);
      expect(ticketsOn(await s.owner.open(onward[0] ?? ""))).toEqual(order.slice(50));
    }));

  const timesOn = ({ document }: Page) =>
    [...document.querySelectorAll("main time")].map((time) => time.getAttribute("datetime"));

  test("S3: writing again while a ticket waits keeps its place and its time, in the list and in a limit's group, and after an answer it waits from then on", () =>
    scenario("S3 how long a ticket has waited", async (s) => {
      const day = dayFromNow(0);
      const limit = ROUTES.limit("cire_mail", day);
      const [early, late] = [now() - 3 * HOUR, now() - 2 * HOUR];
      await s.seed(
        { id: "ticket_early", createdAt: early },
        { id: "ticket_late", createdAt: late },
        { id: "grouped_early", createdAt: early, limitDay: day },
        { id: "grouped_late", createdAt: late, limitDay: day },
      );
      const write = async (id: string, sendKey: string) =>
        expect(
          await s.cire.call("writeAgain", { ...HOST, ticket: id, sendKey, text: "Any news?" }),
        ).toEqual(OK);
      await write("ticket_early", "key_1");
      await write("grouped_early", "key_2");
      const list = await s.owner.open(ROUTES.waiting);
      expect(ticketsOn(list)).toEqual(["ticket_early", "ticket_late"]);
      expect(timesOn(list)).toEqual([early, early, late].map((at) => epochMillisecondsToIso(at)));
      expect(ticketsOn(await s.owner.open(limit))).toEqual(["grouped_early", "grouped_late"]);

      await answer(s, "ticket_early");
      await write("ticket_early", "key_3");
      expect(ticketsOn(await s.owner.open(ROUTES.waiting))).toEqual([
        "ticket_late",
        "ticket_early",
      ]);
      await write("ticket_late", "key_4");
      expect(ticketsOn(await s.owner.open(ROUTES.waiting))).toEqual([
        "ticket_late",
        "ticket_early",
      ]);
    }));

  test("S3: a GET of a path that only takes a POST goes to its page, and an unknown ticket or limit is a 404", () =>
    scenario("S3 back from a sign-in", async (s) => {
      await s.seed({ id: TICKET, limitDay: "2026-12-30" });
      await s.owner.open(ticket(TICKET));
      const limit = ["cire_mail", "2026-12-30"] as const;
      for (const [path, page] of [
        [answerTicket(TICKET), ticket(TICKET)],
        [closeTicket(TICKET), ticket(TICKET)],
        [ROUTES.answerLimit(...limit), ROUTES.limit(...limit)],
        [ROUTES.clearLimit(...limit), ROUTES.limit(...limit)],
      ] as const) {
        const { status, location } = await s.owner.get(path);
        expect([path, [302, 303].includes(status), location]).toEqual([path, true, page]);
      }
      for (const path of [
        ticket("ticket_none"),
        deleteTicket("ticket_none"),
        ROUTES.limit("cire_post", "2026-12-30"),
        ROUTES.limit("cire_mail", "today"),
        "/no-such-page",
      ]) {
        expect([path, (await s.owner.get(path)).status]).toEqual([path, 404]);
      }
    }));

  test("S3: a request of a kind a path does not take is refused, and told the kinds it takes", () =>
    scenario("S3 the wrong method", async (s) => {
      const day = dayFromNow(0);
      await s.seed({ id: TICKET, limitDay: day });
      const before = await s.everything();
      const limit = ["cire_mail", day] as const;
      const token = await s.support.access.token();
      const kinds = async (method: string, path: string) => {
        const headers = {
          origin: DEFAULTS.SUPPORT_INBOX_ORIGIN,
          "content-type": "application/x-www-form-urlencoded",
        };
        const answered = await s.support.inbox(path, { method, headers, body: "" }, token);
        await answered.arrayBuffer();
        return [method, path, answered.status, answered.headers.get("allow")];
      };
      for (const path of [ROUTES.waiting, ROUTES.style, ticket(TICKET), ROUTES.limit(...limit)]) {
        for (const method of ["POST", "PUT"]) {
          expect(await kinds(method, path)).toEqual([method, path, 405, "GET, HEAD"]);
        }
      }
      for (const path of [
        ROUTES.search,
        answerTicket(TICKET),
        closeTicket(TICKET),
        deleteTicket(TICKET),
        ROUTES.answerLimit(...limit),
        ROUTES.clearLimit(...limit),
      ]) {
        expect(await kinds("PUT", path)).toEqual(["PUT", path, 405, "GET, HEAD, POST"]);
      }
      expect(await s.everything()).toEqual(before);
    }));
});

const LATE = "Never mind, the page came back.";

const writeLate = (s: Scenario, createdAt: number) =>
  s.seedMessage(TICKET, { id: "message_late", body: LATE, createdAt });

describe("S4: a message the owner has not seen", () => {
  test("S4: an answer is refused when a message was committed after the page was drawn, even one stamped before the newest on it, and the typed text stays", () =>
    scenario("S4 a late message", async (s) => {
      const drawn = now() - HOUR;
      await s.seed({
        id: TICKET,
        replyTo: "host@example.test",
        createdAt: drawn,
        messages: [{ createdAt: drawn }, { createdAt: drawn + MINUTE }],
        lastMessageAt: drawn + MINUTE,
      });
      const page = await s.owner.open(ticket(TICKET));
      await writeLate(s, drawn + 1);
      const before = await s.everything();

      const stale = await s.owner.press(page, answerTicket(TICKET), { [TEXT_FIELD]: ANSWER });
      expect(stale.status).toBe(409);
      expect(await s.everything()).toEqual(before);
      expect(typedIn(stale, answerTicket(TICKET), TEXT_FIELD)).toBe(ANSWER);
      expect(wordsOf(stale)).toContain(LATE);

      await expectTaken(s, await s.owner.press(stale, answerTicket(TICKET)));
      expect((await s.messages(TICKET)).at(-1)).toMatchObject({ author: "support", body: ANSWER });
      expect(await statusOf(s)).toBe("answered");
      await s.rests();
      expect(sentTo(s, "host@example.test")).toHaveLength(1);
    }));

  test("S4: an answer is taken when the message was committed before the page was drawn, even one stamped before another", () =>
    scenario("S4 a message in time", async (s) => {
      const drawn = now() - HOUR;
      await s.seed({
        id: TICKET,
        createdAt: drawn,
        messages: [{ createdAt: drawn }, { createdAt: drawn + MINUTE }],
        lastMessageAt: drawn + MINUTE,
      });
      await writeLate(s, drawn + 1);
      await answer(s);
      expect(await statusOf(s)).toBe("answered");
      expect(await s.messages(TICKET)).toHaveLength(4);
    }));

  test("S4: the same holds for a message the person sends through the product", () =>
    scenario("S4 written again", async (s) => {
      await s.seed({ id: TICKET });
      const page = await s.owner.open(ticket(TICKET));
      expect(await s.cire.call("writeAgain", { ...MINE, sendKey: "key_late", text: LATE })).toEqual(
        OK,
      );
      const stale = await s.owner.press(page, answerTicket(TICKET), { [TEXT_FIELD]: ANSWER });
      expect(stale.status).toBe(409);
      expect(typedIn(stale, answerTicket(TICKET), TEXT_FIELD)).toBe(ANSWER);
      expect(wordsOf(stale)).toContain(LATE);
      expect(await s.messages(TICKET)).toHaveLength(2);
      expect(await statusOf(s)).toBe("new");
    }));

  const LATER: readonly (readonly [string, (s: Scenario) => Promise<Page>, string])[] = [
    ["close", (s) => s.owner.open(ticket(TICKET)), closeTicket(TICKET)],
    ["delete", (s) => s.owner.open(deleteTicket(TICKET)), deleteTicket(TICKET)],
  ];

  test.each(LATER)(
    "S4: a %s is refused when a message was committed after its page was drawn, and taken when it was committed before",
    (name, draw, to) =>
      scenario(`S4 a ${name}`, async (s) => {
        const drawn = now() - HOUR;
        await s.seed({ id: TICKET, createdAt: drawn });
        const page = await draw(s);
        await writeLate(s, drawn - 1);
        const before = await s.everything();
        const stale = await s.owner.press(page, to);
        expect(stale.status).toBe(409);
        expect(wordsOf(stale)).toContain(LATE);
        expect(await s.everything()).toEqual(before);

        const fresh = await draw(s);
        expect((await s.owner.press(fresh, to)).status).toBe(303);
        expect(await statusOf(s)).toBe(name === "close" ? "closed" : "gone");
      }),
  );
});

describe("S8: deleting a ticket", () => {
  test("S8: it goes with its messages and its emails, asks first, and leaves every other ticket", () =>
    scenario("S8", async (s) => {
      const id = await s.opened({
        text: "Please forget the lilac tent.",
        replyTo: "me@example.test",
      });
      const { reference } = await s.ticket(id);
      await s.seedWaitingAnswers({ id: "ticket_other", replyTo: "other@example.test" });
      s.email.always("me@example.test", { kind: "refused", code: "E_RECIPIENT_NOT_ALLOWED" });
      s.email.always("other@example.test", { kind: "refused", code: "E_RECIPIENT_NOT_ALLOWED" });
      await answer(s, id, "The lilac tent is forgotten.");
      await s.rests();
      expect(await answerRows(s)).toHaveLength(2);

      const page = await s.owner.open(ticket(id));
      expect(linksOf(page)).toContain(deleteTicket(id));
      const asks = await s.owner.open(deleteTicket(id));
      expect(await s.messages(id)).toHaveLength(2);
      await expectTaken(s, await s.owner.press(asks, deleteTicket(id)));

      expect(await s.messages(id)).toEqual([]);
      for (const gone of [id, String(reference), "lilac tent", "me@example.test"]) {
        expect([gone, await s.columnsHolding(gone)]).toEqual([gone, []]);
      }
      expect(await s.ticket("ticket_other")).toMatchObject({ status: "answered" });
      expect(await s.messages("ticket_other")).toHaveLength(2);
      expect(await answerRows(s)).toMatchObject([
        { key: `answer:${messageOf("ticket_other", 2)}`, state: "pending" },
      ]);
      expect((await s.owner.get(ticket(id))).status).toBe(404);
      expect(await s.cire.call("read", { ...HOST, ticket: id })).toEqual(refused("not_found"));
      const twice = await s.owner.press(asks, deleteTicket(id));
      expect(twice.status).toBeLessThan(500);
      expect(await s.rows("tickets")).toHaveLength(1);
    }));
});
