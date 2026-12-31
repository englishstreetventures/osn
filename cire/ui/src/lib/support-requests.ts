import { epochMilliseconds } from "@shared/temporal/now";
import { type Accessor, createSignal, untrack } from "solid-js";

import type { SendOutcome } from "../help/help-form";
import type { HelpStatus } from "../help/status-chip";
import type { CloseOutcome, HelpMessage, WriteAgainOutcome } from "../help/ticket-entry";
import { whenIdle } from "./when-idle";

/** One request for help, as cire-api's support routes give it. */
export interface SupportTicket {
  readonly id: string;
  readonly reference: string;
  readonly status: HelpStatus;
  readonly about: {
    /** The key of the page it was sent from: `host/guests/list`. */
    readonly page: string;
    /** The wedding or the listing, by the name cire held as it was sent. */
    readonly subject?: { readonly id: string; readonly name: string } | undefined;
    readonly reason?: SupportReason | undefined;
  };
  /** Unix milliseconds. */
  readonly createdAt: number;
  /** Unix milliseconds. */
  readonly lastMessageAt: number;
  /** Whether it holds an answer its writer has not opened. */
  readonly unread: boolean;
}

/** Why a screen sent someone to Help, where a screen did. */
export type SupportReason = "plan_full";

const REASON_WORDS = { plan_full: "Our plan is full" } as const satisfies Record<
  SupportReason,
  string
>;

/** A reason in the words of the person it sends. Empty for one it does not know. */
export const supportReasonWords = (reason: SupportReason): string => REASON_WORDS[reason] ?? "";

/** How many answers wait, in words. */
export const unreadAnswers = (count: number): string =>
  count === 1 ? "1 unread answer" : `${count} unread answers`;

/** The name of an account menu's button, with the answers that wait behind it. */
export const accountMenuName = (unread: number): string =>
  unread > 0 ? `Account menu, ${unreadAnswers(unread)}` : "Account menu";

/** What a request is about, in keys and ids. A name is cire-api's to look up. */
export interface SupportPlace {
  readonly page: string;
  readonly weddingId?: string | undefined;
  readonly orgId?: string | undefined;
  readonly reason?: SupportReason | undefined;
}

export interface NewSupportRequest {
  readonly text: string;
  readonly replyTo: string | undefined;
  /** Left out once the person removes it: the request then names Help alone. */
  readonly about: SupportPlace | undefined;
}

export type TicketRead =
  | {
      readonly ok: true;
      readonly ticket: Omit<SupportTicket, "unread">;
      readonly messages: readonly HelpMessage[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "failed" };

/** A portal's Help: what it knows, and what it can ask for. */
export interface SupportRequests {
  /** Whether support answers here. `null` until it is known. Draw nothing of Help unless it is `true`. */
  readonly on: Accessor<boolean | null>;
  /** How many answers wait unread. */
  readonly unread: Accessor<number>;
  /** The person's own requests, newest first, once read. */
  readonly tickets: Accessor<readonly SupportTicket[] | null>;
  /** How many requests this page has opened. */
  readonly sent: Accessor<number>;
  /**
   * Whether the last write was refused for want of a session it can go out
   * under: it has ended, is another person's, or is not this browser's own. The
   * words are still on the page then, so ask cire-api nothing whose 401 would
   * take the page away.
   */
  readonly signedOut: () => boolean;
  /**
   * Asks whether support is on once the page is idle, or at once with `now`,
   * and again when the window is come back to: a minute or more after the last
   * ask, or 15 minutes where that one said support is off. It asks nothing
   * while {@link SupportRequests.signedOut}. Answers with what stops it.
   */
  readonly watch: (when?: { readonly now?: boolean }) => () => void;
  readonly readSummary: () => Promise<void>;
  /**
   * Reads the list. `false` when it could not: what was read before stands.
   * `null` when a later read was asked for meanwhile, which has the say.
   */
  readonly readTickets: () => Promise<boolean | null>;
  /** Reads one request, which marks its answer read. */
  readonly readTicket: (id: string) => Promise<TicketRead>;
  readonly send: (request: NewSupportRequest) => Promise<SendOutcome>;
  readonly writeAgain: (id: string, text: string) => Promise<WriteAgainOutcome>;
  readonly close: (id: string) => Promise<CloseOutcome>;
}

const ASK_AGAIN_AFTER_MS = 60_000;

const ASK_AGAIN_WHILE_OFF_MS = 15 * 60_000;

const OTHER_PROFILE = "other_profile";

const REFUSED = {
  too_many: "too_many",
  support_off: "off",
  ticket_full: "ticket_full",
  unauthorised: "signed_out",
  session_required: "signed_out",
  [OTHER_PROFILE]: "signed_out",
} as const;

type Refusal = (typeof REFUSED)[keyof typeof REFUSED] | "failed";

interface WrittenFields extends Partial<SupportPlace> {
  readonly text: string;
  readonly sendKey: string;
  readonly as?: "host" | "vendor";
  readonly replyTo?: string | undefined;
}

interface AnswerBody {
  readonly on?: unknown;
  readonly failed?: unknown;
  readonly unread?: unknown;
  readonly tickets?: unknown;
  readonly ticket?: unknown;
  readonly messages?: unknown;
  readonly reference?: unknown;
  readonly error?: unknown;
}

interface Answer {
  readonly status: number;
  readonly body: AnswerBody;
}

async function answerOf(res: Response): Promise<Answer> {
  const body: unknown = await res.json().catch(() => null);
  return {
    status: res.status,
    body: typeof body === "object" && body !== null ? (body as AnswerBody) : {},
  };
}

const refusalOf = ({ body }: Answer): Refusal => {
  const { error } = body;
  return typeof error === "string" && Object.hasOwn(REFUSED, error)
    ? REFUSED[error as keyof typeof REFUSED]
    : "failed";
};

const isOk = ({ status }: Answer): boolean => status >= 200 && status < 300;

function createSendKey() {
  let held: { readonly message: string; readonly key: string } | null = null;
  return {
    of: (message: string): string => {
      if (held?.message !== message) held = { message, key: crypto.randomUUID() };
      return held.key;
    },
    drop: (): void => {
      held = null;
    },
  };
}

/**
 * Help in one portal, over cire-api's `/api/support`.
 *
 * - **Closed unless told otherwise.** Anything but a 200 that says `on` reads
 *   as off, so a portal shows no Help it cannot keep.
 * - **A refusal is read by its `error`.** Its status says too little: a 429 is
 *   the day's limit of messages or the minute's limit of calls.
 * - **A write never sends the person to sign in.** It goes by a plain `fetch`
 *   with the session's cookie, not `authFetch`, whose 401 ends the session on
 *   screen and takes the page, and the message being written, with it.
 * - **A key for each message.** The same words, address and attachment go under
 *   one key until they are sent, so a second try after a lost answer opens no
 *   second request. Any change makes a new one, since the Worker answers a key
 *   it knows with the first request it opened.
 * - **A page is one person's.** Each write names the `profile` the page was
 *   opened for. When cire-api answers that the session is another's, everything
 *   held here is dropped and `onOtherPerson` runs, which must take the page off
 *   the screen: the words on it are the first person's.
 *
 * Nothing a person writes is stored or logged here.
 */
export function createSupportRequests(options: {
  readonly as: "host" | "vendor";
  readonly apiBase: string;
  readonly authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** Whose page this is: the session's profile as the page opened. */
  readonly profile: string;
  readonly onOtherPerson: () => void;
}): SupportRequests {
  const { as, authFetch } = options;
  const url = (rest = "") => `${options.apiBase}/api/support${rest}`;
  const ticketUrl = (id: string, rest = "") => url(`/tickets/${encodeURIComponent(id)}${rest}`);

  const [on, setOn] = createSignal<boolean | null>(null);
  const [unread, setUnread] = createSignal(0);
  const [tickets, setTickets] = createSignal<readonly SupportTicket[] | null>(null);

  const [sent, setSent] = createSignal(0);

  const opening = createSendKey();
  const writing = createSendKey();

  let asked = Number.NEGATIVE_INFINITY;
  let gap = ASK_AGAIN_AFTER_MS;
  let summaries = 0;
  let landed = 0;
  let lists = 0;
  let isSignedOut = false;

  const read = async (from: string): Promise<Answer | null> => {
    try {
      return await answerOf(await authFetch(from));
    } catch {
      return null;
    }
  };

  function forget(): void {
    summaries += 1;
    landed = summaries;
    lists += 1;
    opening.drop();
    writing.drop();
    setTickets(null);
    setUnread(0);
    setOn(null);
  }

  const write = async (to: string, body?: WrittenFields): Promise<Answer | null> => {
    let answer: Answer;
    try {
      answer = await answerOf(
        await fetch(to, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, expectedProfile: options.profile }),
        }),
      );
    } catch {
      return null;
    }
    isSignedOut = !isOk(answer) && refusalOf(answer) === "signed_out";
    if (answer.body.error === OTHER_PROFILE) {
      forget();
      options.onOtherPerson();
    }
    return answer;
  };

  async function readSummary(): Promise<void> {
    asked = epochMilliseconds();
    summaries += 1;
    const mine = summaries;
    const answer = await read(url(`?as=${as}`));
    if (mine !== summaries) return;
    landed = mine;
    const isOn = answer?.status === 200 && answer.body.on === true;
    const count = answer?.body.unread;
    gap =
      answer?.status === 200 && answer.body.on === false && answer.body.failed !== true
        ? ASK_AGAIN_WHILE_OFF_MS
        : ASK_AGAIN_AFTER_MS;
    setOn(isOn);
    setUnread(isOn && typeof count === "number" ? count : 0);
  }

  async function readTickets(): Promise<boolean | null> {
    lists += 1;
    const mine = lists;
    const answer = await read(url(`/tickets?as=${as}`));
    if (mine !== lists) return null;
    if (answer?.status !== 200 || !Array.isArray(answer.body.tickets)) return false;
    setTickets(answer.body.tickets as readonly SupportTicket[]);
    return true;
  }

  async function readTicket(id: string): Promise<TicketRead> {
    if (id === "." || id === "..") return { ok: false, reason: "not_found" };
    const answer = await read(ticketUrl(id));
    if (answer === null) return { ok: false, reason: "failed" };
    const { ticket, messages, error } = answer.body;
    if (answer.status !== 200 || !ticket || !Array.isArray(messages)) {
      return { ok: false, reason: error === "not_found" ? "not_found" : "failed" };
    }
    setTickets((list) =>
      list === null
        ? list
        : list.map((each) => (each.id === id && each.unread ? { ...each, unread: false } : each)),
    );
    if (landed !== summaries || untrack(unread) > 0) void readSummary();
    return {
      ok: true,
      ticket: ticket as Omit<SupportTicket, "unread">,
      messages: messages as readonly HelpMessage[],
    };
  }

  async function send(request: NewSupportRequest): Promise<SendOutcome> {
    const { text, replyTo, about = { page: `${as}/help` } } = request;
    const message = { as, text, replyTo, ...about };
    const answer = await write(url("/tickets"), {
      ...message,
      sendKey: opening.of(JSON.stringify(message)),
    });
    if (answer === null) return { ok: false, reason: "failed" };
    if (!isOk(answer)) {
      const reason = refusalOf(answer);
      return { ok: false, reason: reason === "ticket_full" ? "failed" : reason };
    }
    const { reference } = answer.body;
    if (typeof reference !== "string") return { ok: false, reason: "failed" };
    opening.drop();
    setSent((count) => count + 1);
    return { ok: true, reference };
  }

  async function writeAgain(id: string, text: string): Promise<WriteAgainOutcome> {
    const answer = await write(ticketUrl(id, "/messages"), {
      text,
      sendKey: writing.of(JSON.stringify([id, text])),
    });
    if (answer === null) return { ok: false, reason: "failed" };
    if (!isOk(answer)) return { ok: false, reason: refusalOf(answer) };
    writing.drop();
    return { ok: true };
  }

  async function close(id: string): Promise<CloseOutcome> {
    const answer = await write(ticketUrl(id, "/close"));
    if (answer === null) return { ok: false, reason: "failed" };
    if (isOk(answer)) return { ok: true };
    const reason = refusalOf(answer);
    return { ok: false, reason: reason === "off" || reason === "signed_out" ? reason : "failed" };
  }

  function watch({ now = false }: { readonly now?: boolean } = {}): () => void {
    const due = () => {
      if (document.visibilityState !== "visible" || isSignedOut) return;
      if (epochMilliseconds() - asked >= gap) void readSummary();
    };
    let cancel = () => {};
    if (now) void readSummary();
    else cancel = whenIdle(due);
    window.addEventListener("focus", due);
    document.addEventListener("visibilitychange", due);
    return () => {
      cancel();
      window.removeEventListener("focus", due);
      document.removeEventListener("visibilitychange", due);
    };
  }

  return {
    on,
    unread,
    tickets,
    sent,
    signedOut: () => isSignedOut,
    watch,
    readSummary,
    readTickets,
    readTicket,
    send,
    writeAgain,
    close,
  };
}
