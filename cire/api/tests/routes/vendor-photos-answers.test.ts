import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { directoryVendorPhotos, directoryVendors, vendorPhotoTransforms } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { vendorPhotoLimiter } from "../../src/lib/vendor-limiters";
import { createAssetsStub } from "../../src/services/invite-assets";
import type {
  ImagesBindingLike,
  ImageTransformHandle,
} from "../../src/services/invite-image-transform";
import { appRequest, beforeStatement } from "../test-helpers";
import { captureLogs, captureScrubbed } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { webpOf } from "../test-helpers/webp";

const ADMIN = "usr_admin";
const ORG = "org_fern";
const LISTING = "dv_fern";
const ORIGIN = "http://localhost:4321";
const PHOTOS = `/api/vendor/orgs/${ORG}/listing/photos`;
const COUNTER = "cire.vendor.photo.count";
const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");

const text = (value: string) => Uint8Array.from(new TextEncoder().encode(value));
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...text("pixels"));
const PICTURE = webpOf([["VP8 ", text("a lossy picture")]]);

function imagesStub(
  before: () => unknown = () => undefined,
  made: ArrayBuffer = PICTURE,
): ImagesBindingLike & { calls: number } {
  const stub = {
    calls: 0,
    input() {
      const handle: ImageTransformHandle = {
        transform: () => handle,
        async output(options) {
          stub.calls += 1;
          await before();
          return { response: () => new Response(made), contentType: () => options.format };
        },
      };
      return handle;
    },
  };
  return stub;
}

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

beforeEach(() => {
  setSystemTime(NOW.epochMilliseconds);
});
afterEach(() => {
  setSystemTime();
});

const addListing = (db: TestDb, id: string, ownerOrgId = ORG) =>
  db
    .insert(directoryVendors)
    .values({ id, name: id, listed: "live", ownerOrgId, createdAt: NOW, updatedAt: NOW })
    .run();

function setup(options: Partial<AppOptions> = {}) {
  const db = createDb(":memory:");
  const assets = createAssetsStub();
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: () => Promise.resolve("admin"),
    assets,
    images: imagesStub(),
    vendorPhotoLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    vendorPhotoRequireTransform: true,
    ...options,
  });
  return { db, assets, app };
}

type Setup = ReturnType<typeof setup>;

function addPhoto({ db, assets }: Setup, id = "dvp_1"): string {
  db.insert(directoryVendorPhotos)
    .values({
      id,
      directoryVendorId: LISTING,
      imageKey: `assets/${LISTING}/photo-full`,
      cardImageKey: `assets/${LISTING}/photo-card`,
      altText: "",
      position: 0,
      createdAt: NOW,
    })
    .run();
  for (const size of ["full", "card"]) {
    void assets.put(`assets/${LISTING}/photo-${size}`, text(size), {
      httpMetadata: { contentType: "image/webp" },
    });
  }
  return id;
}

async function ask({ app }: Setup, method: string, path: string, body?: BodyInit) {
  const headers = {
    authorization: `Bearer ${await auth.sign(ADMIN)}`,
    "content-type": "application/json",
  };
  return appRequest(app, path, { method, headers, ...(body === undefined ? null : { body }) });
}

async function onAWorker(method: string, path: string, body?: BodyInit) {
  const request = new Request(`http://localhost${path}`, {
    method,
    headers: { authorization: `Bearer ${await auth.sign(ADMIN)}`, origin: ORIGIN },
    ...(body === undefined ? null : { body }),
  });
  const held: Promise<unknown>[] = [];
  setExecutionCtx(request, { waitUntil: (work) => void held.push(work) });
  return { request, held };
}

const answerOf = async (asked: Promise<Response>) => {
  const response = await asked;
  const { error } = (await response.json()) as { error?: unknown };
  return { status: response.status, error };
};

async function countedBy(action: string, result: string, run: () => Promise<unknown>) {
  const before = await counterValue(COUNTER, { action, result });
  await run();
  return (await counterValue(COUNTER, { action, result })) - before;
}

const describing = (altText: string) => JSON.stringify({ altText });

describe("what a write to a listing's photos answers and counts", () => {
  it("counts each write that is taken once, under what it did", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    for (const [action, method, path, body] of [
      ["describe", "PATCH", `${PHOTOS}/${photo}`, describing("A long table")],
      ["order", "PUT", PHOTOS, JSON.stringify({ photoIds: [photo] })],
      ["remove", "DELETE", `${PHOTOS}/${photo}`, undefined],
      ["add", "POST", PHOTOS, PNG],
    ] as const) {
      const counted = await countedBy(action, "ok", async () => {
        const { status } = await ask(built, method, path, body);
        expect(status).toBe(method === "POST" ? 201 : 200);
      });
      expect([action, counted]).toEqual([action, 1]);
    }
  });

  it("counts a refusal, a spent month and a fault apart", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const refused = await countedBy("add", "refused", async () => {
      const logs = await captureLogs(async () => {
        const answer = await answerOf(ask(built, "POST", PHOTOS, text("no picture")));
        expect(answer).toEqual({ status: 415, error: "unsupported_image_type" });
      });
      expect(logs).not.toContain("vendor photo unavailable");
    });
    expect(refused).toBe(1);

    built.db
      .insert(vendorPhotoTransforms)
      .values({ period: "2026-06", orgId: ORG, used: 72 })
      .run();
    const spent = await countedBy("add", "budget_spent", async () => {
      const answer = await answerOf(ask(built, "POST", PHOTOS, PNG));
      expect(answer).toEqual({ status: 429, error: "photo_budget_spent" });
    });
    expect(spent).toBe(1);

    built.db.$client.exec("DROP TABLE directory_vendor_photos");
    let logs = "";
    const broken = await countedBy("describe", "error", async () => {
      logs = await captureLogs(async () => {
        const answer = await answerOf(
          ask(built, "PATCH", `${PHOTOS}/dvp_1`, describing("A long table")),
        );
        expect(answer).toEqual({ status: 500, error: "Internal error" });
      });
    });
    expect(broken).toBe(1);
    expect(logs).toContain("vendor photo write failed");
    expect(logs).toContain("directory_vendor_photos");
  });

  it("keeps an upload under its listing, both sizes named as photos", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    expect((await ask(built, "POST", PHOTOS, PNG)).status).toBe(201);
    const keys = [...built.assets._store.keys()];
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).toMatch(/^assets\/dv_fern\/photo-[0-9a-f-]{36}$/);
  });

  it("tells a picture storage cannot give from a fault of its own, and logs each", async () => {
    const assets = createAssetsStub();
    const down = { ...assets, get: () => Promise.reject(new Error("storage is down")) };
    const built = { ...setup({ assets: down }), assets };
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const read = async () => {
      let answer: Awaited<ReturnType<typeof answerOf>> | undefined;
      const logs = await captureLogs(async () => {
        answer = await answerOf(ask(built, "GET", `/api/vendor/photos/${photo}`));
      });
      return { answer, logs };
    };
    const refused = await read();
    expect(refused.answer).toEqual({ status: 503, error: "photo_unavailable" });
    expect(refused.logs).toMatch(/vendor photo read failed\s*\{"reason":"fetch failed"\}/);

    built.db.$client.exec("DROP TABLE directory_vendor_photos");
    const broken = await read();
    expect(broken.answer).toEqual({ status: 500, error: "Internal error" });
    expect(broken.logs).toMatch(/vendor photo read failed\s*\{.*directory_vendor_photos/);
  });

  it("answers 400 to an empty upload, to one that breaks off, and to JSON it cannot read", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const breaksOff = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PNG);
      },
      pull(controller) {
        controller.error(new Error("the connection closed"));
      },
    });
    const broken = new Request(`http://localhost${PHOTOS}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await auth.sign(ADMIN)}`, origin: ORIGIN },
      body: breaksOff,
    });
    const answers = [
      ask(built, "POST", PHOTOS),
      ask(built, "POST", PHOTOS, new Uint8Array(0)),
      Promise.resolve(built.app.handle(broken)),
      ask(built, "PUT", PHOTOS, "not json"),
      ask(built, "PATCH", `${PHOTOS}/${photo}`, JSON.stringify({ altText: 7 })),
    ];
    for (const answer of answers) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await answerOf(answer)).toEqual({ status: 400, error: "Missing or invalid fields" });
    }
  });

  it.each([
    ["a line break", "A long\ntable"],
    ["a tab", "A long\ttable"],
    ["a zero-width space", "A long\u200Btable"],
    ["a right-to-left override", "A long \u202Eelbat"],
    ["a letter that draws as blank", "\u3164"],
  ])("refuses a description that holds %s, and keeps the one it had", async (_what, words) => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const asked = () => ask(built, "PATCH", `${PHOTOS}/${photo}`, describing(words));
    expect(await answerOf(asked())).toEqual({ status: 400, error: "Missing or invalid fields" });
    const [kept] = built.db.select().from(directoryVendorPhotos).all();
    expect(kept!.altText).toBe("");
  });

  it("takes a description with an emoji built from joiners, and letters of any script", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const words = "Family 👨\u200D👩\u200D👧, می\u200Cخواهم, crème brûlée";
    expect((await ask(built, "PATCH", `${PHOTOS}/${photo}`, describing(words))).status).toBe(200);
    const [kept] = built.db.select().from(directoryVendorPhotos).all();
    expect(kept!.altText).toBe(words);
  });

  it("answers 404 to an organisation with no listing, and makes it no picture", async () => {
    const images = imagesStub();
    const built = setup({ images });
    expect(await answerOf(ask(built, "POST", PHOTOS, PNG))).toEqual({
      status: 404,
      error: "listing_not_found",
    });
    expect(images.calls).toBe(0);
  });

  it("answers 404 to an upload whose listing was deleted and made anew, and keeps nothing", async () => {
    const images = imagesStub(() => {
      built.db.delete(directoryVendors).run();
      addListing(built.db, "dv_anew");
    });
    const built = setup({ images });
    addListing(built.db, LISTING);
    expect(await answerOf(ask(built, "POST", PHOTOS, PNG))).toEqual({
      status: 404,
      error: "listing_not_found",
    });
    expect(built.db.select().from(directoryVendorPhotos).all()).toEqual([]);
    expect([...built.assets._store.keys()]).toEqual([]);
  });

  it.each([
    { reason: "no_binding", options: () => ({ images: undefined }) },
    {
      reason: "transform_failed",
      options: () => ({ images: imagesStub(() => Promise.reject(new Error("no answer"))) }),
    },
    {
      reason: "transform_gave_up",
      options: () => ({
        images: imagesStub(() =>
          Promise.reject(Object.assign(new Error("out of time"), { code: 9529 })),
        ),
      }),
    },
    {
      reason: "not_a_still_webp",
      options: () => ({ images: imagesStub(undefined, webpOf([["ANMF", text("a frame")]])) }),
    },
    {
      reason: "store_failed",
      options: () => ({
        assets: Object.assign(createAssetsStub(), {
          put: () => Promise.reject(new Error("R2 is down")),
        }),
      }),
    },
  ])("answers 503 and logs $reason", async ({ reason, options }) => {
    const built = setup(options());
    addListing(built.db, LISTING);
    const logs = await captureLogs(async () => {
      expect(await answerOf(ask(built, "POST", PHOTOS, PNG))).toEqual({
        status: 503,
        error: "photo_unavailable",
      });
    });
    expect(logs).toContain("vendor photo unavailable");
    expect(logs).toContain(reason);
  });

  it("stores the file as it came, as both sizes, only where no Images binding is asked for", async () => {
    const built = setup({ images: undefined, vendorPhotoRequireTransform: undefined });
    addListing(built.db, LISTING);
    expect((await ask(built, "POST", PHOTOS, PNG)).status).toBe(201);
    const [photo] = built.db.select().from(directoryVendorPhotos).all();
    for (const size of ["full", "card"]) {
      // oxlint-disable-next-line no-await-in-loop
      const picture = await ask(built, "GET", `/api/vendor/photos/${photo!.id}?size=${size}`);
      expect(picture.headers.get("content-type")).toBe("image/png");
      // oxlint-disable-next-line no-await-in-loop
      expect(new Uint8Array(await picture.arrayBuffer())).toEqual(PNG);
    }
  });

  it("answers a removal without waiting for its objects to go, on a Worker", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const { request, held } = await onAWorker("DELETE", `${PHOTOS}/${photo}`);
    const { promise: r2Answers, resolve: answerR2 } = Promise.withResolvers<void>();
    const remove = built.assets.delete.bind(built.assets);
    Object.assign(built.assets, {
      delete: async (keys: string | string[]) => {
        await r2Answers;
        await remove(keys as string);
      },
    });
    expect((await built.app.handle(request)).status).toBe(200);
    expect(built.assets._store.size).toBe(2);
    expect(held).toHaveLength(1);
    answerR2();
    await Promise.all(held);
    expect(built.assets._store.size).toBe(0);
  });

  it("hands a removal to the Worker whole before the photo goes, its objects included", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const { request, held } = await onAWorker("DELETE", `${PHOTOS}/${photo}`);
    const { promise: heldAtWrite, resolve: writes } = Promise.withResolvers<number>();
    beforeStatement(built.db, /^delete from "directory_vendor_photos"/i, () => writes(held.length));
    const answering = built.app.handle(request);
    expect(await heldAtWrite).toBe(1);
    await held[0];
    expect(built.db.select().from(directoryVendorPhotos).all()).toEqual([]);
    expect(built.assets._store.size).toBe(0);
    await answering;
  });

  it.each([
    { photos: 1, change: "stands", meanwhile: () => {} },
    {
      photos: 0,
      change: "is deleted",
      meanwhile: (db: TestDb) => void db.delete(directoryVendors).run(),
    },
  ])(
    "hands an upload to the Worker whole before its first object, and settles it when the listing $change",
    async ({ photos, meanwhile }) => {
      const built = setup();
      addListing(built.db, LISTING);
      const { request, held } = await onAWorker("POST", PHOTOS, PNG);
      const { promise: heldAtFirstObject, resolve: stores } = Promise.withResolvers<number>();
      const put = built.assets.put.bind(built.assets);
      Object.assign(built.assets, {
        put: (...args: Parameters<typeof put>) => {
          stores(held.length);
          meanwhile(built.db);
          return put(...args);
        },
      });
      const answering = built.app.handle(request);
      expect(await heldAtFirstObject).toBe(1);
      await held[0];
      expect(built.db.select().from(directoryVendorPhotos).all()).toHaveLength(photos);
      expect(built.assets._store.size).toBe(2 * photos);
      await answering;
    },
  );

  it("stores a photo's two pictures at the same time", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const put = built.assets.put.bind(built.assets);
    const { promise: bothStoring, resolve: both } = Promise.withResolvers<void>();
    let storing = 0;
    Object.assign(built.assets, {
      put: async (...args: Parameters<typeof put>) => {
        storing += 1;
        if (storing === 2) both();
        await bothStoring;
        return put(...args);
      },
    });
    expect((await ask(built, "POST", PHOTOS, PNG)).status).toBe(201);
    expect(built.assets._store.size).toBe(2);
  });

  it.each([1, 2])(
    "keeps neither picture when number %i cannot be stored, though the other lands after it failed",
    async (refused) => {
      const built = setup();
      addListing(built.db, LISTING);
      const put = built.assets.put.bind(built.assets);
      const { promise: failed, resolve: fails } = Promise.withResolvers<void>();
      const { promise: landing, resolve: land } = Promise.withResolvers<void>();
      let puts = 0;
      Object.assign(built.assets, {
        put: async (...args: Parameters<typeof put>) => {
          puts += 1;
          if (puts === refused) {
            fails();
            throw new Error("R2 is down");
          }
          await landing;
          return put(...args);
        },
      });
      const answering = answerOf(ask(built, "POST", PHOTOS, PNG));
      await failed;
      await new Promise((next) => setImmediate(next));
      land();
      expect(await answering).toEqual({ status: 503, error: "photo_unavailable" });
      expect(puts).toBe(2);
      expect(built.assets._store.size).toBe(0);
      expect(built.db.select().from(directoryVendorPhotos).all()).toEqual([]);
    },
  );

  it("looks up the listing while the file is still arriving", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const { promise: lookedUp, resolve: looksUp } = Promise.withResolvers<void>();
    beforeStatement(built.db, /org_spent/, () => looksUp());
    const { promise: arrives, resolve: finish } = Promise.withResolvers<void>();
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await arrives;
        controller.enqueue(PNG);
        controller.close();
      },
    });
    const { request } = await onAWorker("POST", PHOTOS, slow);
    const answering = built.app.handle(request);
    await lookedUp;
    finish();
    expect((await answering).status).toBe(201);
  });

  it.each([
    ["is empty", new Uint8Array(0), 400, "Missing or invalid fields"],
    ["is over 5 MB", new Uint8Array(5 * 1024 * 1024 + 1), 413, "image_too_large"],
    ["is no picture", text("no picture"), 415, "unsupported_image_type"],
  ])(
    "answers for a file that %s before it answers for the listing",
    async (_what, file, status, error) => {
      const built = setup();
      expect(await answerOf(ask(built, "POST", PHOTOS, file))).toEqual({ status, error });
      built.db.$client.exec("DROP TABLE directory_vendor_photos");
      expect(await answerOf(ask(built, "POST", PHOTOS, file))).toEqual({ status, error });
    },
  );

  it("logs an object that will not go through the redacting logger, on a Worker", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    Object.assign(built.assets, { delete: () => Promise.reject(new Error("R2 is away")) });
    const { request, held } = await onAWorker("DELETE", `${PHOTOS}/${photo}`);
    const { logs, scrubbed } = await captureScrubbed("reason", async () => {
      expect((await built.app.handle(request)).status).toBe(200);
      await Promise.all(held);
    });
    expect(logs).toContain("r2 cleanup chunk failed");
    expect(logs).not.toContain("R2 is away");
    expect(scrubbed).toBe(1);
  });

  it("lets one person make 30 writes a minute where no limiter is given", async () => {
    const built = setup({ vendorPhotoLimiter: undefined });
    addListing(built.db, LISTING);
    const statuses: number[] = [];
    for (let nth = 0; nth < 31; nth += 1) {
      // oxlint-disable-next-line no-await-in-loop
      statuses.push((await ask(built, "DELETE", `${PHOTOS}/dvp_none`)).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 30 }, () => 404), 429]);
  });

  it("gives a local Worker no limiter of its own when the binding is missing", () => {
    expect(vendorPhotoLimiter({}, false)).toEqual({});
  });

  it("names the missing binding in the log of a deployed Worker that refuses for want of it", async () => {
    const limiter = vendorPhotoLimiter({}, true).vendorPhotoLimiter!;
    const logs = await captureLogs(() =>
      expect(limiter.check(ADMIN)).rejects.toThrow("VENDOR_PHOTO_RATE_LIMITER"),
    );
    expect(logs).toContain("VENDOR_PHOTO_RATE_LIMITER binding missing in a deployed tier");
    expect(logs).toContain("refusing the route rather than count per isolate");
  });
});

describe("what a read of a photo's picture answers", () => {
  it("names why there is no picture", async () => {
    const built = setup();
    addListing(built.db, LISTING);
    const photo = addPhoto(built);
    const path = `/api/vendor/photos/${photo}`;
    expect((await ask(built, "GET", path)).headers.get("vary")).toContain("Origin");

    const gone = { status: 404, error: "photo_not_found" };
    expect(await answerOf(ask(built, "GET", "/api/vendor/photos/dvp_none"))).toEqual(gone);
    const logs = await captureLogs(async () => {
      built.assets._store.clear();
      expect(await answerOf(ask(built, "GET", path))).toEqual(gone);

      Object.assign(built.assets, { get: () => Promise.reject(new Error("R2 is down")) });
      expect(await answerOf(ask(built, "GET", path))).toEqual({
        status: 503,
        error: "photo_unavailable",
      });

      built.db.$client.exec("DROP TABLE directory_vendor_photos");
      expect(await answerOf(ask(built, "GET", path))).toEqual({
        status: 500,
        error: "Internal error",
      });
    });
    expect(logs).toContain("vendor photo object missing");
    expect(logs).toContain("vendor photo read failed");
  });
});
