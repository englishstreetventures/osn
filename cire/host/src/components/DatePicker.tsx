import Button from "@cire/ui/button";
import { epochMilliseconds } from "@shared/temporal/now";
import { controlClass } from "@shared/ui/ui/control";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Popover, PopoverContent, type PopoverProps, PopoverTrigger } from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";

import { countedDay, DAY_MS, dayText, localDay, realDay } from "../lib/days";
import { optionalLabel } from "../lib/optional-label";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

function DateTrigger(props: SafeProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      class={controlClass(
        "form",
        "flex min-h-8.5 items-center justify-between gap-2 py-1 text-left",
      )}
    />
  );
}

function isOnItsLabel(button: HTMLButtonElement, press: Event | undefined): boolean {
  const target = press?.target;
  return target instanceof Node && [...button.labels].some((label) => label.contains(target));
}

const longDate = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const shortDate = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const monthAndYear = new Intl.DateTimeFormat("en-AU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const dayOf = (text: string | null): number | null => (text === null ? null : countedDay(text));

const today = (): number => countedDay(localDay(epochMilliseconds()))!;

const monthKey = (day: number): string => dayText(day).slice(0, 7);

const dayOfMonth = (day: number): number => Number(dayText(day).slice(-2));

const EPOCH_WEEKDAY = 4;

const weekdayOf = (day: number): number => (((day / DAY_MS + EPOCH_WEEKDAY) % 7) + 7) % 7;

function monthsOn(day: number, count: number): number {
  const [year, month] = monthKey(day).split("-") as [string, string];
  const first = countedDay(`${year}-${String(Number(month) + count).padStart(2, "0")}-01`);
  if (first === null) return day;
  for (let date = dayOfMonth(day); date > 28; date -= 1) {
    const same = realDay(`${monthKey(first)}-${date}`);
    if (same !== null) return same;
  }
  return first + (Math.min(dayOfMonth(day), 28) - 1) * DAY_MS;
}

function monthGrid(cursor: number): number[] {
  const first = cursor - (dayOfMonth(cursor) - 1) * DAY_MS;
  const start = first - weekdayOf(first) * DAY_MS;
  return Array.from({ length: 42 }, (_, i) => start + i * DAY_MS);
}

export default function DatePicker(props: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  /** Co-hosts see the date read-only (SettingsPanel's owner-only gate). */
  readOnly?: boolean;
  /** Disable the trigger while a save is in flight (mirrors SettingsPanel). */
  disabled?: boolean;
  /** `short` draws "30 Dec 2026", for a narrow field; its name stays the long date. */
  words?: "long" | "short";
  /** Marks the label "(optional)". */
  optional?: boolean;
  /** What the date is for, drawn under it and read with it. */
  hint?: string;
  /** What is wrong with the date, drawn under it and read with it. */
  errors?: readonly string[];
  /** The day whose month the calendar opens on while no date is set; today without it. */
  opensOn?: string | null;
  /** The date can be changed but not taken away. */
  required?: boolean;
}) {
  const name = () => (props.optional ? `${props.label} (optional)` : props.label);
  const selected = createMemo(() => dayOf(props.value));
  const wordsIn = (format: Intl.DateTimeFormat) => {
    const day = selected();
    return day === null ? null : format.format(day);
  };
  const selectedWords = () => wordsIn(longDate);
  const drawnWords = () => wordsIn(props.words === "short" ? shortDate : longDate);

  const anchorDay = () => selected() ?? dayOf(props.opensOn ?? null) ?? today();

  const [cursor, setCursor] = createSignal(untrack(anchorDay));
  const [todayMark, setTodayMark] = createSignal(today());
  const [open, setOpen] = createSignal(false);
  const [focusedIso, setFocusedIso] = createSignal<string | null>(null);
  let gridRef: HTMLDivElement | undefined;
  let trigger!: HTMLButtonElement;

  const onOpenChange: PopoverProps["onOpenChange"] = (next, details) => {
    // WARNING: a label's click presses the button it names, so a calendar shut by the press would open again on the click.
    if (!next && isOnItsLabel(trigger, details.event)) return;
    if (next) {
      const anchor = anchorDay();
      setCursor(anchor);
      setTodayMark(today());
      setFocusedIso(dayText(anchor));
      queueMicrotask(() => {
        gridRef
          ?.querySelector<HTMLButtonElement>('[data-focused="true"]')
          ?.focus({ focusVisible: true });
      });
    }
    setOpen(next);
  };

  const shownMonth = createMemo(() => monthKey(cursor()));
  const shownDays = createMemo(() => monthGrid(cursor()));
  const monthLabel = () => monthAndYear.format(cursor());
  const focusedDay = () => dayOf(focusedIso()) ?? cursor();

  const commit = (date: number) => {
    props.onChange(dayText(date));
    setOpen(false);
  };

  const showDay = (next: number) => {
    if (monthKey(next) !== monthKey(cursor())) setCursor(next);
    setFocusedIso(dayText(next));
  };

  const focusDay = (next: number) => {
    showDay(next);
    queueMicrotask(() => {
      gridRef?.querySelector<HTMLButtonElement>('[data-focused="true"]')?.focus();
    });
  };

  const shiftMonth = (delta: number) => showDay(monthsOn(focusedDay(), delta));

  const moveFocus = (deltaDays: number) => focusDay(focusedDay() + deltaDays * DAY_MS);

  const onGridKeyDown = (e: KeyboardEvent) => {
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        moveFocus(-1);
        break;
      case "ArrowRight":
        e.preventDefault();
        moveFocus(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveFocus(-7);
        break;
      case "ArrowDown":
        e.preventDefault();
        moveFocus(7);
        break;
      case "Home":
        e.preventDefault();
        moveFocus(-weekdayOf(focusedDay()));
        break;
      case "End":
        e.preventDefault();
        moveFocus(6 - weekdayOf(focusedDay()));
        break;
      case "PageUp":
        e.preventDefault();
        focusDay(monthsOn(focusedDay(), -1));
        break;
      case "PageDown":
        e.preventDefault();
        focusDay(monthsOn(focusedDay(), 1));
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        const focused = dayOf(focusedIso());
        if (focused !== null) commit(focused);
        break;
      }
    }
  };

  if (props.readOnly) {
    const labelId = createUniqueId();
    return (
      <div class="flex flex-col gap-1.5">
        <span id={labelId} class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
          {props.label}
        </span>
        <Input
          size="form"
          readonly
          aria-labelledby={labelId}
          value={selectedWords() ?? ""}
          placeholder="No date set"
        />
      </div>
    );
  }

  return (
    <Field
      label={props.optional ? optionalLabel(props.label) : props.label}
      hint={props.hint}
      errors={props.errors}
    >
      {(field) => (
        <Popover open={open()} onOpenChange={onOpenChange}>
          <PopoverTrigger
            ref={(el: HTMLButtonElement) => (trigger = el)}
            {...field}
            aria-label={`${name()}${selected() === null ? ", no date set" : `: ${selectedWords()}`}`}
            disabled={props.disabled}
            render={(attrs) => <DateTrigger {...attrs} />}
          >
            <Show when={drawnWords()} fallback={<span class="text-text-muted">Pick a date…</span>}>
              {(words) => <span>{words()}</span>}
            </Show>
            <svg
              class="text-gold-dim h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <rect x="3" y="4.5" width="18" height="16" rx="2" />
              <path d="M3 9h18M8 2.5v4M16 2.5v4" stroke-linecap="round" />
            </svg>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="start"
            flipAlign={false}
            sideOffset={8}
            initialFocus="none"
            focusRing={false}
            motion="menu-pop"
            variant="accent"
            padding="loose"
            container={trigger.closest("dialog") ?? undefined}
            class="flex max-h-(--available-height) w-64 max-w-[calc(100vw-16px)] flex-col gap-3 overflow-y-auto overscroll-contain max-[20rem]:gap-1"
          >
            <div class="flex items-center justify-between gap-2">
              <Button
                variant="quiet"
                size="icon"
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
              >
                <svg
                  class="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  aria-hidden="true"
                >
                  <path d="M15 6l-6 6 6 6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </Button>
              <span class="font-body text-text text-ui-sm tracking-ui-wide">{monthLabel()}</span>
              <Button
                variant="quiet"
                size="icon"
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
              >
                <svg
                  class="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  aria-hidden="true"
                >
                  <path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </Button>
            </div>

            <div
              role="grid"
              tabindex={-1}
              aria-label={monthLabel()}
              class="flex flex-col gap-1 outline-none"
              ref={gridRef}
              onKeyDown={onGridKeyDown}
            >
              {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the APG date-picker grid: CSS-grid rows of day buttons, not a `<table>` */}
              <div role="row" class="grid grid-cols-7 gap-1 max-[20rem]:gap-x-0">
                <For each={WEEKDAYS}>
                  {(wd) => (
                    <span
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the APG date-picker grid: CSS-grid rows of day buttons, not a `<table>`
                      role="columnheader"
                      class="font-body text-text-muted text-ui-xs tracking-ui-wider flex h-6 items-center justify-center uppercase max-[20rem]:tracking-normal"
                    >
                      {wd}
                    </span>
                  )}
                </For>
              </div>

              <For each={Array.from({ length: 6 }, (_, w) => w)}>
                {(week) => (
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the APG date-picker grid: CSS-grid rows of day buttons, not a `<table>`
                  <div role="row" class="grid grid-cols-7 gap-1 max-[20rem]:gap-x-0">
                    <For each={shownDays().slice(week * 7, week * 7 + 7)}>
                      {(day) => {
                        const iso = dayText(day);
                        const month = monthKey(day);
                        const inMonth = () => month === shownMonth();
                        const isSelected = () => selected() === day;
                        const isToday = () => todayMark() === day;
                        const isFocused = () => focusedIso() === iso;
                        return (
                          <button
                            type="button"
                            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the APG date-picker grid: CSS-grid rows of day buttons, not a `<table>`
                            role="gridcell"
                            data-focused={isFocused() ? "true" : undefined}
                            aria-label={longDate.format(day)}
                            aria-selected={isSelected() ? "true" : "false"}
                            aria-current={isToday() ? "date" : undefined}
                            tabindex={isFocused() ? 0 : -1}
                            onClick={() => commit(day)}
                            class={[
                              "text-ui-sm transition-ui-colors flex h-8 w-8 items-center justify-center rounded-sm tabular-nums duration-(--dur-fast) ease-(--ease-out) max-[20rem]:h-[min(2rem,12vw)] max-[20rem]:w-full max-[20rem]:text-[min(var(--text-ui-sm),7vw)]",
                              {
                                "bg-gold text-on-gold border-gold-mark border font-medium":
                                  isSelected(),
                                "text-text hover:bg-gold/15": !isSelected() && inMonth(),
                                "text-text-muted hover:bg-gold/15": !isSelected() && !inMonth(),
                                "ring-gold-mark ring-1": isToday() && !isSelected(),
                              },
                            ]}
                          >
                            {dayOfMonth(day)}
                          </button>
                        );
                      }}
                    </For>
                  </div>
                )}
              </For>
            </div>

            <div class="flex items-center justify-between gap-2 pt-0.5">
              <Button variant="link" size="sm" type="button" onClick={() => commit(today())}>
                Today
              </Button>
              <Show when={selected() !== null && !props.required}>
                <Button
                  variant="subtle"
                  size="sm"
                  type="button"
                  onClick={() => {
                    props.onChange(null);
                    setOpen(false);
                  }}
                >
                  Clear date
                </Button>
              </Show>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </Field>
  );
}
