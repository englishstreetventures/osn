import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";

import { clockTime } from "./lib/message-time";
import Reveal from "./reveal";

/** One message in an enquiry thread. */
export interface MessageThreadItem {
  id: string;
  /** Whose side of the thread it sits on. */
  from: "me" | "them";
  /** The name of the person who wrote it, drawn over their run and read out with each message. Left out for the reader's own, and where no name is known. */
  sender?: string | undefined;
  /**
   * Given on every message someone else on the reader's own side wrote, and on
   * no other: the words that stand for that person where no name is known,
   * such as "A colleague". They are drawn and read out as a name is.
   */
  byAnother?: string | undefined;
  body: string;
  /** When it was sent, in epoch milliseconds. */
  sentAt: number;
  /** Written, but not yet passed on: the couple's first message before the vendor has an account. */
  undelivered?: boolean;
}

/** How far a message sits from the one above it: after a time line, in one sender's run, or at a change of sender. */
export type MessageSpacing = "first" | "same" | "change";

const FILL_BASE =
  "base:rounded-ui-lg base:border base:px-4 base:py-2.5 base:font-ui-body base:text-ui-base base:text-ui-ink " +
  "base:whitespace-pre-line base:[overflow-wrap:anywhere]";

const FILL = {
  me: "base:border-transparent base:bg-ui-accent/20",
  them: "base:border-ui-hairline base:bg-ui-surface/50",
} satisfies Readonly<Record<MessageThreadItem["from"], string>>;

const SIDE = {
  me: "base:self-end base:items-end",
  them: "base:self-start base:items-start",
} satisfies Readonly<Record<MessageThreadItem["from"], string>>;

const SPACING = {
  first: "base:mt-2",
  same: "base:mt-1",
  change: "base:mt-3",
} satisfies Readonly<Record<MessageSpacing, string>>;

/**
 * The focus ring a message wears, and every line a thread shows in place of
 * its messages: 2px solid in the focus colour, 2px off, for the keyboard only.
 * It sets no corner; each element that wears it adds its own, which the ring
 * follows.
 */
export const MESSAGE_RING =
  "base:focus-visible:outline-2 base:focus-visible:outline-solid base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus";

const ROW = `base:flex base:max-w-3/4 base:flex-col base:rounded-ui-lg ${MESSAGE_RING}`;

/** The row a message stands in: its side, and its gap from the one above. The thread's hollow ones wear it too. */
export const messageRowClass = (from: MessageThreadItem["from"], spacing: MessageSpacing) =>
  `${ROW} ${SIDE[from]} ${SPACING[spacing]}`;
/** The fill behind a message's words, for the thread's hollow ones too. */
export const messageFillClass = (from: MessageThreadItem["from"]) => `${FILL_BASE} ${FILL[from]}`;

/** What a screen reader hears before the words: who, when, and whether it has gone. */
export function spokenPrefix(message: MessageThreadItem): string {
  const time = clockTime(message.sentAt);
  return `${writerOf(message)} wrote${time ? ` at ${time}` : ""}${message.undelivered ? ", not delivered yet" : ""}: `;
}

/** The line a tap shows under the message. Empty when there is nothing to say. */
export function revealedLine(message: MessageThreadItem): string {
  const time = clockTime(message.sentAt);
  if (message.undelivered) return time ? `Written ${time}, not delivered yet` : "Not delivered yet";
  return time ? `Sent ${time}` : "";
}

/** Who wrote a message, as a sentence opens: the person's name, or the words that stand for them. */
export function writerOf(message: MessageThreadItem): string {
  if (message.sender) return message.sender;
  return message.from === "them" ? "They" : (message.byAnother ?? "You");
}

/**
 * Whether two messages stand in one run. The reader's own never joins anyone
 * else's, whatever that person is called, and a named person's never joins an
 * unnamed one's. Two people on one side with the same name, or two with none,
 * read as one person: the thread is told nothing more about who they are.
 */
export function sameWriter(a: MessageThreadItem, b: MessageThreadItem): boolean {
  return a.from === b.from && a.sender === b.sender && a.byAnother === b.byAnother;
}

/**
 * The name drawn over a message that opens a run: the person's, the words that
 * stand for someone unnamed on the reader's side, or "You" where the reader's
 * own words come straight after someone else's on their side.
 */
export function drawnName(
  message: MessageThreadItem,
  above: MessageThreadItem | undefined,
): string | undefined {
  if (above && sameWriter(above, message)) return undefined;
  const named = message.sender ?? message.byAnother;
  return named ?? (message.from === "me" && above?.from === "me" ? "You" : undefined);
}

interface MessageBubbleProps {
  message: MessageThreadItem;
  spacing: MessageSpacing;
  /** The name to draw over it ({@link drawnName}). */
  name: string | undefined;
  /** Whether the tapped time line shows. */
  revealed: boolean;
  /** Whether this row is the thread's one tab stop. */
  current: boolean;
}

/**
 * One message: a row on its side of the column, holding the words and, when
 * tapped, the time it was sent, under the name the thread gives it. The thread
 * owns every handler; the row carries `data-message-id` for it to find, and
 * `data-mine`, which both portals' tests read from the words up.
 */
export default function MessageBubble(props: MessageBubbleProps): JSX.Element {
  const line = () => revealedLine(props.message);
  const who = createUniqueId();
  const words = createUniqueId();
  return (
    <li
      data-message-id={props.message.id}
      data-mine={String(props.message.from === "me")}
      aria-labelledby={`${who} ${words}`}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a roving tab stop over the thread's messages: exactly one row is in the tab order, and the arrow keys move between them, so a keyboard reaches each message's time and menu without a tab stop per message.
      tabindex={props.current ? 0 : -1}
      class={messageRowClass(props.message.from, props.spacing)}
    >
      <Show when={props.name}>
        {(name) => (
          <p
            data-sender
            aria-hidden="true"
            dir="auto"
            class="base:max-w-full base:truncate base:px-1 base:pb-1 base:text-ui-xs base:leading-4 base:text-ui-ink-secondary"
          >
            {name()}
          </p>
        )}
      </Show>
      <span id={who} class="base:sr-only">
        {spokenPrefix(props.message)}
      </span>
      <div id={words} data-message-fill class={messageFillClass(props.message.from)}>
        {props.message.body}
      </div>
      <Reveal when={props.revealed && line() !== ""}>
        <p
          aria-hidden="true"
          class="base:px-1 base:pt-1 base:text-ui-xs base:leading-4 base:text-ui-ink-secondary"
        >
          {line()}
        </p>
      </Reveal>
    </li>
  );
}
