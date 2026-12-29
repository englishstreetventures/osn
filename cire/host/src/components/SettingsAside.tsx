import { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Skeleton from "@cire/ui/skeleton";
import { useAuth } from "@shared/rp-auth/solid";
import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";

import { redirectToLogin } from "../lib/api";
import { fetchSeats } from "../lib/fetch-seats";
import { ensureHostsLoaded, hostsAccessor, seatName } from "../lib/hosts-store";
import { followInApp, type InAppLink } from "../lib/link-click";
import type { PaidTier, Tier } from "../lib/tiers";
import { TIER_LABEL } from "../lib/tiers";
import { needsSignIn } from "../lib/wedding-read";
import { ROLE_COPY } from "../lib/wedding-roles";
import DeleteWeddingDialog from "./DeleteWeddingDialog";
import LockedModuleDownloads from "./LockedModuleDownloads";
import { hintClass } from "./MonthField";
import UnlockCodeDialog from "./UnlockCodeDialog";

/** The heading of a part of Settings, beside its fields or over a card. */
export const partHeadingClass = "font-body text-text text-ui-base font-medium";

const linkClass = `${proseLinkClass()} text-ui-sm self-start`;

const NAMES_SHOWN = 6;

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
      class={`${cardClass({ tone: "accent" })} @min-[42rem]/aside:col-span-2`}
    >
      <h3 id={headingId} class={partHeadingClass}>
        What your guests see
      </h3>
      <div class="flex flex-col gap-1">
        <p
          dir="auto"
          class="font-display text-text text-ui-2xl leading-ui-tight @max-[22rem]/aside:text-ui-xl text-left font-light wrap-anywhere"
        >
          {props.name.trim() || "Your names"}
        </p>
        <p class="font-ui-mono text-text-muted text-ui-sm wrap-anywhere">/{props.slug}</p>
      </div>
      <p class="font-body text-text text-ui-base">
        {props.replyBy
          ? `Reply by ${lastDay.format(new Date(`${props.replyBy}T00:00:00Z`))}`
          : "Replies stay open until the day"}
      </p>
      <p class={hintClass}>
        They also see {props.currency} on the registry. The rest is for you and your co-hosts.
      </p>
    </section>
  );
}

function WeddingPeople(props: { weddingId: string; coHosts?: InAppLink }) {
  const { authFetch } = useAuth();
  const headingId = createUniqueId();
  const seats = hostsAccessor(props.weddingId);
  const [failed, setFailed] = createSignal(false);
  onSettled(() => {
    ensureHostsLoaded(props.weddingId, () => fetchSeats(authFetch, props.weddingId)).catch(
      (err: unknown) => {
        if (needsSignIn(err)) return redirectToLogin();
        setFailed(true);
      },
    );
  });
  const rest = () => Math.max(0, (seats()?.length ?? 0) - NAMES_SHOWN);

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={!seats() && !failed() ? "true" : undefined}
      class={cardClass()}
    >
      <h3 id={headingId} class={partHeadingClass}>
        People
      </h3>
      <Show
        when={seats()}
        fallback={
          <Show when={failed()} fallback={<Skeleton standsFor="row" class="h-16" />}>
            <p class={hintClass}>Couldn't load the names.</p>
          </Show>
        }
      >
        {(people) => (
          <>
            <ul class="font-body text-ui-base flex flex-col">
              <For each={people().slice(0, NAMES_SHOWN)}>
                {(seat) => (
                  <li class="border-border/40 flex items-baseline justify-between gap-3 border-t py-1.5 first:border-t-0 first:pt-0">
                    <span dir="auto" class="text-text min-w-0 text-left wrap-anywhere">
                      {seatName(seat)}
                    </span>
                    <span class="text-text-muted text-ui-sm shrink-0">
                      {ROLE_COPY[seat.role].label}
                    </span>
                  </li>
                )}
              </For>
            </ul>
            <Show when={rest() > 0}>
              <p class={hintClass}>and {rest()} more</p>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.coHosts}>
        {(link) => (
          <a href={link().href} class={linkClass} onClick={(e) => followInApp(link())(e)}>
            Manage co-hosts
          </a>
        )}
      </Show>
    </section>
  );
}

function PlanCard(props: {
  weddingId: string;
  slug: string;
  tier: Tier;
  exportPage: InAppLink;
  onTierRaised?: (tier: PaidTier) => void;
}) {
  const headingId = createUniqueId();
  return (
    <section aria-labelledby={headingId} class={cardClass()}>
      <h3 id={headingId} class={partHeadingClass}>
        Plan
      </h3>
      <p class={hintClass}>This wedding is on {TIER_LABEL[props.tier]}.</p>
      <Show when={props.tier !== "crimson"}>
        <UnlockCodeDialog
          weddingId={props.weddingId}
          onRedeemed={(tier) => props.onTierRaised?.(tier)}
        />
      </Show>
      <LockedModuleDownloads
        weddingId={props.weddingId}
        weddingSlug={props.slug}
        tier={props.tier}
      />
      <a
        href={props.exportPage.href}
        class={linkClass}
        onClick={(e) => followInApp(props.exportPage)(e)}
      >
        Download the whole wedding
      </a>
    </section>
  );
}

/**
 * What stands beside the Settings form: the guests' share of it as it is
 * typed, who is on the wedding and, for an owner, the plan and the deletion.
 */
export default function SettingsAside(props: {
  weddingId: string;
  name: string;
  slug: string;
  replyBy: string;
  currency: string;
  coHosts?: InAppLink;
  /** An owner's: the plan, the downloads and the deletion. */
  canManage: boolean;
  tier: Tier;
  exportPage: InAppLink;
  onTierRaised?: (tier: PaidTier) => void;
  onWeddingDeleted?: (restoreUntil: string) => void;
}) {
  return (
    <div class="@container/aside">
      <div class="grid items-start gap-4 @min-[42rem]/aside:grid-cols-2">
        <WhatGuestsSee
          name={props.name}
          slug={props.slug}
          replyBy={props.replyBy}
          currency={props.currency}
        />
        <WeddingPeople weddingId={props.weddingId} coHosts={props.coHosts} />
        <Show when={props.canManage}>
          <PlanCard
            weddingId={props.weddingId}
            slug={props.slug}
            tier={props.tier}
            exportPage={props.exportPage}
            onTierRaised={props.onTierRaised}
          />
          <Show when={props.onWeddingDeleted}>
            {(onDeleted) => (
              <div class="@min-[42rem]/aside:col-span-2">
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
