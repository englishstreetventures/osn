import { afterAll, beforeAll, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";

import { createSessionRoutedClient } from "../../src/db/d1-session";
import { createD1Db } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import { startOrder } from "../../src/lib/event-order";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { EXPECTED_ORDER, SHUFFLED_STARTS } from "../test-helpers/event-starts";
import { Miniflare } from "../test-helpers/miniflare";

const MF_TIMEOUT_MS = 30_000;

let mf: Miniflare;
let db: Db;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const stmt of ddlStatements(DDL)) {
    // eslint-disable-next-line no-await-in-loop -- D1 takes one statement at a time
    await d1.prepare(stmt).run();
  }
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
  const now = Temporal.Now.instant();
  await db.insert(weddings).values({
    id: BOOTSTRAP_WEDDING_ID,
    slug: "w",
    displayName: "W",
    createdAt: now,
    updatedAt: now,
  });
  for (const row of SHUFFLED_STARTS[0]!) {
    // eslint-disable-next-line no-await-in-loop -- a multi-row insert passes D1's 100 parameters
    await db.insert(events).values(row);
  }
}, MF_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
}, MF_TIMEOUT_MS);

it("startOrder puts every shape of start in its place on D1's own SQLite", async () => {
  const read = await db
    .select({ id: events.id })
    .from(events)
    .orderBy(...startOrder)
    .all();
  expect(read.map((event) => event.id)).toEqual(EXPECTED_ORDER);
});
