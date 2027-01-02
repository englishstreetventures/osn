import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";

import {
  exportLines,
  type AiExportBinding,
  type SupportExportBinding,
  type SupportExportConfig,
} from "../../src/services/account-export";
import { NO_AI } from "../../src/services/ai-forgets";
import { NO_SUPPORT } from "../../src/services/support-forgets";
import { capturedLogs } from "../helpers/captured-logs";
import { createTestLayerWithSqlite } from "../helpers/db";

type Input = Parameters<AiExportBinding["exportRows"]>[0];

const WALLET = "wal_0123456789abcdef0123456789abcdef";

const FUND = {
  kind: "credits",
  group: null,
  amount: 5_000,
  startsAt: null,
  endsAt: null,
  createdAt: 10,
};
const CHANGE = { source: "purchase_1", amount: 5_000, createdAt: 10 };
const PERMISSION = {
  id: "perm_1",
  product: "cire",
  loan: false,
  profile: "usr_alice_1",
  group: null,
  monthlyLimit: 900,
  used: 40,
  endedAt: null,
};
const FREE_USE = { product: "cire", profile: "usr_alice_1", spent: 70 };

const own = (at: number) => ({
  ranBy: "you",
  feature: "probe",
  model: "model_1",
  paidBy: "own",
  group: "wed_1",
  charged: 7,
  inputTokens: 3,
  outputTokens: 4,
  outcome: "ok",
  at,
});
const LENT = {
  ...own(3),
  paidBy: "shared",
  model: null,
  charged: null,
  inputTokens: null,
  outputTokens: null,
};
const OTHERS = { ranBy: "someone_else", paidBy: "shared", charged: 9, day: 20_000 };
const CLEARED = { ranBy: "no_longer_known", paidBy: "own", charged: 9, day: 19_000 };

const EMPTY = {
  ok: true,
  funds: [],
  changes: [],
  permissions: [],
  freeUse: [],
  calls: [],
  next: null,
};

const seeded = (options: { wallet?: boolean; pending?: boolean } = {}) => {
  const { sqlite, db } = createTestLayerWithSqlite();
  for (const name of ["alice", "bob"]) {
    sqlite.run(
      "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 0, 0)",
      [`acc_${name}`, `${name}@example.com`, `pku_${name}`],
    );
    for (const n of [1, 2]) {
      sqlite.run(
        "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)",
        [`usr_${name}_${n}`, `acc_${name}`, `${name}${n}`, n === 1 ? 1 : 0],
      );
    }
  }
  sqlite.run("INSERT INTO ai_wallets VALUES ('acc_bob', 'wal_bob', 0)");
  if (options.wallet !== false) {
    sqlite.run("INSERT INTO ai_wallets VALUES ('acc_alice', ?, 0)", [WALLET]);
  }
  if (options.pending === true) {
    sqlite.run("UPDATE accounts SET deleted_at = 1 WHERE id = 'acc_alice'");
    sqlite.run(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at) VALUES ('acc_alice', 1, 2)",
    );
  }
  return { sqlite, db };
};

const answering = (answer: (input: Input, call: number) => unknown) => {
  const asked: Input[] = [];
  const binding: AiExportBinding = {
    exportRows: async (input) => {
      asked.push(input);
      return answer(input, asked.length) as never;
    },
  };
  return { asked, binding };
};

const exported = async (
  { db }: ReturnType<typeof seeded>,
  binding: AiExportBinding | null,
  { expected = true, aiTimeoutMs }: { expected?: boolean; aiTimeoutMs?: number } = {},
) => {
  const lines: Record<string, unknown>[] = [];
  const logs = capturedLogs();
  for await (const line of exportLines({
    db,
    accountId: "acc_alice",
    ai: { binding, expected },
    support: NO_SUPPORT,
    run: (effect) => Effect.runPromise(effect.pipe(Effect.provide(logs.layer))),
    ...(aiTimeoutMs === undefined ? {} : { aiTimeoutMs }),
    downstreams: [{ namespace: "pulse", url: "http://pulse/export", audience: "pulse-api" }],
    fetchStream: async () => new Response('{"section":"pulse.rsvps","record":{}}\n'),
  })) {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  }
  return { lines, logged: logs.lines.map(({ level, message }) => [level, message]) };
};

const ofAi = (lines: readonly Record<string, unknown>[]) =>
  lines.filter(
    (line) => String(line.section).startsWith("musubi_ai") || line.degraded === "musubi_ai",
  );

const PROFILES = ["usr_alice_1", "usr_alice_2"];

const pageFailed = (reason: string, page: number) => [
  ["ERROR", ["Musubi AI export page failed", { reason, page }]],
];

describe("the account export's Musubi AI sections", () => {
  it("writes the five sections over two pages, after osn's own and before the apps'", async () => {
    const ai = answering((_input, call) =>
      call === 1
        ? {
            ...EMPTY,
            funds: [{ ...FUND, wallet: WALLET }],
            changes: [CHANGE],
            permissions: [PERMISSION],
            freeUse: [FREE_USE],
            calls: [own(1), OTHERS],
            next: { at: 2, row: 7 },
            wallet: WALLET,
          }
        : { ...EMPTY, calls: [LENT, CLEARED] },
    );
    const { lines, logged } = await exported(seeded(), ai.binding);

    expect(ai.asked).toEqual([
      { wallet: WALLET, profiles: PROFILES, after: null },
      { wallet: WALLET, profiles: PROFILES, after: { at: 2, row: 7 } },
    ]);
    expect(ofAi(lines)).toEqual([
      { section: "musubi_ai.funds", record: FUND },
      { section: "musubi_ai.fund_changes", record: CHANGE },
      { section: "musubi_ai.permissions", record: PERMISSION },
      { section: "musubi_ai.free_use", record: FREE_USE },
      { section: "musubi_ai.calls", record: own(1) },
      { section: "musubi_ai.calls", record: OTHERS },
      { section: "musubi_ai.calls", record: LENT },
      { section: "musubi_ai.calls", record: CLEARED },
    ]);
    expect(lines.slice(-10).map((line) => line.section ?? line.end)).toEqual([
      "musubi_ai.funds",
      "musubi_ai.fund_changes",
      "musubi_ai.permissions",
      "musubi_ai.free_use",
      ...Array.from({ length: 4 }, () => "musubi_ai.calls"),
      "pulse.rsvps",
      true,
    ]);
    expect(lines[0]?.sections).toEqual(
      expect.arrayContaining([
        "musubi_ai.funds",
        "musubi_ai.fund_changes",
        "musubi_ai.permissions",
        "musubi_ai.free_use",
        "musubi_ai.calls",
      ]),
    );
    expect(JSON.stringify(lines)).not.toMatch(/wal_|"next"|"row"/);
    expect(logged).toEqual([]);
  });

  it("asks for the profiles alone where the account has no wallet, and opens none", async () => {
    const held = seeded({ wallet: false });
    const ai = answering(() => ({ ...EMPTY, freeUse: [FREE_USE] }));
    const { lines } = await exported(held, ai.binding);
    expect(ai.asked).toEqual([{ wallet: null, profiles: PROFILES, after: null }]);
    expect(ofAi(lines)).toEqual([{ section: "musubi_ai.free_use", record: FREE_USE }]);
    expect(held.sqlite.query("SELECT account_id AS id FROM ai_wallets").all()).toEqual([
      { id: "acc_bob" },
    ]);
  });

  it("still holds the wallet's rows while the account's deletion is pending", async () => {
    const ai = answering(() => ({ ...EMPTY, funds: [FUND] }));
    const { lines } = await exported(seeded({ pending: true }), ai.binding);
    expect(ai.asked).toEqual([{ wallet: WALLET, profiles: PROFILES, after: null }]);
    expect(ofAi(lines)).toEqual([{ section: "musubi_ai.funds", record: FUND }]);
  });

  it("writes nothing of it where the tier does not run the Worker", async () => {
    const { lines, logged } = await exported(seeded(), null, { expected: false });
    expect(ofAi(lines)).toEqual([]);
    expect(logged).toEqual([]);
    expect(lines.slice(-2)).toEqual([{ section: "pulse.rsvps", record: {} }, { end: true }]);
  });

  it("says the section is missing where the Worker is expected and not bound", async () => {
    const { lines, logged } = await exported(seeded(), null);
    expect(ofAi(lines)).toEqual([{ degraded: "musubi_ai", reason: "not_bound" }]);
    expect(logged).toEqual(pageFailed("not_bound", 1));
    expect(lines.slice(-2)).toEqual([{ section: "pulse.rsvps", record: {} }, { end: true }]);
  });

  const failing: readonly (readonly [string, string, () => unknown])[] = [
    [
      "throws",
      "threw",
      () => {
        throw new Error(`no such wallet ${WALLET}`);
      },
    ],
    ["refuses", "refused", () => ({ ok: false, error: "unavailable" })],
    ["does not answer", "timed_out", () => new Promise(() => {})],
    ["answers nothing", "answer_outside_contract", () => undefined],
    [
      "answers a call it has no shape for",
      "answer_outside_contract",
      () => ({ ...EMPTY, funds: [FUND], calls: [{ ranBy: "profile_other", charged: 1 }] }),
    ],
    [
      "answers a cursor that is not whole numbers",
      "answer_outside_contract",
      () => ({ ...EMPTY, next: { at: 0.5, row: 1 } }),
    ],
  ];

  it.each(failing)(
    "says the section is missing where the Worker %s, and writes every other one",
    async (_what, reason, answer) => {
      const ai = answering(answer);
      const { lines, logged } = await exported(seeded(), ai.binding, { aiTimeoutMs: 30 });
      expect(ofAi(lines)).toEqual([{ degraded: "musubi_ai", reason }]);
      expect(ai.asked).toHaveLength(1);
      expect(lines.filter(({ section }) => section === "profiles")).toHaveLength(2);
      expect(lines.slice(-2)).toEqual([{ section: "pulse.rsvps", record: {} }, { end: true }]);
      expect(JSON.stringify(lines)).not.toContain("wal_");
      expect(logged).toEqual(pageFailed(reason, 1));
    },
  );

  it("gives a page 10 seconds where no limit is passed in", async () => {
    vi.useFakeTimers();
    try {
      const asked = Promise.withResolvers<void>();
      const ai = answering(() => {
        asked.resolve();
        return new Promise(() => {});
      });
      let pageRead = false;
      const read = async () => {
        const lines: Record<string, unknown>[] = [];
        for await (const line of exportLines({
          db: seeded().db,
          accountId: "acc_alice",
          ai: { binding: ai.binding, expected: true },
          support: NO_SUPPORT,
          run: (effect) =>
            Effect.runPromise(effect.pipe(Effect.provide(capturedLogs().layer))).then((value) => {
              pageRead = true;
              return value;
            }),
          downstreams: [],
          fetchStream: async () => new Response(""),
        })) {
          lines.push(JSON.parse(line) as Record<string, unknown>);
        }
        return lines;
      };
      const exporting = read();
      await asked.promise;

      await vi.advanceTimersByTimeAsync(9_999);
      expect(pageRead).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(pageRead).toBe(true);
      expect(ofAi(await exporting)).toEqual([{ degraded: "musubi_ai", reason: "timed_out" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the first page and says the rest is missing where the second fails", async () => {
    const ai = answering((_input, call) =>
      call === 1
        ? { ...EMPTY, calls: [own(1)], next: { at: 1, row: 1 } }
        : { ok: false, error: "unavailable" },
    );
    const { lines, logged } = await exported(seeded(), ai.binding);
    expect(ofAi(lines)).toEqual([
      { section: "musubi_ai.calls", record: own(1) },
      { degraded: "musubi_ai", reason: "refused" },
    ]);
    expect(logged).toEqual(pageFailed("refused", 2));
  });

  it.each([
    [20, false],
    [21, true],
  ])("reads at most 20 pages: of %i, cut short is %s", async (pages, cut) => {
    const ai = answering((_input, call) => ({
      ...EMPTY,
      calls: [own(call)],
      next: call < pages ? { at: call, row: call } : null,
    }));
    const { lines: all, logged } = await exported(seeded(), ai.binding);
    const lines = ofAi(all);
    expect(ai.asked).toHaveLength(20);
    expect(lines.filter(({ section }) => section === "musubi_ai.calls")).toHaveLength(20);
    expect(lines.slice(20)).toEqual(cut ? [{ degraded: "musubi_ai", reason: "truncated" }] : []);
    expect(logged).toEqual(cut ? pageFailed("truncated", 21) : []);
  });
});

const TICKET = {
  reference: "CS-ALPHA1",
  product: "cire",
  sender: "host",
  profile: "usr_alice_1",
  replyTo: "alice@example.com",
  status: "answered",
  about: {
    page: "guests",
    subject: { id: "wed_1", name: "Alice and Sam" },
    reason: "plan_full",
    limit: { kind: "cire_mail", day: "2026-12-30" },
  },
  createdAt: 10,
  lastMessageAt: 30,
  readAt: 40,
  messages: [
    { author: "customer", text: "The guest list is empty.", createdAt: 11 },
    { author: "support", text: "It is back.", createdAt: 30 },
  ],
};
const BARE = {
  ...TICKET,
  reference: "CS-BRAVO2",
  product: "musubi",
  sender: "account",
  profile: "usr_alice_2",
  replyTo: null,
  status: "new",
  about: { page: "account" },
  readAt: null,
  messages: [TICKET.messages[0]],
};
const ticketsOf = (tickets: readonly unknown[], next: string | null = null) => ({
  ok: true,
  tickets,
  next,
});

type SupportInput = Parameters<SupportExportBinding["exportRows"]>[0];

const supporting = (answer: (input: SupportInput, call: number) => unknown) => {
  const asked: SupportInput[] = [];
  const binding: SupportExportBinding = {
    exportRows: async (input) => {
      asked.push(input);
      return answer(input, asked.length) as never;
    },
  };
  return { asked, binding };
};

const exportedWith = async (
  support: SupportExportConfig,
  {
    ai = NO_AI,
    supportTimeoutMs,
  }: {
    ai?: Parameters<typeof exportLines>[0]["ai"];
    supportTimeoutMs?: number;
  } = {},
) => {
  const lines: Record<string, unknown>[] = [];
  const logs = capturedLogs();
  for await (const line of exportLines({
    db: seeded().db,
    accountId: "acc_alice",
    ai,
    support,
    run: (effect) => Effect.runPromise(effect.pipe(Effect.provide(logs.layer))),
    ...(supportTimeoutMs === undefined ? {} : { supportTimeoutMs }),
    downstreams: [{ namespace: "pulse", url: "http://pulse/export", audience: "pulse-api" }],
    fetchStream: async () => new Response('{"section":"pulse.rsvps","record":{}}\n'),
  })) {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  }
  return { lines, logged: logs.lines.map(({ level, message }) => [level, message]) };
};

const ofSupport = (lines: readonly Record<string, unknown>[]) =>
  lines.filter(
    (line) =>
      String(line.section).startsWith("musubi_support") || line.degraded === "musubi_support",
  );

const supportPageFailed = (reason: string, page: number) => [
  ["ERROR", ["Musubi support export page failed", { reason, page }]],
];

const APPS_THEN_END = [{ section: "pulse.rsvps", record: {} }, { end: true }];

describe("the account export's Musubi support section", () => {
  it("writes each ticket over two pages, after the Musubi AI sections and before the apps'", async () => {
    const support = supporting((_input, call) =>
      call === 1
        ? ticketsOf([{ ...TICKET, id: "ticket_internal", bytes: 24 }], "ticket_page")
        : ticketsOf([BARE]),
    );
    const ai = answering(() => ({ ...EMPTY, calls: [own(1)] }));
    const { lines, logged } = await exportedWith(
      { binding: support.binding, expected: true },
      { ai: { binding: ai.binding, expected: true } },
    );
    expect(support.asked).toEqual([
      { profiles: PROFILES },
      { profiles: PROFILES, after: "ticket_page" },
    ]);
    expect(lines.slice(-5)).toEqual([
      { section: "musubi_ai.calls", record: own(1) },
      { section: "musubi_support.tickets", record: TICKET },
      { section: "musubi_support.tickets", record: BARE },
      ...APPS_THEN_END,
    ]);
    expect(lines[0]?.sections).toContain("musubi_support.tickets");
    expect(JSON.stringify(lines)).not.toMatch(/ticket_internal|ticket_page/);
    expect(logged).toEqual([]);
  });

  it("writes nothing of it where the tier does not run the Worker, as on production", async () => {
    const { lines, logged } = await exportedWith(NO_SUPPORT);
    expect(ofSupport(lines)).toEqual([]);
    expect(logged).toEqual([]);
    expect(lines.slice(-2)).toEqual(APPS_THEN_END);
  });

  it("says the section is missing where the Worker is expected and not bound", async () => {
    const { lines, logged } = await exportedWith({ binding: null, expected: true });
    expect(ofSupport(lines)).toEqual([{ degraded: "musubi_support", reason: "not_bound" }]);
    expect(logged).toEqual(supportPageFailed("not_bound", 1));
    expect(lines.slice(-2)).toEqual(APPS_THEN_END);
  });

  const failing: readonly (readonly [string, string, () => unknown])[] = [
    [
      "throws",
      "threw",
      () => {
        throw new Error("CS-ALPHA1 is locked");
      },
    ],
    ["refuses", "refused", () => ({ ok: false, error: "unavailable" })],
    ["does not answer", "timed_out", () => new Promise(() => {})],
    ["answers nothing", "answer_outside_contract", () => undefined],
    [
      "answers a ticket with no words",
      "answer_outside_contract",
      () => ticketsOf([TICKET, { ...TICKET, messages: undefined }]),
    ],
  ];

  it.each(failing)(
    "says the section is missing where the Worker %s, and writes every other one",
    async (_what, reason, answer) => {
      const support = supporting(answer);
      const { lines, logged } = await exportedWith(
        { binding: support.binding, expected: true },
        { supportTimeoutMs: 30 },
      );
      expect(ofSupport(lines)).toEqual([{ degraded: "musubi_support", reason }]);
      expect(support.asked).toHaveLength(1);
      expect(lines.filter(({ section }) => section === "profiles")).toHaveLength(2);
      expect(lines.slice(-2)).toEqual(APPS_THEN_END);
      expect(logged).toEqual(supportPageFailed(reason, 1));
    },
  );

  it("still reads the tickets where the Musubi AI Worker fails", async () => {
    const support = supporting(() => ticketsOf([TICKET]));
    const { lines } = await exportedWith(
      { binding: support.binding, expected: true },
      { ai: { binding: null, expected: true } },
    );
    expect(ofAi(lines)).toEqual([{ degraded: "musubi_ai", reason: "not_bound" }]);
    expect(ofSupport(lines)).toEqual([{ section: "musubi_support.tickets", record: TICKET }]);
  });

  it("keeps the first page and says the rest is missing where the second is refused", async () => {
    const support = supporting((_input, call) =>
      call === 1 ? ticketsOf([TICKET], "ticket_page") : { ok: false, error: "unavailable" },
    );
    const { lines, logged } = await exportedWith({ binding: support.binding, expected: true });
    expect(ofSupport(lines)).toEqual([
      { section: "musubi_support.tickets", record: TICKET },
      { degraded: "musubi_support", reason: "refused" },
    ]);
    expect(logged).toEqual(supportPageFailed("refused", 2));
  });

  it.each([
    [10, false],
    [11, true],
  ])("reads at most 10 pages: of %i, cut short is %s", async (pages, cut) => {
    const support = supporting((_input, call) =>
      ticketsOf([TICKET], call < pages ? `ticket_${call}` : null),
    );
    const { lines: all, logged } = await exportedWith({
      binding: support.binding,
      expected: true,
    });
    const lines = ofSupport(all);
    expect(support.asked).toHaveLength(10);
    expect(lines.filter(({ section }) => section === "musubi_support.tickets")).toHaveLength(10);
    expect(lines.slice(10)).toEqual(
      cut ? [{ degraded: "musubi_support", reason: "truncated" }] : [],
    );
    expect(logged).toEqual(cut ? supportPageFailed("truncated", 11) : []);
  });

  it("starts at most 31 of the 32 Workers a request may, its own one of them, with both Workers past their last page", async () => {
    const support = supporting((_input, call) => ticketsOf([TICKET], `ticket_${call}`));
    const ai = answering((_input, call) => ({ ...EMPTY, next: { at: call, row: call } }));
    const { lines } = await exportedWith(
      { binding: support.binding, expected: true },
      { ai: { binding: ai.binding, expected: true } },
    );
    expect(ofAi(lines).at(-1)).toEqual({ degraded: "musubi_ai", reason: "truncated" });
    expect(ofSupport(lines).at(-1)).toEqual({ degraded: "musubi_support", reason: "truncated" });
    expect(1 + ai.asked.length + support.asked.length).toBe(31);
  });

  it("gives a page 10 seconds where no limit is passed in", async () => {
    vi.useFakeTimers();
    try {
      const asked = Promise.withResolvers<void>();
      const support = supporting(() => {
        asked.resolve();
        return new Promise(() => {});
      });
      let done = false;
      const exporting = exportedWith({ binding: support.binding, expected: true }).finally(() => {
        done = true;
      });
      await asked.promise;
      await vi.advanceTimersByTimeAsync(9_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ofSupport((await exporting).lines)).toEqual([
        { degraded: "musubi_support", reason: "timed_out" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
