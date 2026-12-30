import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, weddingHosts, weddingInviteCustomisations } from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { versionFromKey } from "../../src/services/event-image";
import { createAssetsStub } from "../../src/services/invite-assets";
import { appRequest, beforeStatement, jsonBody } from "../test-helpers";
import { imageVersionAt } from "../test-helpers/image-version";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const EVENT_ID = eventsData.catholic.id;
const WEDDING = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const EVENT_PHOTO = `${WEDDING}/events/${encodeURIComponent(EVENT_ID)}/image`;
const slotPhoto = (slot: string) => `${WEDDING}/invite/image/${slot}`;
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03,
]);
const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };
const THEIRS = { x: 0.3, y: 0, w: 0.6, h: 0.8 };
const CHANGED = {
  error: "The photo changed while it was being cropped, so nothing was saved.",
  reason: "image_changed",
};
const STALE_PAGE = {
  error: "This page is out of date. Reload it, then crop the photo again.",
};

let auth: OsnTestAuth;
let headers: Record<string, string>;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  headers = { Authorization: `Bearer ${await auth.sign(OWNER)}` };
});

function build() {
  const db = createDb(":memory:");
  seedDb(db);
  const app = createApp(db, {
    osnTestKey: auth.key,
    assets: createAssetsStub(),
    inviteLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
  });

  const upload = async (path: string): Promise<string> => {
    const res = await appRequest(app, path, { method: "POST", headers, body: PNG });
    expect(res.status).toBe(200);
    return imageVersionAt(app, path, headers);
  };
  const remove = async (path: string) => {
    expect((await appRequest(app, path, { method: "DELETE", headers })).status).toBe(200);
  };
  const crop = async (path: string, body: Record<string, unknown>) => {
    const res = await appRequest(app, `${path}/crop`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await jsonBody(res) };
  };
  const event = () => db.select().from(events).where(eq(events.id, EVENT_ID)).get()!;
  const invite = () => db.select().from(weddingInviteCustomisations).get();
  return { app, db, upload, remove, crop, event, invite };
}

describe("a crop drawn on an event photo a co-host changed", () => {
  it("is refused with the photo and crop there now, and stores nothing", async () => {
    const { upload, crop, event } = build();
    const old = await upload(EVENT_PHOTO);
    const current = await upload(EVENT_PHOTO);
    expect(current).not.toBe(old);
    expect((await crop(EVENT_PHOTO, { crop: THEIRS, imageVersion: current })).status).toBe(200);
    const before = event();

    const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: old });

    expect(refused).toEqual({
      status: 409,
      body: {
        ...CHANGED,
        imageUrl: expect.stringMatching(new RegExp(`/event/.+/image\\?v=${current}$`)),
        imageCrop: THEIRS,
      },
    });
    expect(event()).toEqual(before);
  });

  it("is refused as a reset too, so a co-host's crop of the new photo stays", async () => {
    const { upload, crop, event } = build();
    const old = await upload(EVENT_PHOTO);
    const current = await upload(EVENT_PHOTO);
    await crop(EVENT_PHOTO, { crop: THEIRS, imageVersion: current });

    const refused = await crop(EVENT_PHOTO, { crop: null, imageVersion: old });

    expect(refused.status).toBe(409);
    expect(event().eventImageCrop).toBe(JSON.stringify(THEIRS));
  });

  it("is refused with no photo when it was removed", async () => {
    const { upload, remove, crop, event } = build();
    const old = await upload(EVENT_PHOTO);
    await remove(EVENT_PHOTO);
    const before = event();

    const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: old });

    expect(refused).toEqual({
      status: 409,
      body: { ...CHANGED, imageUrl: null, imageCrop: null },
    });
    expect(event()).toEqual(before);
  });

  it("is refused when the photo changes between the read and the write", async () => {
    const { db, upload, crop, event } = build();
    const old = await upload(EVENT_PHOTO);
    beforeStatement(db, /^update "events"/i, () => {
      db.update(events)
        .set({ eventImageKey: "assets/w/event-next" })
        .where(eq(events.id, EVENT_ID))
        .run();
    });

    const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: old });

    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ ...CHANGED, imageCrop: null });
    expect(event()).toMatchObject({ eventImageKey: "assets/w/event-next", eventImageCrop: null });
  });
});

describe.each([
  ["hero", "desktop", "heroImageCrop"],
  ["hero", "mobile", "heroImageCropMobile"],
  ["story", undefined, "storyImageCrop"],
  ["footer", undefined, "footerImageCrop"],
] as const)("a crop drawn on a changed invite photo: %s %s", (slot, screen, column) => {
  it("is refused after a new upload, and stores nothing", async () => {
    const { upload, crop, invite } = build();
    const old = await upload(slotPhoto(slot));
    const current = await upload(slotPhoto(slot));
    const saved = await crop(slotPhoto(slot), { crop: THEIRS, screen, imageVersion: current });
    expect(saved.status).toBe(200);
    const before = invite();
    expect(before?.[column]).toBe(JSON.stringify(THEIRS));

    for (const drawn of [CROP, null]) {
      expect(await crop(slotPhoto(slot), { crop: drawn, screen, imageVersion: old })).toEqual({
        status: 409,
        body: CHANGED,
      });
    }
    expect(invite()).toEqual(before);
  });

  it("is refused when the photo changes between the read and the write", async () => {
    const { db, upload, crop, invite } = build();
    const old = await upload(slotPhoto(slot));
    beforeStatement(db, /^(update|insert into) "wedding_invite_customisations"/i, () => {
      db.update(weddingInviteCustomisations)
        .set({ [`${slot}ImageKey`]: "assets/w/next" })
        .run();
    });

    const refused = await crop(slotPhoto(slot), { crop: CROP, screen, imageVersion: old });

    expect(refused).toEqual({ status: 409, body: CHANGED });
    expect(invite()).toMatchObject({ [`${slot}ImageKey`]: "assets/w/next", [column]: null });
  });
});

describe("what names an invite photo", () => {
  it("makes no invite row for a wedding that has none", async () => {
    const { crop, invite } = build();
    const refused = await crop(slotPhoto("hero"), { crop: CROP, imageVersion: "abc" });
    expect(refused).toEqual({ status: 409, body: CHANGED });
    expect(invite()).toBeUndefined();
  });

  it("stays the same when only the hero's blur changes", async () => {
    const { app, db, upload, crop, invite } = build();
    const drawnOn = await upload(slotPhoto("hero"));
    db.update(weddingInviteCustomisations)
      .set({ heroBlur: 3, updatedAt: Temporal.Now.instant() })
      .run();
    expect(await imageVersionAt(app, slotPhoto("hero"), headers)).not.toBe(drawnOn);

    const saved = await crop(slotPhoto("hero"), { crop: CROP, imageVersion: drawnOn });

    expect(saved.status).toBe(200);
    expect(invite()?.heroImageCrop).toBe(JSON.stringify(CROP));
  });
});

it.each([
  ["event", EVENT_PHOTO],
  ["invite", slotPhoto("story")],
])("a page from before the change, which names no photo, stores no %s crop", async (_, path) => {
  const { upload, crop, event, invite } = build();
  await upload(path);
  const before = [event(), invite()];
  for (const drawn of [CROP, null]) {
    expect(await crop(path, { crop: drawn })).toEqual({ status: 400, body: STALE_PAGE });
  }
  expect([event(), invite()]).toEqual(before);
});

it("an event with no photo takes no crop", async () => {
  const { crop, event } = build();
  const before = event();
  expect(before.eventImageKey).toBeNull();
  const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: "abc" });
  expect(refused).toEqual({ status: 409, body: { ...CHANGED, imageUrl: null, imageCrop: null } });
  expect(event()).toEqual(before);
});

describe("the photo an event's refusal gives back", () => {
  it("is at the URL the events list gives", async () => {
    const { app, upload, crop } = build();
    const old = await upload(EVENT_PHOTO);
    await upload(EVENT_PHOTO);
    const listed = (await (await appRequest(app, `${WEDDING}/events`, { headers })).json()) as {
      id: string;
      imageUrl: string | null;
    }[];

    const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: old });

    expect(refused.body).toMatchObject({
      imageUrl: listed.find((row) => row.id === EVENT_ID)!.imageUrl,
    });
  });

  it("is the one that came between the read and the write", async () => {
    const { db, upload, crop } = build();
    const old = await upload(EVENT_PHOTO);
    const next = "assets/w/event-next";
    beforeStatement(db, /^update "events"/i, () => {
      db.update(events).set({ eventImageKey: next }).where(eq(events.id, EVENT_ID)).run();
    });

    const refused = await crop(EVENT_PHOTO, { crop: CROP, imageVersion: old });

    expect(refused.body).toMatchObject({
      imageUrl: expect.stringMatching(new RegExp(`[?]v=${versionFromKey(next)}$`)),
    });
  });
});

describe.each([EVENT_PHOTO, slotPhoto("hero")])("who may crop the photo at %s", (path) => {
  it("is an editor who is signed in, by token or by cookie, and nobody else", async () => {
    const { app, db, upload, event, invite } = build();
    const imageVersion = await upload(path);
    db.insert(weddingHosts)
      .values({
        id: "whost_crop_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_crop_viewer",
        addedByOsnProfileId: OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const send = async (credentials: Record<string, string>) =>
      (
        await appRequest(app, `${path}/crop`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...credentials },
          body: JSON.stringify({ crop: CROP, imageVersion }),
        })
      ).status;
    const bearer = async (id: string) => ({ Authorization: `Bearer ${await auth.sign(id)}` });
    const before = { event: event(), invite: invite() };

    const refused = {
      nothing: await send({}),
      deadCookie: await send({ Cookie: `cire_org_session=${"0".repeat(64)}` }),
      badBearer: await send({ Authorization: "Bearer not-a-token" }),
      viewer: await send(await bearer("usr_crop_viewer")),
      stranger: await send(await bearer("usr_stranger")),
    };

    expect(refused).toEqual({
      nothing: 401,
      deadCookie: 401,
      badBearer: 401,
      viewer: 403,
      stranger: 403,
    });
    expect({ event: event(), invite: invite() }).toEqual(before);
    const live = `cire_org_session=${await seedOrganiserSession(db, OWNER)}`;
    expect(await send({ Cookie: live })).toBe(200);
  });
});
