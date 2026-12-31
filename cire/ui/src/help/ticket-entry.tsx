import { epochMillisecondsToIso } from "@shared/temporal/iso";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, flush, For, Show } from "solid-js";

import Button from "../button";
import Eyebrow from "../eyebrow";
import { dividerLabel } from "../lib/message-time";
import Reveal from "../reveal";
import { aboutLead, AboutRest, type HelpAbout } from "./about";
import { attempt, type CloseFailure, FailureLine, LINE_RING, type SendFailure } from "./failure";
import { focusIsIn } from "./focus";
import MessageField, { messageError } from "./message-field";
import StatusChip, { type HelpStatus } from "./status-chip";
import TwoWords from "./two-words";

/** One message of a request: the person's, or support's answer. */
export interface HelpMessage {
  readonly id: string;
  readonly author: "customer" | "support";
  readonly text: string;
  /** Unix milliseconds. */
  readonly createdAt: number;
}

export type WriteAgainOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: SendFailure };

export type CloseOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CloseFailure };

export interface TicketEntryProps {
  about: HelpAbout;
  /**
   * Names the request. Another reference is another request: it starts with no
   * box open, no draft and no failure.
   */
  reference: string;
  status: HelpStatus;
  /** Oldest first. */
  messages: readonly HelpMessage[];
  /** Where to write when Help itself fails. */
  supportEmail: string;
  /**
   * `text` comes trimmed. Answer once `status` and `messages` hold what was
   * sent. A rejected promise reads as `failed`.
   */
  onWriteAgain: (text: string) => Promise<WriteAgainOutcome>;
  /** Answer once `status` reads `closed`. A rejected promise reads as `failed`. */
  onClose: () => Promise<CloseOutcome>;
}

function Message(props: { message: HelpMessage }): JSX.Element {
  const answer = () => props.message.author === "support";
  return (
    <li class="base:flex base:flex-col base:gap-2 base:border-t base:border-ui-hairline base:py-4">
      <div class="base:flex base:flex-wrap base:items-baseline base:justify-between base:gap-x-3 base:gap-y-1">
        <Eyebrow as="h3" tone={answer() ? "accent" : "muted"}>
          {answer() ? "Answer from support" : "You wrote"}
        </Eyebrow>
        <time
          datetime={epochMillisecondsToIso(props.message.createdAt)}
          class="base:font-ui-body base:text-ui-xs base:text-ui-ink-secondary"
        >
          {dividerLabel(props.message.createdAt)}
        </time>
      </div>
      <p
        dir="auto"
        class="base:max-w-prose base:font-ui-body base:text-ui-base base:leading-ui-normal base:whitespace-pre-wrap base:text-ui-ink base:wrap-anywhere"
      >
        {props.message.text}
      </p>
    </li>
  );
}

/**
 * One request for help, read as an entry and not a chat: what it was about, its
 * status, then each message under its date, with "Answer from support" over the
 * answers. It draws no card; the caller sets it in one.
 *
 * "Write again" opens a box under the messages, in any status, since a request
 * that is closed opens again when its writer does. "That fixed it" closes an
 * answered one. While one request is shown, focus never falls to the page: it
 * goes to the box, to the line a failure leaves, back to the button that opened
 * the box, or to the entry once the request has closed. Someone who has moved on
 * to another control keeps their place.
 *
 * An entry is one request, by its `reference`. Hand it another and the draft,
 * the open box and any answer still to come stay with the first, so a caller
 * needs no key of its own.
 */
export default function TicketEntry(props: TicketEntryProps): JSX.Element {
  return (
    <Show when={props.reference} keyed>
      {(reference) => <Request {...props} reference={reference} />}
    </Show>
  );
}

function Request(props: TicketEntryProps): JSX.Element {
  const id = createUniqueId();
  const [writing, setWriting] = createSignal(false);
  const [text, setText] = createSignal("");
  const [textError, setTextError] = createSignal<string>();
  const [sendFailure, setSendFailure] = createSignal<{ readonly reason: SendFailure }>();
  const [closeFailure, setCloseFailure] = createSignal<{ readonly reason: CloseFailure }>();
  const [sending, setSending] = createSignal(false);
  const [closing, setClosing] = createSignal(false);
  const [said, setSaid] = createSignal("");

  let sendBusy = false;
  let closeBusy = false;
  let entry: HTMLElement | undefined;
  let form: HTMLFormElement | undefined;
  let box: HTMLTextAreaElement | undefined;
  let writeButton: HTMLButtonElement | undefined;
  let closeButton: HTMLButtonElement | undefined;
  let failureLine: HTMLDivElement | undefined;

  function open() {
    setSaid("");
    setCloseFailure(undefined);
    setWriting(true);
    flush();
    box?.focus();
    void bringIntoView();
  }

  async function bringIntoView() {
    const opening = (entry?.getAnimations?.({ subtree: true }) ?? []).filter(
      (motion) => motion instanceof CSSTransition,
    );
    await Promise.allSettled(opening.map((motion) => motion.finished));
    if (document.activeElement === box) form?.scrollIntoView?.({ block: "nearest" });
  }

  function shut() {
    setWriting(false);
    setTextError(undefined);
    setSendFailure(undefined);
    flush();
  }

  function cancel() {
    shut();
    writeButton?.focus();
  }

  async function send() {
    if (sendBusy) return;
    const message = text().trim();
    const wrong = messageError(message);
    setTextError(undefined);
    flush();
    setTextError(wrong);
    if (wrong) {
      setSendFailure(undefined);
      flush();
      box?.focus();
      return;
    }
    sendBusy = true;
    setSending(true);
    flush();
    const outcome = await attempt(() => props.onWriteAgain(message));
    sendBusy = false;
    const here = focusIsIn(form);
    setSending(false);
    if (outcome.ok) {
      setText("");
      setSaid("Your message is sent.");
      shut();
      if (here) writeButton?.focus();
      return;
    }
    setSendFailure({ reason: outcome.reason });
    flush();
    if (here) failureLine?.focus();
  }

  async function close() {
    if (closeBusy) return;
    closeBusy = true;
    setSaid("");
    setClosing(true);
    flush();
    const outcome = await attempt(() => props.onClose());
    closeBusy = false;
    const here = focusIsIn(closeButton);
    const failed = !outcome.ok && props.status === "answered";
    setClosing(false);
    setCloseFailure(failed ? { reason: outcome.reason } : undefined);
    if (outcome.ok && !here) setSaid("This request is closed.");
    flush();
    if (here) (failed ? failureLine : entry)?.focus();
  }

  return (
    <article
      ref={(el) => {
        entry = el;
      }}
      tabindex="-1"
      aria-labelledby={`${id}-lead ${id}-status`}
      class={`base:relative base:flex base:flex-col base:gap-4 base:rounded-ui-sm ${LINE_RING}`}
    >
      <header class="base:flex base:flex-col base:gap-1.5">
        <div class="base:flex base:flex-wrap base:items-start base:justify-between base:gap-x-3 base:gap-y-1.5">
          <h2
            id={`${id}-lead`}
            dir="auto"
            class="base:min-w-0 base:font-ui-display base:text-ui-lg base:leading-ui-tight base:font-light base:text-ui-ink base:wrap-anywhere"
          >
            {aboutLead(props.about)}
          </h2>
          <StatusChip id={`${id}-status`} status={props.status} />
        </div>
        <AboutRest about={props.about} />
        <p class="base:font-ui-body base:text-ui-xs base:text-ui-ink-secondary">
          Reference{" "}
          <span translate="no" class="base:font-ui-mono base:whitespace-nowrap base:select-all">
            {props.reference}
          </span>
        </p>
      </header>

      <ol class="base:flex base:list-none base:flex-col base:border-b base:border-ui-hairline base:p-0">
        <For each={props.messages} keyed={(message) => message.id}>
          {(message) => <Message message={message()} />}
        </For>
      </ol>

      <output class="base:sr-only">{said()}</output>

      <Show when={props.status === "answered" && closeFailure()} keyed>
        {(shown) => (
          <FailureLine
            closing={shown.reason}
            supportEmail={props.supportEmail}
            ref={(el) => {
              failureLine = el;
            }}
          />
        )}
      </Show>

      <div>
        <Reveal when={writing()}>
          <form
            ref={(el) => {
              form = el;
            }}
            novalidate
            class="base:flex base:flex-col base:gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <MessageField
              label="Your message"
              value={text()}
              error={textError()}
              readOnly={sending()}
              ref={(el) => {
                box = el;
              }}
              onInput={(value) => {
                setText(value);
                setTextError(undefined);
              }}
            />
            <Show when={sendFailure()} keyed>
              {(shown) => (
                <FailureLine
                  sending={shown.reason}
                  supportEmail={props.supportEmail}
                  ref={(el) => {
                    failureLine = el;
                  }}
                />
              )}
            </Show>
            <div class="base:flex base:flex-wrap base:items-center base:gap-3">
              <Button variant="primary" type="submit" aria-busy={sending() ? "true" : undefined}>
                <TwoWords rest="Send" busy="Sending…" waiting={sending()} />
              </Button>
              <Button
                variant="quiet"
                aria-disabled={sending() ? "true" : undefined}
                onClick={cancel}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Reveal>

        <Show when={!writing()}>
          <div class="base:flex base:flex-wrap base:items-center base:gap-3">
            <Button
              variant="outline"
              ref={(el) => {
                writeButton = el;
              }}
              onClick={open}
            >
              Write again
            </Button>
            <Show when={props.status === "answered"}>
              <Button
                variant="quiet"
                ref={(el) => {
                  closeButton = el;
                }}
                aria-busy={closing() ? "true" : undefined}
                onClick={() => void close()}
              >
                <TwoWords rest="That fixed it" busy="Closing…" waiting={closing()} />
              </Button>
            </Show>
          </div>
        </Show>
      </div>
    </article>
  );
}
