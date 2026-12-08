import Button from "@cire/ui/button";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Match,
  on,
  Show,
  Suspense,
  Switch,
} from "solid-js";

import { billingState } from "../lib/billing-store";
import type { OrgBilling } from "../lib/org-billing";
import type { OrgSummary } from "../lib/vendor-store";
import ListingEditor from "./ListingEditor";

/**
 * The billing view, in its own chunk: most visits open a listing, and the
 * island is `client:only`, so every byte on its first load blocks the first
 * frame. The dashboard starts the fetch as soon as an organisation opens.
 */
export const loadBillingPanel = () => import("./BillingPanel");
const BillingPanel = lazy(loadBillingPanel);

/** The organisation's two views. */
export type OrgPane = "listing" | "billing";

const PANES: ReadonlyArray<{ value: OrgPane; label: string }> = [
  { value: "listing", label: "Listing" },
  { value: "billing", label: "Billing" },
];

/**
 * Where a payment problem shows on the listing view, from the org view's one
 * billing read. A read that failed — the routes not mounted, billing down, a
 * limit reached — shows nothing here; only the billing view says so.
 */
function BillingBanner(props: { billing: OrgBilling; onOpen: () => void }) {
  const kind = createMemo(() => {
    const read = props.billing.read();
    return read ? billingState(read, new Date()).kind : null;
  });
  return (
    <Switch>
      <Match when={kind() === "past_due"}>
        <Notice tone="warn" size="sm">
          Your last Vendor Pro payment didn't go through.{" "}
          <NoticeAction onClick={props.onOpen}>Open billing</NoticeAction>
        </Notice>
      </Match>
      <Match when={kind() === "needs_portal"}>
        <Notice tone="danger" size="sm">
          Vendor Pro is off until billing is sorted out.{" "}
          <NoticeAction onClick={props.onOpen}>Open billing</NoticeAction>
        </Notice>
      </Match>
    </Switch>
  );
}

/**
 * One organisation: the way back to the list, the glass strip that picks its
 * listing or its billing (host `DESIGN.md` §7, A tab strip inside a view), and
 * the view it picks. `current`, as the top bar's strip is: each choice moves
 * the address (`#/orgs/<id>` or `#/orgs/<id>/billing`) and Back undoes it.
 *
 * The listing editor stays mounted, hidden, while billing shows, so a switch
 * never drops an unsaved edit; it mounts the first time the listing view
 * shows. After the first switch each view fades up as it shows (`panel-in`),
 * as a swap in the dashboard's frame does, while the frame animates to its
 * height; the view the organisation opens on does not fade twice.
 */
export default function OrgView(props: {
  org: OrgSummary;
  pane: OrgPane;
  billing: OrgBilling;
  onPane: (next: OrgPane) => void;
  onBack: () => void;
}) {
  const [listingSeen, setListingSeen] = createSignal(props.pane === "listing");
  const [swapped, setSwapped] = createSignal(false);
  createEffect(
    on(
      () => props.pane,
      (pane) => {
        if (pane === "listing") setListingSeen(true);
        setSwapped(true);
      },
      { defer: true },
    ),
  );
  const arrive = () => (swapped() ? "panel-in" : "");

  return (
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <Button variant="quiet" size="sm" onClick={() => props.onBack()}>
          ← All organisations
        </Button>
        <SegmentedTabs
          items={PANES}
          value={props.pane}
          onChange={props.onPane}
          label={props.org.name}
          semantics="current"
          class="shrink-0"
        />
      </div>

      <Show when={listingSeen()}>
        <div class={`flex flex-col gap-4 ${arrive()}`} hidden={props.pane !== "listing"}>
          <BillingBanner billing={props.billing} onOpen={() => props.onPane("billing")} />
          <ListingEditor orgId={props.org.id} orgName={props.org.name} />
        </div>
      </Show>

      <Show when={props.pane === "billing"}>
        <div class={arrive()}>
          {/* Its own boundary, with no fallback, so only the billing view waits
              on its chunk. */}
          <Suspense>
            <BillingPanel orgId={props.org.id} orgName={props.org.name} billing={props.billing} />
          </Suspense>
        </div>
      </Show>
    </div>
  );
}
