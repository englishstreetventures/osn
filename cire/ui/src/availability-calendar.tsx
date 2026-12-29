import { dynamic, type JSX } from "@solidjs/web";
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  type CalendarGridCell,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  type CalendarValue,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/solid/calendar";
import { formatDate, todayDate } from "@ui-sdk/solid/date";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import AvailabilityMark, {
  AVAILABILITY_WORD,
  AvailabilityDisc,
  type AvailabilityStatus,
} from "./availability-mark";
import { buttonClass, buttonLook } from "./button";

/** One day's new status, or `null` to clear it. */
export interface AvailabilityChange<S extends AvailabilityStatus = AvailabilityStatus> {
  date: string;
  status: S | null;
  /**
   * What the day showed, on a change from a weekday heading. The reader pressed
   * no single day, so the change is only for a day that still holds that.
   */
  from?: S | null | undefined;
}

/** What the reader has on a day, by name. */
export interface AvailabilityEvent {
  day: string;
  name: string;
}

/** Marking: the picked status, the days not saved yet, and where a press's changes go. */
export interface AvailabilityPaint<S extends AvailabilityStatus = AvailabilityStatus> {
  status: S | null;
  unsaved: ReadonlySet<string>;
  onChange: (changes: AvailabilityChange<S>[]) => void;
}

export interface AvailabilityCalendarProps<S extends AvailabilityStatus = AvailabilityStatus> {
  /** Names the calendar: whose days they are. */
  label: string;
  days: ReadonlyMap<string, S>;
  /** The first and last days that hold marks; the calendar turns no further. */
  first: string;
  last: string;
  /** The month shown, `YYYY-MM`. Left out, the calendar starts on today's and turns itself. */
  month?: string;
  onMonthChange?: (month: string) => void;
  events?: readonly AvailabilityEvent[];
  paint?: AvailabilityPaint<S>;
  /** The month's heading level: one under the heading the calendar sits in. `h3` by default. */
  headingLevel?: "h3" | "h4";
  class?: string;
}

const LOCALE = "en-AU";
const COLUMNS = 7;

const DAY_LABEL = {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
} as const satisfies Intl.DateTimeFormatOptions;

const WASH = {
  available:
    "base:bg-[color:color-mix(in_srgb,var(--status-yes,var(--ui-accent))_16%,transparent)]",
  tentative:
    "base:bg-[color:color-mix(in_srgb,var(--status-maybe,var(--ui-accent-soft))_16%,transparent)]",
  unavailable: "base:bg-ui-danger/10",
  booked: "base:bg-ui-danger/10",
  blocked: "base:bg-ui-ink-secondary/10",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const CELL =
  "base:rounded-ui-sm base:border base:p-0 base:text-center base:font-ui-body base:text-ui-sm base:tabular-nums " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-1 base:focus-visible:outline-ui-focus " +
  "base:data-disabled:text-ui-ink-secondary";

const PRESSABLE =
  "base:cursor-pointer base:touch-manipulation base:data-disabled:cursor-default base:select-none " +
  "base:transition-[background-color,border-color] base:duration-(--dur-fast,100ms) base:ease-out " +
  "not-data-disabled:hover:base:border-ui-accent";

const HEAD =
  "base:p-0 base:pb-1 base:font-ui-body base:text-ui-xs base:font-normal base:text-ui-ink-secondary " +
  "base:max-[20rem]:text-[min(var(--text-ui-xs),4.4vw)]";

const HEAD_WORD = "base:tracking-ui-wider base:uppercase base:max-[20rem]:tracking-normal";

const HEAD_BUTTON =
  "base:flex base:h-8 base:w-full base:cursor-pointer base:touch-manipulation base:items-center base:justify-center " +
  `base:rounded-ui-sm base:border base:font-medium ${buttonLook({ variant: "quiet", size: "sm" }).variant} ` +
  "base:transition-[color,border-color] base:duration-(--dur-fast,100ms) base:ease-out " +
  "base:aria-disabled:cursor-not-allowed base:aria-disabled:opacity-40 " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-1 base:focus-visible:outline-ui-focus";

const ROW_HEIGHT = "base:[&_td]:h-12 @4xl/calendar:base:[&_td]:h-16";

const nameList = new Intl.ListFormat(LOCALE, { type: "conjunction" });

function pressedDay(before: readonly string[], after: CalendarValue): string | undefined {
  if (!Array.isArray(after)) return undefined;
  const next = new Set(after.filter((date) => typeof date === "string"));
  for (const date of before) if (!next.delete(date)) return date;
  return next.values().next().value;
}

function headingChanges<S extends AvailabilityStatus>(
  dates: readonly string[],
  days: ReadonlyMap<string, S>,
  status: S | null,
): AvailabilityChange<S>[] {
  if (status !== null) {
    const unmarked = dates.filter((date) => !days.has(date));
    if (unmarked.length > 0) return unmarked.map((date) => ({ date, status, from: null }));
  }
  return dates.flatMap((date) => {
    const from = days.get(date);
    return from && (status === null || from === status) ? [{ date, status: null, from }] : [];
  });
}

function Chevron(props: { d: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class="base:size-4"
    >
      <path d={props.d} />
    </svg>
  );
}

/**
 * A month of a vendor's days, each with its availability mark, on UI SDK's
 * headless calendar: one tab stop for the days, arrows between them, Page Up
 * and Page Down for the month, and the month's name read out as it turns.
 *
 * Two uses:
 *
 * - **Reading** (no `paint`). The days can be reached and read, not pressed.
 *   `events` rings the reader's own days and names them; the tab stop lands on
 *   the month's first one. A legend over the grid names every mark.
 * - **Marking** (`paint`). A press on a day gives it the picked status, or
 *   clears it when it holds that status. A press on a weekday heading marks
 *   the shown month's days with no mark under it, never one that holds another
 *   status; when none is unmarked it clears the ones that hold the picked
 *   status. With `null` picked, both clear. Each change from a heading carries
 *   `from`, what the day showed, so whoever saves it can leave a day alone that
 *   has been given another mark since. The headings are one tab stop with
 *   arrows between them, and each says what it would do.
 *
 * The caller owns the marks: the component reports the days a press changes and
 * draws what it is given back. `days` holds a mark for each
 * marked day, so a day left out reads "not marked". Every day is a plain
 * `YYYY-MM-DD` and never passes through a local-time `Date`.
 *
 * Weeks start on Sunday, as the host's `DatePicker` does, and every month
 * holds six rows, so turning it moves nothing under the grid.
 */
export default function AvailabilityCalendar<S extends AvailabilityStatus = AvailabilityStatus>(
  props: AvailabilityCalendarProps<S>,
): JSX.Element {
  const headingId = createUniqueId();
  const MonthHeading = dynamic(() => props.headingLevel ?? "h3");
  const [stop, setStop] = createSignal(0);
  const [turned, setTurned] = createSignal(todayDate().slice(0, 7));
  const inRange = (date: string) => date >= props.first && date <= props.last;

  const eventsOn = createMemo(() => {
    const byDay = new Map<string, string[]>();
    for (const event of props.events ?? []) {
      byDay.set(event.day, [...(byDay.get(event.day) ?? []), event.name]);
    }
    return byDay;
  });
  const chosen = createMemo(() => {
    const month = props.month ?? turned();
    const dates = [...(props.paint ? props.days : eventsOn()).keys()].filter(
      (date) => date.startsWith(month) && inRange(date),
    );
    dates.sort();
    return dates;
  });

  const dayLabel = (date: string) => {
    const mark = props.days.get(date);
    const said = [
      formatDate(date, LOCALE, DAY_LABEL),
      ...(inRange(date) ? [mark ? AVAILABILITY_WORD[mark] : "not marked"] : []),
    ];
    if (props.paint?.unsaved.has(date)) said.push("not saved");
    const events = eventsOn().get(date);
    if (events) said.push(`your ${nameList.format(events)}`);
    return said.join(", ");
  };

  const dayClass = (date: string) => {
    const mark = inRange(date) ? props.days.get(date) : undefined;
    const edge = eventsOn().has(date)
      ? "base:border-2 base:border-ui-accent-ink"
      : props.paint?.unsaved.has(date)
        ? "base:border-dashed base:border-ui-ink-secondary"
        : mark || !inRange(date)
          ? "base:border-transparent"
          : "base:border-ui-hairline";
    return `${CELL} ${mark ? WASH[mark] : ""} ${edge} ${props.paint ? PRESSABLE : ""}`;
  };

  function press(value: CalendarValue) {
    const paint = props.paint;
    const date = pressedDay(chosen(), value);
    if (!paint || date === undefined) return;
    const held = props.days.get(date) ?? null;
    const status = held === paint.status ? null : paint.status;
    if (status !== held) paint.onChange([{ date, status }]);
  }

  function moveStop(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    const to = {
      ArrowLeft: Math.max(0, stop() - 1),
      ArrowRight: Math.min(COLUMNS - 1, stop() + 1),
      Home: 0,
      End: COLUMNS - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setStop(to);
    event.currentTarget
      .closest("tr")
      ?.querySelectorAll<HTMLButtonElement>("button")
      .item(to)
      .focus();
  }

  const weekdayButton = (
    paint: () => AvailabilityPaint<S>,
    index: number,
    weekday: { label: string; name: string },
    weeks: () => CalendarGridCell[][],
  ) => {
    const changes = createMemo(() =>
      headingChanges(
        weeks()
          .map((week) => week[index]!)
          .filter((cell) => !cell.outside && inRange(cell.date))
          .map((cell) => cell.date),
        props.days,
        paint().status,
      ),
    );
    const does = () => {
      const [first] = changes();
      const status = paint().status;
      if (!first) return status === null ? "nothing to clear" : "nothing to mark";
      if (first.status !== null) return `mark as ${AVAILABILITY_WORD[first.status]}`;
      return status === null ? "clear" : `clear ${AVAILABILITY_WORD[status]}`;
    };
    return (
      <button
        type="button"
        class={HEAD_BUTTON}
        tabindex={stop() === index ? 0 : -1}
        aria-label={`${weekday.name}s: ${does()}`}
        aria-disabled={changes().length === 0 ? "true" : undefined}
        onFocus={() => setStop(index)}
        onKeyDown={moveStop}
        onClick={() => {
          if (changes().length > 0) paint().onChange(changes());
        }}
      >
        {weekday.label}
      </button>
    );
  };

  return (
    <Calendar
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- `Calendar` draws its own root element; the role only names it as a set
      role="group"
      aria-label={props.label}
      class={`base:@container/calendar base:flex base:min-w-0 base:flex-col base:gap-3${
        props.class ? ` ${props.class}` : ""
      }`}
      mode="multiple"
      value={chosen()}
      onValueChange={press}
      readOnly={!props.paint}
      month={props.month ?? turned()}
      onMonthChange={(month) => {
        setTurned(month);
        props.onMonthChange?.(month);
      }}
      min={props.first}
      max={props.last}
      locale={LOCALE}
      weekStartsOn={0}
      fixedWeeks
      showOutsideDays={false}
    >
      <div class="base:flex base:items-center base:justify-between base:gap-3">
        <CalendarHeading
          id={headingId}
          render={(heading) => (
            <MonthHeading
              {...heading}
              class="base:font-ui-body base:text-ui-base base:leading-ui-tight base:font-medium base:text-ui-ink"
            >
              {heading.children}
            </MonthHeading>
          )}
        />
        <div class="base:flex base:gap-2">
          <CalendarPrevious class={buttonClass({ variant: "quiet", size: "icon" })}>
            <Chevron d="M15 6l-6 6 6 6" />
          </CalendarPrevious>
          <CalendarNext class={buttonClass({ variant: "quiet", size: "icon" })}>
            <Chevron d="M9 6l6 6-6 6" />
          </CalendarNext>
        </div>
      </div>

      <Show when={!props.paint}>
        <div class="base:flex base:flex-col base:gap-1.5 base:font-ui-body base:text-ui-xs base:text-ui-ink-secondary">
          <ul class="base:flex base:list-none base:flex-wrap base:gap-x-3 base:gap-y-1.5 base:p-0">
            <For each={["available", "tentative", "unavailable"] as const}>
              {(status) => (
                <li class="base:flex base:items-center base:gap-1.5">
                  <AvailabilityDisc status={status} />
                  {AVAILABILITY_WORD[status]}
                </li>
              )}
            </For>
            <Show when={eventsOn().size > 0}>
              <li class="base:flex base:items-center base:gap-1.5">
                <span
                  aria-hidden="true"
                  class="base:size-4 base:rounded-ui-hair base:border-2 base:border-ui-accent-ink"
                />
                Your event
              </li>
            </Show>
          </ul>
          <p class="base:leading-ui-snug">A day with no mark hasn't been filled in.</p>
        </div>
      </Show>

      <CalendarGrid class="base:-mx-1 base:w-[calc(100%+0.5rem)] base:table-fixed base:border-separate base:border-spacing-1">
        {(grid) => (
          <>
            <CalendarWeekdays>
              {(index) => (
                <CalendarWeekday index={index} class={props.paint ? HEAD : `${HEAD} ${HEAD_WORD}`}>
                  {(weekday) => (
                    <Show when={props.paint} fallback={weekday.label}>
                      {(paint) => weekdayButton(paint, index, weekday, () => grid.weeks)}
                    </Show>
                  )}
                </CalendarWeekday>
              )}
            </CalendarWeekdays>
            <CalendarWeeks class={ROW_HEIGHT}>
              {(cell) => (
                <CalendarDay
                  value={cell.date}
                  aria-label={dayLabel(cell.date)}
                  data-status={props.days.get(cell.date)}
                  data-event={eventsOn().has(cell.date) ? "" : undefined}
                  data-unsaved={props.paint?.unsaved.has(cell.date) ? "" : undefined}
                  class={dayClass(cell.date)}
                >
                  {(day) => (
                    <span class="base:flex base:h-full base:flex-col base:items-center base:justify-center base:gap-1">
                      <span
                        class={
                          day.today
                            ? "base:font-medium base:leading-none base:text-ui-accent-ink base:underline base:underline-offset-4"
                            : "base:leading-none"
                        }
                      >
                        {day.label}
                      </span>
                      <Show when={inRange(cell.date) && props.days.get(cell.date)}>
                        {(status) => (
                          <>
                            <span class="base:inline-flex @4xl/calendar:base:hidden">
                              <AvailabilityDisc status={status()} />
                            </span>
                            <span class="base:hidden @4xl/calendar:base:inline-flex">
                              <AvailabilityMark status={status()} />
                            </span>
                          </>
                        )}
                      </Show>
                    </span>
                  )}
                </CalendarDay>
              )}
            </CalendarWeeks>
          </>
        )}
      </CalendarGrid>
    </Calendar>
  );
}
