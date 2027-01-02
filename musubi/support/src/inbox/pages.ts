import { epochMillisecondsToIso } from "@shared/temporal/iso";

import type {
  EmailState,
  EpochMilliseconds,
  LimitKind,
  Product,
  Sender,
  TicketStatus,
  UtcDay,
} from "../contract";
import { LIMIT_WORDS } from "../limits";
import {
  PREVIEW,
  type After,
  type Alert,
  type AlertRow,
  type FoundTicket,
  type Group,
  type GroupTicket,
  type OwnMessage,
  type OwnTicketPage,
  type Waiting,
  type WaitingGroup,
  type WaitingRow,
  type WaitingTicket,
} from "../owner";
import { markup, type Markup } from "./html";
import { STYLE_ADDRESS } from "./style";

/** The name of each field a form of the inbox sends. */
export const FIELDS = {
  text: "text",
  term: "term",
  /** A random key that makes a second send of one answer add nothing. */
  key: "key",
  /** The newest message on the page, or for a group one for each ticket: its id, a space and the message's. */
  seen: "seen",
  /** When the alert on the page was raised. */
  raised: "raised",
} as const;

/** The query field that names where a page of the waiting list starts. */
export const AFTER = "after";

const PRODUCT = { cire: "Cire", musubi: "Musubi" } as const satisfies Readonly<
  Record<Product, string>
>;

const SENDER = {
  host: "Host",
  vendor: "Vendor",
  account: "Account holder",
  guest: "Guest",
  signed_out: "Signed out",
} as const satisfies Readonly<Record<Sender, string>>;

const STATUS = {
  new: "Waiting",
  answered: "Answered",
  closed: "Closed",
} as const satisfies Readonly<Record<TicketStatus, string>>;

const EMAIL = {
  pending: "Email waiting to go",
  sending: "Email being sent",
  sent: "Email accepted",
  failed: "Email not delivered",
} as const satisfies Readonly<Record<EmailState, string>>;
const MAY_HAVE_ARRIVED = "Email may not have arrived";

const ANSWER_HINT =
  "4,000 characters at most. Your session lasts 24 hours. If it ends before you send, what you typed is lost.";

const ticketPath = (id: string): string => `/tickets/${encodeURIComponent(id)}`;
const limitPath = (kind: LimitKind, day: UtcDay): string => `/limits/${kind}/${day}`;
const afterPath = ({ since, row }: After): string =>
  `/?${AFTER}=${encodeURIComponent(`${since}.${row}`)}`;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const time = (at: EpochMilliseconds): Markup => {
  const iso = epochMillisecondsToIso(at);
  return markup`<time datetime="${iso}">${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC</time>`;
};

const theirs = (text: string): Markup => markup`<bdi dir="auto">${text}</bdi>`;
const written = (text: string): Markup => markup`<p class="words" dir="auto">${text}</p>`;

const youTyped = (typed: string | null): Markup | null =>
  typed === null
    ? null
    : markup`<p>You typed:</p>
        <div class="well">${written(typed)}</div>`;

const CURRENT = markup` aria-current="page"`;

const LINKS = [
  { to: "/", name: "Waiting" },
  { to: "/search", name: "Search" },
] as const;

type Place = (typeof LINKS)[number]["to"];

const page = (title: string, main: Markup, at: Place | null = null): string =>
  markup`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>${title} · Support</title>
        <meta name="color-scheme" content="dark light" />
        <link rel="stylesheet" href="${STYLE_ADDRESS}" />
      </head>
      <body>
        <header>
          <p class="name">Support</p>
          <nav aria-label="Inbox">
            ${LINKS.map(
              ({ to, name }) => markup`<a href="${to}"${to === at ? CURRENT : null}>${name}</a> `,
            )}
          </nav>
        </header>
        <main>${main}</main>
      </body>
    </html> `.text;

const CROSS = markup`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></svg>`;
const CHEVRON = markup`<svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>`;

const emptyPage = (said: string): Markup => markup`<p class="empty">${said}</p>`;
const emptyList = (said: string): Markup => markup`<p class="empty list">${said}</p>`;

const problem = (said: string | null): Markup | null =>
  said === null
    ? null
    : markup`<p id="problem" role="alert" tabindex="-1" autofocus>${CROSS}<span>${said}</span></p>`;

const INVALID = markup` aria-invalid="true"`;

const hidden = (name: string, value: string | number): Markup =>
  markup`<input type="hidden" name="${name}" value="${value}" />`;

interface AnswerForm {
  readonly action: string;
  readonly refused: boolean;
  readonly wrong: string | null;
  readonly label: string;
  readonly typed: string;
  readonly sendKey: string;
  readonly seen: readonly string[];
  readonly button: string;
}

// WARNING: keep the line break before what was typed; a browser drops the first one in a textarea, and would drop the owner's own.
const answerForm = ({
  action,
  refused,
  wrong,
  label,
  typed,
  sendKey,
  seen,
  button,
}: AnswerForm): Markup =>
  markup`<form method="post" action="${action}">
    ${hidden(FIELDS.key, sendKey)}${seen.map((value) => hidden(FIELDS.seen, value))}
    <label for="answer">${label}</label>
    <textarea id="answer" name="${FIELDS.text}" rows="8" dir="auto" aria-describedby="${refused ? "problem session" : "session"}"${wrong === null ? null : INVALID} required>${`\n${typed}`}</textarea>
    ${problem(wrong)}
    <p id="session" class="meta">${ANSWER_HINT}</p>
    <button class="button main" type="submit">${button}</button>
  </form>`;

/** What a page shows over its data: why the last form was not taken, and what was typed in it. */
export interface Retry {
  readonly problem: string;
  readonly typed: string;
  /** The problem is with what was typed, so it is drawn at the field. */
  readonly ofText: boolean;
}

const titleOf = (kind: LimitKind, day: UtcDay): Markup =>
  markup`${capital(LIMIT_WORDS[kind].name)}, <span class="day">${day}</span>`;

const alertItem = ({ kind, day, cited, held }: Alert): Markup =>
  markup`<li class="alert">
    <h3><a class="whole" href="${limitPath(kind, day)}">${titleOf(kind, day)}</a></h3>
    <p>${LIMIT_WORDS[kind].advice}</p>
    <p class="meta">${waitingCount(held)}${ofCited(cited)}</p>
    ${CHEVRON}
  </li>`;

const waitingCount = (held: number): string =>
  held === 0 ? "No ticket waiting" : `${held} ${held === 1 ? "ticket" : "tickets"} waiting`;

const citedCount = (cited: number): string =>
  `${cited} ${cited === 1 ? "ticket cites" : "tickets cite"} it`;

const ofCited = (cited: number): string =>
  cited === 0 ? "" : `, of ${cited} that ${cited === 1 ? "cites" : "cite"} it`;

const from = ({ sender, product }: { readonly sender: Sender; readonly product: Product }) =>
  `${SENDER[sender]} on ${PRODUCT[product]}`;

const about = (name: string | null): Markup | null =>
  name === null ? null : markup`, about ${theirs(name)}`;

// WARNING: count code points, as SQLite's substr does; a cut by length could halve an emoji.
const excerptOf = (preview: string): string => {
  const points = Array.from(preview);
  return points.length > PREVIEW ? `${points.slice(0, PREVIEW).join("")}\u2026` : preview;
};

const ticketItem = (ticket: WaitingTicket): Markup =>
  markup`<li>
    <div class="top">
      <h3><a class="whole" href="${ticketPath(ticket.id)}">${theirs(ticket.reference)}</a></h3>
      <p class="meta">Waiting since ${time(ticket.since)}</p>
    </div>
    <p class="words excerpt" dir="auto">${excerptOf(ticket.preview)}</p>
    <p class="meta">${from(ticket)}${about(ticket.subject_name)}, page ${theirs(ticket.page)}</p>
  </li>`;

const groupItem = ({ kind, day, held, since }: WaitingGroup): Markup =>
  markup`<li>
    <div class="top">
      <h3>
        <a class="whole" href="${limitPath(kind, day)}">${titleOf(kind, day)}</a>
      </h3>
      <p class="meta">Waiting since ${time(since)}</p>
    </div>
    <p>${waitingCount(held)}, to answer together</p>
  </li>`;

const waitingItem = (row: WaitingRow): Markup =>
  "ticket" in row ? ticketItem(row.ticket) : groupItem(row.group);

/** The list of what waits. */
export const waitingPage = ({ alerts, rows, next }: Waiting): string =>
  page(
    "Waiting",
    markup`<h1>Waiting</h1>
      ${
        alerts.length === 0
          ? null
          : markup`<section aria-labelledby="limits">
              <h2 id="limits">Limits reached</h2>
              <ul class="alerts">
                ${alerts.map(alertItem)}
              </ul>
            </section>`
      }
      <section aria-labelledby="tickets">
        <h2 id="tickets">Tickets</h2>
        ${
          rows.length === 0
            ? (alerts.length === 0 ? emptyPage : emptyList)("No ticket is waiting.")
            : markup`<ul class="rows">
                ${rows.map(waitingItem)}
              </ul>`
        }
        ${next === null ? null : markup`<p><a class="button outline" href="${afterPath(next)}">Next page</a></p>`}
      </section>`,
    "/",
  );

const emailWords = (email: EmailState, mayHaveArrived: number): string =>
  mayHaveArrived === 1 ? MAY_HAVE_ARRIVED : EMAIL[email];

const messageItem = ({ author, body, created_at, email, may_have_arrived }: OwnMessage): Markup =>
  markup`<li class="${author === "support" ? "ours" : "theirs"}">
    <h3>${author === "support" ? "Support" : "Customer"} ${time(created_at)}</h3>
    ${written(body)}${email === null ? null : markup`<p class="${email === "failed" ? "meta failed" : "meta"}">${emailWords(email, may_have_arrived)}</p>`}
  </li>`;

const messagesOf = ({ messages }: OwnTicketPage): Markup =>
  markup`<section aria-labelledby="messages">
    <h2 id="messages">Messages</h2>
    <ol class="entries">
      ${messages.map(messageItem)}
    </ol>
  </section>`;

const fact = (name: string, value: Markup | string | null): Markup | null =>
  value === null
    ? null
    : markup`<dt>${name}</dt>
        <dd>${value}</dd>`;

const factsOf = ({ ticket }: OwnTicketPage): Markup =>
  markup`<dl class="facts">
    ${fact("Status", markup`<span class="status">${STATUS[ticket.status]}</span>`)}
    ${fact("From", from(ticket))}
    ${fact("Answers by email go to", ticket.reply_to === null ? "No address given" : theirs(ticket.reply_to))}
    ${fact("Page", theirs(ticket.page))}
    ${fact(ticket.subject_kind === "listing" ? "Listing" : "Wedding", ticket.subject_name === null ? null : theirs(ticket.subject_name))}
    ${fact("Reason", ticket.reason === "plan_full" ? "Their plan is full" : null)}
    ${fact("Limit", ticket.limit_kind === null || ticket.limit_day === null ? null : markup`<a href="${limitPath(ticket.limit_kind, ticket.limit_day)}">${titleOf(ticket.limit_kind, ticket.limit_day)}</a>`)}
    ${fact("Sent", time(ticket.created_at))}
    ${fact("Answer read", ticket.read_at === null ? null : time(ticket.read_at))}
  </dl>`;

/** One ticket, its messages and the form that answers it. */
export const ticketPage = (
  own: OwnTicketPage,
  sendKey: string,
  retry: Retry | null = null,
): string => {
  const { ticket } = own;
  const path = ticketPath(ticket.id);
  return page(
    `Ticket ${ticket.reference}`,
    markup`<h1>Ticket ${theirs(ticket.reference)}</h1>
      ${problem(retry === null || retry.ofText ? null : retry.problem)} ${factsOf(own)}
      ${messagesOf(own)}
      <section>
        ${answerForm({
          action: `${path}/answer`,
          refused: retry !== null,
          wrong: retry?.ofText === true ? retry.problem : null,
          label: "Your answer",
          typed: retry?.typed ?? "",
          sendKey,
          seen: [ticket.newest],
          button: "Send answer",
        })}
      </section>
      <section aria-labelledby="done">
        <h2 id="done">Close or delete</h2>
        ${ticket.status === "closed" ? markup`<p class="quiet">This ticket is closed.</p>` : null}
        <div class="actions">
          ${ticket.status === "closed" ? null : markup`<form method="post" action="${path}/close">${hidden(FIELDS.seen, ticket.newest)}<button class="button outline" type="submit">Close without an answer</button></form>`}
          <a class="button ghost-danger" href="${path}/delete">Delete this ticket</a>
        </div>
      </section>`,
  );
};

/** Asks before a ticket is deleted, and shows what would go. */
export const deletePage = (own: OwnTicketPage, said: string | null = null): string => {
  const { ticket } = own;
  const path = ticketPath(ticket.id);
  return page(
    `Delete ticket ${ticket.reference}`,
    markup`<h1>Delete ticket ${theirs(ticket.reference)}?</h1>
      ${problem(said)}
      <p>It goes with its messages and its emails, and cannot be brought back.</p>
      <div class="actions">
        <a class="button outline" href="${path}">Keep it</a>
        <form method="post" action="${path}/delete">
          ${hidden(FIELDS.seen, ticket.newest)}<button class="button danger" type="submit">Delete the ticket</button>
        </form>
      </div>
      ${messagesOf(own)}`,
  );
};

const groupTicketItem = (ticket: GroupTicket): Markup =>
  markup`<li>
    <h3><a class="reference" href="${ticketPath(ticket.id)}">${theirs(ticket.reference)}</a></h3>
    <p class="meta">${SENDER[ticket.sender]}${about(ticket.subject_name)}</p>
    ${ticket.messages.map(
      ({ body, created_at }) =>
        markup`<p class="meta">${time(created_at)}</p>
          ${written(body)}`,
    )}
  </li>`;

const alertOf = (path: string, advice: string, alert: AlertRow): Markup => {
  const raised = markup`<p class="meta">Raised ${time(alert.raised_at)}, at a cap of ${alert.cap}.</p>`;
  return alert.cleared_at === null
    ? markup`<div class="alert">
        <p>${advice}</p>
        ${raised}
        <form method="post" action="${path}/clear">
          ${hidden(FIELDS.raised, alert.raised_at)}<button class="button outline" type="submit">Clear the alert</button>
        </form>
      </div>`
    : markup`<p>${advice}</p>
        ${raised}
        <p class="meta">Cleared ${time(alert.cleared_at)}.</p>`;
};

/** One limit, the tickets that cite it and the form that answers them all. */
export const limitPage = (
  kind: LimitKind,
  day: UtcDay,
  { alert, cited, held, tickets }: Group,
  sendKey: string,
  retry: {
    readonly problem: string;
    readonly typed: string | null;
    readonly ofText: boolean;
  } | null = null,
): string => {
  const { name, advice } = LIMIT_WORDS[kind];
  const path = limitPath(kind, day);
  const title = `${capital(name)}, ${day}`;
  const typed = retry?.typed ?? null;
  const wrong = retry?.ofText === true && tickets.length > 0 ? retry.problem : null;
  return page(
    title,
    markup`<h1>${titleOf(kind, day)}</h1>
      ${problem(wrong === null ? (retry?.problem ?? null) : null)}
      ${alert === null ? markup`<p class="quiet">No alert was raised for this day.</p>` : alertOf(path, advice, alert)}
      <section aria-labelledby="tickets">
        <h2 id="tickets">Tickets waiting</h2>
        ${
          tickets.length === 0
            ? markup`${emptyList(`No ticket that cites this limit is waiting.${cited === 0 ? "" : ` ${citedCount(cited)}.`}`)}
                ${youTyped(typed)}`
            : markup`<p class="quiet">
                  ${tickets.length === held ? `${held} waiting${ofCited(cited)}.` : `The first ${tickets.length} of ${held} waiting${ofCited(cited)}. Answer these, and the rest come next.`}
                </p>
                <ul class="entries">
                  ${tickets.map(groupTicketItem)}
                </ul>
                <p class="rule">Answer about the limit, never about one guest or address.</p>
                ${answerForm({
                  action: `${path}/answer`,
                  refused: retry !== null,
                  wrong,
                  label: "Your answer to all of them",
                  typed: typed ?? alert?.last_answer ?? "",
                  sendKey,
                  seen: tickets.map(({ id, newest }) => `${id} ${newest}`),
                  button: tickets.length === 1 ? "Send answer" : `Answer all ${tickets.length}`,
                })}`
        }
      </section>`,
  );
};

const foundItem = (ticket: FoundTicket): Markup =>
  markup`<li>
    <div class="top">
      <h3><a class="whole" href="${ticketPath(ticket.id)}">${theirs(ticket.reference)}</a></h3>
      <p class="meta">Last message ${time(ticket.last_message_at)}</p>
    </div>
    <p>${STATUS[ticket.status]}</p>
    <p class="meta">${from(ticket)}${about(ticket.subject_name)}</p>
  </li>`;

/** What a search found. */
export interface Found {
  readonly tickets: readonly FoundTicket[];
  readonly more: boolean;
}

/** The search form with what was typed in it, and what the last search found or why it was not made. */
export const searchPage = (
  typed: string,
  found: Found | null = null,
  said: string | null = null,
): string =>
  page(
    "Search",
    markup`<h1>Search</h1>
      <form class="find" method="post" action="/search">
        <div>
          <label for="term">A reference, or an email address</label>
          <input
            id="term"
            name="${FIELDS.term}"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            dir="auto"
            required
            value="${typed}"${said === null ? null : markup` aria-describedby="problem"${INVALID}`}
          />
          ${problem(said)}
        </div>
        <button class="button main" type="submit">Search</button>
      </form>
      ${
        found === null
          ? null
          : markup`<section aria-labelledby="found">
              <h2 id="found">Found</h2>
              ${
                found.tickets.length === 0
                  ? emptyList("No ticket has that reference or address.")
                  : markup`<ul class="rows">
                      ${found.tickets.map(foundItem)}
                    </ul>`
              }
              ${found.more ? markup`<p class="quiet">These are the newest ${found.tickets.length}. There are more.</p>` : null}
            </section>`
      }`,
    "/search",
  );

/** A page that says one thing: why there is nothing else to show. It keeps what was typed, when that is given. */
export const noticePage = (title: string, said: string, typed: string | null = null): string =>
  page(
    title,
    markup`<h1>${title}</h1>
      <p>${said}</p>
      ${youTyped(typed)}`,
  );
