import Button from "@cire/ui/button";
import { createAutoSize } from "@cire/ui/lib/auto-size";
import Loading from "@cire/ui/loading";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Toaster } from "@shared/toast";
import {
  createEffect,
  createSignal,
  lazy,
  Loading as LoadingBoundary,
  onCleanup,
  onSettled,
  type ParentProps,
  Show,
} from "solid-js";

import { redirectToLogin, signOutToLogin } from "../lib/api";
import { reloadOnRestore } from "../lib/bfcache";
import { listEnquiries } from "../lib/enquiries-store";
import { createEnquiryInbox } from "../lib/enquiry-inbox";
import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import { drainClaimedListing, type OrgSummary } from "../lib/vendor-store";
import ListingEditor from "./ListingEditor";
import OrgPicker from "./OrgPicker";
import TopBar from "./TopBar";
import VendorEnquiryInbox from "./VendorEnquiryInbox";
import type { VendorView } from "./ViewTabs";

const loadThread = () => import("./VendorEnquiryThread");
const VendorEnquiryThread = lazy(loadThread);

function RequireAuth(props: ParentProps) {
  const { session } = useAuth();

  createEffect(
    () => session() === null,
    (signedOut) => {
      if (signedOut) redirectToLogin();
    },
  );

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

function hashOrgId(): string | null {
  if (typeof window === "undefined") return null;
  const m = window.location.hash.match(/^#\/orgs\/(.+)$/);
  return m ? decodeURIComponent(m[1]!) : null;
}

function setOrgHash(id: string) {
  if (typeof window === "undefined") return;
  const next = `#/orgs/${encodeURIComponent(id)}`;
  if (window.location.hash !== next)
    history.pushState(null, "", `${window.location.pathname}${window.location.search}${next}`);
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

  const [selectedOrg, setSelectedOrg] = createSignal<OrgSummary | null>(null);

  function selectAndHash(org: OrgSummary) {
    setSelectedOrg(org);
    setOrgHash(org.id);
  }

  function clearSelection() {
    setSelectedOrg(null);
    clearOrgHash();
  }

  function onHashChange() {
    const hash = typeof window !== "undefined" ? window.location.hash : "";

    if (hash === "#/enquiries") {
      setView("enquiries");
      return;
    }

    setView("listings");
    setSelectedEnquiryId(null);

    const id = hashOrgId();
    if (!id) {
      setSelectedOrg(null);
    } else {
      const current = selectedOrg();
      if (!current || current.id !== id) setSelectedOrg(null);
    }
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
      : `listings:${selectedOrg()?.id ?? "picker"}`;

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
                      fallback={<OrgPicker onPick={(o) => selectAndHash(o)} />}
                    >
                      {(o) => (
                        <div class="flex flex-col gap-4">
                          <Button
                            variant="quiet"
                            size="sm"
                            onClick={() => clearSelection()}
                            class="self-start"
                          >
                            ← All organisations
                          </Button>
                          <ListingEditor orgId={o().id} orgName={o().name} />
                        </div>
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
