import AvailabilityCalendar, { type AvailabilityChange } from "@cire/ui/availability-calendar";
import AvailabilityMark, {
  AVAILABILITY_WORD,
  type AvailabilityStatus,
} from "@cire/ui/availability-mark";
import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/AvailabilityCalendar", layout: "padded" as const };

const WINDOW = { first: "2026-12-07", last: "2029-12-08" };

const VENDOR_DAYS: ReadonlyArray<[string, AvailabilityStatus]> = [
  ["2027-02-06", "available"],
  ["2027-02-12", "tentative"],
  ["2027-02-14", "booked"],
  ["2027-02-20", "blocked"],
  ["2027-02-21", "blocked"],
];

const COUPLE_DAYS: ReadonlyArray<[string, AvailabilityStatus]> = [
  ["2027-02-06", "available"],
  ["2027-02-12", "tentative"],
  ["2027-02-14", "unavailable"],
  ["2027-02-20", "unavailable"],
];

const EVENTS = [
  { day: "2027-02-12", name: "Mehndi" },
  { day: "2027-02-14", name: "Ceremony" },
  { day: "2027-02-14", name: "Reception" },
  { day: "2027-02-27", name: "Brunch" },
];

function BothRamps(props: { basis?: string; children: () => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={["dark", "light"] as const satisfies readonly CireTheme[]}>
        {(theme) => (
          <div
            class={`rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 flex-col gap-5 border p-5 ${props.basis ?? "basis-96"}`}
            style={cireStyle(theme)}
          >
            <Eyebrow>cire · {theme}</Eyebrow>
            {props.children()}
          </div>
        )}
      </For>
    </div>
  );
}

function Marking(props: { status: AvailabilityStatus | null }) {
  const [days, setDays] = createSignal<ReadonlyMap<string, AvailabilityStatus>>(
    new Map(VENDOR_DAYS),
  );
  const [unsaved, setUnsaved] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [month, setMonth] = createSignal("2027-02");
  const change = (changes: AvailabilityChange[]) => {
    setDays((held) => {
      const next = new Map(held);
      for (const { date, status } of changes) {
        if (status === null) next.delete(date);
        else next.set(date, status);
      }
      return next;
    });
    setUnsaved((held) => new Set([...held, ...changes.map(({ date }) => date)]));
  };
  return (
    <AvailabilityCalendar
      label="Your days"
      {...WINDOW}
      days={days()}
      month={month()}
      onMonthChange={setMonth}
      paint={{ status: props.status, unsaved: unsaved(), onChange: change }}
    />
  );
}

function Reading(props: { events: boolean }) {
  const [month, setMonth] = createSignal("2027-02");
  return (
    <AvailabilityCalendar
      label="Rosewood Barn's days"
      {...WINDOW}
      days={new Map(COUPLE_DAYS)}
      month={month()}
      onMonthChange={setMonth}
      events={props.events ? EVENTS : []}
    />
  );
}

/** The five marks, each a disc, a glyph and its word. */
export const Marks = () => (
  <BothRamps>
    {() => (
      <div class="flex flex-col items-start gap-3">
        <For each={["available", "tentative", "unavailable", "booked", "blocked"] as const}>
          {(status) => <AvailabilityMark status={status} />}
        </For>
      </div>
    )}
  </BothRamps>
);

/** What a couple reads: their event days ringed, and the marks' legend. */
export const ReadingEvents = () => <BothRamps>{() => <Reading events />}</BothRamps>;

/** Reading, with no event to ring. */
export const ReadingNoEvents = () => <BothRamps>{() => <Reading events={false} />}</BothRamps>;

/** From 56rem each marked day writes its word. */
export const Wide = () => (
  <BothRamps basis="basis-full">{() => <Marking status="booked" />}</BothRamps>
);

interface MarkingArgs extends StoryArgs {
  status: string;
}

const PICKED = new Map<string, AvailabilityStatus | null>([
  [AVAILABILITY_WORD.available, "available"],
  [AVAILABILITY_WORD.tentative, "tentative"],
  [AVAILABILITY_WORD.booked, "booked"],
  [AVAILABILITY_WORD.blocked, "blocked"],
  ["Clear", null],
]);

/** What a vendor presses: a day, or a weekday heading for the days under it with no mark. */
export const Playground: Story<MarkingArgs> = {
  args: { status: "Available" },
  controls: { status: { kind: "select", options: [...PICKED.keys()] } },
  render: (args) => (
    <BothRamps>{() => <Marking status={PICKED.get(args.status) ?? null} />}</BothRamps>
  ),
};
