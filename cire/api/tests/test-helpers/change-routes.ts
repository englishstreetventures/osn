import { expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { createR2Stub } from "../../src/services/r2-imports";
import { TEST_CF_IP, TEST_ORIGIN } from "../test-helpers";
import type { OsnTestAuth } from "./osn-token";

export const OWNER = "usr_dev_bootstrap_owner";

/** An event as `GET /events` answers it. */
export type PortalEvent = Record<string, unknown> & { id: string; name: string };

/** What `GET /changes/list` answers for one change, as far as the tests read it. */
export interface HistoryRow {
  id: string;
  status: string;
  revertable: boolean;
  scope: string;
  summary: { events?: { name: string; change: string }[] };
}

/** Limits on the change routes that no suite reaches, for one that makes more
 *  than ten changes: the app allows an organiser ten a minute. */
export function roomyChangeLimiters(): Pick<
  AppOptions,
  "changePreviewLimiter" | "changeApplyLimiter" | "changeRevertLimiter"
> {
  const roomy = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  return {
    changePreviewLimiter: roomy(),
    changeApplyLimiter: roomy(),
    changeRevertLimiter: roomy(),
  };
}

/**
 * The bootstrap wedding behind the real app, with the change routes to hand.
 * `waitUntil`, when given, is the execution context each request is served
 * with; without one a request has none, as in every other suite.
 *
 * `apply` previews a body and applies it, confirming what it clears.
 * `saveEvents` is one save from the Events page: every event as the portal
 * holds it, with `edit` made.
 */
export function changeRoutes(auth: OsnTestAuth, waitUntil?: (promise: Promise<unknown>) => void) {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key, ...roomyChangeLimiters() });

  const send = async (path: string, init: RequestInit = {}, profile = OWNER) => {
    const request = new Request(
      `http://localhost/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}${path}`,
      {
        ...init,
        headers: {
          "cf-connecting-ip": TEST_CF_IP,
          Origin: TEST_ORIGIN,
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.sign(profile)}`,
        },
      },
    );
    if (waitUntil !== undefined) setExecutionCtx(request, { waitUntil });
    return app.fetch(request);
  };
  const post = (op: string, body: object) =>
    send(`/changes/${op}`, { method: "POST", body: JSON.stringify(body) });
  const read = async <T>(path: string): Promise<T> => {
    const res = await send(path);
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  const head = async () => (await read<{ revision: string }>("/changes/head")).revision;
  const history = async () => (await read<{ imports: HistoryRow[] }>("/changes/list")).imports;
  const apply = async (body: object): Promise<string> => {
    const preview = await post("preview", body);
    expect(preview.status).toBe(200);
    const { changeId, clears } = (await preview.json()) as { changeId: string; clears: unknown };
    const applied = await post("apply", {
      changeId,
      ...(clears !== null && { confirmClears: clears }),
    });
    expect(applied.status).toBe(200);
    return changeId;
  };
  const saveEvents = async (edit: (wire: PortalEvent[]) => readonly object[]): Promise<string> => {
    const wire = await read<PortalEvent[]>("/events");
    for (const event of wire) event.dressCodePalette ??= [];
    return apply({
      desiredState: { events: edit(wire), families: [] },
      scope: "events",
      removeManual: true,
      baseRevision: await head(),
    });
  };
  return { db, r2, app, send, post, read, head, history, apply, saveEvents };
}
