import { describe, expect, it } from "bun:test";

import { Effect, Fiber, Option, Tracer } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  type BillingBinding,
  createPurchaseClient,
  type ProductOffer,
  type PurchaseClient,
  PurchaseRefused,
  type PurchaseStatus,
} from "../../src/services/billing";
import type { PaidTier, Tier } from "../../src/services/tiers";
import {
  createPurchaseSettler,
  type PurchaseSettler,
  type SettleResult,
} from "../../src/services/upgrade-settle";
import { createBillingUpgradeShop, createUpgradeShop } from "../../src/services/upgrade-shop";
import { beforeStatement, failLikeD1 } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

type Db = ReturnType<typeof createDb>;

const WEDDING = "wed_bloom";
const OTHER_WEDDING = "wed_other";
const OWNER = "usr_owner";
const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;
const OPEN_ID = "upg_open";

const PRICES = {
  wedding_gold: 7900,
  wedding_crimson: 14_900,
  wedding_crimson_from_gold: 7000,
} as const;
type Product = keyof typeof PRICES;

interface Held {
  product: string;
  status: PurchaseStatus;
  sessionId: string;
  amountTotal: number | null;
}

type Answer = { readonly ok: false; readonly error: string } | "default";

function worker(
  over: {
    readonly products?: () => unknown;
    readonly purchaseStatus?: (held: Held | undefined) => PurchaseStatus | undefined;
    readonly onPurchase?: (input: Parameters<BillingBinding["purchase"]>[0]) => void;
  } = {},
) {
  const held = new Map<string, Held>();
  const refuse: Answer[] = [];
  let sessions = 0;
  let sessionFor: ((reference: string) => string) | null = null;
  const fake = fakeBillingBinding({
    products: async () =>
      (over.products?.() ?? {
        ok: true,
        products: (Object.keys(PRICES) as Product[]).map((productId) => ({
          productId,
          name: productId,
          currency: "AUD",
          unitAmount: PRICES[productId],
          available: true,
        })),
      }) as Awaited<ReturnType<BillingBinding["products"]>>,
    purchase: async (input) => {
      over.onPurchase?.(input);
      const scripted = refuse.shift();
      if (scripted !== undefined && scripted !== "default") return scripted as never;
      const existing = held.get(input.reference);
      if (existing !== undefined) {
        if (existing.product !== input.product) return { ok: false, error: "reference_used" };
        if (existing.status === "expired") return { ok: false, error: "reference_used" };
        if (existing.status !== "open") return { ok: false, error: "purchase_unsettled" };
        const sessionId = sessionFor?.(input.reference) ?? existing.sessionId;
        existing.sessionId = sessionId;
        return {
          ok: true,
          sessionId,
          url: `https://checkout.stripe.com/c/pay/${sessionId}`,
          reused: true,
          expiresAt: NOW_MS + 1000,
        };
      }
      if (input.replaces !== undefined) {
        const old = held.get(input.replaces);
        if (old !== undefined && old.status !== "open" && old.status !== "expired") {
          return { ok: false, error: "purchase_unsettled" };
        }
        if (old !== undefined) old.status = "expired";
      }
      sessions += 1;
      const sessionId = `cs_new_${sessions}`;
      held.set(input.reference, {
        product: input.product,
        status: "open",
        sessionId,
        amountTotal: null,
      });
      return {
        ok: true,
        sessionId,
        url: `https://checkout.stripe.com/c/pay/${sessionId}`,
        reused: false,
        expiresAt: NOW_MS + 1000,
      };
    },
    purchaseStatus: async ({ reference }) => {
      const found = held.get(reference);
      const status = over.purchaseStatus?.(found) ?? found?.status;
      if (found === undefined || status === undefined) return { ok: false, error: "unavailable" };
      return {
        ok: true,
        reference,
        productId: found.product,
        status,
        acknowledgedStatus: null,
        currency: "AUD",
        amountTotal: found.amountTotal,
        amountTax: null,
        amountRefundedByPerson: 0,
        expiresAt: NOW_MS,
      } as never;
    },
    completePurchase: async ({ reference }) => {
      const found = held.get(reference);
      if (found?.status !== "paid" && found?.status !== "completed") {
        return { ok: false, error: "purchase_state_refused" };
      }
      found.status = "completed";
      return { ok: true, status: "completed" };
    },
    acknowledgePurchase: async ({ reference, status }) => {
      const found = held.get(reference);
      return { ok: true, status: found?.status ?? status, acknowledged: found?.status === status };
    },
  });
  return {
    held,
    refuse,
    calls: fake.calls,
    binding: fake.binding,
    answerSession: (fn: (reference: string) => string) => {
      sessionFor = fn;
    },
    count: (method: string) => fake.calls.filter((c) => c.method === method).length,
    purchases: (): Parameters<BillingBinding["purchase"]>[0][] =>
      fake.calls.flatMap((c) => (c.method === "purchase" ? [c.input] : [])),
  };
}

type Worker = ReturnType<typeof worker>;

function seedWedding(db: Db, { id = WEDDING, tier = "ivory" as Tier, deleted = false } = {}): void {
  db.$client
    .query(
      `INSERT INTO weddings (id, slug, display_name, code_style, currency, tier, deleted_at,
         created_at, updated_at)
       VALUES (?, ?, 'Bloom', 'secure', 'AUD', ?, ?, ?, ?)`,
    )
    .run(id, id, tier, deleted ? NOW_S : null, NOW_S - 86_400, NOW_S - 86_400);
}

function seedRow(
  db: Db,
  row: {
    readonly id?: string;
    readonly wedding?: string;
    readonly status?: string;
    readonly product?: PaidTier;
    readonly fromTier?: "ivory" | "gold";
    readonly session?: string | null;
    readonly shape?: "billing_worker" | "stripe_platform";
    readonly createdS?: number;
  } = {},
): void {
  db.$client
    .query(
      `INSERT INTO wedding_upgrade_purchases
         (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
          price_amount_minor, price_currency, created_by_osn_profile_id, created_at, updated_at,
          billing_shape)
       VALUES (?, ?, ?, ?, ?, ?, 7900, 'AUD', ?, ?, ?, ?)`,
    )
    .run(
      row.id ?? OPEN_ID,
      row.wedding ?? WEDDING,
      row.product ?? "gold",
      row.fromTier ?? "ivory",
      row.status ?? "pending",
      row.session === undefined ? "cs_open" : row.session,
      OWNER,
      row.createdS ?? NOW_S - 600,
      row.createdS ?? NOW_S - 600,
      row.shape ?? "billing_worker",
    );
}

interface Row {
  id: string;
  status: string;
  entitlement: string;
  from_tier: string | null;
  checkout_session_id: string | null;
  price_id: string | null;
  price_amount_minor: number | null;
  price_currency: string | null;
  billing_shape: string;
  created_by_osn_profile_id: string;
}

const rows = (db: Db): Row[] =>
  db.$client
    .query(
      `SELECT id, status, entitlement, from_tier, checkout_session_id, price_id,
         price_amount_minor, price_currency, billing_shape, created_by_osn_profile_id
       FROM wedding_upgrade_purchases ORDER BY created_at, id`,
    )
    .all() as Row[];

const tierOf = (db: Db, id = WEDDING): string =>
  (db.$client.query("SELECT tier FROM weddings WHERE id = ?").get(id) as { tier: string }).tier;

function shopFor(
  db: Db,
  w: Worker,
  over: {
    readonly fromPrimary?: <A>(read: () => Promise<A>) => Promise<A>;
    readonly tracer?: Tracer.Tracer;
  } = {},
) {
  let minted = 0;
  let settled = 0;
  const newId = (prefix: string) => `${prefix}_new${(minted += 1)}`;
  const settler = createPurchaseSettler({
    purchases: createPurchaseClient(w.binding, { timeout: "3 seconds" }),
    now: () => NOW_MS,
    newId: (prefix) => `${prefix}_settle${(settled += 1)}`,
    ...(over.fromPrimary ? { fromPrimary: over.fromPrimary } : {}),
  });
  const shop = createUpgradeShop({
    purchases: createPurchaseClient(w.binding),
    settler,
    now: () => NOW_MS,
    newId,
    ...(over.fromPrimary ? { fromPrimary: over.fromPrimary } : {}),
  });
  const traced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    over.tracer === undefined ? effect : effect.pipe(Effect.withTracer(over.tracer));
  const provide = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(
      Effect.result(traced(effect)).pipe(Effect.provideService(DbService, db as never)),
    );
  return {
    start: (tier: PaidTier, { selling = true }: { readonly selling?: boolean } = {}) =>
      provide(
        shop.startPurchase({
          weddingId: WEDDING,
          tier,
          actorProfileId: OWNER,
          successUrlFor: (purchaseId) => `https://host.test/?upgrade=${purchaseId}`,
          cancelUrl: "https://host.test/",
          selling,
        }),
      ),
    poll: (purchaseId: string, weddingId = WEDDING) =>
      Effect.runPromise(
        traced(shop.purchaseStatus(weddingId, purchaseId)).pipe(
          Effect.provideService(DbService, db as never),
        ),
      ),
    catalogue: async (tier: Tier, selling = true) => {
      const answer = await Effect.runPromise(Effect.result(traced(shop.catalogue(tier, selling))));
      return answer._tag === "Success"
        ? { entries: answer.success }
        : { failed: (answer.failure as { _tag: string })._tag };
    },
  };
}

type Outcome = Awaited<ReturnType<ReturnType<typeof shopFor>["start"]>>;

const failure = (outcome: Outcome): unknown =>
  outcome._tag === "Failure" ? outcome.failure : "succeeded";

const success = (outcome: Outcome) => {
  if (outcome._tag !== "Success") throw new Error(`start failed: ${JSON.stringify(outcome)}`);
  return outcome.success;
};

function setup(
  { tier = "ivory" as Tier, open }: { tier?: Tier; open?: Parameters<typeof seedRow>[1] } = {},
  over: Parameters<typeof worker>[0] = {},
) {
  const db = createDb(":memory:");
  seedWedding(db, { tier });
  if (open !== undefined) seedRow(db, open);
  const w = worker(over);
  return { db, w, shop: shopFor(db, w) };
}

const started = (tier: string, fromTier: string, result: string) =>
  counterValue(CIRE_METRICS.upgradeCheckoutStarted, { tier, from_tier: fromTier, result });

function watchStatements(db: Db, seen: (sql: string) => void): void {
  const client = db.$client;
  const query = client.query.bind(client);
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      seen(sql);
      return query(sql);
    },
  });
}

const OPENING_READ = /from "weddings" left join "wedding_upgrade_purchases"/;
const PURCHASE_WRITE = /^(update|insert into) "wedding_upgrade_purchases"/;

function primaryReads(db: Db) {
  let depth = 0;
  const onPrimary: string[] = [];
  watchStatements(db, (sql) => {
    if (depth > 0) onPrimary.push(sql);
  });
  const fromPrimary = async <A>(read: () => Promise<A>): Promise<A> => {
    depth += 1;
    try {
      return await read();
    } finally {
      depth -= 1;
    }
  };
  return { fromPrimary, onPrimary };
}

describe("what the start refuses before it asks the Worker to sell", () => {
  it("1. answers already_held for a tier the wedding holds, and asks the Worker nothing", async () => {
    for (const [held, buying] of [
      ["gold", "gold"],
      ["crimson", "gold"],
      ["crimson", "crimson"],
    ] as const) {
      const { w, shop } = setup({ tier: held });
      const before = await started(buying, held, "already_held");
      expect(failure(await shop.start(buying))).toMatchObject({
        _tag: "UpgradeConflict",
        reason: "already_held",
      });
      expect(w.calls).toEqual([]);
      expect(await started(buying, held, "already_held")).toBe(before + 1);
    }
  });

  it("2. answers unconfigured while the Worker sells nothing, and opens no page", async () => {
    for (const error of ["purchase_disabled", "purchases_off"]) {
      const { w, shop } = setup({}, { products: () => ({ ok: false, error }) });
      const before = await started("gold", "ivory", "unconfigured");
      let outcome!: Outcome;
      const logs = await captureLogs(async () => {
        outcome = await shop.start("gold");
      });
      expect(failure(outcome), error).toMatchObject({ _tag: "UpgradeUnavailable" });
      expect(await started("gold", "ivory", "unconfigured")).toBe(before + 1);
      expect(w.count("purchase")).toBe(0);
      expect(logs, error).not.toContain("upgrade products refused by the billing Worker");
    }
  });

  it("2b. answers unconfigured, logged at error, when the Worker refuses the list for another reason", async () => {
    const { w, shop } = setup({}, { products: () => ({ ok: false, error: "unknown_product" }) });
    let outcome!: Outcome;
    const logs = await captureLogs(async () => {
      outcome = await shop.start("gold");
    });
    expect(failure(outcome)).toMatchObject({ _tag: "UpgradeUnavailable" });
    expect(logs).toContain("upgrade products refused by the billing Worker");
    expect(logs).toContain("unknown_product");
    expect(w.count("purchase")).toBe(0);
  });

  it("3. answers unconfigured for a product listed but not for sale", async () => {
    for (const offer of [
      { available: false, unitAmount: null },
      { available: true, unitAmount: null },
    ]) {
      const { w, shop } = setup(
        {},
        {
          products: () => ({
            ok: true,
            products: [{ productId: "wedding_gold", name: "Gold", currency: "AUD", ...offer }],
          }),
        },
      );
      expect(failure(await shop.start("gold"))).toMatchObject({ _tag: "UpgradeUnavailable" });
      expect(failure(await shop.start("crimson"))).toMatchObject({ _tag: "UpgradeUnavailable" });
      expect(w.count("purchase")).toBe(0);
    }
  });

  it("4. answers a provider error when the Worker cannot list its products", async () => {
    const { w, db, shop } = setup({}, { products: () => ({ ok: false, error: "unavailable" }) });
    const before = await started("gold", "ivory", "error");
    expect(failure(await shop.start("gold"))).toMatchObject({ _tag: "UpgradeProviderError" });
    expect(w.count("purchase")).toBe(0);
    expect(rows(db)).toEqual([]);
    expect(await started("gold", "ivory", "error")).toBe(before + 1);
  });

  it("6. sells nothing with the flag off, asking the Worker nothing, while the poll still settles", async () => {
    const { w, db, shop } = setup({ open: {} });
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "paid",
      sessionId: "cs_open",
      amountTotal: 7900,
    });
    expect(failure(await shop.start("gold", { selling: false }))).toMatchObject({
      _tag: "UpgradeUnavailable",
    });
    expect(w.calls).toEqual([]);
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "succeeded", tier: "gold" });
    expect(tierOf(db)).toBe("gold");
  });

  it("18. answers processing for an old-shape purchase that holds a page, asking the Worker nothing", async () => {
    const { w, db, shop } = setup({ open: { shape: "stripe_platform" } });
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(w.calls).toEqual([]);
    expect(rows(db).map((r) => r.status)).toEqual(["pending"]);
  });
});

describe("which product the start sells", () => {
  it("5. sells each move its own product, never Crimson at the full price to a Gold wedding", async () => {
    for (const [tier, buying, product, amount, fromTier] of [
      ["ivory", "gold", "wedding_gold", 7900, "ivory"],
      ["ivory", "crimson", "wedding_crimson", 14_900, "ivory"],
      ["gold", "crimson", "wedding_crimson_from_gold", 7000, "gold"],
    ] as const) {
      const { w, db, shop } = setup({ tier });
      success(await shop.start(buying));
      expect(w.purchases().map((p) => p.product)).toEqual([product]);
      expect(rows(db)).toMatchObject([
        { entitlement: buying, from_tier: fromTier, price_amount_minor: amount },
      ]);
    }
  });
});

describe("a purchase with no open row", () => {
  it("7. asks the Worker before it writes, then holds the Worker's session and the offer", async () => {
    const seen: number[] = [];
    const db = createDb(":memory:");
    seedWedding(db);
    const w = worker({ onPurchase: () => seen.push(rows(db).length) });
    const shop = shopFor(db, w);
    const before = await started("gold", "ivory", "ok");

    const answer = success(await shop.start("gold"));

    expect(seen).toEqual([0]);
    expect(answer).toEqual({
      purchaseId: "upg_new1",
      url: "https://checkout.stripe.com/c/pay/cs_new_1",
      reused: false,
    });
    expect(w.purchases()).toEqual([
      {
        reference: "upg_new1",
        product: "wedding_gold",
        successUrl: "https://host.test/?upgrade=upg_new1",
        cancelUrl: "https://host.test/",
      },
    ]);
    expect(rows(db)).toEqual([
      {
        id: "upg_new1",
        status: "pending",
        entitlement: "gold",
        from_tier: "ivory",
        checkout_session_id: "cs_new_1",
        price_id: null,
        price_amount_minor: 7900,
        price_currency: "AUD",
        billing_shape: "billing_worker",
        created_by_osn_profile_id: OWNER,
      },
    ]);
    expect(await started("gold", "ivory", "ok")).toBe(before + 1);
  });

  it("8. writes nothing and answers a provider error when the Worker cannot open a page", async () => {
    const { w, db, shop } = setup();
    w.refuse.push({ ok: false, error: "unavailable" });
    const before = await started("gold", "ivory", "error");
    expect(failure(await shop.start("gold"))).toMatchObject({ _tag: "UpgradeProviderError" });
    expect(rows(db)).toEqual([]);
    expect(await started("gold", "ivory", "error")).toBe(before + 1);
  });

  it("9. answers unconfigured, logged at error, for a refusal no retry mends", async () => {
    for (const [error, line] of [
      ["return_url_refused", "BILLING_PURCHASE_RETURN_ORIGINS does not hold the portal origin"],
      ["unknown_product", "upgrade checkout could not be created"],
      ["product_unavailable", "upgrade checkout could not be created"],
      ["invalid_reference", "upgrade checkout could not be created"],
      ["invalid_status", "upgrade checkout could not be created"],
      ["purchase_not_found", "upgrade checkout could not be created"],
      ["purchase_state_refused", "upgrade checkout could not be created"],
      ["acknowledgement_refused", "upgrade checkout could not be created"],
    ] as const) {
      const { w, db, shop } = setup();
      w.refuse.push({ ok: false, error });
      let outcome!: Outcome;
      const logs = await captureLogs(async () => {
        outcome = await shop.start("gold");
      });
      expect(failure(outcome), error).toMatchObject({ _tag: "UpgradeUnavailable" });
      expect(logs, error).toContain(line);
      expect(logs, error).toContain(error);
      expect(rows(db), error).toEqual([]);
    }
  });

  it("9b. answers unconfigured, logging nothing at error, when the Worker sells nothing now", async () => {
    for (const error of ["purchases_off", "purchase_disabled"] as const) {
      const { w, db, shop } = setup();
      w.refuse.push({ ok: false, error });
      let outcome!: Outcome;
      const logs = await captureLogs(async () => {
        outcome = await shop.start("gold");
      });
      expect(failure(outcome), error).toMatchObject({ _tag: "UpgradeUnavailable" });
      expect(logs, error).not.toContain("upgrade checkout could not be created");
      expect(rows(db), error).toEqual([]);
    }
  });

  it("9c. answers processing for a refusal only a held page can mend, and asks once", async () => {
    for (const error of ["retry_changed", "reference_used", "purchase_unsettled"] as const) {
      const { w, db, shop } = setup();
      w.refuse.push({ ok: false, error });
      const before = await started("gold", "ivory", "processing");
      expect(failure(await shop.start("gold")), error).toMatchObject({
        _tag: "UpgradeConflict",
        reason: "processing",
      });
      expect(w.count("purchase"), error).toBe(1);
      expect(w.count("purchaseStatus"), error).toBe(0);
      expect(rows(db), error).toEqual([]);
      expect(await started("gold", "ivory", "processing"), error).toBe(before + 1);
    }
  });

  it("10. answers processing when another press's purchase lands first, as D1 reports it, and hands out no page", async () => {
    const { w, db, shop } = setup();
    failLikeD1(db);
    beforeStatement(db, /^insert into "wedding_upgrade_purchases"/, () =>
      seedRow(db, { id: "upg_rival", session: "cs_rival" }),
    );
    const before = await started("gold", "ivory", "processing");
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(rows(db).map((r) => r.id)).toEqual(["upg_rival"]);
    expect(w.count("purchase")).toBe(1);
    expect(await started("gold", "ivory", "processing")).toBe(before + 1);
  });

  it("10. answers a write error, not processing, when the insert fails for another reason", async () => {
    const { db, shop } = setup();
    failLikeD1(db);
    db.$client.exec(
      "CREATE TRIGGER upg_fail BEFORE INSERT ON wedding_upgrade_purchases BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END",
    );
    const before = await started("gold", "ivory", "error");
    expect(failure(await shop.start("gold"))).toMatchObject({ _tag: "UpgradeWriteError" });
    expect(await started("gold", "ivory", "error")).toBe(before + 1);
  });

  it("19. hands out no page when a grant lands between the Worker's answer and the write", async () => {
    const { w, db, shop } = setup();
    beforeStatement(db, /^insert into "wedding_upgrade_purchases"/, () =>
      db.$client.query("UPDATE weddings SET tier = 'gold' WHERE id = ?").run(WEDDING),
    );
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(rows(db)).toEqual([]);
    expect(w.count("purchase")).toBe(1);
  });

  it("19b. hands out no page when the wedding is deleted between the Worker's answer and the write", async () => {
    const { w, db, shop } = setup();
    beforeStatement(db, /^insert into "wedding_upgrade_purchases"/, () =>
      db.$client.query("UPDATE weddings SET deleted_at = ? WHERE id = ?").run(NOW_S, WEDDING),
    );
    const outcome = await shop.start("gold");
    expect(failure(outcome)).toMatchObject({ _tag: "UpgradeConflict", reason: "processing" });
    expect(outcome._tag).toBe("Failure");
    expect(rows(db)).toEqual([]);
    expect(w.count("purchase")).toBe(1);
  });

  it("18b. closes an old-shape row that never got a page, as failed, and sells", async () => {
    const { w, db, shop } = setup({
      open: { shape: "stripe_platform", session: null, createdS: NOW_S - 120 },
    });
    success(await shop.start("gold"));
    expect(w.purchases().map((p) => p.replaces)).toEqual([undefined]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "failed"],
      ["upg_new1", "pending"],
    ]);
  });

  it("18b. still answers processing for an old-shape row younger than a minute with no page", async () => {
    for (const age of [30, 60]) {
      const { w, shop } = setup({
        open: { shape: "stripe_platform", session: null, createdS: NOW_S - age },
      });
      expect(failure(await shop.start("gold")), String(age)).toMatchObject({
        reason: "processing",
      });
      expect(w.calls, String(age)).toEqual([]);
    }
  });

  it.each([
    [
      "a page is attached to it",
      "UPDATE wedding_upgrade_purchases SET checkout_session_id = 'cs_old' WHERE id = ?",
      { status: "pending", checkout_session_id: "cs_old", billing_shape: "stripe_platform" },
    ],
    [
      "it turns out younger than a minute",
      `UPDATE wedding_upgrade_purchases SET created_at = ${NOW_S - 30} WHERE id = ?`,
      { status: "pending", checkout_session_id: null, billing_shape: "stripe_platform" },
    ],
    [
      "the billing Worker holds it",
      "UPDATE wedding_upgrade_purchases SET billing_shape = 'billing_worker' WHERE id = ?",
      { status: "pending", checkout_session_id: null, billing_shape: "billing_worker" },
    ],
  ] as const)(
    "18c. leaves a stale old-shape row open, and hands out no page, when %s before the write",
    async (_, change, kept) => {
      const { w, db, shop } = setup({
        open: { shape: "stripe_platform", session: null, createdS: NOW_S - 120 },
      });
      failLikeD1(db);
      beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
        db.$client.query(change).run(OPEN_ID),
      );
      expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
      expect(rows(db)).toMatchObject([{ id: OPEN_ID, ...kept }]);
      expect(w.count("purchase")).toBe(1);
    },
  );

  it("18c. never fails an old-shape row that left pending before the write", async () => {
    const { db, shop } = setup({
      open: { shape: "stripe_platform", session: null, createdS: NOW_S - 120 },
    });
    beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
      db.$client
        .query("UPDATE wedding_upgrade_purchases SET status = 'expired' WHERE id = ?")
        .run(OPEN_ID),
    );
    success(await shop.start("gold"));
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_new1", "pending"],
    ]);
  });

  it("reads the wedding and its open purchase from the request's own session alone", async () => {
    const db = createDb(":memory:");
    seedWedding(db);
    const { fromPrimary, onPrimary } = primaryReads(db);
    const shop = shopFor(db, worker(), { fromPrimary });
    success(await shop.start("gold"));
    expect(onPrimary).toEqual([]);
  });
});

describe("a purchase whose open row is for the same product", () => {
  const openGold = (status: PurchaseStatus, amountTotal: number | null = null) => {
    const ctx = setup({ open: {} });
    ctx.w.held.set(OPEN_ID, { product: "wedding_gold", status, sessionId: "cs_open", amountTotal });
    return ctx;
  };

  it("14. hands back the same page and writes nothing while the Worker holds it open", async () => {
    const { w, db, shop } = openGold("open");
    const writes: string[] = [];
    watchStatements(db, (sql) => {
      if (PURCHASE_WRITE.test(sql)) writes.push(sql);
    });
    const before = rows(db);
    const reused = await started("gold", "ivory", "reused");
    expect(success(await shop.start("gold"))).toEqual({
      purchaseId: OPEN_ID,
      url: "https://checkout.stripe.com/c/pay/cs_open",
      reused: true,
    });
    expect(w.purchases()).toMatchObject([{ reference: OPEN_ID, product: "wedding_gold" }]);
    expect(w.purchases()[0]).not.toHaveProperty("replaces");
    expect(rows(db)).toEqual(before);
    expect(writes).toEqual([]);
    expect(await started("gold", "ivory", "reused")).toBe(reused + 1);
  });

  it("20. records the session the Worker answers when it is another", async () => {
    const { w, db, shop } = openGold("open");
    w.answerSession(() => "cs_second");
    expect(success(await shop.start("gold"))).toMatchObject({ purchaseId: OPEN_ID, reused: true });
    expect(rows(db)).toMatchObject([{ id: OPEN_ID, checkout_session_id: "cs_second" }]);
  });

  it("20b. hands out no page when the row leaves pending before the new session is recorded", async () => {
    const { w, db, shop } = openGold("open");
    w.answerSession(() => "cs_second");
    beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
      db.$client
        .query("UPDATE wedding_upgrade_purchases SET status = 'expired' WHERE id = ?")
        .run(OPEN_ID),
    );
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(rows(db)).toMatchObject([
      { id: OPEN_ID, status: "expired", checkout_session_id: "cs_open" },
    ]);
  });

  it.each([
    [
      "another start records its own session",
      "UPDATE wedding_upgrade_purchases SET checkout_session_id = 'cs_rival' WHERE id = ?",
      { status: "pending", checkout_session_id: "cs_rival", billing_shape: "billing_worker" },
    ],
    [
      "the row turns out not to be the billing Worker's",
      "UPDATE wedding_upgrade_purchases SET billing_shape = 'stripe_platform' WHERE id = ?",
      { status: "pending", checkout_session_id: "cs_open", billing_shape: "stripe_platform" },
    ],
  ] as const)(
    "20c. hands out no page, and keeps the row as it stands, when %s before the new session is recorded",
    async (_, change, kept) => {
      const { w, db, shop } = openGold("open");
      w.answerSession(() => "cs_second");
      beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
        db.$client.query(change).run(OPEN_ID),
      );
      expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
      expect(rows(db)).toMatchObject([{ id: OPEN_ID, ...kept }]);
    },
  );

  it("11. settles a lost expiry and opens a new purchase, never answering processing", async () => {
    const { w, db, shop } = openGold("expired");
    const answer = success(await shop.start("gold"));
    expect(answer).toMatchObject({ purchaseId: "upg_new1", reused: false });
    expect(w.purchases().map((p) => [p.reference, p.replaces])).toEqual([
      [OPEN_ID, undefined],
      ["upg_new1", undefined],
    ]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_new1", "pending"],
    ]);
  });

  it("11. reads the second pass, and only that one, from the primary", async () => {
    const db = createDb(":memory:");
    seedWedding(db);
    seedRow(db);
    const { fromPrimary, onPrimary } = primaryReads(db);
    const w = worker();
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "expired",
      sessionId: "cs_open",
      amountTotal: null,
    });
    const shop = shopFor(db, w, { fromPrimary });
    success(await shop.start("gold"));
    expect(onPrimary.filter((sql) => OPENING_READ.test(sql))).toHaveLength(1);
  });

  it("11e. answers processing when the second pass finds a purchase it did not settle", async () => {
    const { w, db, shop } = openGold("expired");
    let reads = 0;
    watchStatements(db, (sql) => {
      if (OPENING_READ.test(sql) && (reads += 1) === 2) {
        seedRow(db, { id: "upg_rival", session: "cs_rival" });
      }
    });
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(w.purchases().map((p) => p.reference)).toEqual([OPEN_ID]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_rival", "pending"],
    ]);
  });

  it("11b and 15. replaces a page the Worker refuses to hand back while its row still reads open", async () => {
    const { w, db, shop } = openGold("open");
    w.refuse.push({ ok: false, error: "reference_used" });
    const answer = success(await shop.start("gold"));
    expect(answer).toMatchObject({ purchaseId: "upg_new1", reused: false });
    expect(w.purchases().map((p) => [p.reference, p.replaces])).toEqual([
      [OPEN_ID, undefined],
      ["upg_new1", OPEN_ID],
    ]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_new1", "pending"],
    ]);
  });

  it("11c. answers processing, with no second page, when Stripe holds a payment the Worker has not heard of", async () => {
    const { w, db, shop } = openGold("open");
    w.refuse.push({ ok: false, error: "purchase_unsettled" });
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(w.count("purchase")).toBe(1);
    expect(w.count("purchaseStatus")).toBeGreaterThan(0);
    expect(rows(db).map((r) => r.status)).toEqual(["pending"]);
  });

  it("11d. replaces a row the Worker holds for another product, closing it", async () => {
    const { w, db, shop } = setup({ open: {} });
    w.held.set(OPEN_ID, {
      product: "wedding_crimson",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    const answer = success(await shop.start("gold"));
    expect(answer).toMatchObject({ purchaseId: "upg_new1" });
    expect(w.purchases().map((p) => [p.reference, p.replaces])).toEqual([
      [OPEN_ID, undefined],
      ["upg_new1", OPEN_ID],
    ]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_new1", "pending"],
    ]);
  });

  it("12 and 13b. settles a paid page that grants, then answers already_held with no second call", async () => {
    const { w, db, shop } = openGold("paid", 7900);
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "already_held" });
    expect(w.count("purchase")).toBe(1);
    expect(tierOf(db)).toBe("gold");
    expect(rows(db).map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("13. answers processing, with no second call, when the settle cannot finish", async () => {
    const { w, db, shop } = openGold("paid", 7900);
    db.$client.exec(
      "CREATE TRIGGER upg_hold BEFORE UPDATE ON wedding_upgrade_purchases BEGIN SELECT RAISE(IGNORE); END",
    );
    const retries = await counterValue(CIRE_METRICS.upgradeInlineSettles, {
      caller: "start",
      answer: "retry",
    });
    expect(failure(await shop.start("gold"))).toMatchObject({ reason: "processing" });
    expect(w.count("purchase")).toBe(1);
    expect(rows(db).map((r) => r.status)).toEqual(["pending"]);
    expect(
      await counterValue(CIRE_METRICS.upgradeInlineSettles, { caller: "start", answer: "retry" }),
    ).toBe(retries + 1);
  });

  it("13c. answers a provider error, and writes nothing, when the Worker cannot answer the reuse", async () => {
    const { w, db, shop } = openGold("open");
    w.refuse.push({ ok: false, error: "unavailable" });
    const before = rows(db);
    expect(failure(await shop.start("gold"))).toMatchObject({ _tag: "UpgradeProviderError" });
    expect(w.count("purchase")).toBe(1);
    expect(rows(db)).toEqual(before);
  });

  it("opens a new page with the old one named when the Worker says the return URLs changed", async () => {
    const { w, db, shop } = openGold("open");
    w.refuse.push({ ok: false, error: "retry_changed" });
    success(await shop.start("gold"));
    expect(w.purchases().map((p) => [p.reference, p.replaces])).toEqual([
      [OPEN_ID, undefined],
      ["upg_new1", OPEN_ID],
    ]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([
      [OPEN_ID, "expired"],
      ["upg_new1", "pending"],
    ]);
  });
});

describe("a purchase whose open row is for another product", () => {
  it("16. replaces the open page, leaving one pending row", async () => {
    const { w, db, shop } = setup({ open: { product: "gold" } });
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    success(await shop.start("crimson"));
    expect(w.purchases().map((p) => [p.reference, p.product, p.replaces])).toEqual([
      ["upg_new1", "wedding_crimson", OPEN_ID],
    ]);
    expect(rows(db).map((r) => [r.id, r.status, r.entitlement])).toEqual([
      [OPEN_ID, "expired", "gold"],
      ["upg_new1", "pending", "crimson"],
    ]);
  });

  const openGoldForCrimson = () => {
    const ctx = setup({ open: { product: "gold" } });
    ctx.w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    return ctx;
  };

  it("16d. never closes the old row when a grant lands on it before the write", async () => {
    const { db, shop } = openGoldForCrimson();
    beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
      db.$client.exec(
        `UPDATE wedding_upgrade_purchases SET status = 'succeeded' WHERE id = '${OPEN_ID}';
         UPDATE weddings SET tier = 'gold' WHERE id = '${WEDDING}';`,
      ),
    );
    expect(failure(await shop.start("crimson"))).toMatchObject({ reason: "processing" });
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([[OPEN_ID, "succeeded"]]);
  });

  it.each([
    [
      "another start records its own session",
      "UPDATE wedding_upgrade_purchases SET checkout_session_id = 'cs_rival' WHERE id = ?",
      { checkout_session_id: "cs_rival", billing_shape: "billing_worker" },
    ],
    [
      "the row turns out not to be the billing Worker's",
      "UPDATE wedding_upgrade_purchases SET billing_shape = 'stripe_platform' WHERE id = ?",
      { checkout_session_id: "cs_open", billing_shape: "stripe_platform" },
    ],
  ] as const)(
    "16d. never closes the old row, and hands out no page, when %s before the write",
    async (_, change, kept) => {
      const { db, shop } = openGoldForCrimson();
      failLikeD1(db);
      beforeStatement(db, /^update "wedding_upgrade_purchases"/, () =>
        db.$client.query(change).run(OPEN_ID),
      );
      expect(failure(await shop.start("crimson"))).toMatchObject({ reason: "processing" });
      expect(rows(db)).toMatchObject([{ id: OPEN_ID, status: "pending", ...kept }]);
    },
  );

  it("17. answers processing and writes nothing when the old page is paid at Stripe alone", async () => {
    const { w, db, shop } = setup({ open: { product: "gold" } });
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    w.refuse.push({ ok: false, error: "purchase_unsettled" });
    const before = rows(db);
    expect(failure(await shop.start("crimson"))).toMatchObject({ reason: "processing" });
    expect(w.count("purchase")).toBe(1);
    expect(rows(db)).toEqual(before);
  });

  it("17b. answers processing, asking once, when the Worker refuses to replace for a reason a settle cannot mend", async () => {
    for (const error of ["reference_used", "retry_changed"] as const) {
      const { w, db, shop } = setup({ open: { product: "gold" } });
      w.held.set(OPEN_ID, {
        product: "wedding_gold",
        status: "open",
        sessionId: "cs_open",
        amountTotal: null,
      });
      w.refuse.push({ ok: false, error });
      const before = rows(db);
      expect(failure(await shop.start("crimson")), error).toMatchObject({ reason: "processing" });
      expect(w.count("purchase"), error).toBe(1);
      expect(w.count("purchaseStatus"), error).toBe(0);
      expect(rows(db), error).toEqual(before);
    }
  });

  it("16c. replaces an open Crimson page priced from Ivory once the wedding is on Gold", async () => {
    const { w, db, shop } = setup({
      tier: "gold",
      open: { product: "crimson", fromTier: "ivory" },
    });
    w.held.set(OPEN_ID, {
      product: "wedding_crimson",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    success(await shop.start("crimson"));
    expect(w.purchases().map((p) => [p.reference, p.product, p.replaces])).toEqual([
      ["upg_new1", "wedding_crimson_from_gold", OPEN_ID],
    ]);
    expect(rows(db).filter((r) => r.status === "pending")).toMatchObject([
      { id: "upg_new1", entitlement: "crimson", from_tier: "gold", price_amount_minor: 7000 },
    ]);
  });

  it("16b. sells Crimson from Gold once the paid Gold page settles, never Crimson at the full price", async () => {
    const { w, db, shop } = setup({ open: { product: "gold" } });
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "paid",
      sessionId: "cs_open",
      amountTotal: 7900,
    });
    success(await shop.start("crimson"));
    expect(tierOf(db)).toBe("gold");
    expect(w.purchases().map((p) => [p.product, p.replaces])).toEqual([
      ["wedding_crimson", OPEN_ID],
      ["wedding_crimson_from_gold", undefined],
    ]);
    expect(rows(db).filter((r) => r.status === "pending")).toMatchObject([
      { entitlement: "crimson", from_tier: "gold", price_amount_minor: 7000 },
    ]);
  });
});

describe("the catalogue", () => {
  it("21. offers each wedding its moves, priced by the Worker", async () => {
    const { shop } = setup();
    expect(await shop.catalogue("ivory")).toMatchObject({
      entries: [
        { tier: "gold", fromTier: "ivory", title: "Gold", amountMinor: 7900, currency: "AUD" },
        { tier: "crimson", fromTier: "ivory", title: "Crimson", amountMinor: 14_900 },
      ],
    });
    expect(await shop.catalogue("gold")).toMatchObject({
      entries: [{ tier: "crimson", fromTier: "gold", amountMinor: 7000 }],
    });
    expect(await shop.catalogue("crimson")).toEqual({ entries: [] });
  });

  it("21. asks the Worker nothing for a wedding with nothing left to buy", async () => {
    const { w, shop } = setup();
    expect(await shop.catalogue("crimson")).toStrictEqual({ entries: [] });
    expect(w.calls).toEqual([]);
    await shop.catalogue("gold");
    expect(w.count("products")).toBe(1);
  });

  it("21. leaves out a product the Worker does not offer", async () => {
    const { shop } = setup(
      {},
      {
        products: () => ({
          ok: true,
          products: [
            {
              productId: "wedding_gold",
              name: "Gold",
              currency: "AUD",
              unitAmount: 7900,
              available: true,
            },
            {
              productId: "wedding_crimson",
              name: "Crimson",
              currency: "AUD",
              unitAmount: null,
              available: false,
            },
          ],
        }),
      },
    );
    const answer = await shop.catalogue("ivory");
    expect(answer.entries?.map((e) => e.tier)).toStrictEqual(["gold"]);
  });

  it("21. leaves out a product listed as not for sale, or with no price, or not listed at all", async () => {
    const listing = (
      gold: { readonly available: boolean; readonly unitAmount: number | null },
      crimson: boolean,
    ) =>
      setup(
        {},
        {
          products: () => ({
            ok: true,
            products: [
              { productId: "wedding_gold", name: "Gold", currency: "AUD", ...gold },
              ...(crimson
                ? [
                    {
                      productId: "wedding_crimson",
                      name: "Crimson",
                      currency: "AUD",
                      unitAmount: 14_900,
                      available: true,
                    },
                  ]
                : []),
            ],
          }),
        },
      ).shop;
    const tiers = async (shop: ReturnType<typeof listing>) =>
      ((await shop.catalogue("ivory")).entries ?? []).map((e) => e.tier);
    expect(await tiers(listing({ available: false, unitAmount: 7900 }, true))).toStrictEqual([
      "crimson",
    ]);
    expect(await tiers(listing({ available: true, unitAmount: null }, true))).toStrictEqual([
      "crimson",
    ]);
    expect(await tiers(listing({ available: true, unitAmount: 7900 }, false))).toStrictEqual([
      "gold",
    ]);
    expect(await tiers(listing({ available: false, unitAmount: null }, false))).toStrictEqual([]);
  });

  it("23. lists nothing, and says so once, while the Worker sells nothing", async () => {
    const { w, shop } = setup({}, { products: () => ({ ok: false, error: "purchase_disabled" }) });
    let answer!: Awaited<ReturnType<typeof shop.catalogue>>;
    const logs = await captureLogs(async () => {
      answer = await shop.catalogue("ivory");
    });
    expect(answer).toEqual({ entries: [] });
    expect(logs.split("upgrade catalogue refused by the billing Worker").length - 1).toBe(1);
    expect(w.count("products")).toBe(1);
  });

  it("23. answers a provider error when the Worker cannot be reached", async () => {
    const { shop } = setup({}, { products: () => ({ ok: false, error: "unavailable" }) });
    expect(await shop.catalogue("ivory")).toEqual({ failed: "UpgradeProviderError" });
  });

  it("lists nothing, asking the Worker nothing, with the flag off", async () => {
    const { w, shop } = setup();
    expect(await shop.catalogue("ivory", false)).toEqual({ entries: [] });
    expect(w.calls).toEqual([]);
  });
});

describe("the return poll", () => {
  it("24. reads an old-shape purchase without asking the Worker", async () => {
    const { w, shop } = setup({ open: { shape: "stripe_platform" } });
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "pending", tier: "gold" });
    expect(w.calls).toEqual([]);
  });

  it("25. settles a pending purchase and answers what the settle made of it", async () => {
    const { w, db, shop } = setup({ open: {} });
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "paid",
      sessionId: "cs_open",
      amountTotal: 7900,
    });
    const done = await counterValue(CIRE_METRICS.upgradeInlineSettles, {
      caller: "poll",
      answer: "done",
    });
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "succeeded", tier: "gold" });
    expect(tierOf(db)).toBe("gold");
    expect(
      await counterValue(CIRE_METRICS.upgradeInlineSettles, { caller: "poll", answer: "done" }),
    ).toBe(done + 1);
  });

  it("25b. answers what the primary holds when the request's own read is behind it", async () => {
    const primary = createDb(":memory:");
    const replica = createDb(":memory:");
    for (const db of [primary, replica]) {
      seedWedding(db);
      seedRow(db);
    }
    primary.$client
      .query("UPDATE wedding_upgrade_purchases SET status = 'succeeded' WHERE id = ?")
      .run(OPEN_ID);
    primary.$client.query("UPDATE weddings SET tier = 'gold' WHERE id = ?").run(WEDDING);
    primary.$client
      .query(
        `INSERT INTO platform_sales (id, purchase_id, entitlement, amount_minor, currency, settled_at)
         VALUES ('sal_q', ?, 'gold', 7900, 'AUD', ?)`,
      )
      .run(OPEN_ID, NOW_S);
    let onPrimary = false;
    const routed = new Proxy(replica, {
      get: (_, key) => Reflect.get(onPrimary ? primary : replica, key),
    });
    const fromPrimary = async <A>(read: () => Promise<A>): Promise<A> => {
      onPrimary = true;
      try {
        return await read();
      } finally {
        onPrimary = false;
      }
    };
    const w = worker();
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "completed",
      sessionId: "cs_open",
      amountTotal: 7900,
    });
    const unknown = await counterValue(CIRE_METRICS.upgradePurchaseSettled, {
      tier: "gold",
      outcome: "unknown",
    });
    const shop = shopFor(routed, w, { fromPrimary });
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "succeeded", tier: "gold" });
    expect(
      await counterValue(CIRE_METRICS.upgradePurchaseSettled, { tier: "gold", outcome: "unknown" }),
    ).toBe(unknown);
  });

  const pollOnPrimary = (status: PurchaseStatus, amountTotal: number | null) => {
    const db = createDb(":memory:");
    seedWedding(db);
    seedRow(db);
    const { fromPrimary, onPrimary } = primaryReads(db);
    const w = worker();
    w.held.set(OPEN_ID, { product: "wedding_gold", status, sessionId: "cs_open", amountTotal });
    return { db, w, onPrimary, shop: shopFor(db, w, { fromPrimary }) };
  };

  it("25c. answers what the settle's own read found when the settle wrote nothing, reading no more", async () => {
    const { w, onPrimary, shop } = pollOnPrimary("open", null);
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "pending", tier: "gold" });
    expect(onPrimary).toHaveLength(1);
    expect(onPrimary[0]).toMatch(/from \(select 1\)/);
    expect(w.count("purchaseStatus")).toBe(1);
  });

  it("25d. reads the row again, from the primary, after a settle that wrote", async () => {
    const { onPrimary, shop } = pollOnPrimary("paid", 7900);
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "succeeded", tier: "gold" });
    expect(onPrimary).toHaveLength(2);
    expect(onPrimary[1]).toMatch(/from "wedding_upgrade_purchases" where/);
  });

  it("26. reads a purchase that has left pending without asking the Worker or the primary", async () => {
    for (const status of ["succeeded", "expired", "auto_refunded", "mismatch"]) {
      const db = createDb(":memory:");
      seedWedding(db);
      seedRow(db, { status });
      const { fromPrimary, onPrimary } = primaryReads(db);
      const w = worker();
      const shop = shopFor(db, w, { fromPrimary });
      expect(await shop.poll(OPEN_ID), status).toEqual({ status, tier: "gold" });
      expect(w.calls, status).toEqual([]);
      expect(onPrimary, status).toEqual([]);
    }
  });

  it("27. finds nothing for another wedding's purchase, and asks the Worker nothing", async () => {
    const { db, w, shop } = setup();
    seedWedding(db, { id: OTHER_WEDDING });
    seedRow(db, { wedding: OTHER_WEDDING });
    expect(await shop.poll(OPEN_ID)).toBeNull();
    expect(w.calls).toEqual([]);
  });

  it("28. answers the row as read when the Worker cannot be reached", async () => {
    const { w, shop } = setup({ open: {} });
    const retries = await counterValue(CIRE_METRICS.upgradeInlineSettles, {
      caller: "poll",
      answer: "retry",
    });
    expect(await shop.poll(OPEN_ID)).toEqual({ status: "pending", tier: "gold" });
    expect(w.count("purchaseStatus")).toBe(1);
    expect(
      await counterValue(CIRE_METRICS.upgradeInlineSettles, { caller: "poll", answer: "retry" }),
    ).toBe(retries + 1);
  });
});

const OFFERS: readonly ProductOffer[] = (Object.keys(PRICES) as Product[]).map((productId) => ({
  productId,
  name: productId,
  currency: "AUD",
  unitAmount: PRICES[productId],
  available: true,
}));

const unreachedCall = () => Effect.die(new Error("the start never makes this call"));

function timedShop(
  db: Db,
  {
    productsAfter = 0,
    reuseAfter = 0,
    settle = Effect.succeed<SettleResult>({ answer: "done" }),
  }: {
    readonly productsAfter?: number;
    readonly reuseAfter?: number;
    readonly settle?: Effect.Effect<SettleResult, never, DbService>;
  } = {},
) {
  const calls: string[] = [];
  const settles: string[] = [];
  const purchases: PurchaseClient = {
    products: () =>
      Effect.sleep(`${productsAfter} millis`).pipe(
        Effect.tap(() => Effect.sync(() => calls.push("products"))),
        Effect.as(OFFERS),
      ),
    purchase: (input) => {
      calls.push(input.replaces === undefined ? `purchase ${input.reference}` : "replace");
      return input.reference === OPEN_ID
        ? Effect.sleep(`${reuseAfter} millis`).pipe(
            Effect.andThen(
              Effect.fail(new PurchaseRefused({ method: "purchase", reason: "reference_used" })),
            ),
          )
        : Effect.succeed({
            ok: true as const,
            sessionId: "cs_new",
            url: "https://checkout.stripe.com/c/pay/cs_new",
            reused: false,
            expiresAt: NOW_MS + 1000,
          });
    },
    purchaseStatus: unreachedCall,
    completePurchase: unreachedCall,
    refundPurchase: unreachedCall,
    acknowledgePurchase: unreachedCall,
  };
  const settler: PurchaseSettler = {
    settle: (reference) =>
      Effect.suspend(() => {
        settles.push(reference);
        return settle;
      }),
  };
  const shop = createUpgradeShop({
    purchases,
    settler,
    now: () => NOW_MS,
    newId: (p) => `${p}_new1`,
  });
  const start = shop.startPurchase({
    weddingId: WEDDING,
    tier: "gold",
    actorProfileId: OWNER,
    successUrlFor: (purchaseId) => `https://host.test/?upgrade=${purchaseId}`,
    cancelUrl: "https://host.test/",
    selling: true,
  });
  return { start, calls, settles };
}

const settling = () => TestClock.withLive(Effect.sleep("20 millis"));

const runStepByStep = <A, E>(
  db: Db,
  run: Effect.Effect<A, E, DbService>,
  steps: readonly number[],
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.result(run));
      yield* settling();
      for (const [index, step] of steps.entries()) {
        const last = index === steps.length - 1;
        yield* TestClock.adjust(`${last ? step - 1 : step} millis`);
        yield* settling();
      }
      const early = fiber.pollUnsafe() !== undefined;
      yield* TestClock.adjust("1 millis");
      yield* settling();
      return { early, outcome: yield* Fiber.join(fiber) };
    }).pipe(Effect.provideService(DbService, db as never), Effect.provide(TestClock.layer())),
  );

describe("the start's one budget of 20 s", () => {
  const openRow = () => {
    const db = createDb(":memory:");
    seedWedding(db);
    seedRow(db);
    return db;
  };

  it("answers processing, settling nothing, with less left than one settle call", async () => {
    const db = openRow();
    const { start, calls, settles } = timedShop(db, { productsAfter: 8500, reuseAfter: 8501 });
    const { early, outcome } = await runStepByStep(db, start, [8500, 8501]);
    expect(early).toBe(false);
    expect(outcome).toMatchObject({ failure: { _tag: "UpgradeConflict", reason: "processing" } });
    expect(settles).toEqual([]);
    expect(calls).toEqual(["products", `purchase ${OPEN_ID}`]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([[OPEN_ID, "pending"]]);
  });

  it("settles with exactly one settle call's budget left", async () => {
    const db = openRow();
    const { start, settles } = timedShop(db, { productsAfter: 8500, reuseAfter: 8500 });
    const { outcome } = await runStepByStep(db, start, [8500, 8500]);
    expect(outcome).toMatchObject({ failure: { reason: "processing" } });
    expect(settles).toEqual([OPEN_ID]);
  });

  it("answers processing after the settle, opening no second page, with less left than one purchase call", async () => {
    const db = openRow();
    const { start, calls, settles } = timedShop(db, { productsAfter: 500, reuseAfter: 9900 });
    const { outcome } = await runStepByStep(db, start, [500, 9900]);
    expect(outcome).toMatchObject({ failure: { _tag: "UpgradeConflict", reason: "processing" } });
    expect(settles).toEqual([OPEN_ID]);
    expect(calls).toEqual(["products", `purchase ${OPEN_ID}`]);
    expect(rows(db).map((r) => [r.id, r.status])).toEqual([[OPEN_ID, "pending"]]);
  });

  it("replaces the page with exactly one purchase call's budget left", async () => {
    const db = openRow();
    const { start, calls } = timedShop(db, { reuseAfter: 10_000 });
    const { outcome } = await runStepByStep(db, start, [10_000]);
    expect(outcome).toMatchObject({ success: { purchaseId: "upg_new1", reused: false } });
    expect(calls).toEqual(["products", `purchase ${OPEN_ID}`, "replace"]);
  });

  it("cuts a settle short at the budget, and answers processing at 20 s", async () => {
    const db = openRow();
    const retries = await counterValue(CIRE_METRICS.upgradeInlineSettles, {
      caller: "start",
      answer: "retry",
    });
    const { start, calls, settles } = timedShop(db, { settle: Effect.never });
    const { early, outcome } = await runStepByStep(db, start, [20_000]);
    expect(early).toBe(false);
    expect(outcome).toMatchObject({ failure: { _tag: "UpgradeConflict", reason: "processing" } });
    expect(settles).toEqual([OPEN_ID]);
    expect(calls).toEqual(["products", `purchase ${OPEN_ID}`]);
    expect(
      await counterValue(CIRE_METRICS.upgradeInlineSettles, { caller: "start", answer: "retry" }),
    ).toBe(retries + 1);
  });
});

describe("how long the shop as cire-api mounts it waits on the billing Worker", () => {
  const hanging = (method: "products" | "purchaseStatus") =>
    fakeBillingBinding({ [method]: () => new Promise(() => {}) }).binding;

  it("gives the start's products call 10 s", async () => {
    const db = createDb(":memory:");
    seedWedding(db);
    const shop = createBillingUpgradeShop(hanging("products"));
    const { early, outcome } = await runStepByStep(
      db,
      shop.startPurchase({
        weddingId: WEDDING,
        tier: "gold",
        actorProfileId: OWNER,
        successUrlFor: () => "https://host.test/",
        cancelUrl: "https://host.test/",
        selling: true,
      }),
      [10_000],
    );
    expect(early).toBe(false);
    expect(outcome).toMatchObject({ failure: { _tag: "UpgradeProviderError" } });
  });

  it("gives the catalogue's products call 3 s", async () => {
    const db = createDb(":memory:");
    const shop = createBillingUpgradeShop(hanging("products"));
    const { early, outcome } = await runStepByStep(db, shop.catalogue("ivory", true), [3000]);
    expect(early).toBe(false);
    expect(outcome).toMatchObject({ failure: { _tag: "UpgradeProviderError" } });
  });

  it("answers the poll with the row as read once the settle's call has waited 3 s", async () => {
    const db = createDb(":memory:");
    seedWedding(db);
    seedRow(db);
    const shop = createBillingUpgradeShop(hanging("purchaseStatus"));
    const { early, outcome } = await runStepByStep(
      db,
      shop.purchaseStatus(WEDDING, OPEN_ID),
      [3000],
    );
    expect(early).toBe(false);
    expect(outcome).toMatchObject({ success: { status: "pending", tier: "gold" } });
  });
});

describe("the spans the shop opens", () => {
  function recorder() {
    const opened: { name: string; parent: string | null }[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const parent = Option.getOrUndefined(options.parent);
        opened.push({
          name: options.name,
          parent: parent !== undefined && parent._tag === "Span" ? parent.name : null,
        });
        return new Tracer.NativeSpan(options);
      },
    });
    const upgrade = () => opened.filter((span) => span.name.startsWith("cire.upgrade."));
    return { tracer, upgrade, clear: () => opened.splice(0) };
  }

  it("names the start's settle apart from the poll's, each under its own request", async () => {
    const spans = recorder();
    const db = createDb(":memory:");
    seedWedding(db);
    seedRow(db);
    const w = worker();
    w.held.set(OPEN_ID, {
      product: "wedding_gold",
      status: "open",
      sessionId: "cs_open",
      amountTotal: null,
    });
    w.refuse.push({ ok: false, error: "reference_used" });
    const shop = shopFor(db, w, { tracer: spans.tracer });

    const { purchaseId } = success(await shop.start("gold"));
    expect(spans.upgrade()).toEqual([
      { name: "cire.upgrade.startPurchase", parent: null },
      { name: "cire.upgrade.start.settle", parent: "cire.upgrade.startPurchase" },
    ]);

    spans.clear();
    await shop.poll(purchaseId);
    expect(spans.upgrade()).toEqual([
      { name: "cire.upgrade.purchaseStatus", parent: null },
      { name: "cire.upgrade.poll.settle", parent: "cire.upgrade.purchaseStatus" },
    ]);

    spans.clear();
    await shop.catalogue("ivory");
    expect(spans.upgrade()).toEqual([{ name: "cire.upgrade.catalogue", parent: null }]);
  });
});
