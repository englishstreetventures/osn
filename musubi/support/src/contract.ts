export const PRODUCTS = ["cire", "musubi"] as const;
export type Product = (typeof PRODUCTS)[number];

export const SIGNED_IN_SENDERS = ["host", "vendor", "account"] as const;
export type SignedInSender = (typeof SIGNED_IN_SENDERS)[number];

export const SIGNED_OUT_SENDERS = ["guest", "signed_out"] as const;
export type SignedOutSender = (typeof SIGNED_OUT_SENDERS)[number];

export const SENDERS = [...SIGNED_IN_SENDERS, ...SIGNED_OUT_SENDERS] as const;
export type Sender = (typeof SENDERS)[number];

export const SUBJECT_KINDS = ["wedding", "listing"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export const REASONS = ["plan_full"] as const;
export type Reason = (typeof REASONS)[number];

export const CITED_LIMITS = ["cire_mail"] as const;
export type CitedLimit = (typeof CITED_LIMITS)[number];

export const RAISED_LIMITS = [...CITED_LIMITS, "cire_free_ai"] as const;
export type RaisedLimit = (typeof RAISED_LIMITS)[number];

export const LIMIT_KINDS = [...RAISED_LIMITS, "signed_out_tickets"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

export const TICKET_STATUSES = ["new", "answered", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const AUTHORS = ["customer", "support"] as const;
export type Author = (typeof AUTHORS)[number];

export const EMAIL_KINDS = ["answer", "owner_tickets", "owner_limit"] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const EMAIL_STATES = ["pending", "sending", "sent", "failed"] as const;
export type EmailState = (typeof EMAIL_STATES)[number];

/** A UTC day, `YYYY-MM-DD`. */
export type UtcDay = string;
export type EpochMilliseconds = number;

/**
 * Why a call was refused.
 * - `bad_request`: the input does not decode, the sender is not one this class
 *   takes, `begunAt` is too old or ahead, or the `sendKey` was used by another
 *   profile.
 * - `off`: support is not switched on.
 * - `not_found`: no such ticket, or one that is not this profile's in this
 *   product. The two answer the same.
 * - `too_many`: the profile has written 10 messages this UTC day, or 200
 *   signed-out and guest tickets have arrived in it.
 * - `ticket_full`: the person has written 500 messages in this ticket, and can
 *   open another. Support's answers do not count.
 * - `unavailable`: the Worker or its database failed. Sending again with the
 *   same `sendKey` is safe.
 */
export type SupportError =
  | "bad_request"
  | "off"
  | "not_found"
  | "too_many"
  | "ticket_full"
  | "unavailable";

export interface Refused {
  readonly ok: false;
  readonly error: SupportError;
}

export type Done = { readonly ok: true } | Refused;

/** What a ticket is about. */
export interface About {
  /** A key for the page, matching `[a-z0-9-/]{1,64}`. Never a URL. */
  readonly page: string;
  /** The wedding of a host or guest, or the listing of a vendor. Any other sender's is a `bad_request`. */
  readonly subject?: { readonly id: string; readonly name: string };
  readonly reason?: Reason;
  /** The limit cited. `day` is from 2 days before today to 1 day after it. */
  readonly limit?: { readonly kind: CitedLimit; readonly day: UtcDay };
}

/** A ticket from someone signed in. */
export interface OpenSignedIn<S extends SignedInSender = SignedInSender> {
  /** The caller's own random key. Sent again by the same profile, it answers with the first ticket. */
  readonly sendKey: string;
  readonly profile: string;
  readonly sender: S;
  /** 1 to 4,000 characters once trimmed. */
  readonly text: string;
  readonly about: About;
  /** Where to say that an answer is waiting. The email never holds the answer. */
  readonly replyTo?: string;
}

/** A ticket from one of Cire's two portals. */
export interface OpenFromPortal extends OpenSignedIn<"host" | "vendor"> {
  /**
   * When the caller checked that the person is signed in, by the clock it reads
   * a removal's time from. It is the ticket's `createdAt`, so `forgetPeople`
   * compares two readings of that one clock. More than 5 minutes back or 1
   * minute ahead of the Worker's own time is a `bad_request`.
   */
  readonly begunAt: EpochMilliseconds;
}

/** A ticket from someone signed out, who can read the answer by email alone. */
export interface OpenSignedOut<S extends SignedOutSender = SignedOutSender> {
  /** The caller's own random key. Sent again, it answers with the first ticket. */
  readonly sendKey: string;
  readonly sender: S;
  /** 1 to 4,000 characters once trimmed. */
  readonly text: string;
  readonly about: About;
  /** Where the answer is sent. */
  readonly replyTo: string;
}

export type OpenAnswer =
  | { readonly ok: true; readonly id: string; readonly reference: string }
  | Refused;

export type OpenSignedOutAnswer = { readonly ok: true; readonly reference: string } | Refused;

export interface PersonInput {
  readonly profile: string;
}

/** A person in one of Cire's two portals: what they sent as a host, or as a vendor. */
export interface PortalInput extends PersonInput {
  readonly sender: "host" | "vendor";
}

export interface TicketInput extends PersonInput {
  readonly ticket: string;
}

export interface WriteAgainInput extends TicketInput {
  /** The caller's own random key. Sent again, it adds no message and answers as the first did. */
  readonly sendKey: string;
  /** 1 to 4,000 characters once trimmed. */
  readonly text: string;
}

/** A ticket as the person who sent it sees it. */
export interface Ticket<S extends SignedInSender = SignedInSender> {
  readonly id: string;
  readonly reference: string;
  readonly sender: S;
  readonly status: TicketStatus;
  readonly about: About;
  /** When it was begun: from a portal, up to 5 minutes before its first message or 1 minute after it. */
  readonly createdAt: EpochMilliseconds;
  readonly lastMessageAt: EpochMilliseconds;
}

export interface ListedTicket<S extends SignedInSender = SignedInSender> extends Ticket<S> {
  readonly unread: boolean;
}

export type ListAnswer<S extends SignedInSender = SignedInSender> =
  | { readonly ok: true; readonly tickets: readonly ListedTicket<S>[] }
  | Refused;

export interface Message {
  readonly id: string;
  readonly author: Author;
  readonly text: string;
  readonly createdAt: EpochMilliseconds;
}

export type ReadAnswer<S extends SignedInSender = SignedInSender> =
  | { readonly ok: true; readonly ticket: Ticket<S>; readonly messages: readonly Message[] }
  | Refused;

export type UnreadAnswer = { readonly ok: true; readonly count: number } | Refused;

/** `signedOutFull` is whether this UTC day has taken all the guest and signed-out tickets it will, both products counted together. */
export type StatusAnswer = { readonly ok: true; readonly signedOutFull: boolean } | Refused;

/**
 * What both classes answer, each for its own product and senders. None throws,
 * but the binding itself can still fail. While support is off, all answer `off`.
 */
export interface SupportCalls<
  In extends SignedInSender,
  Out extends SignedOutSender,
  Asker extends PersonInput = PersonInput,
  Opening extends OpenSignedIn<In> = OpenSignedIn<In>,
> {
  open(input: Opening): Promise<OpenAnswer>;
  openSignedOut(input: OpenSignedOut<Out>): Promise<OpenSignedOutAnswer>;
  /** The newest 50 of the asker's tickets. */
  list(input: Asker): Promise<ListAnswer<In>>;
  /** One ticket with its messages. It marks the answer read. */
  read(input: TicketInput): Promise<ReadAnswer<In>>;
  /** Adds a message, and puts the ticket back in the owner's list. */
  writeAgain(input: WriteAgainInput): Promise<Done>;
  /** Closing twice changes nothing. */
  close(input: TicketInput): Promise<Done>;
  /** How many of the asker's tickets have an answer they have not read. */
  unread(input: Asker): Promise<UnreadAnswer>;
  /** Whether a product may show Help, and whether it may offer the form to someone signed out. */
  status(): Promise<StatusAnswer>;
}

export interface RaiseLimitInput {
  readonly kind: RaisedLimit;
  /** From 2 days before today to 1 day after it. Any other is a `bad_request`. */
  readonly day: UtcDay;
  readonly cap: number;
}

export interface LimitInput {
  readonly day: UtcDay;
}

/** `code` is what a customer can cite, or null when the limit was not reached or the owner has cleared it. */
export type LimitAnswer = { readonly ok: true; readonly code: string | null } | Refused;

export interface PeopleInput {
  /** At most 200. */
  readonly profiles: readonly string[];
}

/** Someone whose Cire tickets go: those begun at `before` or earlier. */
export interface ForgottenPerson {
  readonly profile: string;
  readonly before: EpochMilliseconds;
}

export interface ForgetPeopleInput {
  /** At most 200. */
  readonly people: readonly ForgottenPerson[];
}

export interface SubjectsInput {
  /** Wedding or listing ids, at most 200. */
  readonly ids: readonly string[];
}

/**
 * What `CireSupport` answers cire-api. `raiseLimit`, `forgetPeople` and
 * `forgetSubjects` work while support is off; `limit` answers `off`.
 */
export interface CireSupportCalls extends SupportCalls<
  "host" | "vendor",
  SignedOutSender,
  PortalInput,
  OpenFromPortal
> {
  /**
   * Tells the owner a limit was reached. The same or a lower `cap` for that day
   * changes nothing, and a higher one alerts them again.
   */
  raiseLimit(input: RaiseLimitInput): Promise<Done>;
  /** Whether Cire's email limit was reached on `day`. */
  limit(input: LimitInput): Promise<LimitAnswer>;
  /**
   * Deletes each person's Cire tickets begun at their own `before` or earlier,
   * with every message written on them since.
   */
  forgetPeople(input: ForgetPeopleInput): Promise<Done>;
  /** Takes the weddings or listings off every ticket that names them, and keeps the tickets. */
  forgetSubjects(input: SubjectsInput): Promise<Done>;
}

export interface ExportRowsInput extends PeopleInput {
  /** The last page's `next`. Left out for the first page. */
  readonly after?: string;
}

export interface ExportedTicket {
  readonly reference: string;
  readonly product: Product;
  readonly sender: Sender;
  readonly profile: string;
  readonly replyTo: string | null;
  readonly status: TicketStatus;
  readonly about: About;
  /** When it was begun: from a portal, up to 5 minutes before its first message or 1 minute after it. */
  readonly createdAt: EpochMilliseconds;
  readonly lastMessageAt: EpochMilliseconds;
  readonly readAt: EpochMilliseconds | null;
  readonly messages: readonly Omit<Message, "id">[];
}

/** One page: at most 200 tickets, and `next` to send as `after`, null on the last page. */
export type ExportRowsAnswer =
  | {
      readonly ok: true;
      readonly tickets: readonly ExportedTicket[];
      readonly next: string | null;
    }
  | Refused;

/** What `MusubiSupport` answers osn-api. The last four work while support is off. */
export interface MusubiSupportCalls extends SupportCalls<"account", "signed_out"> {
  /** The profiles' tickets in every product, a page at a time. */
  exportRows(input: ExportRowsInput): Promise<ExportRowsAnswer>;
  /** Deletes the profiles' tickets in every product. */
  forget(input: PeopleInput): Promise<Done>;
  /** Deletes what is past 12 months and answers. Up to 40 waiting emails go out after it. */
  tidy(): Promise<Done>;
  /** Reads the database once. */
  health(): Promise<Done>;
}

export const UNAVAILABLE = { ok: false, error: "unavailable" } as const satisfies Refused;
