import Button from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import { EnquiryDetailsBox } from "@cire/ui/enquiry-details";
import Eyebrow from "@cire/ui/eyebrow";
import MessageThread, { type MessageThreadItem } from "@cire/ui/message-thread";
import Reveal from "@cire/ui/reveal";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, Show } from "solid-js";

import { isAuthExpired } from "../lib/api";
import type { BudgetItemRow } from "../lib/budget-store";
import {
  awaitingVendor,
  closedWords,
  CONVERSATION_ENDED,
  endedConversation,
  enquirySignedOut,
  enquiryIsGone,
  listingIsGone,
} from "../lib/enquiries-api";
import type { EnquiryListItem, EnquiryMessage } from "../lib/enquiries-store";
import type { EnquiryMoveState } from "../lib/enquiry-move";
import { ENQUIRY_PRIVACY_NOTE } from "../lib/enquiry-privacy";
import type { LineAction } from "../lib/line-panel";
import { formatMinor } from "../lib/money";
import { TEXT_BUTTON } from "../lib/question-look";
import { categoryLabel } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { type LinkableLines, OLDER_LINE_WORDS } from "../lib/vendor-budget";
import EnquiryMove, { SENDER_LEFT_ADVICE } from "./EnquiryMove";
import { LineChoice } from "./VendorBudget";

interface EnquiryThreadProps {
  enquiry: EnquiryListItem;
  messages: EnquiryMessage[];
  /** Set once the conversation has ended or its vendor has left Cire; `justNow` when a reply from here found that out. */
  ended: { justNow: boolean } | null;
  loading: boolean;
  error: string | null;
  ownProfileId: string;
  /** The wedding's currency; `null` until it is read, and the quote waits for it. */
  currency: string | null;
  canEdit: boolean;
  onBack: () => void;
  onDelete: (click: MouseEvent) => void;
  onSend: (message: string, key: string) => Promise<void>;
  /** What the budget has for this vendor, in words; `null` when it has nothing. */
  inBudget: string | null;
  /** The lines this vendor may already be, while the couple are asked which. */
  choice: LinkableLines | null;
  /** A budget write is out, for this enquiry or another. */
  busy: boolean;
  /** What is out for this one. */
  out: LineAction | null;
  /** Why the last one was refused. */
  refusal: string | null;
  onAddToBudget: () => void;
  /** The answer to the question: a line that is there, or a new one. */
  onLinkLine: (line: BudgetItemRow) => void;
  onNewLine: () => void;
  onCancelChoice: () => void;
  /** The plan has no vendor list, so a quote has no way to the budget. */
  listLocked?: boolean;
  /** Where the enquiry stands with its move to a conversation, if anywhere. */
  move?: EnquiryMoveState | null;
  onMove?: () => void;
}

function emailNote(enquiry: EnquiryListItem, ownProfileId: string, moveAdvises: boolean): string {
  const vendor = enquiry.vendorName;
  if (enquiry.emailFailed) {
    return `We couldn't email ${vendor}.${moveAdvises ? "" : " Try contacting them another way."}`;
  }
  if (!enquiry.emailed) return `Sending to ${vendor} by email.`;
  if (!enquiry.emailCarriesAddress) {
    if (moveAdvises || enquiry.senderLeft) return `Sent to ${vendor} by email.`;
    return `Sent to ${vendor} by email. They can reply once they subscribe to Cire Vendor Pro.`;
  }
  return enquiry.createdBy === ownProfileId
    ? `Sent to ${vendor} by email with your email address; they reply to you there.`
    : `Sent to ${vendor} by email with the email address of the host who sent it; they reply to that host there.`;
}

export default function EnquiryThread(props: EnquiryThreadProps) {
  const closed = () => props.enquiry.closedAfter ?? null;
  const byEmail = () => closed() === null && props.enquiry.routing === "email";
  const ended = () => {
    const closedAfter = closed();
    if (closedAfter === null && !props.ended) return null;
    return {
      words: closedAfter ? closedWords(closedAfter, props.enquiry.vendorName) : CONVERSATION_ENDED,
      justNow: props.ended?.justNow ?? false,
    };
  };
  const move = () => (props.canEdit && byEmail() ? (props.move ?? null) : null);
  const moveAdvises = () => {
    const state = move();
    return typeof state === "object" ? state?.kept === "sender_left" : state !== null;
  };
  const waiting = () =>
    !byEmail() &&
    !ended() &&
    props.enquiry.zapChatId === null &&
    props.messages.every((m) => m.id === "pending");
  const wentByEmail = () => props.enquiry.emailedUnclaimed || props.enquiry.emailed;
  const [refusedAsWaiting, setRefusedAsWaiting] = createSignal(false);
  const waitingNote = () => {
    const { vendorName, emailedUnclaimed, senderLeft } = props.enquiry;
    const [waits, writeAgain] = wentByEmail()
      ? [
          `We've emailed your message to ${vendorName}.`,
          emailedUnclaimed
            ? "You can write again here once they join Cire."
            : "You can write again here once the conversation opens, usually within a day.",
        ]
      : [`Your message hasn't reached ${vendorName} yet.`, "You can write again once it has."];
    if (!props.canEdit) return waits;
    return `${waits} ${senderLeft ? SENDER_LEFT_ADVICE : writeAgain}`;
  };
  const messages = () =>
    props.messages.map((m): MessageThreadItem => ({
      id: m.id,
      from: m.side === "couple" ? "me" : "them",
      sender: m.senderName ?? undefined,
      byAnother: m.side === "couple" && !m.mine ? "Your co-host" : undefined,
      body: m.body,
      sentAt: m.createdAt,
      undelivered: m.id === "pending" && !wentByEmail() && closed() === null,
    }));

  async function send(text: string, key: string) {
    setRefusedAsWaiting(false);
    try {
      await props.onSend(text, key);
    } catch (err) {
      if (enquiryIsGone(err)) throw err;
      haptic("reject");
      if (awaitingVendor(err)) setRefusedAsWaiting(true);
      else if (
        !endedConversation(err) &&
        !listingIsGone(err) &&
        !isAuthExpired(err) &&
        !enquirySignedOut(err)
      ) {
        toast.error("Couldn't send your message. Please try again.");
      }
      throw err;
    }
    haptic("commit");
  }

  return (
    <div class="flex flex-col gap-4" data-enquiry-thread>
      <div class="flex items-center gap-3 max-[20rem]:flex-wrap max-[20rem]:justify-between">
        <Button variant="link" type="button" onClick={props.onBack} aria-label="Back">
          ← Back
        </Button>
        <div class="flex flex-1 flex-wrap items-center gap-2 max-[20rem]:order-last max-[20rem]:basis-full">
          <span class="text-text text-ui-base min-w-0 font-medium wrap-anywhere">
            {props.enquiry.vendorName}
          </span>
          <Chip treatment="tag">{categoryLabel(props.enquiry.category)}</Chip>
        </div>
        <Show when={props.canEdit}>
          <Button
            variant="bareDanger"
            type="button"
            class={TEXT_BUTTON}
            aria-label={`Delete enquiry with ${props.enquiry.vendorName}`}
            onClick={(click) => props.onDelete(click)}
          >
            Delete enquiry
          </Button>
        </Show>
      </div>

      <Notice tone="info">{ENQUIRY_PRIVACY_NOTE}</Notice>

      <Show when={props.enquiry.quotedMinor != null && props.currency !== null}>
        <div class="flex flex-col">
          <div
            class={`${cardBoxClass({ nested: true })} flex flex-wrap items-center gap-3 px-3 py-2`}
            data-quote-card
          >
            <Eyebrow as="span" tone="muted">
              Quote
            </Eyebrow>
            <span class="text-text text-ui-base flex-1 font-medium">
              {formatMinor(props.enquiry.quotedMinor!, props.currency!, { wholeUnits: "exact" })}
            </span>
            <Show
              when={props.inBudget}
              fallback={
                <Show when={props.canEdit && !props.listLocked && props.choice === null}>
                  <Button
                    variant="primary"
                    size="sm"
                    data-add-to-budget
                    aria-disabled={props.busy ? "true" : undefined}
                    onClick={() => {
                      if (!props.busy) props.onAddToBudget();
                    }}
                  >
                    {props.out === "add" ? "Adding…" : "Add to budget"}
                  </Button>
                </Show>
              }
            >
              {(said) => (
                <span class="text-text-muted text-ui-sm" data-in-budget tabindex="-1">
                  {said()}
                </span>
              )}
            </Show>
          </div>
          <Reveal when={props.choice !== null}>
            <div class="pt-4" data-line-choice>
              <LineChoice
                reason={OLDER_LINE_WORDS}
                lines={props.choice ?? { alike: [], other: [] }}
                offersNew
                newNeedsName={false}
                busy={props.busy}
                saving={props.out === "choose"}
                refusal={props.refusal}
                onLink={props.onLinkLine}
                onNew={props.onNewLine}
                onCancel={props.onCancelChoice}
              />
            </div>
          </Reveal>
        </div>
      </Show>

      <Show when={props.enquiry.details}>
        {(details) => <EnquiryDetailsBox title="Sent with your enquiry" details={details()} />}
      </Show>

      <MessageThread
        messages={messages()}
        loading={props.loading}
        error={props.error}
        emptyHint="Your message will start the thread."
        reply={props.canEdit && !byEmail() && !waiting() ? { onSend: send } : undefined}
        ended={ended()}
      />

      <Show when={waiting() || (refusedAsWaiting() && closed() === null)}>
        <Notice tone="info" size="sm" alert={refusedAsWaiting()}>
          <span class="wrap-anywhere">{waitingNote()}</span>
        </Notice>
      </Show>

      <Show when={byEmail()}>
        <Notice tone={props.enquiry.emailFailed ? "warn" : "info"} size="sm">
          <span class="wrap-anywhere">
            {emailNote(props.enquiry, props.ownProfileId, moveAdvises())}
          </span>
        </Notice>
      </Show>

      <Show when={move()}>
        {(state) => (
          <EnquiryMove
            vendorName={props.enquiry.vendorName}
            state={state()}
            onMove={() => props.onMove?.()}
          />
        )}
      </Show>
    </div>
  );
}
