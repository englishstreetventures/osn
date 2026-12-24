import type { Db } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { getTableColumns, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import type { BillingSqliteSchema } from "../../src/storage/sqlite-schema";
import type { Runner } from "./contract";

const FIRST = Temporal.Instant.from("2030-06-01T00:00:00.001Z");
const TIME_NAME = /_(at|until|start|end|since)$/;

const timeColumns = (table: BillingSqliteSchema[keyof BillingSqliteSchema]) =>
  Object.entries(getTableColumns(table)).filter(
    ([, column]) => TIME_NAME.test(column.name) && column.name !== "cancel_at_period_end",
  );

/** That each time column of each billing table stores an integer count of milliseconds. */
export function instantColumns(
  name: string,
  open: () => Promise<{ readonly db: Db; readonly schema: BillingSqliteSchema }>,
  { describe, it, expect }: Runner,
) {
  describe(`time columns on ${name}`, () => {
    it("each store an instant as its epoch milliseconds, an integer, and read back that instant", async () => {
      const { db, schema } = await open();
      const rows = [
        [schema.billingCustomers, { id: "bcus_1", customerRef: "org_1" }],
        [
          schema.billingSubscriptions,
          {
            providerSubscriptionId: "sub_1",
            customerRef: "org_1",
            providerPriceId: "price_1",
            status: "active",
            currency: "AUD",
          },
        ],
        [schema.billingWebhookEvents, { eventId: "evt_1", type: "t", outcome: "processed" }],
        [
          schema.billingGrants,
          { customerRef: "org_1", featureId: "workspace", source: "comp", grantedBy: "ops" },
        ],
        [
          schema.billingPurchases,
          {
            id: "bpur_1",
            consumer: "cire",
            reference: "upg_1",
            productId: "wedding_gold",
            currency: "AUD",
            priceId: "price_1",
            returnHash: "h",
            automaticTax: true,
            status: "open",
          },
        ],
      ] as const;
      let at = FIRST;
      for (const [table, rest] of rows) {
        const given = Object.fromEntries(
          timeColumns(table).map(([key]) => {
            at = at.add({ milliseconds: 1 });
            return [key, at];
          }),
        );
        expect(Object.keys(given).length > 0).toBe(true);
        await db
          .insert(table)
          .values({ ...rest, ...given } as typeof table.$inferInsert)
          .run();
        const [read] = await db.select().from(table).all();
        const tableName = getTableConfig(table).name;
        for (const [key, column] of timeColumns(table)) {
          const [stored] = await db.all<{ type: string; value: number }>(
            sql.raw(
              `SELECT typeof("${column.name}") AS type, "${column.name}" AS value FROM "${tableName}"`,
            ),
          );
          expect([column.name, stored]).toEqual([
            column.name,
            { type: "integer", value: given[key]!.epochMilliseconds },
          ]);
          expect([column.name, Reflect.get(read!, key)]).toEqual([column.name, given[key]]);
        }
      }
    });
  });
}
