import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Registered inbound ARC calling services and their permitted scope lists. */
export const serviceAccounts = sqliteTable("service_accounts", {
  serviceId: text("service_id").primaryKey(),
  allowedScopes: text("allowed_scopes").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type ServiceAccount = typeof serviceAccounts.$inferSelect;
export type NewServiceAccount = typeof serviceAccounts.$inferInsert;

/**
 * Per-key rows for inbound ARC calling services. Public key material lives here;
 * allowed scopes live in `service_accounts`. Supports zero-downtime key rotation
 * and cross-isolate revocation across Cloudflare Workers.
 */
export const serviceAccountKeys = sqliteTable(
  "service_account_keys",
  {
    keyId: text("key_id").primaryKey(),
    serviceId: text("service_id")
      .notNull()
      .references(() => serviceAccounts.serviceId),
    publicKeyJwk: text("public_key_jwk").notNull(),
    registeredAt: integer("registered_at", { mode: "timestamp" }).notNull(),
    /** Unix seconds. NULL = key does not expire. */
    expiresAt: integer("expires_at"),
    /** Unix seconds. Non-null when the key has been explicitly revoked. */
    revokedAt: integer("revoked_at"),
  },
  (t) => [index("service_account_keys_service_idx").on(t.serviceId)],
);

export type ServiceAccountKey = typeof serviceAccountKeys.$inferSelect;
export type NewServiceAccountKey = typeof serviceAccountKeys.$inferInsert;
