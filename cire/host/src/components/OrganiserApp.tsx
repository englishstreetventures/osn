import { proseLinkClass } from "@cire/ui/button";
import { HelpOutline, HelpWait } from "@cire/ui/help/help-outline";
import lazyPart, { lazyDialog } from "@cire/ui/lazy-part";
import { createSupportRequests } from "@cire/ui/lib/support-requests";
import RequireAuth from "@cire/ui/require-auth";
import { LEGAL_ENTITY } from "@shared/legal";
import type { SignalKind } from "@shared/realtime";
import type { SignalEvent } from "@shared/realtime/client";
import { useTopic } from "@shared/realtime/solid";
import type { RpSession } from "@shared/rp-auth";
import { AuthContext, AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast, Toaster } from "@shared/toast";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  Loading as LoadingBoundary,
  onCleanup,
  onSettled,
  type ParentProps,
  refresh,
  type Setter,
  Show,
  untrack,
} from "solid-js";

import { createAgentTools } from "../lib/agent-tools";
import { apiUrl, forgetPerson, isAuthExpired, redirectToLogin, signOutToLogin } from "../lib/api";
import { reloadOnRestore } from "../lib/bfcache";
import { noteBrowserSwipe } from "../lib/browser-swipe";
import { createCommandShortcut } from "../lib/command-shortcut";
import {
  type DashboardRoute,
  DEFAULT_MODULE,
  defaultSub,
  isEventPage,
  isSubOf,
  LIST_ROUTE,
  type Module,
  NEW_WEDDING_ROUTE,
  overviewRoute,
  parseRoute,
  serializeRoute,
} from "../lib/dashboard-route";
import { stateFor } from "../lib/entry-state";
import { onEventTimesChanged } from "../lib/event-times-changed";
import { watchForbidden } from "../lib/forbidden-watch";
import { HelpContext, HelpPlaceContext, helpPageKey, type HostHelpPlace } from "../lib/help";
import { invalidateHosts } from "../lib/hosts-store";
import { invalidateInvite } from "../lib/invite-store";
import { MembersChangedContext } from "../lib/members-changed";
import { isModuleLocked, moduleDef, vendorsOpensOn } from "../lib/module-nav";
import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import { watchPurchase } from "../lib/purchase-outcome";
import { reportRealtimeFallback, weddingTopicUrl } from "../lib/realtime";
import { takeRemovalCode } from "../lib/removal-code";
import { markRunSheetStale } from "../lib/run-sheet-store";
import { seatingOpensOnFloor } from "../lib/seating-device";
import {
  clearStripeConnectParam,
  readStripeConnectReturn,
  stripeConnectWords,
} from "../lib/stripe-connect-return";
import { TasksChangedContext } from "../lib/tasks-changed";
import { markTasksStale } from "../lib/tasks-store";
import { TIER_LABEL, tierOf } from "../lib/tiers";
import type { PaidTier, Tier } from "../lib/tiers";
import { confirmNavigation } from "../lib/unsaved-guard";
import { invalidateCatalogue } from "../lib/upgrade-store";
import { dropWeddingCaches, openWeddingCaches } from "../lib/wedding-caches";
import { deletedWeddingsOf, restoreUntilLabel } from "../lib/wedding-lifecycle";
import { normaliseWeddingRole, surfacesFor } from "../lib/wedding-roles";
import type { WeddingRole } from "../lib/wedding-roles";
import { type DeletedWeddingSummary, raisedTo, type WeddingSummary } from "../lib/wedding-summary";
import { whenNoModalOpen } from "../lib/when-no-modal";
import { TipLayer } from "./ActionTip";
import FinishSetupLink from "./FinishSetupLink";
import { GuestDataBoundBanner } from "./GuestDataBoundNotice";
import HelpWithPage from "./HelpWithPage";
import LeaveWedding from "./LeaveWedding";
import ModuleShell, { warmPanel } from "./ModuleShell";
import ModuleSidebar, { BESIDE_RAIL } from "./ModuleSidebar";
import PanelLoading from "./PanelLoading";
import PortalOutline from "./PortalOutline";
import RemovalDone from "./RemovalDone";
import type { RemovalPlace } from "./RemoveCireData";
import SecurityPanel from "./SecurityPanel";
import { createSetupHost, setupPageOf, warmSetupAt } from "./setup/setup-host";
import { PAGE_MAIN } from "./shell-layout";
import TopBar from "./TopBar";
import { OwnerOnlyNote } from "./WeddingExport";
import WeddingList from "./WeddingList";

const CommandPalette = lazyDialog(() => import("./CommandPalette"), {
  what: "Search",
  isOpen: (props) => props.open,
  close: (props) => props.onOpenChange(false),
});

const RunSheetView = lazyPart(() => import("./RunSheetView"));

const RemoveCireData = lazyPart(() => import("./RemoveCireData"));

const { supportEmail } = LEGAL_ENTITY;

const HelpView = lazyPart(() => import("./HelpView"), { supportEmail });

const HelpDialog = lazyDialog(() => import("./HelpDialog"), {
  what: "The Help form",
  isOpen: (props) => props.open,
  close: (props) => props.onClose(),
  supportEmail,
});

const HELPER_MODULES: readonly Module[] = ["run-sheet"];

const RECHECK_AFTER_MS = 60_000;

const RECHECK_ABANDONED_AFTER_MS = 30_000;

const RESUME_REOPEN_MS = 1_000;

type WeddingsState =
  | { kind: "error"; message: string }
  | { kind: "ready"; weddings: WeddingSummary[] };

const withKnownRole = (wedding: WeddingSummary): WeddingSummary => ({
  ...wedding,
  role: normaliseWeddingRole(wedding.role),
});

function gateFrame(startedAt: number, route: () => DashboardRoute) {
  return function GateFrame(props: ParentProps) {
    const auth = useAuth();
    return (
      <Show
        when={auth.sessionError() === null}
        fallback={
          <main class={PAGE_MAIN}>
            <div class="page-measure">{props.children}</div>
          </main>
        }
      >
        <div class="chrome-scope contents">
          <main class={PAGE_MAIN} aria-busy="true">
            <PortalOutline route={route()} waited={performance.now() - startedAt} />
          </main>
        </div>
      </Show>
    );
  };
}

const WEDDINGS_PATH = "/api/organiser/weddings";

type TakeFirstRead = () => Promise<Response | null> | null;

const hostNameOf = (session: RpSession | null | undefined): string | undefined =>
  session?.displayName || (session?.handle ? `@${session.handle}` : undefined);

function WeddingDashboard(props: {
  weddingId: string;
  wedding: WeddingSummary;
  hostName: string | undefined;
  module: () => Module;
  sub: () => string;
  pageEvent: () => string | undefined;
  onModule: (module: Module, sub?: string) => void;
  onSearch: () => void;
  onSub: (sub: string) => void;
  onPageEvent: (eventId: string) => void;
  onWeddingUpdated: (patch: { displayName: string; slug: string }) => void;
  onWeddingDeleted: (restoreUntil: string) => void;
  onTierRaised: (tier: PaidTier) => void;
  onTierOutdated: () => void;
  onLeft: () => void;
  onOwnRoleChanged: (role: WeddingRole) => void;
  onFinishSetup: () => void;
}) {
  const surfaces = () => surfacesFor(props.wedding.role);

  return (
    <Show
      when={surfaces().canOpenDashboard}
      fallback={
        <RunSheetSeat
          weddingId={props.weddingId}
          wedding={props.wedding}
          onLeft={props.onLeft}
          onModule={(module) => props.onModule(module)}
          askedForExport={props.module() === "settings" && props.sub() === "export"}
        />
      }
    >
      <GuestDataBoundBanner
        bound={props.wedding.guestDataBound}
        callerRole={props.wedding.role}
        onFix={() => props.onModule("events")}
      />
      <FinishSetupLink wedding={props.wedding} onOpen={props.onFinishSetup} />
      <WeddingCacheScope weddingId={props.weddingId} tier={tierOf(props.wedding)}>
        <ModuleShell
          weddingId={props.weddingId}
          weddingName={props.wedding.displayName}
          weddingSlug={props.wedding.slug}
          hostName={props.hostName}
          callerRole={props.wedding.role}
          canManage={surfaces().canManage}
          canEdit={surfaces().canEdit}
          module={props.module()}
          sub={props.sub()}
          onModule={props.onModule}
          onSearch={props.onSearch}
          onSub={props.onSub}
          pageEvent={props.pageEvent()}
          onPageEvent={props.onPageEvent}
          onWeddingUpdated={props.onWeddingUpdated}
          onWeddingDeleted={props.onWeddingDeleted}
          onTierRaised={props.onTierRaised}
          onTierOutdated={props.onTierOutdated}
          onLeftWedding={props.onLeft}
          onOwnRoleChanged={props.onOwnRoleChanged}
          tier={tierOf(props.wedding)}
          entitlements={props.wedding.entitlements ?? []}
          guestCap={props.wedding.guestCap ?? 100}
        />
      </WeddingCacheScope>
    </Show>
  );
}

function WeddingCacheScope(props: ParentProps<{ weddingId: string; tier?: Tier }>) {
  const weddingId = untrack(() => props.weddingId);
  openWeddingCaches(weddingId);
  onCleanup(() => dropWeddingCaches(weddingId));
  createEffect(
    () => props.tier,
    () => {
      invalidateInvite(weddingId);
    },
    { defer: true },
  );
  return <>{props.children}</>;
}

function RunSheetSeat(props: {
  weddingId: string;
  wedding: WeddingSummary;
  onLeft: () => void;
  onModule: (module: Module) => void;
  askedForExport: boolean;
}) {
  const helpPlace = createMemo<HostHelpPlace>(() => ({
    page: helpPageKey("run-sheet", "index"),
    weddingId: props.weddingId,
    weddingName: props.wedding.displayName,
  }));

  return (
    <WeddingCacheScope weddingId={props.weddingId}>
      <div class="@container/shell" data-testid="run-sheet-seat">
        <div class={BESIDE_RAIL}>
          <ModuleSidebar
            active="run-sheet"
            only={HELPER_MODULES}
            weddingId={props.weddingId}
            weddingSlug={props.wedding.slug}
            tier={tierOf(props.wedding)}
            canManage={false}
            onSelect={(module) => {
              if (props.askedForExport) props.onModule(module);
            }}
          />
          <div class="relative col-start-2 flex min-w-0 flex-1 flex-col gap-6">
            <h2 class="sr-only">{moduleDef("run-sheet").label}</h2>
            <Show when={props.askedForExport}>
              <OwnerOnlyNote />
            </Show>
            <LoadingBoundary fallback={<PanelLoading />}>
              <RunSheetView
                weddingId={props.weddingId}
                weddingName={props.wedding.displayName}
                weddingSlug={props.wedding.slug}
                tier={tierOf(props.wedding)}
                callerRole={props.wedding.role}
                canEdit={false}
              />
            </LoadingBoundary>
            <LeaveWedding weddingId={props.weddingId} onLeft={props.onLeft} />
            <HelpPlaceContext value={helpPlace}>
              <HelpWithPage />
            </HelpPlaceContext>
          </div>
        </div>
        <TipLayer />
      </div>
    </WeddingCacheScope>
  );
}

const HelpWaiting = (props: { one: boolean }) => (
  <HelpWait says="Opening Help…">
    <HelpOutline one={props.one} />
  </HelpWait>
);

function initialRoute(): DashboardRoute {
  if (typeof window === "undefined") return LIST_ROUTE;
  return parseRoute(window.location.hash);
}

function Dashboard(props: {
  removalCode: string | undefined;
  onRemoved: () => void;
  takeFirstRead: TakeFirstRead;
  startedAt: number;
}) {
  const auth = useAuth();
  const { authFetch, dropSession, logout, session } = auth;
  const [weddings, writeWeddings] = createSignal<WeddingSummary[] | null>(null);
  const [deletedWeddings, setDeletedWeddings] = createSignal<DeletedWeddingSummary[]>([]);

  let listVersion = 0;
  let recheck: { startedAt: number; done: Promise<void> } | null = null;
  let recheckSeq = 0;
  let lastRecheckedAt = epochMilliseconds();
  let appliedSeq = 0;
  let shownAt = Number.NEGATIVE_INFINITY;
  let shownSeq = 0;
  const setWeddings = ((value: Parameters<Setter<WeddingSummary[] | null>>[0]) => {
    listVersion += 1;
    recheck = null;
    appliedSeq = 0;
    return writeWeddings(value);
  }) as Setter<WeddingSummary[] | null>;

  const holdsUnsentWords = () =>
    support.signedOut() && untrack(() => helpOpen() || view() === "help");

  function recheckWeddings(changedAt?: number, retry = true): Promise<void> {
    if (untrack(weddings) === null || holdsUnsentWords()) return Promise.resolve();
    if (
      recheck &&
      epochMilliseconds() - recheck.startedAt < RECHECK_ABANDONED_AFTER_MS &&
      !(changedAt !== undefined && changedAt > recheck.startedAt)
    ) {
      return recheck.done;
    }
    recheckSeq += 1;
    const seq = recheckSeq;
    const version = listVersion;
    const done = (async () => {
      let answer: WeddingSummary[] | null = null;
      let deletedAnswer: DeletedWeddingSummary[] = [];
      try {
        const res = await authFetch(apiUrl(WEDDINGS_PATH));
        if (res.ok) {
          const body = (await res.json()) as { weddings?: unknown };
          if (Array.isArray(body.weddings)) answer = body.weddings as WeddingSummary[];
          deletedAnswer = deletedWeddingsOf(body);
        }
      } catch (err) {
        if (isAuthExpired(err)) redirectToLogin();
      }
      if (seq !== recheckSeq) return;
      recheck = null;
      lastRecheckedAt = epochMilliseconds();
      if (answer === null) return;
      if (version === listVersion) {
        appliedSeq = seq;
        if (JSON.stringify(deletedAnswer) !== JSON.stringify(untrack(deletedWeddings))) {
          setDeletedWeddings(deletedAnswer);
        }
        const next = answer.map(withKnownRole);
        if (JSON.stringify(next) !== JSON.stringify(untrack(weddings))) writeWeddings(next);
      } else if (retry) {
        await recheckWeddings(undefined, false);
      }
    })();
    recheck = { startedAt: epochMilliseconds(), done };
    return done;
  }

  async function readListOutsideRecheck(
    stillWanted: () => boolean = () => true,
  ): Promise<WeddingSummary[] | null> {
    const since = recheckSeq;
    const version = listVersion;
    const res = await authFetch(apiUrl(WEDDINGS_PATH));
    if (!res.ok) return null;
    const body = (await res.json()) as { weddings: WeddingSummary[] };
    if (!stillWanted() || appliedSeq > since) return untrack(weddings) ?? [];
    if (version !== listVersion) return readListOutsideRecheck(stillWanted);
    const list = body.weddings.map(withKnownRole);
    setWeddings(list);
    setDeletedWeddings(deletedWeddingsOf(body));
    return list;
  }

  function recheckIfDue(): void {
    if (epochMilliseconds() - lastRecheckedAt >= RECHECK_AFTER_MS) void recheckWeddings();
  }

  function reopenedForReturn(): boolean {
    return performance.now() - shownAt <= RESUME_REOPEN_MS;
  }

  async function recheckAfterReturn(): Promise<void> {
    await readsSince(shownSeq);
    if (appliedSeq > shownSeq) return;
    await recheckWeddings(epochMilliseconds());
  }

  async function readsSince(seq: number): Promise<void> {
    const inFlight = recheck;
    if (inFlight === null || recheckSeq <= seq) return;
    const newest = recheckSeq;
    const abandoned = new Promise<void>((resolve) =>
      setTimeout(resolve, inFlight.startedAt + RECHECK_ABANDONED_AFTER_MS - epochMilliseconds()),
    );
    await Promise.race([inFlight.done, abandoned]);
    await readsSince(newest);
  }

  onSettled(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      shownAt = performance.now();
      shownSeq = recheckSeq;
      recheckIfDue();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  });

  onSettled(() => {
    return onEventTimesChanged(() => void recheckWeddings(epochMilliseconds()));
  });

  const watched = watchForbidden(authFetch, (sentAt) => void recheckWeddings(sentAt));
  const watchedAuth: typeof auth = {
    ...auth,
    authFetch: async (input, init) => {
      if (holdsUnsentWords()) throw new Error("Signed out, with a message still on the page");
      return watched(input, init);
    },
  };

  function summaryFor(weddingId: string): () => WeddingSummary {
    let last = untrack(weddings)?.find((w) => w.id === weddingId);
    return () => {
      const found = weddings()?.find((w) => w.id === weddingId);
      if (found) last = found;
      return last!;
    };
  }

  const [route, setRouteSignal] = createSignal<DashboardRoute>(initialRoute());

  const [paletteOpen, setPaletteOpen] = createSignal(false);
  const [paletteSummoned, setPaletteSummoned] = createSignal(false);

  function setPalette(open: boolean) {
    if (open) setPaletteSummoned(true);
    setPaletteOpen(open);
  }

  createCommandShortcut(() => {
    if (!setup.held()) setPalette(!paletteOpen());
  });

  onSettled(() => {
    const warm = () => CommandPalette.warm();
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(warm, { timeout: 4000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 2000);
    return () => clearTimeout(id);
  });

  function setRoute(
    next: DashboardRoute,
    mode: "push" | "replace" = "replace",
    setupDepth?: number,
  ) {
    if (serializeRoute(next) !== serializeRoute(route()) && !confirmNavigation({ next })) return;
    setRouteSignal(next);
    if (typeof window === "undefined") return;
    const hash = serializeRoute(next);
    if (window.location.hash === hash) return;
    const url = `${window.location.pathname}${window.location.search}${hash}`;
    const isPlain = mode === "push" && setupDepth === undefined && !setup.isUp();
    const state = isPlain ? null : stateFor(mode, setupDepth);
    if (mode === "push") history.pushState(state, "", url);
    else history.replaceState(state, "", url);
  }

  function onHashChange() {
    takeRemovalCode();
    setRouteSignal(parseRoute(window.location.hash));
  }
  function onPopState(event: PopStateEvent) {
    noteBrowserSwipe(event);
    setup.arrived(parseRoute(window.location.hash));
    onHashChange();
  }
  onSettled(() => {
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onPopState);
    const canonical = serializeRoute(parseRoute(window.location.hash));
    if (window.location.hash !== canonical) {
      history.replaceState(
        history.state,
        "",
        `${window.location.pathname}${window.location.search}${canonical}`,
      );
    }
  });
  onCleanup(() => {
    if (typeof window === "undefined") return;
    window.removeEventListener("hashchange", onHashChange);
    window.removeEventListener("popstate", onPopState);
  });

  const view = () => route().view;

  createEffect(
    route,
    () => {
      recheckIfDue();
    },
    { defer: true },
  );

  const support = createSupportRequests({
    as: "host",
    apiBase: CIRE_API_URL,
    authFetch: async (input, init) => {
      try {
        return await authFetch(input, init);
      } catch (err) {
        if (isAuthExpired(err)) redirectToLogin();
        throw err;
      }
    },
    profile: untrack(session)?.osnProfileId ?? "",
    onOtherPerson: () => {
      forgetPerson();
      dropSession();
    },
  });
  onSettled(() => support.watch({ now: untrack(view) === "help" }));

  const showsHelp = createMemo<boolean>(
    (shown = false) => view() === "help" && (shown || support.on() === true),
  );
  createEffect(
    () => view() === "help" && !showsHelp() && support.on() === false,
    (closed) => {
      if (closed) setRoute(LIST_ROUTE, "replace");
    },
  );

  const [helpPlace, setHelpPlace] = createSignal<HostHelpPlace | null>(null);
  const [helpOpen, setHelpOpen] = createSignal(false);
  const help = {
    on: support.on,
    ask: (place: HostHelpPlace) => {
      setHelpPlace(place);
      setHelpOpen(true);
    },
    warm: () => HelpDialog.warm(),
  };
  const ticketId = () => {
    const r = route();
    return r.view === "help" ? r.ticketId : undefined;
  };
  const isOneTicket = () => untrack(ticketId) !== undefined;
  const openHelp = () => (support.on() === true ? () => selectView("help") : undefined);

  function selectTicket(id?: string) {
    setRoute(
      {
        view: "help",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
        ticketId: id,
      },
      "push",
    );
  }

  function selectView(next: "weddings" | "security" | "remove-data" | "help") {
    if (next === "weddings") setRoute(LIST_ROUTE, "push");
    else
      setRoute(
        {
          view: next,
          weddingId: null,
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        },
        "push",
      );
  }

  function openWeddingSettings(weddingId: string, place: RemovalPlace) {
    setRoute(
      place === "money"
        ? { view: "weddings", weddingId, module: "registry", sub: "settings" }
        : { view: "weddings", weddingId, module: "settings", sub: place },
      "push",
    );
  }

  function selectWedding(wedding: WeddingSummary) {
    setRoute(overviewRoute(wedding.id, setupPageOf(wedding)), "push");
  }

  function backToList() {
    setRoute(LIST_ROUTE, "push");
  }

  function selectModule(module: Module, sub?: string) {
    const r = route();
    if (r.view !== "weddings" || r.weddingId === null) return;
    const target =
      sub !== undefined && isSubOf(module, sub)
        ? sub
        : module === "seating" && seatingOpensOnFloor()
          ? "floor"
          : module === "vendors"
            ? vendorsOpensOn(tierOf(selected() ?? {}))
            : defaultSub(module);
    setRoute({ view: "weddings", weddingId: r.weddingId, module, sub: target }, "push");
  }

  function selectSub(sub: string) {
    const r = route();
    if (r.view !== "weddings" || r.weddingId === null) return;
    const next: DashboardRoute = {
      view: "weddings",
      weddingId: r.weddingId,
      module: r.module,
      sub,
      pageEvent: isEventPage(r.module, sub) ? r.pageEvent : undefined,
    };
    setRoute(next, "replace");
  }

  function selectPageEvent(pageEvent: string) {
    const r = route();
    if (r.view !== "weddings" || r.weddingId === null || !isEventPage(r.module, r.sub)) return;
    setRoute({ ...r, pageEvent }, "replace");
  }

  const loaded = createMemo<WeddingsState | undefined>(
    async () => {
      try {
        const res = (await props.takeFirstRead()) ?? (await authFetch(apiUrl(WEDDINGS_PATH)));
        if (res.status === 401) {
          redirectToLogin();
          return { kind: "ready", weddings: [] };
        }
        if (!res.ok) return { kind: "error", message: `Could not load weddings (${res.status}).` };
        const body = (await res.json()) as { weddings: WeddingSummary[] };
        const loadedWeddings = body.weddings.map(withKnownRole);
        setWeddings(loadedWeddings);
        setDeletedWeddings(deletedWeddingsOf(body));
        return { kind: "ready", weddings: loadedWeddings };
      } catch (err) {
        if (isAuthExpired(err)) {
          redirectToLogin();
          return { kind: "ready", weddings: [] };
        }
        return { kind: "error", message: "Could not load weddings. Is the API running?" };
      }
    },
    { loadingValue: undefined },
  );

  const loadError = () => {
    const state = loaded();
    return state?.kind === "error" ? state.message : null;
  };
  const listUnread = () => loadError() !== null && weddings() === null;
  async function rereadWeddings() {
    await refresh(loaded);
  }

  const selected = () => {
    const r = route();
    if (r.view !== "weddings" || r.weddingId === null) return null;
    return weddings()?.find((w) => w.id === r.weddingId) ?? null;
  };

  const closeAgentTools = createAgentTools({
    wedding: selected,
    authFetch: watchedAuth.authFetch,
  });

  const [membersChanged, setMembersChanged] = createSignal(0);
  const [tasksChanged, setTasksChanged] = createSignal(0);
  const seatsChanged = (
    wedding: WeddingSummary | null,
    reread: () => Promise<void> = () => recheckWeddings(epochMilliseconds()),
  ) => {
    void reread();
    if (wedding && surfacesFor(wedding.role).canOpenDashboard) invalidateHosts(wedding.id);
    if (wedding && surfacesFor(wedding.role).canListen) markRunSheetStale(wedding.id);
    setMembersChanged((count) => count + 1);
  };
  const checklistChanged = (wedding: WeddingSummary | null) => {
    if (wedding && surfacesFor(wedding.role).canOpenDashboard) markTasksStale(wedding.id);
    if (wedding && surfacesFor(wedding.role).canListen) markRunSheetStale(wedding.id);
    setTasksChanged((count) => count + 1);
  };
  const onWeddingSignal = (event: SignalEvent) => {
    const wedding = untrack(selected);
    switch (event.reason) {
      case "message":
        return signalled(event.signal.kind, wedding);
      case "reconnected":
        seatsChanged(wedding, reopenedForReturn() ? recheckAfterReturn : undefined);
        return checklistChanged(wedding);
      case "dropped":
        return void recheckWeddings(undefined);
      case "stopped":
        return void recheckWeddings(epochMilliseconds());
    }
  };
  const signalled = (kind: SignalKind, wedding: WeddingSummary | null) => {
    switch (kind) {
      case "members-changed":
        return seatsChanged(wedding);
      case "tasks-changed":
        return checklistChanged(wedding);
    }
    const _exhaustive: never = kind;
    return _exhaustive;
  };
  useTopic(
    () => {
      const wedding = selected();
      return wedding && surfacesFor(wedding.role).canListen ? weddingTopicUrl(wedding.id) : null;
    },
    onWeddingSignal,
    { onFallback: reportRealtimeFallback },
  );

  createEffect(
    () => {
      const r = route();
      if (r.view !== "weddings" || r.weddingId === null) return false;
      const list = weddings();
      if (!list) return false;
      return !list.some((w) => w.id === r.weddingId);
    },
    (gone) => {
      if (gone) setRoute(LIST_ROUTE, "replace");
    },
  );

  function handleWeddingUpdated(weddingId: string, patch: { displayName: string; slug: string }) {
    // oxlint-disable-next-line oxc/no-map-spread
    setWeddings((prev) => (prev ?? []).map((w) => (w.id === weddingId ? { ...w, ...patch } : w)));
  }

  function handleWeddingDeleted(weddingId: string, restoreUntil: string) {
    const gone = untrack(weddings)?.find((w) => w.id === weddingId);
    setWeddings((prev) => (prev ?? []).filter((w) => w.id !== weddingId));
    if (gone) {
      setDeletedWeddings((prev) => [
        ...prev.filter((w) => w.id !== weddingId),
        {
          id: gone.id,
          slug: gone.slug,
          displayName: gone.displayName,
          deletedAt: epochMillisecondsToIso(epochMilliseconds()),
          restoreUntil,
        },
      ]);
    }
    setRoute(LIST_ROUTE, "replace");
    toast.success(
      `Wedding deleted. You can restore it from this list until ${restoreUntilLabel(restoreUntil)}.`,
    );
  }

  async function handleWeddingRestored(weddingId: string) {
    try {
      const list = await readListOutsideRecheck();
      if (list === null) return;
      const restored = list.find((w) => w.id === weddingId);
      toast.success("Wedding restored.");
      if (restored) selectWedding(restored);
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
    }
  }

  function handleTierRaised(weddingId: string, tier: PaidTier) {
    toast.success(`Code accepted. This wedding is now on ${TIER_LABEL[tier]}.`);
    setTier(weddingId, tier);
  }

  function setTier(weddingId: string, tier: PaidTier) {
    setWeddings((prev) => {
      const list = prev ?? [];
      const at = list.findIndex((w) => w.id === weddingId);
      return at === -1 ? list : list.with(at, raisedTo(list[at]!, tier));
    });
    invalidateCatalogue(weddingId);
  }

  async function refreshTier(weddingId: string, tier: PaidTier | null) {
    if (tier) setTier(weddingId, tier);
    await rereadTier(weddingId);
  }

  async function rereadTier(weddingId: string) {
    invalidateCatalogue(weddingId);
    try {
      await readListOutsideRecheck();
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
    }
  }

  function handleRestoreExpired(weddingId: string) {
    setDeletedWeddings((prev) => prev.filter((w) => w.id !== weddingId));
  }

  function handleOwnRoleChanged(weddingId: string, role: WeddingRole) {
    setWeddings((prev) => {
      const list = prev ?? [];
      const at = list.findIndex((w) => w.id === weddingId);
      return at === -1 ? list : list.with(at, { ...list[at]!, role });
    });
  }

  function handleLeftWedding(weddingId: string) {
    setWeddings((prev) => (prev ?? []).filter((w) => w.id !== weddingId));
  }

  onSettled(() => {
    if (typeof window === "undefined") return;
    const outcome = readStripeConnectReturn(window.location.search);
    if (!outcome) return;
    history.replaceState(history.state, "", clearStripeConnectParam(new URL(window.location.href)));
    const words = stripeConnectWords(outcome);
    toast[words.tone](words.text);
  });

  const stop = new AbortController();
  onCleanup(() => stop.abort());

  function sayPurchaseOutcome(weddingId: string, purchaseId: string, done: () => void) {
    const { signal } = stop;

    void (async () => {
      const result = await watchPurchase(authFetch, weddingId, purchaseId, signal).catch(
        () => null,
      );
      if (result === null || signal.aborted) return;

      switch (result.outcome) {
        case "paid":
          invalidateCatalogue(weddingId);
          try {
            await readListOutsideRecheck(() => !signal.aborted);
          } catch {}
          if (signal.aborted) return;
          toast.success(
            result.tier
              ? `Upgrade complete — this wedding is on ${TIER_LABEL[result.tier]}.`
              : "Upgrade complete.",
          );
          return done();
        case "failed":
          toast.error("That payment did not go through. Nothing was charged.");
          return done();
        case "refunding": {
          const contact = LEGAL_ENTITY.supportEmail;
          whenNoModalOpen(() => {
            if (signal.aborted) return;
            toast.error(
              <span>
                Your payment could not upgrade this wedding, so we are refunding it in full.
                Questions? Write to us at{" "}
                <a href={`mailto:${contact}`} class={proseLinkClass()}>
                  {contact}
                </a>
                .
              </span>,
              { duration: Number.POSITIVE_INFINITY, dismissible: true },
            );
            done();
          });
          return;
        }
        case "refunded":
          toast.info("That purchase was refunded, so it no longer applies to this wedding.");
          return done();
        case "pending":
          toast.info("Your payment is still being confirmed. This page will show it once it is.");
          return done();
      }
      const _exhaustive: never = result;
      return _exhaustive;
    })();
  }

  const setup = createSetupHost({
    route,
    setRoute,
    weddings,
    setWeddings,
    deleted: deletedWeddings,
    failed: () => loadError() !== null,
    setTier,
    refreshTier,
    sayOutcome: sayPurchaseOutcome,
    recheck: () => void recheckWeddings(epochMilliseconds()),
    onShown: () => setPaletteOpen(false),
  });

  async function signOut() {
    closeAgentTools();
    await signOutToLogin(logout);
  }

  const sectionLabel = () =>
    view() === "security"
      ? "Security"
      : view() === "remove-data"
        ? "Your Cire data"
        : view() === "help"
          ? "Help"
          : route().weddingId !== null && weddings() === null && !loadError()
            ? ""
            : "All weddings";

  let arrivedCode = props.removalCode;
  const takeArrivedCode = () => {
    const code = arrivedCode;
    arrivedCode = undefined;
    return code;
  };

  return (
    <AuthContext value={watchedAuth}>
      <MembersChangedContext value={membersChanged}>
        <TasksChangedContext value={tasksChanged}>
          <HelpContext value={help}>
            <div ref={setup.setChrome} class="chrome-scope contents" inert={setup.held()}>
              <TopBar
                session={session()}
                wedding={selected()}
                weddings={weddings() ?? []}
                sectionLabel={sectionLabel()}
                onWedding={selectWedding}
                onAll={backToList}
                onHelp={openHelp()}
                onHelpNear={HelpView.warm}
                unreadAnswers={support.unread()}
                onSecurity={() => selectView("security")}
                onRemoveData={() => selectView("remove-data")}
                onSignOut={() => void signOut()}
                onOpenPalette={() => setPalette(true)}
              />

              <Show when={paletteSummoned()}>
                <CommandPalette
                  open={paletteOpen()}
                  onOpenChange={setPalette}
                  wedding={selected()}
                  weddings={weddings() ?? []}
                  onModule={selectModule}
                  onWedding={selectWedding}
                  onAll={backToList}
                  onHelp={openHelp()}
                  onHelpNear={HelpView.warm}
                  onSecurity={() => selectView("security")}
                  onSignOut={() => void signOut()}
                />
              </Show>

              <Show when={helpPlace()}>
                {(place) => (
                  <HelpDialog
                    open={helpOpen()}
                    place={place()}
                    send={support.send}
                    onClose={() => setHelpOpen(false)}
                  />
                )}
              </Show>

              <main
                class={`${PAGE_MAIN} outline-none`}
                aria-busy={view() === "weddings" && !loaded() ? "true" : undefined}
              >
                <Show when={view() === "security"}>
                  <div class="page-measure">
                    <SecurityPanel />
                  </div>
                </Show>

                <Show when={view() === "help"}>
                  <div class="page-measure">
                    <Show when={showsHelp()} fallback={<HelpWaiting one={isOneTicket()} />}>
                      <LoadingBoundary fallback={<HelpWaiting one={isOneTicket()} />}>
                        <HelpView
                          support={support}
                          ticketId={ticketId()}
                          onOpen={selectTicket}
                          onBack={() => selectTicket()}
                        />
                      </LoadingBoundary>
                    </Show>
                  </div>
                </Show>

                <Show when={view() === "remove-data"}>
                  <div class="page-measure">
                    <LoadingBoundary fallback={<PanelLoading />}>
                      <RemoveCireData
                        code={takeArrivedCode()}
                        canOpen={(weddingId) => weddings()?.some((w) => w.id === weddingId)}
                        onRetryList={listUnread() ? rereadWeddings : undefined}
                        canOpenMoney={(weddingId) => {
                          const wedding = weddings()?.find((w) => w.id === weddingId);
                          return (
                            wedding !== undefined && !isModuleLocked("registry", tierOf(wedding))
                          );
                        }}
                        onOpen={openWeddingSettings}
                        onCancel={backToList}
                        onDone={props.onRemoved}
                      />
                    </LoadingBoundary>
                  </div>
                </Show>

                <Show when={view() === "weddings"}>
                  <Show
                    when={loaded()}
                    fallback={
                      <PortalOutline
                        route={route()}
                        waited={performance.now() - untrack(() => props.startedAt)}
                      />
                    }
                  >
                    <Show when={loadError()}>
                      {(message) => (
                        <Notice tone="danger" class="page-measure">
                          {message()}
                        </Notice>
                      )}
                    </Show>

                    <Show when={!loadError() && !setup.showsBeneath()}>
                      <PanelLoading says="Opening setup…" />
                    </Show>

                    <Show when={!loadError() && setup.showsBeneath() && weddings()}>
                      {(list) => (
                        <Show
                          when={selected()}
                          fallback={
                            <div class="page-measure">
                              <WeddingList
                                weddings={list()}
                                deleted={deletedWeddings()}
                                onSelect={(w) => selectWedding(w)}
                                onPlan={() => setRoute(NEW_WEDDING_ROUTE, "push")}
                                onRestored={(id) => void handleWeddingRestored(id)}
                                onRestoreExpired={handleRestoreExpired}
                              />
                            </div>
                          }
                        >
                          {(wedding) => (
                            <Show when={wedding().id} keyed>
                              {(weddingId) => {
                                const summary = summaryFor(weddingId);
                                return (
                                  <WeddingDashboard
                                    weddingId={weddingId}
                                    wedding={summary()}
                                    hostName={hostNameOf(session())}
                                    module={() => {
                                      const r = route();
                                      return r.view === "weddings" ? r.module : DEFAULT_MODULE;
                                    }}
                                    sub={() => {
                                      const r = route();
                                      return r.view === "weddings"
                                        ? r.sub
                                        : defaultSub(DEFAULT_MODULE);
                                    }}
                                    pageEvent={() => {
                                      const r = route();
                                      return r.view === "weddings" && r.weddingId !== null
                                        ? r.pageEvent
                                        : undefined;
                                    }}
                                    onModule={selectModule}
                                    onSearch={() => setPalette(true)}
                                    onSub={selectSub}
                                    onPageEvent={selectPageEvent}
                                    onWeddingUpdated={(patch) =>
                                      handleWeddingUpdated(weddingId, patch)
                                    }
                                    onWeddingDeleted={(restoreUntil) =>
                                      handleWeddingDeleted(weddingId, restoreUntil)
                                    }
                                    onTierRaised={(tier) => handleTierRaised(weddingId, tier)}
                                    onTierOutdated={() => void rereadTier(weddingId)}
                                    onLeft={() => handleLeftWedding(weddingId)}
                                    onOwnRoleChanged={(role) =>
                                      handleOwnRoleChanged(weddingId, role)
                                    }
                                    onFinishSetup={() => selectWedding(summary())}
                                  />
                                );
                              }}
                            </Show>
                          )}
                        </Show>
                      )}
                    </Show>
                  </Show>
                </Show>
              </main>
            </div>
            <setup.Frame />
          </HelpContext>
        </TasksChangedContext>
      </MembersChangedContext>
    </AuthContext>
  );
}

function Portal(props: { removalCode: string | undefined; onRemoved: () => void }) {
  const auth = useAuth();
  const startedAt = performance.now();
  const abort = new AbortController();

  const read = async (): Promise<Response | null> => {
    try {
      const res = await auth.authFetch(apiUrl(WEDDINGS_PATH), { signal: abort.signal });
      return res.status >= 500 ? null : res;
    } catch (err) {
      if (isAuthExpired(err)) throw err;
      return null;
    }
  };
  let firstRead: Promise<Response | null> | null = read();
  firstRead.catch(() => {});
  const takeFirstRead: TakeFirstRead = () => {
    const taken = firstRead;
    firstRead = null;
    return taken;
  };

  createEffect(auth.sessionError, (failed) => {
    if (failed === null || firstRead === null) return;
    firstRead = null;
    abort.abort();
  });

  const [route, setRoute] = createSignal(initialRoute());
  onSettled(() => {
    const follow = () => setRoute(initialRoute());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  });
  const opensAt = untrack(route);
  if (opensAt.view === "help") HelpView.warm();
  warmPanel(opensAt.module, opensAt.sub);
  warmSetupAt(opensAt);

  return (
    <RequireAuth frame={gateFrame(startedAt, route)} onSignedOut={redirectToLogin}>
      <Dashboard
        removalCode={props.removalCode}
        onRemoved={props.onRemoved}
        takeFirstRead={takeFirstRead}
        startedAt={startedAt}
      />
    </RequireAuth>
  );
}

/**
 * Single root island for the dashboard page. Astro pages cannot share a
 * SolidJS context across islands, so AuthProvider wraps everything here.
 */
export default function OrganiserApp() {
  onSettled(() => {
    return initTheme();
  });
  onSettled(() => {
    return reloadOnRestore();
  });
  const [removed, setRemoved] = createSignal(false);
  const removalCode = takeRemovalCode();

  return (
    <AuthProvider config={{ apiBase: CIRE_API_URL }} onSignedOutElsewhere={forgetPerson}>
      <Show when={!removed()} fallback={<RemovalDone />}>
        <Portal removalCode={removalCode} onRemoved={() => setRemoved(true)} />
      </Show>
      <Toaster position="bottom-right" topLayer />
    </AuthProvider>
  );
}
