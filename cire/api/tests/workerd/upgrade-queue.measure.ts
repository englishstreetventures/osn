import { join } from "node:path";

import type { D1Database } from "@cloudflare/workers-types";
import { Temporal } from "@shared/temporal";
import { Miniflare } from "miniflare";

import { DDL } from "../../src/db/setup";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { BUNDLE_DIR, cireApiBundle } from "./cire-api-bundle";
import { cpuProfiler, median, ms } from "./cpu-profile";

const ISOLATES = 7;
const WARM_RUNS = 15;

const SELLS = `
import { WorkerEntrypoint } from "cloudflare:workers";
export class BillingService extends WorkerEntrypoint {
  purchaseStatus({ reference }) {
    return {
      ok: true,
      reference,
      productId: "wedding_gold",
      status: "paid",
      acknowledgedStatus: null,
      currency: "AUD",
      amountTotal: 7900,
      amountTax: 718,
      amountRefundedByPerson: 0,
      expiresAt: 0,
    };
  }
  completePurchase() {
    return { ok: true, status: "completed" };
  }
}
export default { fetch: () => new Response(null, { status: 404 }) };
`;

async function boot() {
  const built = cireApiBundle();
  const mf = new Miniflare({
    inspectorPort: 0,
    workers: [
      {
        name: "cire-api",
        modules: [{ type: "ESModule", path: join(BUNDLE_DIR, built.main) }],
        modulesRoot: BUNDLE_DIR,
        compatibilityDate: built.compatibility.date,
        compatibilityFlags: [...built.compatibility.flags],
        d1Databases: { DB: "upgrade-queue-measure" },
        durableObjects: { REALTIME_HUB: { className: "TopicHub", useSQLite: true } },
        serviceBindings: { BILLING: { name: "billing", entrypoint: "BillingService" } },
        bindings: { OSN_ENV: "dev", WEB_ORIGIN: "https://invite.example.test" },
      },
      {
        name: "billing",
        modules: true,
        script: SELLS,
        compatibilityDate: built.compatibility.date,
      },
    ],
  });
  const d1 = (await mf.getD1Database("DB", "cire-api")) as unknown as D1Database;
  for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
  const worker = await mf.getWorker("cire-api");

  let sold = 0;
  async function unreadable() {
    const result = await worker.queue("billing-events-cire-dev", [
      // oxlint-disable-next-line house/no-date -- workerd hands a Date
      { id: "unreadable", timestamp: new Date(), attempts: 1, body: null },
    ]);
    if (result.explicitAcks.length !== 1) throw new Error("the unreadable message was not acked");
  }
  async function batch(size: number) {
    if (size === 0) return unreadable;
    const references = Array.from({ length: size }, () => `upg_measure_${(sold += 1)}`);
    await d1.batch(
      references.flatMap((reference) => [
        d1
          .prepare(
            `INSERT INTO weddings (id, slug, display_name, tier, created_at, updated_at)
             VALUES (?, ?, 'Measure', 'ivory', 1, 1)`,
          )
          .bind(`wed_${reference}`, reference.replaceAll("_", "-")),
        d1
          .prepare(
            `INSERT INTO wedding_upgrade_purchases
               (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
                created_by_osn_profile_id, created_at, updated_at, billing_shape)
             VALUES (?, ?, 'gold', 'ivory', 'pending', ?, 'usr_measure', 1, 1, 'billing_worker')`,
          )
          .bind(reference, `wed_${reference}`, `cs_${reference}`),
      ]),
    );
    return async () => {
      const result = await worker.queue(
        "billing-events-cire-dev",
        references.map((reference) => ({
          id: reference,
          // oxlint-disable-next-line house/no-date -- workerd hands a Date
          timestamp: new Date(),
          attempts: 1,
          body: { reference, status: "paid" },
        })),
      );
      const sales = await d1
        .prepare(
          `SELECT count(*) AS n FROM platform_sales WHERE purchase_id IN (${references.map(() => "?").join(",")})`,
        )
        .bind(...references)
        .first<{ n: number }>();
      if (result.explicitAcks.length !== size || sales?.n !== size) {
        throw new Error(`${result.explicitAcks.length} acked and ${sales?.n} sold of ${size}`);
      }
    };
  }
  return { mf, batch };
}

for (const grants of [0, 1, 2, 3, 4]) {
  const first: number[] = [];
  const warm: number[] = [];
  for (let i = 0; i < ISOLATES; i += 1) {
    const { mf, batch } = await boot();
    const profiler = await cpuProfiler(mf, "cire-api");
    first.push(await profiler.profile(await batch(grants)));
    for (let run = 0; run < WARM_RUNS; run += 1) {
      warm.push(await profiler.profile(await batch(grants)));
    }
    profiler.close();
    await mf.dispose();
  }
  process.stdout.write(
    `${JSON.stringify({
      grants,
      firstMedianMs: ms(median(first)),
      firstLeastMs: ms(Math.min(...first)),
      firstMostMs: ms(Math.max(...first)),
      warmMedianMs: ms(median(warm)),
      warmMostMs: ms(Math.max(...warm)),
    })}\n`,
  );
}
process.exit(0);
