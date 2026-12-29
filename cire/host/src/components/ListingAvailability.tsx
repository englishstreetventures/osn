import AvailabilityCalendar from "@cire/ui/availability-calendar";
import AvailabilityMark from "@cire/ui/availability-mark";
import Button from "@cire/ui/button";
import { createAutoSize } from "@cire/ui/lib/auto-size";
import { useAuth } from "@shared/rp-auth/solid";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { todayDate } from "@ui-sdk/solid/date";
import { createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import type { CoupleCalendar, EventAvailability } from "../lib/directory-store";
import { formatDay } from "../lib/event-display";
import HollowWait from "./HollowWait";

function openingMonth(calendar: CoupleCalendar): string {
  const today = todayDate();
  const next = calendar.events.find((event) => event.day >= today) ?? calendar.events[0];
  const day = next?.day ?? today;
  return (day > calendar.last ? calendar.last : day).slice(0, 7);
}

/**
 * A vendor's days in its opened listing: the couple's events the vendor has
 * marked, then the calendar, read as the listing opens.
 *
 * The event lines come with the directory page, so they show at once; the read
 * replaces them, since it is newer. Each is a button that turns the calendar
 * to its month and brings it into view, reading it again first when it didn't
 * load. A vendor who has marked nothing gets a line saying so in the calendar's
 * place: an empty calendar would read as a vendor free every day. The loading
 * state holds the calendar's height, and a shorter answer closes to its own, so
 * the centred dialog never jumps. Never changes a day. In its own chunk: only
 * an opened listing draws the calendar.
 */
export default function ListingAvailability(props: {
  weddingId: string;
  listingId: string;
  name: string;
  events: readonly EventAvailability[];
}) {
  const { authFetch } = useAuth();
  const [calendar, setCalendar] = createSignal<CoupleCalendar | null>(null);
  const [failed, setFailed] = createSignal(false);
  const [month, setMonth] = createSignal<string | null>(null);
  const size = createAutoSize();
  let frame: HTMLDivElement | undefined;

  const abort = new AbortController();
  onCleanup(() => abort.abort());

  async function read(url: string) {
    try {
      const res = await authFetch(url, { signal: abort.signal });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`availability ${res.status}`);
      const { availability } = (await res.json()) as { availability: CoupleCalendar };
      if (abort.signal.aborted) return;
      setMonth((shown) => shown ?? openingMonth(availability));
      setCalendar(availability);
    } catch (err) {
      if (abort.signal.aborted) return;
      if (isAuthExpired(err)) return redirectToLogin();
      setFailed(true);
    }
  }

  const url = () =>
    apiUrl(
      weddingPath(
        props.weddingId,
        `/directory/${encodeURIComponent(props.listingId)}/availability`,
      ),
    );
  const retry = () => {
    setFailed(false);
    void read(url());
  };

  const days = createMemo(
    () => new Map(calendar()?.days.map((day) => [day.date, day.status] as const)),
  );
  const marked = createMemo((): readonly EventAvailability[] => {
    const now = calendar();
    if (!now) return props.events;
    return now.events.flatMap((event) => {
      const status = days().get(event.day);
      return status ? [{ ...event, status }] : [];
    });
  });
  const ringed = createMemo(() =>
    (calendar()?.events ?? []).map((event) => ({ day: event.day, name: event.eventName })),
  );

  function show(day: string) {
    setMonth(day.slice(0, 7));
    if (failed()) retry();
    frame?.scrollIntoView({ block: "nearest" });
  }

  void read(url());

  return (
    <section class="flex flex-col gap-4">
      <h3 class="text-text text-ui-base font-medium">Availability</h3>

      <Show when={marked().length > 0}>
        <ul aria-label="Your events" class="flex list-none flex-col gap-2 p-0">
          <For each={marked()} keyed={(event) => event.eventId}>
            {(event) => (
              <li>
                <Button
                  variant="tile"
                  size="sm"
                  class="w-full justify-between text-left max-[20rem]:flex-col max-[20rem]:items-start"
                  onClick={() => show(event().day)}
                >
                  <span class="flex min-w-0 flex-col gap-0.5">
                    <span class="text-ui-sm truncate max-[20rem]:wrap-anywhere max-[20rem]:whitespace-normal">
                      {event().eventName}
                    </span>
                    <span class="text-text-muted font-normal">{formatDay(event().day)}</span>
                  </span>
                  <AvailabilityMark status={event().status} class="max-[20rem]:-mr-2" />
                  <span class="sr-only">, show in the calendar</span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <div
        ref={(el) => {
          frame = el;
          size.frame(el);
        }}
        class="scroll-m-4"
      >
        <div ref={size.content} class="flow-root">
          <Switch
            fallback={
              <div class="min-h-108">
                <HollowWait says="Loading calendar…">
                  <AvailabilityCalendar
                    label=""
                    days={new Map()}
                    first={`${todayDate().slice(0, 7)}-01`}
                    last={`${todayDate().slice(0, 4)}-12-31`}
                    headingLevel="h4"
                  />
                </HollowWait>
              </div>
            }
          >
            <Match when={failed()}>
              <Notice
                tone="danger"
                size="sm"
                alert
                action={<NoticeAction onClick={retry}>Try again</NoticeAction>}
              >
                This vendor's calendar didn't load.
              </Notice>
            </Match>
            <Match when={calendar()?.days.length === 0}>
              <p class="text-text-muted text-ui-sm leading-ui-snug wrap-anywhere">
                {props.name} hasn't marked any days yet.
              </p>
            </Match>
            <Match when={calendar()}>
              {(now) => (
                <AvailabilityCalendar
                  label={`${props.name}'s days`}
                  days={days()}
                  first={now().first}
                  last={now().last}
                  month={month() ?? undefined}
                  onMonthChange={setMonth}
                  events={ringed()}
                  headingLevel="h4"
                />
              )}
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  );
}
