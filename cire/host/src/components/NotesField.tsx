import LateIn from "@cire/ui/late-in";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { Field } from "@shared/ui/ui/field";
import { Popover, PopoverContent } from "@shared/ui/ui/popover";
import { Textarea } from "@shared/ui/ui/textarea";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Show,
  untrack,
} from "solid-js";

import { type HostSeat, type SeatFace, seatName } from "../lib/hosts-store";
import { listOfNames } from "../lib/list-of-names";
import {
  type Draft,
  editDraft,
  fromDraft,
  hasMention,
  insertMention,
  mentionName,
  mentionQuery,
  toDraft,
  UNNAMED_MENTION,
} from "../lib/mentions";
import { MAX_NOTES_CHARS } from "../lib/notes-write";
import { createRefusals } from "../lib/refusals";
import { tooLong } from "../lib/row-edits";
import type { TaskRow } from "../lib/tasks-store";
import { haptic } from "../lib/touch-feedback";
import { ROLE_COPY } from "../lib/wedding-roles";
import PersonOption, { createLitRow, NOBODY, showOption } from "./PersonOption";

const LIST_GAP = 4;
const LIST_MARGIN = 10;
const LIST_BORDERS = 2;

/**
 * A task's notes, written in its details by an owner or editor and saved as
 * the field is left. Typing `@` lists the wedding's people, and a pick mentions
 * one: the field shows `@handle`, and the seat is what is stored
 * (`lib/mentions.ts`). A handle typed and not picked stays text, so the line
 * under the field names everyone mentioned.
 *
 * The list is a popover over the field or, with no room there, under it:
 * opening and filtering it moves nothing. The focus stays in the field
 * throughout.
 *
 * Until someone types, the field shows the notes as they are stored. Notes that
 * mention someone wait for the seats, so no mention is drawn without the handle
 * it has; where they cannot be read it is drawn with a number and still saved
 * as it was. Words that were typed and not saved outlive the field, and are
 * there on the next opening.
 */
export default function NotesField(props: {
  /** The task, live: a save keeps the row, so this is read, never captured. */
  task: TaskRow;
  /** Every seat on the wedding, or `null` until they load. */
  seats: readonly HostSeat[] | null;
  /** The seats could not be read: nobody can be picked. */
  seatsFailed: boolean;
  /** A seat by its id, once they have loaded. */
  seatOf: (hostId: string) => SeatFace | undefined;
  /** The reader's own seat, listed first and marked as them. */
  viewerHostId: string | null;
  /** Unsaved drafts by task id, held above the list so one outlives its field. */
  drafts: Map<string, Draft>;
  /** Answers why the notes were refused, or `null`. */
  onSave: (notes: string | null) => Promise<string | null>;
}) {
  const id = createUniqueId();
  const listId = `${id}-people`;
  const optionId = (index: number) => `${id}-person-${index}`;
  let field: HTMLTextAreaElement | undefined;
  let list: HTMLUListElement | undefined;

  const refusals = createRefusals<"notes">();
  const [caret, setCaret] = createSignal<number | null>(null);
  const [dismissed, setDismissed] = createSignal<number | null>(null);
  const row = createLitRow();

  const storedNotes = createMemo(() => props.task.notes);
  const ready = createMemo(
    () => props.seats !== null || props.seatsFailed || !hasMention(storedNotes()),
  );
  const stored = createMemo(() =>
    ready() ? toDraft(storedNotes(), (hostId) => props.seatOf(hostId)?.handle) : null,
  );
  const kept = untrack(() => {
    const held = props.drafts.get(props.task.id);
    return held && fromDraft(held) !== (props.task.notes ?? "") ? held : null;
  });
  const [typed, setTyped] = createSignal<Draft | null>(kept);
  const draft = () => typed() ?? stored();
  let unsent = kept !== null;

  const change = (next: Draft) => {
    unsent = true;
    setTyped(next);
    props.drafts.set(props.task.id, next);
  };
  const settle = () => {
    setTyped(null);
    props.drafts.delete(props.task.id);
  };

  const save = async () => {
    const now = typed();
    if (!unsent || now === null) return;
    unsent = false;
    const notes = fromDraft(now).trim();
    const over = tooLong(notes, MAX_NOTES_CHARS, {
      is: "These notes are",
      shorten: "Shorten them",
    });
    refusals.say("notes", over);
    if (over !== null) return haptic("reject");
    if (notes === (props.task.notes ?? "")) return settle();
    const refused = await props.onSave(notes || null);
    refusals.say("notes", refused);
    if (refused === null && typed() === now) settle();
  };

  const query = createMemo(() => {
    const at = caret();
    const now = draft();
    return at === null || now === null ? null : mentionQuery(now, at);
  });
  const asked = () => (query()?.from === dismissed() ? null : query());
  const people = createMemo((): HostSeat[] => {
    const words = asked()?.query.toLowerCase();
    if (words === undefined) return [];
    const found = (props.seats ?? []).filter((seat) =>
      [seat.displayName, seat.handle, seatName(seat)].some((v) => v?.toLowerCase().includes(words)),
    );
    const isReader = (seat: HostSeat) => seat.hostId === props.viewerHostId;
    return [...found.filter(isReader), ...found.filter((seat) => !isReader(seat))];
  });
  const listed = () => people().length > 0;
  const lit = () => (row.active() < people().length ? row.active() : people().length - 1);
  const activeId = () => (listed() && lit() !== NOBODY ? optionId(lit()) : undefined);

  createEffect(activeId, (option) => showOption(list, option));

  const listAnchor = {
    getBoundingClientRect: () => {
      const at = field?.getBoundingClientRect() ?? new DOMRect();
      const screenTop = window.visualViewport?.offsetTop ?? 0;
      const screenEnd = screenTop + (window.visualViewport?.height ?? window.innerHeight);
      const room =
        Math.max(at.top - screenTop, screenEnd - at.bottom) - LIST_GAP - LIST_MARGIN - LIST_BORDERS;
      // WARNING: UI SDK lays a popup over its anchor when neither side fits it, so cap the list here, before it is measured.
      list?.style.setProperty("--list-room", `${Math.max(room, 0)}px`);
      return at;
    },
  };

  const aim = (el: HTMLTextAreaElement) => {
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
    flush();
    if (query()?.from !== dismissed()) setDismissed(null);
    row.byKeys(query()?.query ? 0 : NOBODY);
  };
  const caretMoved = (el: HTMLTextAreaElement) => {
    if (el.selectionStart !== caret()) aim(el);
  };

  const pick = (seat: HostSeat) => {
    const now = draft();
    const from = asked()?.from;
    const at = caret();
    if (!now || from === undefined || at === null) return;
    const picked = insertMention(now, from, at, seat.hostId, seat.handle);
    change(picked.draft);
    setCaret(picked.caret);
    row.byKeys(NOBODY);
    flush();
    field?.setSelectionRange(picked.caret, picked.caret);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || !listed()) return;
    const count = people().length;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        row.byKeys((lit() + 1) % count);
        break;
      case "ArrowUp":
        e.preventDefault();
        row.byKeys(lit() <= 0 ? count - 1 : lit() - 1);
        break;
      case "Enter": {
        const seat = people()[lit()];
        if (!seat) break;
        e.preventDefault();
        pick(seat);
        break;
      }
      case "Escape":
        e.preventDefault();
        setDismissed(asked()?.from ?? null);
        break;
    }
  };

  const mentioned = () => {
    const ids = [...new Set(draft()?.ranges.map((range) => range.hostId))];
    if (ids.length === 0) return null;
    const names: string[] = [];
    let unnamed = 0;
    for (const hostId of ids) {
      const name = mentionName(props.seatOf(hostId));
      if (hostId === props.viewerHostId) names.push(name ? `${name} (you)` : "you");
      else if (name) names.push(name);
      else unnamed += 1;
    }
    if (unnamed > 0) names.push(unnamed === 1 ? UNNAMED_MENTION : `${unnamed} co-hosts`);
    return `Mentions ${listOfNames(names)}.`;
  };
  const hint = () =>
    mentioned() ?? (props.seatsFailed && !props.seats ? null : "Type @ to mention a co-host.");

  const box = (now: () => Draft) => (
    <Field
      label="Notes"
      hint={
        hint() && (
          <span aria-live="polite" class="wrap-anywhere">
            {hint()}
          </span>
        )
      }
      errors={refusals.at("notes")}
    >
      {(wired) => (
        <Textarea
          size="form"
          resize="none"
          {...wired}
          ref={(el) => (field = el)}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls={listed() ? listId : undefined}
          aria-activedescendant={activeId()}
          rows={3}
          class="field-sizing-content max-h-60 w-full wrap-anywhere"
          value={now().text}
          onInput={(e) => {
            const el = e.currentTarget;
            change(editDraft(now(), el.value, el.selectionEnd));
            aim(el);
          }}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => caretMoved(e.currentTarget)}
          onClick={(e) => caretMoved(e.currentTarget)}
          onChange={() => void save()}
          onBlur={(e) => {
            setCaret(null);
            setDismissed(null);
            if (unsent) e.currentTarget.dispatchEvent(new Event("change", { bubbles: true }));
          }}
        />
      )}
    </Field>
  );

  return (
    <Show
      when={draft()}
      fallback={
        <div aria-busy="true">
          <LateIn>
            <SkeletonOutline>
              {box(() => ({ text: props.task.notes ?? "", ranges: [] }))}
            </SkeletonOutline>
          </LateIn>
        </div>
      }
    >
      {(now) => (
        <>
          {box(now)}
          <Show when={listed()}>
            <Popover open>
              <PopoverContent
                role="presentation"
                anchor={listAnchor}
                side="top"
                align="start"
                sideOffset={LIST_GAP}
                initialFocus="none"
                finalFocus="none"
                focusRing={false}
                motion=""
                padding="none"
                variant="accent"
                class="w-(--anchor-width)"
              >
                <ul
                  ref={list}
                  id={listId}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
                  role="listbox"
                  aria-label="Co-hosts"
                  onMouseDown={(e) => e.preventDefault()}
                  // oxlint-disable-next-line shadcn/no-arbitrary-values -- four people and a half, or the room there is
                  class="relative flex max-h-[min(14.75rem,var(--list-room))] flex-col overflow-y-auto overscroll-contain p-1"
                >
                  <For each={people()}>
                    {(seat, index) => (
                      <PersonOption
                        id={optionId(index())}
                        seat={seat}
                        meta={[
                          seat.hostId === props.viewerHostId ? "You" : null,
                          seat.displayName && seat.handle ? `@${seat.handle}` : null,
                          ROLE_COPY[seat.role].label,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        selected={lit() === index()}
                        lit={lit() === index()}
                        fades={row.pointed()}
                        onPoint={() => row.byPointer(index())}
                        onPick={() => pick(seat)}
                      />
                    )}
                  </For>
                </ul>
              </PopoverContent>
            </Popover>
          </Show>
          <output class="sr-only">
            {listed()
              ? `${people().length} ${people().length === 1 ? "person matches" : "people match"}`
              : ""}
          </output>
        </>
      )}
    </Show>
  );
}
