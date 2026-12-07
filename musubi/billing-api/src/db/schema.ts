/**
 * The billing Worker's D1 schema: `@shared/billing`'s four tables, under the
 * `billing_` prefix. The package owns their shape and this Worker owns the
 * migrations, which `bun run db:generate` writes from this module.
 *
 * Named top-level exports, since drizzle-kit and the DDL lockstep test find
 * only those. Imports drizzle alone (through the package's schema entry), so
 * drizzle-kit can load it.
 */

import { createBillingSqliteSchema } from "@shared/billing/storage/sqlite-schema";

export const { billingCustomers, billingSubscriptions, billingWebhookEvents, billingGrants } =
  createBillingSqliteSchema({ prefix: "billing_" });
