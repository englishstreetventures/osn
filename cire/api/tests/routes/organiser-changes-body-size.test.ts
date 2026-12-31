import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, imports, weddingHosts } from "@cire/db";
import { Temporal } from "@shared/temporal";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { TEST_CF_IP, TEST_ORIGIN } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";

const CHANGES = `http://localhost/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const EDITOR = "usr_body_size_editor";
const KB = 1024;
const CHUNKS_PAST = 50;

const EVENTS_CSV = [
  "Event Name,Start,Timezone",
  "Kitchen Tea,2026-11-20T16:00,Australia/Sydney",
].join("\n");

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

async function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  db.insert(weddingHosts)
    .values({
      id: "whost_body_size",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: "usr_dev_bootstrap_owner",
      role: "editor",
      createdAt: Temporal.Now.instant(),
    })
    .run();
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });
  const headers = {
    "cf-connecting-ip": TEST_CF_IP,
    Origin: TEST_ORIGIN,
    "Content-Type": "application/json",
    Authorization: `Bearer ${await auth.sign(EDITOR)}`,
  };

  const send = (op: string, body: object) =>
    app.fetch(
      new Request(`${CHANGES}/${op}`, { method: "POST", headers, body: JSON.stringify(body) }),
    );

  const sendUndeclared = async (op: string, body: object, limit: number) => {
    const json = new TextEncoder().encode(JSON.stringify(body));
    const spaces = new Uint8Array(limit / 4).fill(32);
    const { body: stream, seen } = countedStream(spaces, 4 + CHUNKS_PAST, json);
    const request = new Request(`${CHANGES}/${op}`, streamedInit(stream, headers));
    expect(request.headers.get("content-length")).toBeNull();
    return { res: await app.fetch(request), seen };
  };

  const preview = async (): Promise<string> => {
    const res = await send("preview", { eventsCsv: EVENTS_CSV });
    expect(res.status).toBe(200);
    return ((await res.json()) as { changeId: string }).changeId;
  };

  const kept = () => ({
    changes: db.select({ id: imports.id, status: imports.status }).from(imports).all(),
    events: db.select({ id: events.id }).from(events).all(),
    files: r2._store.size,
  });

  return { send, sendUndeclared, preview, kept };
}

describe("the longest body each change route reads", () => {
  it.each([
    ["preview", 1024 * KB],
    ["apply", 64 * KB],
    ["revert", KB],
  ])("%s stops at its limit when no length is declared, and changes nothing", async (op, limit) => {
    const { send, sendUndeclared, preview, kept } = await build();
    const changeId = await preview();
    if (op === "revert") expect((await send("apply", { changeId })).status).toBe(200);
    const before = kept();

    const { res, seen } = await sendUndeclared(
      op,
      op === "preview" ? { eventsCsv: EVENTS_CSV } : { changeId },
      limit,
    );

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Payload too large" });
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(10);
    expect(kept()).toEqual(before);
  });

  it("apply takes the most tasks a change may remove, at the longest ids", async () => {
    const { send, preview } = await build();
    const changeId = await preview();
    const removeLinkedTasks = Array.from({ length: 500 }, (_, i) => String(i).padStart(64, "0"));
    const res = await send("apply", { changeId, removeLinkedTasks });
    expect(res.status).toBe(200);
  });
});
