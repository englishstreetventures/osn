import { toast } from "@shared/toast";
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
} from "../../lib/dashboard-route";
import { readNamePrefill } from "../../lib/name-prefill";
import { createSharedSignal } from "../../lib/shared-signal";
import type { PaidTier } from "../../lib/tiers";
import {
  clearUpgradeParams,
  forgetSetupCheckout,
  readUpgradeReturn,
  setupCheckout,
  type UpgradeReturn,
} from "../../lib/upgrade-return";
import {
  type DeletedWeddingSummary,
  MAX_DISPLAY_NAME,
  type WeddingSummary,
} from "../../lib/wedding-summary";
import { loadSetup } from "./load-setup";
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
  raiseTier: (weddingId: string, tier: PaidTier | null) => Promise<void>;
  /** Says in a toast how a payment ended, once Stripe has. */
  sayOutcome: (weddingId: string, purchaseId: string) => void;
}

/** The page of setup this wedding opens at, or undefined for its dashboard:
 *  only an owner sets a wedding up, and only until it is finished. */
export const setupPageOf = (wedding: WeddingSummary): SetupPage | undefined =>
  wedding.role === "owner" ? wedding.setup?.step : undefined;

function SetupNotLoaded(props: { onShown: () => void }) {
  onSettled(() => {
    props.onShown();
  });
  return null;
}

/**
 * The part of setup the portal's first load holds: which address opens it, the
 * return from Stripe, and what is drawn beneath. Setup itself is a chunk of its
 * own, mounted when the address opens it and there until it closes itself.
 *
 * `held` is true while its frame is up: what is beneath is inert, and ⌘K does
 * nothing. `showsBeneath` is whether the page beneath is drawn: always but while
 * setup is on its way in, or open over a wedding before its last page.
 * `setChrome` takes the element that holds all setup covers.
 */
export function createSetupHost(host: SetupHost) {
  const [mounted, setMounted] = createSharedSignal(0);
  const [held, setHeld] = createSharedSignal(false);
  const [beneath, setBeneath] = createSharedSignal(false);
  let mounts = 0;
  let landed = false;
  let receipt: UpgradeReturn | null = null;
  let said = false;
  let chrome: HTMLElement | undefined;

  const asked = () => {
    const at = host.route();
    return at.view === "weddings" ? at.setup : undefined;
  };

  function dropReceiptParams(): void {
    history.replaceState(history.state, "", clearUpgradeParams(new URL(window.location.href)));
  }

  function endReceipt(): void {
    const ended = receipt;
    if (!ended) return;
    receipt = null;
    dropReceiptParams();
    if (!said && ended.purchaseId !== null) host.sayOutcome(ended.weddingId, ended.purchaseId);
  }

  function follow(): void {
    const page = asked();
    const { weddingId } = host.route();
    const list = host.weddings();
    if (mounted() > 0) return;
    if (page === undefined || list === null) {
      if (list !== null || host.failed()) endReceipt();
      return;
    }
    const wedding = list.find((one) => one.id === weddingId);
    if (weddingId !== null && !wedding) return;
    if (wedding && setupPageOf(wedding) === undefined) {
      host.setRoute(overviewRoute(wedding.id), "replace");
      endReceipt();
      return;
    }
    if (receipt && receipt.weddingId !== weddingId) endReceipt();
    mounts += 1;
    setBeneath(false);
    setMounted(mounts);
  }

  function land(): void {
    const list = host.weddings();
    if (landed || list === null) return;
    landed = true;
    const at = host.route();
    if (at.view !== "weddings" || at.weddingId !== null || at.setup) return;
    const named = readNamePrefill(window.location.search, MAX_DISPLAY_NAME) !== null;
    if (named || (list.length === 0 && host.deleted().length === 0)) {
      host.setRoute(NEW_WEDDING_ROUTE, "replace");
    }
  }

  onSettled(() => {
    const read = readUpgradeReturn(window.location.search, setupCheckout());
    forgetSetupCheckout();
    if (!read) return;
    if (read.module !== "setup") {
      dropReceiptParams();
      if (read.purchaseId !== null) host.sayOutcome(read.weddingId, read.purchaseId);
      return;
    }
    receipt = read;
    const url = new URL(window.location.href);
    url.searchParams.set("m", "setup");
    history.replaceState(null, "", url);
    host.setRoute(overviewRoute(read.weddingId, "plan"), "replace");
  });

  createEffect(
    () => [host.route(), host.weddings(), host.failed()],
    () => {
      untrack(land);
      untrack(follow);
    },
  );

  function closed(elsewhere: boolean): void {
    setMounted(0);
    endReceipt();
    if (elsewhere) follow();
  }

  const patch = (weddingId: string, answer: Partial<WeddingSummary>) =>
    host.setWeddings((list) =>
      // oxlint-disable-next-line oxc/no-map-spread
      (list ?? []).map((one) => (one.id === weddingId ? { ...one, ...answer } : one)),
    );

  function focusBeneath(): void {
    if (host.route().weddingId !== null) window.scrollTo(0, 0);
    chrome?.querySelector<HTMLElement>('main h2[tabindex="-1"], main [data-plan-wedding]')?.focus();
  }

  return {
    held,
    showsBeneath: () =>
      asked() === undefined || beneath() || (held() && host.route().weddingId === null),
    setChrome: (el: HTMLElement) => {
      chrome = el;
    },
    Frame: () => (
      <Show when={mounted()} keyed>
        {(_mount) => (
          <Errored
            fallback={() => (
              <SetupNotLoaded
                onShown={() => {
                  setHeld(false);
                  setMounted(0);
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
                weddingId={host.route().weddingId}
                weddings={host.weddings() ?? []}
                receipt={receipt}
                go={({ weddingId, page }, mode, depth) => {
                  const list = page ? NEW_WEDDING_ROUTE : LIST_ROUTE;
                  host.setRoute(
                    weddingId === null ? list : overviewRoute(weddingId, page),
                    mode,
                    depth,
                  );
                }}
                hold={setHeld}
                mountBeneath={() => setBeneath(true)}
                focusBeneath={focusBeneath}
                add={(made) =>
                  host.setWeddings((list) => [
                    ...(list ?? []).filter((one) => one.id !== made.id),
                    made,
                  ])
                }
                patch={patch}
                raiseTier={host.raiseTier}
                onSaid={(over) => {
                  said = true;
                  if (over) dropReceiptParams();
                }}
                onClosed={closed}
              />
            </LoadingBoundary>
          </Errored>
        )}
      </Show>
    ),
  };
}
