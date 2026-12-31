import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, createUniqueId, flush, Show } from "solid-js";

import Button from "../button";
import { cardBoxClass } from "../card";
import Eyebrow from "../eyebrow";
import { optionalLabel } from "../lib/optional-label";
import { aboutLead, AboutRest, type HelpAbout } from "./about";
import { attempt, FailureLine, LINE_RING, type SendFailure } from "./failure";
import { focusIsIn } from "./focus";
import MessageField, { messageError } from "./message-field";
import { isReplyAddress } from "./rules";
import TwoWords from "./two-words";
import WriteToUs from "./write-to-us";

/** What the caller answers once a request has been sent, or has not. */
export type SendOutcome =
  | { readonly ok: true; readonly reference: string }
  | {
      readonly ok: false;
      readonly reason: "too_many" | "bad_address" | "signed_out" | "off" | "failed";
    };

export interface HelpFormProps {
  /**
   * Shown, and sent unless the person removes it. Left out for a request about
   * nothing in particular. Another page, reason or subject is a new ask: it is
   * shown, and sent, though the last one was removed. A subject that arrives
   * late, for a page that had none, is the same ask.
   */
  about?: HelpAbout | undefined;
  /** `required` for someone signed out, whose answer goes to the address alone. */
  address: "optional" | "required";
  /** Where to write when Help itself fails. */
  supportEmail: string;
  /** `text` and `replyTo` come trimmed. A rejected promise reads as `failed`. */
  onSend: (message: {
    text: string;
    replyTo: string | undefined;
    withAbout: boolean;
  }) => Promise<SendOutcome>;
}

function isNewAsk(now: HelpAbout | undefined, before: HelpAbout | undefined): boolean {
  if (now?.page !== before?.page || now?.reason !== before?.reason) return true;
  return Boolean(now?.subject && before?.subject && now.subject !== before.subject);
}

const MISSING_ADDRESS = "Enter your email address, so we can answer you.";
const BAD_ADDRESS = "We can't write to this address. Check it for a typing mistake.";

const PROSE = "base:font-ui-body base:text-ui-sm base:leading-ui-normal base:text-ui-ink-secondary";

interface SentRequest {
  readonly reference: string;
  readonly replyTo: string | undefined;
  readonly address: HelpFormProps["address"];
}

function Sent(props: SentRequest & { ref: (line: HTMLElement) => void }): JSX.Element {
  const id = createUniqueId();
  return (
    <section
      ref={props.ref}
      tabindex="-1"
      aria-labelledby={id}
      class={`base:relative base:rounded-ui-sm ${LINE_RING}`}
    >
      <Notice tone="success" class="wrap-anywhere">
        <p id={id}>
          Your message is sent. Your reference is{" "}
          <span translate="no" class="base:font-ui-mono base:whitespace-nowrap base:select-all">
            {props.reference}
          </span>
        </p>
        <p class={`${PROSE} base:mt-1`}>
          <Show
            when={props.address === "optional"}
            fallback={
              <>
                We'll email the answer to <bdi>{props.replyTo}</bdi>.
              </>
            }
          >
            You'll find the answer under Help in your account menu.
            <Show when={props.replyTo}>
              {" "}
              We'll email <bdi>{props.replyTo}</bdi> when there's an answer.
            </Show>
          </Show>
        </p>
      </Notice>
    </section>
  );
}

/**
 * The form a person asks for help with: what it is about, their message, and an
 * address for the answer. It draws no card and no page heading; the caller sets
 * it in one.
 *
 * What it is about is shown before it is sent, and one press leaves it out, for
 * as long as it is about the same thing. The address always starts empty and is never filled in, since a guess there would
 * send a person's answer to someone else.
 *
 * A failure of any kind keeps every word: it takes focus, says why, and gives
 * the support address. A mistyped address is marked on its own field. Once sent,
 * the reference takes the form's place, and focus. Someone who has moved on to
 * another control while it was going keeps their place, and is told in words.
 */
export default function HelpForm(props: HelpFormProps): JSX.Element {
  const aboutId = createUniqueId();
  const [text, setText] = createSignal("");
  const [address, setAddress] = createSignal("");
  const [withAbout, setWithAbout] = createSignal(true);
  const [textError, setTextError] = createSignal<string>();
  const [addressError, setAddressError] = createSignal<string>();
  const [failure, setFailure] = createSignal<{ readonly reason: SendFailure }>();
  const [sending, setSending] = createSignal(false);
  const [sent, setSent] = createSignal<SentRequest>();
  const [said, setSaid] = createSignal("");

  let busy = false;
  let form: HTMLFormElement | undefined;
  let box: HTMLTextAreaElement | undefined;
  let addressBox: HTMLInputElement | undefined;
  let failureLine: HTMLDivElement | undefined;
  let sentLine: HTMLElement | undefined;

  function removeAbout() {
    if (busy) return;
    setWithAbout(false);
    flush();
    box?.focus();
  }

  createEffect(
    () => props.about && { ...props.about },
    (now, before) => {
      if (isNewAsk(now, before)) setWithAbout(true);
    },
  );

  function wrongAddress(replyTo: string): string | undefined {
    if (replyTo === "") return props.address === "required" ? MISSING_ADDRESS : undefined;
    return isReplyAddress(replyTo) ? undefined : BAD_ADDRESS;
  }

  function markAfresh(wrongText: string | undefined, wrongReply: string | undefined) {
    setTextError(undefined);
    setAddressError(undefined);
    flush();
    setTextError(wrongText);
    setAddressError(wrongReply);
  }

  async function send() {
    if (busy) return;
    const message = {
      text: text().trim(),
      replyTo: address().trim() || undefined,
      withAbout: withAbout() && props.about !== undefined,
    };
    const sentFrom = props.address;
    const wrongText = messageError(message.text);
    const wrongReply = wrongAddress(message.replyTo ?? "");
    markAfresh(wrongText, wrongReply);
    if (wrongText || wrongReply) {
      setFailure(undefined);
      flush();
      (wrongText ? box : addressBox)?.focus();
      return;
    }

    busy = true;
    setSending(true);
    flush();
    const outcome = await attempt(() => props.onSend(message));
    busy = false;
    const here = focusIsIn(form);
    setSending(false);
    if (outcome.ok) {
      setSent({
        reference: outcome.reference,
        replyTo: message.replyTo,
        address: sentFrom,
      });
      if (!here) setSaid("Your message is sent.");
      flush();
      if (here) sentLine?.focus();
      return;
    }
    if (outcome.reason === "bad_address") {
      setFailure(undefined);
      setAddressError(BAD_ADDRESS);
      flush();
      if (here) addressBox?.focus();
      return;
    }
    setFailure({ reason: outcome.reason });
    flush();
    if (here) failureLine?.focus();
  }

  return (
    <div class="base:relative">
      <output class="base:sr-only">{said()}</output>
      <Show
        when={sent()}
        fallback={
          <form
            ref={(el) => {
              form = el;
            }}
            novalidate
            class="base:relative base:flex base:flex-col base:gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <Show when={withAbout() && props.about}>
              {(about) => (
                <div
                  class={`${cardBoxClass({ fill: "well", nested: true })} base:flex base:flex-wrap base:items-start base:gap-3 base:px-3 base:py-2.5`}
                >
                  <div
                    id={aboutId}
                    class="base:flex base:min-w-0 base:flex-1 base:basis-40 base:flex-col base:gap-1"
                  >
                    <Eyebrow tone="muted">What this is about</Eyebrow>
                    <span
                      dir="auto"
                      class="base:font-ui-body base:text-ui-base base:leading-ui-snug base:text-ui-ink base:wrap-anywhere"
                    >
                      {aboutLead(about())}
                    </span>
                    <AboutRest about={about()} />
                  </div>
                  <Button
                    variant="quiet"
                    size="sm"
                    class="shrink-0"
                    aria-describedby={aboutId}
                    aria-disabled={sending() ? "true" : undefined}
                    onClick={removeAbout}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </Show>

            <MessageField
              label="How can we help?"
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

            <Field
              label={
                props.address === "optional"
                  ? optionalLabel("Your email address")
                  : "Your email address"
              }
              errors={addressError() ? [addressError()!] : []}
              hint={
                props.address === "optional"
                  ? "We'll email you when there's an answer. Check the address before you send."
                  : "We'll email the answer here. Check the address before you send: it's the only way we can reach you."
              }
            >
              {(field) => (
                <Input
                  {...field}
                  ref={(el) => {
                    addressBox = el;
                  }}
                  size="form"
                  type="email"
                  autocomplete="email"
                  aria-required={props.address === "required" ? "true" : undefined}
                  value={address()}
                  readonly={sending()}
                  onInput={(event) => {
                    setAddress(event.currentTarget.value);
                    setAddressError(undefined);
                  }}
                  class="w-full"
                />
              )}
            </Field>

            <Show when={failure()} keyed>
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
            <Show when={addressError()}>
              <p class={PROSE}>
                <WriteToUs supportEmail={props.supportEmail} />
              </p>
            </Show>

            <div class="base:flex base:flex-col base:items-start base:gap-2">
              <Button variant="primary" type="submit" aria-busy={sending() ? "true" : undefined}>
                <TwoWords rest="Send" busy="Sending…" waiting={sending()} />
              </Button>
              <p class={PROSE}>
                A person reads every request.
                <Show when={props.address === "optional"}> Only you can see this one.</Show>
              </p>
            </div>
          </form>
        }
      >
        {(done) => (
          <Sent
            reference={done().reference}
            replyTo={done().replyTo}
            address={done().address}
            ref={(el) => {
              sentLine = el;
            }}
          />
        )}
      </Show>
    </div>
  );
}
