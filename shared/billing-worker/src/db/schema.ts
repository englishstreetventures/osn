import { createBillingSqliteSchema } from "@shared/billing/storage/sqlite-schema";

export const {
  billingCustomers,
  billingSubscriptions,
  billingWebhookEvents,
  billingGrants,
  billingPurchases,
} = createBillingSqliteSchema({ prefix: "billing_" });
