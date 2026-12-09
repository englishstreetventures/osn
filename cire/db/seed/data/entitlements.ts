export type SeedEntitlement = {
  readonly entitlement: "premium_templates";
  readonly source: "purchase" | "comp";
  readonly grantedBy: string;
};

export const entitlements = [
  { entitlement: "premium_templates", source: "comp", grantedBy: "dev-seed" },
] as const satisfies readonly SeedEntitlement[];
