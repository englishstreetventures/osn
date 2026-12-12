import { AuthProvider, useAuth } from "@osn/client/solid";
import { Toaster } from "@shared/toast";
import { clsx } from "@shared/ui/lib/utils";
import { createRouter, intentPreload, type RouteSectionProps, useLocation } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { type Component, createSignal, lazy, Loading, onSettled, Show } from "solid-js";

import { AccountBanners } from "./components/AccountBanners";
import { DeletionWindowFrame } from "./components/DeletionWindowFrame";
import { PageErrorBoundary } from "./components/PageErrorBoundary";
import { ShellDialogsProvider, useShellDialogs } from "./components/ShellDialogs";
import { RailFrame, TopBarFrame } from "./components/ShellFrame";
import { osnAuth } from "./lib/auth";

import "./App.css";

const Sidebar = lazy(() => import("./components/Sidebar").then((m) => ({ default: m.Sidebar })));
const MobileChrome = lazy(() =>
  import("./components/MobileChrome").then((m) => ({ default: m.MobileChrome })),
);

type Shell = {
  component: Component;
  frame: Component<{ failed: boolean }>;
  /** Resolves once everything the shell waits for before it draws is in. */
  load: () => Promise<void>;
};

/**
 * Each shell: what it draws, the frame that holds its place, and what it waits
 * for before it draws, which is its own chunk alone. The shell dialogs load
 * beside it, and the shell's Sign in and Create account stay `invisible` until
 * they have (`useShellDialogs().ready()`). `Reserved` awaits a shell's `load`
 * and nothing besides it. The browser tests await the same `load`
 * (`tests/test-support/shell-chunks.ts`) before they look for a shell, so a
 * load added here reaches their waits too.
 */
export const shells = {
  rail: {
    component: Sidebar,
    frame: RailFrame,
    load: () => Sidebar.preload().then(() => undefined),
  },
  topBar: {
    component: MobileChrome,
    frame: TopBarFrame,
    load: () => MobileChrome.preload().then(() => undefined),
  },
} satisfies Record<string, Shell>;

const ShellNotices = lazy(() =>
  import("./components/ShellNotices").then((m) => ({ default: m.ShellNotices })),
);

const DeletionWindow = lazy(() => import("./components/DeletionWindow"));

const connectionsModule = () => import("./pages/ConnectionsPage");
const discoverModule = () => import("./pages/DiscoverPage");
const organisationsModule = () => import("./pages/OrganisationsPage");
const orgDetailModule = () => import("./pages/OrgDetailPage");

const ConnectionsPage = lazy(() =>
  connectionsModule().then((m) => ({ default: m.ConnectionsPage })),
);
const DiscoverPage = lazy(() => discoverModule().then((m) => ({ default: m.DiscoverPage })));
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((m) => ({ default: m.SearchPage })),
);
const OrganisationsPage = lazy(() =>
  organisationsModule().then((m) => ({ default: m.OrganisationsPage })),
);
const OrgDetailPage = lazy(() => orgDetailModule().then((m) => ({ default: m.OrgDetailPage })));
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const DeleteAccountPage = lazy(() =>
  import("./pages/DeleteAccountPage").then((m) => ({ default: m.DeleteAccountPage })),
);
const ConfirmRequestPage = lazy(() =>
  import("./pages/ConfirmRequestPage").then((m) => ({ default: m.ConfirmRequestPage })),
);
const AuthorizePage = lazy(() =>
  import("./pages/AuthorizePage").then((m) => ({ default: m.AuthorizePage })),
);
const PrivacyPage = lazy(() =>
  import("./pages/PrivacyPage").then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazy(() => import("./pages/TermsPage").then((m) => ({ default: m.TermsPage })));
const VerifyEmailLinkPage = lazy(() =>
  import("./pages/VerifyEmailLinkPage").then((m) => ({ default: m.VerifyEmailLinkPage })),
);
const DisownRecoveryPage = lazy(() =>
  import("./pages/DisownRecoveryPage").then((m) => ({ default: m.DisownRecoveryPage })),
);

const BARE_ROUTES = new Set(["/authorize", "/recovery/disown"]);
const BARE_PREFIXES = ["/verify/"];

/**
 * Bare routes also run outside `AuthProvider`. Mounting it bootstraps a
 * session — `POST /token`, which rotates the refresh session — and then lists
 * profiles; the consent screen reads neither, since `/authorize/context`
 * already carries both, and the emailed-link page signs nobody in. The consent
 * screen mounts its own provider around the sign-in island when a ceremony is
 * actually needed, and around the deletion screen's island for an account
 * whose deletion is pending, which reads the deletion's status with a token.
 */
export function Layout(props: { children?: JSX.Element }) {
  const location = useLocation();
  const bare = () => {
    const path = location.pathname.replace(/(.)\/$/, "$1");
    return BARE_ROUTES.has(path) || BARE_PREFIXES.some((prefix) => path.startsWith(prefix));
  };
  const isMobile = useIsMobile();
  return (
    <div class="px-safe flex h-dvh flex-col overflow-hidden md:flex-row">
      <Show
        when={bare()}
        fallback={
          <AuthProvider auth={osnAuth}>
            <AppShell isMobile={isMobile()}>{props.children}</AppShell>
          </AuthProvider>
        }
      >
        <Content>
          <PageErrorBoundary>{props.children}</PageErrorBoundary>
        </Content>
      </Show>
      <Toaster
        position={isMobile() ? "top-center" : "bottom-right"}
        style={
          isMobile()
            ? { top: "calc(var(--topbar-h) + env(safe-area-inset-top, 0px) + var(--spacing) * 2)" }
            : undefined
        }
      />
    </div>
  );
}

function AppShell(props: { isMobile: boolean; children?: JSX.Element }) {
  const { pendingDeletion } = useAuth();
  return (
    <>
      <Show when={pendingDeletion()}>
        <Content>
          <WindowScreen />
        </Content>
      </Show>
      <Show when={!pendingDeletion()}>
        <Shell isMobile={props.isMobile}>{props.children}</Shell>
      </Show>
    </>
  );
}

function Shell(props: { isMobile: boolean; children?: JSX.Element }) {
  const { session, sessionError } = useAuth();
  const signedOut = () => sessionError() !== undefined || session() === null;
  return (
    <ShellDialogsProvider loadWhen={signedOut}>
      <Show when={props.isMobile} fallback={<Reserved shell={shells.rail} />}>
        <Reserved shell={shells.topBar} />
      </Show>
      <Content padForMobileNav>
        <Loading>
          <ShellNotices />
        </Loading>
        <AccountBanners />
        <PageErrorBoundary>{props.children}</PageErrorBoundary>
      </Content>
    </ShellDialogsProvider>
  );
}

function WindowScreen() {
  const [state, setState] = createSignal<"loading" | "ready" | "failed">("loading");
  DeletionWindow.preload().then(
    () => setState("ready"),
    () => setState("failed"),
  );
  return (
    <Show
      when={state() === "ready"}
      fallback={<DeletionWindowFrame failed={state() === "failed"} />}
    >
      <Loading>
        <DeletionWindow />
      </Loading>
    </Show>
  );
}

function Reserved(props: { shell: Shell }) {
  const dialogs = useShellDialogs();
  if (dialogs.failed()) dialogs.load().catch(() => {});
  const [state, setState] = createSignal<"loading" | "ready" | "failed">("loading");
  props.shell.load().then(
    () => setState("ready"),
    () => setState("failed"),
  );
  return (
    <Show when={state() === "ready"} fallback={<props.shell.frame failed={state() === "failed"} />}>
      <props.shell.component />
    </Show>
  );
}

function useIsMobile() {
  const mq = window.matchMedia("(max-width: 767px)");
  const [isMobile, setIsMobile] = createSignal(mq.matches);
  onSettled(() => {
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  });
  return isMobile;
}

function Content(props: { children?: JSX.Element; padForMobileNav?: boolean }) {
  return (
    <div
      class={clsx(
        "flex flex-1 flex-col overflow-y-auto",
        props.padForMobileNav && "pb-nav md:pb-0",
      )}
    >
      {props.children}
    </div>
  );
}

function routePage<Loaded>(
  Page: Component<RouteSectionProps> & { preload: () => Promise<Loaded> },
) {
  return Object.assign(
    (props: RouteSectionProps) => (
      <Loading>
        <Page {...props} />
      </Loading>
    ),
    { preload: Page.preload },
  );
}

function preloadFrom<M>(load: () => Promise<M>, start: (module: M) => void) {
  load().then(start, () => undefined);
}

const Router = createRouter({
  routes: [
    {
      path: "/",
      component: routePage(ConnectionsPage),
      preload: () => preloadFrom(connectionsModule, (m) => m.preloadConnections()),
    },
    {
      path: "/connections",
      component: routePage(ConnectionsPage),
      preload: () => preloadFrom(connectionsModule, (m) => m.preloadConnections()),
    },
    { path: "/search", component: routePage(SearchPage) },
    {
      path: "/discover",
      component: routePage(DiscoverPage),
      preload: () => preloadFrom(discoverModule, (m) => m.preloadDiscover()),
    },
    {
      path: "/organisations",
      component: routePage(OrganisationsPage),
      preload: () => preloadFrom(organisationsModule, (m) => m.preloadOrganisations()),
    },
    {
      path: "/organisations/:handle",
      component: routePage(OrgDetailPage),
      preload: ({ params }) => {
        const handle = params.handle;
        if (!handle) return;
        preloadFrom(orgDetailModule, (m) => m.preloadOrganisation(handle));
      },
    },
    { path: "/settings", component: routePage(SettingsPage) },
    { path: "/settings/delete-account", component: routePage(DeleteAccountPage) },
    { path: "/confirm/:requestId", component: routePage(ConfirmRequestPage) },
    { path: "/authorize", component: routePage(AuthorizePage) },
    { path: "/recovery/disown", component: routePage(DisownRecoveryPage) },
    { path: "/verify/:requestId", component: routePage(VerifyEmailLinkPage) },
    { path: "/privacy", component: routePage(PrivacyPage) },
    { path: "/terms", component: routePage(TermsPage) },
  ],
  preloadLinks: intentPreload(),
});

export default function App() {
  return <Router>{Layout}</Router>;
}
