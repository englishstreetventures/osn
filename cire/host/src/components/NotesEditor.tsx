import Button from "@cire/ui/button";
import { eyebrowClass } from "@cire/ui/eyebrow";
import PersonAvatar from "@cire/ui/person-avatar";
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
import { type HostSeat, seatName } from "../lib/hosts-store";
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
  /** The reader's own seat, listed first and marked as them. */
  viewerHostId: string | null;
  /** Unsaved drafts by task id, held above the list so one outlives its row. */
  drafts: Map<string, Draft>;
  /** The popover is opening: read the seats it offers. */
  onOpen: () => void;
}

const FILLED =
  "border-border-strong text-text hover:border-gold data-[open]:border-gold data-[open]:text-gold-ink flex size-7 shrink-0 items-center justify-center rounded-full border transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

function NotesTrigger(props: SafeProps<"button"> & { filled: boolean }) {
  return (
    <button type="button" {...omit(props, "filled")} class={props.filled ? FILLED : ROW_SLOT} />
  );
}

function NotesHeading(props: SafeProps<"h2">) {
  return (
    <h2 {...props} class={eyebrowClass({ tone: "muted" })}>
      {props.children}
    </h2>
  );
}

const NOBODY = -1;

/**
 * A task's notes, written from its checklist row by an owner or editor. The
 * trigger is an empty dotted slot until there are notes, then a solid circle;
 * it opens a popover with one field. Typing `@` lists the wedding's people
 * under the field, and a pick mentions one: the field shows `@handle`, and the
 * seat is what is stored (`lib/mentions.ts`). A handle typed and not picked
 * stays text, so the line under the field names everyone mentioned.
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
  let listRef: HTMLUListElement | undefined;

  const [open, setOpen] = createSignal(false);
  const droplet = createDroplet();
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal<Draft | null>(null);
  const [unsaved, setUnsaved] = createSignal(false);
  const [caret, setCaret] = createSignal<number | null>(null);
  const [dismissed, setDismissed] = createSignal<number | null>(null);
  const [active, setActive] = createSignal(NOBODY);
  let openedOn = "";

  const seatById = createMemo(() => new Map(props.seats?.map((s) => [s.hostId, s])));
  const settled = () => props.seats !== null || props.seatsFailed;

  createEffect(
    () => open() && draft() === null && settled(),
    (ready) => {
      if (!ready) return;
      const stored = toDraft(props.task.notes, (hostId) => seatById().get(hostId)?.handle);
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
  const lit = () => (active() < people().length ? active() : people().length - 1);
  const activeId = () => (listed() && lit() !== NOBODY ? optionId(lit()) : undefined);

  createEffect(activeId, (option) => {
    const row = option && listRef?.querySelector<HTMLElement>(`[id="${option}"]`);
    if (!listRef || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < listRef.scrollTop) listRef.scrollTop = top;
    else if (bottom > listRef.scrollTop + listRef.clientHeight) {
      listRef.scrollTop = bottom - listRef.clientHeight;
    }
  });

  const aim = (el: HTMLTextAreaElement) => {
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
    flush();
    if (query()?.from !== dismissed()) setDismissed(null);
    setActive(query()?.query ? 0 : NOBODY);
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
    setActive(NOBODY);
    flush();
    field?.setSelectionRange(picked.caret, picked.caret);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || !listed()) return;
    const count = people().length;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((lit() + 1) % count);
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive(lit() <= 0 ? count - 1 : lit() - 1);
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
      const name = mentionName(seatById().get(hostId));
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
    const failed = "Couldn't load your co-hosts, so you can't mention anyone new.";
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
        render={(attrs) => <NotesTrigger {...attrs} filled={Boolean(props.task.notes)} />}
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
        ref={droplet.panel}
        {...droplet.attrs()}
        class="flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden"
        onKeyDown={(e: KeyboardEvent) => {
          if (e.target !== e.currentTarget || !field) return;
          if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
          field.focus({ preventScroll: true });
          field.setSelectionRange(field.value.length, field.value.length);
        }}
      >
        <form
          class="droplet-popover-body flex flex-col gap-3 p-4"
          onSubmit={save}
          novalidate
          aria-busy={saving() || draft() === null ? "true" : undefined}
        >
          <PopoverTitle render={(attrs) => <NotesHeading {...attrs} />}>Task notes</PopoverTitle>
          <PopoverDescription class="sr-only">{props.task.title}</PopoverDescription>

          <Show when={unsaved()}>
            <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
              You haven't saved these changes yet.
            </p>
          </Show>

          <Show
            when={draft()}
            fallback={
              <output class="font-body text-text-muted text-ui-sm block min-h-24">
                Finding the people on this wedding…
              </output>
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
                  <ul
                    ref={listRef}
                    id={listId}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
                    role="listbox"
                    aria-label="Co-hosts"
                    class="border-border relative -mt-1 flex max-h-44 flex-col overflow-y-auto overscroll-contain rounded-sm border p-1"
                  >
                    <For each={people()}>
                      {(seat, index) => {
                        const on = () => lit() === index();
                        return (
                          <li
                            id={optionId(index())}
                            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
                            role="option"
                            aria-selected={on() ? "true" : "false"}
                            onMouseDown={(e) => e.preventDefault()}
                            onPointerMove={() => setActive(index())}
                            onClick={() => pick(seat)}
                            class={[
                              "font-body transition-ui-colors relative flex shrink-0 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 duration-(--dur-fast) ease-(--ease-out) before:absolute before:inset-y-2 before:start-0 before:w-0.75 before:rounded-full",
                              { "bg-gold/10 before:bg-focus": on() },
                            ]}
                          >
                            <PersonAvatar fallback="blank" url={seat.avatarUrl} class="size-8" />
                            <span class="flex min-w-0 flex-1 flex-col">
                              <span
                                data-name
                                class={[
                                  "text-ui-sm truncate",
                                  { "text-gold-ink": on(), "text-text": !on() },
                                ]}
                              >
                                {seatName(seat)}
                              </span>
                              <span class="text-text-muted text-ui-xs truncate">
                                {[
                                  seat.hostId === props.viewerHostId ? "You" : null,
                                  seat.displayName && seat.handle ? `@${seat.handle}` : null,
                                  ROLE_COPY[seat.role].label,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </span>
                          </li>
                        );
                      }}
                    </For>
                  </ul>
                </Show>
                <output class="sr-only">
                  {listed()
                    ? `${people().length} ${people().length === 1 ? "person matches" : "people match"}`
                    : ""}
                </output>
                <p
                  id={`${id}-hint`}
                  aria-live="polite"
                  class="font-body text-text-muted text-ui-xs leading-ui-snug"
                >
                  {hint()}
                </p>
              </>
            )}
          </Show>

          <Show when={error()}>
            {(message) => (
              <Notice tone="danger" alert>
                {message()}
              </Notice>
            )}
          </Show>

          <div class="flex items-center justify-end gap-3 pt-1">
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
        </form>
      </PopoverContent>
    </Popover>
  );
}
