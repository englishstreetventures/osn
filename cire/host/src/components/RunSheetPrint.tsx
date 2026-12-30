import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { createMemo, For, onCleanup, Show, untrack } from "solid-js";

import { clockLabel, guestOrder } from "../lib/event-guest-details";
import { mentionName, segments, UNNAMED_MENTION } from "../lib/mentions";
import {
  type Day,
  daysOf,
  endDay,
  eventNamesOf,
  linkedPhrase,
  placeOf,
  type Row,
  sharedZone,
  zoneLine,
} from "../lib/run-sheet-days";
import { isReadableZone, zonedTime } from "../lib/run-sheet-display";
import type { RunSheet, RunSheetEventItem, RunSheetTaskItem } from "../lib/run-sheet-store";
import { browserTimeZone } from "../lib/timezones";

type NameOf = (hostId: string) => string | null;

function moment(at: number, zone: string): string {
  const on = zonedTime(epochMillisecondsToIso(at), zone)!;
  return `${on.time} ${on.zone} on ${on.day} ${on.date.slice(0, 4)}`;
}

function heldBy(task: RunSheetTaskItem, nameOf: NameOf): string {
  const names = task.assigneeHostIds.flatMap((hostId) => nameOf(hostId) ?? []);
  const nameless = task.assigneeHostIds.length - names.length;
  if (nameless > 0) names.push(nameless === 1 ? UNNAMED_MENTION : `${nameless} co-hosts`);
  return names.join(", ");
}

const FOOT = "--run-sheet-foot";

const cssString = (text: string): string =>
  `"${text.replaceAll(/\s+/g, " ").replaceAll(/["\\]/g, "\\$&")}"`;

/**
 * The run sheet on paper: what the screen shows, as black-on-white tables a
 * coordinator carries through the day. It is drawn into the document only
 * while the page prints, so it says the time it was drawn as the time it was
 * printed, beside the time the sheet was read. The two can be hours apart.
 *
 * A page is handed on, so nobody on it is "you": the reader is named as anyone
 * is, and an `own` page says whose tasks it holds and that it is not the whole
 * day. "Coming up" is left off, since it is only true for the moment.
 *
 * Each page's foot names the wedding and that time again, for a page that has
 * come loose from the first. It is a property on `<html>`, which is where a
 * printed page's own margins read from, and it goes with the component.
 *
 * Both times are on the day's own clock when every timed row shares one zone
 * this browser can read, and on the browser's when not.
 */
export default function RunSheetPrint(props: { sheet: RunSheet; weddingName: string }) {
  const printedAt = epochMilliseconds();
  const days = createMemo(() => daysOf(props.sheet.items));
  const eventNames = createMemo(() => eventNamesOf(props.sheet.items));
  const nameOf: NameOf = (hostId) =>
    mentionName(props.sheet.people.find((person) => person.hostId === hostId));
  const reader = () => {
    const { viewerHostId } = props.sheet;
    return (viewerHostId === null ? null : nameOf(viewerHostId)) ?? "one co-host";
  };
  const clock = createMemo(() => {
    const zone = sharedZone(days());
    return zone !== null && isReadableZone(zone) ? zone : browserTimeZone();
  });

  const foot = () => {
    const { readAt, scope } = props.sheet;
    const said =
      readAt === undefined
        ? `printed at ${moment(printedAt, clock())}`
        : `as it stood at ${moment(readAt, clock())}`;
    const part = scope === "own" ? " · not the whole day" : "";
    return `${props.weddingName} · Run sheet ${said}${part}`;
  };
  document.documentElement.style.setProperty(FOOT, cssString(untrack(foot)));
  onCleanup(() => document.documentElement.style.removeProperty(FOOT));

  return (
    <article class="run-sheet-print">
      <h1>{props.weddingName}</h1>
      <p>Run sheet</p>
      <Show when={props.sheet.scope === "own"}>
        <p class="run-sheet-print-strong">
          {`Only the tasks given to ${reader()} and their events, not the whole day.`}
        </p>
      </Show>
      <p>
        <Show when={props.sheet.readAt}>
          {(readAt) => (
            <>
              <span class="run-sheet-print-strong">
                {`As it stood at ${moment(readAt(), clock())}.`}
              </span>{" "}
            </>
          )}
        </Show>
        {`Printed at ${moment(printedAt, clock())}. This is a snapshot: later changes are not on it.`}
      </p>
      <For each={days()}>
        {(day) => <DayTable day={day} eventNames={eventNames()} nameOf={nameOf} />}
      </For>
    </article>
  );
}

function DayTable(props: { day: Day; eventNames: ReadonlyMap<string, string>; nameOf: NameOf }) {
  const mixed = () => props.day.zones.length > 1;
  return (
    <section>
      <table>
        <colgroup>
          <col class="run-sheet-print-time" />
          <col />
          <col class="run-sheet-print-who" />
        </colgroup>
        <thead>
          <tr>
            <td colspan={3}>
              <h2>{props.day.heading}</h2>
              <Show when={zoneLine(props.day)}>{(line) => <p>{line()}</p>}</Show>
            </td>
          </tr>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">What</th>
            <th scope="col">Who</th>
          </tr>
        </thead>
        <tbody>
          <For each={props.day.rows}>
            {(row, index) => (
              <tr
                data-print-row={row.item.id}
                data-kind={row.item.kind}
                data-before-event={props.day.rows[index() + 1]?.item.kind === "event" || undefined}
                data-done={(row.item.kind === "task" && row.item.status === "done") || undefined}
              >
                <td>
                  <Times row={row} showZone={mixed()} />
                </td>
                {row.item.kind === "event" ? (
                  <EventCell event={row.item} />
                ) : (
                  <TaskCells
                    task={row.item}
                    linked={linkedPhrase(row.item, props.eventNames)}
                    nameOf={props.nameOf}
                  />
                )}
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </section>
  );
}

function Times(props: { row: Row; showZone: boolean }) {
  return (
    <Show when={props.row.when}>
      {(when) => (
        <>
          <p class="run-sheet-print-title">{when().time}</p>{" "}
          <Show when={props.row.until}>
            {(until) => (
              <p>
                {`to ${until().time}`}
                <Show when={endDay(props.row)}>{(day) => <> {day()}</>}</Show>
              </p>
            )}
          </Show>{" "}
          <Show when={props.showZone}>
            <p>{when().zone}</p>
          </Show>
        </>
      )}
    </Show>
  );
}

function EventCell(props: { event: RunSheetEventItem }) {
  const runOfShow = createMemo(() =>
    guestOrder(props.event.runOfShow, props.event.startAt, props.event.timezone),
  );
  return (
    <td colspan={2}>
      <svg role="img" aria-label="Event" viewBox="0 0 12 12" fill="currentColor">
        <path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" />
      </svg>
      <p class="run-sheet-print-title">{props.event.name}</p>
      <Show when={placeOf(props.event)}>{(place) => <p>{place()}</p>}</Show>
      <Show when={runOfShow().length > 0}>
        <ol aria-label={`Run of show for ${props.event.name}`}>
          <For each={runOfShow()}>
            {(line) => (
              <li>
                <span>{clockLabel(line.time)}</span>{" "}
                <span>{`${line.label}${line.afterMidnight ? " (after midnight)" : ""}`}</span>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </td>
  );
}

function TaskCells(props: { task: RunSheetTaskItem; linked: string | null; nameOf: NameOf }) {
  const done = () => props.task.status === "done";
  const state = () =>
    [done() && "Done", props.task.eventRemoved && "Event removed"].filter(Boolean).join(" · ");
  return (
    <>
      <td>
        <svg
          role={done() ? undefined : "img"}
          aria-label={done() ? undefined : "To do"}
          aria-hidden={done() ? "true" : undefined}
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
        >
          <rect x="0.75" y="0.75" width="10.5" height="10.5" rx="1" />
          <Show when={done()}>
            <path d="m3 6.25 2.25 2.25L9.25 3.75" stroke-width="1.75" />
          </Show>
        </svg>
        <p class="run-sheet-print-title">{props.task.title}</p>
        <Show when={state()}>{(words) => <p class="run-sheet-print-strong">{words()}</p>}</Show>
        <Show when={props.linked}>{(phrase) => <p>{phrase()}</p>}</Show>
        <Show when={props.task.notes}>
          {(notes) => (
            <p class="run-sheet-print-notes">
              <For each={segments(notes())}>
                {(segment) =>
                  segment.kind === "text" ? (
                    segment.text
                  ) : (
                    <span class="run-sheet-print-strong">
                      {props.nameOf(segment.hostId) ?? UNNAMED_MENTION}
                    </span>
                  )
                }
              </For>
            </p>
          )}
        </Show>
      </td>
      <td>
        <Show
          when={props.task.assigneeHostIds.length > 0}
          fallback={
            <Show when={!done()}>
              <p class="run-sheet-print-strong">Nobody yet</p>
            </Show>
          }
        >
          <p>{heldBy(props.task, props.nameOf)}</p>
        </Show>
      </td>
    </>
  );
}
