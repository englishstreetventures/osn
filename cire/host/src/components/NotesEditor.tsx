import Button, { buttonClass } from "@cire/ui/button";
import { eyebrowClass } from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import { Textarea } from "@shared/ui/ui/textarea";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  omit,
  Show,
} from "solid-js";

import { redirectToLogin } from "../lib/api";
import { createDroplet } from "../lib/droplet";
import { type HostSeat, type SeatFace, seatName } from "../lib/hosts-store";
import { listOfNames } from "../lib/list-of-names";
import {
  type Draft,
  editDraft,
  fromDraft,
  insertMention,
  mentionName,
  mentionQuery,
  toDraft,
  UNNAMED_MENTION,
} from "../lib/mentions";
import { MAX_NOTES_CHARS, saveTaskNotes } from "../lib/notes-write";
import { ROW_SLOT } from "../lib/row-slot";
import type { TaskRow } from "../lib/tasks-store";
import { haptic } from "../lib/touch-feedback";
import { ROLE_COPY } from "../lib/wedding-roles";
import HollowWait from "./HollowWait";
import PersonOption, { createLitRow, NOBODY, showOption } from "./PersonOption";
import { NoteGlyph } from "./RunGlyphs";

interface NotesEditorProps {
  /** The wedding, fixed for the editor's life. */
  weddingId: string;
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
  /** Unsaved drafts by task id, held above the list so one outlives its row. */
  drafts: Map<string, Draft>;
  /** The popover is opening: read the seats it offers. */
  onOpen: () => void;
}

const LIST_GAP = 4;
const LIST_MARGIN = 10;

const NOTED = buttonClass({ variant: "quiet", size: "icon" });

function NotesTrigger(props: SafeProps<"button"> & { noted: boolean }) {
  return <button type="button" {...omit(props, "noted")} class={props.noted ? NOTED : ROW_SLOT} />;
}

function NotesHeading(props: SafeProps<"h2">) {
  return (
    <h2 {...props} class={eyebrowClass({ tone: "muted" })}>
      {props.children}
    </h2>
  );
}

/**
 * A task's notes, written from its checklist row by an owner or editor. The
 * trigger is an empty dotted slot until there are notes, then a solid circle;
 * it opens a popover with one field. Typing `@` lists the wedding's people,
 * and a pick mentions one: the field shows `@handle`, and the seat is what is
 * stored (`lib/mentions.ts`). A handle typed and not picked stays text, so the
 * line under the field names everyone mentioned.
 *
 * The list is a popover of its own, over the field or, with no room there,
 * under the panel: opening and filtering it moves nothing, and it never covers
 * Cancel and Save. The focus stays in the field throughout.
 *
 * The draft waits for the seats, so no mention is drawn without the handle it
 * has; where they cannot be read it is drawn with a number and still saved as
 * it was. The words outlive the popover: closed by Escape or a press outside,
 * or by the list going blank under it, the draft is there on the next opening,
 * and only Cancel or a save lets it go.
 *
 * The popover opens with the focus on its panel, as every row popover does; a
 * key that types there goes into the field.
 */
export default function NotesEditor(props: NotesEditorProps) {
  const { authFetch } = useAuth();
  const id = createUniqueId();
  const listId = `${id}-people`;
  const optionId = (index: number) => `${id}-person-${index}`;
  let trigger: HTMLButtonElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  let panel: HTMLElement | undefined;
  let list: HTMLUListElement | undefined;

  const [open, setOpen] = createSignal(false);
  const droplet = createDroplet();
  function panelRef(el: HTMLElement) {
    panel = el;
    droplet.panel(el);
  }
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal<Draft | null>(null);
  const [unsaved, setUnsaved] = createSignal(false);
  const [caret, setCaret] = createSignal<number | null>(null);
  const [dismissed, setDismissed] = createSignal<number | null>(null);
  const row = createLitRow();
  let openedOn = "";

  const settled = () => props.seats !== null || props.seatsFailed;

  createEffect(
    () => open() && draft() === null && settled(),
    (ready) => {
      if (!ready) return;
      const stored = toDraft(props.task.notes, (hostId) => props.seatOf(hostId)?.handle);
      const held = props.drafts.get(props.task.id);
      openedOn = fromDraft(stored);
      const changed = held !== undefined && fromDraft(held) !== openedOn;
      setDraft(changed ? held : stored);
      setUnsaved(changed);
    },
  );

  const change = (next: Draft) => {
    setDraft(next);
    if (fromDraft(next) === openedOn) props.drafts.delete(props.task.id);
    else props.drafts.set(props.task.id, next);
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
      const from = field?.getBoundingClientRect() ?? new DOMRect();
      const end = panel?.getBoundingClientRect().bottom ?? from.bottom;
      const screenTop = window.visualViewport?.offsetTop ?? 0;
      const screenEnd = screenTop + (window.visualViewport?.height ?? window.innerHeight);
      const room = Math.max(from.top - screenTop, screenEnd - end) - LIST_GAP - LIST_MARGIN;
      // WARNING: UI SDK lays a popup over its anchor when neither side fits it, so cap the list here, before it is measured.
      list?.style.setProperty("--list-room", `${Math.max(room, 0)}px`);
      return new DOMRect(from.x, from.y, from.width, end - from.y);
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
  const hint = () => {
    const names = mentioned();
    if (props.seats !== null || !props.seatsFailed) {
      return names ?? "Type @ to mention a co-host.";
    }
    const failed =
      "Couldn't load your co-hosts. Close this and open it again to mention someone new.";
    return names ? `${failed} ${names}` : failed;
  };

  const close = () => {
    setOpen(false);
    setCaret(null);
    setDismissed(null);
    trigger?.focus({ preventScroll: true });
  };
  const discard = () => {
    props.drafts.delete(props.task.id);
    close();
  };

  const save = async (e: SubmitEvent) => {
    e.preventDefault();
    const now = draft();
    if (now === null || saving()) return;
    const notes = fromDraft(now);
    if (notes === openedOn) return discard();
    const trimmed = notes.trim();
    const over = trimmed.length - MAX_NOTES_CHARS;
    if (over > 0) {
      haptic("reject");
      setError(
        `These notes are ${over} ${over === 1 ? "character" : "characters"} too long. Shorten them to save.`,
      );
      field?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    const result = await saveTaskNotes(authFetch, props.weddingId, props.task.id, trimmed || null);
    setSaving(false);
    if (result.ok) {
      haptic("commit");
      discard();
      return;
    }
    if (result.reason === "signed_out") {
      redirectToLogin();
      return;
    }
    haptic("reject");
    setError("Couldn't save the notes. Try again.");
  };

  return (
    <Popover
      open={open()}
      onOpenChange={(next, details) => {
        if (!next) {
          setOpen(false);
          setCaret(null);
          setDismissed(null);
          return;
        }
        droplet.opening(details);
        props.onOpen();
        setError(null);
        setDraft(null);
        setUnsaved(false);
        setOpen(true);
      }}
      modal="trap-focus"
    >
      <PopoverTrigger
        ref={trigger}
        render={(attrs) => <NotesTrigger {...attrs} noted={Boolean(props.task.notes)} />}
      >
        <NoteGlyph class="size-3.5" />
        <span class="sr-only">
          {props.task.notes
            ? `Edit notes for ${props.task.title}`
            : `Add notes to ${props.task.title}`}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={6}
        initialFocus="content"
        motion="droplet-popover"
        padding="none"
        variant="accent"
        container={null}
        ref={panelRef}
        {...droplet.attrs()}
        class="flex max-h-(--available-height) w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden"
        onKeyDown={(e: KeyboardEvent) => {
          if (e.target !== e.currentTarget || !field) return;
          if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
          field.focus({ preventScroll: true });
          field.setSelectionRange(field.value.length, field.value.length);
        }}
      >
        <form
          class="droplet-popover-body flex min-h-0 flex-col"
          onSubmit={save}
          novalidate
          aria-busy={saving() || draft() === null ? "true" : undefined}
        >
          <div class="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain p-4 pb-1">
            <PopoverTitle render={(attrs) => <NotesHeading {...attrs} />}>Task notes</PopoverTitle>
            <PopoverDescription class="sr-only">{props.task.title}</PopoverDescription>

            <Show when={unsaved()}>
              <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
                You have unsaved changes.
              </p>
            </Show>

            <Show
              when={draft()}
              fallback={
                <HollowWait says="Finding your co-hosts…">
                  <div class="flex flex-col gap-3">
                    <Textarea
                      size="form"
                      class="field-sizing-content max-h-60 min-h-24 w-full resize-none"
                      value={props.task.notes ?? ""}
                    />
                    <p class="font-body text-ui-xs leading-ui-snug">Type @ to mention a co-host.</p>
                  </div>
                </HollowWait>
              }
            >
              {(now) => (
                <>
                  <Field label="Notes" labelHidden>
                    {(wired) => (
                      <Textarea
                        size="form"
                        {...wired}
                        ref={field}
                        aria-describedby={`${id}-hint`}
                        aria-autocomplete="list"
                        aria-haspopup="listbox"
                        aria-controls={listed() ? listId : undefined}
                        aria-activedescendant={activeId()}
                        readonly={saving()}
                        class="field-sizing-content max-h-60 min-h-24 w-full"
                        value={now().text}
                        onInput={(e) => {
                          const el = e.currentTarget;
                          change(editDraft(now(), el.value, el.selectionEnd));
                          aim(el);
                        }}
                        onKeyDown={onKeyDown}
                        onKeyUp={(e) => caretMoved(e.currentTarget)}
                        onClick={(e) => caretMoved(e.currentTarget)}
                        onBlur={() => setCaret(null)}
                      />
                    )}
                  </Field>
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
                        container={null}
                        class="w-(--anchor-width)"
                      >
                        <ul
                          ref={list}
                          id={listId}
                          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
                          role="listbox"
                          aria-label="Co-hosts"
                          onMouseDown={(e) => e.preventDefault()}
                          // oxlint-disable-next-line shadcn/no-arbitrary-values -- the assign list's height, or the room there is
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
                  <p
                    id={`${id}-hint`}
                    aria-live="polite"
                    class="font-body text-text-muted text-ui-xs leading-ui-snug wrap-break-word"
                  >
                    {hint()}
                  </p>
                </>
              )}
            </Show>
          </div>

          <div class="flex shrink-0 flex-col gap-3 p-4">
            <Show when={error()}>
              {(message) => (
                <Notice tone="danger" alert>
                  {message()}
                </Notice>
              )}
            </Show>

            <div class="flex items-center justify-end gap-3">
              <Button variant="subtle" onClick={discard}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                aria-disabled={saving() || draft() === null ? "true" : undefined}
              >
                {saving() ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
