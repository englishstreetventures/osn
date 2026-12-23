import { afterAll, describe, expect, it } from "bun:test";

import { createD1Db } from "@shared/db-utils";
import { Miniflare } from "miniflare";

import { createBillingSqliteSchema } from "../../src/storage/sqlite-schema";
import type { Runner } from "../storage/contract";
import { instantColumns } from "../storage/instant-columns";
import { billingDdl } from "../support/ddl";

const mf = new Miniflare({
  modules: true,
  script: "export default { fetch() { return new Response(null, { status: 404 }); } };",
  d1Databases: { DB: ":memory:" },
});

afterAll(async () => {
  await mf.dispose();
});

instantColumns(
  "Miniflare D1",
  async () => {
    const schema = createBillingSqliteSchema();
    const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const statement of await billingDdl(schema)) await d1.prepare(statement).run();
    return { db: createD1Db(d1), schema };
  },
  { describe, it, expect } as unknown as Runner,
);
