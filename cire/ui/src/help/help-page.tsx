import { epochMilliseconds } from "@shared/temporal/now";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  onFlush,
  Show,
  untrack,
} from "solid-js";

import Button from "../button";
import { cardClass } from "../card";
import { type SupportRequests, supportReasonWords, type TicketRead } from "../lib/support-requests";
import { RetryAction } from "../session-outage";
import type { HelpAbout } from "./about";
import { LINE_RING } from "./failure";
import { HelpWait } from "./help-outline";
import TicketEntry from "./ticket-entry";
import TicketList, { type HelpTicket } from "./ticket-list";
import WriteToUs from "./write-to-us";

type Found = Extract<TicketRead, { ok: true }>;

const COULD_NOT = {
  list: "We couldn't load your requests.",
  ticket: "We couldn't load this request.",
} as const;

const SAMPLE_ABOUT: HelpAbout = { page: "Guests", subject: "Linden and Ash" };

const SAMPLE_ROWS: readonly HelpTicket[] = ["one", "two", "three"].map((id) => ({
  id,
  about: SAMPLE_ABOUT,
  status: "answered",
  date: 0,
  unread: false,
}));

const SampleRequest = () => (
  <div class={cardClass({ padding: "lg" })}>
    <TicketEntry
      about={SAMPLE_ABOUT}
      reference="CS-000000"
      status="answered"
      messages={[
        { id: "asked", author: "customer", text: "What was asked, on a line.", createdAt: 0 },
        { id: "said", author: "support", text: "And the answer, about as long.", createdAt: 0 },
      ]}
      supportEmail=""
      onWriteAgain={async () => ({ ok: true })}
      onClose={async () => ({ ok: true })}
    />
  </div>
);

export interface HelpPageProps {
  support: Pick<
    SupportRequests,
    "tickets" | "sent" | "readTickets" | "readTicket" | "writeAgain" | "close"
  >;
  /** The request the address names. None shows the list. */
  ticketId: string | undefined;
  onOpen: (id: string) => void;
  onBack: () => void;
  /** The words for a page's key, and some for a key the portal does not know. */
  pageWords: (key: string) => string;
  /** Where to write when Help itself fails. */
  supportEmail: string;
  /** How the portal has a person start a request here. */
  ask: JSX.Element;
}

/**
 * A portal's Help page: the person's own requests, and the one the address
 * names, opened in its place.
 *
 * Opening a request puts focus on it, and leaving it gives focus back to its
 * row, by its own button or the browser's Back. Neither takes focus from
 * somewhere the person has since moved it. A request that is not theirs reads
 * as one that cannot be found, with nothing of it shown, and those words take
 * focus as a request would.
 *
 * A request sent from this page while it shows the list is in the list as soon
 * as it is read again, which the page does by itself.
 *
 * The page follows `ticketId` by its value: an address that names the request on
 * screen once more reads nothing, and leaves what is being written in place.
 *
 * What a person writes again is drawn from what they sent, not read again, so
 * it is on the page before the box closes.
 */
export default function HelpPage(props: HelpPageProps): JSX.Element {
  const [listFailed, setListFailed] = createSignal(false);
  const [opened, setOpened] = createSignal<{ readonly id: string; readonly read: TicketRead }>();
  const [checking, setChecking] = createSignal(false);
  const ticketId = createMemo(() => props.ticketId);
  const headingId = createUniqueId();
  let root: HTMLElement | undefined;
  let leftId: string | undefined;
  let takesFocus = false;
  let hasOpened = false;

  const aboutWords = (about: Found["ticket"]["about"]): HelpAbout => ({
    page: props.pageWords(about.page),
    subject: about.subject?.name,
    reason: about.reason && supportReasonWords(about.reason),
  });

  const rows = createMemo(() =>
    props.support.tickets()?.map(({ id, about, status, lastMessageAt, unread }) => ({
      id,
      about: aboutWords(about),
      status,
      date: lastMessageAt,
      unread,
    })),
  );

  const read = () => {
    const shown = opened();
    return shown !== undefined && shown.id === ticketId() ? shown.read : undefined;
  };
  const found = () => {
    const shown = read();
    return shown?.ok ? shown : undefined;
  };
  const refusal = () => {
    const shown = read();
    return shown && !shown.ok ? shown.reason : undefined;
  };

  function moveFocus() {
    if (!takesFocus || !root) return;
    const at = document.activeElement;
    if (at !== root && at !== document.body && at !== null) {
      takesFocus = false;
      return;
    }
    const index = untrack(rows)?.findIndex(({ id }) => id === leftId) ?? -1;
    const to =
      untrack(ticketId) === undefined
        ? root.querySelectorAll<HTMLElement>("li > button")[index]
        : [...root.querySelectorAll<HTMLElement>("article, [data-not-found]")].find(
            (part) => !part.closest("[inert]"),
          );
    if (to) takesFocus = false;
    (to ?? root).focus();
  }

  async function readList() {
    const isRead = await props.support.readTickets();
    if (isRead === null) return;
    setListFailed(!isRead);
    setChecking(false);
    flush();
    if (untrack(ticketId) === undefined) moveFocus();
  }

  async function readOne(id: string) {
    const answer = await props.support.readTicket(id);
    if (id !== untrack(ticketId)) return;
    setOpened({ id, read: answer });
    setChecking(false);
    flush();
    moveFocus();
  }

  const load = (id: string | undefined) => (id === undefined ? readList() : readOne(id));

  createEffect(ticketId, (id, before) => {
    if (hasOpened) {
      leftId = before;
      takesFocus = true;
    }
    hasOpened = true;
    setOpened(undefined);
    setChecking(false);
    moveFocus();
    void load(id);
  });

  createEffect(
    () => props.support.sent(),
    () => {
      if (untrack(ticketId) === undefined) void readList();
    },
    { defer: true },
  );

  function retry() {
    setChecking(true);
    onFlush(() => void load(untrack(ticketId)));
  }

  function change(id: string, next: (from: Found) => Found) {
    setOpened((shown) =>
      shown?.id === id && shown.read.ok ? { id, read: next(shown.read) } : shown,
    );
  }

  async function writeAgain(id: string, text: string) {
    const outcome = await props.support.writeAgain(id, text);
    if (outcome.ok) {
      change(id, ({ ticket, messages }) => ({
        ok: true,
        ticket: { ...ticket, status: "new" },
        messages: [
          ...messages,
          {
            id: crypto.randomUUID(),
            author: "customer",
            text,
            createdAt: epochMilliseconds(),
          },
        ],
      }));
    }
    return outcome;
  }

  async function close(id: string) {
    const outcome = await props.support.close(id);
    if (outcome.ok) {
      change(id, (from) => ({ ...from, ticket: { ...from.ticket, status: "closed" } }));
    }
    return outcome;
  }

  const Failed = (told: { what: keyof typeof COULD_NOT }) => (
    <div class="base:flex base:flex-col base:gap-3">
      <Notice
        tone="danger"
        alert
        class="max-w-prose"
        action={<RetryAction checking={checking()} onRetry={retry} />}
      >
        {COULD_NOT[told.what]}
      </Notice>
      <p class="base:font-ui-body base:text-ui-sm base:leading-ui-normal base:text-ui-ink-secondary">
        <WriteToUs supportEmail={props.supportEmail} />
      </p>
    </div>
  );

  return (
    <section
      ref={(el) => {
        root = el;
      }}
      tabindex="-1"
      aria-label={ticketId() === undefined ? undefined : "Help"}
      aria-labelledby={ticketId() === undefined ? headingId : undefined}
      data-help-page
      class={`base:flex base:w-full base:max-w-3xl base:flex-col base:gap-6 base:rounded-ui-sm ${LINE_RING}`}
    >
      <Show
        when={ticketId()}
        keyed
        fallback={
          <>
            <header class="base:flex base:flex-wrap base:items-end base:justify-between base:gap-x-6 base:gap-y-4">
              <div class="base:flex base:min-w-0 base:flex-1 base:basis-60 base:flex-col base:gap-1.5">
                <h2
                  id={headingId}
                  class="base:font-ui-display base:text-ui-lg base:leading-ui-tight base:font-light base:text-ui-ink"
                >
                  Help
                </h2>
                <p class="base:max-w-prose base:font-ui-body base:text-ui-base base:leading-ui-normal base:text-ui-ink-secondary">
                  Your requests, and our answers. Only you can see them.
                </p>
              </div>
              {props.ask}
            </header>
            <Show
              when={rows()}
              fallback={
                <Show
                  when={listFailed()}
                  fallback={
                    <HelpWait says="Loading your requests…">
                      <TicketList tickets={SAMPLE_ROWS} onOpen={() => {}} />
                    </HelpWait>
                  }
                >
                  <Failed what="list" />
                </Show>
              }
            >
              {(tickets) => <TicketList tickets={tickets()} onOpen={props.onOpen} />}
            </Show>
          </>
        }
      >
        {(id) => (
          <>
            <Button variant="quiet" size="sm" class="self-start" onClick={() => props.onBack()}>
              <span aria-hidden="true">← </span>All requests
            </Button>
            <Show
              when={read()}
              fallback={
                <HelpWait says="Loading this request…">
                  <SampleRequest />
                </HelpWait>
              }
            >
              <Show when={found()}>
                {(shown) => (
                  <div class={cardClass({ padding: "lg" })}>
                    <TicketEntry
                      about={aboutWords(shown().ticket.about)}
                      reference={shown().ticket.reference}
                      status={shown().ticket.status}
                      messages={shown().messages}
                      supportEmail={props.supportEmail}
                      onWriteAgain={(text) => writeAgain(id, text)}
                      onClose={() => close(id)}
                    />
                  </div>
                )}
              </Show>
              <Show when={refusal() === "not_found"}>
                <div tabindex="-1" data-not-found class={`base:rounded-ui-sm ${LINE_RING}`}>
                  <EmptyState
                    title="We can't find this request"
                    description="Only the account a request was sent from can open it. Check which account you're signed in with."
                  />
                </div>
              </Show>
              <Show when={refusal() === "failed"}>
                <Failed what="ticket" />
              </Show>
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}
