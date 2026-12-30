import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, weddingInviteCustomisations } from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { createAssetsStub } from "../../src/services/invite-assets";
import { appRequest, jsonBody } from "../test-helpers";
import { imageVersionAt } from "../test-helpers/image-version";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";

const EVENT_ID = eventsData.catholic.id;
const INVITE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/invite`;
const EVENT_PHOTO = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events/${encodeURIComponent(EVENT_ID)}/image`;
const LIMIT = 64 * 1024;
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03,
]);
const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };

let headers: Record<string, string>;
let osnTestKey: Awaited<ReturnType<typeof makeOsnTestAuth>>["key"];

beforeAll(async () => {
  const auth = await makeOsnTestAuth();
  osnTestKey = auth.key;
  headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${await auth.sign("usr_dev_bootstrap_owner")}`,
  };
});

function build() {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    osnTestKey,
    assets: createAssetsStub(),
    inviteLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
  });
  const rows = () => ({
    invite: db.select().from(weddingInviteCustomisations).all(),
    event: db.select().from(events).where(eq(events.id, EVENT_ID)).get(),
  });
  return { app, rows };
}

const ROUTES = [
  ["POST", "/api/invite/resolve", 404],
  ["PUT", `${INVITE}/text`, 400],
  ["PUT", `${INVITE}/theme`, 400],
  ["PUT", `${INVITE}/frame`, 400],
  ["PUT", `${INVITE}/envelope`, 400],
  ["PUT", `${INVITE}/visibility`, 400],
  ["PUT", `${INVITE}/image/hero/crop`, 400],
  ["PUT", `${EVENT_PHOTO}/crop`, 400],
] as const;

describe.each(ROUTES)("%s %s", (method, path, malformed) => {
  it("answers 413 to a body over 64 KB, writing nothing, and reads one of exactly 64 KB", async () => {
    const { app, rows } = build();
    const before = rows();
    const send = (bytes: number) =>
      appRequest(app, path, { method, headers, body: "{}".padEnd(bytes, " ") });
    const over = await send(LIMIT + 1);
    expect({ status: over.status, body: await jsonBody(over) }).toEqual({
      status: 413,
      body: { error: "Payload too large" },
    });
    expect(rows()).toEqual(before);
    expect((await send(LIMIT)).status).toBe(malformed);
  });

  it("stops reading a body that declares no length once it is over 64 KB", async () => {
    const { app } = build();
    const { body, seen } = countedStream(new Uint8Array(8 * 1024).fill(0x20), 1_000);
    const res = await appRequest(app, path, { ...streamedInit(body, headers), method });
    expect(res.status).toBe(413);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
  });
});

it("saves the longest copy the form allows, though every character is sent escaped", async () => {
  const { app, rows } = build();
  const copy = (length: number) => "\u0001".repeat(length);
  const body = JSON.stringify({
    heroTitle: copy(120),
    heroSubtitle: copy(200),
    storyEyebrow: copy(80),
    storyHeading: copy(160),
    storyBody: copy(4000),
    detailsEyebrow: copy(80),
    detailsHeading: copy(160),
    welcomeMessage: copy(300),
    footerMessage: copy(300),
    inviteMessage: copy(600),
  });
  const res = await appRequest(app, `${INVITE}/text`, { method: "PUT", headers, body });
  expect(res.status).toBe(200);
  expect(rows().invite[0]?.storyBody).toHaveLength(4000);
});

it.each([`${INVITE}/image/hero`, EVENT_PHOTO])(
  "refuses a photo version longer than any the API gives, at %s",
  async (path) => {
    const { app, rows } = build();
    const { "Content-Type": _json, ...signedIn } = headers;
    await appRequest(app, path, { method: "POST", headers: signedIn, body: PNG });
    const version = await imageVersionAt(app, path, signedIn);
    const before = rows();
    const crop = (imageVersion: string) =>
      appRequest(app, `${path}/crop`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ crop: CROP, imageVersion }),
      });
    expect((await crop(`${version.split("-")[0]}-`.padEnd(17, "0"))).status).toBe(400);
    expect(rows()).toEqual(before);
    expect((await crop(version)).status).toBe(200);
  },
);
