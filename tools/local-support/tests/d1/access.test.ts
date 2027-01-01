import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type {
  CireSupportCalls,
  ExportRowsAnswer,
  MusubiSupportCalls,
} from "@musubi/support/contract";

import type { Outcome } from "../../src/runner";
import { ROUTES, TEXT_FIELD } from "./support/inbox";
import { BAD_REQUEST, NOT_FOUND, OK, refused, scenario, type Scenario } from "./support/scenario";
import { messageOf, referenceOf, type SeededTicket } from "./support/seeds";
import { dayFromNow, HOUR, now } from "./support/time";

setDefaultTimeout(240_000);

const NOT_A_METHOD = /does not implement the method/;

const ALIKE = ["open", "openSignedOut", "list", "read", "writeAgain", "close", "unread", "status"];

const CIRE_ONLY = [
  "raiseLimit",
  "limit",
  "forgetPeople",
  "forgetSubjects",
] as const satisfies readonly Exclude<keyof CireSupportCalls, keyof MusubiSupportCalls>[];
const MUSUBI_ONLY = ["exportRows", "forget", "tidy", "health"] as const satisfies readonly Exclude<
  keyof MusubiSupportCalls,
  keyof CireSupportCalls
>[];

const OWNERS_OWN = [
  "waiting",
  "ticketById",
  "group",
  "answerTicket",
  "answerGroup",
  "closeTicket",
  "deleteTicket",
  "clearLimit",
  "search",
  "sendWaiting",
];

const FOR: Readonly<Record<string, unknown>> = {
  raiseLimit: { kind: "cire_mail", day: dayFromNow(0), cap: 100 },
  limit: { day: dayFromNow(0) },
  forgetPeople: { people: [{ profile: "usr_none", before: 0 }] },
  forgetSubjects: { ids: ["wed_none"] },
  exportRows: { profiles: ["usr_none"] },
  forget: { profiles: ["usr_none"] },
};

const lacks = (outcome: Outcome<unknown>) => "threw" in outcome && NOT_A_METHOD.test(outcome.threw);

describe("S12: what one class cannot do", () => {
  test("S12: every method of one class alone answers on it, and is no method on the other", () =>
    scenario("S12 methods", async (s) => {
      const reach = (of: "cire" | "musubi", methods: readonly string[]) =>
        Promise.all(
          methods.map(async (method) => ({
            method,
            outcome: await s.support[of].attempt(method, FOR[method] ?? { profile: "usr_none" }),
          })),
        );
      const own = [...(await reach("cire", CIRE_ONLY)), ...(await reach("musubi", MUSUBI_ONLY))];
      expect(own.map(({ method, outcome }) => [method, outcome])).toEqual(
        own.map(({ method }) => [method, { answer: expect.objectContaining(OK) }]),
      );
      const shared = [...(await reach("cire", ALIKE)), ...(await reach("musubi", ALIKE))];
      expect(shared.filter(({ outcome }) => "threw" in outcome)).toEqual([]);

      const other = [
        ...(await reach("cire", [...MUSUBI_ONLY, ...OWNERS_OWN])),
        ...(await reach("musubi", [...CIRE_ONLY, ...OWNERS_OWN])),
      ];
      expect(other.filter(({ outcome }) => !lacks(outcome)).map(({ method }) => method)).toEqual(
        [],
      );
    }));
});

const asRead = (id: string, over: Partial<SeededTicket>): SeededTicket => ({
  id,
  status: "answered",
  messages: [{}, { author: "support" }],
  ...over,
});

describe("S12: another's ticket", () => {
  test("S12: another person's ticket, another product's and a signed-out one's answer the same bytes as one that does not exist, and nothing is written", () =>
    scenario("S12 not found", async (s) => {
      await s.seed(
        asRead("ticket_mine", {}),
        asRead("ticket_theirs", { profile: "usr_other" }),
        asRead("ticket_musubi", { sender: "account" }),
        asRead("ticket_guest", { sender: "guest" }),
        asRead("ticket_out", { sender: "signed_out" }),
        asRead("ticket_musubi_out", { sender: "signed_out", product: "musubi" }),
      );
      const asked = (method: string, ticket: string) => ({
        profile: "usr_host",
        ticket,
        ...(method === "writeAgain" ? { sendKey: `key_${ticket}`, text: "Hello?" } : {}),
      });
      const METHODS = ["read", "writeAgain", "close"];
      for (const method of METHODS) {
        expect(await s.support.cire.attempt(method, asked(method, "ticket_mine"))).toEqual({
          answer: expect.objectContaining(OK),
        });
        await s.rests();
        expect(await s.support.musubi.attempt(method, asked(method, "ticket_musubi"))).toEqual({
          answer: expect.objectContaining(OK),
        });
      }
      await s.rests();
      await s.execute("UPDATE tickets SET status = 'answered', read_at = NULL");
      const before = await s.everything();

      const bytes = async (of: "cire" | "musubi", method: string, ticket: string) =>
        JSON.stringify(await s.support[of].attempt(method, asked(method, ticket)));
      const found: [string, string][] = [];
      for (const method of METHODS) {
        for (const [of, others] of [
          ["cire", ["ticket_theirs", "ticket_musubi", "ticket_guest", "ticket_out"]],
          ["musubi", ["ticket_mine", "ticket_theirs", "ticket_guest", "ticket_musubi_out"]],
        ] as const) {
          const missing = await bytes(of, method, "ticket_none");
          expect(missing).toBe(JSON.stringify({ answer: NOT_FOUND }));
          for (const ticket of others) {
            const answer = await bytes(of, method, ticket);
            if (answer !== missing) found.push([`${of}.${method} ${ticket}`, answer]);
          }
        }
      }
      expect(found).toEqual([]);
      const used = asked("writeAgain", "ticket_mine");
      expect(await s.support.cire.attempt("writeAgain", used)).toEqual({ answer: OK });
      expect(await s.support.cire.attempt("writeAgain", { ...used, profile: "usr_other" })).toEqual(
        { answer: NOT_FOUND },
      );
      expect(await s.everything()).toEqual(before);
    }));

  test("S12: a list and an unread count hold the person's own tickets in that product alone", () =>
    scenario("S12 lists", async (s) => {
      await s.seed(
        asRead("ticket_mine", {}),
        asRead("ticket_theirs", { profile: "usr_other" }),
        asRead("ticket_musubi", { sender: "account" }),
        asRead("ticket_guest", { sender: "guest" }),
        asRead("ticket_closed", { status: "closed", lastMessageAt: now() - 2 * HOUR }),
        asRead("ticket_again", {
          status: "new",
          lastMessageAt: now() - 3 * HOUR,
          messages: [{}, { author: "support" }, {}],
        }),
        asRead("ticket_seen", { readAt: now(), lastMessageAt: now() - 4 * HOUR }),
        { id: "ticket_unanswered", lastMessageAt: now() - 5 * HOUR },
      );
      const listed = async (of: "cire" | "musubi", profile: string) => {
        const [answer, unread] =
          of === "cire"
            ? [
                await s.cire.call("list", { profile, sender: "host" }),
                await s.cire.call("unread", { profile, sender: "host" }),
              ]
            : [
                await s.musubi.call("list", { profile }),
                await s.musubi.call("unread", { profile }),
              ];
        return [answer.ok && answer.tickets.map(({ id }) => id), unread];
      };
      expect(await listed("cire", "usr_host")).toEqual([
        ["ticket_mine", "ticket_closed", "ticket_again", "ticket_seen", "ticket_unanswered"],
        { ok: true, count: 3 },
      ]);
      expect(await listed("musubi", "usr_host")).toEqual([
        ["ticket_musubi"],
        { ok: true, count: 1 },
      ]);
      expect(await listed("cire", "usr_none")).toEqual([[], { ok: true, count: 0 }]);
      for (const profile of [null, "", undefined]) {
        const asked = { profile, sender: "host" };
        expect(await s.support.cire.attempt("list", asked)).toEqual({ answer: BAD_REQUEST });
        expect(await s.support.cire.attempt("read", { profile, ticket: "ticket_guest" })).toEqual({
          answer: BAD_REQUEST,
        });
      }
    }));
});

describe("S12: a person who is a host and a vendor", () => {
  test("S12: an answer to their vendor ticket lights the vendor portal alone, and each portal lists its own tickets", () =>
    scenario("S12 two portals", async (s) => {
      await s.seed({ id: "ticket_host" }, { id: "ticket_vendor", sender: "vendor" });
      const page = await s.owner.open(ROUTES.ticket("ticket_vendor"));
      const to = ROUTES.answerTicket("ticket_vendor");
      expect((await s.owner.press(page, to, { [TEXT_FIELD]: "It is fixed." })).status).toBe(303);
      const portal = async (sender: "host" | "vendor") => {
        const asked = { profile: "usr_host", sender };
        const listed = await s.cire.call("list", asked);
        return [
          listed.ok && listed.tickets.map(({ id, unread }) => [id, unread]),
          await s.cire.call("unread", asked),
        ];
      };
      expect(await portal("host")).toEqual([[["ticket_host", false]], { ok: true, count: 0 }]);
      expect(await portal("vendor")).toEqual([[["ticket_vendor", true]], { ok: true, count: 1 }]);
      for (const sender of [undefined, "guest", "account"]) {
        for (const method of ["list", "unread"]) {
          const asked = { profile: "usr_host", sender };
          expect([sender, await s.support.cire.attempt(method, asked)]).toEqual([
            sender,
            { answer: BAD_REQUEST },
          ]);
        }
      }
    }));
});

describe("S13: forgetting", () => {
  const FORGOTTEN = "usr_forgotten";
  const seedPeople = async (s: Scenario) => {
    await s.seedWaitingAnswers(
      {
        id: "ticket_cire",
        profile: FORGOTTEN,
        replyTo: "gone@example.test",
        subject: { kind: "wedding", id: "wed_kept", name: "Kept" },
      },
      { id: "ticket_musubi", sender: "account", profile: FORGOTTEN, replyTo: "gone@example.test" },
      { id: "ticket_other", profile: "usr_other", replyTo: "other@example.test" },
    );
    s.leaves(...["ticket_musubi", "ticket_other"].map((id) => `answer:${messageOf(id, 2)}`));
    expect(await s.columnsHolding(FORGOTTEN)).toEqual(["tickets.profile_id"]);
  };
  const left = async (s: Scenario) => ({
    tickets: (await s.rows("tickets")).map(({ id }) => id),
    messages: [...new Set((await s.rows("messages")).map(({ ticket_id }) => ticket_id))],
    outbox: (await s.rows("outbox")).map(({ key }) => key),
  });
  const kept = (...ids: string[]) => ({
    tickets: ids,
    messages: ids,
    outbox: ids.map((id) => `answer:${id}_message_2`),
  });

  test("S13: forget deletes a person's tickets in every product, with their messages and emails, and no one else's", () =>
    scenario("S13 forget", async (s) => {
      await seedPeople(s);
      const people = { profiles: [FORGOTTEN, "usr_none"] };
      expect(await s.musubi.call("forget", people)).toEqual(OK);
      expect(await left(s)).toEqual(kept("ticket_other"));
      for (const text of [FORGOTTEN, "gone@example.test", "ticket_cire", "ticket_musubi"]) {
        expect([text, await s.columnsHolding(text)]).toEqual([text, []]);
      }
      expect(await s.musubi.call("forget", people)).toEqual(OK);
      expect(await s.musubi.call("forget", { profiles: [] })).toEqual(OK);
      expect(await left(s)).toEqual(kept("ticket_other"));
    }));

  test("S13: forgetPeople deletes a person's Cire tickets, and keeps their Musubi ones", () =>
    scenario("S13 forgetPeople", async (s) => {
      await seedPeople(s);
      const people = [{ profile: FORGOTTEN, before: now() }];
      expect(await s.cire.call("forgetPeople", { people })).toEqual(OK);
      expect(await s.cire.call("forgetPeople", { people: [] })).toEqual(OK);
      expect(await left(s)).toEqual(kept("ticket_musubi", "ticket_other"));
      expect(await s.columnsHolding("ticket_cire")).toEqual([]);
    }));

  test("S13: forgetSubjects takes the weddings and listings off every ticket that names them, and keeps the tickets", () =>
    scenario("S13 forgetSubjects", async (s) => {
      const wedding = { kind: "wedding", id: "wed_purged", name: "Purged & Gone" } as const;
      await s.seed(
        { id: "ticket_host", subject: wedding },
        { id: "ticket_guest", sender: "guest", subject: wedding },
        {
          id: "ticket_vendor",
          sender: "vendor",
          subject: { kind: "listing", id: "list_purged", name: "Purged Flowers" },
        },
        { id: "ticket_kept", subject: { kind: "wedding", id: "wed_kept", name: "Kept" } },
      );
      const named = ["wed_purged", "Purged & Gone", "list_purged", "Purged Flowers"];
      for (const text of named) {
        expect([text, (await s.columnsHolding(text)).length]).toEqual([text, 1]);
      }
      const ids = ["wed_purged", "list_purged", "wed_none"];
      expect(await s.cire.call("forgetSubjects", { ids })).toEqual(OK);
      for (const text of named) {
        expect([text, await s.columnsHolding(text)]).toEqual([text, []]);
      }
      expect(
        (await s.rows("tickets")).map(({ id, subject_kind, subject_id, status }) => [
          id,
          subject_kind,
          subject_id,
          status,
        ]),
      ).toEqual([
        ["ticket_host", "wedding", null, "new"],
        ["ticket_guest", "wedding", null, "new"],
        ["ticket_vendor", "listing", null, "new"],
        ["ticket_kept", "wedding", "wed_kept", "new"],
      ]);
      expect(await s.rows("messages")).toHaveLength(4);
      expect(
        await s.cire.call("read", { profile: "usr_host", ticket: "ticket_host" }),
      ).toMatchObject({ ok: true, ticket: { about: { page: "guests" } } });
    }));
});

describe("S14: exporting", () => {
  test("S14: 450 tickets of two people come in pages with no gap and no repeat, though many share a time and one goes between pages", () =>
    scenario("S14 pages", async (s) => {
      const at = now() - HOUR;
      const sender = (place: number) => (["host", "vendor", "account"] as const)[place % 3];
      const mine: SeededTicket[] = Array.from({ length: 450 }, (_, place) => ({
        id: `ticket_${(place * 7) % 450}`,
        sender: sender(place) ?? "host",
        profile: place % 5 === 0 ? "usr_second" : "usr_first",
        createdAt: at + Math.floor(place / 100),
        messages: [{ body: `Message ${place}` }],
      }));
      const others: SeededTicket[] = Array.from({ length: 30 }, (_, place) => ({
        id: `other_${place}`,
        ...(place % 2 === 0 ? { profile: "usr_other" } : { sender: "guest" as const }),
        createdAt: at,
      }));
      await s.seed(...others, ...mine);

      const profiles = ["usr_first", "usr_second", "usr_none"];
      const pages: string[][] = [];
      let after: string | null = null;
      do {
        const answer: ExportRowsAnswer = await s.support.musubi.call("exportRows", {
          profiles,
          ...(after === null ? {} : { after }),
        });
        expect(answer).toMatchObject({ ok: true, tickets: expect.any(Array) });
        if (!answer.ok) return;
        pages.push(answer.tickets.map(({ reference }) => reference));
        after = answer.next;
        if (pages.length === 1) {
          await s.execute("DELETE FROM tickets WHERE reference = ?", pages[0]?.at(-1) ?? "");
        }
      } while (after !== null && pages.length < 10);
      s.note(
        "the size of each page",
        pages.map(({ length }) => length),
      );
      expect(pages.map(({ length }) => length)).toEqual([200, 200, 50]);
      const expected = mine.map((_, place) => referenceOf(others.length + place + 1));
      expect(pages.flat().toSorted()).toEqual(expected.toSorted());
    }));

  test("S14: a page ends early when its messages are near what one call can carry, and no ticket is lost where it ends", () =>
    scenario("S14 pages by size", async (s) => {
      const letters = ["n".repeat(4000), "\u00e9".repeat(2000)];
      const mine: SeededTicket[] = Array.from({ length: 10 }, (_, place) => ({
        id: `ticket_${place}`,
        messages: Array.from({ length: 475 }, () => ({ body: letters[place % 2] })),
      }));
      for (const each of mine) await s.seed(each);

      const pages: string[][] = [];
      let after: string | null = null;
      do {
        const answer: ExportRowsAnswer = await s.support.musubi.call("exportRows", {
          profiles: ["usr_host"],
          ...(after === null ? {} : { after }),
        });
        expect(answer).toMatchObject({ ok: true });
        if (!answer.ok) return;
        expect(answer.tickets.map(({ messages }) => messages.length)).toEqual(
          answer.tickets.map(() => 475),
        );
        pages.push(answer.tickets.map(({ reference }) => reference));
        after = answer.next;
        if (pages.length === 1) {
          await s.execute("DELETE FROM tickets WHERE reference = ?", pages[0]?.at(-1) ?? "");
        }
      } while (after !== null && pages.length < 11);
      const sizes = pages.map(({ length }) => length);
      s.note("the size of each page", sizes);
      expect(sizes).toEqual([4, 4, 2]);
      expect(pages.flat()).toEqual(mine.map((_, place) => referenceOf(place + 1)));
      await s.execute("DELETE FROM tickets");
    }));

  test("S14: a ticket is exported with all it holds about the person, its messages in order, and no id of ours", () =>
    scenario("S14 one ticket", async (s) => {
      const at = now() - HOUR;
      await s.seed({
        id: "ticket_full",
        replyTo: "host@example.test",
        subject: { kind: "wedding", id: "wed_1", name: "Ana & Ben" },
        limitDay: dayFromNow(0),
        status: "answered",
        readAt: at + 9,
        createdAt: at,
        lastMessageAt: at + 2,
        messages: [
          { body: "Asked.", createdAt: at },
          { author: "support", body: "Answered.", createdAt: at + 2 },
        ],
      });
      const answer = await s.musubi.call("exportRows", { profiles: ["usr_host"] });
      expect(answer).toEqual({
        ok: true,
        tickets: [
          {
            reference: referenceOf(1),
            product: "cire",
            sender: "host",
            profile: "usr_host",
            replyTo: "host@example.test",
            status: "answered",
            about: {
              page: "guests",
              subject: { id: "wed_1", name: "Ana & Ben" },
              limit: { kind: "cire_mail", day: dayFromNow(0) },
            },
            createdAt: at,
            lastMessageAt: at + 2,
            readAt: at + 9,
            messages: [
              { author: "customer", text: "Asked.", createdAt: at },
              { author: "support", text: "Answered.", createdAt: at + 2 },
            ],
          },
        ],
        next: null,
      });
      expect(await s.musubi.call("exportRows", { profiles: ["usr_none"] })).toEqual({
        ok: true,
        tickets: [],
        next: null,
      });
    }));
});

describe("S11: support switched off", () => {
  test.each([["false"], [null]] as const)(
    "S11: with SUPPORT_ENABLED %p a customer is answered off, and the inbox, both of Cire's deletions, the alert, the export and the tidy-up all work",
    (flag) =>
      scenario(`S11 ${flag}`, async (s) => {
        const id = await s.opened({ replyTo: "host@example.test" });
        await s.seed(
          { id: "ticket_purged", profile: "usr_purged" },
          { id: "ticket_left", profile: "usr_left" },
          { id: "ticket_named", subject: { kind: "wedding", id: "wed_purged", name: "Purged" } },
        );
        await s.rests();
        await s.support.restart({ SUPPORT_ENABLED: flag });
        const day = dayFromNow(0);
        const ticket = { profile: "usr_host", ticket: id };
        const written = {
          sendKey: "key_off",
          text: "Hello?",
          about: { page: "help" },
          begunAt: now(),
        };
        const before = await s.everything();
        for (const of of ["cire", "musubi"] as const) {
          for (const [method, input] of [
            [
              "open",
              { ...written, profile: "usr_host", sender: of === "cire" ? "host" : "account" },
            ],
            ["openSignedOut", { ...written, sender: "signed_out", replyTo: "o@example.test" }],
            ["list", { profile: "usr_host", sender: "host" }],
            ["read", ticket],
            ["writeAgain", { ...ticket, sendKey: "key_off", text: "Hello?" }],
            ["close", ticket],
            ["unread", { profile: "usr_host", sender: "host" }],
            ["status", undefined],
          ] as const) {
            const outcome = await s.support[of].attempt(method, input);
            expect([of, method, outcome]).toEqual([of, method, { answer: refused("off") }]);
          }
        }
        expect(await s.cire.call("limit", { day })).toEqual(refused("off"));
        expect(await s.everything()).toEqual(before);

        const page = await s.owner.open(ROUTES.ticket(id));
        const pressed = await s.owner.press(page, ROUTES.answerTicket(id), {
          [TEXT_FIELD]: "Back soon.",
        });
        expect(pressed.status).toBe(303);
        expect(await s.ticket(id)).toMatchObject({ status: "answered" });
        expect(await s.cire.call("raiseLimit", { kind: "cire_mail", day, cap: 100 })).toEqual(OK);
        expect(await s.rows("limits")).toHaveLength(1);
        const people = [{ profile: "usr_purged", before: now() }];
        expect(await s.cire.call("forgetPeople", { people })).toEqual(OK);
        expect(await s.cire.call("forgetSubjects", { ids: ["wed_purged"] })).toEqual(OK);
        expect(await s.musubi.call("forget", { profiles: ["usr_left"] })).toEqual(OK);
        for (const text of ["usr_purged", "wed_purged", "usr_left"]) {
          expect([text, await s.columnsHolding(text)]).toEqual([text, []]);
        }
        expect(await s.musubi.call("exportRows", { profiles: ["usr_host"] })).toMatchObject({
          ok: true,
          tickets: [{}, {}],
        });
        expect(await s.musubi.call("tidy")).toEqual(OK);
        expect(await s.musubi.call("health")).toEqual(OK);
        await s.rests();
        expect(s.email.sent.length).toBeGreaterThanOrEqual(3);
      }),
  );

  test("S11: with the flag on, both classes say a product may show Help", () =>
    scenario("S11 on", async (s) => {
      const on = { ok: true, signedOutFull: false } as const;
      expect(await s.cire.call("status")).toEqual(on);
      expect(await s.musubi.call("status")).toEqual(on);
    }));
});
