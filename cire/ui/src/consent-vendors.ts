import type { ConsentCategory } from "./consent-categories";

/**
 * The vendor registry — ONE source of truth for every third party the guest
 * site can cause a browser to contact.
 *
 * It lives here, not in the guest site, because both sites publish the guest
 * privacy notice built from it (`guest-privacy-notice.astro`): the guest site
 * at `/privacy` and cireweddings.com at `/privacy/guests`. It drives that notice
 * and the guest site's preferences sheet directly, and
 * `cire/invites/tests/lib/consent/vendors.test.ts` holds it and the guest
 * site's CSP (`cire/invites/src/lib/security-headers.ts`) to the same origins
 * in both directions — so a vendor added here without a matching CSP entry
 * fails the test run rather than failing in a guest's browser, and a CSP
 * origin no vendor declares fails it too. The register in
 * `wiki/compliance/subprocessors.md` is the one copy kept by hand.
 *
 * ## `enforcement` — the honest bit
 *
 * A registry that lists a vendor the consent gate doesn't actually block would
 * be a lie told in a compliance-shaped voice, so each vendor states plainly
 * whether consent is enforced for it:
 *
 *  - `"gated"` — the browser makes NO request to this vendor while its category
 *    is off. Pinterest and Google Maps start off, and their components mount
 *    inside the click-opened details sheet. Cloudflare Web Analytics starts on
 *    (`defaultGranted`) and the page adds its script only after reading the
 *    guest's choice. None of the three is in the server-rendered HTML, so a
 *    client-side gate is genuinely sufficient.
 *  - `"always"` — loads on every visit regardless of the guest's choice. Used
 *    for first-party necessities (the session cookie, the consent record
 *    itself) and Turnstile, which the claim form cannot function without.
 *    A third party whose resource sits in the server-rendered `<head>` cannot
 *    be gated at all: a client-side gate would swap the typeface mid-visit or
 *    leave the prerendered legal pages inconsistent with the SSR'd invite.
 *    Self-host it instead of adding it here.
 *
 * The privacy notice keeps the two apart: `"always"` vendors are listed as
 * strictly necessary, and each `"gated"` one has its own switch in the
 * preferences sheet.
 *
 * ## `runsInPage` — what withdrawing consent has to clear
 *
 * Every `"gated"` vendor declares where its code runs, because that decides
 * whether switching its category off needs a page reload (see `saveConsent` in
 * `cire/invites/src/lib/consent/store.ts`). `ConsentGate` unmounts the embed either way; the question is
 * whether the unmount stops everything the vendor started.
 *
 *  - `true` — the vendor's code runs in the invite page's own JavaScript realm,
 *    like Pinterest's `pinit_main.js` and Cloudflare Web Analytics'
 *    `beacon.min.js`, each a `<script>` in the top document. The
 *    globals, listeners and timers it set up outlive the unmount, and only a
 *    reload stops them.
 *  - `false` — the vendor runs only inside its own iframe, like the Google Maps
 *    embed. Removing the iframe destroys that browsing context and everything
 *    running in it, so the unmount has already done all a reload could.
 *
 * Storage is not the test. A reload clears neither the vendor's storage on its
 * own origin nor anything it wrote to ours, so setting cookies does not make a
 * vendor `true`.
 */
export type ConsentEnforcement = "gated" | "always";

interface ConsentVendorFields {
  readonly id: string;
  readonly name: string;
  readonly category: ConsentCategory;
  readonly purpose: string;
  readonly origins: readonly string[];
  readonly privacyUrl: string | null;
  readonly transfer: string | null;
}

/** A vendor the consent gate blocks until its category is granted. */
export interface GatedConsentVendor extends ConsentVendorFields {
  readonly enforcement: "gated";
  /** Does its code run in the page's own realm? See the module doc. */
  readonly runsInPage: boolean;
}

/** A vendor that loads regardless of the guest's choice. */
export interface UngatedConsentVendor extends ConsentVendorFields {
  readonly enforcement: "always";
}

/**
 * One registry entry. `enforcement` says whether the consent gate actually
 * blocks it — see the module doc — and only a gated vendor declares
 * `runsInPage`, so a new gated vendor fails the type check until it does.
 */
export type ConsentVendor = GatedConsentVendor | UngatedConsentVendor;

export const CONSENT_VENDORS: readonly ConsentVendor[] = [
  {
    id: "cire-session",
    name: "Your invite session",
    category: "necessary",
    purpose:
      "Keeps you signed in to your invite after you enter your family code, so you don't have to type it again on every page.",
    origins: [],
    enforcement: "always",
    privacyUrl: null,
    transfer: null,
  },
  {
    id: "consent-record",
    name: "Your privacy choices",
    category: "necessary",
    purpose:
      "Remembers the choices you make here, so we don't ask again on every visit. Storing this is what lets us honour a refusal. If you switch visit counts off, a second cookie keeps that for up to 400 days.",
    origins: [],
    enforcement: "always",
    privacyUrl: null,
    transfer: null,
  },
  {
    id: "envelope-seen",
    name: "Your opened envelope",
    category: "necessary",
    purpose:
      "Remembers that you have opened this invitation's envelope, or that it could not be shown on this device, so it does not play again on every visit. It holds a code made from the invitation, never your name or the couple's, and stays in your browser until you clear this site's data.",
    origins: [],
    enforcement: "always",
    privacyUrl: null,
    transfer: null,
  },
  {
    id: "turnstile",
    name: "Cloudflare Turnstile",
    category: "necessary",
    purpose:
      "Checks that a real person is entering the family code, so the invite can't be opened by automated guessing.",
    origins: ["https://challenges.cloudflare.com"],
    enforcement: "always",
    privacyUrl: "https://www.cloudflare.com/privacypolicy/",
    transfer: "Cloudflare, Inc. (US)",
  },
  {
    id: "google-maps",
    name: "Google Maps",
    category: "maps",
    purpose: "Shows an interactive map of each venue inside the event details.",
    origins: ["https://www.google.com", "https://maps.gstatic.com", "https://maps.googleapis.com"],
    enforcement: "gated",
    runsInPage: false,
    privacyUrl: "https://policies.google.com/privacy",
    transfer: "Google LLC (US)",
  },
  {
    id: "pinterest",
    name: "Pinterest",
    category: "pinterest",
    purpose: "Shows the couple's inspiration moodboard for an event's dress code.",
    origins: [
      "https://assets.pinterest.com",
      "https://widgets.pinterest.com",
      "https://i.pinimg.com",
    ],
    enforcement: "gated",
    runsInPage: true,
    privacyUrl: "https://policy.pinterest.com/privacy-policy",
    transfer: "Pinterest, Inc. (US)",
  },
  {
    id: "cloudflare-web-analytics",
    name: "Cloudflare Web Analytics",
    category: "visits",
    purpose: "Counts visits, to see which pages are used and how fast they load.",
    origins: ["https://static.cloudflareinsights.com", "https://cloudflareinsights.com"],
    enforcement: "gated",
    runsInPage: true,
    privacyUrl: "https://www.cloudflare.com/privacypolicy/",
    transfer: "Cloudflare, Inc. (US)",
  },
] as const;

/** Look a vendor up by id. Returns `undefined` for an unknown id. */
export function vendorById(id: string): ConsentVendor | undefined {
  return CONSENT_VENDORS.find((vendor) => vendor.id === id);
}

/** Every vendor in a category, registry order preserved. */
export function vendorsInCategory(category: ConsentCategory): readonly ConsentVendor[] {
  return CONSENT_VENDORS.filter((vendor) => vendor.category === category);
}

/**
 * Vendors in a category whose loading the consent choice actually controls —
 * what the preferences sheet names under the switch.
 */
export function gatedVendorsInCategory(category: ConsentCategory): readonly GatedConsentVendor[] {
  return vendorsInCategory(category).filter(isGated);
}

function isGated(vendor: ConsentVendor): vendor is GatedConsentVendor {
  return vendor.enforcement === "gated";
}
