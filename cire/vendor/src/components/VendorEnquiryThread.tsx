import type { EnquiryDetails } from "@cire/dietary/enquiry-details";
import Button from "@cire/ui/button";
import Card, { cardBoxClass } from "@cire/ui/card";
import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import Eyebrow from "@cire/ui/eyebrow";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, onFlush, refresh, Show } from "solid-js";

import {
  friendlyEnquiryError,
  getEnquiryMessages,
  ONLY_THE_CLAIMANT,
  QuoteCurrencyChanged,
  replyToEnquiry,
  submitQuote,
  type VendorEnquiryMessage,
} from "../lib/enquiries-store";
import { belowSmallestUnitError, formatMinor, parseMinor } from "../lib/money";
import { haptic } from "../lib/touch-feedback";

const QUOTE_FORM_CLASS = `${cardBoxClass({ fill: "none", nested: true })} flex flex-col gap-4 p-4`;

interface VendorEnquiryThreadProps {
  enquiryId: string;
  /** The wedding's currency, as the inbox row held it. Unknown: no quote can be sent. */
  currency: string | undefined;
  /** False for a member who may only read. Unknown keeps the forms, and the API refuses. */
  canReply?: boolean;
  /** What the couple chose to send, as the inbox row held it. */
  details?: EnquiryDetails | undefined;
  ownProfileId: string;
  onBack: () => void;
  onQuoted?: () => void;
}

export default function VendorEnquiryThread(props: VendorEnquiryThreadProps) {
  const { authFetch } = useAuth();

  const readOnly = () => props.canReply === false;

  const [messages, setMessages] = createSignal<
    { list: VendorEnquiryMessage[] } | { error: unknown } | undefined
  >(
    async () => {
      try {
        return { list: await getEnquiryMessages(authFetch, props.enquiryId) };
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

  const thread = () => {
    const now = messages();
    return (now && "list" in now ? now.list : []).map((m): MessageThreadItem => ({
      id: m.id,
      from: m.senderProfileId === props.ownProfileId ? "me" : "them",
      body: m.body,
      sentAt: m.createdAt,
      undelivered: m.id === "pending",
    }));
  };

  const [replyError, setReplyError] = createSignal<string | null>(null);

  async function send(text: string) {
    setReplyError(null);
    let sent: VendorEnquiryMessage;
    try {
      sent = await replyToEnquiry(authFetch, props.enquiryId, text);
    } catch (err) {
      haptic("reject");
      const message = friendlyEnquiryError(err);
      setReplyError(message);
      toast.error(message);
      throw err;
    }
    haptic("commit");
    const now = messages();
    if (now && "list" in now && !reading()) setMessages({ list: [sent, ...now.list] });
    else reread();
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

  const quoteDisabled = () => quoting() || quote() === null;

  async function handleQuote() {
    const sending = quote();
    if (quoting() || !sending) return;
    const note = quoteNote().trim() || undefined;
    setQuoting(true);
    setQuoteError(null);
    try {
      await submitQuote(authFetch, props.enquiryId, { ...sending, note });
      haptic("commit");
      toast.success("Quote sent");
      props.onQuoted?.();
      setQuoteAmount("");
      reread();
    } catch (err) {
      haptic("reject");
      if (err instanceof QuoteCurrencyChanged) {
        setChangedCurrency(err.currency);
        setQuoteAmount("");
      }
      const message = friendlyEnquiryError(err);
      setQuoteError(message);
      toast.error(message);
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
        emptyHint={readOnly() ? "No messages yet." : "Your reply will start the thread."}
        reply={readOnly() ? undefined : { onSend: send, error: replyError() }}
      />

      <Show when={!readOnly()} fallback={<Notice tone="info">{ONLY_THE_CLAIMANT}</Notice>}>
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
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                placeholder="Anything the couple should know about the quote"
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
