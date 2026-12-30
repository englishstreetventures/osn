import AvailabilityCalendar from "@cire/ui/availability-calendar";
import { AVAILABILITY_WORD, AvailabilityDisc } from "@cire/ui/availability-mark";
import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import { GLASS_WORD } from "@cire/ui/lib/glass";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Fieldset } from "@shared/ui/ui/field";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";

import {
  type DayStatus,
  leftAloneWords,
  type OrgAvailability,
  type VendorCalendar,
} from "../lib/org-availability";
import { haptic } from "../lib/touch-feedback";
import HollowWait from "./HollowWait";
import { PANE_HEADING } from "./PaneParts";

const PICKS: ReadonlyArray<DayStatus | null> = [
  "available",
  "tentative",
  "booked",
  "blocked",
  null,
];

const wordOf = (status: DayStatus | null) => (status ? AVAILABILITY_WORD[status] : "Clear");

function countWords(count: number): string {
  if (count === 0) return "Nothing to save";
  return count === 1 ? "1 unsaved day" : `${count} unsaved days`;
}

function Marking(props: { availability: OrgAvailability; calendar: VendorCalendar }) {
  const [status, setStatus] = createSignal<DayStatus | null>("available");

  const count = () => props.availability.unsaved().size;
  const saving = () => props.availability.saving();
  const idle = () => (count() === 0 || saving() ? "true" : undefined);

  async function save() {
    const saved = await props.availability.save();
    haptic(saved ? "commit" : "reject");
    if (!saved) return;
    const { leftAlone } = saved;
    toast.success(
      leftAlone > 0 ? `Calendar saved. ${leftAloneWords(leftAlone)}` : "Calendar saved",
    );
  }

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <p class="text-text text-ui-base leading-ui-normal">
          Couples see whether you're free on each of their event days.
        </p>
        <p class="text-text-muted text-ui-sm leading-ui-snug">
          Booked and blocked days both show as Unavailable.
        </p>
      </div>

      <Show when={props.calendar.listed !== "live"}>
        <Notice tone="info" size="sm">
          Your listing is a draft, so couples can't see this calendar until it's live.
        </Notice>
      </Show>

      <Fieldset legend="Mark days as">
        <div class="flex flex-wrap gap-2">
          <For each={PICKS}>
            {(pick) => (
              <Button
                variant="glass"
                aria-pressed={status() === pick ? "true" : "false"}
                aria-label={wordOf(pick)}
                onClick={() => setStatus(pick)}
              >
                <AvailabilityDisc status={pick} />
                <span class={GLASS_WORD} data-label={wordOf(pick)}>
                  {wordOf(pick)}
                </span>
              </Button>
            )}
          </For>
        </div>
        <p class="text-text-muted text-ui-sm leading-ui-snug">
          {status() === null
            ? "Press a day to clear it, or a weekday's name to clear every one in the month."
            : "Press a day to mark it, and again to clear it. A weekday's name marks every unmarked one in the month."}
        </p>
      </Fieldset>

      <AvailabilityCalendar
        label="Your days"
        days={props.availability.days()}
        first={props.calendar.first}
        last={props.calendar.last}
        paint={{
          status: status(),
          unsaved: props.availability.unsaved(),
          onChange: props.availability.change,
        }}
      />

      <Show when={props.availability.saveProblem()}>
        {(problem) => (
          <Notice tone="danger" size="sm" alert>
            {problem()}
          </Notice>
        )}
      </Show>

      <div class="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          aria-disabled={idle()}
          aria-busy={saving() ? "true" : undefined}
          onClick={() => void save()}
        >
          {saving() ? "Saving…" : "Save calendar"}
        </Button>
        <Button variant="quiet" aria-disabled={idle()} onClick={() => props.availability.discard()}>
          Discard
        </Button>
        <span class="text-text-muted text-ui-sm flex items-center gap-2">
          <Show when={count() > 0}>
            <span
              aria-hidden="true"
              class="rounded-ui-hair border-text-muted size-3.5 border border-dashed"
            />
          </Show>
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- `<output>` means the result of a calculation and is form-associated; this is a count that changes as days are marked. */}
          <span role="status">{countWords(count())}</span>
        </span>
      </div>
    </div>
  );
}

const NOTHING_MARKED: OrgAvailability = {
  read: () => undefined,
  loading: () => true,
  problem: () => null,
  days: () => new Map(),
  unsaved: () => new Set(),
  saving: () => false,
  saveProblem: () => null,
  change: () => {},
  discard: () => {},
  save: async () => null,
  refresh: () => {},
};

function MarkingOutline() {
  const first = epochMillisecondsToIso(epochMilliseconds()).slice(0, 10);
  const last = `${Number(first.slice(0, 4)) + 1}-12-31`;
  return (
    <Marking
      availability={NOTHING_MARKED}
      calendar={{ state: "open", listed: "live", first, last, days: [] }}
    />
  );
}

/**
 * An organisation's calendar: pick what days are, press the days or a weekday
 * heading, and save them all at once.
 *
 * It draws the org view's shared read (`OrgAvailability`), which also holds the
 * unsaved days, so they are here when the vendor comes back from another pane.
 * With no listing there is nothing to mark, and a claim awaiting confirmation
 * is not the organisation's to mark yet: each says so in the calendar's place.
 * In its own chunk: only this view draws the calendar.
 */
export default function AvailabilityPanel(props: {
  orgName: string;
  availability: OrgAvailability;
  onListing: () => void;
}) {
  const calendar = () => props.availability.read();
  const open = createMemo(() => {
    const now = calendar();
    return now?.state === "open" ? now : null;
  });

  return (
    <Card>
      <h2 class={PANE_HEADING}>{props.orgName}</h2>

      <Show when={props.availability.problem()}>
        {(problem) => (
          <Notice
            tone="danger"
            size="sm"
            alert
            action={
              <NoticeAction onClick={() => props.availability.refresh()}>Try again</NoticeAction>
            }
          >
            {problem()}
          </Notice>
        )}
      </Show>

      <Switch>
        <Match when={calendar() === undefined && props.availability.loading()}>
          <HollowWait says="Loading calendar…">
            <MarkingOutline />
          </HollowWait>
        </Match>
        <Match when={calendar() === null}>
          <EmptyState
            title="There is no listing yet"
            description="A calendar belongs to a listing in the directory. Once there is one, its days can be marked here."
            action={
              <Button variant="outline" onClick={() => props.onListing()}>
                Open the listing
              </Button>
            }
          />
        </Match>
        <Match when={calendar()?.state === "awaiting_confirmation"}>
          <Notice tone="info">
            <span class="wrap-anywhere">
              Awaiting confirmation. We check every claim by hand before {props.orgName} takes over
              this listing. You can mark its days once that's done.
            </span>
          </Notice>
        </Match>
        <Match when={open()}>
          {(now) => <Marking availability={props.availability} calendar={now()} />}
        </Match>
      </Switch>
    </Card>
  );
}
