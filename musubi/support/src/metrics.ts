import { createCounter } from "@shared/observability/metrics";

import type { EmailKind, Product, Sender, SupportError } from "./contract";

/** The name of each metric the Worker writes. */
export const MUSUBI_SUPPORT_METRICS = {
  tickets: "musubi.support.tickets",
  emails: "musubi.support.emails",
  inbox: "musubi.support.inbox",
} as const;

/** Who sent a ticket, or `unknown` when it was refused before that was read. */
export type SenderLabel = Sender | "unknown";

/** How one try at an email ended, or `given_up` once the email is marked as one that no one will send again. The last try of such an email is counted too. */
export type EmailOutcome = "sent" | "failed" | "timed_out" | "given_up";

/** What the inbox was asked for, by route and never by path. */
export type InboxPage =
  | "waiting"
  | "ticket"
  | "ticket_answer"
  | "ticket_close"
  | "ticket_delete"
  | "limit"
  | "limit_answer"
  | "limit_clear"
  | "search"
  | "style"
  | "unknown";

/**
 * `refused` is a request Access, or the check on where a form came from, did not
 * pass. `stale` changed nothing: something the form does not name has happened
 * since.
 */
export type InboxOutcome =
  | "ok"
  | "refused"
  | "stale"
  | Exclude<SupportError, "off" | "too_many" | "ticket_full">;

const tickets = createCounter<{
  product: Product;
  sender: SenderLabel;
  outcome: "ok" | SupportError;
}>({
  name: MUSUBI_SUPPORT_METRICS.tickets,
  description: "Tickets sent by product, kind of sender and outcome",
  unit: "{ticket}",
});

const emails = createCounter<{ kind: EmailKind; outcome: EmailOutcome }>({
  name: MUSUBI_SUPPORT_METRICS.emails,
  description: "Tries at an email, and emails given up, by kind and outcome",
  unit: "{email}",
});

const inbox = createCounter<{ page: InboxPage; outcome: InboxOutcome }>({
  name: MUSUBI_SUPPORT_METRICS.inbox,
  description: "Requests to the inbox by page and outcome",
  unit: "{request}",
});

/** Counts one ticket sent, refused or not. A send that answers with the ticket an earlier one opened is not counted. */
export const metricTicket = (
  product: Product,
  sender: SenderLabel,
  outcome: "ok" | SupportError,
): void => tickets.inc({ product, sender, outcome });

/** Counts one try at an email, or one given up. */
export const metricEmail = (kind: EmailKind, outcome: EmailOutcome): void =>
  emails.inc({ kind, outcome });

/** Counts one request to the inbox. */
export const metricInbox = (page: InboxPage, outcome: InboxOutcome): void =>
  inbox.inc({ page, outcome });
