import Button, { proseLinkClass } from "@cire/ui/button";
import Card, { cardBoxClass, CardCtaButton, cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import LateIn from "@cire/ui/late-in";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { useAuth } from "@shared/rp-auth/solid";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { Meter } from "@shared/ui/ui/meter";
import { Notice } from "@shared/ui/ui/notice";
import { Stat } from "@shared/ui/ui/stat";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  type ParentProps,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { budgetAccessor, ensureBudget, spentSoFar, upcomingPayments } from "../lib/budget-store";
import type { Module } from "../lib/dashboard-route";
import { createDayClock } from "../lib/day-clock";
import { countedDay } from "../lib/days";
import { countdownWords } from "../lib/event-day";
import { ensureEvents, type EventRow, eventsAccessor, hasCachedEvents } from "../lib/events-store";
import {
  ensureGuestsLoaded,
  guestsAccessor,
  hasCachedGuests,
  type OrganiserGuestRow,
} from "../lib/guests-store";
import { followInApp, type InAppLink } from "../lib/link-click";
import { isModuleLocked, moduleDef, vendorListOpen } from "../lib/module-nav";
import { formatMinor } from "../lib/money";
import { type AgendaItem, buildAgenda, groupAgenda, toLocalDateKey } from "../lib/overview-agenda";
import { fetchRsvpChanges, type RsvpChanges } from "../lib/rsvp-changes";
import {
  ensureReplies,
  ensureRsvpChangesLoaded,
  rsvpChangesAccessor,
  rsvpsAccessor,
  type RsvpTotals,
  rsvpTotals,
  setCachedRsvpChanges,
} from "../lib/rsvps-store";
import { ensureSettings, settingsAccessor, type WeddingSettings } from "../lib/settings-store";
import { useTasksChanged } from "../lib/tasks-changed";
import {
  ensureTasks,
  fetchTasks,
  rereadTasks,
  taskCounts,
  tasksAccessor,
} from "../lib/tasks-store";
import type { Tier } from "../lib/tiers";
import { ensureVendors, vendorCount } from "../lib/vendors-store";
import { formatMonth, weddingCountdown, type WeddingCountdown } from "../lib/wedding-month";
import GettingStarted from "./GettingStarted";
import ModuleIcon from "./ModuleIcon";
import RsvpChangesCard from "./RsvpChangesCard";

type WeddingProfile = Pick<WeddingSettings, "guestCountEstimate" | "currency" | "budgetTotalMinor">;

interface RsvpEventBreakdown {
  id: string;
  name: string;
  attending: number;
}

interface OverviewData {
  profile: WeddingProfile | null;
  rsvps: RsvpTotals | null;
  rsvpEvents: RsvpEventBreakdown[];
  events: EventRow[];
  guests: OrganiserGuestRow[];
}

const AGENDA_MODULE = {
  event: "events",
  payment: "budget",
  task: "checklist",
} as const satisfies Record<AgendaItem["kind"], Module>;

const agendaDate = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function fmtAgendaDate(dateKey: string): string {
  const day = countedDay(dateKey);
  if (day === null) return dateKey;
  return agendaDate.format(day);
}

const sampleAgendaItem = (
  kind: AgendaItem["kind"],
  date: string,
  label: string,
  detail: string | null = null,
): AgendaItem => ({
  key: `${kind}:sample-${date}`,
  kind,
  date,
  label,
  detail,
  sourceId: `sample-${date}`,
  overdue: false,
});

const SAMPLE_AGENDA: readonly AgendaItem[] = [
  sampleAgendaItem("task", "2027-01-08", "Book the florist"),
  sampleAgendaItem("payment", "2027-01-15", "Venue deposit", "$2,400.00"),
  sampleAgendaItem("task", "2027-01-22", "Send the save-the-dates"),
  sampleAgendaItem("event", "2027-02-05", "Engagement drinks"),
  sampleAgendaItem("payment", "2027-02-12", "Photographer", "$900.00"),
  sampleAgendaItem("task", "2027-02-19", "Choose the menu"),
];

const SAMPLE_NOW = isoToEpochMilliseconds("2027-01-08T00:00:00");

const SAMPLE_COUNTDOWN = {
  kind: "event",
  days: 135,
  name: "Ceremony",
  date: "2027-03-20",
} as const satisfies WeddingCountdown;

const SAMPLE_RSVPS: Pick<OverviewData, "rsvps" | "rsvpEvents"> = {
  rsvps: {
    invited: 240,
    attending: 128,
    declined: 24,
    maybe: 8,
    responded: 160,
    noResponse: 80,
    eventCount: 2,
  },
  rsvpEvents: [
    { id: "sample-ceremony", name: "Ceremony", attending: 64 },
    { id: "sample-reception", name: "Reception", attending: 64 },
  ],
};

const SAMPLE_COUNTS = { households: 48, events: 3, estimate: 150 } as const;

const cardLinkClass = `${cardClass({ interactive: true })} overview-card`;

const panelCard = `${cardBoxClass()} overview-card`;

function HollowCard(props: ParentProps) {
  return (
    <div aria-busy="true">
      <LateIn>
        <SkeletonOutline>
          <div class="snug:gap-1.5 flex flex-col gap-3">{props.children}</div>
        </SkeletonOutline>
      </LateIn>
    </div>
  );
}

const sampleTasks = () => (
  <>
    <p class="text-text text-ui-base">
      <span class="text-ui-lg font-semibold">12</span> <span>open tasks</span>
    </p>
    <p class="text-ui-sm">8 of 20 done</p>
    <Meter value={0} max={1} label="" />
  </>
);

const sampleVendors = () => (
  <p class="text-text text-ui-base">
    <span class="text-ui-lg font-semibold">8</span> <span>vendors tracked</span>
  </p>
);

const sampleBudget = () => (
  <>
    <p class="text-text text-ui-base">
      <span class="text-ui-lg font-semibold">$12,400</span> <span>of $30,000</span>
    </p>
    <Meter value={0} max={1} label="" />
  </>
);

const SAMPLE_CARDS = [
  { module: "checklist", body: sampleTasks },
  { module: "vendors", body: sampleVendors },
  { module: "budget", body: sampleBudget },
] as const;

const cardOpen = (module: (typeof SAMPLE_CARDS)[number]["module"], tier: Tier): boolean =>
  module === "vendors" ? vendorListOpen(tier) : !isModuleLocked(module, tier);

const FACT = "-ml-px border-l border-transparent pl-4 @md/brief:border-border @md/brief:pr-4";
const FIRST_FACT = "min-w-0 grow @md/brief:max-w-max @md/brief:grow-99 @md/brief:basis-48";

const cardFailed = (what: string) => (
  <p class="text-text-muted text-ui-sm">{`Couldn't load your ${what}. Open it to try again.`}</p>
);

const BODY = "overview-body";

interface OverviewProps {
  weddingId: string;
  /** The wedding's plan tier. A card for a module it does not include is not
   *  rendered at all, and that module's data is not read: the shell coerces a
   *  locked module back to Overview, so a card linking to one would be a click
   *  that visibly does nothing. */
  tier: Tier;
  /** An owner, the one seat that can save the wedding's month. */
  canManage: boolean;
  /** The day clock the shell already runs, so one midnight timer serves the
   *  rail and the Overview; the Overview starts its own when rendered alone. */
  today?: () => number;
  /** Where the month is set, for a member who may set it. */
  setMonthLink?: InAppLink;
  /** Jump to another module (+ optional sub) — wired to the shell's navigation
   *  so an Overview card can send the organiser to the right place. */
  onNavigate: (
    module: "guests" | "events" | "checklist" | "budget" | "vendors" | "invite" | "settings",
    sub?: string,
  ) => void;
}

const COUNT = "text-gold-ink text-ui-lg font-light tabular-nums";

const eventOf = (now: WeddingCountdown | null) => (now?.kind === "event" ? now : undefined);

const monthOf = (now: WeddingCountdown | null) => (now?.kind === "month" ? now.month : undefined);

function overviewParts(props: Pick<OverviewProps, "canManage" | "setMonthLink" | "onNavigate">) {
  const [laterShown, setLaterShown] = createSignal(false);
  let laterRows: HTMLUListElement | undefined;
  const showLater = () => {
    setLaterShown(true);
    flush();
    laterRows?.querySelector("button")?.focus();
  };

  const whatsNext = (items: () => readonly AgendaItem[], now: () => number) => {
    const groups = createMemo(() => groupAgenda(items(), now()));
    return (
      <div class={`${panelCard} overview-agenda @container/agenda`}>
        <Eyebrow>What&rsquo;s next</Eyebrow>
        <Show
          when={items().length > 0}
          fallback={
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
              Nothing scheduled yet — add events, payment due dates, or task deadlines.
            </p>
          }
        >
          <div class="snug:gap-1 flex flex-col gap-4">
            <For each={groups()} keyed={(group) => group.key}>
              {(group) => {
                const folded = () =>
                  group().key === "later" && groups().length > 1 && !laterShown();
                return (
                  <div
                    class={
                      group().key === "overdue"
                        ? "bg-error/10 rounded-ui-md snug:-mx-2 snug:px-2 snug:pt-1 -mx-3 px-3 pt-2.5"
                        : ""
                    }
                  >
                    <Show when={folded()}>
                      <div class="border-border/40 stacked:block hidden border-t">
                        <Button
                          variant="link"
                          type="button"
                          aria-expanded="false"
                          onClick={showLater}
                          class="min-h-9 w-full justify-start"
                        >
                          {group().items.length} more later
                        </Button>
                      </div>
                    </Show>
                    <div class={folded() ? "stacked:hidden" : ""}>
                      <p
                        id={`agenda-${group().key}`}
                        class={`font-body text-ui-sm snug:text-ui-xs snug:pb-0.5 pb-1.5 font-medium ${
                          group().key === "overdue" ? "text-error" : "text-text-muted"
                        }`}
                      >
                        {group().heading}
                      </p>
                      <ul
                        ref={(el) => {
                          if (group().key === "later") laterRows = el;
                        }}
                        aria-labelledby={`agenda-${group().key}`}
                        class="grid grid-cols-1 gap-x-8 @3xl/agenda:grid-cols-2"
                      >
                        <For each={group().items}>
                          {(item) => (
                            <li
                              class={`border-t ${item.overdue ? "border-error/20" : "border-border/40"}`}
                            >
                              <button
                                type="button"
                                data-skeleton="text"
                                onClick={() => props.onNavigate(AGENDA_MODULE[item.kind])}
                                class="hover:bg-surface/40 transition-ui-colors snug:py-1.5 short:py-1 flex w-full items-start gap-3 py-2.5 text-left duration-(--dur-fast) ease-(--ease-out)"
                              >
                                <ModuleIcon icon={moduleDef(AGENDA_MODULE[item.kind]).icon} />
                                <span class="flex min-w-0 grow flex-wrap gap-x-3 gap-y-1">
                                  <span class="min-w-32 grow basis-0 max-[20rem]:min-w-[min(100%,8rem)]">
                                    <span
                                      dir="auto"
                                      class="text-text text-ui-base leading-ui-snug line-clamp-2 text-left wrap-anywhere"
                                    >
                                      {item.label}
                                    </span>
                                    <time
                                      datetime={item.date}
                                      class="text-text-muted text-ui-xs leading-ui-snug block"
                                    >
                                      {fmtAgendaDate(item.date)}
                                    </time>
                                  </span>
                                  <Show when={item.detail}>
                                    <span class="text-text text-ui-sm font-ui-mono max-w-full wrap-anywhere tabular-nums">
                                      {item.detail}
                                    </span>
                                  </Show>
                                </span>
                              </button>
                            </li>
                          )}
                        </For>
                      </ul>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    );
  };

  const countdownBlock = (counted: () => WeddingCountdown | null) => {
    const event = () => {
      const next = eventOf(counted());
      return next && { ...next, ...countdownWords(next.days) };
    };
    return (
      <div class="flex flex-col gap-3">
        <Eyebrow>{event() ? "Countdown" : "Wedding month"}</Eyebrow>
        <Switch
          fallback={
            <Notice tone="danger" size="sm">
              Couldn't load your wedding month. Refresh to try again.
            </Notice>
          }
        >
          <Match when={event()}>
            {(next) => (
              <>
                <Show
                  when={next().days > 1}
                  fallback={
                    <p class="font-body text-gold-ink text-ui-2xl leading-ui-none font-light">
                      {next().days === 0 ? "Today!" : "Tomorrow!"}
                    </p>
                  }
                >
                  <Stat size="lg" value={next().figure} label={next().unit} />
                </Show>
                <p
                  dir="auto"
                  class="font-body text-text-muted text-ui-sm leading-ui-snug text-left wrap-anywhere"
                >
                  {next().name}
                </p>
              </>
            )}
          </Match>
          <Match when={monthOf(counted())}>
            {(chosen) => (
              <p class="font-body text-text text-ui-xl leading-ui-tight font-light">
                {formatMonth(chosen())}
              </p>
            )}
          </Match>
          <Match when={counted()?.kind === "none"}>
            <p class="font-body text-text text-ui-xl leading-ui-tight font-light">No month yet</p>
            <Show when={props.canManage}>
              <CardCtaButton onClick={() => props.onNavigate("settings", "wedding")}>
                Set your wedding month
              </CardCtaButton>
            </Show>
          </Match>
        </Switch>
      </div>
    );
  };

  const repliesBlock = (summary: () => Pick<OverviewData, "rsvps" | "rsvpEvents"> | undefined) => (
    <div class="@container/replies flex flex-col gap-3">
      <Eyebrow>RSVPs</Eyebrow>
      <Show
        when={summary()?.rsvps && summary()!.rsvps!.eventCount > 0}
        fallback={
          <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
            Replies will roll up here once you have events and guests.
          </p>
        }
      >
        {(() => {
          const r = summary()!.rsvps!;
          return (
            <>
              <Stat
                size="lg"
                value={r.attending}
                label={`attending across ${r.eventCount} ${r.eventCount === 1 ? "event" : "events"}`}
              />
              <Meter value={r.responded} max={r.invited} label="RSVP responses" />
              <dl class="font-body text-text-muted text-ui-sm grid grid-cols-2 gap-x-4 gap-y-3 @md/replies:grid-cols-4">
                <div class="flex flex-col-reverse gap-0.5">
                  <dt>Declined</dt>
                  <dd class="text-text font-ui-mono text-ui-md">{r.declined}</dd>
                </div>
                <div class="flex flex-col-reverse gap-0.5">
                  <dt>Maybe</dt>
                  <dd class="text-text font-ui-mono text-ui-md">{r.maybe}</dd>
                </div>
                <div class="flex flex-col-reverse gap-0.5">
                  <dt>No reply</dt>
                  <dd class="text-text font-ui-mono text-ui-md">{r.noResponse}</dd>
                </div>
                <div class="flex flex-col-reverse gap-0.5">
                  <dt>Invited</dt>
                  <dd class="text-text font-ui-mono text-ui-md">{r.invited}</dd>
                </div>
              </dl>
              <CardCtaButton onClick={() => props.onNavigate("guests", "rsvps")}>
                See replies per event
              </CardCtaButton>
            </>
          );
        })()}
      </Show>
    </div>
  );

  const countdownLine = (counted: () => WeddingCountdown | null) => {
    const line = `${FACT} ${FIRST_FACT} flex items-baseline`;
    const fixed = "shrink-0 whitespace-pre";
    const name = (text: string) => (
      <span dir="auto" class="min-w-0 truncate text-left">
        {text}
      </span>
    );
    return (
      <Switch
        fallback={
          <p class={`${FACT} ${FIRST_FACT} text-error`}>
            Couldn't load your wedding month. Refresh to try again.
          </p>
        }
      >
        <Match when={eventOf(counted())}>
          {(next) => (
            <p class={line}>
              <Show
                when={next().days > 1}
                fallback={
                  <>
                    {name(next().name)}
                    <span class={fixed}>
                      {" is "}
                      <span class="text-gold-ink">{next().days === 0 ? "today" : "tomorrow"}</span>
                    </span>
                  </>
                }
              >
                <span class={fixed}>
                  <span class={COUNT}>{next().days}</span>
                  {" days to "}
                </span>
                {name(next().name)}
              </Show>
            </p>
          )}
        </Match>
        <Match when={monthOf(counted())}>
          {(chosen) => (
            <p class={line}>
              <span class={fixed}>
                {"Wedding month: "}
                <span class="text-gold-ink">{formatMonth(chosen())}</span>
              </span>
            </p>
          )}
        </Match>
        <Match when={counted()?.kind === "none"}>
          <p class={`${FACT} flex grow flex-wrap items-center gap-x-3 @md/brief:grow-0`}>
            <span class="shrink-0">No wedding month yet</span>
            <Show when={props.setMonthLink}>
              {(to) => (
                <a
                  href={to().href}
                  onClick={(event) => followInApp(to())(event)}
                  class={`${proseLinkClass()} inline-flex min-h-6 shrink-0 items-center`}
                >
                  Set the month
                </a>
              )}
            </Show>
          </p>
        </Match>
      </Switch>
    );
  };

  const strip = (
    counted: () => WeddingCountdown | null,
    summary: () => Pick<OverviewData, "rsvps" | "rsvpEvents"> | undefined,
  ) => {
    const replies = () => {
      const totals = summary()?.rsvps;
      return totals && totals.eventCount > 0 ? totals : undefined;
    };
    return (
      <div
        data-overview-strip=""
        class={`${cardBoxClass({ tone: "accent" })} font-body text-text-muted text-ui-sm leading-ui-tight snug:flex short:@md/brief:flex-nowrap hidden flex-wrap items-center gap-y-1.5 overflow-clip py-2 pr-4 @md/brief:py-1.5 @md/brief:pr-0`}
      >
        {countdownLine(counted)}
        <Show when={replies()}>
          {(r) => (
            <>
              <p class={`${FACT} shrink-0`}>
                <span class={COUNT}>{r().attending}</span> attending
              </p>
              <div class={`${FACT} short:grow-0 flex min-w-min grow items-center`}>
                <Button
                  variant="subtle"
                  size="sm"
                  type="button"
                  aria-label={`${r().responded} of ${r().invited} replied. See replies per event`}
                  onClick={() => props.onNavigate("guests", "rsvps")}
                  class="min-h-6 shrink-0"
                >
                  {r().responded} of {r().invited} replied
                </Button>
                <span class="short:hidden flex h-1.5 w-0 grow flex-wrap overflow-hidden">
                  <span class="h-full" />
                  <Meter
                    value={r().responded}
                    max={r().invited}
                    label="RSVP responses"
                    class="ml-3 w-auto grow basis-12"
                  />
                </span>
              </div>
            </>
          )}
        </Show>
      </div>
    );
  };

  const briefing = (
    counted: () => WeddingCountdown | null,
    summary: () => Pick<OverviewData, "rsvps" | "rsvpEvents"> | undefined,
  ) => (
    <div class="overview-brief @container/brief">
      {strip(counted, summary)}
      <Card tone="accent" padding="lg" class="snug:hidden">
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div class="pr-8">{countdownBlock(counted)}</div>
          <div class="border-border border-l pl-8">{repliesBlock(summary)}</div>
        </div>
      </Card>
    </div>
  );

  const byEvent = (summary: () => Pick<OverviewData, "rsvps" | "rsvpEvents"> | undefined) => (
    <Show when={(summary()?.rsvpEvents.length ?? 0) > 0}>
      <div class={panelCard}>
        <Eyebrow>Attending by event</Eyebrow>
        <ul
          aria-label="Attending by event"
          class="font-body text-text-muted text-ui-sm flex flex-col"
        >
          <For each={summary()!.rsvpEvents.slice(0, 5)}>
            {(e) => (
              <li class="border-border/40 flex items-baseline justify-between gap-3 border-t py-1.5 first:border-t-0 first:pt-0">
                <span dir="auto" class="min-w-0 truncate text-left">
                  {e.name}
                </span>
                <span class="text-text font-ui-mono shrink-0 whitespace-nowrap tabular-nums">
                  {e.attending}
                </span>
              </li>
            )}
          </For>
          <Show when={summary()!.rsvpEvents.length > 5}>
            <li class="pt-1.5">+{summary()!.rsvpEvents.length - 5} more</li>
          </Show>
        </ul>
      </div>
    </Show>
  );

  const guestsCard = (
    households: () => number,
    events: () => number,
    estimate: () => number | null | undefined,
  ) => (
    <div class={panelCard}>
      <Eyebrow>Guests &amp; events</Eyebrow>
      <dl class="font-body text-text-muted text-ui-sm flex flex-col gap-1.5">
        <div class="flex justify-between gap-2">
          <dt>Households</dt>
          <dd class="text-text font-ui-mono">{households()}</dd>
        </div>
        <div class="flex justify-between gap-2">
          <dt>Events</dt>
          <dd class="text-text font-ui-mono">{events()}</dd>
        </div>
        <Show when={estimate() != null}>
          <div class="flex justify-between gap-2">
            <dt>Guest estimate</dt>
            <dd class="text-text font-ui-mono">{estimate()}</dd>
          </div>
        </Show>
      </dl>
      <CardCtaButton onClick={() => props.onNavigate("guests", "list")}>
        Open the guest list
      </CardCtaButton>
    </div>
  );

  return { briefing, whatsNext, byEvent, guestsCard };
}

/** The Overview's own layout, filled from typed samples, for a
 *  `SkeletonOutline` to draw hollow: here while its reads are out, and in
 *  `PortalOutline` before the wedding is known. The plan decides which module
 *  cards there are, and they decide where the side column stands, so without a
 *  `tier` it draws neither. */
export function OverviewSample(props: { tier?: Tier }) {
  const { briefing, whatsNext, byEvent, guestsCard } = overviewParts({
    canManage: false,
    onNavigate: () => {},
  });
  return (
    <div class={BODY}>
      {briefing(
        () => SAMPLE_COUNTDOWN,
        () => SAMPLE_RSVPS,
      )}
      {whatsNext(
        () => SAMPLE_AGENDA,
        () => SAMPLE_NOW,
      )}
      <Show when={props.tier}>
        {(tier) => (
          <div class="overview-rest">
            <div class="overview-modules empty:hidden">
              <For each={SAMPLE_CARDS}>
                {(card) => (
                  <Show when={cardOpen(card.module, tier())}>
                    <div class={cardLinkClass}>
                      <Eyebrow>{moduleDef(card.module).label}</Eyebrow>
                      {card.body()}
                    </div>
                  </Show>
                )}
              </For>
            </div>
            <div class="overview-side">
              {byEvent(() => SAMPLE_RSVPS)}
              {guestsCard(
                () => SAMPLE_COUNTS.households,
                () => SAMPLE_COUNTS.events,
                () => SAMPLE_COUNTS.estimate,
              )}
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}

function createPlanRead(isLocked: () => boolean, ensure: () => Promise<boolean>) {
  const [ended, setEnded] = createSignal(false);
  const read = () => ensure().finally(() => setEnded(true));
  const first = untrack(isLocked) ? Promise.resolve() : read();
  createEffect(
    isLocked,
    (locked) => {
      if (locked) return;
      setEnded(false);
      read().catch((err: unknown) => {
        if (isAuthExpired(err)) redirectToLogin();
      });
    },
    { defer: true },
  );
  return { first, ended };
}

export default function Overview(props: OverviewProps) {
  const { authFetch } = useAuth();

  const checklistLocked = createMemo(() => !cardOpen("checklist", props.tier));
  const budgetLocked = createMemo(() => !cardOpen("budget", props.tier));
  const vendorsLocked = createMemo(() => !cardOpen("vendors", props.tier));

  const rsvpChanges = rsvpChangesAccessor(props.weddingId);
  const setRsvpChanges = (next: RsvpChanges) => setCachedRsvpChanges(props.weddingId, next);

  const loadTasks = () => fetchTasks(props.weddingId, authFetch);

  createEffect(
    useTasksChanged(),
    () => {
      if (checklistLocked()) return;
      rereadTasks(props.weddingId, loadTasks).catch((err: unknown) => {
        if (isAuthExpired(err)) redirectToLogin();
      });
    },
    { defer: true },
  );

  const settings = settingsAccessor(props.weddingId);
  const replies = rsvpsAccessor(props.weddingId);
  const eventRows = eventsAccessor(props.weddingId);
  const guestRows = guestsAccessor(props.weddingId);
  const budget = budgetAccessor(props.weddingId);
  const tasks = tasksAccessor(props.weddingId);

  const read = async <T,>(path: string): Promise<T> => {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, path)));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return (await res.json()) as T;
  };

  const checklistRead = createPlanRead(checklistLocked, () =>
    ensureTasks(props.weddingId, authFetch),
  );
  const budgetRead = createPlanRead(budgetLocked, () => ensureBudget(props.weddingId, authFetch));
  const vendorsRead = createPlanRead(vendorsLocked, () =>
    ensureVendors(props.weddingId, authFetch),
  );

  const loads = (async () => {
    const results = await Promise.allSettled([
      ensureRsvpChangesLoaded(props.weddingId, async () => {
        const changes = await fetchRsvpChanges(authFetch, props.weddingId);
        if (!changes) throw new Error("rsvp-changes unavailable");
        return changes;
      }),
      ensureSettings(props.weddingId, authFetch),
      ensureReplies(props.weddingId, authFetch),
      ensureEvents(props.weddingId, authFetch),
      ensureGuestsLoaded(props.weddingId, () => read<OrganiserGuestRow[]>("/guests")),
      checklistRead.first,
      budgetRead.first,
      vendorsRead.first,
    ]);
    for (const result of results) {
      if (result.status === "rejected" && isAuthExpired(result.reason)) redirectToLogin();
    }
  })();

  const [settled, setSettled] = createSignal(
    untrack(() => {
      const events = eventRows();
      const guests = guestRows();
      if (settings() === null || replies() === null || events === null || guests === null) {
        return false;
      }
      const stale = !hasCachedEvents(props.weddingId) || !hasCachedGuests(props.weddingId);
      return !(stale && events.length === 0 && guests.length === 0);
    }),
  );
  void loads.finally(() => setSettled(true));

  const replySummary = createMemo<Pick<OverviewData, "rsvps" | "rsvpEvents">>(() => {
    const body = replies();
    const rsvpEvents = (body?.events ?? []).map((e) => ({
      id: e.id,
      name: e.name,
      attending: e.attending,
    }));
    const rsvps = body ? rsvpTotals(body.events) : null;
    return { rsvps, rsvpEvents };
  });
  const data = (): OverviewData => ({
    profile: settings(),
    ...replySummary(),
    events: eventRows() ?? [],
    guests: guestRows() ?? [],
  });

  const householdCount = createMemo(() => {
    const ids = new Set<string>();
    for (const g of guestRows() ?? []) ids.add(g.familyId);
    return ids.size;
  });
  const eventCount = createMemo(() => eventRows()?.length ?? 0);

  const isFresh = createMemo(() => eventCount() === 0 && householdCount() === 0);

  const budgetCurrency = () => budget()?.currency ?? data()?.profile?.currency ?? "AUD";

  const nowMs = props.today ?? createDayClock();

  const countdown = createMemo(() =>
    weddingCountdown({ settings: settings(), events: eventRows(), now: nowMs() }),
  );

  const agenda = createMemo(() =>
    buildAgenda({
      events: (eventRows() ?? []).map((e) => ({ id: e.id, name: e.name, startAt: e.startAt })),
      payments: budgetLocked() ? [] : (budget()?.payments ?? []),
      tasks: checklistLocked() ? [] : (tasks() ?? []),
      now: nowMs(),
      currency: budgetCurrency(),
      horizonDays: 90,
      limit: 6,
    }),
  );

  const vendorCountValue = createMemo(() => vendorCount(props.weddingId));

  const upcomingPaymentsMemo = createMemo(() => upcomingPayments(props.weddingId));

  const spentSoFarMemo = createMemo(() => spentSoFar(props.weddingId));

  const cardsWaiting = () =>
    (!checklistLocked() && !checklistRead.ended() && taskCounts(props.weddingId) === null) ||
    (!vendorsLocked() && !vendorsRead.ended() && vendorCountValue() === null) ||
    (!budgetLocked() && !budgetRead.ended() && spentSoFarMemo() === null);

  const { briefing, whatsNext, byEvent, guestsCard } = overviewParts(props);

  return (
    <div class="flex flex-col gap-8" aria-busy={settled() ? undefined : "true"}>
      <Show when={!settled()}>
        <SkeletonOutline>
          <OverviewSample tier={props.tier} />
        </SkeletonOutline>
      </Show>

      <Show when={settled()}>
        <Show when={isFresh()}>
          <GettingStarted
            weddingId={props.weddingId}
            onJump={(tab) => {
              if (tab === "events") props.onNavigate("events");
              else if (tab === "guests") props.onNavigate("guests", "list");
              else if (tab === "invite") props.onNavigate("invite", "template");
            }}
          />
        </Show>

        <Show when={!isFresh()}>
          <div class={BODY}>
            {briefing(countdown, replySummary)}
            {whatsNext(agenda, nowMs)}
            <Show when={cardsWaiting()}>
              <output class="sr-only">Loading the rest of your overview…</output>
            </Show>
            <div class="overview-rest">
              <div class="overview-modules empty:hidden">
                <Show when={!checklistLocked()}>
                  <button
                    type="button"
                    onClick={() => props.onNavigate("checklist")}
                    class={cardLinkClass}
                  >
                    <Eyebrow>Checklist</Eyebrow>
                    <Show
                      when={taskCounts(props.weddingId)}
                      fallback={
                        <Show when={!checklistRead.ended()} fallback={cardFailed("tasks")}>
                          <HollowCard>{sampleTasks()}</HollowCard>
                        </Show>
                      }
                    >
                      {(tc) => (
                        <Show
                          when={tc().open > 0}
                          fallback={
                            <p class="text-text-muted text-ui-sm">No tasks yet — add your first.</p>
                          }
                        >
                          <p class="text-text text-ui-base">
                            <span class="text-gold-ink text-ui-lg font-semibold">{tc().open}</span>{" "}
                            open {tc().open === 1 ? "task" : "tasks"}
                          </p>
                          <p class="text-text-muted text-ui-sm">
                            {tc().done} of {tc().total} done
                          </p>
                          <Meter value={tc().done} max={tc().total} label="Checklist completion" />
                        </Show>
                      )}
                    </Show>
                  </button>
                </Show>

                <Show when={!vendorsLocked()}>
                  <button
                    type="button"
                    onClick={() => props.onNavigate("vendors")}
                    class={cardLinkClass}
                  >
                    <Eyebrow>Vendors</Eyebrow>
                    <Show
                      when={vendorCountValue() !== null}
                      fallback={
                        <Show when={!vendorsRead.ended()} fallback={cardFailed("vendors")}>
                          <HollowCard>{sampleVendors()}</HollowCard>
                        </Show>
                      }
                    >
                      <Show
                        when={(vendorCountValue() ?? 0) > 0}
                        fallback={
                          <p class="text-text-muted text-ui-sm">No vendors yet — add your first.</p>
                        }
                      >
                        <p class="text-text text-ui-base">
                          <span class="text-gold-ink text-ui-lg font-semibold">
                            {vendorCountValue()}
                          </span>{" "}
                          {vendorCountValue() === 1 ? "vendor" : "vendors"} tracked
                        </p>
                      </Show>
                    </Show>
                  </button>
                </Show>

                <Show when={!budgetLocked()}>
                  <button
                    type="button"
                    onClick={() => props.onNavigate("budget")}
                    class={cardLinkClass}
                  >
                    <Eyebrow>Budget</Eyebrow>
                    <Show
                      when={spentSoFarMemo() !== null}
                      fallback={
                        <Show when={!budgetRead.ended()} fallback={cardFailed("budget")}>
                          <HollowCard>{sampleBudget()}</HollowCard>
                        </Show>
                      }
                    >
                      <Show
                        when={
                          (budget()?.budgetTotalMinor ?? data()?.profile?.budgetTotalMinor) != null
                        }
                        fallback={
                          <p class="text-text-muted text-ui-sm">
                            {(spentSoFarMemo() ?? 0) > 0
                              ? `${formatMinor(spentSoFarMemo()!, budgetCurrency())} tracked — set a total →`
                              : "No budget yet — add your first item."}
                          </p>
                        }
                      >
                        <p class="text-text text-ui-base">
                          <span class="text-gold-ink text-ui-lg font-semibold">
                            {formatMinor(spentSoFarMemo() ?? 0, budgetCurrency())}
                          </span>{" "}
                          <span class="text-text-muted">
                            of{" "}
                            {formatMinor(
                              (budget()?.budgetTotalMinor ?? data()?.profile?.budgetTotalMinor)!,
                              budgetCurrency(),
                            )}
                          </span>
                        </p>
                        {(() => {
                          const cap =
                            budget()?.budgetTotalMinor ?? data()?.profile?.budgetTotalMinor;
                          const spent = spentSoFarMemo() ?? 0;
                          return (
                            <Show when={cap != null}>
                              <Meter
                                value={spent}
                                max={cap!}
                                tone={spent > cap! ? "over" : "accent"}
                                label="Budget spend"
                              />
                              <Show when={spent > cap!}>
                                <p class="text-error text-ui-xs">Over budget</p>
                              </Show>
                            </Show>
                          );
                        })()}
                      </Show>
                      <Show when={upcomingPaymentsMemo().length > 0}>
                        <p class="text-text-muted text-ui-sm">
                          Next: {upcomingPaymentsMemo()[0]!.label}
                          <Show when={upcomingPaymentsMemo()[0]!.dueAt}>
                            {(dueAt) => (
                              <> · due {fmtAgendaDate(toLocalDateKey(dueAt()) ?? dueAt())}</>
                            )}
                          </Show>
                        </p>
                      </Show>
                    </Show>
                  </button>
                </Show>
              </div>
              <div class="overview-side">
                <RsvpChangesCard
                  weddingId={props.weddingId}
                  changes={rsvpChanges}
                  setChanges={setRsvpChanges}
                  onNavigate={props.onNavigate}
                />
                {byEvent(replySummary)}
                {guestsCard(householdCount, eventCount, () => data()?.profile?.guestCountEstimate)}
              </div>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
