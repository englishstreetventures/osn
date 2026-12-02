import { describe, it, expect } from "bun:test";

import { ownerNoticeBudget, weddingHosts } from "@cire/db";
import { EmailError, EmailService } from "@shared/email";
import type { SendEmailInput } from "@shared/email";
import { LEGAL_ENTITY } from "@shared/legal";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { createOwnerNotices, formatRestoreUntil } from "../../src/lib/owner-notice-email";
import type { OwnerNoticeDeps } from "../../src/lib/owner-notice-email";
import {
  memoryOwnerNoticeMarkers,
  OwnerNoticeMarkerError,
  type OwnerNoticeMarkerStore,
  r2OwnerNoticeMarkers,
} from "../../src/lib/owner-notice-markers";
import { CIRE_METRICS } from "../../src/metrics";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding, ownerSeat } from "../test-helpers/wedding";

/**
 * The sender on its own, through a transport that has `sendBatch` the way the
 * Resend one does — the route tests use the log transport, which has none.
 */

const ADDRESSES: Record<string, string> = {
  usr_a: "a@example.test",
  usr_b: "b@example.test",
  usr_c: "Shared@example.test",
  usr_d: "shared@example.test",
};

function batchTransport(fail = false) {
  const batches: SendEmailInput[][] = [];
  const attempts = { count: 0 };
  const layer = Layer.succeed(EmailService, {
    send: () => Effect.die("send should not be called when sendBatch exists"),
    sendBatch: (inputs) =>
      Effect.suspend(() => {
        attempts.count += 1;
        if (fail) return Effect.fail(new EmailError({ reason: "dispatch_failed" }));
        batches.push([...inputs]);
        return Effect.void;
      }),
  });
  return { layer, batches, attempts };
}

const noticeCount = (kind: "owner_change" | "delete_started", result: string) =>
  counterValue(CIRE_METRICS.ownerNotice, { kind, result });

function setup(
  overrides: Partial<OwnerNoticeDeps> = {},
  owners = ["usr_a", "usr_b", "usr_c", "usr_d"],
) {
  const db = createDb(":memory:");
  for (const id of ["wed_one", "wed_two"]) {
    insertWedding(db, { id, slug: id, displayName: `Wedding ${id}`, owners });
  }
  const transport = batchTransport();
  const notices = createOwnerNotices({
    lookup: async (ids) => ({
      answered: true,
      emails: new Map(ids.flatMap((id) => (ADDRESSES[id] ? [[id, ADDRESSES[id]] as const] : []))),
    }),
    emailLayer: transport.layer,
    portalUrl: "https://host.example.test",
    ...overrides,
  });
  const run = (eff: Effect.Effect<void, never, DbService>) =>
    Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
  return { notices, run, transport, db };
}

describe("createOwnerNotices", () => {
  it("sends one batch, one email per distinct address", async () => {
    const { notices, run, transport } = setup();
    await run(
      notices.ownerChanged({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      }),
    );
    expect(transport.batches).toHaveLength(1);
    const [batch] = transport.batches;
    // usr_c and usr_d share an inbox, which gets one copy.
    expect(batch?.map((m) => m.to)).toEqual([
      "b@example.test",
      "a@example.test",
      "Shared@example.test",
    ]);
    expect(
      batch?.map((m) => (m.template === "wedding-owner-change" ? m.data.audience : null)),
    ).toEqual(["subject", "actor", "owner"]);
  });

  it("counts by the acting owner too, so a new wedding does not reset the budget", async () => {
    const { notices, run, transport } = setup({
      emailsPerDay: 3,
    });
    const removeB = (weddingId: string) =>
      notices.ownerChanged({
        weddingId,
        actorOsnProfileId: "usr_a",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      });
    await run(removeB("wed_one"));
    await run(removeB("wed_two"));
    expect(transport.batches).toHaveLength(1);
  });

  it("never fails when the transport or the lookup does", async () => {
    const failing = batchTransport(true);
    const { notices, run } = setup({ emailLayer: failing.layer });
    await run(
      notices.deleteStarted({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        restoreUntil: new Date(),
        restoreDays: 7,
      }),
    );

    const down = setup({ lookup: async () => ({ answered: false, emails: new Map() }) });
    await down.run(
      down.notices.deleteStarted({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        restoreUntil: new Date(),
        restoreDays: 7,
      }),
    );
    expect(down.transport.batches).toEqual([]);
  });

  it("tells a sole owner of their own delete, from the actor's budget alone", async () => {
    // The wedding's budget is already spent; the delete notice does not use it.
    const { notices, run, transport } = setup({ emailsPerDay: 1 }, ["usr_a"]);
    await run(
      notices.ownerChanged({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_x",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      }),
    );
    transport.batches.length = 0;
    await run(
      notices.deleteStarted({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        restoreUntil: new Date(),
        restoreDays: 7,
      }),
    );
    expect(transport.batches.map((b) => b.map((m) => m.to))).toEqual([["a@example.test"]]);
    const [mail] = transport.batches[0] ?? [];
    expect(mail?.template === "wedding-delete-started" && mail.data.audience).toBe("actor");
  });
});

describe("createOwnerNotices — an upgrade refund", () => {
  /**
   * Every owner hears that a payment for the wedding was refunded, with the
   * amount and where to write; it names no reason, since the reason can be
   * another owner's act.
   */
  it("tells every owner, once each, with the tier, the amount and cire's address", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    const before = await counterValue(CIRE_METRICS.ownerNotice, {
      kind: "upgrade_refund",
      result: "sent",
    });
    await run(
      notices.refundIssued({
        weddingId: "wed_one",
        tier: "gold",
        amountMinor: 7900,
        currency: "AUD",
      }),
    );
    expect(transport.batches.map((b) => b.map((m) => m.to))).toEqual([
      ["a@example.test", "b@example.test"],
    ]);
    const [mail] = transport.batches[0] ?? [];
    expect(mail?.template).toBe("upgrade-refund");
    if (mail?.template === "upgrade-refund") {
      expect(mail.data).toEqual({
        weddingName: "Wedding wed_one",
        tierName: "Gold",
        amount: "A$79.00",
        contactEmail: LEGAL_ENTITY.supportEmail,
        portalUrl: "https://host.example.test",
      });
    }
    expect(
      await counterValue(CIRE_METRICS.ownerNotice, { kind: "upgrade_refund", result: "sent" }),
    ).toBe(before + 1);
  });

  it("still tells the owners of a wedding they deleted, which is the usual case", async () => {
    const { notices, run, transport, db } = setup({}, ["usr_a", "usr_b"]);
    db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_one'");
    await run(
      notices.refundIssued({
        weddingId: "wed_one",
        tier: "gold",
        amountMinor: 7900,
        currency: "AUD",
      }),
    );
    expect(transport.batches.map((b) => b.map((m) => m.to))).toEqual([
      ["a@example.test", "b@example.test"],
    ]);
  });

  it("names no tier and no amount it does not have", async () => {
    for (const [amountMinor, currency] of [
      [null, null],
      [7900, null],
      [null, "AUD"],
    ] as const) {
      const { notices, run, transport } = setup({}, ["usr_a"]);
      await run(notices.refundIssued({ weddingId: "wed_one", tier: null, amountMinor, currency }));
      const [mail] = transport.batches[0] ?? [];
      expect(
        mail?.template === "upgrade-refund" && mail.data,
        `${amountMinor} ${currency}`,
      ).toMatchObject({
        tierName: null,
        amount: null,
      });
    }
  });

  /** The caller records the owners as told only on a notice that went out. */
  it("says whether it mailed anyone", async () => {
    const sent = setup({}, ["usr_a"]);
    const answer = (n: typeof sent) =>
      Effect.runPromise(
        n.notices
          .refundIssued({ weddingId: "wed_one", tier: "gold", amountMinor: 7900, currency: "AUD" })
          .pipe(Effect.provideService(DbService, n.db)),
      );
    expect(await answer(sent)).toBe(true);
    const nobody = setup({}, ["usr_z"]);
    expect(await answer(nobody)).toBe(false);
  });

  /**
   * A refund notice spends a budget of the wedding's own: it has no acting
   * owner, so it must not share one platform-wide key.
   */
  it("spends only the wedding's own budget", async () => {
    const { notices, run, transport } = setup({ emailsPerDay: 2 }, ["usr_a"]);
    const refund = (weddingId: string) =>
      notices.refundIssued({ weddingId, tier: "gold", amountMinor: 7900, currency: "AUD" });
    await run(refund("wed_one"));
    await run(refund("wed_two"));
    await run(refund("wed_one"));
    expect(transport.batches).toHaveLength(3);
    const before = await counterValue(CIRE_METRICS.ownerNotice, {
      kind: "upgrade_refund",
      result: "throttled",
    });
    await run(refund("wed_one"));
    expect(transport.batches).toHaveLength(3);
    expect(
      await counterValue(CIRE_METRICS.ownerNotice, { kind: "upgrade_refund", result: "throttled" }),
    ).toBe(before + 1);
  });

  /**
   * Refund notices and owner-change notices spend different keys: refunds an
   * owner set off cannot use up the budget an owner's removal is told from,
   * and owner changes cannot leave a refund untold.
   */
  it("leaves the owner-change budget alone, and the other way round", async () => {
    // Two owners: each notice is two emails, the whole of a day's budget.
    const { notices, run, transport } = setup({ emailsPerDay: 2 }, ["usr_a", "usr_b"]);
    const refund = () =>
      notices.refundIssued({
        weddingId: "wed_one",
        tier: "gold",
        amountMinor: 7900,
        currency: "AUD",
      });
    const change = () =>
      notices.ownerChanged({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      });
    await run(refund());
    await run(refund());
    expect(transport.batches).toHaveLength(1);
    await run(change());
    expect(transport.batches).toHaveLength(2);
    await run(change());
    expect(transport.batches).toHaveLength(2);
  });

  it("sends nothing for a wedding that is gone", async () => {
    const { notices, run, transport } = setup();
    await run(
      notices.refundIssued({
        weddingId: "wed_gone",
        tier: "gold",
        amountMinor: 7900,
        currency: "AUD",
      }),
    );
    expect(transport.batches).toEqual([]);
  });
});

/**
 * An owner retired the Stripe account money gifts are paid into. Every owner
 * hears of it, so a replace while the holder is seated always reaches the
 * holder; an absent holder is not an owner and hears nothing. The notice
 * spends a budget of its own for the wedding, so owner changes cannot use up
 * the budget a replace is told from.
 */
describe("createOwnerNotices — a payout account retired", () => {
  type Retired = Parameters<ReturnType<typeof createOwnerNotices>["payoutRetired"]>[0];
  const retired = (over: Partial<Retired> = {}): Retired => ({
    weddingId: "wed_one",
    actorOsnProfileId: "usr_a",
    reason: "disconnected",
    handToOsnProfileId: null,
    holderOsnProfileId: null,
    ...over,
  });

  const copies = (batch: SendEmailInput[] | undefined) =>
    (batch ?? []).map((m) =>
      m.template === "registry-payout-retired" ? [m.to, m.data.audience] : [m.to, null],
    );

  it("tells every owner of a hand-over, the named owner in words of their own", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b", "usr_c"]);
    await run(
      notices.payoutRetired(retired({ reason: "handed_over", handToOsnProfileId: "usr_b" })),
    );
    expect(copies(transport.batches[0])).toEqual([
      ["b@example.test", "named"],
      ["a@example.test", "actor"],
      ["Shared@example.test", "owner"],
    ]);
    const named = transport.batches[0]?.[0];
    expect(named?.template).toBe("registry-payout-retired");
    if (named?.template === "registry-payout-retired") {
      expect(named.data.reason).toBe("handed_over");
      expect(named.data.moneyGiftsUrl).toBe(
        "https://host.example.test/#/w/wed_one/registry/settings",
      );
    }
  });

  it("tells every owner of a disconnect", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    await run(notices.payoutRetired(retired()));
    expect(copies(transport.batches[0])).toEqual([
      ["a@example.test", "actor"],
      ["b@example.test", "owner"],
    ]);
  });

  it("tells the seated holder whose account another owner replaced", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b", "usr_c"]);
    await run(
      notices.payoutRetired(
        retired({ actorOsnProfileId: "usr_b", reason: "replaced", holderOsnProfileId: "usr_a" }),
      ),
    );
    expect(copies(transport.batches[0])).toEqual([
      ["a@example.test", "holder"],
      ["b@example.test", "actor"],
      ["Shared@example.test", "owner"],
    ]);
  });

  it("tells every owner of an absent holder's account, and not the holder", async () => {
    const { notices, run, transport, db } = setup({}, ["usr_a", "usr_b"]);
    // usr_c held the account and now sits below owner.
    db.insert(weddingHosts)
      .values({ ...ownerSeat("wed_one", "usr_c"), role: "editor" })
      .run();
    await run(notices.payoutRetired(retired({ reason: "holder_absent" })));
    expect(copies(transport.batches[0])).toEqual([
      ["a@example.test", "actor"],
      ["b@example.test", "owner"],
    ]);
  });

  it("does not mail an owner the actor seated in the last day, named or not", async () => {
    const { notices, run, transport, db } = setup({}, ["usr_a"]);
    // Two strangers the actor made owners an hour ago, with no say in it.
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    for (const id of ["usr_b", "usr_c"]) {
      db.insert(weddingHosts)
        .values({ ...ownerSeat("wed_one", id, anHourAgo), addedByOsnProfileId: "usr_a" })
        .run();
    }
    await run(
      notices.payoutRetired(retired({ reason: "handed_over", handToOsnProfileId: "usr_b" })),
    );
    expect(copies(transport.batches[0])).toEqual([["a@example.test", "actor"]]);
  });

  it("still mails a replaced holder the actor seated in the last day: they connected it", async () => {
    const { notices, run, transport, db } = setup({}, ["usr_b"]);
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    db.insert(weddingHosts)
      .values({ ...ownerSeat("wed_one", "usr_a", anHourAgo), addedByOsnProfileId: "usr_b" })
      .run();
    await run(
      notices.payoutRetired(
        retired({ actorOsnProfileId: "usr_b", reason: "replaced", holderOsnProfileId: "usr_a" }),
      ),
    );
    expect(copies(transport.batches[0])).toEqual([
      ["a@example.test", "holder"],
      ["b@example.test", "actor"],
    ]);
  });

  it("is told even when owner changes have spent the wedding's budget, and spends only its own", async () => {
    // Two owners: each notice is two emails, the whole of a day's budget.
    const { notices, run, transport } = setup({ emailsPerDay: 2 }, ["usr_a", "usr_b"]);
    const change = () =>
      notices.ownerChanged({
        weddingId: "wed_one",
        actorOsnProfileId: "usr_a",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      });
    await run(change());
    expect(transport.batches).toHaveLength(1);
    // The wedding's and the actor's budgets are spent; the retire is told.
    await run(notices.payoutRetired(retired()));
    expect(transport.batches).toHaveLength(2);
    // And owner changes still have nothing left, so the retire spent neither.
    await run(change());
    expect(transport.batches).toHaveLength(2);
    // A second retire the same day finds its own budget spent.
    await run(notices.payoutRetired(retired()));
    expect(transport.batches).toHaveLength(2);
  });

  it("names who retired it, whom it was handed to and whose it was", async () => {
    const displays = new Map([
      ["usr_a", { handle: "ama", displayName: "Ama", avatarUrl: null }],
      ["usr_b", { handle: "jo", displayName: null, avatarUrl: null }],
    ]);
    // Answers only for the ids it is asked about, as osn-api does.
    const { notices, run, transport } = setup(
      {
        resolveDisplays: async (ids) =>
          new Map(
            ids.flatMap((id) => (displays.has(id) ? [[id, displays.get(id)!] as const] : [])),
          ),
      },
      ["usr_a", "usr_b"],
    );
    await run(
      notices.payoutRetired(retired({ reason: "handed_over", handToOsnProfileId: "usr_b" })),
    );
    const handed = transport.batches[0]?.[0];
    expect(handed?.template === "registry-payout-retired" ? handed.data : null).toMatchObject({
      actorName: "Ama (@ama)",
      namedName: "@jo",
      holderName: null,
    });
    await run(
      notices.payoutRetired(
        retired({
          weddingId: "wed_two",
          actorOsnProfileId: "usr_b",
          reason: "replaced",
          holderOsnProfileId: "usr_a",
        }),
      ),
    );
    const replaced = transport.batches[1]?.[0];
    expect(replaced?.template === "registry-payout-retired" ? replaced.data : null).toMatchObject({
      actorName: "@jo",
      namedName: null,
      holderName: "Ama (@ama)",
      audience: "holder",
    });
  });

  it("mails an owner the actor seated exactly a day before", async () => {
    const { notices, run, transport, db } = setup({}, ["usr_a"]);
    const now = new Date("2026-11-20T12:00:00.000Z");
    db.insert(weddingHosts)
      .values({
        ...ownerSeat("wed_one", "usr_b", new Date(now.getTime() - 24 * 60 * 60 * 1000)),
        addedByOsnProfileId: "usr_a",
      })
      .run();
    await run(notices.payoutRetired(retired({ now })));
    expect(copies(transport.batches[0])).toEqual([
      ["a@example.test", "actor"],
      ["b@example.test", "owner"],
    ]);
  });

  it("tells a replaced holder even when no one else has an address", async () => {
    // usr_x retired it and osn-api has no address for them.
    const { notices, run, transport } = setup({}, ["usr_a", "usr_x"]);
    await run(
      notices.payoutRetired(
        retired({ actorOsnProfileId: "usr_x", reason: "replaced", holderOsnProfileId: "usr_a" }),
      ),
    );
    expect(copies(transport.batches[0])).toEqual([["a@example.test", "holder"]]);
  });

  it("counts a wedding that is gone as nobody to tell", async () => {
    const { notices, run, transport } = setup();
    const attrs = { kind: "payout_retired", result: "no_recipients" } as const;
    const before = await counterValue(CIRE_METRICS.ownerNotice, attrs);
    await run(notices.payoutRetired(retired({ weddingId: "wed_gone" })));
    expect(transport.batches).toEqual([]);
    expect(await counterValue(CIRE_METRICS.ownerNotice, attrs)).toBe(before + 1);
  });

  it("keeps one wedding's retire budget apart from another's", async () => {
    const { notices, run, transport } = setup({ emailsPerDay: 2 }, ["usr_a", "usr_b"]);
    await run(notices.payoutRetired(retired()));
    await run(notices.payoutRetired(retired({ weddingId: "wed_two" })));
    expect(transport.batches).toHaveLength(2);
  });

  it("always tells the holder of a replace, however many retires came before it", async () => {
    // Retires earlier in the day have spent the wedding's retire budget. Each
    // replace needs the holder to have connected an account again, so their
    // copy is never what a budget bounds.
    const { notices, run, transport } = setup({ emailsPerDay: 2 }, ["usr_a", "usr_b"]);
    await run(notices.payoutRetired(retired()));
    expect(transport.batches).toHaveLength(1);
    await run(
      notices.payoutRetired(
        retired({ actorOsnProfileId: "usr_b", reason: "replaced", holderOsnProfileId: "usr_a" }),
      ),
    );
    expect(transport.batches).toHaveLength(2);
    expect(copies(transport.batches[1])).toEqual([["a@example.test", "holder"]]);
  });
});

/**
 * An owner who removed their Cire data and left: cire keeps nothing naming
 * them afterwards, so the notice spends the wedding's budget only, never a
 * budget keyed by the person.
 */
describe("createOwnerNotices — an owner who left", () => {
  it("spends each wedding's budget alone, and none keyed by the person who left", async () => {
    const { notices, run, transport } = setup({ emailsPerDay: 1 }, ["usr_a", "usr_b"]);
    // usr_a's own budget is spent by a change they made on the other wedding.
    await run(
      notices.ownerChanged({
        weddingId: "wed_two",
        actorOsnProfileId: "usr_a",
        subjectOsnProfileId: "usr_b",
        change: "removed",
      }),
    );
    expect(transport.batches).toHaveLength(1);
    const left = (weddingId: string) =>
      notices.ownerLeft({ weddingId, leaverOsnProfileId: "usr_a" });
    await run(left("wed_one"));
    expect(copiesOf(transport.batches[1])).toEqual(["b@example.test"]);
    // The wedding's budget is now spent; the other wedding's is not.
    await run(left("wed_one"));
    expect(transport.batches).toHaveLength(2);
  });

  it("keeps one wedding's budget apart from another's", async () => {
    const { notices, run, transport } = setup({ emailsPerDay: 1 }, ["usr_a", "usr_b"]);
    await run(notices.ownerLeft({ weddingId: "wed_one", leaverOsnProfileId: "usr_a" }));
    await run(notices.ownerLeft({ weddingId: "wed_two", leaverOsnProfileId: "usr_a" }));
    expect(transport.batches).toHaveLength(2);
  });
});

/**
 * The owner who held the wedding's payout account deleted their OSN account.
 * The erasure has no acting owner and keeps nothing naming the person, so the
 * notice spends the wedding's budget only, and names no one.
 */
describe("createOwnerNotices — a payout account holder erased", () => {
  /** The notice for `weddingId`, marked in `markers` (a fresh store by default). */
  const holderErased = (
    notices: ReturnType<typeof createOwnerNotices>,
    weddingId: string,
    erasedProfileIds: string[],
    markers: OwnerNoticeMarkerStore = memoryOwnerNoticeMarkers(),
    accountId = "acc_erased",
  ) => notices.payoutHolderErased({ weddingId, accountId, erasedProfileIds, markers });

  it("tells every owner outside the erased account, naming no one", async () => {
    // Names nobody, so it asks osn-api for no display name: one call fewer
    // in the erasure's invocation.
    const asked: string[][] = [];
    const { notices, run, transport } = setup(
      {
        resolveDisplays: async (ids) => {
          asked.push([...ids]);
          return new Map();
        },
      },
      ["usr_a", "usr_b", "usr_c"],
    );
    await run(holderErased(notices, "wed_one", ["usr_a", "usr_c"]));
    expect(transport.batches).toEqual([
      [
        {
          template: "registry-payout-holder-erased",
          to: "b@example.test",
          data: {
            weddingName: "Wedding wed_one",
            moneyGiftsUrl: "https://host.example.test/#/w/wed_one/registry/settings",
          },
        },
      ],
    ]);
    expect(asked.flat()).toEqual([]);
  });

  it("names the wedding on other notices' lines, and on this one's names none", async () => {
    const { notices, run } = setup(
      { lookup: async () => ({ answered: false, emails: new Map() }) },
      ["usr_a", "usr_b"],
    );
    const logs = await captureLogs(async () => {
      await run(notices.ownerLeft({ weddingId: "wed_one", leaverOsnProfileId: "usr_a" }));
      await run(holderErased(notices, "wed_two", ["usr_a"]));
    });
    const lines = logs.split("\n").filter((line) => line.includes("owner notice not sent"));
    expect(lines.find((line) => line.includes('"kind":"owner_left"'))).toContain("wed_one");
    expect(lines.find((line) => line.includes('"kind":"payout_holder_erased"'))).not.toContain(
      "wed_two",
    );
  });

  it("counts a wedding that is gone as nobody to tell", async () => {
    const { notices, run, transport } = setup();
    const attrs = { kind: "payout_holder_erased", result: "no_recipients" } as const;
    const before = await counterValue(CIRE_METRICS.ownerNotice, attrs);
    await run(holderErased(notices, "wed_gone", ["usr_a"]));
    expect(transport.batches).toEqual([]);
    expect(await counterValue(CIRE_METRICS.ownerNotice, attrs)).toBe(before + 1);
  });

  it("spends the wedding's budget alone, and writes none keyed by a person", async () => {
    const { notices, run, transport, db } = setup({ emailsPerDay: 1 }, ["usr_a", "usr_b"]);
    // A fresh marker store each time, so the budget, not a marker, holds the second.
    const erased = () => holderErased(notices, "wed_one", ["usr_a"]);
    await run(erased());
    expect(copiesOf(transport.batches[0])).toEqual(["b@example.test"]);
    // The wedding's budget is now spent.
    await run(erased());
    expect(transport.batches).toHaveLength(1);
    expect(
      db
        .select()
        .from(ownerNoticeBudget)
        .all()
        .map((row) => row.key),
    ).toEqual(["wedding:wed_one"]);
  });

  it("marks each owner told by a keyed digest, and tells no marked owner again", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    const markers = memoryOwnerNoticeMarkers();
    const attrs = { kind: "payout_holder_erased", result: "already_sent" } as const;
    const readFailed = { op: "read", result: "failed" } as const;
    const readOk = { op: "read", result: "ok" } as const;
    const failedBefore = await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, readFailed);
    const okBefore = await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, readOk);
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    // No mark yet is an answer, not a failure, and asks for no second read:
    // one read and one write a notice.
    expect(await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, readFailed)).toBe(failedBefore);
    expect(await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, readOk)).toBe(okBefore + 1);
    expect(transport.batches).toHaveLength(1);
    const [mark] = markers.markers();
    expect(mark).toEqual({
      v: 1,
      kind: "payout_holder_erased",
      at: expect.any(Number),
      weddingId: "wed_one",
      accountId: "acc_erased",
      // HMAC-SHA-256 of `wed_one:usr_b` under the fixed local key.
      told: ["4f24fe0d39324dc8d1d87920187426df756a9a8d038817df3d9143b252e1fcb6"],
    });
    expect(JSON.stringify(mark)).not.toContain("usr_b");
    const before = await counterValue(CIRE_METRICS.ownerNotice, attrs);
    const reads = await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, {
      op: "read",
      result: "ok",
    });
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches).toHaveLength(1);
    expect(await counterValue(CIRE_METRICS.ownerNotice, attrs)).toBe(before + 1);
    expect(
      await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, { op: "read", result: "ok" }),
    ).toBe(reads + 1);
  });

  it("tells an owner the mark does not hold, and only them, keeping the owners it holds", async () => {
    // An owner seated after the first send — or removed before it and seated
    // again by a restore — is not in the mark.
    const { notices, run, transport, db } = setup({}, ["usr_a", "usr_b"]);
    const markers = memoryOwnerNoticeMarkers();
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    const [first] = markers.markers();
    db.insert(weddingHosts).values(ownerSeat("wed_one", "usr_c")).run();
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches.map(copiesOf)).toEqual([["b@example.test"], ["Shared@example.test"]]);
    const [second] = markers.markers();
    expect(second?.told).toContain(first?.told[0]);
    expect(second?.told).toEqual(
      [
        await Effect.runPromise(markers.digest("wed_one", "usr_b")),
        await Effect.runPromise(markers.digest("wed_one", "usr_c")),
      ].toSorted(),
    );
  });

  it("a read that fails over a kept mark mails every owner, then adds to that mark", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b", "usr_c"]);
    const memory = memoryOwnerNoticeMarkers();
    // A mark that holds usr_b, told by an earlier call.
    const toldB = await Effect.runPromise(memory.digest("wed_one", "usr_b"));
    // An owner told before who has left the wedding since: kept, though not mailed.
    const toldGone = await Effect.runPromise(memory.digest("wed_one", "usr_gone"));
    await Effect.runPromise(
      memory.mark({
        v: 1,
        kind: "payout_holder_erased",
        at: 1,
        weddingId: "wed_one",
        accountId: "acc_erased",
        told: [toldB, toldGone],
      }),
    );
    let reads = 0;
    const flaky: OwnerNoticeMarkerStore = {
      read: (id) =>
        Effect.suspend(() =>
          reads++ === 0
            ? Effect.fail(new OwnerNoticeMarkerError({ reason: "timeout" }))
            : memory.read(id),
        ),
      mark: memory.mark,
      digest: memory.digest,
    };
    await run(holderErased(notices, "wed_one", ["usr_a"], flaky));
    // The first read failed, so every owner was mailed.
    expect(transport.batches.map(copiesOf)).toEqual([["b@example.test", "Shared@example.test"]]);
    expect(reads).toBe(2);
    const [mark] = memory.markers();
    expect(mark?.told).toEqual(
      [toldB, toldGone, await Effect.runPromise(memory.digest("wed_one", "usr_c"))].toSorted(),
    );
  });

  it("honours a mark only under the key it was written with", async () => {
    // One bucket, two keys: the digests are keyed, so a mark written under one
    // key holds no owner for a store holding another.
    const objects = new Map<string, string>();
    const bucket = {
      get: async (key: string) => {
        const body = objects.get(key);
        return body === undefined ? null : { text: async () => body };
      },
      put: async (key: string, value: string) => {
        objects.set(key, value);
        return {};
      },
    };
    const underA = r2OwnerNoticeMarkers(bucket, { key: "a".repeat(32) });
    const underB = r2OwnerNoticeMarkers(bucket, { key: "b".repeat(32) });
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    await run(holderErased(notices, "wed_one", ["usr_a"], underA));
    await run(holderErased(notices, "wed_one", ["usr_a"], underA));
    expect(transport.batches).toHaveLength(1);
    await run(holderErased(notices, "wed_one", ["usr_a"], underB));
    expect(transport.batches).toHaveLength(2);
  });

  it("with no key, tells every owner and keeps no mark", async () => {
    const calls: string[] = [];
    const noKey = r2OwnerNoticeMarkers(
      {
        get: async () => {
          calls.push("get");
          return null;
        },
        put: async () => {
          calls.push("put");
          return {};
        },
      },
      { key: undefined },
    );
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    const noKeyFailures = await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, {
      op: "write",
      result: "failed",
    });
    const logs = await captureLogs(() => run(holderErased(notices, "wed_one", ["usr_a"], noKey)));
    await run(holderErased(notices, "wed_one", ["usr_a"], noKey));
    // Sent each time, never guarded, never written.
    expect(transport.batches.map(copiesOf)).toEqual([["b@example.test"], ["b@example.test"]]);
    expect(calls).toEqual([]);
    expect(logs).toContain('"reason":"no_key"');
    expect(
      await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, { op: "write", result: "failed" }),
    ).toBe(noKeyFailures + 2);
  });

  it("marks every owner one shared address reached", async () => {
    // usr_c and usr_d share an address, so one copy tells both.
    const { notices, run, transport } = setup({}, ["usr_a", "usr_c", "usr_d"]);
    const markers = memoryOwnerNoticeMarkers();
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches.map(copiesOf)).toEqual([["Shared@example.test"]]);
    const [mark] = markers.markers();
    expect(mark?.told).toHaveLength(2);
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches).toHaveLength(1);
  });

  it("asks osn-api nothing, and marks nothing, when no owner outside the account is left", async () => {
    const asked: string[][] = [];
    const { notices, run, transport } = setup(
      {
        lookup: async (ids) => {
          asked.push([...ids]);
          return { answered: true, emails: new Map() };
        },
      },
      ["usr_a", "usr_b"],
    );
    const markers = memoryOwnerNoticeMarkers();
    const nobody = { kind: "payout_holder_erased", result: "no_recipients" } as const;
    const before = await counterValue(CIRE_METRICS.ownerNotice, nobody);
    await run(holderErased(notices, "wed_one", ["usr_a", "usr_b"], markers));
    expect(asked).toEqual([]);
    expect(transport.batches).toEqual([]);
    expect(markers.markers()).toEqual([]);
    // Nobody to tell is not the same as everybody told.
    expect(await counterValue(CIRE_METRICS.ownerNotice, nobody)).toBe(before + 1);
  });

  it("a mark for another account on the wedding, or for the account on another wedding, stops nothing", async () => {
    const { notices, run, transport } = setup({}, ["usr_a", "usr_b"]);
    const markers = memoryOwnerNoticeMarkers();
    await run(holderErased(notices, "wed_one", ["usr_a"], markers, "acc_earlier"));
    await run(holderErased(notices, "wed_two", ["usr_a"], markers));
    expect(transport.batches).toHaveLength(2);
    // The account's own notice on the first wedding still goes.
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches).toHaveLength(3);
    expect(markers.markers()).toHaveLength(3);
  });

  it("marks nothing when the send fails, so a call after a restore still tells the owners", async () => {
    let failing = true;
    const batches: SendEmailInput[][] = [];
    const { notices, run } = setup(
      {
        emailLayer: Layer.succeed(EmailService, {
          send: () => Effect.die("send should not be called when sendBatch exists"),
          sendBatch: (inputs) =>
            Effect.suspend(() => {
              if (failing) return Effect.fail(new EmailError({ reason: "dispatch_failed" }));
              batches.push([...inputs]);
              return Effect.void;
            }),
        }),
      },
      ["usr_a", "usr_b"],
    );
    const markers = memoryOwnerNoticeMarkers();
    const logs = await captureLogs(() => run(holderErased(notices, "wed_one", ["usr_a"], markers)));
    expect(batches).toEqual([]);
    expect(markers.markers()).toEqual([]);
    const failedLine = logs.split("\n").find((line) => line.includes("owner notice failed"));
    expect(failedLine).toContain('"kind":"payout_holder_erased"');
    expect(failedLine).toContain('"error":"EmailError"');
    expect(failedLine).not.toContain("wed_one");
    failing = false;
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(copiesOf(batches[0])).toEqual(["b@example.test"]);
    expect(markers.markers()).toHaveLength(1);
  });

  it("marks nothing when osn-api does not answer, so a call after a restore still tells the owners", async () => {
    let down = true;
    const { notices, run, transport } = setup(
      {
        lookup: async (ids) =>
          down
            ? { answered: false, emails: new Map() }
            : {
                answered: true,
                emails: new Map(
                  ids.flatMap((id) => (ADDRESSES[id] ? [[id, ADDRESSES[id]] as const] : [])),
                ),
              },
      },
      ["usr_a", "usr_b"],
    );
    const markers = memoryOwnerNoticeMarkers();
    const failed = { kind: "payout_holder_erased", result: "failed" } as const;
    const written = { op: "write", result: "ok" } as const;
    const writeFailed = { op: "write", result: "failed" } as const;
    const before = {
      failed: await counterValue(CIRE_METRICS.ownerNotice, failed),
      written: await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, written),
      writeFailed: await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, writeFailed),
    };
    const logs = await captureLogs(() => run(holderErased(notices, "wed_one", ["usr_a"], markers)));
    expect(transport.batches).toEqual([]);
    expect(markers.markers()).toEqual([]);
    expect(await counterValue(CIRE_METRICS.ownerNotice, failed)).toBe(before.failed + 1);
    // Nothing went, so no write is tried at all.
    expect(await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, writeFailed)).toBe(
      before.writeFailed,
    );
    // The payout-holder notice's lines name no id, the wedding's included.
    const notSent = logs.split("\n").find((line) => line.includes("owner notice not sent"));
    expect(notSent).toContain('"kind":"payout_holder_erased"');
    expect(notSent).toContain('"result":"failed"');
    expect(notSent).not.toContain("wed_one");
    down = false;
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(copiesOf(transport.batches[0])).toEqual(["b@example.test"]);
    expect(markers.markers()).toHaveLength(1);
    expect(await counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, written)).toBe(
      before.written + 1,
    );
  });

  it("marks only the owners a copy went to, so a later call reaches the rest and no one twice", async () => {
    // osn-api answers for usr_b alone at first: only usr_b is marked told.
    let partial = true;
    const { notices, run, transport } = setup(
      {
        lookup: async (ids) =>
          partial
            ? { answered: false, emails: new Map([["usr_b", "b@example.test"]]) }
            : {
                answered: true,
                emails: new Map(
                  ids.flatMap((id) => (ADDRESSES[id] ? [[id, ADDRESSES[id]] as const] : [])),
                ),
              },
      },
      ["usr_a", "usr_b", "usr_c"],
    );
    const markers = memoryOwnerNoticeMarkers();
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    const [mark] = markers.markers();
    expect(mark?.told).toEqual([await Effect.runPromise(markers.digest("wed_one", "usr_b"))]);
    partial = false;
    await run(holderErased(notices, "wed_one", ["usr_a"], markers));
    expect(transport.batches.map(copiesOf)).toEqual([["b@example.test"], ["Shared@example.test"]]);
    expect(markers.markers()[0]?.told).toHaveLength(2);

    // The budget holding a copy back marks only the owner it let through.
    const budget = setup({ emailsPerDay: 1 }, ["usr_a", "usr_b", "usr_c"]);
    const budgetMarkers = memoryOwnerNoticeMarkers();
    await budget.run(holderErased(budget.notices, "wed_one", ["usr_a"], budgetMarkers));
    expect(budget.transport.batches.map(copiesOf)).toEqual([["b@example.test"]]);
    const [held] = budgetMarkers.markers();
    expect(held?.told).toEqual([await Effect.runPromise(budgetMarkers.digest("wed_one", "usr_b"))]);
  });
});

const copiesOf = (batch: SendEmailInput[] | undefined) => (batch ?? []).map((m) => m.to);

describe("formatRestoreUntil", () => {
  it("prints the instant in UTC", () => {
    expect(formatRestoreUntil(new Date("2026-10-09T14:05:00Z"))).toBe(
      "9 October 2026 at 14:05 UTC",
    );
  });
});

describe("createOwnerNotices — each way a notice ends", () => {
  const removeB = (actor = "usr_a") => ({
    weddingId: "wed_one",
    actorOsnProfileId: actor,
    subjectOsnProfileId: "usr_b",
    change: "removed" as const,
  });

  it("swallows a failed batch send, counted as failed", async () => {
    const failing = batchTransport(true);
    const { notices, run } = setup({ emailLayer: failing.layer });
    const before = await noticeCount("owner_change", "failed");
    await run(notices.ownerChanged(removeB()));
    expect(failing.attempts.count).toBe(1);
    expect(await noticeCount("owner_change", "failed")).toBe(before + 1);
  });

  it("mails whoever osn-api did answer for, even when another call failed", async () => {
    const { notices, run, transport } = setup({
      lookup: async () => ({ answered: false, emails: new Map([["usr_b", "b@example.test"]]) }),
    });
    const before = await noticeCount("owner_change", "sent");
    await run(notices.ownerChanged(removeB()));
    expect(transport.batches.map((b) => b.map((m) => m.to))).toEqual([["b@example.test"]]);
    expect(await noticeCount("owner_change", "sent")).toBe(before + 1);
  });

  it("counts an answer with no addresses as no recipients", async () => {
    const { notices, run, transport } = setup({
      lookup: async () => ({ answered: true, emails: new Map() }),
    });
    const before = await noticeCount("owner_change", "no_recipients");
    await run(notices.ownerChanged(removeB()));
    expect(transport.batches).toEqual([]);
    expect(await noticeCount("owner_change", "no_recipients")).toBe(before + 1);
  });

  it("still sends, with generic names, when the display lookup throws", async () => {
    const { notices, run, transport } = setup({
      resolveDisplays: async () => {
        throw new Error("osn-api down");
      },
    });
    await run(notices.ownerChanged(removeB()));
    const [batch] = transport.batches;
    const toB = batch?.find((m) => m.to === "b@example.test");
    expect(toB?.template === "wedding-owner-change" && toB.data.actorName).toBeNull();
  });

  it("keeps one wedding's and one owner's budget apart from another's", async () => {
    const { notices, run, transport } = setup({
      emailsPerDay: 3,
    });
    const removeUsrB = (weddingId: string, actorOsnProfileId: string) =>
      notices.ownerChanged({
        weddingId,
        actorOsnProfileId,
        subjectOsnProfileId: "usr_b",
        change: "removed",
      });
    await run(removeUsrB("wed_one", "usr_a"));
    await run(removeUsrB("wed_two", "usr_c"));
    expect(transport.batches).toHaveLength(2);
  });

  it("spends the wedding's budget across owners taking turns", async () => {
    const { notices, run, transport } = setup({
      emailsPerDay: 3,
    });
    const before = await noticeCount("owner_change", "throttled");
    await run(notices.ownerChanged(removeB("usr_a")));
    await run(notices.ownerChanged(removeB("usr_c")));
    expect(transport.batches).toHaveLength(1);
    expect(await noticeCount("owner_change", "throttled")).toBe(before + 1);
  });
});
