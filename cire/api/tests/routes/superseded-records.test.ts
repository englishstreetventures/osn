import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailSuppressions,
  families,
  guestAccountLinks,
  guests,
  weddingHosts,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT } from "@cire/guest-email";
import { r2DeletionRecordStore, type R2BucketLike } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
} from "@shared/db-utils/deletion-replay";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { deriveGuestLinkKeys, sealGuestLink } from "../../src/lib/guest-comms-links";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { failStatements, TEST_CF_IP } from "../test-helpers";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const W = BOOTSTRAP_WEDDING_ID;
const ORIGIN = "http://localhost:4321";
const SECRET = "s".repeat(32);
const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_again_editor";
const PROFILE = "usr_again_guest";
const ACCOUNT = "acc_again";
const FAMILY_CODE = "TESTTWO-OAK-BB22";
const ADDRESS = "bo.sampleton@example.test";
const REQUEST = "req_0123456789abcdef";
const CODE = "code_0123456789abcdefghij";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
afterEach(() => {
  setSystemTime();
});

const unlimited = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

function build(over: Partial<R2BucketLike> = {}) {
  const raw = memoryDeletionRecordBucket();
  const db = createDb(":memory:");
  seedDb(db);
  db.insert(weddingHosts)
    .values({
      id: "whost_again",
      weddingId: W,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: Temporal.Now.instant(),
    })
    .run();
  const app = createApp(db, {
    osnTestKey: auth.key,
    guestLinkSecret: SECRET,
    claimLimiter: unlimited(),
    claimSessionLimiter: unlimited(),
    accountLinkLimiter: unlimited(),
    resolveOsnAccountId: async () => ({ ok: true, accountId: ACCOUNT }),
    flags: createStaticFlags({ "cire.account-linking": true }),
    accountRemovalBridge: {
      begin: async () => ({ ok: true, requestId: REQUEST }),
      verify: async () => ({ ok: true, accountId: ACCOUNT, profileIds: [PROFILE] }),
      resolveAccount: async () => ({ ok: true, accountId: ACCOUNT }),
    },
    deletionRecords: r2DeletionRecordStore({
      put: raw.put,
      delete: raw.delete,
      ...over,
    }),
  });
  const guest = db
    .select({ id: guests.id, familyId: guests.familyId })
    .from(guests)
    .innerJoin(families, eq(guests.familyId, families.id))
    .where(and(eq(families.publicId, FAMILY_CODE), eq(guests.firstName, "Bo")))
    .get()!;
  return { raw, db, app, guest };
}
type Harness = ReturnType<typeof build>;

const keysIn = async (bucket: DeletionRecordBucket): Promise<string[]> =>
  (await bucket.list({ prefix: "records/" })).objects.map(({ key }) => key);

const send = async (
  { app }: Harness,
  method: string,
  path: string,
  opts: { cookie?: string; as?: string; body?: unknown } = {},
) => {
  const headers: Record<string, string> = { "cf-connecting-ip": TEST_CF_IP, origin: ORIGIN };
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  if (opts.as !== undefined) headers.authorization = `Bearer ${await auth.sign(opts.as)}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`http://localhost${path}`, {
    method,
    headers,
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  return { request, answer: () => Promise.resolve(app.fetch(request)) };
};

const ok = async (sent: ReturnType<typeof send>): Promise<Response> => {
  const res = await (await sent).answer();
  expect(res.status).toBe(200);
  return res;
};

async function asBo(h: Harness): Promise<string> {
  const claimed = await ok(send(h, "POST", "/api/claim", { body: { publicId: FAMILY_CODE } }));
  const cookie = `cire_session=${parseSessionToken(claimed.headers.get("set-cookie"), false)}`;
  await ok(send(h, "POST", "/api/claim/member", { cookie, body: { guestId: h.guest.id } }));
  return cookie;
}

const EMAIL = "/api/claim/member/email";
const saveAddress = (h: Harness, cookie: string) =>
  ok(
    send(h, "PUT", EMAIL, {
      cookie,
      body: {
        memberGuestId: h.guest.id,
        email: ADDRESS,
        consentVersion: GUEST_EMAIL_CONSENT.version,
      },
    }),
  );
const removeAddress = (h: Harness, cookie: string) =>
  send(h, "DELETE", EMAIL, { cookie, body: { memberGuestId: h.guest.id } });
const link = (h: Harness) =>
  insertGuestAccountLink(h.db, {
    guestId: h.guest.id,
    osnAccountId: ACCOUNT,
    osnProfileId: PROFILE,
  });
const digest = (h: Harness, enabled: boolean) =>
  ok(
    send(h, "PUT", `/api/organiser/weddings/${W}/rsvp-changes/digest`, {
      as: EDITOR,
      body: { enabled },
    }),
  );

const ACTIONS: ReadonlyArray<
  readonly [string, string, (h: Harness) => Promise<() => Promise<unknown>>]
> = [
  [
    "a guest removes their address",
    "guest_email_removed",
    async (h) => {
      const cookie = await asBo(h);
      return async () => {
        await saveAddress(h, cookie);
        await ok(removeAddress(h, cookie));
      };
    },
  ],
  [
    "a guest unsubscribes",
    "guest_unsubscribed",
    async (h) => {
      const emailHash = await hashGuestEmail(W, ADDRESS);
      const t = await sealGuestLink((await deriveGuestLinkKeys(SECRET)).unsubscribe, {
        weddingId: W,
        guestId: h.guest.id,
        emailHash,
        osnAccountId: null,
        sentAt: Temporal.Now.instant(),
      });
      return async () => {
        h.db.delete(emailSuppressions).run();
        h.db
          .update(guests)
          .set({ email: ADDRESS, emailHash, emailSource: "guest" })
          .where(eq(guests.id, h.guest.id))
          .run();
        await ok(send(h, "POST", `/api/guest-comms/unsubscribe?t=${encodeURIComponent(t)}`));
      };
    },
  ],
  [
    "a guest unlinks their account",
    "guest_unlinked",
    async (h) => {
      const cookie = `${await asBo(h)}; cire_org_session=${await seedOrganiserSession(h.db, PROFILE)}`;
      return async () => {
        link(h);
        await ok(send(h, "DELETE", `/api/account/link/${h.guest.id}`, { cookie }));
      };
    },
  ],
  [
    "a guest removes every link of their account",
    "guest_links_removed",
    async (h) => {
      const session = `cire_org_session=${await seedOrganiserSession(h.db, PROFILE)}`;
      const begun = await ok(
        send(h, "POST", "/api/organiser/account/removal/confirmation", { cookie: session }),
      );
      const cookie = `${session}; ${begun.headers.get("set-cookie")!.split(";")[0]!}`;
      return async () => {
        link(h);
        await ok(
          send(h, "DELETE", "/api/organiser/account/guest-links", { cookie, body: { code: CODE } }),
        );
        expect(h.db.select().from(guestAccountLinks).all()).toEqual([]);
      };
    },
  ],
  [
    "a host stops the daily summary",
    "rsvp_digest_stopped",
    async (h) => async () => {
      await digest(h, true);
      await digest(h, false);
    },
  ],
  [
    "an owner gives a household a new code",
    "household_code_replaced",
    async (h) => async () => {
      const path = `/api/organiser/weddings/${W}/families/${h.guest.familyId}/regenerate-code`;
      await ok(send(h, "POST", path, { as: OWNER }));
    },
  ],
  [
    "an owner re-mints every code",
    "household_codes_reminted",
    async (h) => async () => {
      const path = `/api/organiser/weddings/${W}/remint`;
      await ok(send(h, "POST", path, { as: OWNER, body: { codeStyle: "simple" } }));
    },
  ],
];

describe("the record of something a person does again", () => {
  it.each(ACTIONS)("P6: %s: only the newest is kept", async (_name, kind, prepare) => {
    const h = build();
    const round = await prepare(h);
    await round();
    const [first, ...others] = await keysIn(h.raw);
    expect(others).toEqual([]);
    expect(first).toContain(`-${kind}-`);
    setSystemTime(Temporal.Now.instant().epochMilliseconds + 2_000);
    await round();
    const left = await keysIn(h.raw);
    expect(left).toHaveLength(1);
    expect(left[0]).toContain(`-${kind}-`);
    expect(left[0]! > first!).toBe(true);
  });

  it("P2: an address removal whose write failed leaves the one before it, until one is done", async () => {
    const h = build();
    const cookie = await asBo(h);
    await saveAddress(h, cookie);
    await ok(removeAddress(h, cookie));
    const [first] = await keysIn(h.raw);

    setSystemTime(Temporal.Now.instant().epochMilliseconds + 2_000);
    await saveAddress(h, cookie);
    const failing = failStatements(h.db, (sql) => /^update "guests"/i.test(sql));
    expect((await (await removeAddress(h, cookie)).answer()).status).toBe(500);
    failing.restore();
    const both = await keysIn(h.raw);
    expect(both).toHaveLength(2);
    expect(both[0]).toBe(first!);

    setSystemTime(Temporal.Now.instant().epochMilliseconds + 2_000);
    await ok(removeAddress(h, cookie));
    const left = await keysIn(h.raw);
    expect(left).toHaveLength(1);
    expect(both).not.toContain(left[0]);
  });

  it("P7: on a Worker, an address removal is kept running from before its record lands to after the older one goes", async () => {
    const put: { held: boolean; land?: () => void } = { held: false };
    let sent: () => void = () => undefined;
    const putSent = new Promise<void>((resolve) => {
      sent = resolve;
    });
    const raw = memoryDeletionRecordBucket();
    const h = build({
      put: async (key, value) => {
        if (put.held) {
          await new Promise<void>((resolve) => {
            put.land = resolve;
            sent();
          });
        }
        return raw.put(key, value);
      },
      delete: raw.delete,
    });
    const cookie = await asBo(h);
    await saveAddress(h, cookie);
    await ok(removeAddress(h, cookie));
    const [first] = await keysIn(raw);
    setSystemTime(Temporal.Now.instant().epochMilliseconds + 2_000);
    await saveAddress(h, cookie);

    put.held = true;
    const { request, answer } = await removeAddress(h, cookie);
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });
    const answered = answer();
    await putSent;
    expect({ sent: put.land !== undefined, kept: kept.length }).toEqual({ sent: true, kept: 1 });
    put.land!();
    await Promise.all(kept);
    const left = await keysIn(raw);
    expect(left).toHaveLength(1);
    expect(left[0]).not.toBe(first!);
    expect((await answered).status).toBe(200);
  });

  it("P7: on a Worker, an address removal answers before the older record's delete does", async () => {
    let land: () => void = () => undefined;
    const landed = new Promise<void>((resolve) => {
      land = resolve;
    });
    const raw = memoryDeletionRecordBucket();
    const h = build({
      put: raw.put,
      delete: async (key) => {
        await landed;
        await raw.delete(key);
      },
    });
    const cookie = await asBo(h);
    await saveAddress(h, cookie);
    await ok(removeAddress(h, cookie));
    setSystemTime(Temporal.Now.instant().epochMilliseconds + 2_000);
    await saveAddress(h, cookie);

    const { request, answer } = await removeAddress(h, cookie);
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });
    expect((await answer()).status).toBe(200);
    expect(await keysIn(raw)).toHaveLength(2);
    land();
    await Promise.all(kept);
    expect(await keysIn(raw)).toHaveLength(1);
  });
});
