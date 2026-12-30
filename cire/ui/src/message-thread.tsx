import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js";

import LateIn from "./late-in";
import { dividerLabel, orderMessages, segmentMessages, usableTime } from "./lib/message-time";
import { createSelected } from "./lib/selected";
import MessageBubble, {
  drawnName,
  MESSAGE_RING,
  messageFillClass,
  messageRowClass,
  type MessageSpacing,
  type MessageThreadItem,
  sameWriter,
} from "./message-bubble";
import MessageComposer, { type MessageComposerProps } from "./message-composer";
import MessageInfoMenu from "./message-info-menu";
import SkeletonOutline from "./skeleton-outline";

export type { MessageThreadItem } from "./message-bubble";

/** The reply box's props: what sending does, the placeholder, and an error to show under it. */
export type MessageThreadReply = MessageComposerProps;

export interface MessageThreadProps {
  messages: readonly MessageThreadItem[];
  /**
   * True while the messages are on their way, from the first render on. Until the
   * first answer the thread is drawn hollow; after it, a read leaves on screen
   * what the thread already says.
   */
  loading?: boolean;
  /** Whose message starts the thread, so the hollow one stands on the right sides. "me" when left out. */
  openedBy?: MessageThreadItem["from"];
  /** A failed read, raised as an alert. */
  error?: string | null;
  /** The line under "No messages yet": what starts the thread from this side. Left out where this reader cannot. */
  emptyHint?: string;
  /** The reply box; left out where this reader cannot reply. */
  reply?: MessageThreadReply;
  /**
   * The conversation has ended: `words` say why, in place of the empty line and
   * the reply box. `justNow` when it ended as this reader sent something, so the
   * words are raised as an alert and take the focus the reply box held.
   */
  ended?: { words: string; justNow?: boolean } | null;
}

const KEY_ECHO_MS = 500;

const TIME_LINE = "base:text-center base:text-ui-xs base:leading-4 base:text-ui-ink-secondary";

const SAMPLE_TIME = "Wed 14 Oct, 9:12 am";
const SAMPLE_FIRST: MessageThreadItem["body"] =
  "Are you free on 14 March? We would be about 120 guests.";
const SAMPLE_ANSWER: MessageThreadItem["body"] = "We are, and we would love to help.";

function LoadingStatus() {
  return <output class="base:sr-only">Loading messages…</output>;
}

function HollowThread(props: { openedBy: MessageThreadItem["from"] }) {
  const answeredBy = () => (props.openedBy === "me" ? "them" : "me");
  return (
    <SkeletonOutline>
      <p class={TIME_LINE}>{SAMPLE_TIME}</p>
      <ol class="base:flex base:flex-col">
        <li class={messageRowClass(props.openedBy, "first")}>
          <div class={messageFillClass(props.openedBy)}>{SAMPLE_FIRST}</div>
        </li>
        <li class={messageRowClass(answeredBy(), "change")}>
          <div class={messageFillClass(answeredBy())}>{SAMPLE_ANSWER}</div>
        </li>
      </ol>
    </SkeletonOutline>
  );
}

function selectionInside(row: Element): boolean {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  return row.contains(selection.getRangeAt(0).commonAncestorContainer);
}

function rowOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>("[data-message-id]") : null;
}

const isMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

function clickPointer(event: MouseEvent, fallback: string): string {
  return typeof PointerEvent !== "undefined" && event instanceof PointerEvent && event.pointerType
    ? event.pointerType
    : fallback;
}

function StateLine(props: { onLeaveWithFocus: () => void; class: string; children: JSX.Element }) {
  let line: HTMLDivElement | undefined;
  onCleanup(() => {
    if (line?.contains(document.activeElement)) props.onLeaveWithFocus();
  });
  return (
    <div ref={line} data-thread-line="" tabindex="-1" class={`${MESSAGE_RING} ${props.class}`}>
      {props.children}
    </div>
  );
}

/**
 * An enquiry thread: the messages between a couple and a vendor, read from
 * either side, and the box to reply in. Both portals render it (host
 * DESIGN.md §7, "An enquiry thread").
 *
 * ## How it reads
 *
 * Oldest first, whatever order the list arrives in (the API sends newest
 * first). No message carries its own time. The thread is cut into segments
 * wherever more than an hour passed or the date changed, and one centred line
 * opens each: "Today 10:05 am", "Yesterday 6:20 pm", "Tue 11:30 am",
 * "Wed 14 Oct, 9:12 am" (`lib/message-time.ts`). One sender's messages in a row
 * sit 4px apart, and a change of sender 12px. A thread with no messages says
 * so, in the same quiet centred voice as the time lines. Until the first answer
 * it is drawn hollow: a time line and a message on each side, unseen for 300ms
 * (`LateIn`), with a status only a screen reader finds. An empty thread read
 * again keeps its line, with that status beside it.
 *
 * A run opens with the name of the person who wrote it, or with the words the
 * portal gives for someone unnamed on the reader's side. The reader's own opens
 * with "You" when it comes straight after one of those on their side. A
 * conversation that has ended says why in place of the empty line and the reply
 * box, and that line takes focus as the others below do.
 *
 * ## What it answers to
 *
 * - **A tap on a phone** shows "Sent 10:12 am" under that message; a second
 *   tap, or a tap on another, hides it. A mouse click does nothing.
 * - **A right-click** on a message opens its info (`message-info-menu.tsx`):
 *   who sent it, the whole date, "Copy text". Not on words that were already
 *   selected, where the browser's own menu copies the selection, and never
 *   after a touch, so a long press keeps the phone's own text callout.
 * - **The keyboard**: the messages are one tab stop. The arrow keys, Home and
 *   End move between them; Enter or Space shows the time; Escape hides it;
 *   Shift+F10 or the menu key opens the info.
 *
 * A screen reader hears who wrote each message and when before its words, so
 * the time a tap shows is hidden from it.
 *
 * ## The menu's code
 *
 * The info is the house menu, which both portals load already: the host's top
 * bar draws its menus on the first frame, and the vendor's account menu
 * fetches it once the page is idle. So the thread imports it outright rather
 * than lazily, and its first right-click opens the info.
 *
 * ## Holding its place
 *
 * Messages are matched by id, so a send, a refetch or a new message from the
 * other side keeps every row that is still there — and the focus in it.
 * The open info reads its message by id, so it shows the message as it is
 * now. When that message goes, the info closes and focus goes to the
 * thread's tab stop, the newest message left; with none left, to the reply
 * box, or else to the line the thread shows in their place: "No messages
 * yet", the failed read, or the hollow thread. When a line holding focus
 * gives way, focus moves on in the same order, so a message that arrives
 * takes it; focus that something else has taken stays put. A message that
 * leaves in the same moment as its right-click opens no info, then or when
 * it comes back.
 */
export default function MessageThread(props: MessageThreadProps): JSX.Element {
  const ordered = createMemo(() => orderMessages(props.messages));
  const byId = createMemo(() => new Map(ordered().map((m) => [m.id, m])));
  const segments = createMemo(() =>
    segmentMessages(ordered()).map((segment) => segment.map((m) => m.id)),
  );

  const [revealedId, setRevealedId] = createSignal<string | null>(null);
  const [chosenId, setChosenId] = createSignal<string | null>(null);
  const currentId = createMemo(() => {
    const chosen = chosenId();
    return chosen !== null && byId().has(chosen) ? chosen : (ordered().at(-1)?.id ?? null);
  });

  const isRevealed = createSelected(revealedId);
  const isCurrent = createSelected(currentId);

  const [menuId, setMenuId] = createSignal<string | null>(null);
  const menuFor = createMemo(() => {
    const id = menuId();
    return id === null ? null : (byId().get(id) ?? null);
  });
  const [menuAt, setMenuAt] = createSignal({ x: 0, y: 0 });
  createEffect(
    () => {
      const id = menuId();
      return id !== null && !byId().has(id);
    },
    (gone) => {
      if (gone) setMenuId(null);
    },
  );

  const idPrefix = createUniqueId();
  let thread: HTMLDivElement | undefined;
  let root: HTMLDivElement | undefined;
  let lastPointer = "mouse";
  let selectedAtRightPress = false;
  let keyMenuAt = Number.NEGATIVE_INFINITY;

  const rows = () => [...(root?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])];
  const rowById = (id: string | null) => rows().find((row) => row.dataset.messageId === id);

  function toggle(id: string) {
    setRevealedId((open) => (open === id ? null : id));
  }

  function openMenu(row: HTMLElement, at: { x: number; y: number }) {
    const message = byId().get(row.dataset.messageId ?? "");
    if (!message) return;
    setChosenId(message.id);
    setMenuAt(at);
    setMenuId(message.id);
  }

  const focusTarget = () =>
    [
      rowById(currentId()),
      thread?.querySelector<HTMLElement>("textarea[name='reply']"),
      thread?.querySelector<HTMLElement>("[data-thread-line]"),
    ].find((el): el is HTMLElement => el?.isConnected === true);

  function regainFocus() {
    queueMicrotask(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      focusTarget()?.focus({ preventScroll: true });
    });
  }

  createEffect(
    () => props.ended?.justNow === true,
    (justNow) => {
      if (justNow) regainFocus();
    },
  );

  function moveTo(row: HTMLElement | undefined) {
    if (!row) return;
    setChosenId(row.dataset.messageId ?? null);
    row.focus();
  }

  const fromMenu = (target: EventTarget | null) =>
    menuFor() !== null && target instanceof Node && !root?.contains(target);

  function onPointerDown(event: PointerEvent) {
    lastPointer = event.pointerType;
    if (event.pointerType === "mouse" && event.button === 2) {
      const row = rowOf(event.target);
      selectedAtRightPress = row !== null && selectionInside(row);
    }
  }

  function onClick(event: MouseEvent) {
    const pointer = clickPointer(event, lastPointer);
    if (pointer !== "touch" && pointer !== "pen") return;
    const row = rowOf(event.target);
    if (!row?.dataset.messageId || selectionInside(row)) return;
    toggle(row.dataset.messageId);
  }

  function onContextMenu(event: MouseEvent) {
    if (performance.now() - keyMenuAt < KEY_ECHO_MS) {
      event.preventDefault();
      return;
    }
    if (fromMenu(event.target)) {
      event.preventDefault();
      return;
    }
    const row = rowOf(event.target);
    if (!row || selectedAtRightPress) return;
    if (lastPointer === "touch" || lastPointer === "pen") return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    openMenu(row, { x: event.clientX, y: event.clientY });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (fromMenu(event.target)) {
      if (isMenuKey(event)) event.preventDefault();
      return;
    }
    const row = rowOf(event.target);
    if (!row || event.target !== row) return;
    const id = row.dataset.messageId ?? "";
    if (isMenuKey(event)) {
      event.preventDefault();
      keyMenuAt = performance.now();
      const box = row.getBoundingClientRect();
      openMenu(row, { x: box.left, y: box.bottom });
      return;
    }
    const all = rows();
    const index = all.indexOf(row);
    switch (event.key) {
      case "ArrowDown":
        moveTo(all[index + 1]);
        break;
      case "ArrowUp":
        moveTo(all[index - 1]);
        break;
      case "Home":
        moveTo(all[0]);
        break;
      case "End":
        moveTo(all.at(-1));
        break;
      case "Enter":
      case " ":
        toggle(id);
        break;
      case "Escape":
        if (revealedId() !== id) return;
        setRevealedId(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  const aboveOf = (segment: readonly string[], index: number) =>
    byId().get(segment[index - 1] ?? "");

  function spacingFor(segment: readonly string[], index: number): MessageSpacing {
    if (index === 0) return "first";
    const above = aboveOf(segment, index);
    const message = byId().get(segment[index] ?? "");
    return above && message && sameWriter(above, message) ? "same" : "change";
  }

  const answered = createMemo<boolean>(
    (was) => was === true || ordered().length > 0 || (!props.loading && !props.error),
  );
  const waiting = () => Boolean(props.loading) && !answered();
  const empty = () => answered() && !props.error && ordered().length === 0;

  return (
    <div ref={thread} class="base:flex base:flex-col base:gap-4">
      <Show when={props.error}>
        {(error) => (
          <StateLine onLeaveWithFocus={regainFocus} class="base:rounded-ui-sm">
            <Notice tone="danger" alert>
              {error()}
            </Notice>
          </StateLine>
        )}
      </Show>
      <Show when={waiting()}>
        <StateLine onLeaveWithFocus={regainFocus} class="base:rounded-ui-lg">
          <LoadingStatus />
          <div aria-busy="true">
            <LateIn>
              <HollowThread openedBy={props.openedBy ?? "me"} />
            </LateIn>
          </div>
        </StateLine>
      </Show>
      <Show when={empty() && !props.ended}>
        <StateLine
          onLeaveWithFocus={regainFocus}
          class="base:rounded-ui-lg base:text-center base:text-ui-ink-secondary"
        >
          <Show when={props.loading}>
            <LoadingStatus />
          </Show>
          <p class="base:text-ui-sm base:leading-5">No messages yet</p>
          <Show when={props.emptyHint}>
            <p class="base:text-ui-xs base:leading-4">{props.emptyHint}</p>
          </Show>
        </StateLine>
      </Show>
      <div
        ref={(el) => {
          root = el;
          el.addEventListener("click", onClick);
        }}
        class={ordered().length > 0 ? "base:flex base:flex-col" : "base:hidden"}
        onFocusIn={(event) => {
          const row = rowOf(event.target);
          if (row?.dataset.messageId) setChosenId(row.dataset.messageId);
        }}
        onPointerDown={onPointerDown}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
      >
        <For each={segments()} keyed={false}>
          {(segment, segmentIndex) => {
            const labelId = `${idPrefix}-segment-${segmentIndex}`;
            const opensAt = () => byId().get(segment()[0] ?? "")?.sentAt ?? Number.NaN;
            return (
              <div class="base:mt-5 base:first:mt-0">
                <p class={TIME_LINE}>
                  <time
                    id={labelId}
                    datetime={usableTime(opensAt()) ? epochMillisecondsToIso(opensAt()) : undefined}
                  >
                    {dividerLabel(opensAt())}
                  </time>
                </p>
                <ol aria-labelledby={labelId} class="base:flex base:flex-col">
                  <For each={segment()}>
                    {(id, index) => (
                      <Show when={byId().get(id)}>
                        {(message) => (
                          <MessageBubble
                            message={message()}
                            spacing={spacingFor(segment(), index())}
                            name={drawnName(message(), aboveOf(segment(), index()))}
                            revealed={isRevealed(id)}
                            current={isCurrent(id)}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                </ol>
              </div>
            );
          }}
        </For>
        <MessageInfoMenu
          message={menuFor()}
          at={menuAt()}
          onClose={() => setMenuId(null)}
          returnFocusTo={focusTarget}
          onCopyRefused={() => {
            const fill = rowById(chosenId())?.querySelector("[data-message-fill]");
            if (fill) window.getSelection()?.selectAllChildren(fill);
          }}
        />
      </div>
      <Show when={props.ended}>
        {(ended) => (
          <StateLine onLeaveWithFocus={regainFocus} class="base:rounded-ui-sm">
            <Notice tone="info" size="sm" alert={ended().justNow}>
              <span class="base:wrap-anywhere">{ended().words}</span>
            </Notice>
          </StateLine>
        )}
      </Show>
      <Show when={props.ended ? undefined : props.reply}>
        {(reply) => (
          <MessageComposer
            onSend={(text, key) => reply().onSend(text, key)}
            placeholder={reply().placeholder}
            error={reply().error}
          />
        )}
      </Show>
    </div>
  );
}
