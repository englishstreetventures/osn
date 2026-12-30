import Button from "@cire/ui/button";
import { controlClass } from "@shared/ui/ui/control";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Popover, PopoverContent, type PopoverProps, PopoverTrigger } from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import { createSignal, createUniqueId, For, Show, untrack } from "solid-js";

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

function parseIso(value: string | null): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIso(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, "0");
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

function formatLong(date: Date): string {
  return new Intl.DateTimeFormat("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

const short = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function monthGrid(cursor: Date): Date[] {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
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
  const drawn = (date: Date) => (props.words === "short" ? short.format(date) : formatLong(date));
  const selected = () => parseIso(props.value);

  const anchorDay = () => selected() ?? parseIso(props.opensOn ?? null) ?? startOfDay(new Date());

  const [cursor, setCursor] = createSignal(untrack(anchorDay));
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
      setFocusedIso(toIso(anchor));
      queueMicrotask(() => {
        gridRef
          ?.querySelector<HTMLButtonElement>('[data-focused="true"]')
          ?.focus({ focusVisible: true });
      });
    }
    setOpen(next);
  };

  const monthLabel = () =>
    new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" }).format(cursor());

  const commit = (date: Date) => {
    props.onChange(toIso(date));
    setOpen(false);
  };

  const showDay = (next: Date) => {
    if (next.getMonth() !== cursor().getMonth() || next.getFullYear() !== cursor().getFullYear()) {
      setCursor(new Date(next.getFullYear(), next.getMonth(), 1));
    }
    setFocusedIso(toIso(next));
  };

  const focusDay = (next: Date) => {
    showDay(next);
    queueMicrotask(() => {
      gridRef?.querySelector<HTMLButtonElement>('[data-focused="true"]')?.focus();
    });
  };

  const sameDayIn = (months: number): Date => {
    const base = parseIso(focusedIso()) ?? cursor();
    const last = new Date(base.getFullYear(), base.getMonth() + months + 1, 0).getDate();
    return new Date(base.getFullYear(), base.getMonth() + months, Math.min(base.getDate(), last));
  };

  const shiftMonth = (delta: number) => showDay(sameDayIn(delta));

  const moveFocus = (deltaDays: number) => {
    const base = parseIso(focusedIso()) ?? cursor();
    const next = new Date(base);
    next.setDate(base.getDate() + deltaDays);
    focusDay(next);
  };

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
        moveFocus(-(parseIso(focusedIso()) ?? cursor()).getDay());
        break;
      case "End":
        e.preventDefault();
        moveFocus(6 - (parseIso(focusedIso()) ?? cursor()).getDay());
        break;
      case "PageUp":
        e.preventDefault();
        focusDay(sameDayIn(-1));
        break;
      case "PageDown":
        e.preventDefault();
        focusDay(sameDayIn(1));
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        const focused = parseIso(focusedIso());
        if (focused) commit(focused);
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
          value={selected() ? formatLong(selected()!) : ""}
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
            aria-label={`${name()}${selected() ? `: ${formatLong(selected()!)}` : ", no date set"}`}
            disabled={props.disabled}
            render={(attrs) => <DateTrigger {...attrs} />}
          >
            <Show when={selected()} fallback={<span class="text-text-muted">Pick a date…</span>}>
              {(d) => <span>{drawn(d())}</span>}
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
                    <For each={monthGrid(cursor()).slice(week * 7, week * 7 + 7)}>
                      {(day) => {
                        const iso = toIso(day);
                        const inMonth = () => day.getMonth() === cursor().getMonth();
                        const isSelected = () => {
                          const s = selected();
                          return s ? sameDay(s, day) : false;
                        };
                        const isToday = () => sameDay(startOfDay(new Date()), day);
                        const isFocused = () => focusedIso() === iso;
                        return (
                          <button
                            type="button"
                            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the APG date-picker grid: CSS-grid rows of day buttons, not a `<table>`
                            role="gridcell"
                            data-focused={isFocused() ? "true" : undefined}
                            aria-label={formatLong(day)}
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
                                "text-text-muted opacity-40 hover:opacity-70":
                                  !isSelected() && !inMonth(),
                                "ring-gold-mark ring-1": isToday() && !isSelected(),
                              },
                            ]}
                          >
                            {day.getDate()}
                          </button>
                        );
                      }}
                    </For>
                  </div>
                )}
              </For>
            </div>

            <div class="flex items-center justify-between gap-2 pt-0.5">
              <Button
                variant="link"
                size="sm"
                type="button"
                onClick={() => commit(startOfDay(new Date()))}
              >
                Today
              </Button>
              <Show when={selected() && !props.required}>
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
