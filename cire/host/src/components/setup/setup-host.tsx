import { toast } from "@shared/toast";
import { Portal } from "@solidjs/web";
import {
  createEffect,
  Errored,
  lazy,
  Loading as LoadingBoundary,
  onSettled,
  type Setter,
  Show,
  untrack,
} from "solid-js";

import {
  type DashboardRoute,
  LIST_ROUTE,
  NEW_WEDDING_ROUTE,
  overviewRoute,
  serializeRoute,
} from "../../lib/dashboard-route";
import {
  dropReturn,
  forgetSetupBelow,
  heldReturn,
  holdReturn,
  openedOverSetup,
  setupBelow,
  setupDepth,
  stateFor,
} from "../../lib/entry-state";
import { readNamePrefill } from "../../lib/name-prefill";
import { createSharedSignal } from "../../lib/shared-signal";
import type { PaidTier } from "../../lib/tiers";
import {
  forgetSetupCheckout,
  keyOf,
  readUpgradeReturn,
  rememberSaid,
  setupCheckout,
  type UpgradeReturn,
  wasSaid,
} from "../../lib/upgrade-return";
import {
  type DeletedWeddingSummary,
  MAX_DISPLAY_NAME,
  type WeddingSummary,
} from "../../lib/wedding-summary";
import { loadSetup, warmSetup } from "./load-setup";
import type { SetupPage } from "./setup-pages";

const Setup = lazy(loadSetup);

/** What setup works with on the dashboard. */
interface SetupHost {
  route: () => DashboardRoute;
  /** `depth` is kept with the history entry, as `setupDepth`. */
  setRoute: (next: DashboardRoute, mode: "push" | "replace", depth?: number) => void;
  weddings: () => WeddingSummary[] | null;
  setWeddings: Setter<WeddingSummary[] | null>;
  deleted: () => readonly DeletedWeddingSummary[];
  /** Whether the list of weddings could not be read. */
  failed: () => boolean;
  setTier: (weddingId: string, tier: PaidTier) => void;
  refreshTier: (weddingId: string, tier: PaidTier | null) => Promise<void>;
  /** Says in a toast how a payment ended, once Stripe has, then calls `done`. */
  sayOutcome: (weddingId: string, purchaseId: string, done: () => void) => void;
  /** Reads the list of weddings again. */
  recheck: () => void;
  /** Setup's frame is up. */
  onShown: () => void;
}

interface Opening {
  weddingId: string | null;
  receipt: UpgradeReturn | null;
}

/** The page of setup this wedding opens at, or undefined for its dashboard:
 *  only an owner sets a wedding up, and only until it is finished. */
export const setupPageOf = (wedding: WeddingSummary): SetupPage | undefined =>
  wedding.role === "owner" ? wedding.setup?.step : undefined;

const isNamed = (at: DashboardRoute): boolean =>
  at.view === "weddings" &&
  at.weddingId === null &&
  readNamePrefill(window.location.search, MAX_DISPLAY_NAME) !== null;

/** Starts reading setup's code before the list of weddings is there, where the
 *  address asks for setup, or the return from Stripe or the names in it do. */
export function warmSetupAt(at: DashboardRoute): void {
  const asks = at.view === "weddings" && at.setup !== undefined;
  const found = readUpgradeReturn(window.location.search, setupCheckout());
  if (asks || found?.module === "setup" || isNamed(at)) warmSetup();
}

/** Starts it where one of these weddings would open setup, as they are listed. */
export function warmSetupIn(weddings: readonly WeddingSummary[]): void {
  if (weddings.some((one) => setupPageOf(one) !== undefined)) warmSetup();
}

function SetupNotLoaded(props: { onShown: () => void }) {
  onSettled(() => {
    props.onShown();
  });
  return null;
}

/**
 * The part of setup the portal's first load holds: which address opens it, the
 * return from Stripe, and what is drawn beneath. Setup itself is a chunk of its
 * own, mounted afresh for each wedding the address opens it at, and there until
 * it closes itself.
 *
 * A return is held by the history entry it came back on (`lib/entry-state.ts`)
 * until how it ended is said, by setup when it is open at that wedding and by a
 * toast otherwise. Each is said once in a tab. `arrived` is for an entry
 * the browser has just come to, before its address is read.
 *
 * `held` is true until its frame hides: what is beneath is inert, and ⌘K does
 * nothing. The last wave runs on after that, and setup is there, and `isUp`, until
 * it ends.
 * `showsBeneath` is whether the page beneath is drawn: always but while setup is
 * on its way in, or open over a wedding before its last page.
 * `setChrome` takes the element that holds all setup covers. The frame is drawn
 * in `<body>`, as the phone's tab bar is: what is fixed inside the page's own
 * container is pinned to that box, and not to the window, in some browsers.
 */
export function createSetupHost(host: SetupHost) {
  const [opening, setOpening] = createSharedSignal<Opening | null>(null);
  const [held, setHeld] = createSharedSignal(false);
  const [beneath, setBeneath] = createSharedSignal(false);
  const taken = new Set<string>();
  const said = new Set<string>();
  let landed = false;
  let isUp = false;
  let receipt: UpgradeReturn | null = null;
  let setupSaidIt = false;
  let leaving: { weddingId: string; opened: string[] } | null = null;
  let chrome: HTMLElement | undefined;

  const asked = () => {
    const at = host.route();
    return at.view === "weddings" ? at.setup : undefined;
  };

  function finish(found: UpgradeReturn): void {
    said.add(keyOf(found));
    rememberSaid(found);
    const here = heldReturn();
    if (here && keyOf(here) === keyOf(found)) dropReturn();
  }

  function say(found: UpgradeReturn): void {
    if (found.purchaseId === null) finish(found);
    else host.sayOutcome(found.weddingId, found.purchaseId, () => finish(found));
  }

  function take(found: UpgradeReturn, at: DashboardRoute): void {
    const key = keyOf(found);
    if (said.has(key) || wasSaid(found)) {
      dropReturn();
      return;
    }
    if (taken.has(key)) return;
    taken.add(key);
    const opensSetup = at.view === "weddings" && at.setup !== undefined;
    if (opensSetup && at.weddingId === found.weddingId && !isUp && !receipt) receipt = found;
    else say(found);
  }

  function endReceipt(): void {
    const ended = receipt;
    if (!ended) return;
    receipt = null;
    if (setupSaidIt) finish(ended);
    else say(ended);
  }

  function follow(): void {
    const page = asked();
    const { weddingId } = host.route();
    const list = host.weddings();
    const open = opening();
    if (open) {
      if (isUp || (page !== undefined && open.weddingId === weddingId)) return;
      setOpening(null);
    }
    if (page === undefined || list === null) {
      if (list !== null || host.failed()) endReceipt();
      return;
    }
    const wedding = list.find((one) => one.id === weddingId);
    if (weddingId !== null && !wedding) return;
    if (wedding && setupPageOf(wedding) === undefined) {
      const depth = leaving === null ? setupDepth() : 0;
      if (depth > 0) exit(wedding.id, depth);
      else host.setRoute(overviewRoute(wedding.id), "replace");
      endReceipt();
      return;
    }
    if (receipt && receipt.weddingId !== weddingId) endReceipt();
    setupSaidIt = false;
    setBeneath(false);
    setOpening({ weddingId, receipt });
  }

  function exit(weddingId: string, depth: number): void {
    const at = host.route();
    const isElsewhere = asked() === undefined || setupBelow() > 0;
    const opened = isElsewhere ? [...openedOverSetup(), serializeRoute(at)] : [];
    const over = opened.length > 0 ? setupBelow() : depth;
    if (opened.length === 0) host.setRoute(overviewRoute(weddingId), "replace");
    if (over === 0) return;
    leaving = { weddingId, opened };
    history.go(-over);
  }

  function arrived(at: DashboardRoute): void {
    const left = leaving;
    leaving = null;
    if (!isUp) forgetSetupBelow();
    const found = heldReturn();
    if (found) take(found, at);
    if (left === null || at.view !== "weddings" || at.setup === undefined) return;
    if (at.weddingId !== left.weddingId) return;
    const overview = overviewRoute(left.weddingId);
    if (left.opened.length === 0) return host.setRoute(overview, "replace");
    history.replaceState(stateFor("replace"), "", serializeRoute(overview));
    for (const address of left.opened) history.pushState(null, "", address);
  }

  function land(): void {
    const list = host.weddings();
    if (landed || list === null) return;
    landed = true;
    const at = host.route();
    if (at.view !== "weddings" || at.weddingId !== null || at.setup) return;
    if (isNamed(at) || (list.length === 0 && host.deleted().length === 0)) {
      host.setRoute(NEW_WEDDING_ROUTE, "replace");
    }
  }

  onSettled(() => {
    forgetSetupBelow();
    const read = readUpgradeReturn(window.location.search, setupCheckout());
    forgetSetupCheckout();
    if (read) holdReturn(read);
    const found = read ?? heldReturn();
    if (!found) return;
    const plan = overviewRoute(found.weddingId, "plan");
    const opensSetup = read?.module === "setup";
    if (opensSetup) host.setRoute(plan, "replace");
    take(found, opensSetup ? plan : host.route());
  });

  createEffect(
    () => [host.route(), host.weddings(), host.failed()],
    () => {
      untrack(land);
      untrack(follow);
    },
  );

  function closed(elsewhere: boolean): void {
    isUp = false;
    setOpening(null);
    endReceipt();
    if (elsewhere) follow();
  }

  const patch = (weddingId: string, answer: Partial<WeddingSummary>) =>
    host.setWeddings((list) =>
      // oxlint-disable-next-line oxc/no-map-spread
      (list ?? []).map((one) => (one.id === weddingId ? { ...one, ...answer } : one)),
    );

  const mainBeneath = () => chrome?.querySelector<HTMLElement>("main");
  const firstIn = (main: HTMLElement | null | undefined) =>
    main?.querySelector<HTMLElement>('h2[tabindex="-1"], [data-plan-wedding]');

  function focusBeneath(): void {
    if (host.route().weddingId !== null) window.scrollTo(0, 0);
    const main = mainBeneath();
    const first = firstIn(main);
    if (!first) main?.setAttribute("tabindex", "-1");
    (first ?? main)?.focus();
  }

  return {
    held,
    showsBeneath: () =>
      asked() === undefined || beneath() || (held() && host.route().weddingId === null),
    arrived,
    isUp: () => isUp,
    setChrome: (el: HTMLElement) => {
      chrome = el;
    },
    Frame: () => (
      <Show when={opening()} keyed>
        {(open) => (
          <Portal>
            <Errored
              fallback={() => (
                <SetupNotLoaded
                  onShown={() => {
                    setHeld(false);
                    isUp = false;
                    setOpening(null);
                    const { weddingId } = host.route();
                    host.setRoute(
                      weddingId === null ? LIST_ROUTE : overviewRoute(weddingId),
                      "replace",
                    );
                    endReceipt();
                    toast.error("Setup did not open. Reload the page to try again.");
                  }}
                />
              )}
            >
              <LoadingBoundary>
                <Setup
                  asked={asked()}
                  openedFor={open.weddingId}
                  weddingId={host.route().weddingId}
                  weddings={host.weddings() ?? []}
                  receipt={open.receipt}
                  go={({ weddingId, page }, mode, depth) => {
                    const list = page ? NEW_WEDDING_ROUTE : LIST_ROUTE;
                    host.setRoute(
                      weddingId === null ? list : overviewRoute(weddingId, page),
                      mode,
                      depth,
                    );
                  }}
                  exit={exit}
                  hold={(up) => {
                    setHeld(up);
                    isUp ||= up;
                    if (up) host.onShown();
                  }}
                  mountBeneath={() => setBeneath(true)}
                  isBeneathReady={() => {
                    const main = mainBeneath();
                    return !!firstIn(main) && !main!.querySelector('[aria-busy="true"]');
                  }}
                  focusBeneath={focusBeneath}
                  add={(made) =>
                    host.setWeddings((list) => [
                      ...(list ?? []).filter((one) => one.id !== made.id),
                      made,
                    ])
                  }
                  patch={patch}
                  setTier={host.setTier}
                  refreshTier={host.refreshTier}
                  recheck={host.recheck}
                  onSaid={(over) => {
                    setupSaidIt = true;
                    if (over && open.receipt) finish(open.receipt);
                  }}
                  onClosed={closed}
                />
              </LoadingBoundary>
            </Errored>
          </Portal>
        )}
      </Show>
    ),
  };
}
