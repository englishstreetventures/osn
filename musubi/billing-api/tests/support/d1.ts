import { afterAll } from "bun:test";

import { Miniflare } from "miniflare";

import { migrationStatements } from "./migrations";

/**
 * One Miniflare D1 database per test file, built from the package's own
 * migrations, so it holds what the deployed D1 holds. Disposed after the file.
 */
export function d1Database(): {
  readonly boot: () => Promise<D1Database>;
  readonly empty: () => Promise<void>;
} {
  let mf: Miniflare | undefined;
  let ready: Promise<D1Database> | undefined;

  const boot = () =>
    (ready ??= (async () => {
      mf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response(null, { status: 404 }); } };",
        d1Databases: { DB: ":memory:" },
      });
      const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
      for (const statement of migrationStatements()) await d1.prepare(statement).run();
      return d1;
    })());

  afterAll(async () => {
    await mf?.dispose();
  });

  /** Deletes every row, children before parents: D1 enforces the foreign keys. */
  const empty = async () => {
    const d1 = await boot();
    for (const table of [
      "billing_grants",
      "billing_subscriptions",
      "billing_webhook_events",
      "billing_customers",
    ]) {
      await d1.prepare(`DELETE FROM "${table}"`).run();
    }
  };

  return { boot, empty };
}
