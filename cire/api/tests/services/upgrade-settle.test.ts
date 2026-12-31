import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  type BillingBinding,
  createPurchaseClient,
  type PurchaseStatus,
} from "../../src/services/billing";
import { createPurchaseSettler } from "../../src/services/upgrade-settle";
import {
  NOTICE_TIMEOUT,
  type RefundNotice,
  type RefundNoticeResult,
} from "../../src/services/upgrades";
import { beforeStatement } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { storedBeforeGuard } from "../test-helpers/stored-before-guard";

type Db = ReturnType<typeof createDb>;
type Method = "purchaseStatus" | "completePurchase" | "refundPurchase" | "acknowledgePurchase";

const REF = "upg_bloom";
const WEDDING = "wed_bloom";
const SEEDED_S = 1_790_000_000;
const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;
const OPEN = ["pending", "expired", "failed", "mismatch"] as const;

const REFUND_ANSWERS: ReadonlySet<string> = new Set(["refunding", "refunded", "refund_failed"]);

function worker(
  status: PurchaseStatus,
  over: {
    readonly productId?: string;
    readonly amountTotal?: number | null;
    readonly refundsAs?: "refunding" | "refunded" | "refund_failed";
  } = {},
) {
  const held = { status, acknowledged: null as PurchaseStatus | null };
  const failing = new Map<Method, string>();
  const during = new Map<Method, () => void>();
  const turn = <A extends object>(method: Method, answer: () => A) => {
    const hook = during.get(method);
    during.delete(method);
    hook?.();
    const error = failing.get(method);
    return Promise.resolve(error === undefined ? answer() : { ok: false, error });
  };
  const fake = fakeBillingBinding({
    purchaseStatus: ({ reference }) =>
      turn("purchaseStatus", () => ({
        ok: true,
        reference,
        productId: over.productId ?? "wedding_gold",
        status: held.status,
        acknowledgedStatus: held.acknowledged,
        currency: "AUD",
        amountTotal: over.amountTotal === undefined ? 7900 : over.amountTotal,
        amountTax: null,
        amountRefundedByPerson: 0,
        expiresAt: NOW_MS,
      })),
    completePurchase: () =>
      turn("completePurchase", () => {
        if (held.status !== "paid" && held.status !== "completed") {
          return { ok: false, error: "purchase_state_refused" };
        }
        held.status = "completed";
        return { ok: true, status: "completed" };
      }),
    refundPurchase: () =>
      turn("refundPurchase", () => {
        if (held.status === "paid") held.status = over.refundsAs ?? "refunding";
        return REFUND_ANSWERS.has(held.status)
          ? { ok: true, status: held.status }
          : { ok: false, error: "purchase_state_refused" };
      }),
    acknowledgePurchase: ({ status: said }) =>
      turn("acknowledgePurchase", () => {
        if (held.status === said) held.acknowledged = said;
        return { ok: true, status: held.status, acknowledged: held.status === said };
      }),
  } as Partial<BillingBinding>);
  return {
    held,
    failing,
    during,
    binding: fake.binding,
    calls: fake.calls,
    said: () =>
      fake.calls.map(({ method, input }) =>
        method === "acknowledgePurchase" ? `${method} ${input.status}` : method,
      ),
  };
}

type FakeWorker = ReturnType<typeof worker>;

interface Seed {
  readonly tier?: string;
  readonly grantedBy?: string;
  readonly deleted?: boolean;
  readonly noWedding?: boolean;
  readonly row?: {
    readonly status: string;
    readonly product?: string;
    readonly fromTier?: "ivory" | "gold" | null;
    readonly shape?: string;
  };
  readonly sale?: boolean;
  readonly refund?: {
    readonly status: string;
    readonly shape?: string;
    readonly notified?: boolean;
  };
}

function seed(db: Db, given: Seed) {
  if (given.noWedding !== true) {
    db.$client
      .query(
        `INSERT INTO weddings (id, slug, display_name, code_style, currency, tier, tier_granted_by,
           deleted_at, created_at, updated_at)
         VALUES (?, 'bloom', 'Bloom', 'secure', 'AUD', ?, ?, ?, ?, ?)`,
      )
      .run(
        WEDDING,
        given.tier ?? "ivory",
        given.grantedBy ?? null,
        given.deleted === true ? SEEDED_S : null,
        SEEDED_S,
        SEEDED_S,
      );
  }
  if (given.row !== undefined) {
    db.$client
      .query(
        `INSERT INTO wedding_upgrade_purchases
           (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
            created_by_osn_profile_id, created_at, updated_at, billing_shape)
         VALUES (?, ?, ?, ?, ?, 'cs_bloom', 'usr_owner', ?, ?, ?)`,
      )
      .run(
        REF,
        WEDDING,
        given.row.product ?? "gold",
        given.row.fromTier === undefined ? "ivory" : given.row.fromTier,
        given.row.status,
        SEEDED_S,
        SEEDED_S,
        given.row.shape ?? "billing_worker",
      );
  }
  if (given.sale === true) {
    db.$client
      .query(
        `INSERT INTO platform_sales (id, purchase_id, entitlement, amount_minor, currency, settled_at)
         VALUES ('sal_seed', ?, 'gold', 7900, 'AUD', ?)`,
      )
      .run(REF, SEEDED_S);
  }
  if (given.refund !== undefined) {
    db.$client
      .query(
        `INSERT INTO platform_refunds
           (id, purchase_id, entitlement, amount_minor, currency, reason, status,
            owners_notified_at, created_at, updated_at, billing_shape)
         VALUES ('rfd_seed', ?, 'gold', 7900, 'AUD', 'already_held', ?, ?, ?, ?, ?)`,
      )
      .run(
        REF,
        given.refund.status,
        given.refund.notified === true ? SEEDED_S : null,
        SEEDED_S,
        SEEDED_S,
        given.refund.shape ?? "billing_worker",
      );
  }
}

const one = (db: Db, text: string): unknown => db.$client.query(text).get() ?? null;

function records(db: Db) {
  return {
    row: one(db, "SELECT status FROM wedding_upgrade_purchases") as { status: string } | null,
    tier: one(db, "SELECT tier, tier_source, tier_granted_by FROM weddings"),
    sales: db.$client.query("SELECT entitlement, amount_minor, currency FROM platform_sales").all(),
    refunds: db.$client.query("SELECT status, reason FROM platform_refunds").all() as {
      status: string;
      reason: string;
    }[],
  };
}

function watchWrites(db: Db): string[] {
  const client = db.$client;
  const query = client.query.bind(client);
  const writes: string[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (text: string) => {
      const write = /^(insert into|update) "(\w+)"/i.exec(text);
      if (write) writes.push(`${write[1]} ${write[2]}`);
      return query(text);
    },
  });
  return writes;
}

function failStatements(db: Db, pattern: RegExp): () => void {
  const client = db.$client;
  const query = client.query.bind(client);
  let broken = true;
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (text: string) => {
      if (broken && pattern.test(text)) throw new Error("D1_ERROR: storage reset");
      return query(text);
    },
  });
  return () => {
    broken = false;
  };
}

function settler(
  db: Db,
  from: FakeWorker,
  notifyRefund?: (refund: RefundNotice) => Effect.Effect<RefundNoticeResult, never, DbService>,
) {
  let minted = 0;
  const { settle } = createPurchaseSettler({
    purchases: createPurchaseClient(from.binding),
    notifyRefund,
    now: () => Temporal.Instant.fromEpochMilliseconds(NOW_MS),
    newId: (prefix) => `${prefix}_${(minted += 1)}`,
  });
  return () =>
    Effect.runPromise(
      settle(REF).pipe(
        Effect.map(({ answer }) => answer),
        Effect.provideService(DbService, db),
      ),
    );
}

const mailbox = () => {
  const sent: RefundNotice[] = [];
  return {
    sent,
    notify: (refund: RefundNotice) =>
      Effect.sync((): RefundNoticeResult => {
        sent.push(refund);
        return "sent";
      }),
  };
};

const settled = (tier: string, outcome: string) =>
  counterValue(CIRE_METRICS.upgradePurchaseSettled, { tier, outcome });

const grantLands = (db: Db) =>
  db.$client.exec(
    `UPDATE wedding_upgrade_purchases SET status = 'succeeded';
     UPDATE weddings SET tier = 'gold', tier_source = 'purchase', tier_granted_by = 'stripe:${REF}';
     INSERT INTO platform_sales (id, purchase_id, entitlement, amount_minor, currency, settled_at)
     VALUES ('sal_other', '${REF}', 'gold', 7900, 'AUD', ${SEEDED_S});`,
  );

const refundStands = (db: Db, status: string) =>
  db.$client.exec(
    `UPDATE wedding_upgrade_purchases SET status = '${status}';
     UPDATE platform_refunds SET status = '${status}';`,
  );

const refundRecorded = (db: Db, status: string) =>
  db.$client.exec(
    `UPDATE wedding_upgrade_purchases SET status = '${status}';
     INSERT INTO platform_refunds
       (id, purchase_id, entitlement, amount_minor, currency, reason, status, created_at,
        updated_at, billing_shape)
     VALUES ('rfd_other', '${REF}', 'gold', 7900, 'AUD', 'already_held', '${status}',
       ${SEEDED_S}, ${SEEDED_S}, 'billing_worker');`,
  );

const PLACED = "upgrade settle found records it cannot place";
const GOLD_SALE = { entitlement: "gold", amount_minor: 7900, currency: "AUD" };

describe("settle: a purchase whose page closed unpaid", () => {
  it.each(["pending", "failed", "mismatch"])(
    "closes a row that is %s, in one write, and tells the Worker nothing",
    async (status) => {
      const db = createDb(":memory:");
      seed(db, { row: { status } });
      const from = worker("expired");
      const writes = watchWrites(db);
      const before = await settled("gold", "expired");
      expect(await settler(db, from)()).toBe("done");
      expect(writes).toEqual(["update wedding_upgrade_purchases"]);
      expect(one(db, "SELECT status, updated_at FROM wedding_upgrade_purchases")).toEqual({
        status: "expired",
        updated_at: NOW_S,
      });
      expect(from.said()).toEqual(["purchaseStatus"]);
      expect(await settled("gold", "expired")).toBe(before + 1);
    },
  );

  it("writes nothing for a row already expired", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "expired" } });
    const from = worker("expired");
    const writes = watchWrites(db);
    const before = await settled("gold", "replayed");
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus"]);
    expect(await settled("gold", "replayed")).toBe(before + 1);
  });

  it("writes nothing with no row, and says so at info alone", async () => {
    const db = createDb(":memory:");
    const from = worker("expired");
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(logs).toContain("upgrade settle for an expired purchase cire does not hold");
    expect(logs).not.toContain("ERROR");
  });
});

describe("settle: nothing to do yet", () => {
  it.each([
    ["open", { row: { status: "pending" } }],
    ["refunding", { row: { status: "refunding" }, refund: { status: "refunding" } }],
    ["completed", { row: { status: "succeeded" }, sale: true }],
  ] as const)("a %s purchase writes nothing and calls nothing", async (status, given) => {
    const db = createDb(":memory:");
    seed(db, given);
    const from = worker(status);
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus"]);
    expect(logs).not.toContain("ERROR");
  });

  it("logs a completed purchase with no sale at error, and still writes nothing", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("completed");
    const writes = watchWrites(db);
    const before = await settled("gold", "unknown");
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
    expect(logs).toContain("ERROR");
    expect(logs).toContain("upgrade settle for a completed purchase with no sale");
    expect(logs).toContain(REF);
    expect(await settled("gold", "unknown")).toBe(before + 1);
  });
});

describe("settle: a paid purchase cire can grant", () => {
  it("grants whatever amount the Worker took, and records that amount beside the price it opened at", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    db.$client
      .query(
        "UPDATE wedding_upgrade_purchases SET price_amount_minor = 7900, price_currency = 'AUD' WHERE id = ?",
      )
      .run(REF);
    const from = worker("paid", { amountTotal: 5390 });
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toMatchObject({
      row: { status: "succeeded" },
      tier: { tier: "gold" },
      sales: [{ entitlement: "gold", amount_minor: 5390, currency: "AUD" }],
      refunds: [],
    });
    expect(
      one(db, "SELECT amount_minor, currency, price_amount_minor FROM wedding_upgrade_purchases"),
    ).toEqual({ amount_minor: 5390, currency: "AUD", price_amount_minor: 7900 });
  });

  it.each(OPEN)("grants a row that is %s, then completes it at the Worker", async (status) => {
    const db = createDb(":memory:");
    seed(db, { row: { status } });
    const from = worker("paid");
    const before = await settled("gold", "granted");
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toEqual({
      row: { status: "succeeded" },
      tier: { tier: "gold", tier_source: "purchase", tier_granted_by: `stripe:${REF}` },
      sales: [GOLD_SALE],
      refunds: [],
    });
    expect(
      one(
        db,
        "SELECT amount_minor, currency, payment_intent_id, updated_at FROM wedding_upgrade_purchases",
      ),
    ).toEqual({
      amount_minor: 7900,
      currency: "AUD",
      payment_intent_id: null,
      updated_at: NOW_S,
    });
    expect(one(db, "SELECT id, purchase_id, settled_at FROM platform_sales")).toEqual({
      id: "sal_1",
      purchase_id: REF,
      settled_at: NOW_S,
    });
    expect(from.said()).toEqual(["purchaseStatus", "completePurchase"]);
    expect(await settled("gold", "granted")).toBe(before + 1);
  });

  it.each([
    ["wedding_crimson", "crimson", "ivory", "ivory"],
    ["wedding_crimson_from_gold", "crimson", "gold", "gold"],
  ] as const)("grants %s to a wedding on the tier it was priced from", async (...given) => {
    const [productId, product, fromTier, tier] = given;
    const db = createDb(":memory:");
    seed(db, { tier, row: { status: "pending", product, fromTier } });
    const from = worker("paid", { productId });
    expect(await settler(db, from)()).toBe("done");
    expect(records(db).tier).toMatchObject({ tier: "crimson" });
    expect(from.said()).toEqual(["purchaseStatus", "completePurchase"]);
  });

  it("completes a purchase whose sale is recorded already, writing nothing", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "succeeded" }, sale: true });
    const from = worker("paid");
    const writes = watchWrites(db);
    const before = await settled("gold", "replayed");
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "completePurchase"]);
    expect(await settled("gold", "replayed")).toBe(before + 1);
  });

  it("completes, and never refunds, a sold purchase whose wedding is purged", async () => {
    const db = createDb(":memory:");
    seed(db, { noWedding: true, sale: true });
    const from = worker("paid");
    const writes = watchWrites(db);
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "completePurchase"]);
  });

  it("makes one sale and one raise of two settles of one payment", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid");
    const granted = await settled("gold", "granted");
    const settle = settler(db, from);
    const other = settler(db, from);
    expect(await Promise.all([settle(), other()])).toEqual(["done", "done"]);
    expect(records(db)).toMatchObject({
      row: { status: "succeeded" },
      tier: { tier: "gold" },
      sales: [GOLD_SALE],
      refunds: [],
    });
    expect(from.held.status).toBe("completed");
    expect(await settled("gold", "granted")).toBe(granted + 1);
  });

  it("tells the Worker only once the sale is recorded", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid");
    let atCall: unknown = null;
    from.during.set("completePurchase", () => {
      atCall = records(db);
    });
    await settler(db, from)();
    expect(atCall).toMatchObject({ row: { status: "succeeded" }, sales: [GOLD_SALE] });
  });

  it("tells the Worker nothing when the grant fails to write, and finishes on the next settle", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid");
    const repair = failStatements(db, /^update "wedding_upgrade_purchases"/i);
    const settle = settler(db, from);
    const logs = await captureLogs(async () => {
      expect(await settle()).toBe("retry");
    });
    expect(logs).toContain("upgrade settle failed");
    expect(from.said()).toEqual(["purchaseStatus"]);
    repair();
    expect(await settle()).toBe("done");
    expect(records(db).sales).toEqual([GOLD_SALE]);
    expect(from.held.status).toBe("completed");
  });
});

describe("settle: a paid purchase cire cannot grant", () => {
  it.each([
    ["wedding_not_live", { deleted: true, row: { status: "pending" } }, "wedding_gold"],
    ["already_held", { tier: "gold", row: { status: "expired" } }, "wedding_gold"],
    [
      "not_from_tier",
      { tier: "ivory", row: { status: "failed", product: "crimson", fromTier: "gold" } },
      "wedding_crimson_from_gold",
    ],
    ["unknown_tier", { tier: "platinum", row: { status: "mismatch" } }, "wedding_gold"],
  ] as const)("claims a refund for %s, then asks the Worker for it", async (...given) => {
    const [reason, seeded, productId] = given;
    const db = createDb(":memory:");
    if (reason === "unknown_tier") {
      storedBeforeGuard(db.$client, "weddings_tier_values", () => seed(db, seeded));
    } else seed(db, seeded);
    const from = worker("paid", { productId });
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).toContain("upgrade settle refunding a payment it cannot grant");
    expect(logs).toContain(reason);
    const after = records(db);
    expect(after.row).toEqual({ status: "refunding" });
    expect(after.refunds).toEqual([{ status: "refunding", reason }]);
    expect(after.sales).toEqual([]);
    expect(after.tier).toMatchObject({
      tier: "tier" in seeded ? seeded.tier : "ivory",
      tier_granted_by: null,
    });
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "refundPurchase"]);
  });

  it("records the claim as the Worker's, with what was paid and no Stripe id", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "pending" } });
    await settler(db, worker("paid"))();
    expect(one(db, "SELECT * FROM platform_refunds")).toEqual({
      id: "rfd_1",
      purchase_id: REF,
      entitlement: "gold",
      payment_intent_id: null,
      amount_minor: 7900,
      currency: "AUD",
      reason: "already_held",
      status: "refunding",
      refund_id: null,
      owners_notified_at: null,
      created_at: NOW_S,
      updated_at: NOW_S,
      billing_shape: "billing_worker",
    });
    expect(
      one(db, "SELECT amount_minor, currency, updated_at FROM wedding_upgrade_purchases"),
    ).toEqual({ amount_minor: 7900, currency: "AUD", updated_at: NOW_S });
  });

  it.each([
    ["wedding_gold", "gold"],
    ["wedding_crimson", "crimson"],
    ["wedding_crimson_from_gold", "crimson"],
  ])("claims one refund of %s for a purged wedding, however often it hears", async (...given) => {
    const [productId, tier] = given;
    const db = createDb(":memory:");
    const from = worker("paid", { productId });
    const settle = settler(db, from);
    expect(await settle()).toBe("done");
    from.held.status = "paid";
    expect(await settle()).toBe("done");
    expect(db.$client.query("SELECT * FROM platform_refunds").all()).toEqual([
      {
        id: "rfd_1",
        purchase_id: REF,
        entitlement: tier,
        payment_intent_id: null,
        amount_minor: 7900,
        currency: "AUD",
        reason: "wedding_not_live",
        status: "refunding",
        refund_id: null,
        owners_notified_at: null,
        created_at: NOW_S,
        updated_at: NOW_S,
        billing_shape: "billing_worker",
      },
    ]);
    expect(from.said()).toEqual([
      "purchaseStatus",
      "purchaseStatus",
      "refundPurchase",
      "purchaseStatus",
      "refundPurchase",
    ]);
  });

  it("asks again for a refund whose call was lost, writing nothing", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("paid");
    const writes = watchWrites(db);
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "refundPurchase"]);
  });

  it.each([true, false])(
    "reopens a refund marked failed before asking for it (wedding purged: %p)",
    async (noWedding) => {
      const db = createDb(":memory:");
      seed(db, {
        noWedding,
        ...(noWedding ? {} : { row: { status: "refund_failed" } }),
        refund: { status: "refund_failed" },
      });
      const from = worker("paid");
      let atCall: unknown = null;
      from.during.set("refundPurchase", () => {
        atCall = records(db);
      });
      expect(await settler(db, from)()).toBe("done");
      expect(atCall).toMatchObject({
        row: noWedding ? null : { status: "refunding" },
        refunds: [{ status: "refunding" }],
      });
      expect(one(db, "SELECT updated_at FROM platform_refunds")).toEqual({ updated_at: NOW_S });
      expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "refundPurchase"]);
    },
  );

  it("asks the Worker for a refund only once its record reads refunding", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "pending" } });
    const from = worker("paid");
    let atCall: unknown = null;
    from.during.set("refundPurchase", () => {
      atCall = records(db);
    });
    await settler(db, from)();
    expect(atCall).toMatchObject({
      row: { status: "refunding" },
      refunds: [{ status: "refunding" }],
    });
  });

  it("asks for no refund when the claim fails to write", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "pending" } });
    const from = worker("paid");
    const repair = failStatements(db, /^update "wedding_upgrade_purchases"/i);
    const settle = settler(db, from);
    expect(await settle()).toBe("retry");
    expect(from.said()).toEqual(["purchaseStatus"]);
    repair();
    expect(await settle()).toBe("done");
    expect(records(db).refunds).toEqual([{ status: "refunding", reason: "already_held" }]);
    expect(from.held.status).toBe("refunding");
  });

  it("ends when the Worker has the money back at once, and leaves the owners' mail to that change", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "pending" } });
    const from = worker("paid", { refundsAs: "refunded" });
    const mail = mailbox();
    const settle = settler(db, from, mail.notify);
    expect(await settle()).toBe("done");
    expect(records(db)).toMatchObject({
      row: { status: "refunding" },
      refunds: [{ status: "refunding" }],
    });
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "refundPurchase"]);
    expect(mail.sent).toEqual([]);
    from.calls.length = 0;
    expect(await settle()).toBe("done");
    expect(records(db)).toMatchObject({
      row: { status: "auto_refunded" },
      refunds: [{ status: "auto_refunded" }],
    });
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refunded"]);
    expect(from.held.acknowledged).toBe("refunded");
    expect(mail.sent).toHaveLength(1);
  });

  it("records the failure in the same settle when the Worker's refund fails at once", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "pending" } });
    const from = worker("paid", { refundsAs: "refund_failed" });
    const mail = mailbox();
    const logs = await captureLogs(async () => {
      expect(await settler(db, from, mail.notify)()).toBe("done");
    });
    expect(records(db)).toMatchObject({
      row: { status: "refund_failed" },
      refunds: [{ status: "refund_failed" }],
    });
    expect(logs).toContain("upgrade refund failed; a person must return the money");
    expect(from.held.acknowledged).toBe("refund_failed");
    expect(mail.sent).toEqual([]);
  });
});

describe("settle: the wedding changes between the read and the write", () => {
  it.each([
    ["is deleted", "UPDATE weddings SET deleted_at = 1", "wedding_not_live", "ivory"],
    ["reaches the tier", "UPDATE weddings SET tier = 'gold'", "already_held", "gold"],
  ])("refunds, with no raise and no sale, when it %s", async (_, change, reason, tier) => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () => db.$client.exec(change));
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toEqual({
      row: { status: "refunding" },
      tier: { tier, tier_source: null, tier_granted_by: null },
      sales: [],
      refunds: [{ status: "refunding", reason }],
    });
    expect(from.said()).toEqual([
      "purchaseStatus",
      "purchaseStatus",
      "purchaseStatus",
      "refundPurchase",
    ]);
  });

  it.each([
    ["claim", "gold"],
    ["grant", "ivory"],
  ])("leaves a refund already made as it was when it appears before the %s", async (_, tier) => {
    const db = createDb(":memory:");
    seed(db, { tier, row: { status: "pending" } });
    const from = worker("paid");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () =>
      refundRecorded(db, "auto_refunded"),
    );
    await settler(db, from)();
    expect(records(db)).toMatchObject({
      row: { status: "auto_refunded" },
      tier: { tier },
      sales: [],
      refunds: [{ status: "auto_refunded" }],
    });
  });

  it.each([
    ["paid", "refund_failed", "refunding", "refunded"],
    ["refunded", "refunding", "auto_refunded", "succeeded"],
    ["refund_failed", "refunding", "refund_failed", "refunded"],
  ] as const)(
    "on %s, moves a refund's record from %s to %s and leaves a row that reads %s",
    async (status, recorded, moved, row) => {
      const db = createDb(":memory:");
      seed(db, { row: { status: row }, refund: { status: recorded } });
      expect(await settler(db, worker(status))()).toBe("done");
      expect(records(db)).toMatchObject({ row: { status: row }, refunds: [{ status: moved }] });
    },
  );

  it.each([
    ["refunded", "auto_refunded"],
    ["refunded_by_person", "refunded"],
  ] as const)(
    "counts a purchase %s once, as %s, when its first acknowledgement is overtaken",
    async (status, outcome) => {
      const db = createDb(":memory:");
      seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
      const from = worker(status);
      from.during.set("acknowledgePurchase", () => {
        from.held.status = "refund_failed";
        from.during.set("purchaseStatus", () => {
          from.held.status = status;
        });
      });
      const counted = await settled("gold", outcome);
      const replayed = await settled("gold", "replayed");
      expect(await settler(db, from)()).toBe("done");
      expect(from.held.acknowledged).toBe(status);
      expect(await settled("gold", outcome)).toBe(counted + 1);
      expect(await settled("gold", "replayed")).toBe(replayed);
    },
  );

  it("leaves a grant as it was when it appears before the expiry", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("expired");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () =>
      db.$client.exec("UPDATE wedding_upgrade_purchases SET status = 'succeeded'"),
    );
    await settler(db, from)();
    expect(records(db).row).toEqual({ status: "succeeded" });
  });

  it("raises no alarm when a grant lands between its read and its expiry", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("expired");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () => {
      grantLands(db);
      from.held.status = "completed";
    });
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).not.toContain("ERROR");
    expect(records(db)).toMatchObject({ row: { status: "succeeded" }, sales: [GOLD_SALE] });
  });

  it.each([
    ["completes", "paid", "completed", {}, grantLands, "succeeded"],
    [
      "is refunded",
      "paid",
      "refunded",
      { tier: "gold" },
      (db: Db) => refundRecorded(db, "refunding"),
      "auto_refunded",
    ],
  ] as const)(
    "raises no alarm when the purchase %s between cire's read and the Worker's",
    async (...given) => {
      const [, status, next, seeded, change, stands] = given;
      const db = createDb(":memory:");
      seed(db, { ...seeded, row: { status: "pending" } });
      const from = worker(status);
      from.during.set("purchaseStatus", () => {
        change(db);
        from.held.status = next;
      });
      const logs = await captureLogs(async () => {
        expect(await settler(db, from)()).toBe("done");
      });
      expect(logs).not.toContain("ERROR");
      expect(records(db).row).toEqual({ status: stands });
    },
  );

  it.each([
    ["close", "expired", {}],
    ["grant", "paid", {}],
    ["claim", "paid", { tier: "gold" }],
  ] as const)("does not %s a row whose refund record appeared since", async (...given) => {
    const [, status, seeded] = given;
    const db = createDb(":memory:");
    seed(db, { ...seeded, row: { status: "pending" } });
    const from = worker(status);
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () => {
      refundRecorded(db, "refunding");
      db.$client.exec("UPDATE wedding_upgrade_purchases SET status = 'pending'");
      from.held.status = "refunding";
    });
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toMatchObject({ row: { status: "pending" }, sales: [] });
  });

  it("grants, and claims no refund, when it is restored", async () => {
    const db = createDb(":memory:");
    seed(db, { deleted: true, row: { status: "pending" } });
    const from = worker("paid");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () =>
      db.$client.exec("UPDATE weddings SET deleted_at = NULL"),
    );
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).not.toContain("ERROR");
    expect(records(db)).toMatchObject({
      row: { status: "succeeded" },
      tier: { tier: "gold" },
      sales: [GOLD_SALE],
      refunds: [],
    });
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "completePurchase"]);
  });

  it("claims the refund without a row when it is purged", async () => {
    const db = createDb(":memory:");
    seed(db, { deleted: true, row: { status: "pending" } });
    const from = worker("paid");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () =>
      db.$client.exec("PRAGMA foreign_keys = ON; DELETE FROM weddings"),
    );
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toEqual({
      row: null,
      tier: null,
      sales: [],
      refunds: [{ status: "refunding", reason: "wedding_not_live" }],
    });
  });

  it.each([
    ["a purchase row", "wedding_upgrade_purchases"],
    ["a sale", "platform_sales"],
  ])("claims nothing without a row when %s has appeared since", async (_, table) => {
    const db = createDb(":memory:");
    seed(db, {});
    const from = worker("paid");
    beforeStatement(db, /^insert into "platform_refunds"/i, () => {
      db.$client.exec(
        table === "platform_sales"
          ? `INSERT INTO platform_sales VALUES ('sal_x', '${REF}', 'gold', 7900, 'AUD', 1)`
          : `INSERT INTO wedding_upgrade_purchases
               (id, wedding_id, entitlement, from_tier, created_by_osn_profile_id, created_at,
                updated_at, billing_shape)
             VALUES ('${REF}', '${WEDDING}', 'gold', 'ivory', 'usr_owner', 1, 1, 'billing_worker')`,
      );
    });
    expect(await settler(db, from)()).toBe("done");
    expect(records(db).refunds).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "completePurchase"]);
  });

  it("gives up after three rounds of writes that do not land, and asks to be tried again", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    db.$client.exec(
      `CREATE TRIGGER hold BEFORE UPDATE ON wedding_upgrade_purchases
       BEGIN SELECT RAISE(IGNORE); END`,
    );
    const from = worker("paid");
    const before = await settled("gold", "unknown");
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("retry");
    });
    expect(writes.filter((w) => w === "update wedding_upgrade_purchases")).toHaveLength(3);
    expect(logs).toContain("ERROR");
    expect(logs).toContain("upgrade settle could not decide");
    expect(logs).toContain(REF);
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "purchaseStatus"]);
    expect(records(db)).toMatchObject({ row: { status: "pending" }, sales: [] });
    expect(await settled("gold", "unknown")).toBe(before + 1);
  });
});

describe("settle: a refund the Worker made", () => {
  it.each(["refunding", "refund_failed", "refunded"])(
    "moves a record that is %s to auto_refunded, acknowledges it and mails the owners once",
    async (status) => {
      const db = createDb(":memory:");
      seed(db, { row: { status }, refund: { status } });
      const from = worker("refunded");
      const mail = mailbox();
      const settle = settler(db, from, mail.notify);
      const before = await settled("gold", "auto_refunded");
      expect(await settle()).toBe("done");
      expect(await settle()).toBe("done");
      expect(records(db)).toMatchObject({
        row: { status: "auto_refunded" },
        refunds: [{ status: "auto_refunded" }],
      });
      expect(
        one(
          db,
          `SELECT r.updated_at AS record, r.owners_notified_at AS mailed, p.updated_at AS row
           FROM platform_refunds r, wedding_upgrade_purchases p`,
        ),
      ).toEqual({ record: NOW_S, mailed: NOW_S, row: NOW_S });
      expect(from.said()).toEqual([
        "purchaseStatus",
        "acknowledgePurchase refunded",
        "purchaseStatus",
        "acknowledgePurchase refunded",
      ]);
      expect(mail.sent).toEqual([
        { weddingId: WEDDING, tier: "gold", amountMinor: 7900, currency: "AUD" },
      ]);
      expect(await settled("gold", "auto_refunded")).toBe(before + 1);
    },
  );

  it("acknowledges one already recorded, with no write and no mail", async () => {
    const db = createDb(":memory:");
    seed(db, {
      row: { status: "auto_refunded" },
      refund: { status: "auto_refunded", notified: true },
    });
    const from = worker("refunded");
    const mail = mailbox();
    const writes = watchWrites(db);
    expect(await settler(db, from, mail.notify)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refunded"]);
    expect(mail.sent).toEqual([]);
  });

  it("mails the owners once when the first settle's acknowledgement was lost", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    const settle = settler(db, from, mail.notify);
    from.failing.set("acknowledgePurchase", "unavailable");
    expect(await settle()).toBe("retry");
    expect(mail.sent).toEqual([]);
    from.failing.clear();
    expect(await settle()).toBe("done");
    expect(await settle()).toBe("done");
    expect(mail.sent).toHaveLength(1);
    expect(one(db, "SELECT owners_notified_at FROM platform_refunds")).toEqual({
      owners_notified_at: NOW_S,
    });
  });

  it("mails the owners once when two settles of one refund run together", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    const settle = settler(db, from, mail.notify);
    expect(await Promise.all([settle(), settle()])).toEqual(["done", "done"]);
    expect(mail.sent).toHaveLength(1);
  });

  it("mails nobody when the refund fails while it is being acknowledged", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    from.during.set("acknowledgePurchase", () => {
      from.held.status = "refund_failed";
      from.held.acknowledged = "refund_failed";
      refundStands(db, "refund_failed");
    });
    expect(await settler(db, from, mail.notify)()).toBe("done");
    expect(mail.sent).toEqual([]);
    expect(one(db, "SELECT status, owners_notified_at FROM platform_refunds")).toEqual({
      status: "refund_failed",
      owners_notified_at: null,
    });
  });

  it("mails nobody when the record reads failed by the time the mail is claimed", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "auto_refunded" }, refund: { status: "auto_refunded" } });
    const mail = mailbox();
    beforeStatement(db, /^update "platform_refunds"/i, () => refundStands(db, "refund_failed"));
    expect(await settler(db, worker("refunded"), mail.notify)()).toBe("done");
    expect(mail.sent).toEqual([]);
    expect(one(db, "SELECT status, owners_notified_at FROM platform_refunds")).toEqual({
      status: "refund_failed",
      owners_notified_at: null,
    });
  });

  it("leaves the mail to the next settle when the refund lands in the last round", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    from.during.set("acknowledgePurchase", () => {
      from.held.status = "refund_failed";
      from.during.set("acknowledgePurchase", () => {
        from.held.status = "refunded";
      });
    });
    const settle = settler(db, from, mail.notify);
    expect(await settle()).toBe("retry");
    expect(from.held.acknowledged).toBe("refunded");
    expect(records(db).refunds).toMatchObject([{ status: "auto_refunded" }]);
    expect(mail.sent).toEqual([]);
    expect(await settle()).toBe("done");
    expect(mail.sent).toHaveLength(1);
  });

  it("mails nobody for a purged wedding", async () => {
    const db = createDb(":memory:");
    seed(db, { noWedding: true, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    expect(await settler(db, from, mail.notify)()).toBe("done");
    expect(records(db).refunds).toMatchObject([{ status: "auto_refunded" }]);
    expect(mail.sent).toEqual([]);
  });

  it("mails nobody twice for a refund the owners heard of before", async () => {
    const db = createDb(":memory:");
    seed(db, {
      row: { status: "refund_failed" },
      refund: { status: "refund_failed", notified: true },
    });
    const mail = mailbox();
    await settler(db, worker("refunded"), mail.notify)();
    expect(records(db).refunds).toMatchObject([{ status: "auto_refunded" }]);
    expect(mail.sent).toEqual([]);
  });

  it("settles where cire sends no owner mail", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).not.toContain("upgrade refund notice failed");
    expect(logs).not.toContain("ERROR");
    expect(one(db, "SELECT owners_notified_at FROM platform_refunds")).toEqual({
      owners_notified_at: null,
    });
  });

  it.each([
    [
      "no mail recorded",
      "says it sent nothing",
      () => Effect.succeed("not_sent" as const),
      null,
      false,
    ],
    [
      "the mail recorded",
      "cannot say what it sent",
      () => Effect.succeed("unknown" as const),
      NOW_S,
      true,
    ],
    ["the mail recorded", "fails", () => Effect.die(new Error("resend down")), NOW_S, true],
  ] as const)(
    "leaves %s, and the refund settled, when the notice %s",
    async (_, __, notify, recorded, warned) => {
      const db = createDb(":memory:");
      seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
      const logs = await captureLogs(async () => {
        expect(await settler(db, worker("refunded"), notify)()).toBe("done");
      });
      expect(one(db, "SELECT status, owners_notified_at FROM platform_refunds")).toEqual({
        status: "auto_refunded",
        owners_notified_at: recorded,
      });
      expect(logs.includes("upgrade refund notice failed")).toBe(warned);
    },
  );

  it("waits for a slow notice no longer than its limit", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const { settle } = createPurchaseSettler({
      purchases: createPurchaseClient(worker("refunded").binding),
      notifyRefund: () => Effect.never,
    });
    const answer = await Effect.runPromise(
      Effect.gen(function* () {
        const settling = yield* Effect.forkChild(settle(REF));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust(NOTICE_TIMEOUT);
        return yield* TestClock.withLive(
          Effect.sleep("20 millis").pipe(Effect.map(() => settling.pollUnsafe())),
        );
      }).pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
    );
    expect(answer).toMatchObject({ _tag: "Success", value: { answer: "done" } });
    expect(records(db).refunds).toMatchObject([{ status: "auto_refunded" }]);
    expect(one(db, "SELECT owners_notified_at FROM platform_refunds")).not.toEqual({
      owners_notified_at: null,
    });
  });

  it.each(["refunding", "auto_refunded"])(
    "marks a record that is %s refund_failed, acknowledges it and mails nobody",
    async (status) => {
      const db = createDb(":memory:");
      seed(db, { row: { status }, refund: { status } });
      const from = worker("refund_failed");
      const mail = mailbox();
      const before = await settled("gold", "refund_failed");
      const logs = await captureLogs(async () => {
        expect(await settler(db, from, mail.notify)()).toBe("done");
      });
      expect(records(db)).toMatchObject({
        row: { status: "refund_failed" },
        refunds: [{ status: "refund_failed" }],
      });
      expect(logs).toContain("ERROR");
      expect(logs).toContain("upgrade refund failed; a person must return the money");
      expect(logs).toContain(REF);
      expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refund_failed"]);
      expect(mail.sent).toEqual([]);
      expect(await settled("gold", "refund_failed")).toBe(before + 1);
    },
  );

  it("acknowledges a failure already recorded, writing nothing and saying nothing more", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refund_failed" }, refund: { status: "refund_failed" } });
    const from = worker("refund_failed");
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refund_failed"]);
    expect(logs).not.toContain("ERROR");
  });

  it("follows a refund that fails after it landed, and one that lands after it failed", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    const mail = mailbox();
    const settle = settler(db, from, mail.notify);
    const seen: unknown[] = [];
    await settle();
    seen.push(records(db).refunds);
    from.held.status = "refund_failed";
    await settle();
    seen.push(records(db).refunds);
    from.held.status = "refunded";
    await settle();
    seen.push(records(db).refunds);
    const reason = "already_held";
    expect(seen).toEqual([
      [{ status: "auto_refunded", reason }],
      [{ status: "refund_failed", reason }],
      [{ status: "auto_refunded", reason }],
    ]);
    expect(mail.sent).toHaveLength(1);
  });

  it.each([
    ["the failure", "refunded", "refund_failed", "refund_failed", false],
    ["the refund", "refund_failed", "refunded", "auto_refunded", false],
    ["the failure of a purged wedding's", "refunded", "refund_failed", "refund_failed", true],
  ] as const)(
    "ends on %s, with no mail and no error of its own, when it overtakes a slow settle",
    async (...given) => {
      const [, status, next, stands, noWedding] = given;
      const db = createDb(":memory:");
      seed(db, {
        noWedding,
        ...(noWedding ? {} : { row: { status: "refunding" } }),
        refund: { status: "refunding", notified: next === "refunded" },
      });
      const from = worker(status);
      const mail = mailbox();
      beforeStatement(db, /^update "platform_refunds"/i, () => {
        from.held.status = next;
        from.held.acknowledged = next;
        refundStands(db, stands);
      });
      const logs = await captureLogs(async () => {
        expect(await settler(db, from, mail.notify)()).toBe("done");
      });
      expect(records(db)).toMatchObject({
        row: noWedding ? null : { status: stands },
        refunds: [{ status: stands }],
      });
      expect(from.said()).toEqual([
        "purchaseStatus",
        "purchaseStatus",
        `acknowledgePurchase ${next}`,
      ]);
      expect(mail.sent).toEqual([]);
      expect(logs).not.toContain("ERROR");
    },
  );

  it("moves the purchase row only with its refund record", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("refunded");
    beforeStatement(db, /^update "platform_refunds"/i, () => {
      from.held.status = "refund_failed";
      db.$client.exec("UPDATE platform_refunds SET status = 'refund_failed'");
    });
    expect(await settler(db, from)()).toBe("done");
    expect(records(db)).toMatchObject({
      row: { status: "refunding" },
      refunds: [{ status: "refund_failed" }],
    });
  });

  it("asks for no mail once the wedding is purged before the refund is recorded", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const mail = mailbox();
    beforeStatement(db, /^update "platform_refunds"/i, () =>
      db.$client.exec("PRAGMA foreign_keys = ON; DELETE FROM weddings"),
    );
    expect(await settler(db, worker("refunded"), mail.notify)()).toBe("done");
    expect(records(db)).toMatchObject({ row: null, refunds: [{ status: "auto_refunded" }] });
    expect(mail.sent).toEqual([]);
  });

  it("leaves a recorded failure alone when the purchase read paid before it", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunding" }, refund: { status: "refunding" } });
    const from = worker("paid");
    const writes = watchWrites(db);
    beforeStatement(db, /^select/i, () => {
      from.held.status = "refund_failed";
      from.held.acknowledged = "refund_failed";
      refundStands(db, "refund_failed");
    });
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(records(db)).toMatchObject({
      row: { status: "refund_failed" },
      refunds: [{ status: "refund_failed" }],
    });
  });
});

describe("settle: a refund a person made", () => {
  it.each([
    ["pending", undefined],
    ["refunding", "refunding"],
    ["refund_failed", "refund_failed"],
    ["auto_refunded", "auto_refunded"],
  ])("marks a %s purchase refunded, its record too, and acknowledges it", async (...given) => {
    const [status, refund] = given;
    const db = createDb(":memory:");
    seed(db, {
      tier: "gold",
      row: { status },
      ...(refund === undefined ? {} : { refund: { status: refund } }),
    });
    const from = worker("refunded_by_person");
    const mail = mailbox();
    const before = await settled("gold", "refunded");
    const logs = await captureLogs(async () => {
      expect(await settler(db, from, mail.notify)()).toBe("done");
    });
    expect(records(db)).toMatchObject({
      row: { status: "refunded" },
      tier: { tier: "gold" },
      refunds: refund === undefined ? [] : [{ status: "refunded" }],
    });
    expect(one(db, "SELECT updated_at FROM wedding_upgrade_purchases")).toEqual({
      updated_at: NOW_S,
    });
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refunded_by_person"]);
    expect(mail.sent).toEqual([]);
    expect(logs).not.toContain("ERROR");
    expect(await settled("gold", "refunded")).toBe(before + 1);
  });

  it("moves the record alone once the wedding is purged", async () => {
    const db = createDb(":memory:");
    seed(db, { noWedding: true, refund: { status: "refund_failed" } });
    const from = worker("refunded_by_person");
    expect(await settler(db, from)()).toBe("done");
    expect(one(db, "SELECT status, updated_at FROM platform_refunds")).toEqual({
      status: "refunded",
      updated_at: NOW_S,
    });
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refunded_by_person"]);
  });

  it.each([
    ["a row refunded and no record", { row: { status: "refunded" } }],
    [
      "a row and a record both refunded",
      { row: { status: "refunded" }, refund: { status: "refunded" } },
    ],
    ["a record refunded and no row", { noWedding: true, refund: { status: "refunded" } }],
    ["neither row nor record", { noWedding: true }],
  ] as const)("acknowledges %s, writing nothing", async (_, given) => {
    const db = createDb(":memory:");
    seed(db, given);
    const from = worker("refunded_by_person");
    const writes = watchWrites(db);
    expect(await settler(db, from)()).toBe("done");
    expect(writes).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "acknowledgePurchase refunded_by_person"]);
  });

  it.each([
    ["row", { row: { status: "refunded" }, refund: { status: "refund_failed" } }],
    ["record", { row: { status: "refund_failed" }, refund: { status: "refunded" } }],
  ] as const)("leaves a %s already refunded as it was, and moves the other", async (...given) => {
    const [kept, seeded] = given;
    const db = createDb(":memory:");
    seed(db, seeded);
    expect(await settler(db, worker("refunded_by_person"))()).toBe("done");
    const at = (table: string) => one(db, `SELECT status, updated_at FROM ${table}`);
    expect(at("wedding_upgrade_purchases")).toEqual({
      status: "refunded",
      updated_at: kept === "row" ? SEEDED_S : NOW_S,
    });
    expect(at("platform_refunds")).toEqual({
      status: "refunded",
      updated_at: kept === "record" ? SEEDED_S : NOW_S,
    });
  });

  it("says once that a wedding refunded after its grant may still hold the tier", async () => {
    const db = createDb(":memory:");
    seed(db, { tier: "gold", row: { status: "succeeded" }, sale: true });
    const from = worker("refunded_by_person");
    const settle = settler(db, from);
    const line = "upgrade refunded by a person after its grant";
    const first = await captureLogs(async () => {
      await settle();
    });
    expect(first).toContain("ERROR");
    expect(first).toContain(line);
    expect(first).toContain(REF);
    expect(records(db)).toMatchObject({ row: { status: "refunded" }, tier: { tier: "gold" } });
    const second = await captureLogs(async () => {
      await settle();
    });
    expect(second).not.toContain(line);
  });

  const SALE = `INSERT INTO platform_sales VALUES ('sal_other', '${REF}', 'gold', 7900, 'AUD', 1)`;

  it.each([
    ["the grant", grantLands],
    ["its sale", (db: Db) => db.$client.exec(SALE)],
  ])(
    "says the wedding may still hold the tier when %s lands before its own write",
    async (_, change) => {
      const db = createDb(":memory:");
      seed(db, { row: { status: "pending" } });
      const from = worker("refunded_by_person");
      beforeStatement(db, /^update "wedding_upgrade_purchases"/i, () => change(db));
      const logs = await captureLogs(async () => {
        expect(await settler(db, from)()).toBe("done");
      });
      expect(records(db).row).toEqual({ status: "refunded" });
      expect(logs).toContain("upgrade refunded by a person after its grant");
      expect(from.held.acknowledged).toBe("refunded_by_person");
    },
  );

  it.each(["wedding_upgrade_purchases", "platform_refunds"])(
    "moves the row and the record together when %s alone has changed since",
    async (table) => {
      const db = createDb(":memory:");
      seed(db, { row: { status: "refunding" }, refund: { status: "refunding" }, sale: true });
      const from = worker("refunded_by_person");
      beforeStatement(db, /^update "platform_refunds"/i, () =>
        db.$client.exec(`UPDATE ${table} SET status = 'refund_failed'`),
      );
      const logs = await captureLogs(async () => {
        expect(await settler(db, from)()).toBe("done");
      });
      expect(records(db)).toMatchObject({
        row: { status: "refunded" },
        refunds: [{ status: "refunded" }],
      });
      expect(logs.split("upgrade refunded by a person after its grant")).toHaveLength(2);
    },
  );

  it("says nothing of the tier when the row was marked refunded before", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "refunded" }, refund: { status: "refund_failed" }, sale: true });
    const logs = await captureLogs(async () => {
      expect(await settler(db, worker("refunded_by_person"))()).toBe("done");
    });
    expect(records(db).refunds).toMatchObject([{ status: "refunded" }]);
    expect(logs).not.toContain("ERROR");
  });

  it.each([
    ["while cire claims the refund", "insert"],
    ["before the Worker is asked for it", "refundPurchase"],
  ] as const)("ends on a record marked refunded when the person acts %s", async (_, at) => {
    const db = createDb(":memory:");
    const from = worker("paid");
    const act = () => {
      from.held.status = "refunded_by_person";
      from.held.acknowledged = "refunded_by_person";
    };
    if (at === "insert") beforeStatement(db, /^insert into "platform_refunds"/i, act);
    else from.during.set(at, act);
    expect(await settler(db, from)()).toBe("done");
    expect(records(db).refunds).toEqual([{ status: "refunded", reason: "wedding_not_live" }]);
    expect(from.said().at(-1)).toBe("acknowledgePurchase refunded_by_person");
  });
});

describe("settle: what it counts", () => {
  const OUTCOMES = [
    "granted",
    "replayed",
    "expired",
    "refunded",
    "auto_refunded",
    "refund_failed",
    "unknown",
  ];

  const counted = async (settle: () => Promise<unknown>) => {
    const tally = () => Promise.all(OUTCOMES.map((outcome) => settled("gold", outcome)));
    const before = await tally();
    await settle();
    const after = await tally();
    return Object.fromEntries(
      OUTCOMES.map((outcome, at) => [outcome, after[at]! - before[at]!] as const).filter(
        ([, more]) => more !== 0,
      ),
    );
  };

  const REFUNDING = { row: { status: "refunding" }, refund: { status: "refunding" } } as const;
  const FAILED = { row: { status: "refund_failed" }, refund: { status: "refund_failed" } } as const;
  const LANDED = { row: { status: "auto_refunded" }, refund: { status: "auto_refunded" } } as const;

  it.each([
    ["an open page", "open", { row: { status: "pending" } }, {}],
    ["a refund the Worker is making", "refunding", REFUNDING, {}],
    ["a page that closed", "expired", { row: { status: "pending" } }, { expired: 1 }],
    ["a grant", "paid", { row: { status: "pending" } }, { granted: 1 }],
    ["a claim", "paid", { tier: "gold", row: { status: "pending" } }, {}],
    ["a refund asked for again", "paid", FAILED, {}],
    ["a refund that landed", "refunded", REFUNDING, { auto_refunded: 1 }],
    ["a refund that failed", "refund_failed", REFUNDING, { refund_failed: 1 }],
    ["a refund a person made", "refunded_by_person", REFUNDING, { refunded: 1 }],
    ["a landed refund again", "refunded", LANDED, { replayed: 1 }],
  ] as const)("counts %s", async (...given) => {
    const [, status, seeded, expected] = given;
    const db = createDb(":memory:");
    seed(db, seeded);
    expect(await counted(settler(db, worker(status)))).toEqual(expected);
  });

  it.each([
    ["expired", { row: { status: "pending" } }, "expired", "wedding_upgrade_purchases"],
    ["refunded", REFUNDING, "auto_refunded", "platform_refunds"],
    ["refund_failed", REFUNDING, "refund_failed", "platform_refunds"],
    ["refunded_by_person", REFUNDING, "refunded", "platform_refunds"],
  ] as const)(
    "leaves the count and the log of a %s purchase to the settle that moved it",
    async (...given) => {
      const [status, seeded, landed, first] = given;
      const db = createDb(":memory:");
      seed(db, seeded);
      const mail = mailbox();
      beforeStatement(db, new RegExp(`^update "${first}"`, "i"), () =>
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = '${landed}';
           UPDATE platform_refunds SET status = '${landed}', owners_notified_at = 1;`,
        ),
      );
      const logs = await captureLogs(async () => {
        expect(await counted(settler(db, worker(status), mail.notify))).toEqual({ replayed: 1 });
      });
      expect(mail.sent).toEqual([]);
      expect(logs).not.toContain("ERROR");
    },
  );
});

describe("settle: records that do not fit the purchase", () => {
  const OLD = "stripe_platform";

  it.each([
    ["a row of cire's own Stripe path", { row: { status: "pending", shape: OLD } }],
    [
      "a refund record of cire's own Stripe path",
      { noWedding: true, refund: { status: "refunding", shape: OLD } },
    ],
    ["a granted row with no sale", { row: { status: "succeeded" } }],
    [
      "a refund already recorded as made",
      { row: { status: "auto_refunded" }, refund: { status: "auto_refunded" } },
    ],
    [
      "a refund already recorded as made for a purged wedding",
      { noWedding: true, refund: { status: "auto_refunded" } },
    ],
    ["a row bought at another tier", { row: { status: "pending", product: "crimson" } }],
    ["a row of a product that names no tier", { row: { status: "pending", product: "ai" } }],
  ] as const)("alarms on a payment beside %s, and leaves the Worker alarming", async (...given) => {
    const [, seeded] = given;
    const db = createDb(":memory:");
    seed(db, seeded);
    const before = records(db);
    const from = worker("paid");
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(records(db)).toEqual(before);
    expect(logs).toContain("ERROR");
    expect(logs).toContain(PLACED);
    expect(logs).toContain(REF);
    const fields = JSON.stringify({
      rowStatus: before.row?.status ?? null,
      refundStatus: before.refunds[0]?.status ?? null,
    });
    expect(logs).toContain(fields.slice(1, -1));
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
  });

  it.each([
    ["wedding_gold", "crimson", "ivory"],
    ["wedding_crimson", "gold", "ivory"],
    ["wedding_crimson", "crimson", "gold"],
    ["wedding_crimson_from_gold", "crimson", "ivory"],
    ["wedding_silver", "gold", "ivory"],
  ] as const)(
    "places no payment for %s on a row that bought %s from %s",
    async (productId, product, fromTier) => {
      const db = createDb(":memory:");
      seed(db, { tier: fromTier, row: { status: "pending", product, fromTier } });
      const from = worker("paid", { productId });
      const before = await settled(product, "unknown");
      const logs = await captureLogs(async () => {
        expect(await settler(db, from)()).toBe("done");
      });
      expect(logs).toContain(PLACED);
      expect(records(db)).toMatchObject({ row: { status: "pending" }, sales: [], refunds: [] });
      expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
      expect(await settled(product, "unknown")).toBe(before + 1);
    },
  );

  it("places no payment for a product it does not know on a purged wedding", async () => {
    const db = createDb(":memory:");
    const from = worker("paid", { productId: "wedding_silver" });
    const before = await settled("unmapped", "unknown");
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).toContain(PLACED);
    expect(records(db).refunds).toEqual([]);
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
    expect(await settled("unmapped", "unknown")).toBe(before + 1);
  });

  it.each([null, 0])("never records a sale or a claim of %p", async (amountTotal) => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid", { amountTotal });
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).toContain(PLACED);
    expect(records(db)).toMatchObject({ row: { status: "pending" }, sales: [], refunds: [] });
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
  });

  it.each([
    ["refunded", { row: { status: "succeeded" }, sale: true }],
    ["refund_failed", { row: { status: "refunded" }, refund: { status: "refunded" } }],
    ["refunded_by_person", { row: { status: "pending", shape: OLD } }],
    ["refunded", { row: { status: "refunding" }, refund: { status: "refunding", shape: OLD } }],
  ] as const)("alarms once on a %s purchase, and acknowledges it", async (status, given) => {
    const db = createDb(":memory:");
    seed(db, given);
    const before = records(db);
    const from = worker(status);
    const writes = watchWrites(db);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(writes).toEqual([]);
    expect(records(db)).toEqual(before);
    expect(logs).toContain(PLACED);
    expect(from.said()).toEqual([
      "purchaseStatus",
      "purchaseStatus",
      `acknowledgePurchase ${status}`,
    ]);
  });

  it.each([
    ["cire's own Stripe path", { row: { status: "pending", shape: OLD } }],
    ["a grant", { tier: "gold", row: { status: "succeeded" }, sale: true }],
  ] as const)(
    "alarms on an expired purchase beside %s, with no acknowledgement",
    async (...given) => {
      const [, seeded] = given;
      const db = createDb(":memory:");
      seed(db, seeded);
      const before = records(db);
      const from = worker("expired");
      const logs = await captureLogs(async () => {
        expect(await settler(db, from)()).toBe("done");
      });
      expect(records(db)).toEqual(before);
      expect(logs).toContain(PLACED);
      expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus"]);
    },
  );
});

describe("settle: a finished refund whose record has been deleted", () => {
  const views = ["refunded", "refund_failed", "refunded_by_person"] as const;
  const kept = views.flatMap((view) =>
    (["auto_refunded", "refunded", "purged"] as const).map((row) => [view, row] as const),
  );

  it.each(kept)(
    "refunds, sells and raises nothing on a late %s with the row %s",
    async (view, row) => {
      const db = createDb(":memory:");
      seed(db, row === "purged" ? { noWedding: true } : { row: { status: row } });
      const from = worker(view);

      expect(await settler(db, from)()).toBe("done");

      expect(from.said().filter((call) => !call.startsWith("acknowledge"))).not.toContain(
        "refundPurchase",
      );
      expect(records(db)).toMatchObject({
        refunds: [],
        sales: [],
        tier: row === "purged" ? null : { tier: "ivory" },
      });
    },
  );
});

describe("settle: the Worker moves on before an acknowledgement of records cire cannot place", () => {
  it("reads the purchase again, and acknowledges where it now stands", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("refunded");
    from.during.set("acknowledgePurchase", () => {
      from.held.status = "refund_failed";
    });
    const settle = settler(db, from);
    expect(await settle()).toBe("retry");
    expect(from.held.acknowledged).toBeNull();
    expect(await settle()).toBe("done");
    expect(from.said()).toEqual([
      "purchaseStatus",
      "purchaseStatus",
      "acknowledgePurchase refunded",
      "purchaseStatus",
      "purchaseStatus",
      "purchaseStatus",
      "acknowledgePurchase refund_failed",
    ]);
    expect(records(db).row).toEqual({ status: "pending" });
  });

  it("looks a third time when the second finds something else, and alarms once", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("refunded");
    from.during.set("purchaseStatus", () => {
      from.during.set("purchaseStatus", () => {
        from.held.status = "refund_failed";
      });
    });
    const before = await settled("gold", "unknown");
    expect(await settler(db, from)()).toBe("done");
    expect(from.said()).toEqual([
      "purchaseStatus",
      "purchaseStatus",
      "purchaseStatus",
      "acknowledgePurchase refund_failed",
    ]);
    expect(await settled("gold", "unknown")).toBe(before + 1);
  });
});

describe("settle: what the Worker refuses", () => {
  it.each([
    ["purchaseStatus", "paid", { row: { status: "pending" } }],
    ["completePurchase", "paid", { row: { status: "pending" } }],
    ["refundPurchase", "paid", { tier: "gold", row: { status: "pending" } }],
    [
      "acknowledgePurchase",
      "refunded",
      { row: { status: "refunding" }, refund: { status: "refunding" } },
    ],
  ] as const)("asks to be tried again when %s is unavailable, then finishes", async (...given) => {
    const [method, status, seeded] = given;
    const db = createDb(":memory:");
    seed(db, seeded);
    const from = worker(status);
    from.failing.set(method, "unavailable");
    const settle = settler(db, from);
    const logs = await captureLogs(async () => {
      expect(await settle()).toBe("retry");
    });
    expect(logs).toContain("upgrade settle could not reach the billing Worker");
    expect(from.calls.filter((call) => call.method === method)).toHaveLength(1);
    from.failing.clear();
    from.calls.length = 0;
    expect(await settle()).toBe("done");
    expect(from.said()).toContain(
      method === "acknowledgePurchase" ? "acknowledgePurchase refunded" : method,
    );
  });

  it("asks to be tried again while the Worker sells nothing", async () => {
    const db = createDb(":memory:");
    const from = worker("paid");
    from.failing.set("purchaseStatus", "purchases_off");
    expect(await settler(db, from)()).toBe("retry");
  });

  it.each([
    ["purchaseStatus", "purchase_not_found", "paid"],
    ["purchaseStatus", "invalid_reference", "paid"],
    ["acknowledgePurchase", "acknowledgement_refused", "refunded"],
  ] as const)("ends, at error, when %s answers %s", async (method, reason, status) => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "auto_refunded" }, refund: { status: "auto_refunded" } });
    const from = worker(status);
    from.failing.set(method, reason);
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).toContain("ERROR");
    expect(logs).toContain("upgrade settle refused by the billing Worker");
    expect(logs).toContain(reason);
    expect(logs).toContain(REF);
  });

  it("ends, at info, when the purchase moved on before it was completed", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("paid");
    from.during.set("completePurchase", () => {
      from.held.status = "refunded_by_person";
    });
    const logs = await captureLogs(async () => {
      expect(await settler(db, from)()).toBe("done");
    });
    expect(logs).toContain("upgrade settle overtaken at the billing Worker");
    expect(logs).not.toMatch(/ERROR[^\n]*overtaken/);
  });
});

describe("settle: what it hands back of the purchase row", () => {
  const settleOnce = (
    db: Db,
    from: FakeWorker,
    notifyRefund?: (refund: RefundNotice) => Effect.Effect<RefundNoticeResult, never, DbService>,
  ) =>
    Effect.runPromise(
      createPurchaseSettler({
        purchases: createPurchaseClient(from.binding),
        notifyRefund,
        now: () => Temporal.Instant.fromEpochMilliseconds(NOW_MS),
        newId: (prefix) => `${prefix}_1`,
      })
        .settle(REF)
        .pipe(Effect.provideService(DbService, db)),
    );

  it("hands back the row its last read found when it wrote nothing", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    expect(await settleOnce(db, worker("open"))).toEqual({
      answer: "done",
      lastRead: { row: { status: "pending", product: "gold" } },
    });
  });

  it("hands back no row when its last round wrote, so the caller reads again", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    expect(await settleOnce(db, worker("paid"))).toStrictEqual({ answer: "done" });
    expect(records(db).row).toEqual({ status: "succeeded" });
  });

  it("hands back what a later round read after an earlier round wrote", async () => {
    const db = createDb(":memory:");
    seed(db, { deleted: true, row: { status: "pending" } });
    const from = worker("paid");
    expect(await settleOnce(db, from)).toEqual({
      answer: "done",
      lastRead: { row: { status: "refunding", product: "gold" } },
    });
    expect(from.said()).toEqual(["purchaseStatus", "purchaseStatus", "refundPurchase"]);
  });

  it("hands back no row when the round marked the owners as mailed", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "auto_refunded" }, refund: { status: "auto_refunded" } });
    const mail = mailbox();
    expect(await settleOnce(db, worker("refunded"), mail.notify)).toStrictEqual({ answer: "done" });
    expect(mail.sent).toHaveLength(1);
  });

  it("hands back a null row when its read found none", async () => {
    const db = createDb(":memory:");
    expect(await settleOnce(db, worker("expired"))).toEqual({
      answer: "done",
      lastRead: { row: null },
    });
  });

  it("hands back no row when the Worker could not be asked", async () => {
    const db = createDb(":memory:");
    seed(db, { row: { status: "pending" } });
    const from = worker("open");
    from.failing.set("purchaseStatus", "unavailable");
    expect(await settleOnce(db, from)).toStrictEqual({ answer: "retry" });
  });
});
