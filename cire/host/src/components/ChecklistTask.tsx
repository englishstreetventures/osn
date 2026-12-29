import Button from "@cire/ui/button";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, flush, For, Show } from "solid-js";

import { TIMEFRAME_BUCKETS, type TimeframeBucket } from "../lib/checklist-buckets";
import { readDate } from "../lib/due-dates";
import { formatEventDay } from "../lib/event-day";
import type { EventRow } from "../lib/events-store";
import {
  type HostSeat,
  type SeatFace,
  seatName,
  sharedNames,
  tellingHandle,
} from "../lib/hosts-store";
import { listOfNames } from "../lib/list-of-names";
import type { Draft } from "../lib/mentions";
import { createRefusals } from "../lib/refusals";
import { tooLong } from "../lib/row-edits";
import type { TaskPatch } from "../lib/task-patch";
import type { TaskRow } from "../lib/tasks-store";
import HollowWait from "./HollowWait";
import MentionText from "./MentionText";
import NotesField from "./NotesField";
import RunTimeEditor, { runTimeWords } from "./RunTimeEditor";
import type { Holder } from "./TaskHolders";

const MAX_TITLE_CHARS = 200;
const DATES = "flex flex-wrap items-start gap-3";
const DATE = "w-39 max-w-full shrink-0";
const LABEL = "text-text-muted text-ui-xs tracking-ui-wider uppercase";

function titleRefusal(title: string, blank: string): string | null {
  if (title === "") return blank;
  return tooLong(title, MAX_TITLE_CHARS, { is: "That title is", shorten: "Shorten it" });
}

interface ChecklistTaskProps {
  weddingId: string;
  /** The task, live: a save keeps the row, so this is read, never captured. */
  task: TaskRow;
  /** Every seat on the wedding, reader first, or `null` until they load. */
  seats: readonly HostSeat[] | null;
  seatsFailed: boolean;
  seatOf: (hostId: string) => SeatFace | undefined;
  viewerHostId: string | null;
  /** Who holds the task, picks still on their way included. */
  holders: readonly Holder[];
  /** A pick is still on its way. */
  holdersBusy: boolean;
  onToggleHolder: (hostId: string) => void;
  events: readonly EventRow[] | null;
  eventsFailed: boolean;
  onOpenEvents: () => void;
  noteDrafts: Map<string, Draft>;
  /** Save one change. Answers why it was refused, or `null`. */
  onSave: (patch: TaskPatch) => Promise<string | null>;
  onDelete: (click: MouseEvent) => void;
}

/**
 * One task's details: its title, who holds it, when it is due, its time on the
 * run sheet and its notes. Each field saves as it is left, alone, and shows
 * what is stored until someone types in it. A date field says it changed at
 * every part typed into it, so a date typed with the keys is sent as the field
 * is left, or on Enter, and one picked from the calendar at once.
 */
export default function ChecklistTask(props: ChecklistTaskProps) {
  const refusals = createRefusals<"title">();
  const [typedTitle, setTypedTitle] = createSignal<string | null>(null);
  const saveTitle = async () => {
    const typed = typedTitle();
    if (typed === null) return;
    const title = typed.trim().replaceAll(/\s*\n\s*/g, " ");
    const refused =
      titleRefusal(title, "A task needs a title.") ??
      (title === props.task.title.trim() ? null : await props.onSave({ title }));
    refusals.say("title", refused);
    if (refused === null && typedTitle() === typed) setTypedTitle(null);
  };
  const shared = createMemo(() => sharedNames(props.seats ?? []));
  const aside = (seat: HostSeat) => {
    if (seat.hostId === props.viewerHostId) return "you";
    return seat.role === "helper" ? "helper" : null;
  };
  const isHeldBy = (hostId: string) => props.holders.some((holder) => holder.hostId === hostId);

  return (
    <div class="flex flex-col gap-4">
      <Field label="Task" errors={refusals.at("title")}>
        {(field) => (
          <Textarea
            size="form"
            resize="none"
            rows={1}
            class="field-sizing-content min-h-0 w-full wrap-anywhere"
            {...field}
            value={typedTitle() ?? props.task.title}
            onInput={(e) => setTypedTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.isComposing) return;
              e.preventDefault();
              void saveTitle();
            }}
            onChange={() => void saveTitle()}
          />
        )}
      </Field>

      <Show
        when={props.seats !== null || !props.seatsFailed}
        fallback={
          <Notice size="inline" tone="danger" alert>
            Couldn't load your co-hosts. Close this and open it again.
          </Notice>
        }
      >
        <Fieldset legend="Who" class="min-w-0">
          <Show
            when={props.seats}
            fallback={
              <HollowWait says="Finding your co-hosts…">
                <div class="flex flex-wrap gap-2">
                  <For each={["Amelia", "James"]}>
                    {(name) => (
                      <Button variant="toggle" size="sm">
                        {name}
                      </Button>
                    )}
                  </For>
                </div>
              </HollowWait>
            }
          >
            {(seats) => (
              <div class="flex flex-wrap gap-2" aria-busy={props.holdersBusy ? "true" : undefined}>
                <For each={seats()} keyed={(seat) => seat.hostId}>
                  {(seat) => (
                    <Button
                      variant="toggle"
                      size="sm"
                      class="h-auto min-h-(--pill-sm-height) max-w-full"
                      aria-pressed={isHeldBy(seat().hostId) ? "true" : "false"}
                      onClick={() => props.onToggleHolder(seat().hostId)}
                    >
                      <span
                        class={`-my-0.5 flex min-w-0 gap-x-2 text-start ${tellingHandle(seat(), shared()) ? "flex-wrap" : ""}`}
                      >
                        <bdi class="truncate">{seatName(seat())}</bdi>
                        <Show when={tellingHandle(seat(), shared())}>
                          {(handle) => (
                            <bdi class="wrap-anywhere whitespace-normal">{handle()}</bdi>
                          )}
                        </Show>
                        <Show when={aside(seat())}>{(said) => <span>({said()})</span>}</Show>
                      </span>
                    </Button>
                  )}
                </For>
              </div>
            )}
          </Show>
        </Fieldset>
      </Show>

      <div class={DATES}>
        <DueField dueAt={props.task.dueAt} onSave={(dueAt) => props.onSave({ dueAt })} />
        <div class="flex min-w-0 grow flex-col gap-1.5">
          <span class={LABEL}>Run sheet</span>
          <RunTimeEditor
            weddingId={props.weddingId}
            task={props.task}
            events={props.events}
            eventsFailed={props.eventsFailed}
            onOpen={props.onOpenEvents}
          />
        </div>
      </div>

      <NotesField
        task={props.task}
        seats={props.seats}
        seatsFailed={props.seatsFailed}
        seatOf={props.seatOf}
        viewerHostId={props.viewerHostId}
        drafts={props.noteDrafts}
        onSave={(notes) => props.onSave({ notes })}
      />

      <Button variant="quietDanger" size="sm" class="self-start" onClick={(e) => props.onDelete(e)}>
        Delete task
      </Button>
    </div>
  );
}

function DueField(props: {
  dueAt: string | null;
  onSave: (dueAt: string | null) => Promise<string | null>;
}) {
  const refusals = createRefusals<"due">();
  const [filled, setFilled] = createSignal(false);
  let input!: HTMLInputElement;
  let typing = false;
  let leaving = false;
  let unsent = false;
  let mine = false;

  const look = () => setFilled(input.value !== "" || input.validity.badInput);
  const show = (dueAt: string | null) => {
    if (mine) return;
    input.value = dueAt ?? "";
    look();
  };
  createEffect(() => props.dueAt, show);

  const save = async () => {
    unsent = false;
    const typed = readDate(input);
    refusals.say("due", typed.ok ? null : typed.refused);
    if (!typed.ok) return;
    const refused = typed.day === props.dueAt ? null : await props.onSave(typed.day);
    refusals.say("due", refused);
    if (refused !== null || unsent) return;
    mine = false;
    show(props.dueAt);
  };
  const clear = () => {
    input.value = "";
    mine = true;
    look();
    void save();
    flush();
    input.focus();
  };

  return (
    <Field label="Due" class={DATE} errors={refusals.at("due")}>
      {(field) => (
        <>
          <Input
            size="form"
            class="w-full"
            {...field}
            ref={(el) => (input = el)}
            type="date"
            onFocus={() => {
              if (!unsent) typing = false;
            }}
            onKeyDown={(e) => {
              typing = true;
              if (e.key === "Enter" && unsent) void save();
            }}
            onInput={() => {
              unsent = true;
              mine = true;
              look();
            }}
            onChange={() => {
              if (unsent && (leaving || !typing)) void save();
            }}
            onBlur={() => {
              if (!unsent) return;
              leaving = true;
              input.dispatchEvent(new Event("change", { bubbles: true }));
              leaving = false;
            }}
          />
          <Show when={filled()}>
            <Button variant="subtle" size="sm" class="self-start" onClick={clear}>
              Clear date
            </Button>
          </Show>
        </>
      )}
    </Field>
  );
}

function Said(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex flex-col gap-1.5">
      <dt class={LABEL}>{props.label}</dt>
      <dd class="text-text text-ui-base wrap-anywhere">{props.children}</dd>
    </div>
  );
}

/** The same details for a reader who cannot change them, as words. */
export function TaskWords(props: {
  task: TaskRow;
  holders: readonly Holder[];
  seatOf: (hostId: string) => SeatFace | undefined;
  viewerHostId: string | null;
}) {
  const names = () =>
    props.holders.flatMap(({ seat, hostId }) => {
      if (!seat) return [];
      return `${seatName(seat)}${hostId === props.viewerHostId ? " (you)" : ""}`;
    });
  return (
    <dl class="flex flex-col gap-4">
      <Said label="Who">{names().length > 0 ? listOfNames(names()) : "Nobody yet"}</Said>
      <Said label="Due">{props.task.dueAt ? formatEventDay(props.task.dueAt) : "No date"}</Said>
      <Show when={runTimeWords(props.task)}>
        {(words) => <Said label="Run sheet">{words()}</Said>}
      </Show>
      <Show when={props.task.notes}>
        {(notes) => (
          <Said label="Notes">
            <MentionText notes={notes()} seatOf={props.seatOf} viewerHostId={props.viewerHostId} />
          </Said>
        )}
      </Show>
    </dl>
  );
}

/** A task as the add form sends it. */
export interface NewTask {
  title: string;
  dueAt: string | null;
  /** When it is roughly due, for a task with no date. */
  band: TimeframeBucket;
}

/** The form that adds a task: what there is to do, and a date or a rough time.
 *  Everything else is in the task's details, which open next. */
export function AddTask(props: {
  /** Who the task is put on as it is added, or `null` for nobody. */
  goesTo: string | null;
  /** Answers why the task was refused, or `null`. */
  onAdd: (task: NewTask) => Promise<string | null>;
}) {
  const refusals = createRefusals<"title" | "due" | "sent">();
  const [title, setTitle] = createSignal("");
  const [band, setBand] = createSignal<TimeframeBucket>("1m");
  const [sending, setSending] = createSignal(false);
  let due!: HTMLInputElement;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (sending()) return;
    const typed = title().trim();
    const wrongTitle = titleRefusal(typed, "Say what there is to do.");
    const date = readDate(due);
    refusals.say("title", wrongTitle);
    refusals.say("due", date.ok ? null : date.refused);
    refusals.say("sent", null);
    if (wrongTitle !== null || !date.ok) return;
    setSending(true);
    const refused = await props.onAdd({ title: typed, dueAt: date.day, band: band() });
    setSending(false);
    refusals.say("sent", refused);
  };

  return (
    <form aria-label="Add a task" class="flex flex-col gap-3" novalidate onSubmit={submit}>
      <Field label="Task" errors={refusals.at("title")}>
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            data-new-task
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="Book the venue"
          />
        )}
      </Field>
      <div class={DATES}>
        <Field label="Due" class={DATE} errors={refusals.at("due")}>
          {(field) => (
            <Input size="form" class="w-full" {...field} ref={(el) => (due = el)} type="date" />
          )}
        </Field>
        <Field label="Or roughly" class="min-w-0 grow basis-28">
          {(field) => (
            <Select
              size="form"
              class="w-full"
              {...field}
              value={band()}
              onChange={(e) => setBand(e.currentTarget.value as TimeframeBucket)}
            >
              <For each={TIMEFRAME_BUCKETS}>
                {(bucket) => <option value={bucket.key}>{bucket.label}</option>}
              </For>
            </Select>
          )}
        </Field>
      </div>
      <Show when={props.goesTo}>
        {(name) => (
          <p class="text-text-muted text-ui-sm wrap-anywhere">
            Goes to <bdi>{name()}</bdi>
          </p>
        )}
      </Show>
      <Button
        variant="primary"
        size="form"
        type="submit"
        class="self-start"
        aria-disabled={sending() ? "true" : undefined}
      >
        {sending() ? "Adding…" : "Add task"}
      </Button>
      <Show when={refusals.at("sent")[0]}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
    </form>
  );
}
