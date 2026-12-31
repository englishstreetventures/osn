import { describe, expect, it } from "bun:test";

import { Effect, type Schema } from "effect";

import { askWorker } from "../../src/lib/ask-worker";
import {
  SupportDoneAnswer,
  supportExpected,
  SupportListAnswer,
  supportOpen,
  SupportOpenAnswer,
  SupportReadAnswer,
  SupportUnreadAnswer,
} from "../../src/lib/support-worker";

describe("supportExpected", () => {
  it.each([
    [{}, false],
    [{ SUPPORT: undefined, SUPPORT_EXPECTED: undefined }, false],
    [{ SUPPORT: null }, false],
    [{ SUPPORT_EXPECTED: "false" }, false],
    [{ SUPPORT_EXPECTED: "TRUE" }, false],
    [{ SUPPORT_EXPECTED: "true" }, true],
    [{ SUPPORT: {} }, true],
  ])("reads %j as %s", (env, expected) => {
    expect(supportExpected(env)).toBe(expected);
  });
});

describe("supportOpen", () => {
  it.each([
    [{}, false],
    [{ SUPPORT_OPEN: "" }, false],
    [{ SUPPORT_OPEN: "false" }, false],
    [{ SUPPORT_OPEN: "TRUE" }, false],
    [{ SUPPORT_OPEN: "1" }, false],
    [{ SUPPORT_OPEN: "true" }, true],
  ])("reads %j as %s", (env, open) => {
    expect(supportOpen(env)).toBe(open);
  });
});

const TICKET = {
  id: "ticket_a",
  reference: "CS-222222",
  sender: "host",
  status: "new",
  about: { page: "guests" },
  createdAt: 1_000,
  lastMessageAt: 2_000,
};
const LISTED = { ...TICKET, unread: false };
const MESSAGE = { id: "msg_a", author: "customer", text: "Help", createdAt: 1_000 };
const OUTSIDE = "answer_outside_contract";

const taken = (answer: Schema.Codec<unknown>, raw: unknown): Promise<unknown> =>
  Effect.runPromise(
    askWorker(() => Promise.resolve(raw), answer, 1_000).pipe(Effect.catch(Effect.succeed)),
  );

const ANSWERS: readonly [string, Schema.Codec<unknown>, Readonly<Record<string, unknown>>][] = [
  ["open", SupportOpenAnswer, { ok: true, id: "ticket_a", reference: "CS-222222" }],
  ["list", SupportListAnswer, { ok: true, tickets: [LISTED] }],
  ["read", SupportReadAnswer, { ok: true, ticket: TICKET, messages: [MESSAGE] }],
  ["unread", SupportUnreadAnswer, { ok: true, count: 0 }],
  ["a method with nothing to report", SupportDoneAnswer, { ok: true }],
];

describe.each(ANSWERS)("what cire-api takes from %s", (_method, answer, whole) => {
  it("is the whole answer, without what the contract does not name", async () => {
    expect(await taken(answer, { ...whole, operator: "someone" })).toEqual(whole);
  });

  it.each(["bad_request", "off", "not_found", "too_many", "ticket_full", "unavailable"])(
    "is the refusal %s",
    async (error) => {
      expect(await taken(answer, { ok: false, error })).toEqual({ ok: false, error });
    },
  );

  it.each([
    [undefined],
    [null],
    [{}],
    [{ ok: false }],
    [{ ok: false, error: "stale" }],
    [{ ok: false, error: "usr_a wrote Private words" }],
  ])("is never %j", async (raw) => {
    expect(await taken(answer, raw)).toBe(OUTSIDE);
  });

  it("is never a success with a part left out", async () => {
    const parts = Object.keys(whole).filter((part) => part !== "ok");
    const without = await Promise.all(
      parts.map((part) => taken(answer, { ...whole, [part]: undefined })),
    );
    expect(without).toEqual(parts.map(() => OUTSIDE));
  });
});

describe("a ticket cire-api takes", () => {
  const listed = (over: object) =>
    taken(SupportListAnswer, { ok: true, tickets: [{ ...LISTED, ...over }] });
  const written = (over: object) =>
    taken(SupportReadAnswer, { ok: true, ticket: TICKET, messages: [{ ...MESSAGE, ...over }] });

  it.each([
    [{ sender: "vendor" }],
    [{ status: "answered" }],
    [{ status: "closed" }],
    [{ unread: true }],
    [
      {
        about: {
          page: "guests",
          subject: { id: "wed_a", name: "Ana and Ben" },
          reason: "plan_full",
        },
      },
    ],
  ])("may have %j", async (over) => {
    expect(await listed(over)).toEqual({ ok: true, tickets: [{ ...LISTED, ...over }] });
  });

  it.each([
    [{ sender: "guest" }],
    [{ sender: "account" }],
    [{ status: "lost" }],
    [{ createdAt: 1.5 }],
    [{ lastMessageAt: "2026-12-31" }],
    [{ about: { page: "guests", subject: { id: "wed_a" } } }],
    [{ about: { page: "guests", reason: "other" } }],
    [{ unread: 1 }],
  ])("never has %j", async (over) => {
    expect(await listed(over)).toBe(OUTSIDE);
  });

  it("holds messages from the customer and from support, and no one else's", async () => {
    expect(await written({ author: "support" })).toEqual({
      ok: true,
      ticket: TICKET,
      messages: [{ ...MESSAGE, author: "support" }],
    });
    expect(await written({ author: "operator" })).toBe(OUTSIDE);
    expect(await written({ createdAt: Number.NaN })).toBe(OUTSIDE);
  });

  it("is never counted below zero or in part", async () => {
    expect(await taken(SupportUnreadAnswer, { ok: true, count: 3 })).toEqual({
      ok: true,
      count: 3,
    });
    for (const count of [-1, 0.5]) {
      expect(await taken(SupportUnreadAnswer, { ok: true, count })).toBe(OUTSIDE);
    }
  });
});
