import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from "bun:test";

import { directoryVendorPhotos, directoryVendors, vendorPhotoTransforms } from "@cire/db";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { createRateLimiter } from "@shared/rate-limit";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, asc, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { runInD1Session } from "../../src/db/d1-session";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { createAssetsStub } from "../../src/services/invite-assets";
import type {
  ImagesBindingLike,
  ImageTransformHandle,
} from "../../src/services/invite-image-transform";
import type { OsnOrgMembershipResolver } from "../../src/services/osn-bridge";
import { buildWorker } from "../../src/worker-app";
import type { Env } from "../../src/worker-app";
import { appRequest, failAfterRunning, failStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { chunksOf, vp8x, WEBP_FLAGS, webpOf } from "../test-helpers/webp";

const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const STRANGER = "usr_stranger";
const OTHER_ADMIN = "usr_other_admin";
const ORG = "org_fern";
const OTHER_ORG = "org_moss";
const LISTING = "dv_fern";
const OTHER_LISTING = "dv_moss";
const FIVE_MB = 5 * 1024 * 1024;

const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");

const text = (value: string) => Uint8Array.from(new TextEncoder().encode(value));

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const TAKEN_AT = "taken at 33.8688 S, 151.2093 E";
const PNG = Uint8Array.of(...PNG_SIGNATURE, ...text(TAKEN_AT));

const PICTURE = text("a lossy picture");
const PROFILE = text("a colour profile");
const TRANSPARENCY = text("transparency");
const { icc, alpha, exif, xmp } = WEBP_FLAGS;
const MADE = webpOf([
  ["VP8X", vp8x(icc | alpha | exif | xmp)],
  ["ICCP", PROFILE],
  ["ALPH", TRANSPARENCY],
  ["VP8 ", PICTURE],
  ["EXIF", text(TAKEN_AT)],
  ["XMP ", text(TAKEN_AT)],
  ["C2PA", text(TAKEN_AT)],
]);

const imagesError = (code: number) => Object.assign(new Error("refused"), { code });

interface MadePicture {
  width: number | undefined;
  format: string;
  anim: boolean | undefined;
}

function imagesStub(
  before: (nth: number) => unknown = () => undefined,
  made: (width: number | undefined) => ArrayBuffer = () => MADE,
): ImagesBindingLike & { calls: MadePicture[] } {
  const calls: MadePicture[] = [];
  return {
    calls,
    input() {
      let width: number | undefined;
      const handle: ImageTransformHandle = {
        transform(options) {
          width = options.width;
          return handle;
        },
        async output(options) {
          calls.push({ width, format: options.format, anim: options.anim });
          await before(calls.length);
          return {
            response: () => new Response(made(width)),
            contentType: () => options.format,
          };
        },
      };
      return handle;
    },
  };
}

function meeting(count: number): () => Promise<void> {
  const met = Promise.withResolvers<void>();
  let arrived = 0;
  return () => {
    arrived += 1;
    if (arrived >= count) met.resolve();
    return met.promise;
  };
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

const roles: Record<string, "admin" | "member"> = {
  [`${ORG} ${ADMIN}`]: "admin",
  [`${ORG} ${MEMBER}`]: "member",
  [`${OTHER_ORG} ${OTHER_ADMIN}`]: "admin",
};

const unlimited = (): RateLimiterBackend =>
  createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

function setup(options: Partial<AppOptions> = {}) {
  const db = createDb(":memory:");
  const assets = createAssetsStub();
  const images = imagesStub();
  const membershipCalls: string[] = [];
  const orgMembership: OsnOrgMembershipResolver = (orgId, profileId) => {
    membershipCalls.push(profileId);
    return Promise.resolve(roles[`${orgId} ${profileId}`] ?? null);
  };
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership,
    assets,
    images,
    vendorPhotoLimiter: unlimited(),
    vendorPhotoRequireTransform: true,
    ...options,
  });
  addListing(db, LISTING, { ownerOrgId: ORG });
  addListing(db, OTHER_LISTING, { ownerOrgId: OTHER_ORG });
  return { db, assets, images, membershipCalls, app };
}

type Setup = ReturnType<typeof setup>;

function addListing(
  db: TestDb,
  id: string,
  row: { ownerOrgId?: string; reviewOrgId?: string; listed?: string },
) {
  db.insert(directoryVendors)
    .values({ id, name: id, listed: "live", createdAt: NOW, updatedAt: NOW, ...row })
    .run();
}

function addPhotos(
  { db, assets }: Pick<Setup, "db" | "assets">,
  count: number,
  listingId = LISTING,
): string[] {
  return Array.from({ length: count }, (_, position) => {
    const id = `dvp_${listingId}_${position}`;
    const imageKey = `assets/${listingId}/photo-full-${position}`;
    const cardImageKey = `assets/${listingId}/photo-card-${position}`;
    db.insert(directoryVendorPhotos)
      .values({
        id,
        directoryVendorId: listingId,
        imageKey,
        cardImageKey,
        altText: `photo ${position}`,
        position,
        createdAt: NOW,
      })
      .run();
    for (const key of [imageKey, cardImageKey]) {
      void assets.put(key, text(key), { httpMetadata: { contentType: "image/webp" } });
    }
    return id;
  });
}

const rowsOf = (db: TestDb, listingId = LISTING) =>
  db
    .select()
    .from(directoryVendorPhotos)
    .where(eq(directoryVendorPhotos.directoryVendorId, listingId))
    .orderBy(asc(directoryVendorPhotos.position), asc(directoryVendorPhotos.id))
    .all();

const everything = ({ db, assets }: Pick<Setup, "db" | "assets">) => ({
  rows: [...rowsOf(db), ...rowsOf(db, OTHER_LISTING)],
  objects: [...assets._store.keys()].toSorted(),
});

const THIS_MONTH = "2026-06";
const LAST_MONTH = "2026-05";

const spend = (db: TestDb, orgId: string, used: number, period = THIS_MONTH) =>
  db.insert(vendorPhotoTransforms).values({ period, orgId, used }).run();

const spentBy = (db: TestDb, orgId: string) =>
  db
    .select()
    .from(vendorPhotoTransforms)
    .where(
      and(eq(vendorPhotoTransforms.period, THIS_MONTH), eq(vendorPhotoTransforms.orgId, orgId)),
    )
    .get()?.used ?? 0;

type Caller = string | { readonly cookie: string } | null;

const DEAD_SESSION: Caller = { cookie: `cire_org_session=${"0".repeat(64)}` };

const credential = async (caller: Caller): Promise<Record<string, string>> => {
  if (caller === null) return {};
  return typeof caller === "string"
    ? { authorization: `Bearer ${await auth.sign(caller)}` }
    : { cookie: caller.cookie };
};

const photosPath = (orgId = ORG) => `/api/vendor/orgs/${orgId}/listing/photos`;

async function send(
  app: Setup["app"],
  method: string,
  path: string,
  caller: Caller,
  body?: BodyInit,
  contentType = "application/json",
): Promise<Response> {
  const headers = { "content-type": contentType, ...(await credential(caller)) };
  return appRequest(app, path, { method, headers, ...(body === undefined ? null : { body }) });
}

const upload = (app: Setup["app"], caller: Caller = ADMIN, orgId = ORG, bytes = PNG) =>
  send(app, "POST", photosPath(orgId), caller, bytes, "image/png");

const writes = (app: Setup["app"], photoId: string, orgId = ORG) =>
  [
    ["adds", (caller: Caller) => upload(app, caller, orgId)],
    [
      "describes",
      (caller: Caller) =>
        send(
          app,
          "PATCH",
          `${photosPath(orgId)}/${photoId}`,
          caller,
          JSON.stringify({ altText: "A table laid for ten" }),
        ),
    ],
    [
      "orders",
      (caller: Caller) =>
        send(app, "PUT", photosPath(orgId), caller, JSON.stringify({ photoIds: [photoId] })),
    ],
    ["removes", (caller: Caller) => send(app, "DELETE", `${photosPath(orgId)}/${photoId}`, caller)],
  ] as const;

async function answerOf(response: Response): Promise<{ status: number; error: unknown }> {
  const body = (await response.json()) as { error?: unknown };
  return { status: response.status, error: body.error };
}

describe("who may change a listing's photos", () => {
  it.each<{ caller: Caller; who: string; status: number; error: string }>([
    { caller: MEMBER, who: "a member who is not an admin", status: 403, error: "forbidden" },
    { caller: STRANGER, who: "someone outside", status: 403, error: "not_org_member" },
    { caller: null, who: "someone signed out", status: 401, error: "unauthorised" },
    {
      caller: DEAD_SESSION,
      who: "a session that is not live",
      status: 401,
      error: "unauthorised",
    },
  ])("refuses $who on every write, and lets an admin", async ({ caller, status, error }) => {
    const built = setup();
    const [photo] = addPhotos(built, 1);
    const before = everything(built);
    for (const [, write] of writes(built.app, photo!)) {
      expect(await answerOf(await write(caller))).toEqual({ status, error });
    }
    expect(everything(built)).toEqual(before);
    expect(built.images.calls).toEqual([]);

    expect((await upload(built.app)).status).toBe(201);
    expect(rowsOf(built.db)).toHaveLength(2);
  });

  it("asks nothing of a person past the limiter, membership included", async () => {
    const built = setup({
      vendorPhotoLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const [photo] = addPhotos(built, 1);
    expect((await upload(built.app)).status).toBe(201);
    const before = everything(built);
    expect(built.membershipCalls).toEqual([ADMIN]);
    for (const [, write] of writes(built.app, photo!)) {
      expect((await write(ADMIN)).status).toBe(429);
    }
    expect(built.membershipCalls).toEqual([ADMIN]);
    expect(everything(built)).toEqual(before);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "answers a signed-out %s before it reads the body",
    async (method) => {
      const built = setup();
      const onePhoto = method === "PATCH" || method === "DELETE" ? "/dvp_1" : "";
      const { body, seen } = countedStream(new Uint8Array(64 * 1024), 192);
      const response = await appRequest(built.app, `${photosPath()}${onePhoto}`, {
        ...streamedInit(body, { "content-type": "application/json" }),
        method,
      });
      expect(await answerOf(response)).toEqual({ status: 401, error: "unauthorised" });
      expect(seen.pulled).toBeLessThanOrEqual(2);
    },
  );
});

describe("adding a photo", () => {
  it.each([
    { kind: "HTML", bytes: text("<!doctype html><title>no picture</title>") },
    { kind: "SVG", bytes: text("<svg xmlns='http://www.w3.org/2000/svg'/>") },
    { kind: "GIF", bytes: text("GIF89a, and then some") },
  ])("refuses $kind sent as image/png, and takes a PNG sent as text", async ({ bytes }) => {
    const built = setup();
    const refused = await answerOf(await upload(built.app, ADMIN, ORG, bytes));
    expect(refused).toEqual({ status: 415, error: "unsupported_image_type" });
    expect(everything(built)).toEqual({ rows: [], objects: [] });
    expect(built.images.calls).toEqual([]);
    const taken = await send(built.app, "POST", photosPath(), ADMIN, PNG, "text/plain");
    expect(taken.status).toBe(201);
  });

  it.each([
    { length: "its true length", declared: String(12 * 1024 * 1024), reads: 2 },
    { length: "a false length", declared: "10", reads: 83 },
    { length: "no length", declared: null, reads: 83 },
  ])("stores nothing over 5 MB that declares $length, and stops reading", async (sent) => {
    const built = setup();
    const chunk = new Uint8Array(64 * 1024);
    chunk.set(PNG);
    const { body, seen } = countedStream(chunk, 192);
    const headers: Record<string, string> = { authorization: `Bearer ${await auth.sign(ADMIN)}` };
    if (sent.declared) headers["content-length"] = sent.declared;
    const response = await appRequest(built.app, photosPath(), streamedInit(body, headers));
    expect(await answerOf(response)).toEqual({ status: 413, error: "image_too_large" });
    expect(seen.pulled).toBeLessThanOrEqual(sent.reads);
    expect(everything(built)).toEqual({ rows: [], objects: [] });
    expect(built.images.calls).toEqual([]);

    const onTheLimit = new Uint8Array(FIVE_MB);
    onTheLimit.set(PNG);
    expect((await upload(built.app, ADMIN, ORG, onTheLimit)).status).toBe(201);
  });

  it("stores the two pictures it makes, still ones, and never the file it was sent", async () => {
    const built = setup();
    const response = await upload(built.app);
    expect(response.status).toBe(201);
    const [row] = rowsOf(built.db);
    expect(await response.json()).toEqual({ photos: [{ id: row!.id, altText: "" }] });
    expect(built.images.calls.toSorted((a, b) => a.width! - b.width!)).toEqual([
      { width: 800, format: "image/webp", anim: false },
      { width: 1600, format: "image/webp", anim: false },
    ]);
    expect(everything(built).objects).toEqual([row!.imageKey, row!.cardImageKey].toSorted());
    for (const { bytes, contentType } of built.assets._store.values()) {
      expect(contentType).toBe("image/webp");
      expect(new TextDecoder("latin1").decode(bytes)).not.toContain(TAKEN_AT);
    }

    const unbound = setup({ images: undefined });
    expect(await answerOf(await upload(unbound.app))).toEqual({
      status: 503,
      error: "photo_unavailable",
    });
    expect(everything(unbound)).toEqual({ rows: [], objects: [] });
  });

  it("serves the wider picture as full and the narrower as card", async () => {
    const madeFor = (width: number | undefined) => webpOf([["VP8 ", text(`${width} wide`)]]);
    const built = setup({ images: imagesStub(undefined, madeFor) });
    expect((await upload(built.app)).status).toBe(201);
    const [row] = rowsOf(built.db);
    const pictureOf = async (size: string) => {
      const served = await send(
        built.app,
        "GET",
        `/api/vendor/photos/${row!.id}?size=${size}`,
        STRANGER,
      );
      return new Uint8Array(await served.arrayBuffer());
    };
    expect(await pictureOf("full")).toEqual(new Uint8Array(madeFor(1600)));
    expect(await pictureOf("card")).toEqual(new Uint8Array(madeFor(800)));
  });

  it("puts a photo last after others were removed", async () => {
    const built = setup();
    const [first, second, third, fourth] = addPhotos(built, 4);
    for (const gone of [first, second]) {
      const removed = await send(built.app, "DELETE", `${photosPath()}/${gone}`, ADMIN);
      expect(removed.status).toBe(200);
    }
    const response = await upload(built.app);
    expect(response.status).toBe(201);
    const { photos } = (await response.json()) as { photos: { id: string }[] };
    expect(photos).toHaveLength(3);
    expect(photos.slice(0, 2).map(({ id }) => id)).toEqual([third!, fourth!]);
    const positions = rowsOf(built.db).map(({ position }) => position);
    expect(new Set(positions).size).toBe(3);
  });

  it.each([9424, 9522, 9529])(
    "logs the binding's code %i when it makes no picture",
    async (code) => {
      const built = setup({
        images: imagesStub(() => {
          throw imagesError(code);
        }),
      });
      const logs = await captureLogs(async () => {
        expect((await upload(built.app)).status).toBe(503);
      });
      expect(logs).toContain("vendor photo unavailable");
      expect(logs).toMatch(new RegExp(`"?code"?: ?${code}\\b`));
    },
  );

  it.each([
    {
      fails: "the first picture, for no fault of the file",
      nth: 1,
      code: 9424,
      status: 503,
      spent: 0,
    },
    {
      fails: "the second picture, for no fault of the file",
      nth: 2,
      code: 9424,
      status: 503,
      spent: 1,
    },
    { fails: "the account's own allowance", nth: 1, code: 9422, status: 429, spent: 0 },
    { fails: "a file that is no picture", nth: 1, code: 9412, status: 415, spent: 1 },
    { fails: "a picture of too many pixels", nth: 1, code: 9413, status: 413, spent: 1 },
  ])("stores nothing and counts $spent when it fails on $fails", async (failure) => {
    const built = setup({
      images: imagesStub((nth) => {
        if (nth === failure.nth) throw imagesError(failure.code);
      }),
    });
    const { status, error } = await answerOf(await upload(built.app));
    expect(status).toBe(failure.status);
    expect(error).toBe(
      {
        503: "photo_unavailable",
        429: "photo_budget_spent",
        415: "unsupported_image_type",
        413: "image_too_large",
      }[failure.status],
    );
    expect(everything(built)).toEqual({ rows: [], objects: [] });
    expect(spentBy(built.db, ORG)).toBe(failure.spent);
  });

  it("deletes what it stored, and keeps the count, when an object cannot be stored", async () => {
    const assets = createAssetsStub();
    const { put } = assets;
    let puts = 0;
    const halfWritten = setup({
      assets: Object.assign(assets, {
        put: (...args: Parameters<typeof put>) => {
          puts += 1;
          return puts === 2 ? Promise.reject(new Error("no room")) : put(...args);
        },
      }),
    });
    expect((await upload(halfWritten.app)).status).toBe(503);
    expect(puts).toBe(2);
    expect(assets._store.size).toBe(0);
    expect(rowsOf(halfWritten.db)).toEqual([]);
    expect(spentBy(halfWritten.db, ORG)).toBe(2);
  });

  it.each([
    { insert: "commits and then answers an error", fail: failAfterRunning, rows: 1 },
    { insert: "fails", fail: failStatements, rows: 0 },
  ])("leaves both objects to the daily clean-up when the row's insert $insert", async (lost) => {
    const built = setup();
    const failing = lost.fail(built.db, (sql) =>
      /^insert into "directory_vendor_photos"/i.test(sql),
    );
    expect((await upload(built.app)).status).toBe(500);
    expect(failing.failed()).toBe(1);
    failing.restore();
    const { rows, objects } = everything(built);
    expect(objects).toHaveLength(2);
    expect(rows).toHaveLength(lost.rows);
    for (const row of rows) {
      expect([row.imageKey, row.cardImageKey].toSorted()).toEqual(objects);
    }
    expect(spentBy(built.db, ORG)).toBe(2);
  });

  it("drops the metadata the binding left in, and keeps the colour profile and transparency", async () => {
    const built = setup();
    expect((await upload(built.app)).status).toBe(201);
    const stored = [...built.assets._store.values()];
    expect(stored).toHaveLength(2);
    for (const { bytes } of stored) {
      expect(chunksOf(bytes)).toEqual({
        chunks: [
          ["VP8X", vp8x(icc | alpha)],
          ["ICCP", PROFILE],
          ["ALPH", TRANSPARENCY],
          ["VP8 ", PICTURE],
        ],
        sizeIsTrue: true,
      });
    }
  });

  it("asks the binding for nothing once the organisation's month is spent, or everyone's is", async () => {
    const spentMonths = [
      { org: 71, others: 0 },
      { org: 0, others: 999 },
    ];
    for (const { org, others } of spentMonths) {
      const built = setup();
      spend(built.db, ORG, org);
      spend(built.db, "org_everyone_else", others);
      expect(await answerOf(await upload(built.app))).toEqual({
        status: 429,
        error: "photo_budget_spent",
      });
      expect(built.images.calls).toEqual([]);
      expect(everything(built)).toEqual({ rows: [], objects: [] });
      expect(spentBy(built.db, ORG)).toBe(org);
    }
  });

  it("lets one of two uploads have the last of a month, the organisation's or everyone's", async () => {
    const own = setup();
    spend(own.db, ORG, 70);
    const both = await Promise.all([upload(own.app), upload(own.app)]);
    expect(both.map((response) => response.status).toSorted()).toEqual([201, 429]);
    expect(own.images.calls).toHaveLength(2);
    expect(spentBy(own.db, ORG)).toBe(72);

    const shared = setup();
    spend(shared.db, "org_everyone_else", 998);
    const two = await Promise.all([upload(shared.app), upload(shared.app, OTHER_ADMIN, OTHER_ORG)]);
    expect(two.map((response) => response.status).toSorted()).toEqual([201, 429]);
    expect(shared.images.calls).toHaveLength(2);
    expect(spentBy(shared.db, ORG) + spentBy(shared.db, OTHER_ORG)).toBe(2);

    for (const { spender, before, after } of [
      { spender: ORG, before: 70, after: 72 },
      { spender: "org_everyone_else", before: 998, after: 1_000 },
    ]) {
      const overtaken = setup();
      spend(overtaken.db, spender, before);
      let charges = 0;
      const watching = failStatements(overtaken.db, (sql) => {
        if (/^insert into "vendor_photo_transforms"/i.test(sql)) {
          charges += 1;
          overtaken.db.update(vendorPhotoTransforms).set({ used: after }).run();
        }
        return false;
      });
      expect(await answerOf(await upload(overtaken.app))).toEqual({
        status: 429,
        error: "photo_budget_spent",
      });
      watching.restore();
      expect(charges).toBe(1);
      expect(overtaken.images.calls).toEqual([]);
      expect(spentBy(overtaken.db, spender)).toBe(after);
    }
  });

  it("counts each organisation, and each month, on its own", async () => {
    const built = setup();
    spend(built.db, ORG, 72);
    spend(built.db, OTHER_ORG, 72, LAST_MONTH);
    expect((await upload(built.app)).status).toBe(429);
    expect((await upload(built.app, OTHER_ADMIN, OTHER_ORG)).status).toBe(201);
    expect(spentBy(built.db, OTHER_ORG)).toBe(2);
  });

  it("keeps no earlier month's count, any organisation's, once a photo is charged", async () => {
    const built = setup();
    spend(built.db, ORG, 4, LAST_MONTH);
    spend(built.db, "org_everyone_else", 6, "2020-01");
    spend(built.db, "org_everyone_else", 8);
    expect((await upload(built.app)).status).toBe(201);
    const kept = built.db.select().from(vendorPhotoTransforms).all();
    expect(kept.toSorted((a, b) => a.used - b.used)).toEqual([
      { period: THIS_MONTH, orgId: ORG, used: 2 },
      { period: THIS_MONTH, orgId: "org_everyone_else", used: 8 },
    ]);
  });

  it.each([
    { code: 9412, file: "are no pictures", status: 415 },
    { code: 9520, file: "have an unsupported format", status: 415 },
    { code: 9523, file: "have an invalid format", status: 415 },
    { code: 9522, file: "pass the processing limit", status: 503 },
    { code: 9529, file: "time out in processing", status: 503 },
  ])("holds files that $file, sent one after another, to the organisation's share", async (bad) => {
    const images = imagesStub(() => {
      throw imagesError(bad.code);
    });
    const built = setup({ images });
    const statuses = new Set<number>();
    for (let sent = 0; sent < 80; sent += 1) {
      statuses.add((await upload(built.app)).status);
    }
    expect([...statuses]).toEqual([bad.status, 429]);
    expect(images.calls.length).toBeLessThanOrEqual(72);
    expect(images.calls.length).toBeGreaterThan(30);
    expect(spentBy(built.db, ORG)).toBeLessThanOrEqual(72);
    expect(spentBy(built.db, ORG)).toBeGreaterThanOrEqual(images.calls.length);
    expect((await upload(built.app, OTHER_ADMIN, OTHER_ORG)).status).toBe(bad.status);
  });

  it("stores twelve photos and no more, and makes no picture for a listing that has them", async () => {
    const bothMade = meeting(2);
    const images = imagesStub((nth) => (nth <= 2 ? bothMade() : undefined));
    const built = setup({ images });
    addPhotos(built, 11);
    const answers = await Promise.all([upload(built.app), upload(built.app)]);
    expect(answers.map((response) => response.status).toSorted()).toEqual([201, 409]);
    const refused = answers.find((response) => response.status === 409)!;
    expect(await refused.json()).toEqual({ error: "photo_limit" });
    const { rows, objects } = everything(built);
    expect(rows).toHaveLength(12);
    expect(rows.at(-1)!.position).toBe(11);
    expect(objects).toEqual(rows.flatMap((row) => [row.imageKey, row.cardImageKey]).toSorted());

    const made = images.calls.length;
    const spent = spentBy(built.db, ORG);
    expect(await answerOf(await upload(built.app))).toEqual({ status: 409, error: "photo_limit" });
    expect(images.calls).toHaveLength(made);
    expect(spentBy(built.db, ORG)).toBe(spent);
  });
});

describe("while a claim of the organisation waits", () => {
  it("refuses every write, and an upload the claim overtook", async () => {
    const built = setup();
    const [photo] = addPhotos(built, 1);
    addListing(built.db, "dv_claimed", { reviewOrgId: ORG, listed: "draft" });
    const before = everything(built);
    for (const [, write] of writes(built.app, photo!)) {
      expect(await answerOf(await write(ADMIN))).toEqual({
        status: 409,
        error: "listing_awaiting_confirmation",
      });
    }
    expect(everything(built)).toEqual(before);
    expect(built.images.calls).toEqual([]);

    const overtaken = setup({
      images: imagesStub((nth) => {
        if (nth === 2) addListing(overtaken.db, "dv_claimed", { reviewOrgId: ORG });
      }),
    });
    expect(await answerOf(await upload(overtaken.app))).toEqual({
      status: 409,
      error: "listing_awaiting_confirmation",
    });
    expect(everything(overtaken)).toEqual({ rows: [], objects: [] });
  });
});

describe("a photo's own listing", () => {
  it("answers another organisation's admin as if the photo were not there", async () => {
    const built = setup();
    const [photo] = addPhotos(built, 1);
    const [theirs] = addPhotos(built, 1, OTHER_LISTING);
    const before = everything(built);
    const [, ...onOnePhoto] = writes(built.app, photo!, OTHER_ORG);
    const answers = [];
    for (const [verb, write] of onOnePhoto) {
      answers.push([verb, await answerOf(await write(OTHER_ADMIN))]);
    }
    expect(answers).toEqual([
      ["describes", { status: 404, error: "photo_not_found" }],
      ["orders", { status: 409, error: "photos_changed" }],
      ["removes", { status: 404, error: "photo_not_found" }],
    ]);
    expect(everything(built)).toEqual(before);

    for (const [, write] of writes(built.app, theirs!, OTHER_ORG).slice(1)) {
      expect((await write(OTHER_ADMIN)).status).toBe(200);
    }
    expect(rowsOf(built.db, OTHER_LISTING)).toEqual([]);
    expect(rowsOf(built.db)).toHaveLength(1);
  });

  it("describes one photo and leaves the others as they were", async () => {
    const built = setup();
    const [first, second, third] = addPhotos(built, 3);
    addPhotos(built, 1, OTHER_LISTING);
    const before = everything(built);
    const altText = "A table laid for ten";
    const described = await send(
      built.app,
      "PATCH",
      `${photosPath()}/${second}`,
      ADMIN,
      JSON.stringify({ altText }),
    );
    expect(described.status).toBe(200);
    expect(await described.json()).toEqual({
      photos: [
        { id: first!, altText: "photo 0" },
        { id: second!, altText },
        { id: third!, altText: "photo 2" },
      ],
    });
    expect(everything(built)).toEqual({
      ...before,
      rows: before.rows.map((row) => (row.id === second ? Object.assign(row, { altText }) : row)),
    });
  });

  it("orders exactly the photos the listing has, or none, and changes no description", async () => {
    const built = setup();
    const [first, second, third] = addPhotos(built, 3) as [string, string, string];
    addPhotos(built, 1, OTHER_LISTING);
    const order = (photoIds: string[]) =>
      send(built.app, "PUT", photosPath(), ADMIN, JSON.stringify({ photoIds }));
    const before = everything(built);
    for (const photoIds of [
      [third, first],
      [third, first, "dvp_gone"],
      [third, first, second, "dvp_gone"],
      [third, first, second, `dvp_${OTHER_LISTING}_0`],
    ]) {
      expect(await answerOf(await order(photoIds))).toEqual({
        status: 409,
        error: "photos_changed",
      });
    }
    for (const photoIds of [[], [third, third, first]]) {
      expect((await order(photoIds)).status).toBe(400);
    }
    expect(everything(built)).toEqual(before);

    const ordered = await order([third, first, second]);
    expect(ordered.status).toBe(200);
    const photos = [
      { id: third, altText: "photo 2" },
      { id: first, altText: "photo 0" },
      { id: second, altText: "photo 1" },
    ];
    expect(await ordered.json()).toEqual({ photos });
    expect(rowsOf(built.db).map(({ id, altText }) => ({ id, altText }))).toEqual(photos);
    expect(rowsOf(built.db, OTHER_LISTING)).toEqual(before.rows.slice(3));
    expect(rowsOf(built.db)).toEqual(
      [2, 0, 1].map((was, position) => Object.assign(before.rows[was]!, { position })),
    );
  });

  it("deletes both objects of a photo it removes, and no other's", async () => {
    const built = setup();
    const [gone, kept] = addPhotos(built, 2);
    const response = await send(built.app, "DELETE", `${photosPath()}/${gone}`, ADMIN);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ photos: [{ id: kept!, altText: "photo 1" }] });
    const { rows, objects } = everything(built);
    expect(rows.map((row) => row.id)).toEqual([kept!]);
    expect(objects).toEqual([rows[0]!.imageKey, rows[0]!.cardImageKey].toSorted());
  });
});

describe("GET /api/vendor/photos/:photoId", () => {
  it("answers a live listing's picture to a signed-in reader alone, for no shared cache", async () => {
    const built = setup();
    const [photo] = addPhotos(built, 1);
    addListing(built.db, "dv_draft", { listed: "draft" });
    const [draft] = addPhotos(built, 1, "dv_draft");
    const get = async (id: string, caller: Caller, tag?: string, query = "") => {
      const headers = new Headers(await credential(caller));
      if (tag) headers.set("if-none-match", tag);
      return appRequest(built.app, `/api/vendor/photos/${id}${query}`, { headers });
    };

    const card = await get(photo!, STRANGER);
    expect(card.status).toBe(200);
    expect(await card.text()).toBe(`assets/${LISTING}/photo-card-0`);
    expect(card.headers.get("content-type")).toBe("image/webp");
    expect(card.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(card.headers.get("x-content-type-options")).toBe("nosniff");
    expect(card.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    const full = await get(photo!, STRANGER, undefined, "?size=full");
    expect(await full.text()).toBe(`assets/${LISTING}/photo-full-0`);

    const tag = card.headers.get("etag")!;
    expect(tag).toBeTruthy();
    expect(full.headers.get("etag")).not.toBe(tag);
    const unchanged = await get(photo!, STRANGER, tag);
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("cache-control")).toBe("private, max-age=3600");

    expect((await get(photo!, null, tag)).status).toBe(401);
    expect((await get(photo!, DEAD_SESSION, tag)).status).toBe(401);
    const live = `cire_org_session=${await seedOrganiserSession(built.db, STRANGER)}`;
    expect((await get(photo!, { cookie: live })).status).toBe(200);
    expect((await get("dvp_none", STRANGER)).status).toBe(404);
    expect((await get(draft!, STRANGER)).status).toBe(404);
    built.db.update(directoryVendors).set({ listed: "draft" }).run();
    expect((await get(photo!, STRANGER, tag)).status).toBe(404);
  });

  it("answers 404 and a warning for a missing object, and 503 and an error when R2 fails", async () => {
    const built = setup();
    const [photo] = addPhotos(built, 1);
    const read = async () => {
      let status = 0;
      let logs = "";
      const spans = await captureSpans(async () => {
        logs = await captureLogs(async () => {
          status = (await send(built.app, "GET", `/api/vendor/photos/${photo}`, STRANGER)).status;
        });
      });
      const serve = spans.filter(({ name }) => name === "cire.vendor_photos.serve");
      expect(serve).toHaveLength(1);
      return { status, logs, failure: serve[0]!.attributes["error.type"] };
    };

    built.assets._store.clear();
    const missing = await read();
    expect(missing.status).toBe(404);
    expect(missing.failure).toBeUndefined();
    expect(missing.logs).toContain("WARN");
    expect(missing.logs).not.toContain("ERROR");

    Object.assign(built.assets, { get: () => Promise.reject(new Error("R2 is down")) });
    const failed = await read();
    expect(failed.status).toBe(503);
    expect(failed.failure).toBe("AssetR2Error");
    expect(failed.logs).toContain("ERROR");
    for (const { logs } of [missing, failed]) {
      expect(logs).not.toContain(LISTING);
      expect(logs).not.toContain(photo!);
    }
  });
});

describe("a deployed Worker", () => {
  async function deployed(env: Partial<Env> = {}) {
    const db = createDb(":memory:");
    const d1 = localD1Binding(db.$client);
    const { app } = await buildWorker(
      {
        OSN_ENV: "production",
        WEB_ORIGIN: "https://app.example.com",
        OSN_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
        OSN_ISSUER_URL: "https://id.example.com",
        OSN_AUDIENCE: "osn-access",
        ...env,
      },
      d1,
    );
    const cookie = `__Host-cire_org_session=${await seedOrganiserSession(db, ADMIN)}`;
    const ask = (method: string, path: string, body?: BodyInit) =>
      runInD1Session(d1, () =>
        appRequest(app, path, {
          method,
          headers: { cookie, origin: "https://app.example.com" },
          ...(body === undefined ? null : { body }),
        }),
      );
    return { db, ask };
  }

  it("refuses the photo writes with 503 and serves the listing beside them, with no photo limiter binding", async () => {
    const { ask } = await deployed();
    for (const [method, path] of [
      ["POST", photosPath()],
      ["PUT", photosPath()],
      ["PATCH", `${photosPath()}/dvp_1`],
      ["DELETE", `${photosPath()}/dvp_1`],
    ] as const) {
      expect(await answerOf(await ask(method, path))).toEqual({
        status: 503,
        error: "rate_limiter_unavailable",
      });
    }
    const listing = await ask("GET", `/api/vendor/orgs/${ORG}/listing`);
    expect(await answerOf(listing)).toEqual({ status: 403, error: "not_org_member" });
  });

  it("counts a photo write on its limiter binding, and stores no photo with no Images binding", async () => {
    const osnApi = "https://osn.example.test";
    const answerFetch = async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith(`${osnApi}/organisations/internal/membership`)
        ? Response.json({ role: "admin" })
        : Response.json({}, { status: 404 });
    };
    const fetching = spyOn(globalThis, "fetch").mockImplementation(answerFetch as typeof fetch);
    try {
      const assets = createAssetsStub();
      const counted: string[] = [];
      let success = true;
      const { db, ask } = await deployed({
        ASSETS: assets as unknown as R2Bucket,
        VENDOR_PHOTO_RATE_LIMITER: {
          limit: ({ key }) => {
            counted.push(key);
            return Promise.resolve({ success });
          },
        },
        OSN_API_URL: osnApi,
        CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk((await generateArcKeyPair()).privateKey),
        CIRE_API_ARC_KEY_ID: "kid_test",
      });
      addListing(db, LISTING, { ownerOrgId: ORG });
      expect(await answerOf(await ask("POST", photosPath(), PNG))).toEqual({
        status: 503,
        error: "photo_unavailable",
      });
      expect(everything({ db, assets })).toEqual({ rows: [], objects: [] });
      expect(counted).toHaveLength(1);

      success = false;
      expect((await ask("POST", photosPath(), PNG)).status).toBe(429);
      expect(counted).toHaveLength(2);
    } finally {
      fetching.mockRestore();
    }
  });
});
