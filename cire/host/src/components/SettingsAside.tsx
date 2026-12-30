import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { redirectToLogin } from "../lib/api";
import { fetchSeats } from "../lib/fetch-seats";
import { hintClass } from "../lib/form-field";
import {
  ensureHostsLoaded,
  hostsAccessor,
  type HostSeat,
  seatName,
  sharedNames,
  tellingHandle,
} from "../lib/hosts-store";
import { followInApp, type InAppLink } from "../lib/link-click";
import { useMembersChanged } from "../lib/members-changed";
import type { PlanUse } from "../lib/plan-use";
import type { PaidTier, Tier } from "../lib/tiers";
import { needsSignIn } from "../lib/wedding-read";
import { ROLE_COPY } from "../lib/wedding-roles";
import type { CodeStyle } from "../lib/wedding-summary";
import { sideHeadingClass, sideLinkClass } from "./Bench";
import DeleteWeddingDialog from "./DeleteWeddingDialog";
import HollowWait from "./HollowWait";
import HouseholdCodes from "./HouseholdCodes";
import LockedModuleDownloads from "./LockedModuleDownloads";
import WeddingPlan from "./WeddingPlan";

const NAMES_SHOWN = 6;

const SAMPLE: readonly HostSeat[] = [
  { hostId: "1", osnProfileId: "1", displayName: "Amelia Reed", role: "owner" },
  { hostId: "2", osnProfileId: "2", displayName: "James Osei", role: "editor" },
];

const lastDay = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

function WhatGuestsSee(props: { name: string; slug: string; replyBy: string; currency: string }) {
  const headingId = createUniqueId();
  return (
    <section
      aria-labelledby={headingId}
      class={`${cardClass({ tone: "accent" })} @min-[42rem]/side:col-span-2`}
    >
      <h3 id={headingId} class={sideHeadingClass}>
        What your guests see
      </h3>
      <div class="flex flex-col gap-1">
        <p
          dir="auto"
          class="font-display text-text text-ui-2xl leading-ui-tight @max-[22rem]/side:text-ui-xl text-left font-light wrap-anywhere"
        >
          {props.name.trim() || "Your names"}
        </p>
        <p class="font-ui-mono text-text-muted text-ui-sm wrap-anywhere">/{props.slug}</p>
      </div>
      <p class="font-body text-text text-ui-base">
        {props.replyBy
          ? `RSVP by ${lastDay.format(isoToEpochMilliseconds(`${props.replyBy}T00:00:00Z`))}`
          : "Replies stay open until the day"}
      </p>
      <p class={hintClass}>
        They also see {props.currency} on the registry. The rest is for you and your co-hosts.
      </p>
    </section>
  );
}

function WeddingPeople(props: { weddingId: string; coHosts?: InAppLink; canManage: boolean }) {
  const { authFetch } = useAuth();
  const headingId = createUniqueId();
  const seats = hostsAccessor(props.weddingId);
  const [failed, setFailed] = createSignal(false);
  const read = () => {
    setFailed(false);
    untrack(() =>
      ensureHostsLoaded(props.weddingId, () => fetchSeats(authFetch, props.weddingId)),
    ).catch((err: unknown) => {
      if (needsSignIn(err)) return redirectToLogin();
      setFailed(true);
    });
  };
  onSettled(read);
  createEffect(useMembersChanged(), read, { defer: true });

  const shared = createMemo(() => sharedNames(seats() ?? []));
  const handleOf = (seat: HostSeat) =>
    shared().has(seat.hostId) ? tellingHandle(seat, shared()) : null;
  const shown = createMemo(() =>
    (seats() ?? [])
      .toSorted((a, b) => Number(b.role === "owner") - Number(a.role === "owner"))
      .slice(0, NAMES_SHOWN),
  );
  const rest = () => Math.max(0, (seats()?.length ?? 0) - NAMES_SHOWN);

  const names = (people: () => readonly HostSeat[]) => (
    <ul class="font-body text-ui-base flex flex-col">
      <For each={people()}>
        {(seat) => (
          <li class="border-border/60 flex items-baseline justify-between gap-3 border-t py-1.5 first:border-t-0 first:pt-0">
            <span dir="auto" class="text-text min-w-0 text-left wrap-anywhere">
              {seatName(seat)}
              <Show when={handleOf(seat)}>
                {(handle) => (
                  <>
                    {" "}
                    <bdi class="text-text-muted text-ui-sm">{handle()}</bdi>
                  </>
                )}
              </Show>
            </span>
            <span class="text-text-muted text-ui-sm shrink-0">{ROLE_COPY[seat.role].label}</span>
          </li>
        )}
      </For>
    </ul>
  );

  return (
    <section aria-labelledby={headingId} class={cardClass()}>
      <h3 id={headingId} class={sideHeadingClass}>
        People
      </h3>
      <Show
        when={seats()}
        fallback={
          <Show
            when={failed()}
            fallback={<HollowWait says="Finding your co-hosts…">{names(() => SAMPLE)}</HollowWait>}
          >
            <p class={hintClass}>
              <span>Couldn't load the names.</span> Refresh to try again.
            </p>
          </Show>
        }
      >
        {names(shown)}
        <Show when={rest() > 0}>
          <p class={hintClass}>and {rest()} more</p>
        </Show>
      </Show>
      <Show when={props.coHosts}>
        {(link) => (
          <a href={link().href} class={sideLinkClass} onClick={(e) => followInApp(link())(e)}>
            {props.canManage ? "Manage co-hosts" : "See co-hosts"}
          </a>
        )}
      </Show>
    </section>
  );
}

function Downloads(props: { weddingId: string; slug: string; tier: Tier; exportPage: InAppLink }) {
  const headingId = createUniqueId();
  return (
    <section aria-labelledby={headingId} class={cardClass()}>
      <h3 id={headingId} class={sideHeadingClass}>
        Downloads
      </h3>
      <a
        href={props.exportPage.href}
        class={sideLinkClass}
        onClick={(e) => followInApp(props.exportPage)(e)}
      >
        Download the whole wedding
      </a>
      <LockedModuleDownloads
        weddingId={props.weddingId}
        weddingSlug={props.slug}
        tier={props.tier}
      />
    </section>
  );
}

/**
 * What stands beside the Settings form: the guests' share of it as it is
 * typed, who is on the wedding, the style of its household codes, its plan and,
 * for an owner, the downloads and the deletion.
 */
export default function SettingsAside(props: {
  weddingId: string;
  name: string;
  slug: string;
  replyBy: string;
  currency: string;
  coHosts?: InAppLink;
  codeStyle: CodeStyle | undefined;
  codesPage?: InAppLink;
  /** An owner's: the plans above this one, the downloads and the deletion. */
  canManage: boolean;
  tier: Tier;
  planUse: PlanUse | null;
  exportPage: InAppLink;
  onTierRaised?: (tier: PaidTier) => void;
  onWeddingDeleted?: (restoreUntil: string) => void;
}) {
  return (
    <div class="@container/side">
      <div class="grid items-start gap-4 @min-[42rem]/side:grid-cols-2">
        <WhatGuestsSee
          name={props.name}
          slug={props.slug}
          replyBy={props.replyBy}
          currency={props.currency}
        />
        <WeddingPeople
          weddingId={props.weddingId}
          coHosts={props.coHosts}
          canManage={props.canManage}
        />
        <HouseholdCodes style={props.codeStyle} codesPage={props.codesPage} />
        <div class="@min-[42rem]/side:col-span-2">
          <WeddingPlan
            weddingId={props.weddingId}
            tier={props.tier}
            use={props.planUse}
            canManage={props.canManage}
            onTierRaised={props.onTierRaised}
          />
        </div>
        <Show when={props.canManage}>
          <div class="@min-[42rem]/side:col-span-2">
            <Downloads
              weddingId={props.weddingId}
              slug={props.slug}
              tier={props.tier}
              exportPage={props.exportPage}
            />
          </div>
          <Show when={props.onWeddingDeleted}>
            {(onDeleted) => (
              <div class="@min-[42rem]/side:col-span-2">
                <DeleteWeddingDialog
                  weddingId={props.weddingId}
                  slug={props.slug}
                  onDeleted={onDeleted()}
                  exportPage={props.exportPage}
                />
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}
