import { timingSafeEqual } from "node:crypto";

import type { AdminAnswer, LocalStripe, StripeApiRequest } from "@tools/local-stripe";

/** The header that carries the boot's secret from the bridge and the sink to the Node side. */
export const SECRET_HEADER = "x-local-billing-secret";

/** How many calls, and how many purchase changes, the Node side keeps; the oldest go first. */
export const RECORD_CAP = 10_000;

/** One call the bridge passed to the Worker. `ref` and `feature` are `""` where the call had none. */
export interface BillingCall {
  readonly method: string;
  readonly ref: string;
  readonly feature: string;
}

/**
 * One delivery of a purchase change from the Worker's events queue: the
 * queue's message id, which delivery of it this is, and the answer from
 * `BILLING_EVENTS_URL` (`null` when unset or unreachable). A retried message
 * is recorded once per delivery, as a consumer receives it. A redirect is not
 * followed: it is recorded as the answer, and the message is retried.
 */
export interface OutboxEntry {
  readonly id: string;
  readonly attempt: number;
  readonly reference: string;
  readonly status: string;
  readonly answer: number | null;
}

type StripeAdmin = Pick<
  LocalStripe,
  "completeSession" | "expireSession" | "expireSessionQuietly" | "returnsOf" | "cancelSubscription"
>;

export interface LocalRoutesOptions {
  /** The boot's secret; a request without it is refused. */
  readonly secret: string;
  /** False until the Worker's database is migrated; every `/__local/*` route answers 503 until then. */
  readonly ready: () => boolean;
  readonly stripe: StripeAdmin;
  /** Runs the Worker's scheduled handler once and answers its outcome. */
  readonly scheduled: () => Promise<string>;
  readonly eventsUrl: string | null;
}

/** The Node side of the local Worker: the call ledger, the outbox, the cron and local Stripe's admin calls. */
export interface LocalRoutes {
  handle(request: StripeApiRequest): Promise<Response>;
  readonly calls: readonly BillingCall[];
  readonly events: readonly OutboxEntry[];
}

const keep = <T>(list: T[], item: T) => {
  list.push(item);
  if (list.length > RECORD_CAP) list.splice(0, list.length - RECORD_CAP);
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const adminAnswer = (answer: AdminAnswer): Response => {
  if (answer.ok) return Response.json(answer);
  const status = answer.error.startsWith("no_such_") ? 404 : 409;
  return Response.json(answer, { status });
};

/**
 * The routes the bridge and the sink reach over the `LOCAL` binding. Every
 * request must carry the boot's secret, since Miniflare's loopback server
 * hands a function binding any request that names it. `/__local/*` is what
 * the bridge forwards from outside; `/internal/*` is the bridge's and the
 * sink's own, and the bridge never forwards it.
 */
export function createLocalRoutes(options: LocalRoutesOptions): LocalRoutes {
  const secret = Buffer.from(options.secret);
  const calls: BillingCall[] = [];
  const events: OutboxEntry[] = [];

  const allowed = (request: StripeApiRequest) => {
    const given = Buffer.from(request.headers.get(SECRET_HEADER) ?? "");
    return given.length === secret.length && timingSafeEqual(given, secret);
  };

  const deliver = async (message: unknown): Promise<number | null> => {
    if (options.eventsUrl === null) return null;
    try {
      const answer = await fetch(options.eventsUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(message),
        redirect: "manual",
      });
      await answer.body?.cancel();
      return answer.status;
    } catch {
      return null;
    }
  };

  const route = async (method: string, path: string, request: StripeApiRequest) => {
    if (method === "POST" && path === "/internal/calls") {
      const call = JSON.parse(await request.text()) as {
        readonly method?: unknown;
        readonly ref?: unknown;
        readonly feature?: unknown;
      };
      keep(calls, { method: text(call.method), ref: text(call.ref), feature: text(call.feature) });
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && path === "/internal/outbox") {
      const message = JSON.parse(await request.text()) as {
        readonly id?: unknown;
        readonly attempt?: unknown;
        readonly body?: { readonly reference?: unknown; readonly status?: unknown };
      };
      const answer = await deliver({
        id: message.id,
        attempts: message.attempt,
        body: message.body,
      });
      keep(events, {
        id: text(message.id),
        attempt: typeof message.attempt === "number" ? message.attempt : 0,
        reference: text(message.body?.reference),
        status: text(message.body?.status),
        answer,
      });
      const delivered =
        options.eventsUrl === null || (answer !== null && answer < 300 && answer >= 200);
      return new Response(null, { status: delivered ? 204 : 502 });
    }
    if (path.startsWith("/__local/") && !options.ready()) {
      return new Response("the billing Worker is starting", { status: 503 });
    }
    if (method === "GET" && path === "/__local/calls") return Response.json(calls);
    if (method === "GET" && path === "/__local/events") return Response.json(events);
    if (method === "POST" && path === "/__local/scheduled") {
      return Response.json({ outcome: await options.scheduled() });
    }
    const session = /^\/__local\/stripe\/sessions\/([^/]+)\/(complete|expire|expire-quietly)$/.exec(
      path,
    );
    if (method === "POST" && session !== null) {
      const id = decodeURIComponent(session[1] ?? "");
      if (session[2] === "complete") return adminAnswer(await options.stripe.completeSession(id));
      if (session[2] === "expire") return adminAnswer(await options.stripe.expireSession(id));
      return adminAnswer(options.stripe.expireSessionQuietly(id));
    }
    const returns = /^\/__local\/stripe\/sessions\/([^/]+)$/.exec(path);
    if (method === "GET" && returns !== null) {
      const found = options.stripe.returnsOf(decodeURIComponent(returns[1] ?? ""));
      return found === null
        ? adminAnswer({ ok: false, error: "no_such_session" })
        : Response.json(found);
    }
    const subscription = /^\/__local\/stripe\/subscriptions\/([^/]+)\/cancel$/.exec(path);
    if (method === "POST" && subscription !== null) {
      return adminAnswer(
        await options.stripe.cancelSubscription(decodeURIComponent(subscription[1] ?? "")),
      );
    }
    return new Response("not found", { status: 404 });
  };

  return {
    calls,
    events,
    async handle(request) {
      if (!allowed(request)) return new Response("forbidden", { status: 403 });
      return route(request.method.toUpperCase(), new URL(request.url).pathname, request);
    },
  };
}
