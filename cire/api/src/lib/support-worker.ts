import { createTurnstileVerifier, type TurnstileVerifier } from "@shared/turnstile";
import { Schema } from "effect";

/** The two portals a person asks from. */
export const SUPPORT_SENDERS = ["host", "vendor"] as const;

/** Which portal a person asks from. A ticket is listed in that portal alone. */
export type SupportSender = (typeof SUPPORT_SENDERS)[number];

/** Someone signed in to a portal, checked by the caller: the Worker takes the profile it is given. */
export interface SupportAsker {
  readonly profile: string;
  readonly sender: SupportSender;
}

/** One ticket of one person's. */
export interface SupportTicketInput {
  readonly profile: string;
  readonly ticket: string;
}

/** What a ticket is about. A guest's name, household or code never goes in it. */
export interface SupportAbout {
  /** A key for the page, matching `[a-z0-9-/]{1,64}`. Never a URL. */
  readonly page: string;
  /** A host's or a guest's wedding, or a vendor's listing, with its name from cire's database. */
  readonly subject?: { readonly id: string; readonly name: string };
  readonly reason?: "plan_full";
}

/** A new ticket, under a key that makes a second send answer with the first ticket. The key is `openingKey` (`services/support.ts`), one session's own. */
export interface SupportOpenInput extends SupportAsker {
  readonly sendKey: string;
  readonly text: string;
  readonly about: SupportAbout;
  /** Where to say that an answer is waiting. */
  readonly replyTo?: string;
  /**
   * When cire's database saw that the person is signed in, by its own clock, in
   * Unix milliseconds. It is the ticket's `createdAt`, unchanged, and
   * `forgetPeople` compares it with the time their data went by that same clock.
   */
  readonly begunAt: number;
}

/** A ticket from someone with no session, who reads the answer by email alone. */
export interface SupportOpenSignedOutInput {
  /** The browser's own random UUID. Sent again, it answers with the first ticket. */
  readonly sendKey: string;
  /** Someone on an invite, or someone on the marketing site. */
  readonly sender: "guest" | "signed_out";
  readonly text: string;
  readonly about: Pick<SupportAbout, "page" | "subject">;
  /** Where the answer is sent. */
  readonly replyTo: string;
}

/** One more message on a ticket, under a key that makes a second send add nothing. */
export interface SupportWriteAgainInput extends SupportTicketInput {
  readonly sendKey: string;
  readonly text: string;
}

/** People whose Cire tickets go: those begun at each one's own `before`, in Unix milliseconds, or earlier. At most 200. */
export interface SupportForgetPeopleInput {
  readonly people: readonly { readonly profile: string; readonly before: number }[];
}

/** Weddings to take off every ticket that names them, which keeps the tickets. At most 200. */
export interface SupportForgetSubjectsInput {
  readonly ids: readonly string[];
}

const Refused = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals([
    "bad_request",
    "off",
    "not_found",
    "too_many",
    "ticket_full",
    "unavailable",
  ]),
});

/** Why the Musubi support Worker did not do what it was asked, in its own words. */
export type SupportRefusal = (typeof Refused)["Type"]["error"];

const Milliseconds = Schema.Number.check(Schema.isInt());

const TICKET = {
  id: Schema.String,
  reference: Schema.String,
  sender: Schema.Literals(SUPPORT_SENDERS),
  status: Schema.Literals(["new", "answered", "closed"]),
  about: Schema.Struct({
    page: Schema.String,
    subject: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.String })),
    reason: Schema.optional(Schema.Literal("plan_full")),
  }),
  createdAt: Milliseconds,
  lastMessageAt: Milliseconds,
};

const Message = Schema.Struct({
  id: Schema.String,
  author: Schema.Literals(["customer", "support"]),
  text: Schema.String,
  createdAt: Milliseconds,
});

/** What `open` answers. */
export const SupportOpenAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), id: Schema.String, reference: Schema.String }),
  Refused,
]);

/** What `openSignedOut` answers. */
export const SupportOpenSignedOutAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), reference: Schema.String }),
  Refused,
]);

/** What `status` answers. `signedOutFull` is whether the UTC day takes no more tickets from people with no session. */
export const SupportStatusAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), signedOutFull: Schema.Boolean }),
  Refused,
]);

/** What `list` answers. */
export const SupportListAnswer = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    tickets: Schema.Array(Schema.Struct({ ...TICKET, unread: Schema.Boolean })),
  }),
  Refused,
]);

/** What `read` answers. */
export const SupportReadAnswer = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    ticket: Schema.Struct(TICKET),
    messages: Schema.Array(Message),
  }),
  Refused,
]);

/** What `unread` answers. */
export const SupportUnreadAnswer = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    count: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  }),
  Refused,
]);

/** What a method with nothing to report answers. */
export const SupportDoneAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Refused,
]);

type Done = Promise<typeof SupportDoneAnswer.Type>;

/**
 * The Musubi support Worker's `CireSupport`, as cire-api calls it over the
 * binding. No type holds an RPC answer at run time, so `askWorker` decodes each
 * one with the schema its method's type comes from.
 */
export interface SupportBinding {
  open(input: SupportOpenInput): Promise<typeof SupportOpenAnswer.Type>;
  openSignedOut(input: SupportOpenSignedOutInput): Promise<typeof SupportOpenSignedOutAnswer.Type>;
  status(): Promise<typeof SupportStatusAnswer.Type>;
  /** The newest 50 of the asker's tickets. */
  list(input: SupportAsker): Promise<typeof SupportListAnswer.Type>;
  /** One ticket with its messages. It marks the answer read. */
  read(input: SupportTicketInput): Promise<typeof SupportReadAnswer.Type>;
  writeAgain(input: SupportWriteAgainInput): Done;
  close(input: SupportTicketInput): Done;
  /** How many of the asker's tickets have an answer they have not read. */
  unread(input: SupportAsker): Promise<typeof SupportUnreadAnswer.Type>;
  forgetPeople(input: SupportForgetPeopleInput): Done;
  forgetSubjects(input: SupportForgetSubjectsInput): Done;
}

/** How this tier reaches the Musubi support Worker, whether it should, and whether a person may ask through it. */
export interface SupportConfig {
  readonly binding: SupportBinding | null;
  /** {@link supportExpected}. */
  readonly expected: boolean;
  /** {@link supportOpen}. */
  readonly open: boolean;
}

/** No Worker, none expected, and no way to ask. */
export const NO_SUPPORT: SupportConfig = { binding: null, expected: false, open: false };

/**
 * Whether this tier runs the Musubi support Worker: it is bound, or
 * `SUPPORT_EXPECTED` says it should be. A person or a wedding that goes is
 * queued for the Worker only where this holds. The variable keeps the rows
 * coming when a deploy drops the binding by mistake; a tier with neither, as
 * production is, queues nothing.
 */
export const supportExpected = (env: {
  readonly SUPPORT?: unknown;
  readonly SUPPORT_EXPECTED?: string | undefined;
}): boolean =>
  (env.SUPPORT !== undefined && env.SUPPORT !== null) || env.SUPPORT_EXPECTED === "true";

/**
 * Whether a person may ask for help here: `SUPPORT_OPEN` is exactly `"true"`.
 * It shuts the routes alone. What a deletion owes the Worker follows
 * {@link supportExpected}, open or not.
 */
export const supportOpen = (env: { readonly SUPPORT_OPEN?: string | undefined }): boolean =>
  env.SUPPORT_OPEN === "true";

/** Whether a send from someone with no session must pass Turnstile. */
export type SupportBotCheck = "required" | "not-needed";

/** `not-needed` where `OSN_ENV` is exactly `"local"`. One that is lost or unknown shuts the form where there is no secret to check with. */
export const supportBotCheck = (env: { readonly OSN_ENV?: string | undefined }): SupportBotCheck =>
  env.OSN_ENV === "local" ? "not-needed" : "required";

/** What checks a send's token, or null with no secret. Where the check is `required` it refuses what one of Cloudflare's published test secrets passes. */
export const supportTurnstileVerifier = (env: {
  readonly OSN_ENV?: string | undefined;
  readonly SUPPORT_TURNSTILE_SECRET_KEY?: string | undefined;
}): TurnstileVerifier | null =>
  createTurnstileVerifier(env.SUPPORT_TURNSTILE_SECRET_KEY, undefined, {
    refuseTestingSecret: supportBotCheck(env) === "required",
  });
