import type { Effect } from "effect";

import type { DbService } from "../db";
import { type ChangeAnswer, settleChange } from "../services/upgrade-queue";
import type { PurchaseSettler } from "../services/upgrade-settle";

const LOOPBACK_PEERS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const LOOPBACK_NAMES: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** What {@link createLocalBillingEvents} settles with. */
export interface LocalBillingEventsDeps {
  readonly settler: PurchaseSettler;
  /** Runs one settle against the local database. */
  readonly run: (effect: Effect.Effect<ChangeAnswer, never, DbService>) => Promise<ChangeAnswer>;
  /**
   * `CIRE_API_ORIGIN`. Under portless it is the `https://*.localhost` name the
   * local billing Worker posts to, and the route answers to that name too.
   */
  readonly apiOrigin?: string | undefined;
}

/** Where a request reached the Bun server: its socket and its own port. */
export interface LocalArrival {
  /** The raw socket address, `null` when Bun has none. */
  readonly peer: string | null;
  /** The port the server listens on. */
  readonly port: number;
}

const isJson = (request: Request): boolean =>
  (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ===
  "application/json";

const portlessName = (origin: string | undefined): string | null => {
  if (origin === undefined || !URL.canParse(origin)) return null;
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" && hostname.endsWith(".localhost") ? hostname : null;
};

/**
 * cire-api's route for the local billing Worker's purchase changes, which
 * stands in for the queue on a laptop: `POST /` with `{ id, attempts, body }`,
 * answered 204 once settled or unreadable and 503 when another try may finish
 * it. It takes a change only when all three hold: the body is JSON, which a
 * page on another site cannot send without a preflight; the socket peer is
 * loopback, which keeps out the rest of the network; and the `Host` names
 * this server, a loopback name with its port or the portless name
 * `apiOrigin` gives, which a page whose own name resolves to this machine
 * cannot send. Anything else answers `null`, for the app. Bun-only: no bundle
 * holds it.
 */
export function createLocalBillingEvents(
  deps: LocalBillingEventsDeps,
): (request: Request, arrival: LocalArrival) => Promise<Response | null> {
  const portless = portlessName(deps.apiOrigin);
  const namesThisServer = (request: Request, port: number): boolean => {
    const { host, hostname } = new URL(request.url);
    return LOOPBACK_NAMES.some((name) => host === `${name}:${port}`) || hostname === portless;
  };
  return async (request, { peer, port }) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/") return null;
    if (peer === null || !LOOPBACK_PEERS.has(peer) || !isJson(request)) return null;
    if (!namesThisServer(request, port)) return null;
    const delivery: unknown = await request.json().catch(() => null);
    const fields = typeof delivery === "object" && delivery !== null ? delivery : {};
    const id = "id" in fields && typeof fields.id === "string" ? fields.id : "unknown";
    const body = "body" in fields ? fields.body : null;
    const answer = await deps.run(settleChange(deps.settler, body, id));
    return new Response(null, { status: answer === "ack" ? 204 : 503 });
  };
}
