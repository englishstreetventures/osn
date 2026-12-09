import { isAbsolute, resolve } from "node:path";

import { Effect } from "effect";

import type { AnyPlan } from "../src/plans";
import type { AnyProduct } from "../src/products";
import { createStripeRequest, type FetchFn } from "../src/stripe/http";
import { syncPlans, type SyncReport } from "../src/sync/sync-plans";

export interface ScriptIo {
  readonly write: (line: string) => void;
  readonly cwd: string;
  /** Defaults to the global `fetch`. */
  readonly fetchImpl?: FetchFn;
}

const USAGE =
  "usage: bun run sync-plans -- --plans <module exporting plans, and products if it sells any> [--apply] [--live], with STRIPE_SECRET_KEY exported (fish: read -s -x STRIPE_SECRET_KEY)";

const TEST_KEY = /^[sr]k_test_/;

function flag(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

function describe(report: SyncReport): string[] {
  const lines = [report.applied ? "applied" : "dry run: nothing was written"];
  if (report.conflicts > 0)
    lines.push(`${report.conflicts} conflict(s): nothing will be written until they are resolved`);
  const items = [
    ...report.plans.map((plan) => ({ id: plan.planId, ...plan })),
    ...report.products.map((product) => ({ id: product.productId, ...product })),
  ];
  for (const item of items) {
    lines.push(
      `${item.id}: product ${item.product.action}, price ${item.price.action}${item.price.priceId ? ` (${item.price.priceId})` : ""}`,
    );
    for (const change of [...item.product.diffs, ...item.price.diffs]) lines.push(`  ${change}`);
  }
  lines.push(
    `portal configuration: ${report.portal.action}${report.portal.configurationId ? ` ${report.portal.configurationId}` : ""}`,
  );
  for (const change of report.portal.diffs) lines.push(`  ${change}`);
  return lines;
}

export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: ScriptIo,
): Promise<number> {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  const plansPath = flag(argv, "--plans");
  const apply = argv.includes("--apply");
  if (!secretKey || plansPath === undefined) {
    io.write(USAGE);
    return 2;
  }
  if (apply && !TEST_KEY.test(secretKey) && !argv.includes("--live")) {
    io.write(
      "refusing to apply with a key that is not a test key without --live: tax_behavior cannot be changed once set",
    );
    return 2;
  }
  const loaded: { readonly plans?: unknown; readonly products?: unknown } = await import(
    isAbsolute(plansPath) ? plansPath : resolve(io.cwd, plansPath)
  );
  const plans = loaded.plans;
  if (!Array.isArray(plans)) {
    io.write(`${plansPath} has no \`plans\` export holding a list of plans`);
    return 2;
  }
  const products = loaded.products ?? [];
  if (!Array.isArray(products)) {
    io.write(`${plansPath} has a \`products\` export that is not a list of products`);
    return 2;
  }
  const request = createStripeRequest({ secretKey, fetchImpl: io.fetchImpl });
  const outcome = await Effect.runPromise(
    Effect.result(
      syncPlans({
        plans: plans as AnyPlan[],
        products: products as AnyProduct[],
        request,
        apply,
      }),
    ),
  );
  if (outcome._tag === "Failure") {
    io.write(
      `Stripe refused: ${outcome.failure.reason}${outcome.failure.code ? ` (${outcome.failure.code})` : ""}`,
    );
    return 1;
  }
  for (const line of describe(outcome.success)) io.write(line);
  return outcome.success.conflicts > 0 ? 1 : 0;
}

if (import.meta.main) {
  const code = await main(process.argv.slice(2), process.env, {
    write: (line) => void process.stdout.write(`${line}\n`),
    cwd: process.cwd(),
  });
  process.exit(code);
}
