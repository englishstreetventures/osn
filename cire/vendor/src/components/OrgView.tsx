import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { epochMilliseconds } from "@shared/temporal/now";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { billingState } from "../lib/billing-store";
import type { ListingPhotos } from "../lib/listing-photos";
import { needsDays, type OrgAvailability } from "../lib/org-availability";
import type { OrgBilling } from "../lib/org-billing";
import type { OrgSummary } from "../lib/vendor-store";
import HollowWait from "./HollowWait";
import ListingEditor, { ListingFormOutline } from "./ListingEditor";
import { type LazyView, PANE_HEADING, PaneBody, SAMPLE_ORG } from "./PaneParts";

/**
 * The billing view, in its own chunk: most visits open a listing, and the
 * island is `client:only`, so every byte on its first load blocks the first
 * frame. The dashboard starts the fetch as soon as an organisation opens.
 */
export const loadBillingPanel = () => import("./BillingPanel");
const BillingPanel = lazy(loadBillingPanel);

/** The calendar view, in its own chunk for the same reason. */
export const loadAvailabilityPanel = () => import("./AvailabilityPanel");
const AvailabilityPanel = lazy(loadAvailabilityPanel);

/** The organisation's three views. */
export type OrgPane = "listing" | "availability" | "billing";

const PANES: ReadonlyArray<{ value: OrgPane; label: string }> = [
  { value: "listing", label: "Listing" },
  { value: "availability", label: "Availability" },
  { value: "billing", label: "Billing" },
];

function OrgNav(props: {
  name: string;
  pane: OrgPane;
  onPane: (next: OrgPane) => void;
  onBack: () => void;
}) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-3">
      <Button variant="quiet" size="sm" onClick={() => props.onBack()}>
        ← All organisations
      </Button>
      <SegmentedTabs
        items={PANES}
        value={props.pane}
        onChange={props.onPane}
        label={props.name}
        semantics="current"
        scroll
        class="flex"
      />
    </div>
  );
}

function PaneWait(props: { name: string; says: string; view: LazyView }) {
  return (
    <Card>
      <h2 class={`${PANE_HEADING} max-[20rem]:wrap-anywhere`}>{props.name}</h2>
      <HollowWait says={props.says}>
        <PaneBody view={props.view} />
      </HollowWait>
    </Card>
  );
}

/**
 * An organisation on its way, before its name is known: the view the address
 * names, drawn hollow. Drawn afresh when the address names another view, since
 * an outline marks its words once.
 */
export function OrgOutline(props: { pane: OrgPane }) {
  return (
    <Show when={props.pane} keyed>
      {(pane: OrgPane) => (
        <div class="flex flex-col gap-4">
          <OrgNav name={SAMPLE_ORG.name} pane={pane} onPane={() => {}} onBack={() => {}} />
          <Card>
            <h2 class={PANE_HEADING}>{SAMPLE_ORG.name}</h2>
            {pane === "listing" ? <ListingFormOutline /> : <PaneBody view={pane} />}
          </Card>
        </div>
      )}
    </Show>
  );
}

function BillingBanner(props: { billing: OrgBilling; onOpen: () => void }) {
  const kind = createMemo(() => {
    const read = props.billing.read();
    return read ? billingState(read, epochMilliseconds()).kind : null;
  });
  return (
    <Switch>
      <Match when={kind() === "past_due"}>
        <Notice
          tone="warn"
          size="sm"
          action={<NoticeAction onClick={props.onOpen}>Open billing</NoticeAction>}
        >
          Your last Vendor Pro payment didn't go through.
        </Notice>
      </Match>
      <Match when={kind() === "needs_portal"}>
        <Notice
          tone="danger"
          size="sm"
          action={<NoticeAction onClick={props.onOpen}>Open billing</NoticeAction>}
        >
          Vendor Pro is off until billing is sorted out.
        </Notice>
      </Match>
    </Switch>
  );
}

/**
 * One organisation: the way back to the list, the glass strip that picks its
 * listing, its availability or its billing (host `DESIGN.md` §7, A tab strip
 * inside a view), and the view it picks. `current`, as the top bar's strip is:
 * each choice moves the address (`#/orgs/<id>`, `#/orgs/<id>/availability` or
 * `#/orgs/<id>/billing`) and Back undoes it.
 *
 * The listing editor and the calendar stay mounted, hidden, while another view
 * shows, so a switch never drops an unsaved edit, the picked status or the
 * month; each mounts the first time its view shows. A saved listing reads the
 * calendar again unless it was live already: a first save makes one, and any
 * save takes a draft live. So does a listing that has gone, and its calendar
 * with it.
 * After the first switch each view fades up as it shows (`panel-in`),
 * as a swap in the dashboard's frame does, while the frame animates to its
 * height; the view the organisation opens on does not fade twice.
 */
export default function OrgView(props: {
  org: OrgSummary;
  pane: OrgPane;
  billing: OrgBilling;
  availability: OrgAvailability;
  /** Each organisation's photos, kept for the visit (`ListingEditor`). */
  photosKept?: Map<string, ListingPhotos>;
  onPane: (next: OrgPane) => void;
  onBack: () => void;
}) {
  const [listingSeen, setListingSeen] = createSignal(untrack(() => props.pane === "listing"));
  const [calendarSeen, setCalendarSeen] = createSignal(
    untrack(() => props.pane === "availability"),
  );
  const [swapped, setSwapped] = createSignal(false);
  createEffect(
    () => props.pane,
    (pane) => {
      if (pane === "listing") setListingSeen(true);
      if (pane === "availability") setCalendarSeen(true);
      setSwapped(true);
    },
    { defer: true },
  );
  const arrive = () => (swapped() ? "panel-in" : "");

  return (
    <div class="flex flex-col gap-4">
      <OrgNav name={props.org.name} pane={props.pane} onPane={props.onPane} onBack={props.onBack} />

      <Show when={listingSeen()}>
        <div class={`flex flex-col gap-4 ${arrive()}`} hidden={props.pane !== "listing"}>
          <BillingBanner billing={props.billing} onOpen={() => props.onPane("billing")} />
          <Show when={needsDays(props.availability.read())}>
            <Notice
              tone="info"
              size="sm"
              action={
                <NoticeAction onClick={() => props.onPane("availability")}>
                  Mark your days
                </NoticeAction>
              }
            >
              Couples can't see which days you're free yet.
            </Notice>
          </Show>
          <ListingEditor
            orgId={props.org.id}
            orgName={props.org.name}
            orgHandle={props.org.handle}
            onSaved={() => {
              if (props.availability.read()?.listed !== "live") props.availability.refresh();
            }}
            onGone={() => props.availability.refresh()}
            photosKept={props.photosKept}
          />
        </div>
      </Show>

      <Show when={calendarSeen()}>
        <div class={arrive()} hidden={props.pane !== "availability"}>
          <Loading
            fallback={
              <PaneWait name={props.org.name} says="Loading calendar…" view="availability" />
            }
          >
            <AvailabilityPanel
              orgName={props.org.name}
              availability={props.availability}
              onListing={() => props.onPane("listing")}
            />
          </Loading>
        </div>
      </Show>

      <Show when={props.pane === "billing"}>
        <div class={arrive()}>
          <Loading
            fallback={<PaneWait name={props.org.name} says="Loading billing…" view="billing" />}
          >
            <BillingPanel orgId={props.org.id} orgName={props.org.name} billing={props.billing} />
          </Loading>
        </div>
      </Show>
    </div>
  );
}
