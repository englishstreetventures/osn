import type { Db } from "@shared/db-utils";
import { Effect, Option, Schema } from "effect";

import { verifyAccess } from "../access";
import { Id, WholeNumber, withDatabase, Words } from "../answer";
import { LIMIT_KINDS, type LimitKind, type UtcDay } from "../contract";
import { Day } from "../day";
import { inboxConfigOf, type Env, type InboxConfig } from "../env";
import { metricInbox, type InboxOutcome, type InboxPage } from "../metrics";
import {
  answerGroup,
  answerTicket,
  clearLimit,
  closeTicket,
  deleteTicket,
  group,
  GROUP,
  search,
  ticketById,
  waiting,
  type After,
} from "../owner";
import type { StorageFailed } from "../storage";
import {
  AFTER,
  deletePage,
  FIELDS,
  limitPage,
  noticePage,
  searchPage,
  ticketPage,
  waitingPage,
} from "./pages";
import { STYLE, STYLE_ADDRESS } from "./style";

const MOST_BODY_BYTES = 256 * 1024;

const NEW_MESSAGE = "a message arrived after this page was drawn. It is below.";
const NOT_ANSWERED = `Not sent: ${NEW_MESSAGE} Read it, then send again.`;
const NOT_CLOSED = `Not closed: ${NEW_MESSAGE}`;
const NOT_DELETED = `Not deleted: ${NEW_MESSAGE}`;
const NONE_ANSWERED =
  "Not sent: since this page was drawn, each of its tickets has a new message or stopped waiting. What still waits is below. Read it, then send again.";
const WRONG_LENGTH = "Write between 1 and 4,000 characters.";
const NO_TERM = "Type a reference or an address, of 320 characters at most.";
const RAISED_AGAIN = "Not cleared: the limit was reached again after this page was drawn.";

const NOT_KEPT = "no-store";
const KEPT = "private, max-age=31536000, immutable";

interface Served {
  readonly outcome: InboxOutcome;
  readonly status: number;
  readonly body: string;
  readonly type?: "text/css";
  readonly cache?: string;
  readonly location?: string;
  readonly allow?: string;
  readonly mails?: boolean;
}

type Handled = Effect.Effect<Served, StorageFailed>;

const shown = (body: string): Served => ({ outcome: "ok", status: 200, body });

const goTo = (location: string, mails = false): Served => ({
  outcome: "ok",
  status: 303,
  body: "",
  location,
  mails,
});

const notice = (outcome: InboxOutcome, status: number, title: string, said: string): Served => ({
  outcome,
  status,
  body: noticePage(title, said),
});

const NOT_FOUND = notice("not_found", 404, "Not found", "There is nothing at this address.");
const BAD_FORM = notice(
  "bad_request",
  400,
  "Not sent",
  "The form was not complete, so nothing was changed. Open the page again.",
);
const TOO_LONG = notice("bad_request", 413, "Not sent", "What was sent is too long to read.");
const REFUSED = notice("refused", 403, "Refused", "You cannot open the inbox with this sign-in.");
const WRONG_ORIGIN = notice("refused", 403, "Refused", "The form did not come from the inbox.");
const UNAVAILABLE = notice(
  "unavailable",
  503,
  "Not available",
  "The inbox cannot be opened now. Nothing was changed. Try again in a minute.",
);

type Form = URLSearchParams;

type Route =
  | { readonly page: "waiting" | "search" | "style" | "unknown" }
  | {
      readonly page: "ticket" | "ticket_answer" | "ticket_close" | "ticket_delete";
      readonly ticket: string;
    }
  | {
      readonly page: "limit" | "limit_answer" | "limit_clear";
      readonly kind: LimitKind;
      readonly day: UtcDay;
    };

const UNKNOWN: Route = { page: "unknown" };

const TAKES_FORMS: ReadonlySet<Route["page"]> = new Set([
  "search",
  "ticket_answer",
  "ticket_close",
  "ticket_delete",
  "limit_answer",
  "limit_clear",
]);

const wrongMethod = ({ page }: Route): Served =>
  page === "unknown"
    ? NOT_FOUND
    : {
        ...notice("bad_request", 405, "Not sent", "This address does not take what was sent."),
        allow: TAKES_FORMS.has(page) ? "GET, HEAD, POST" : "GET, HEAD",
      };

const partsOf = (pathname: string): readonly string[] | null => {
  try {
    return pathname.slice(1).split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
};

const TICKET_ACTIONS = {
  answer: "ticket_answer",
  close: "ticket_close",
  delete: "ticket_delete",
} as const;
const LIMIT_ACTIONS = { answer: "limit_answer", clear: "limit_clear" } as const;

const named = <Actions extends object>(
  actions: Actions,
  name: string,
): name is keyof Actions & string => Object.hasOwn(actions, name);

const isLimitKind = Schema.is(Schema.Literals(LIMIT_KINDS));
const isDay = Schema.is(Day);
const isId = Schema.is(Id);

const routeOf = (pathname: string): Route => {
  const [first = "", second, third, fourth, ...rest] = partsOf(pathname) ?? ["", ""];
  if (rest.length > 0) return UNKNOWN;
  if (second === undefined) {
    if (first === "") return { page: "waiting" };
    if (first === "search") return { page: "search" };
    return first === "style.css" ? { page: "style" } : UNKNOWN;
  }
  if (first === "tickets" && fourth === undefined && isId(second)) {
    if (third === undefined) return { page: "ticket", ticket: second };
    return named(TICKET_ACTIONS, third) ? { page: TICKET_ACTIONS[third], ticket: second } : UNKNOWN;
  }
  if (first === "limits" && third !== undefined && isLimitKind(second) && isDay(third)) {
    if (fourth === undefined) return { page: "limit", kind: second, day: third };
    return named(LIMIT_ACTIONS, fourth)
      ? { page: LIMIT_ACTIONS[fourth], kind: second, day: third }
      : UNKNOWN;
  }
  return UNKNOWN;
};

const field = <A>(schema: Schema.Codec<A, string>, form: Form, name: string): A | null => {
  const held = form.getAll(name);
  return held.length === 1 ? Option.getOrNull(Schema.decodeUnknownOption(schema)(held[0])) : null;
};

const typedIn = (form: Form): string | null =>
  form.get(FIELDS.text)?.replaceAll(/\r\n?/g, "\n") ?? null;

const validText = (typed: string): string | null =>
  Option.getOrNull(Schema.decodeUnknownOption(Words)(typed));

const SeenPair = Schema.Tuple([Id, Id]);
const SeenPairs = Schema.Array(SeenPair).check(Schema.isMinLength(1), Schema.isMaxLength(GROUP));

const AfterText = /^(\d{1,15})\.(.{1,256})$/;

const afterOf = (text: string): After | null => {
  const [, since, row] = AfterText.exec(text) ?? [];
  return since === undefined || row === undefined ? null : { since: Number(since), row };
};

const newKey = (): string => crypto.randomUUID();

const showWaiting = (db: Db, url: URL): Handled => {
  const text = url.searchParams.get(AFTER);
  if (text === null) return waiting(db).pipe(Effect.map((found) => shown(waitingPage(found))));
  const after = afterOf(text);
  return after === null
    ? Effect.succeed(NOT_FOUND)
    : waiting(db, { after }).pipe(Effect.map((found) => shown(waitingPage(found))));
};

interface Again {
  readonly outcome: "bad_request" | "stale";
  readonly problem: string;
  readonly typed?: string;
  readonly mails?: boolean;
}

const statusOf = (again: Again | null): Pick<Served, "outcome" | "status"> => {
  if (again === null) return { outcome: "ok", status: 200 };
  return { outcome: again.outcome, status: again.outcome === "stale" ? 409 : 400 };
};

const showTicket = (db: Db, ticket: string, again: Again | null = null): Handled =>
  ticketById(db, ticket).pipe(
    Effect.map((own) =>
      own === null
        ? NOT_FOUND
        : {
            ...statusOf(again),
            body: ticketPage(
              own,
              newKey(),
              again === null
                ? null
                : {
                    problem: again.problem,
                    typed: again.typed ?? "",
                    ofText: again.outcome === "bad_request",
                  },
            ),
          },
    ),
  );

const showDelete = (db: Db, ticket: string, again: Again | null = null): Handled =>
  ticketById(db, ticket).pipe(
    Effect.map((own) =>
      own === null
        ? NOT_FOUND
        : { ...statusOf(again), body: deletePage(own, again?.problem ?? null) },
    ),
  );

interface OneLimit {
  readonly kind: LimitKind;
  readonly day: UtcDay;
}

const showLimit = (db: Db, { kind, day }: OneLimit, again: Again | null = null): Handled =>
  group(db, kind, day).pipe(
    Effect.map((found) =>
      found === null
        ? NOT_FOUND
        : {
            ...statusOf(again),
            mails: again?.mails === true,
            body: limitPage(
              kind,
              day,
              found,
              newKey(),
              again === null
                ? null
                : {
                    problem: again.problem,
                    typed: again.typed ?? null,
                    ofText: again.outcome === "bad_request",
                  },
            ),
          },
    ),
  );

const pageOfTicket = (ticket: string): string => `/tickets/${encodeURIComponent(ticket)}`;
const pageOfLimit = ({ kind, day }: OneLimit): string => `/limits/${kind}/${day}`;

const takeAnswer = (db: Db, ticket: string, form: Form): Handled => {
  const seenMessage = field(Id, form, FIELDS.seen);
  const sendKey = field(Id, form, FIELDS.key);
  const typed = typedIn(form);
  if (seenMessage === null || sendKey === null || typed === null) return Effect.succeed(BAD_FORM);
  const text = validText(typed);
  if (text === null) {
    return showTicket(db, ticket, { outcome: "bad_request", problem: WRONG_LENGTH, typed });
  }
  return answerTicket(db, { ticket, seenMessage, sendKey, text }).pipe(
    Effect.flatMap(({ wrote, mails }) =>
      wrote === "ok"
        ? Effect.succeed(goTo(pageOfTicket(ticket), mails))
        : showTicket(db, ticket, { outcome: "stale", problem: NOT_ANSWERED, typed }),
    ),
  );
};

const takeClose = (db: Db, ticket: string, form: Form): Handled => {
  const seenMessage = field(Id, form, FIELDS.seen);
  if (seenMessage === null) return Effect.succeed(BAD_FORM);
  return closeTicket(db, { ticket, seenMessage }).pipe(
    Effect.flatMap((wrote) =>
      wrote === "ok"
        ? Effect.succeed(goTo(pageOfTicket(ticket)))
        : showTicket(db, ticket, { outcome: "stale", problem: NOT_CLOSED }),
    ),
  );
};

const takeDelete = (db: Db, ticket: string, form: Form): Handled => {
  const seenMessage = field(Id, form, FIELDS.seen);
  if (seenMessage === null) return Effect.succeed(BAD_FORM);
  return deleteTicket(db, { ticket, seenMessage }).pipe(
    Effect.flatMap((wrote) =>
      wrote === "ok"
        ? Effect.succeed(goTo("/"))
        : showDelete(db, ticket, { outcome: "stale", problem: NOT_DELETED }),
    ),
  );
};

const databaseFailed = (page: InboxPage, { code }: StorageFailed): Effect.Effect<void> =>
  Effect.logError("musubi_support: the database failed").pipe(Effect.annotateLogs({ page, code }));

const partAnswered = (answered: number, asked: number): string =>
  `Sent to ${answered} of ${asked}. Each of the others has a new message, or stopped waiting, since this page was drawn.`;

// WARNING: catch the failure of this read here; the answers are committed, and serveInbox would say that nothing was changed and send no email.
const showPart = (
  db: Db,
  limit: OneLimit,
  again: { readonly said: string; readonly typed: string; readonly mails: boolean },
): Handled => {
  const { said, typed, mails } = again;
  const problem = `${said} What still waits is below.`;
  return showLimit(db, limit, { outcome: "stale", problem, typed, mails }).pipe(
    Effect.catchTag("StorageFailed", (failed) =>
      databaseFailed("limit_answer", failed).pipe(
        Effect.as({
          outcome: "unavailable" as const,
          status: 503,
          body: noticePage(
            "Sent to some",
            `${said} The page cannot be shown now. Open it again in a minute.`,
            typed,
          ),
          mails,
        }),
      ),
    ),
  );
};

const takeGroupAnswer = (db: Db, limit: OneLimit, form: Form): Handled => {
  const sendKey = field(Id, form, FIELDS.key);
  const typed = typedIn(form);
  const pairs = Schema.decodeUnknownOption(SeenPairs)(
    form.getAll(FIELDS.seen).map((value) => value.split(" ")),
  );
  if (sendKey === null || typed === null || Option.isNone(pairs)) return Effect.succeed(BAD_FORM);
  const text = validText(typed);
  if (text === null) {
    return showLimit(db, limit, { outcome: "bad_request", problem: WRONG_LENGTH, typed });
  }
  const seen = pairs.value.map(([ticket, message]) => ({ ticket, message }));
  return answerGroup(db, { ...limit, seen, sendKey, text }).pipe(
    Effect.flatMap(({ wrote, answered, mails }): Handled => {
      if (wrote === "ok") return Effect.succeed(goTo(pageOfLimit(limit), mails));
      if (wrote === "not_found") return Effect.succeed(NOT_FOUND);
      return wrote === "part"
        ? showPart(db, limit, { said: partAnswered(answered, seen.length), typed, mails })
        : showLimit(db, limit, { outcome: "stale", problem: NONE_ANSWERED, typed });
    }),
  );
};

const RaisedAt = Schema.NumberFromString.pipe(Schema.decodeTo(WholeNumber));

const takeClear = (db: Db, limit: OneLimit, form: Form): Handled => {
  const raisedAt = field(RaisedAt, form, FIELDS.raised);
  if (raisedAt === null) return Effect.succeed(BAD_FORM);
  return clearLimit(db, { ...limit, raisedAt }).pipe(
    Effect.flatMap((wrote) =>
      wrote === "ok"
        ? Effect.succeed(goTo(pageOfLimit(limit)))
        : showLimit(db, limit, { outcome: "stale", problem: RAISED_AGAIN }),
    ),
  );
};

const Term = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(320));

const takeSearch = (db: Db, form: Form): Handled => {
  const term = field(Term, form, FIELDS.term);
  return term === null
    ? Effect.succeed({
        outcome: "bad_request",
        status: 400,
        body: searchPage(form.get(FIELDS.term) ?? "", null, NO_TERM),
      })
    : search(db, term).pipe(Effect.map((found) => shown(searchPage(term, found))));
};

// WARNING: let only the address with the current version be kept; a page links that one, so a new stylesheet is a new address.
const styleFor = (url: URL): Served => ({
  outcome: "ok",
  status: 200,
  body: STYLE,
  type: "text/css",
  cache: `${url.pathname}${url.search}` === STYLE_ADDRESS ? KEPT : NOT_KEPT,
});

const show = (db: Db, route: Route, url: URL): Handled => {
  switch (route.page) {
    case "waiting":
      return showWaiting(db, url);
    case "search":
      return Effect.succeed(shown(searchPage("")));
    case "ticket":
      return showTicket(db, route.ticket);
    case "ticket_delete":
      return showDelete(db, route.ticket);
    case "ticket_answer":
    case "ticket_close":
      return Effect.succeed(goTo(pageOfTicket(route.ticket)));
    case "limit":
      return showLimit(db, route);
    case "limit_answer":
    case "limit_clear":
      return Effect.succeed(goTo(pageOfLimit(route)));
    case "style":
      return Effect.succeed(styleFor(url));
    case "unknown":
      return Effect.succeed(NOT_FOUND);
  }
};

const take = (db: Db, route: Route, form: Form): Handled => {
  switch (route.page) {
    case "ticket_answer":
      return takeAnswer(db, route.ticket, form);
    case "ticket_close":
      return takeClose(db, route.ticket, form);
    case "ticket_delete":
      return takeDelete(db, route.ticket, form);
    case "limit_answer":
      return takeGroupAnswer(db, route, form);
    case "limit_clear":
      return takeClear(db, route, form);
    case "search":
      return takeSearch(db, form);
    case "unknown":
      return Effect.succeed(NOT_FOUND);
    case "waiting":
    case "ticket":
    case "limit":
    case "style":
      return Effect.succeed(wrongMethod(route));
  }
};

const FORM_TYPE = "application/x-www-form-urlencoded";

// WARNING: count the bytes as they come; a sender can leave the length out or give a false one.
const formOf = async (request: Request): Promise<Form | Served> => {
  const [type = ""] = (request.headers.get("content-type") ?? "").split(";");
  if (type.trim().toLowerCase() !== FORM_TYPE || request.body === null) return BAD_FORM;
  if (Number(request.headers.get("content-length") ?? 0) > MOST_BODY_BYTES) return TOO_LONG;
  const decoder = new TextDecoder();
  const reader = request.body.getReader();
  let held = 0;
  let text = "";
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream is read one part after another
    const { done, value } = await reader.read();
    if (done) return new URLSearchParams(text + decoder.decode());
    held += value.byteLength;
    if (held > MOST_BODY_BYTES) {
      // oxlint-disable-next-line no-await-in-loop -- it ends the loop
      await reader.cancel();
      return TOO_LONG;
    }
    text += decoder.decode(value, { stream: true });
  }
};

const readForm = (request: Request): Effect.Effect<Form | Served> =>
  Effect.tryPromise(() => formOf(request)).pipe(Effect.catch(() => Effect.succeed(BAD_FORM)));

const withForm = (request: Request, body: (form: Form) => Handled): Handled =>
  readForm(request).pipe(
    Effect.flatMap((form) => (form instanceof URLSearchParams ? body(form) : Effect.succeed(form))),
  );

const onDatabase = (env: Env, body: (db: Db) => Handled): Handled =>
  withDatabase(env, body).pipe(Effect.map((served) => ("ok" in served ? UNAVAILABLE : served)));

const handle = (env: Env, request: Request, route: Route, config: InboxConfig): Handled => {
  if (request.method === "GET" || request.method === "HEAD") {
    return onDatabase(env, (db) => show(db, route, new URL(request.url)));
  }
  if (request.headers.get("origin") !== config.origin) return Effect.succeed(WRONG_ORIGIN);
  return request.method === "POST"
    ? onDatabase(env, (db) => withForm(request, (form) => take(db, route, form)))
    : Effect.succeed(wrongMethod(route));
};

const closed = (config: InboxConfig | null): Effect.Effect<Served> =>
  Effect.logError(
    config === null
      ? "musubi_support: the inbox's settings are missing"
      : "musubi_support: Access's keys could not be read",
  ).pipe(Effect.as(UNAVAILABLE));

// WARNING: ask Access before anything else, whatever the path; a page or a write reached first is open to anyone.
const guarded = (env: Env, request: Request, route: Route, config: InboxConfig | null): Handled =>
  Effect.promise(() => verifyAccess(request, config)).pipe(
    Effect.flatMap((verdict): Handled => {
      if (config === null || verdict === "unavailable") return closed(config);
      return verdict === "allowed" ? handle(env, request, route, config) : Effect.succeed(REFUSED);
    }),
  );

const policyOf = (config: InboxConfig | null): string =>
  `default-src 'none'; style-src 'self'; form-action 'self'${config === null ? "" : ` https://${config.team}`}; base-uri 'none'; frame-ancestors 'none'`;

const responseOf = (
  { status, body, type, cache, location, allow }: Served,
  config: InboxConfig | null,
): Response => {
  const headers = new Headers({
    "content-type": `${type ?? "text/html"}; charset=utf-8`,
    "content-security-policy": policyOf(config),
    "cache-control": cache ?? NOT_KEPT,
    "referrer-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });
  if (location !== undefined) headers.set("location", location);
  if (allow !== undefined) headers.set("allow", allow);
  return new Response(location === undefined ? body : null, { status, headers });
};

/** One answer of the inbox, and whether it left an email to send. */
export interface InboxAnswer {
  readonly response: Response;
  readonly mails: boolean;
}

/** Answers one request to the inbox. It fails for nothing: whatever goes wrong is a page that says so. */
export const serveInbox = (env: Env, request: Request): Effect.Effect<InboxAnswer> =>
  Effect.suspend(() => {
    const config = inboxConfigOf(env);
    const route = routeOf(new URL(request.url).pathname);
    const page: InboxPage = route.page;
    return guarded(env, request, route, config).pipe(
      Effect.catchTag("StorageFailed", (failed) =>
        databaseFailed(page, failed).pipe(Effect.as(UNAVAILABLE)),
      ),
      Effect.catchDefect(() =>
        Effect.logError("musubi_support: the inbox failed unexpectedly").pipe(
          Effect.annotateLogs({ page }),
          Effect.as(UNAVAILABLE),
        ),
      ),
      Effect.tap(({ outcome }) =>
        Effect.all([
          Effect.sync(() => metricInbox(page, outcome)),
          Effect.annotateCurrentSpan({ outcome }),
          outcome === "ok" || outcome === "unavailable"
            ? Effect.void
            : Effect.logInfo("musubi_support: inbox request refused").pipe(
                Effect.annotateLogs({ page, reason: outcome }),
              ),
        ]),
      ),
      Effect.withSpan(`musubi_support.inbox.${page}`),
      Effect.map((served) => ({
        response: responseOf(served, config),
        mails: served.mails === true,
      })),
    );
  });

/** The answer when the Worker's runtime itself failed. */
export const inboxFailed = (env: Env): Response => responseOf(UNAVAILABLE, inboxConfigOf(env));
