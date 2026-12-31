import Card from "@cire/ui/card";
import { HelpOutline, HelpWait } from "@cire/ui/help/help-outline";
import lazyPart from "@cire/ui/lazy-part";
import { createAutoSize } from "@cire/ui/lib/auto-size";
import { createSupportRequests } from "@cire/ui/lib/support-requests";
import RequireAuth from "@cire/ui/require-auth";
import { LEGAL_ENTITY } from "@shared/legal";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Toaster } from "@shared/toast";
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading as LoadingBoundary,
  onCleanup,
  onSettled,
  type ParentProps,
  Show,
  untrack,
} from "solid-js";

import { forgetPerson, redirectToLogin, signOutToLogin } from "../lib/api";
import { reloadOnRestore } from "../lib/bfcache";
import { takeBillingTrip } from "../lib/billing-trip";
import { listEnquiries, type VendorEnquiryListItem } from "../lib/enquiries-store";
import { createEnquiryInbox } from "../lib/enquiry-inbox";
import { helpHash, type HelpRoute, parseHelpHash, type VendorHelpPlace } from "../lib/help";
import { createListingNames } from "../lib/listing-names";
import { createOrgAvailability } from "../lib/org-availability";
import { createOrgBilling, isReturning, type Returning } from "../lib/org-billing";
import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import {
  drainClaimedListing,
  fetchListing,
  listMyOrgs,
  type OrgSummary,
} from "../lib/vendor-store";
import HollowWait from "./HollowWait";
import OrgPicker, { OrgListOutline } from "./OrgPicker";
import OrgView, {
  loadAvailabilityPanel,
  loadBillingPanel,
  OrgOutline,
  type OrgPane,
} from "./OrgView";
import { PaneBody } from "./PaneParts";
import TopBar from "./TopBar";
import VendorEnquiryInbox, { InboxHeading, InboxOutline } from "./VendorEnquiryInbox";
import type { VendorView } from "./ViewTabs";

const loadThread = () => import("./VendorEnquiryThread");
const VendorEnquiryThread = lazy(loadThread);

const { supportEmail } = LEGAL_ENTITY;

const HelpView = lazyPart(() => import("./HelpView"), { supportEmail });

const HelpAsk = lazyPart(() => import("./HelpAsk"), { what: "Help", size: "sm", supportEmail });

type DashboardView = VendorView | "help";

const PANE_PAGE = {
  listing: "vendor/listing",
  availability: "vendor/availability",
  billing: "vendor/billing",
} as const satisfies Record<OrgPane, VendorHelpPlace["page"]>;

interface OrgRoute {
  orgId: string;
  pane: OrgPane;
}

function hashOrgRoute(): OrgRoute | null {
  if (typeof window === "undefined") return null;
  const m = window.location.hash.match(/^#\/orgs\/([^/]+)(?:\/(availability|billing))?$/);
  if (!m) return null;
  try {
    const pane = m[2] === "availability" || m[2] === "billing" ? m[2] : "listing";
    return { orgId: decodeURIComponent(m[1]!), pane };
  } catch {
    return null;
  }
}

const orgHash = (id: string, pane: OrgPane) =>
  `#/orgs/${encodeURIComponent(id)}${pane === "listing" ? "" : `/${pane}`}`;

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

const hashHelpRoute = (): HelpRoute | null =>
  typeof window === "undefined" ? null : parseHelpHash(window.location.hash);

function initialView(): DashboardView {
  if (typeof window === "undefined") return "listings";
  if (hashHelpRoute()) return "help";
  return window.location.hash === "#/enquiries" ? "enquiries" : "listings";
}

const DASHBOARD_MAIN = "page-frame py-8 @2xl/frame:py-10";

function GateFrame(props: ParentProps) {
  const auth = useAuth();
  return (
    <Show
      when={auth.sessionError() === null}
      fallback={<main class="page-frame py-16">{props.children}</main>}
    >
      <main class={DASHBOARD_MAIN}>
        <HollowWait says="Opening your portal">
          <PageOutline />
        </HollowWait>
      </main>
    </Show>
  );
}

const HelpWaiting = (props: { one: boolean }) => (
  <HelpWait says="Opening Help…">
    <HelpOutline one={props.one} />
  </HelpWait>
);

function PageOutline() {
  const help = hashHelpRoute();
  if (help) return <HelpOutline one={help.ticketId !== undefined} />;
  if (initialView() === "enquiries") {
    return (
      <div class="flex flex-col gap-4">
        <InboxHeading />
        <InboxOutline />
      </div>
    );
  }
  const route = hashOrgRoute();
  return route ? <OrgOutline pane={route.pane} /> : <OrgListOutline />;
}

function Dashboard() {
  const { logout, session, authFetch, dropSession } = useAuth();

  let billingReturn = takeBillingReturn();

  const inbox = createEnquiryInbox((cursor) => listEnquiries(authFetch, cursor));

  const [view, setView] = createSignal<DashboardView>(initialView());

  const [selectedEnquiry, setSelectedEnquiry] = createSignal<VendorEnquiryListItem | null>(null);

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
    setSelectedEnquiry(null);
    clearOrgHash();
  }

  function goView(next: VendorView) {
    if (next === "enquiries") goEnquiries();
    else goListings();
  }

  const support = createSupportRequests({
    as: "vendor",
    apiBase: CIRE_API_URL,
    authFetch,
    profile: untrack(session)?.osnProfileId ?? "",
    onOtherPerson: () => {
      forgetPerson();
      dropSession();
    },
  });
  onSettled(() => support.watch({ now: initialView() === "help" }));
  if (initialView() === "help") HelpView.warm();

  const listingNames = createListingNames(
    (orgId) => fetchListing(authFetch, orgId),
    support.signedOut,
  );

  const [ticketId, setTicketId] = createSignal(hashHelpRoute()?.ticketId);

  const isOneTicket = () => untrack(ticketId) !== undefined;

  const showsHelp = createMemo<boolean>(
    (shown = false) => view() === "help" && (shown || support.on() === true),
  );
  createEffect(
    () => view() === "help" && !showsHelp() && support.on() === false,
    (closed) => {
      if (!closed) return;
      setView("listings");
      history.replaceState(
        history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    },
  );

  function goHelp(ticket?: string) {
    setTicketId(ticket);
    setView("help");
    const next = helpHash(ticket);
    if (window.location.hash !== next) {
      history.pushState(null, "", `${window.location.pathname}${window.location.search}${next}`);
    }
  }

  const openHelp = () => (support.on() === true ? () => goHelp() : undefined);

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
  const readOrgId = createMemo(() => openOrgId() ?? restoring());
  const orgBilling = createMemo(() => {
    const id = readOrgId();
    if (id === null) return null;
    const back = billingReturn?.orgId === id ? billingReturn.how : null;
    billingReturn = null;
    return createOrgBilling(authFetch, id, back);
  });

  const orgAvailability = createMemo(() => {
    const id = readOrgId();
    return id === null ? null : createOrgAvailability(authFetch, id);
  });

  createEffect(readOrgId, (id) => {
    if (id === null) return;
    void loadAvailabilityPanel();
    void loadBillingPanel();
  });

  if (start) void findOrg(start.orgId);

  function onHashChange() {
    const hash = typeof window !== "undefined" ? window.location.hash : "";

    if (hash === "#/enquiries") {
      setView("enquiries");
      return;
    }

    const helpRoute = parseHelpHash(hash);
    if (helpRoute) {
      setTicketId(helpRoute.ticketId);
      setView("help");
      return;
    }

    setView("listings");
    setSelectedEnquiry(null);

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

  const openView = (): VendorView | null => {
    const at = view();
    return at === "help" ? null : at;
  };

  const helpPlace = (): VendorHelpPlace | null => {
    const at = view();
    if (at === "help" || (at === "listings" && restoring() !== null)) return null;
    if (at === "enquiries") return { page: "vendor/enquiries" };
    const org = selectedOrg();
    return org === null ? { page: "vendor/listings" } : { page: PANE_PAGE[pane()], orgId: org.id };
  };
  const footPlace = createMemo<VendorHelpPlace | null>((last = null) =>
    last === null && support.on() !== true ? null : (helpPlace() ?? last),
  );

  const panel = createAutoSize();

  const panelKey = () =>
    view() === "help"
      ? "help"
      : view() === "enquiries"
        ? `enquiries:${selectedEnquiry()?.id ?? "inbox"}`
        : `listings:${selectedOrg()?.id ?? (restoring() === null ? "picker" : "restoring")}`;

  let shown: string | undefined;
  const arrivalOf = (key: string) => {
    const standsAlready = shown === undefined || shown === "listings:restoring";
    shown = key;
    return standsAlready ? "" : "panel-in";
  };

  return (
    <>
      <TopBar
        session={session()}
        view={openView()}
        onHelp={openHelp()}
        onHelpNear={HelpView.warm}
        unreadAnswers={support.unread()}
        onView={goView}
        onHome={goListings}
        onSignOut={() => void signOut()}
      />

      <main class={DASHBOARD_MAIN}>
        <div ref={panel.frame}>
          <div ref={panel.content} class="flow-root">
            <Show when={panelKey()} keyed>
              {(key: string) => (
                <div class={arrivalOf(key)} data-panel={key}>
                  <Show when={view() === "listings"}>
                    <Show
                      when={selectedOrg()}
                      fallback={
                        <Show
                          when={restoring() === null}
                          fallback={
                            <HollowWait says="Loading your organisations…">
                              <OrgOutline pane={pane()} />
                            </HollowWait>
                          }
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
                          availability={orgAvailability()!}
                          onPane={goPane}
                          onBack={clearSelection}
                          onListingSaved={() => listingNames.saved(o().id)}
                        />
                      )}
                    </Show>
                  </Show>

                  <Show when={view() === "help"}>
                    <Show when={showsHelp()} fallback={<HelpWaiting one={isOneTicket()} />}>
                      <LoadingBoundary fallback={<HelpWaiting one={isOneTicket()} />}>
                        <HelpView
                          support={support}
                          ticketId={ticketId()}
                          onOpen={goHelp}
                          onBack={() => goHelp()}
                        />
                      </LoadingBoundary>
                    </Show>
                  </Show>

                  <Show when={view() === "enquiries"}>
                    <Show
                      when={selectedEnquiry()}
                      fallback={<VendorEnquiryInbox inbox={inbox} onOpen={setSelectedEnquiry} />}
                    >
                      {(enquiry) => (
                        <LoadingBoundary
                          fallback={
                            <Card>
                              <HollowWait says="Loading enquiry…">
                                <PaneBody view="enquiry" />
                              </HollowWait>
                            </Card>
                          }
                        >
                          <VendorEnquiryThread
                            enquiryId={enquiry().id}
                            routing={enquiry().routing}
                            emailed={enquiry().emailed}
                            currency={enquiry().currency}
                            canReply={enquiry().canReply}
                            willEmail={enquiry().willEmail}
                            details={enquiry().details}
                            onBack={() => setSelectedEnquiry(null)}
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
        <Show when={footPlace()}>
          {(place) => (
            <div hidden={helpPlace() === null}>
              <LoadingBoundary fallback={null}>
                <HelpAsk
                  label="Help with this page"
                  place={place()}
                  names={listingNames}
                  offered={support.on() === true}
                  send={support.send}
                />
              </LoadingBoundary>
            </div>
          )}
        </Show>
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
    <AuthProvider config={{ apiBase: CIRE_API_URL }} onSignedOutElsewhere={forgetPerson}>
      <RequireAuth frame={GateFrame} onSignedOut={redirectToLogin}>
        <Dashboard />
      </RequireAuth>
      <Toaster position="bottom-right" topLayer />
    </AuthProvider>
  );
}
