import type { EnquiryDetails } from "@cire/dietary/enquiry-details";
import Button from "@cire/ui/button";
import Card, { cardBoxClass } from "@cire/ui/card";
import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import Eyebrow from "@cire/ui/eyebrow";
import { createDraftKey } from "@cire/ui/lib/draft-key";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, onFlush, refresh, Show } from "solid-js";

import {
  CONVERSATION_ENDED,
  endedConversation,
  friendlyEnquiryError,
  getEnquiryMessages,
  QuoteChanged,
  QuoteCurrencyChanged,
  replyToEnquiry,
  STILL_OPENING,
  submitQuote,
  type VendorEnquiryConversation,
  type VendorEnquiryMessage,
} from "../lib/enquiries-store";
import { belowSmallestUnitError, formatMinor, parseMinor } from "../lib/money";
import { haptic } from "../lib/touch-feedback";

const QUOTE_FORM_CLASS = `${cardBoxClass({ fill: "none", nested: true })} flex flex-col gap-4 p-4`;

interface VendorEnquiryThreadProps {
  enquiryId: string;
  routing: "thread" | "email";
  /** Whether the enquiry has gone to the listing's address by email. */
  emailed: boolean;
  /** The wedding's currency, as the inbox row held it. Unknown: no quote can be sent. */
  currency: string | undefined;
  /** False while there is no conversation to write in. Unknown keeps the forms, and the API refuses. */
  canReply?: boolean;
  /** Whether an email will tell the vendor when it opens. Unknown promises nothing. */
  willEmail?: boolean;
  /** What the couple chose to send, as the inbox row held it. */
  details?: EnquiryDetails | undefined;
  onBack: () => void;
  onQuoted?: () => void;
}

export default function VendorEnquiryThread(props: VendorEnquiryThreadProps) {
  const { authFetch } = useAuth();

  const [endedNow, setEndedNow] = createSignal(false);
  const readOnly = () => props.canReply === false || ended();

  const [messages, setMessages] = createSignal<
    VendorEnquiryConversation | { error: unknown } | undefined
  >(
    async () => {
      try {
        return await getEnquiryMessages(authFetch, props.enquiryId);
      } catch (error) {
        return { error };
      }
    },
    { loadingValue: undefined },
  );
  const [rereading, setRereading] = createSignal(false);
  const reading = () => messages() === undefined || rereading();
  const readFailed = () => {
    const now = messages();
    return now !== undefined && "error" in now;
  };
  const reread = () => {
    setRereading(true);
    onFlush(() => void refresh(messages).finally(() => setRereading(false)));
  };

  let seenMinor: number | null = null;
  createEffect(
    () => {
      const now = messages();
      return now && "quotedMinor" in now ? now : null;
    },
    (shown) => {
      if (shown) seenMinor = shown.quotedMinor;
    },
  );

  const ended = () => {
    const now = messages();
    return endedNow() || (now !== undefined && "ended" in now && now.ended);
  };

  const sentByEmail = () => props.routing === "email";
  const thread = () => {
    const now = messages();
    return (now && "messages" in now && !ended() ? now.messages : []).map(
      (m): MessageThreadItem => {
        const byColleague = m.side === "vendor" && !m.mine;
        return {
          id: m.id,
          from: m.side === "vendor" ? "me" : "them",
          sender: byColleague ? (m.senderName ?? undefined) : undefined,
          byAnother: byColleague ? "A colleague" : undefined,
          body: m.body,
          sentAt: m.createdAt,
          undelivered: m.id === "pending" && !(sentByEmail() && props.emailed),
        };
      },
    );
  };

  const opening = () => props.canReply === false && !sentByEmail();
  const noConversation = () => {
    if (!opening()) return "This enquiry goes out by email, so you can't reply to it here.";
    return props.willEmail ? `${STILL_OPENING} We'll email you when you can reply.` : STILL_OPENING;
  };

  const addSent = (sent: VendorEnquiryMessage | null) => {
    const now = messages();
    if (sent && now && "messages" in now && !reading())
      setMessages({
        ...now,
        messages: [sent, ...now.messages.filter((m) => m.id !== sent.id)],
        quotedMinor: seenMinor,
      });
    else reread();
  };

  const [replyError, setReplyError] = createSignal<string | null>(null);

  async function send(text: string, key: string) {
    setReplyError(null);
    let sent: VendorEnquiryMessage;
    try {
      sent = await replyToEnquiry(authFetch, props.enquiryId, text, key);
    } catch (err) {
      haptic("reject");
      if (endedConversation(err)) {
        setEndedNow(true);
        throw err;
      }
      setReplyError(friendlyEnquiryError(err));
      throw err;
    }
    haptic("commit");
    addSent(sent);
  }

  const [quoteAmount, setQuoteAmount] = createSignal("");
  const [quoteNote, setQuoteNote] = createSignal("");
  const [quoting, setQuoting] = createSignal(false);
  const [quoteError, setQuoteError] = createSignal<string | null>(null);

  const [leftAmount, setLeftAmount] = createSignal(false);
  const typeAmount = (text: string) => {
    setQuoteAmount(text);
    setLeftAmount(false);
    setQuoteError(null);
  };

  const [changedCurrency, setChangedCurrency] = createSignal<string | null>(null);
  const currency = () => changedCurrency() ?? props.currency;

  const quote = () => {
    const code = currency();
    const amountMinor = code ? parseMinor(quoteAmount(), code) : null;
    return code && amountMinor ? { amountMinor, currency: code } : null;
  };

  const quoteHint = () => {
    if (!currency()) return "Refresh the page to send a quote.";
    const now = quote();
    return now ? formatMinor(now.amountMinor, now.currency) : undefined;
  };

  const quoteErrors = () => {
    const code = currency();
    const tooSmall = code && leftAmount() ? belowSmallestUnitError(quoteAmount(), code) : null;
    return [quoteError(), tooSmall].filter((error) => error !== null);
  };

  const quoteKey = createDraftKey();
  const quoteDisabled = () => quoting() || quote() === null;

  async function handleQuote() {
    const sending = quote();
    if (quoting() || !sending) return;
    const note = quoteNote().trim() || undefined;
    setQuoting(true);
    setQuoteError(null);
    try {
      const draft = { ...sending, seenMinor, note };
      const { enquiry, message } = await submitQuote(authFetch, props.enquiryId, {
        ...draft,
        key: quoteKey.keyFor(JSON.stringify(draft)),
      });
      quoteKey.sent();
      haptic("commit");
      toast.success("Quote sent");
      props.onQuoted?.();
      setQuoteAmount("");
      seenMinor = enquiry.quotedMinor;
      addSent(message);
    } catch (err) {
      haptic("reject");
      if (endedConversation(err)) {
        setEndedNow(true);
        return;
      }
      if (err instanceof QuoteCurrencyChanged) {
        setChangedCurrency(err.currency);
        setQuoteAmount("");
      }
      if (err instanceof QuoteChanged) {
        seenMinor = err.quotedMinor;
        reread();
      }
      setQuoteError(friendlyEnquiryError(err));
    } finally {
      setQuoting(false);
    }
  }

  return (
    <Card>
      <Button variant="quiet" size="sm" onClick={() => props.onBack()} class="self-start">
        ← Back to enquiries
      </Button>

      <Notice tone="info">
        Enquiries aren't end-to-end encrypted. cire can read these messages to keep the marketplace
        safe — please don't share passwords or card details.
      </Notice>

      <Show when={props.details}>
        {(details) => <EnquiryDetailsBox title="From the couple" details={details()} nested />}
      </Show>

      <MessageThread
        messages={thread()}
        loading={reading()}
        openedBy="them"
        error={readFailed() && !reading() ? "Could not load messages. Please refresh." : null}
        emptyHint={readOnly() ? undefined : "Your reply will start the thread."}
        reply={readOnly() ? undefined : { onSend: send, error: replyError() }}
        ended={ended() ? { words: CONVERSATION_ENDED, justNow: endedNow() } : null}
      />

      <Show when={props.canReply === false && !ended()}>
        <Notice tone="info" size="sm">
          {noConversation()}
        </Notice>
      </Show>

      <Show when={!readOnly()}>
        <div class={QUOTE_FORM_CLASS}>
          <Eyebrow>Send a quote</Eyebrow>

          <Field
            label={currency() ? `Quote amount (${currency()})` : "Quote amount"}
            hint={quoteHint()}
            errors={quoteErrors()}
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                type="number"
                min="0"
                step="any"
                value={quoteAmount()}
                onInput={(e) => typeAmount(e.currentTarget.value)}
                onBlur={() => setLeftAmount(true)}
                disabled={quoting() || !currency()}
                class="max-w-48"
              />
            )}
          </Field>

          <Field
            label={
              <>
                Note <span class="tracking-ui-normal normal-case">(optional)</span>
              </>
            }
            hint="Anything the couple should know about the quote."
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                maxlength={2000}
                value={quoteNote()}
                onInput={(e) => setQuoteNote(e.currentTarget.value)}
                disabled={quoting()}
              />
            )}
          </Field>

          <Button
            variant="primary"
            onClick={() => void handleQuote()}
            disabled={quoteDisabled()}
            class="self-start"
          >
            {quoting() ? "Sending quote…" : "Send quote"}
          </Button>
        </div>
      </Show>
    </Card>
  );
}
