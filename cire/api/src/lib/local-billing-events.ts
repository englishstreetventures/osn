import type { Effect } from "effect";

import type { DbService } from "../db";
import { type ChangeAnswer, settleChange } from "../services/upgrade-queue";
import type { PurchaseSettler } from "../services/upgrade-settle";

const LOOPBACK_PEERS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** What {@link createLocalBillingEvents} settles with. */
export interface LocalBillingEventsDeps {
  readonly settler: PurchaseSettler;
  /** Runs one settle against the local database. */
  readonly run: (effect: Effect.Effect<ChangeAnswer, never, DbService>) => Promise<ChangeAnswer>;
}

const isJson = (request: Request): boolean =>
  (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ===
  "application/json";

/**
 * cire-api's route for the local billing Worker's purchase changes, which
 * stands in for the queue on a laptop: `POST /` with `{ id, attempts, body }`,
 * answered 204 once settled or unreadable and 503 when another try may finish
 * it. It takes a change only as JSON from a loopback peer (`peer` is the raw
 * socket address, `null` when Bun has none), so a page in a browser cannot
 * send one; anything else answers `null`, for the app. Bun-only: no bundle
 * holds it.
 */
export function createLocalBillingEvents(
  deps: LocalBillingEventsDeps,
): (request: Request, peer: string | null) => Promise<Response | null> {
  return async (request, peer) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/") return null;
    if (peer === null || !LOOPBACK_PEERS.has(peer) || !isJson(request)) return null;
    const delivery: unknown = await request.json().catch(() => null);
    const fields = typeof delivery === "object" && delivery !== null ? delivery : {};
    const id = "id" in fields && typeof fields.id === "string" ? fields.id : "unknown";
    const body = "body" in fields ? fields.body : null;
    const answer = await deps.run(settleChange(deps.settler, body, id));
    return new Response(null, { status: answer === "ack" ? 204 : 503 });
  };
}
