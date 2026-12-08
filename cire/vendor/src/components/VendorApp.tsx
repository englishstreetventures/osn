import { createAutoSize } from "@cire/ui/lib/auto-size";
import Loading from "@cire/ui/loading";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Toaster } from "@shared/toast";
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
  onMount,
  type ParentProps,
  Show,
  Suspense,
} from "solid-js";

import { redirectToLogin, signOutToLogin } from "../lib/api";
import { reloadOnRestore } from "../lib/bfcache";
import { takeBillingTrip } from "../lib/billing-trip";
import { listEnquiries } from "../lib/enquiries-store";
import { createEnquiryInbox } from "../lib/enquiry-inbox";
import { createOrgBilling, isReturning, type Returning } from "../lib/org-billing";
import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import { drainClaimedListing, listMyOrgs, type OrgSummary } from "../lib/vendor-store";
import OrgPicker from "./OrgPicker";
import OrgView, { loadBillingPanel, type OrgPane } from "./OrgView";
import TopBar from "./TopBar";
import VendorEnquiryInbox from "./VendorEnquiryInbox";
import type { VendorView } from "./ViewTabs";

/**
 * The enquiry thread, in its own chunk. The island is `client:only`, so every
 * byte on its first load blocks the first frame, and the thread shows only
 * once a vendor opens an enquiry. The dashboard starts the fetch as soon as
 * the enquiries view is showing, so opening a thread rarely waits on it.
 */
const loadThread = () => import("./VendorEnquiryThread");
const VendorEnquiryThread = lazy(loadThread);

/**
 * Gate: session() is undefined while the SDK restores the session, null
 * when signed out, a Session when signed in.
 */
function RequireAuth(props: ParentProps) {
  const { session } = useAuth();

  createEffect(() => {
    if (session() === null) redirectToLogin();
  });

  return (
    <Show
      when={session()}
      fallback={
        <div class="page-frame py-16">
          <Loading label="Checking session…" />
        </div>
      }
    >
      {props.children}
    </Show>
  );
}

/** An organisation's place in the URL hash: `#/orgs/:id` or `#/orgs/:id/billing`. */
interface OrgRoute {
  orgId: string;
  pane: OrgPane;
}

/** Parse the org id and its view out of the URL hash. */
function hashOrgRoute(): OrgRoute | null {
  if (typeof window === "undefined") return null;
  const m = window.location.hash.match(/^#\/orgs\/([^/]+)(\/billing)?$/);
  if (!m) return null;
  try {
    return { orgId: decodeURIComponent(m[1]!), pane: m[2] ? "billing" : "listing" };
  } catch {
    return null;
  }
}

const orgHash = (id: string, pane: OrgPane) =>
  `#/orgs/${encodeURIComponent(id)}${pane === "billing" ? "/billing" : ""}`;

function setOrgHash(id: string, pane: OrgPane = "listing") {
  if (typeof window === "undefined") return;
  const next = orgHash(id, pane);
  if (window.location.hash !== next)
    history.pushState(null, "", `${window.location.pathname}${window.location.search}${next}`);
}

/**
 * Take a return from Stripe off the address. Checkout and the portal send the
 * vendor to `/?billing=done|cancelled|return`, which names no organisation;
 * the organisation is the one this tab noted as it left
 * (`lib/billing-trip.ts`). One `replaceState` drops `billing`, keeps any other
 * parameter, and, for a return this tab started, sets that organisation's
 * billing hash in the same call, so no `hashchange` fires and Back does not
 * return to the parameter. A return with no record, a stale one or an unknown
 * word opens nothing. Runs after the session check, so a vendor signed out on
 * the way back keeps the whole address in `returnTo` and the record in
 * storage.
 */
function takeBillingReturn(): { orgId: string; how: Returning } | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("billing")) return null;
  const how = params.get("billing");
  params.delete("billing");
  const trip = takeBillingTrip();
  const back = trip !== null && isReturning(how) ? { orgId: trip.orgId, how } : null;
  const rest = params.toString();
  const hash = back === null ? window.location.hash : orgHash(back.orgId, "billing");
  history.replaceState(
    history.state,
    "",
    `${window.location.pathname}${rest ? `?${rest}` : ""}${hash}`,
  );
  return back;
}

function clearOrgHash() {
  if (typeof window === "undefined") return;
  if (window.location.hash !== "")
    history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
}

/** Derive the initial view from the hash on first paint. */
function initialView(): VendorView {
  if (typeof window === "undefined") return "listings";
  return window.location.hash === "#/enquiries" ? "enquiries" : "listings";
}

function Dashboard() {
  const { logout, activeProfileId, session, authFetch } = useAuth();

  // Before anything reads the hash: a return from Stripe sets it.
  let billingReturn = takeBillingReturn();

  // The enquiry inbox's pages live here rather than in the inbox, which
  // unmounts while a thread is open.
  const inbox = createEnquiryInbox((cursor) => listEnquiries(authFetch, cursor));

  // ── View toggle (account-level: "listings" | "enquiries") ────────────────
  const [view, setView] = createSignal<VendorView>(initialView());

  // Selected enquiry id — null when the inbox is shown; set to render the thread.
  const [selectedEnquiryId, setSelectedEnquiryId] = createSignal<string | null>(null);

  // Warm the thread's chunk while the vendor reads the inbox. The import is
  // fetched once; every later call returns the same promise.
  createEffect(() => {
    if (view() === "enquiries") void loadThread();
  });

  function goEnquiries() {
    setView("enquiries");
    if (typeof window !== "undefined") {
      const next = "#/enquiries";
      if (window.location.hash !== next)
        history.pushState(null, "", `${window.location.pathname}${window.location.search}${next}`);
    }
  }

  function goListings() {
    setView("listings");
    setSelectedEnquiryId(null);
    clearOrgHash();
  }

  function goView(next: VendorView) {
    if (next === "enquiries") goEnquiries();
    else goListings();
  }

  // ── Org selection (listings view) ─────────────────────────────────────────
  // A hash names an organisation by id alone, on a load, a reload, a return
  // from sign-in or Stripe, or Back/Forward to one not open. The summary comes
  // from the caller's own list (`restoreOrg`); an id not in it — not theirs,
  // or gone — leaves the picker, with the hash cleared.
  const [selectedOrg, setSelectedOrg] = createSignal<OrgSummary | null>(null);
  const [pane, setPane] = createSignal<OrgPane>("listing");
  const [restoring, setRestoring] = createSignal<string | null>(null);

  // The list a restore read and found no match in, handed once to the picker
  // it falls back to, so that picker does not read the same list again.
  let unmatchedList: OrgSummary[] | undefined;
  const takeUnmatchedList = () => {
    const list = unmatchedList;
    unmatchedList = undefined;
    return list;
  };

  async function restoreOrg(id: string) {
    batch(() => {
      setSelectedOrg(null);
      setRestoring(id);
    });
    unmatchedList = undefined;
    let orgs: OrgSummary[] | undefined;
    try {
      orgs = await listMyOrgs(authFetch);
    } catch {
      // The picker reads the list again and says why it could not.
    }
    if (restoring() !== id) return;
    const found = orgs?.find((org) => org.id === id);
    if (found) {
      // In one step, so the billing read already out for this id is kept.
      batch(() => {
        setSelectedOrg(found);
        setRestoring(null);
      });
      return;
    }
    billingReturn = null;
    // Before the picker mounts, which `setRestoring(null)` does at once.
    unmatchedList = orgs;
    setRestoring(null);
    if (typeof window !== "undefined" && window.location.hash !== "")
      history.replaceState(
        history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
  }

  function selectAndHash(org: OrgSummary) {
    setRestoring(null);
    setPane("listing");
    setSelectedOrg(org);
    setOrgHash(org.id);
  }

  function clearSelection() {
    setRestoring(null);
    setSelectedOrg(null);
    clearOrgHash();
  }

  function goPane(next: OrgPane) {
    const org = selectedOrg();
    if (!org) return;
    setPane(next);
    setOrgHash(org.id, next);
  }

  // One billing read per organisation opened, shared by its two views, and
  // dropped with every request it has out when another opens. It is keyed on
  // the organisation open or, while a hash names one, the one being restored,
  // so the read goes out beside the list call rather than after it; cire-api
  // checks membership itself, and an id not in the list drops the read. A
  // return from Stripe applies to the organisation this tab sent, once.
  const openOrgId = createMemo(() => selectedOrg()?.id ?? null);
  const billingOrgId = createMemo(() => openOrgId() ?? restoring());
  const orgBilling = createMemo(() => {
    const id = billingOrgId();
    if (id === null) return null;
    const back = billingReturn?.orgId === id ? billingReturn.how : null;
    billingReturn = null;
    return createOrgBilling(authFetch, id, back);
  });

  // Warm the billing view's chunk while the vendor reads the listing.
  createEffect(() => {
    if (billingOrgId() !== null) void loadBillingPanel();
  });

  const start = hashOrgRoute();
  if (start) {
    setPane(start.pane);
    void restoreOrg(start.orgId);
  }

  // Re-sync from the hash on browser Back/Forward and manual edits.
  function onHashChange() {
    const hash = typeof window !== "undefined" ? window.location.hash : "";

    if (hash === "#/enquiries") {
      setView("enquiries");
      return;
    }

    // Any other hash → listings view. Clear stale thread selection so a Back/
    // Forward navigation doesn't reopen the thread when the user navigates away.
    setView("listings");
    setSelectedEnquiryId(null);

    const route = hashOrgRoute();
    if (!route) {
      setRestoring(null);
      setSelectedOrg(null);
      return;
    }
    setPane(route.pane);
    // The organisation open, or on its way, keeps its place; another is
    // opened by id.
    const current = selectedOrg()?.id ?? restoring();
    if (current !== route.orgId) void restoreOrg(route.orgId);
  }

  onMount(() => {
    window.addEventListener("hashchange", onHashChange);
  });

  onCleanup(() => {
    if (typeof window !== "undefined") window.removeEventListener("hashchange", onHashChange);
  });

  async function signOut() {
    await signOutToLogin(logout);
  }

  // The design law: the panel keeps its box and animates to the new content's
  // height, so nothing in the chrome above it moves when a view is swapped.
  // The frame holds no height at rest — see `@cire/ui/lib/auto-size`.
  const panel = createAutoSize();

  // What the panel is currently showing, as one value. The key on the inner
  // `panel-in` box: change it and the fade replays, leave it and it does not.
  // Selecting an org or opening an enquiry is a content swap like any other, so
  // both are in the key.
  const panelKey = () =>
    view() === "enquiries"
      ? `enquiries:${selectedEnquiryId() ?? "inbox"}`
      : `listings:${selectedOrg()?.id ?? (restoring() === null ? "picker" : "restoring")}`;

  return (
    <>
      <TopBar
        session={session()}
        view={view()}
        onView={goView}
        onHome={goListings}
        onSignOut={() => void signOut()}
      />

      <main class="page-frame py-8 @2xl/frame:py-10">
        <div ref={panel.frame}>
          {/* `flow-root` so a child's top margin cannot escape the measured box
              and change the height depending on whether the frame was clipped
              at the time. */}
          <div ref={panel.content} class="flow-root">
            <Show when={panelKey()} keyed>
              {(key: string) => (
                <div class="panel-in" data-panel={key}>
                  {/* ── Listings view ── */}
                  <Show when={view() === "listings"}>
                    <Show
                      when={selectedOrg()}
                      fallback={
                        <Show
                          when={restoring() === null}
                          fallback={<Loading label="Loading your organisations…" />}
                        >
                          <OrgPicker orgs={takeUnmatchedList()} onPick={(o) => selectAndHash(o)} />
                        </Show>
                      }
                    >
                      {(o) => (
                        <OrgView
                          org={o()}
                          pane={pane()}
                          billing={orgBilling()!}
                          onPane={goPane}
                          onBack={clearSelection}
                        />
                      )}
                    </Show>
                  </Show>

                  {/* ── Enquiries view ── */}
                  <Show when={view() === "enquiries"}>
                    <Show
                      when={selectedEnquiryId()}
                      fallback={<VendorEnquiryInbox inbox={inbox} onOpen={setSelectedEnquiryId} />}
                    >
                      {(id) => (
                        // Its own boundary, with no fallback, so only the
                        // thread waits on its chunk: nothing else in the island
                        // falls back while it loads.
                        <Suspense>
                          <VendorEnquiryThread
                            enquiryId={id()}
                            ownProfileId={activeProfileId() ?? ""}
                            onBack={() => setSelectedEnquiryId(null)}
                          />
                        </Suspense>
                      )}
                    </Show>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        </div>
      </main>
    </>
  );
}

/**
 * Single root island for the vendor dashboard page. AuthProvider wraps
 * everything so all nested components share the same auth context.
 *
 * The island owns the chrome and `<main>`, rather than being dropped into a
 * masthead the `.astro` page built. One row of chrome, and the island is what
 * knows which view is open — so the bar and the panel cannot disagree.
 */
export default function VendorApp() {
  // A claim that just redirected here left its listing in sessionStorage. Take
  // it off storage now, in the body rather than an `onMount`: `ListingEditor`
  // reads the held seed while it renders, which comes before any `onMount`,
  // and this runs before anything renders, signed in or not. The island is
  // `client:only`, so this never runs on the server.
  drainClaimedListing();

  // Keep following the OS after the boot script's one-shot resolution: a vendor
  // on "system" whose machine flips at sunset sees the portal flip with it.
  onMount(() => onCleanup(initTheme()));
  // Back after sign-out must not bring the signed-in page back from the
  // back/forward cache; see `lib/bfcache.ts`.
  onMount(() => onCleanup(reloadOnRestore()));

  return (
    <AuthProvider config={{ apiBase: CIRE_API_URL }}>
      <RequireAuth>
        <Dashboard />
      </RequireAuth>
      {/* `topLayer` so a toast stays above any `showModal()` dialog
          (`@shared/ui`'s `Modal`) this app opens: such a dialog paints in the
          top layer, above every stacking context, where no `z-index` on the
          toast container could reach over it. See `ToasterProps.topLayer`. */}
      <Toaster position="bottom-right" topLayer />
    </AuthProvider>
  );
}
