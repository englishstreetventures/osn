import Button from "@cire/ui/button";
import { createAutoSize } from "@cire/ui/lib/auto-size";
import Loading from "@cire/ui/loading";
import type { SessionFailureReason } from "@shared/rp-auth";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Toaster } from "@shared/toast";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading as LoadingBoundary,
  Match,
  onCleanup,
  onSettled,
  type ParentProps,
  Show,
  Switch,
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

const loadThread = () => import("./VendorEnquiryThread");
const VendorEnquiryThread = lazy(loadThread);

const SESSION_OUTAGE_COPY = {
  network: "Couldn't reach Cire. Check your connection and try again.",
  rate_limited: "Too many requests right now. Wait a moment and try again.",
  server: "Cire is temporarily unavailable. Try again in a moment.",
} as const satisfies Record<SessionFailureReason, string>;

type AuthGateState = "loading" | "unavailable" | "signed_out" | "signed_in";

function RequireAuth(props: ParentProps) {
  const auth = useAuth();
  const [retrying, setRetrying] = createSignal(false);

  const errorReason = (): SessionFailureReason | null => auth.sessionError?.() ?? null;

  const gateState = createMemo<AuthGateState>(() => {
    const current = auth.session();
    if (current) return "signed_in";
    if (current === null) return "signed_out";
    return errorReason() !== null ? "unavailable" : "loading";
  });

  createEffect(gateState, (state) => {
    if (state === "signed_out") redirectToLogin();
  });

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    try {
      await auth.refresh?.();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <Switch>
      <Match when={gateState() === "signed_in"}>{props.children}</Match>
      <Match when={gateState() === "unavailable"}>
        <main class="page-frame flex flex-col items-start gap-4 py-16">
          <Show when={!retrying()}>
            <Notice tone="danger" alert class="max-w-prose">
              {SESSION_OUTAGE_COPY[errorReason() ?? "server"]}
            </Notice>
          </Show>
          <Button
            variant="outline"
            aria-disabled={retrying() ? "true" : undefined}
            aria-busy={retrying() ? "true" : undefined}
            onClick={() => void retry()}
          >
            {retrying() ? "Checking…" : "Try again"}
          </Button>
        </main>
      </Match>
      <Match when={true}>
        <main class="page-frame py-16">
          <Loading label="Checking session…" />
        </main>
      </Match>
    </Switch>
  );
}

interface OrgRoute {
  orgId: string;
  pane: OrgPane;
}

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

function initialView(): VendorView {
  if (typeof window === "undefined") return "listings";
  return window.location.hash === "#/enquiries" ? "enquiries" : "listings";
}

function Dashboard() {
  const { logout, activeProfileId, session, authFetch } = useAuth();

  let billingReturn = takeBillingReturn();

  const inbox = createEnquiryInbox((cursor) => listEnquiries(authFetch, cursor));

  const [view, setView] = createSignal<VendorView>(initialView());

  const [selectedEnquiryId, setSelectedEnquiryId] = createSignal<string | null>(null);

  createEffect(
    () => view() === "enquiries",
    (onEnquiries) => {
      if (onEnquiries) void loadThread();
    },
  );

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

  const start = hashOrgRoute();
  const [selectedOrg, setSelectedOrg] = createSignal<OrgSummary | null>(null);
  const [pane, setPane] = createSignal<OrgPane>(start?.pane ?? "listing");
  const [restoring, setRestoring] = createSignal<string | null>(start?.orgId ?? null);

  let unmatchedList: OrgSummary[] | undefined;
  const takeUnmatchedList = () => {
    const list = unmatchedList;
    unmatchedList = undefined;
    return list;
  };

  function restoreOrg(id: string) {
    setSelectedOrg(null);
    setRestoring(id);
    void findOrg(id);
  }

  async function findOrg(id: string) {
    unmatchedList = undefined;
    let orgs: OrgSummary[] | undefined;
    try {
      orgs = await listMyOrgs(authFetch);
    } catch {}
    if (restoring() !== id) return;
    const found = orgs?.find((org) => org.id === id);
    if (found) {
      setSelectedOrg(found);
      setRestoring(null);
      return;
    }
    billingReturn = null;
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

  const openOrgId = createMemo(() => selectedOrg()?.id ?? null);
  const billingOrgId = createMemo(() => openOrgId() ?? restoring());
  const orgBilling = createMemo(() => {
    const id = billingOrgId();
    if (id === null) return null;
    const back = billingReturn?.orgId === id ? billingReturn.how : null;
    billingReturn = null;
    return createOrgBilling(authFetch, id, back);
  });

  createEffect(billingOrgId, (id) => {
    if (id !== null) void loadBillingPanel();
  });

  if (start) void findOrg(start.orgId);

  function onHashChange() {
    const hash = typeof window !== "undefined" ? window.location.hash : "";

    if (hash === "#/enquiries") {
      setView("enquiries");
      return;
    }

    setView("listings");
    setSelectedEnquiryId(null);

    const route = hashOrgRoute();
    if (!route) {
      setRestoring(null);
      setSelectedOrg(null);
      return;
    }
    setPane(route.pane);
    const current = selectedOrg()?.id ?? restoring();
    if (current !== route.orgId) restoreOrg(route.orgId);
  }

  onSettled(() => {
    window.addEventListener("hashchange", onHashChange);
  });

  onCleanup(() => {
    if (typeof window !== "undefined") window.removeEventListener("hashchange", onHashChange);
  });

  async function signOut() {
    await signOutToLogin(logout);
  }

  const panel = createAutoSize();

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
          <div ref={panel.content} class="flow-root">
            <Show when={panelKey()} keyed>
              {(key: string) => (
                <div class="panel-in" data-panel={key}>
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

                  <Show when={view() === "enquiries"}>
                    <Show
                      when={selectedEnquiryId()}
                      fallback={<VendorEnquiryInbox inbox={inbox} onOpen={setSelectedEnquiryId} />}
                    >
                      {(id) => (
                        <LoadingBoundary>
                          <VendorEnquiryThread
                            enquiryId={id()}
                            ownProfileId={activeProfileId() ?? ""}
                            onBack={() => setSelectedEnquiryId(null)}
                          />
                        </LoadingBoundary>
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
  drainClaimedListing();

  onSettled(() => {
    return initTheme();
  });
  onSettled(() => {
    return reloadOnRestore();
  });

  return (
    <AuthProvider config={{ apiBase: CIRE_API_URL }}>
      <RequireAuth>
        <Dashboard />
      </RequireAuth>
      <Toaster position="bottom-right" topLayer />
    </AuthProvider>
  );
}
