export const DEV_OWNER_PROFILE_ID = "usr_dev_bootstrap_owner";

export const DEV_OWNER_SEAT_ID = "whost_d1f0c4a2-0000-4000-8000-000000000000";

export const bootstrapWedding = {
  id: "wed_bootstrap",
  slug: "cire-wedding",
  displayName: "Cire Wedding",
  codeStyle: "secure",
  weddingDate: "2026-11-25",
  guestCountEstimate: 560,
  currency: "AUD",
  budgetTotalMinor: 10_000_000,
  rsvpDeadline: "2026-10-25",
  rsvpDeadlineTimezone: "Australia/Sydney",
  tier: "crimson",
  tierSource: "comp",
  tierGrantedBy: "dev-seed",
} as const;
