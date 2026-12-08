import Button from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { Notice } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import type { EnquiryListItem, EnquiryMessage } from "../lib/enquiries-store";
// Shared, memoised formatters — see `lib/money.ts`.
import { formatMinor } from "../lib/money";
import { categoryLabel } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";

interface EnquiryThreadProps {
  enquiry: EnquiryListItem;
  messages: EnquiryMessage[];
  loading: boolean;
  error: string | null;
  ownProfileId: string;
  currency: string;
  canEdit: boolean;
  onBack: () => void;
  onSend: (message: string) => Promise<void>;
  onAddToBudget: () => Promise<void>;
}

/** The thread's quote line shows whole units — no cents. */
const fmtMinor = (minor: number, currency: string): string =>
  formatMinor(minor, currency, { wholeUnits: true });

/**
 * What an enquiry sent by email says in place of the reply box: whether the
 * email has gone or was given up, and whether it carried an address. The
 * address is the sender's (`createdBy`), so only they read "your".
 */
function emailNote(enquiry: EnquiryListItem, ownProfileId: string): string {
  const vendor = enquiry.vendorName;
  if (enquiry.emailFailed) return `We couldn't email ${vendor}. Try contacting them another way.`;
  if (!enquiry.emailed) return `Sending to ${vendor} by email.`;
  if (!enquiry.emailCarriesAddress) {
    return `Sent to ${vendor} by email. They can reply once they subscribe to Cire Vendor Pro.`;
  }
  return enquiry.createdBy === ownProfileId
    ? `Sent to ${vendor} by email with your email address; they reply to you there.`
    : `Sent to ${vendor} by email with the email address of the host who sent it; they reply to that host there.`;
}

export default function EnquiryThread(props: EnquiryThreadProps) {
  const byEmail = () => props.enquiry.routing === "email";
  const messages = () =>
    props.messages.map((m): MessageThreadItem => ({
      id: m.id,
      from: m.senderProfileId === props.ownProfileId ? "me" : "them",
      body: m.body,
      sentAt: m.createdAt,
      // The API's stand-in for the couple's first message: held until the
      // vendor has an account to receive it, or, sent by email, until the
      // email has gone.
      undelivered: m.id === "pending" && !(byEmail() && props.enquiry.emailed),
    }));

  /** Rejects on failure, so the reply box keeps the words. */
  async function send(text: string) {
    try {
      await props.onSend(text);
    } catch (err) {
      haptic("reject");
      toast.error("Couldn't send your message. Please try again.");
      throw err;
    }
    haptic("commit");
  }

  return (
    <div class="flex flex-col gap-4">
      {/* Back + header */}
      <div class="flex items-center gap-3">
        <Button variant="link" type="button" onClick={props.onBack} aria-label="Back">
          ← Back
        </Button>
        <div class="flex flex-1 flex-wrap items-center gap-2">
          {/* A vendor's name is user data and can be one long word. */}
          <span class="text-text text-ui-base min-w-0 font-medium wrap-anywhere">
            {props.enquiry.vendorName}
          </span>
          <Chip treatment="tag">{categoryLabel(props.enquiry.category)}</Chip>
        </div>
      </div>

      {/* Non-E2E notice. `info`, and no `alert`: it is standing house-keeping
          about the channel, not a response to anything the host just did. */}
      <Notice tone="info">
        Enquiries aren't end-to-end encrypted. cire can read these messages to keep the marketplace
        safe — please don't share passwords or card details.
      </Notice>

      {/* Quote card */}
      <Show when={props.enquiry.quotedMinor != null}>
        <div
          class={`${cardBoxClass({ nested: true })} flex flex-wrap items-center gap-3 px-3 py-2`}
        >
          <Eyebrow as="span" tone="muted">
            Quote
          </Eyebrow>
          <span class="text-text text-ui-base flex-1 font-medium">
            {fmtMinor(props.enquiry.quotedMinor!, props.currency)}
          </span>
          <Show when={props.canEdit}>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void props
                  .onAddToBudget()
                  .then(() => haptic("commit"))
                  .catch(() => haptic("reject"));
              }}
            >
              Add to budget
            </Button>
          </Show>
        </div>
      </Show>

      <MessageThread
        messages={messages()}
        loading={props.loading}
        error={props.error}
        emptyHint="Your message will start the thread."
        reply={props.canEdit && !byEmail() ? { onSend: send } : undefined}
      />

      {/* An enquiry sent by email has no thread to reply in: the vendor
          answers by email, so this says where the message went instead, and
          warns once Cire has given the email up. The vendor's name in it can
          be one long word. */}
      <Show when={byEmail()}>
        <Notice tone={props.enquiry.emailFailed ? "warn" : "info"} size="sm">
          <span class="wrap-anywhere">{emailNote(props.enquiry, props.ownProfileId)}</span>
        </Notice>
      </Show>
    </div>
  );
}
