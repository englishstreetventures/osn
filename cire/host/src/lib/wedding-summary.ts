import type { OnboardingStep } from "../components/setup/setup-pages";
import type { PaidTier, Tier } from "./tiers";
import type { WeddingRole } from "./wedding-roles";

export interface WeddingSummary {
  id: string;
  slug: string;
  displayName: string;
  /** The signed-in organiser's role on this wedding. What each one is offered
   *  is `surfacesFor()` in `lib/wedding-roles` — the only place the portal
   *  decides anything from this field. */
  role: WeddingRole;
  // DEFER: optional for APIs that predate tiers until englishstreetventures/osn#1315 lands.
  tier?: Tier;
  /** Entitlement keys on this wedding, from the same list: the legacy keys its
   *  tier implies, plus `premium_templates` where that is held. The invite
   *  builder reads `premium_templates` from them. */
  entitlements: string[];
  /** The tier's guest ceiling as the list last gave it. Defaults to 100. */
  guestCap: number;
  /** Sent only to an owner or an editor, and only when Cire is within 90 days
   *  of deleting the wedding's guest list three years after it was created,
   *  or past that day. `GuestDataBoundNotice` shows it. */
  guestDataBound?: GuestDataBound;
  /** The setup page this wedding has reached. Sent only to an owner, and only
   *  while setup is not finished. */
  setup?: { step: OnboardingStep };
}

/**
 * `wedding` on a tier it has just been raised to. Crimson includes the premium
 * templates, which the list endpoint names among the entitlement keys
 * (`legacyEntitlementKeys` in `cire/api/src/services/tiers.ts`).
 */
export function raisedTo(wedding: WeddingSummary, tier: PaidTier): WeddingSummary {
  const held = wedding.entitlements ?? [];
  const entitlements =
    tier === "crimson" && !held.includes("premium_templates")
      ? [...held, "premium_templates"]
      : held;
  return { ...wedding, tier, entitlements };
}

/** Why, and from when, the guest-data sweep deletes a wedding's guest list by
 *  its creation date: `GuestDataBound` in `cire/api/src/services/retention.ts`.
 *  The API does every date sum; the portal only prints `from`. */
export interface GuestDataBound {
  /** `near`: within 90 days. `passed`: Cire deletes it at each daily run. */
  state: "near" | "passed";
  /** An event whose date and time Cire cannot read, or no events at all. */
  reason: "unreadable-date" | "no-events";
  /** The first instant Cire may delete it, ISO. */
  from: string;
  /** Up to three of the events Cire cannot date, in the editor's order. */
  events: string[];
  /** How many events Cire cannot date. */
  eventCount: number;
}

/** A wedding an owner deleted and can still restore. The list endpoint sends
 *  these to owners only, and never among the weddings that can be opened. */
export interface DeletedWeddingSummary {
  id: string;
  slug: string;
  displayName: string;
  /** ISO timestamps. */
  deletedAt: string;
  restoreUntil: string;
}

/** Claim-code style, mirroring the API's `weddings.code_style` enum. */
export type CodeStyle = "simple" | "secure";

/** The longest name cire-api accepts (`MAX_DISPLAY_NAME` in `cire/api/src/lib/slug.ts`),
 *  in UTF-16 units, as `maxLength` counts them. */
export const MAX_DISPLAY_NAME = 120;
