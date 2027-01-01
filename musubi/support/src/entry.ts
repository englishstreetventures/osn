import type { Db } from "@shared/db-utils";
import { installWorkersTracing } from "@shared/observability/tracing";
import { WorkerEntrypoint } from "cloudflare:workers";
import { Effect } from "effect";

import { answering, withDatabase, type Written } from "./answer";
import {
  UNAVAILABLE,
  type CireSupportCalls,
  type ExportRowsInput,
  type ForgetPeopleInput,
  type LimitInput,
  type MusubiSupportCalls,
  type OpenFromPortal,
  type OpenSignedIn,
  type OpenSignedOut,
  type PeopleInput,
  type PersonInput,
  type PortalInput,
  type Product,
  type RaiseLimitInput,
  type Refused,
  type Sender,
  type SignedOutSender,
  type SubjectsInput,
  type TicketInput,
  type WriteAgainInput,
} from "./contract";
import type { Env } from "./env";
import { inboxFailed, serveInbox } from "./inbox/routes";
import { limit, raiseLimit } from "./limits";
import { metricTicket } from "./metrics";
import { sendWaiting } from "./outbox";
import { runSupport } from "./runtime";
import type { StorageFailed } from "./storage";
import * as tickets from "./tickets";
import { tidy } from "./tidy";

type Method = keyof CireSupportCalls | keyof MusubiSupportCalls;

// WARNING: run this on Effect's default runtime, never runSupport; it reports that runSupport's own failed.
const runtimeFailed = (method: Method | "send" | "inbox"): Promise<Refused> =>
  Effect.runPromise(
    Effect.logError("musubi_support: the runtime failed").pipe(
      Effect.annotateLogs({ method }),
      Effect.as(UNAVAILABLE),
    ),
  );

interface Caller {
  readonly env: Env;
  readonly ctx: ExecutionContext;
  readonly product: Product;
}

const startSending = ({ env, ctx }: Pick<Caller, "env" | "ctx">): void => {
  const sending = Effect.gen(function* () {
    yield* withDatabase(env, (db) => sendWaiting(env, db));
    yield* Effect.annotateCurrentSpan({ outcome: "ok" });
  }).pipe(
    Effect.catchTag("StorageFailed", ({ code }) =>
      Effect.logError("musubi_support: the database failed").pipe(
        Effect.annotateLogs({ method: "send", code }),
        Effect.tap(() => Effect.annotateCurrentSpan({ outcome: "unavailable" })),
      ),
    ),
    Effect.withSpan("musubi_support.send"),
  );
  ctx.waitUntil(runSupport(sending).catch(() => runtimeFailed("send")));
};

const answer = <A extends { readonly ok: true } | Refused>(
  { env, ctx, product }: Caller,
  method: Method,
  body: (db: Db) => Effect.Effect<A, StorageFailed>,
  sender?: Sender | "unknown",
): Promise<A | Refused> => {
  installWorkersTracing(ctx.tracing);
  const attributes = sender === undefined ? { product } : { product, sender };
  return runSupport(
    answering(method, withDatabase(env, body)).pipe(
      Effect.withSpan(`musubi_support.${method}`, { attributes }),
    ),
  ).catch(() => runtimeFailed(method));
};

const write = async <A extends { readonly ok: true } | Refused>(
  caller: Caller,
  method: Method,
  body: (db: Db) => Effect.Effect<Written<A> | Refused, StorageFailed>,
  sender?: Sender | "unknown",
): Promise<A | Refused> => {
  let mails = false;
  const answered = await answer(
    caller,
    method,
    (db) =>
      body(db).pipe(
        Effect.map((written): A | Refused => {
          if (!("mails" in written)) return written;
          mails = written.mails;
          return written.answer;
        }),
      ),
    sender,
  );
  if (mails) startSending(caller);
  return answered;
};

// WARNING: a ticket that is new always leaves the owner's email; one answered without it was opened by an earlier send.
const isRepeat = <A extends { readonly ok: true } | Refused>(
  written: Written<A> | Refused,
): boolean => "mails" in written && written.answer.ok && !written.mails;

const openTicket = async <A extends { readonly ok: true } | Refused>(
  caller: Caller,
  method: "open" | "openSignedOut",
  input: unknown,
  body: (db: Db) => Effect.Effect<Written<A> | Refused, StorageFailed>,
): Promise<A | Refused> => {
  const { in: signedIn, out: signedOut } = tickets.TAKEN[caller.product];
  const sender = tickets.senderIn(method === "open" ? signedIn : signedOut, input);
  let isCounted = true;
  const once = (db: Db) =>
    body(db).pipe(
      Effect.tap((written) =>
        Effect.sync(() => {
          isCounted = !isRepeat(written);
        }),
      ),
    );
  const answered = await write(caller, method, once, sender);
  if (isCounted) metricTicket(caller.product, sender, answered.ok ? "ok" : answered.error);
  return answered;
};

const open = (caller: Caller, input: unknown) =>
  openTicket(caller, "open", input, (db) => tickets.open(caller.env, db, caller.product, input));

const openSignedOut = (caller: Caller, input: unknown) =>
  openTicket(caller, "openSignedOut", input, (db) =>
    tickets.openSignedOut(caller.env, db, caller.product, input),
  );

const writeAgain = (caller: Caller, input: unknown) =>
  write(caller, "writeAgain", (db) => tickets.writeAgain(caller.env, db, caller.product, input));

const cire = (env: Env, ctx: ExecutionContext): Caller => ({ env, ctx, product: "cire" });
const musubi = (env: Env, ctx: ExecutionContext): Caller => ({ env, ctx, product: "musubi" });

/** What cire-api may call. */
export class CireSupport extends WorkerEntrypoint<Env> implements CireSupportCalls {
  open(input: OpenFromPortal) {
    return open(cire(this.env, this.ctx), input);
  }

  openSignedOut(input: OpenSignedOut<SignedOutSender>) {
    return openSignedOut(cire(this.env, this.ctx), input);
  }

  list(input: PortalInput) {
    return answer(cire(this.env, this.ctx), "list", (db) =>
      tickets.list(this.env, db, "cire", input),
    );
  }

  read(input: TicketInput) {
    return answer(cire(this.env, this.ctx), "read", (db) =>
      tickets.read(this.env, db, "cire", input),
    );
  }

  writeAgain(input: WriteAgainInput) {
    return writeAgain(cire(this.env, this.ctx), input);
  }

  close(input: TicketInput) {
    return answer(cire(this.env, this.ctx), "close", (db) =>
      tickets.close(this.env, db, "cire", input),
    );
  }

  unread(input: PortalInput) {
    return answer(cire(this.env, this.ctx), "unread", (db) =>
      tickets.unread(this.env, db, "cire", input),
    );
  }

  status() {
    return answer(cire(this.env, this.ctx), "status", (db) => tickets.status(this.env, db));
  }

  raiseLimit(input: RaiseLimitInput) {
    return write(cire(this.env, this.ctx), "raiseLimit", (db) => raiseLimit(db, input));
  }

  limit(input: LimitInput) {
    return answer(cire(this.env, this.ctx), "limit", (db) => limit(this.env, db, input));
  }

  forgetPeople(input: ForgetPeopleInput) {
    return answer(cire(this.env, this.ctx), "forgetPeople", (db) =>
      tickets.forgetPeople(db, input),
    );
  }

  forgetSubjects(input: SubjectsInput) {
    return answer(cire(this.env, this.ctx), "forgetSubjects", (db) =>
      tickets.forgetSubjects(db, input),
    );
  }
}

// WARNING: osn-api alone may bind MusubiSupport; a class shared with CireSupport would hand Cire every product's tickets.
/** What osn-api may call. */
export class MusubiSupport extends WorkerEntrypoint<Env> implements MusubiSupportCalls {
  open(input: OpenSignedIn<"account">) {
    return open(musubi(this.env, this.ctx), input);
  }

  openSignedOut(input: OpenSignedOut<"signed_out">) {
    return openSignedOut(musubi(this.env, this.ctx), input);
  }

  list(input: PersonInput) {
    return answer(musubi(this.env, this.ctx), "list", (db) =>
      tickets.list(this.env, db, "musubi", input),
    );
  }

  read(input: TicketInput) {
    return answer(musubi(this.env, this.ctx), "read", (db) =>
      tickets.read(this.env, db, "musubi", input),
    );
  }

  writeAgain(input: WriteAgainInput) {
    return writeAgain(musubi(this.env, this.ctx), input);
  }

  close(input: TicketInput) {
    return answer(musubi(this.env, this.ctx), "close", (db) =>
      tickets.close(this.env, db, "musubi", input),
    );
  }

  unread(input: PersonInput) {
    return answer(musubi(this.env, this.ctx), "unread", (db) =>
      tickets.unread(this.env, db, "musubi", input),
    );
  }

  status() {
    return answer(musubi(this.env, this.ctx), "status", (db) => tickets.status(this.env, db));
  }

  exportRows(input: ExportRowsInput) {
    return answer(musubi(this.env, this.ctx), "exportRows", (db) => tickets.exportRows(db, input));
  }

  forget(input: PeopleInput) {
    return answer(musubi(this.env, this.ctx), "forget", (db) => tickets.forget(db, input));
  }

  // WARNING: keep waitUntil over the whole call; osn-api gives up after 10 seconds, which would stop the deletion halfway.
  tidy() {
    const caller = musubi(this.env, this.ctx);
    const answered = answer(caller, "tidy", tidy).then((done) => {
      startSending(caller);
      return done;
    });
    this.ctx.waitUntil(answered);
    return answered;
  }

  health() {
    return answer(musubi(this.env, this.ctx), "health", tickets.health);
  }
}

export default {
  fetch: async (request, env, ctx) => {
    installWorkersTracing(ctx.tracing);
    try {
      const { response, mails } = await runSupport(serveInbox(env, request));
      if (mails) startSending({ env, ctx });
      return response;
    } catch {
      await runtimeFailed("inbox");
      return inboxFailed(env);
    }
  },
} satisfies ExportedHandler<Env>;
