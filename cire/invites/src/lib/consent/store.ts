import { CONSENT_CATEGORIES, type ConsentCategory } from "@cire/ui/consent-categories";
import { vendorById } from "@cire/ui/consent-vendors";
import { epochMilliseconds } from "@shared/temporal/now";

import { createSharedSignal } from "../shared-signal";
import { readConsentFromDocument, writeConsentToDocumentAndVerify } from "./cookie";
import {
  allGrants,
  type ConsentGrants,
  type ConsentRecord,
  defaultGrants,
  isGranted,
  makeConsentRecord,
  normaliseGrants,
  preDecisionGrants,
} from "./record";

const [record, setRecord] = createSharedSignal<ConsentRecord | null>(null);
const [hydrated, setHydrated] = createSharedSignal(false);
const [preferencesOpen, setPreferencesOpen] = createSharedSignal(false);

const LEGACY_PINTEREST_KEY = "cire:pinterest-consent";

function clearLegacyPinterestConsent(): void {
  try {
    localStorage.removeItem(LEGACY_PINTEREST_KEY);
  } catch {}
}

/**
 * Read the persisted decision into the store. Idempotent and safe to call from
 * every island that needs consent, so a gate works on a page whose prompt
 * hasn't mounted (or was never placed).
 */
export function hydrateConsent(): void {
  if (hydrated()) return;
  clearLegacyPinterestConsent();
  setRecord(readConsentFromDocument());
  setHydrated(true);
}

/**
 * Read the persisted decision again, for a page the browser has restored from
 * its back/forward cache: the guest may have answered on another page since
 * this one was last shown, and a restored page runs no hydration of its own.
 * Does nothing before {@link hydrateConsent} has run.
 *
 * A restored page keeps every script it was running, so a withdrawal made on
 * the other page is held to the same rule as one made here: when it revokes a
 * category whose in-page vendor code already ran, the page reloads (see
 * {@link saveConsent}). The cookie is already written, so there is no write
 * to verify first.
 */
export function refreshConsentFromDocument(): void {
  if (!hydrated()) return;
  const previous = currentGrants();
  setRecord(readConsentFromDocument());
  if (revokeNeedsReload(previous, currentGrants())) reloadPage();
}

/** The stored decision, or `null` if the guest hasn't made one. */
export const consentRecord = record;

/** Has the persisted decision been read yet? Gates the prompt's first paint. */
export const consentHydrated = hydrated;

/**
 * Is `category` granted right now?
 *
 * Before hydration this is the FLOOR (required only) — not the pre-decision
 * defaults. Today the two agree, but a category whose default is on would
 * apply to an undecided guest, and we do not know whether this guest is one
 * until the cookie has been read: they may have refused. Holding at the floor
 * for that one tick is what stops a refusal being briefly ignored on every
 * page load. After hydration, a `null` record resolves through `isGranted` to
 * {@link preDecisionGrants}.
 */
export function isCategoryGranted(category: ConsentCategory): boolean {
  if (!hydrated()) return defaultGrants()[category];
  return isGranted(record(), category);
}

/**
 * Should the first-layer prompt be shown? Only once we've actually read the
 * cookie and found no decision — otherwise a returning guest who already chose
 * would see the prompt flash on every page load.
 */
export function needsConsentDecision(): boolean {
  return hydrated() && record() === null;
}

/** Is the preferences dialog open? */
export const consentPreferencesOpen = preferencesOpen;

export function openConsentPreferences(): void {
  setPreferencesOpen(true);
}

export function closeConsentPreferences(): void {
  setPreferencesOpen(false);
}

function defaultReloadPage(): void {
  location.reload();
}

function noopReloadPageForTest(): void {}

let reloadPage: () => void = defaultReloadPage;

/** Test-only: substitute {@link reloadPage}. Reset by `resetConsentStoreForTest`. */
export function setReloadPageForTest(fn: () => void): void {
  reloadPage = fn;
}

function revokeNeedsReload(previous: ConsentGrants, next: ConsentGrants): boolean {
  return CONSENT_CATEGORIES.some(
    (category) =>
      previous[category] &&
      !next[category] &&
      [...(loadedGatedContent.get(category) ?? [])].some((vendorId) => {
        const vendor = vendorById(vendorId);
        return vendor?.enforcement === "gated" && vendor.runsInPage;
      }),
  );
}

const loadedGatedContent = new Map<ConsentCategory, Set<string>>();

/**
 * Record that a gate for `category` rendered `vendorId`'s content. Called by
 * `ConsentGate` when it actually renders children — not when it renders the
 * placeholder, which runs no third-party code.
 */
export function noteGatedContentLoaded(category: ConsentCategory, vendorId: string): void {
  const vendorIds = loadedGatedContent.get(category) ?? new Set<string>();
  vendorIds.add(vendorId);
  loadedGatedContent.set(category, vendorIds);
}

/**
 * Persist `grants` as the guest's decision and close the dialog.
 *
 * Switching a gated category off unmounts its embeds (see `ConsentGate`). For
 * an embed that runs inside its own iframe that is a full teardown. For one
 * whose script ran in this page, it only stops FURTHER requests: the globals
 * it set, the listeners it attached and the timers it started stay live for
 * the rest of the visit. That is what a guest who allowed third-party content,
 * opened an event's details sheet and later switches it off has: a third-party
 * context is already running when they withdraw.
 *
 * The only clean teardown for that is a reload. It stops the vendor's code; it
 * does not clear storage the vendor already wrote. It is gated on three
 * conditions, all load-bearing:
 *
 *  1. Granted → revoked ONLY. Not revoked → granted (nothing to tear down),
 *     not a no-op save (nothing changed), not a first-time grant (nothing was
 *     ever running to begin with).
 *  2. A vendor whose code runs in this page rendered under the revoked
 *     category this visit ({@link revokeNeedsReload}).
 *  3. The cookie write must have actually SUCCEEDED, checked by reading it
 *     back ({@link writeConsentToDocumentAndVerify}) rather than trusting that
 *     the write call merely returned — it swallows failures by design. A
 *     reload on an unpersisted refusal would throw the choice away on the very
 *     reload meant to enforce it, which is worse than the bug being fixed:
 *     the guest would watch the page reload believing they had just refused,
 *     and land back on the pre-decision defaults with no record of having
 *     tried.
 */
export function saveConsent(grants: ConsentGrants): void {
  const previous = currentGrants();
  const next = makeConsentRecord(normaliseGrants(grants), epochMilliseconds());
  const written = writeConsentToDocumentAndVerify(next);
  setRecord(next);
  setPreferencesOpen(false);

  if (written && revokeNeedsReload(previous, next.grants)) {
    reloadPage();
  }
}

/** "Accept all" — every category on. */
export function acceptAllConsent(): void {
  saveConsent(allGrants());
}

/**
 * "Reject all" — required categories only, both switches off. Note this
 * still writes a record: refusing is a decision, and persisting it is what
 * stops us asking again. A prompt that reappeared after a refusal would be
 * nagging the guest into consent, which is the behaviour the "refusing is as
 * easy as accepting" rule exists to prevent.
 */
export function rejectAllConsent(): void {
  saveConsent(defaultGrants());
}

/**
 * The grants to seed the preferences dialog's toggles with: the guest's stored
 * choice if they have one, the pre-decision defaults if they don't.
 *
 * Seeding an undecided guest's dialog from {@link preDecisionGrants} rather
 * than the floor is what makes the toggles TRUE — they show what is actually
 * in effect right now, which is the only reading of a checkbox that isn't
 * misleading: both switches off until the guest allows them.
 */
export function currentGrants(): ConsentGrants {
  return record()?.grants ?? preDecisionGrants();
}

/**
 * Grant a single category, leaving the others as they are. This is what the
 * in-place "Allow" button on a blocked embed calls.
 *
 * It grants the switch the preferences sheet shows — one per third party — so
 * a permission given from a placeholder is always one the guest can see and
 * withdraw there, and the placeholder's button names that switch.
 */
export function grantCategory(category: ConsentCategory): void {
  saveConsent({ ...currentGrants(), [category]: true });
}

/**
 * Switch a single category off, leaving the others as they are: the way back
 * out of {@link grantCategory} from the same place, so content allowed in one
 * press is withdrawn in one press too. It is an ordinary save, so a withdrawal
 * after in-page vendor code ran reloads the page (see {@link saveConsent}).
 */
export function withdrawCategory(category: ConsentCategory): void {
  saveConsent({ ...currentGrants(), [category]: false });
}

const [dialogHostId, setDialogHostId] = createSharedSignal<number | null>(null);
let nextDialogHostId = 0;

/** What {@link claimConsentDialogHost} hands back to the claiming component. */
interface ConsentDialogHostClaim {
  /** True only for the component that currently owns the dialog. */
  owns: () => boolean;
  /** Release the claim on unmount, so a later island can take it. */
  release: () => void;
}

/**
 * Claim the right to render the preferences dialog. Returns an accessor that is
 * true only for the owning caller. Callers must invoke the returned `release`
 * on cleanup. In the Worker nothing is claimed and nothing owns it: the dialog
 * is never open in a server render, and a module-scope claim would outlive the
 * request.
 */
export function claimConsentDialogHost(): ConsentDialogHostClaim {
  if (typeof window === "undefined") return { owns: () => false, release: () => {} };
  const id = ++nextDialogHostId;
  if (dialogHostId() === null) setDialogHostId(id);

  return {
    owns: () => dialogHostId() === id,
    release: () => {
      if (dialogHostId() === id) setDialogHostId(null);
    },
  };
}

/**
 * Test-only: return the store to its pre-hydration state. Lets a test simulate
 * a fresh page load after seeding or clearing `document.cookie`, without a real
 * reload (the module is evaluated once per test file).
 *
 * Also returns {@link reloadPage} to a no-op, NOT {@link defaultReloadPage}.
 * `location.reload()` is unimplemented in jsdom and logs a "Not implemented:
 * navigation" warning on every call, so a gate/banner test that happens to
 * drive a real granted → revoked save (most of them do, incidentally, when
 * asserting teardown) would otherwise spam that warning for a reload it never
 * asked about. A test that means to assert the reload itself calls
 * {@link setReloadPageForTest} with its own spy after this runs, same as any
 * other test-only default here.
 */
export function resetConsentStoreForTest(): void {
  setRecord(null);
  setHydrated(false);
  setPreferencesOpen(false);
  setDialogHostId(null);
  reloadPage = noopReloadPageForTest;
  loadedGatedContent.clear();
}
