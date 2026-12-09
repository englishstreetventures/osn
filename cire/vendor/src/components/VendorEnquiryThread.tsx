import Button from "@cire/ui/button";
import Card, { cardBoxClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, onFlush, refresh } from "solid-js";

import {
  friendlyEnquiryError,
  getEnquiryMessages,
  replyToEnquiry,
  submitQuote,
  type VendorEnquiryMessage,
} from "../lib/enquiries-store";
import { haptic } from "../lib/touch-feedback";

const QUOTE_FORM_CLASS = `${cardBoxClass({ fill: "none", nested: true })} flex flex-col gap-4 p-4`;

const aud = new Intl.NumberFormat(undefined, { style: "currency", currency: "AUD" });

interface VendorEnquiryThreadProps {
  enquiryId: string;
  ownProfileId: string;
  onBack: () => void;
  onQuoted?: () => void;
}

export default function VendorEnquiryThread(props: VendorEnquiryThreadProps) {
  const { authFetch } = useAuth();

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

  const parsedAmount = () => {
    const n = Number(quoteAmount());
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const quoteDisabled = () => quoting() || parsedAmount() === null;

  async function handleQuote() {
    if (quoteDisabled()) return;
    const major = parsedAmount()!;
    const minor = Math.round(major * 100);
    const note = quoteNote().trim() || undefined;
    setQuoting(true);
    setQuoteError(null);
    try {
      await submitQuote(authFetch, props.enquiryId, minor, note);
      haptic("commit");
      toast.success("Quote sent");
      props.onQuoted?.();
      setQuoteAmount("");
      reread();
    } catch (err) {
      haptic("reject");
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

      <MessageThread
        messages={thread()}
        loading={reading()}
        error={readFailed() ? "Could not load messages. Please refresh." : null}
        emptyHint="Your reply will start the thread."
        reply={{ onSend: send, error: replyError() }}
      />

      <div class={QUOTE_FORM_CLASS}>
        <Eyebrow>Send a quote</Eyebrow>

        <Field
          label="Quote amount"
          hint={parsedAmount() !== null ? aud.format(parsedAmount()!) : undefined}
          errors={quoteError() ? [quoteError()!] : undefined}
        >
          {(field) => (
            <div class="flex items-center gap-2">
              <span aria-hidden="true" class="font-body text-text-muted text-ui-base">
                $
              </span>
              <Input
                size="form"
                {...field}
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={quoteAmount()}
                onInput={(e) => setQuoteAmount(e.currentTarget.value)}
                disabled={quoting()}
                class="max-w-48"
              />
            </div>
          )}
        </Field>

        <Field
          label={
            <>
              Note <span class="lowercase">(optional)</span>
            </>
          }
        >
          {(field) => (
            <Input
              size="form"
              {...field}
              placeholder="Anything the couple should know about the quote"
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
    </Card>
  );
}
