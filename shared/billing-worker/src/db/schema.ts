import { createBillingSqliteSchema } from "@shared/billing/storage/sqlite-schema";

export const { billingCustomers, billingSubscriptions, billingWebhookEvents, billingGrants } =
  createBillingSqliteSchema({ prefix: "billing_" });
