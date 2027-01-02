import { describe, expect, it } from "bun:test";

import { guestMailWaiting, ownerNoticeBudget } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { like } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import {
  alertGuestMailFailing,
  type OpsAlertChannel,
  opsAlertChannel,
  type OpsMessage,
} from "../../src/lib/guest-mail-alert";
import { CIRE_METRICS } from "../../src/metrics";
import {
  createSavedAddressMail,
  type SavedAddressMailOptions,
} from "../../src/services/saved-address-mail";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeKeyedEmail, type KeyedAnswer } from "../test-helpers/fake-keyed-email";
import {
  counterKeys,
  guestMailDb,
  household,
  later,
  LINKS,
  NOW,
  seat,
  spend,
  TODAY,
  unsubscribed,
  WEDDING,
} from "../test-helpers/guest-mail";
import { counterValue } from "../test-helpers/metrics-harness";

const HOUR = 3_600_000;
const OPERATOR = "ops@example.test";
const LINE = "guest email is failing";
const UNDELIVERED = "alert about guest email was not delivered";

const refusedAs = (status: number, providerError: string) =>
  new EmailError({
    reason: status === 429 ? "rate_limited" : "dispatch_failed",
    status,
    providerError,
  });
const quotaSpent = refusedAs(429, "daily_quota_exceeded");
const keyRevoked = refusedAs(401, "invalid_api_key");
const went: KeyedAnswer = { accepted: 1, refused: 0, refusedIndexes: [] };

function operator(
  answer: () => Promise<{ messageId: string }> = () => Promise.resolve({ messageId: "sent" }),
) {
  const got: OpsMessage[] = [];
  const channel: OpsAlertChannel = {
    to: OPERATOR,
    from: "hello@cireweddings.com",
    env: "dev",
    binding: {
      send: (message) => {
        got.push(message);
        return answer();
      },
    },
  };
  return { got, channel };
}

let sequence = 0;

async function mailOnce(
  db: TestDb,
  answer: KeyedAnswer,
  alert: OpsAlertChannel | null,
  at = NOW,
  over: Partial<SavedAddressMailOptions> = {},
) {
  sequence += 1;
  const guestId = await seat(db, household(db), `guest${sequence}@example.test`, { givenAt: at });
  const row = {
    guestId,
    kind: "address_saved" as const,
    savedAt: at,
    sendId: crypto.randomUUID(),
    attempts: 0,
    nextAt: at.add({ hours: 1 }),
    createdAt: at,
    unsureSince: at,
  };
  db.insert(guestMailWaiting).values(row).run();
  const mail = createSavedAddressMail({
    emailLayer: fakeKeyedEmail(() => answer).layer,
    links: LINKS,
    webOrigin: "https://invite.example.test",
    restoreStop: { bucket: undefined, deployed: false },
    alert,
    timeout: "30 millis",
    ...over,
  });
  await Effect.runPromise(
    mail
      .send({ guestId, weddingId: WEDDING, savedAt: at, sendId: row.sendId }, at)
      .pipe(Effect.provideService(DbService, db)),
  );
  return guestId;
}

const hourlyRun = (db: TestDb, alert: OpsAlertChannel | null, at: Temporal.Instant) =>
  Effect.runPromise(
    createSavedAddressMail({
      emailLayer: fakeKeyedEmail(() => quotaSpent).layer,
      links: LINKS,
      webOrigin: "https://invite.example.test",
      restoreStop: { bucket: undefined, deployed: false },
      alert,
      timeout: "30 millis",
    })
      .drain(at)
      .pipe(Effect.provideService(DbService, db)),
  );

const count = (text: string, part: string) => text.split(part).length - 1;

describe("the operator's alert that guest email is failing", () => {
  it("N1 comes once a UTC day for one reason, by email and one error line, and again for another reason or day", async () => {
    const db = guestMailDb();
    const { got, channel } = operator();
    const logs = await captureLogs(async () => {
      for (let n = 0; n < 4; n += 1) await mailOnce(db, quotaSpent, channel);
    });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ to: OPERATOR, from: "hello@cireweddings.com" });
    expect(got[0]!.text).toMatch(/daily/i);
    expect(count(logs, LINE)).toBe(1);
    expect(logs).toContain("ERROR");
    expect(logs).toContain("daily_quota");

    await mailOnce(db, keyRevoked, channel);
    expect(got).toHaveLength(2);
    expect(got[1]!.text).not.toBe(got[0]!.text);
    await mailOnce(db, "hang", channel);
    await mailOnce(db, refusedAs(429, "monthly_quota_exceeded"), channel);
    expect(new Set(got.map((message) => message.text)).size).toBe(4);
    await mailOnce(db, quotaSpent, channel, Temporal.Instant.from("2026-12-16T09:00:00Z"));
    expect(got).toHaveLength(5);
  });

  it("N2 that Cloudflare refuses is tried again by the hourly run alone, once a run, until it is taken", async () => {
    const db = guestMailDb();
    let refuse = true;
    const { got, channel } = operator(() =>
      refuse
        ? Promise.reject(
            Object.assign(new Error(`not verified: ${OPERATOR}`), {
              code: "E_SENDER_NOT_VERIFIED",
            }),
          )
        : Promise.resolve({ messageId: "sent" }),
    );
    const logs = await captureLogs(async () => {
      await mailOnce(db, quotaSpent, channel);
      await mailOnce(db, quotaSpent, channel);
      expect(got).toHaveLength(1);
      await hourlyRun(db, channel, later(HOUR / 2));
      expect(got).toHaveLength(2);
      refuse = false;
      await hourlyRun(db, channel, later(HOUR / 2));
      await hourlyRun(db, channel, later(HOUR / 2));
    });
    expect(got).toHaveLength(3);
    expect(count(logs, LINE)).toBe(1);
    expect(logs).toContain("E_SENDER_NOT_VERIFIED");
    expect(logs).not.toContain(OPERATOR);
  });

  it("N9 one not delivered outlasts the day's counts, and goes with the next hourly run", async () => {
    const db = guestMailDb();
    let refuse = true;
    const { got, channel } = operator(() =>
      refuse ? Promise.reject(new Error("refused")) : Promise.resolve({ messageId: "sent" }),
    );
    await mailOnce(db, quotaSpent, channel);
    db.delete(guestMailWaiting).run();
    refuse = false;
    const nextDay = Temporal.Instant.from("2026-12-16T00:05:00Z");
    await mailOnce(db, went, channel, nextDay);
    expect(got).toHaveLength(1);
    await hourlyRun(db, channel, nextDay.add({ minutes: 25 }));
    await hourlyRun(db, channel, nextDay.add({ minutes: 85 }));
    expect(got).toHaveLength(2);
    expect(got[1]!.text).toBe(got[0]!.text);
  });

  it("N9b one not delivered in 3 days goes with the counts of its day, and a delivered one on the next", async () => {
    const db = guestMailDb();
    const refusing = operator(() => Promise.reject(new Error("refused")));
    const days = () =>
      db
        .select({ day: ownerNoticeBudget.day, sent: ownerNoticeBudget.sent })
        .from(ownerNoticeBudget)
        .where(like(ownerNoticeBudget.key, "guest-mail-alert:%"))
        .all();
    await mailOnce(db, quotaSpent, refusing.channel);
    await mailOnce(db, keyRevoked, operator().channel);
    expect(days()).toHaveLength(2);
    await mailOnce(db, went, null, NOW.add({ hours: 72 }));
    expect(days()).toEqual([{ day: TODAY, sent: 0 }]);
    await mailOnce(db, went, null, NOW.add({ hours: 96 }));
    expect(days()).toEqual([]);
  });

  it("N9c one not delivered is tried for 3 days and no longer, where nothing counts an email after it", async () => {
    const db = guestMailDb();
    await mailOnce(db, quotaSpent, operator(() => Promise.reject(new Error("refused"))).channel);
    db.delete(guestMailWaiting).run();
    const refusing = operator(() => Promise.reject(new Error("refused")));
    await hourlyRun(db, refusing.channel, NOW.add({ hours: 72 }));
    expect(refusing.got).toHaveLength(1);
    const { got, channel } = operator();
    await hourlyRun(db, channel, NOW.add({ hours: 96 }));
    expect(got).toEqual([]);
  });

  it("N10 goes once from two hourly runs at the same time", async () => {
    const db = guestMailDb();
    await mailOnce(db, quotaSpent, operator(() => Promise.reject(new Error("refused"))).channel);
    const { got, channel } = operator(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { messageId: "sent" };
    });
    await Promise.all([
      hourlyRun(db, channel, later(HOUR / 2)),
      hourlyRun(db, channel, later(HOUR / 2 + 1000)),
    ]);
    expect(got).toHaveLength(1);
  });

  it("N10b goes again 5 minutes after a Worker was cut off while it sent it, and no sooner", async () => {
    const db = guestMailDb();
    const cut = operator(() => new Promise(() => {}));
    const control = new AbortController();
    const running = Effect.runPromiseExit(
      alertGuestMailFailing(cut.channel, "daily_quota", NOW, "1 hour").pipe(
        Effect.provideService(DbService, db),
      ),
      { signal: control.signal },
    );
    while (cut.got.length === 0) await new Promise((resolve) => setImmediate(resolve));
    control.abort();
    await running;
    const { got, channel } = operator();
    await hourlyRun(db, channel, NOW.add({ seconds: 299 }));
    expect(got).toEqual([]);
    await hourlyRun(db, channel, NOW.add({ seconds: 300 }));
    expect(got).toHaveLength(1);
  });

  it("N3 with nowhere to send it, is one error line and nothing else", async () => {
    const db = guestMailDb();
    const logs = await captureLogs(async () => {
      await mailOnce(db, quotaSpent, null);
      await mailOnce(db, quotaSpent, null);
      await hourlyRun(db, null, later(HOUR / 2));
    });
    expect(count(logs, LINE)).toBe(1);
    expect(logs).not.toContain(UNDELIVERED);
    expect(logs).not.toContain("defect");
  });

  it.each<[string, () => OpsAlertChannel | null]>([
    ["sent", () => operator().channel],
    ["failed", () => operator(() => Promise.reject(new Error("refused"))).channel],
    ["no_channel", () => null],
  ])("N8 counts an alert as %s", async (outcome, channel) => {
    const counted = () => counterValue(CIRE_METRICS.guestMailAlerts, { outcome });
    const before = await counted();
    await mailOnce(guestMailDb(), quotaSpent, channel());
    expect((await counted()) - before).toBe(1);
  });

  it("N4 names no guest, address or wedding, in the email or the logs", async () => {
    const db = guestMailDb();
    const { got, channel } = operator();
    let guestId = "";
    const logs = await captureLogs(async () => {
      guestId = await mailOnce(db, quotaSpent, channel);
    });
    const said = JSON.stringify(got) + logs;
    for (const secret of [guestId, `guest${sequence}@`, WEDDING, "ama-jonah", "Ama", "Jonah"]) {
      expect(said).not.toContain(secret);
    }
  });

  it.each<[string, KeyedAnswer]>([
    ["Resend's per-second limit", refusedAs(429, "rate_limit_exceeded")],
    ["one refused address", { accepted: 0, refused: 1, refusedIndexes: [0] }],
    ["a repeat Resend had already sent", refusedAs(409, "invalid_idempotent_request")],
    ["an email that went", { accepted: 1, refused: 0, refusedIndexes: [] }],
  ])("N5 does not come for %s", async (_, answer) => {
    const db = guestMailDb();
    const { got, channel } = operator();
    const logs = await captureLogs(() => mailOnce(db, answer, channel));
    expect(got).toEqual([]);
    expect(logs).not.toContain(LINE);
  });

  it("N1b comes for an email that could not be built, which is dropped", async () => {
    const db = guestMailDb();
    const { got, channel } = operator();
    const keys = await LINKS.keys();
    const links = { ...LINKS, keys: () => Promise.resolve({ ...keys, mailbox: keys.confirm }) };
    const logs = await captureLogs(() => mailOnce(db, went, channel, NOW, { links }));
    expect(got).toHaveLength(1);
    expect(logs).toContain('"reason":"refused"');
    expect(db.select().from(guestMailWaiting).all()).toEqual([]);
  });

  it("N1c comes for a request to confirm that nobody answered", async () => {
    const db = guestMailDb();
    const { got, channel } = operator();
    await unsubscribed(db, `guest${sequence + 1}@example.test`);
    const logs = await captureLogs(() => mailOnce(db, "hang", channel));
    expect(got).toHaveLength(1);
    expect(logs).toContain('"reason":"no_answer"');
    expect(db.select().from(guestMailWaiting).all()).toEqual([]);
  });

  it("N5b does not come for a limit or a restore's stop", async () => {
    const db = guestMailDb();
    const { got, channel } = operator();
    spend(db, (await counterKeys("x@example.test")).wedding, 1000);
    await mailOnce(db, quotaSpent, channel);
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    await mailOnce(db, quotaSpent, channel, NOW, { restoreStop: { bucket, deployed: true } });
    expect(got).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["is not an error code", { code: `not verified: ${OPERATOR}` }],
    ["runs on past a code", { code: `E_X ${OPERATOR}` }],
    ["ends in a code", { code: `${OPERATOR} E_X` }],
    ["is not text", { code: 7 }],
    ["is missing", new Error(OPERATOR)],
    ["has no object to be on", null],
  ])("N2b logs an answer whose code %s as unknown, and none of it", async (_, thrown) => {
    const db = guestMailDb();
    const { channel } = operator(() => Promise.reject(thrown));
    const logs = await captureLogs(() => mailOnce(db, quotaSpent, channel));
    const line = logs.split("\n").find((text) => text.includes(UNDELIVERED));
    expect(line).toContain("unknown");
    expect(logs).not.toContain(OPERATOR);
  });

  it("N2c logs an answer that never came as a timeout", async () => {
    const db = guestMailDb();
    const { channel } = operator(() => new Promise(() => {}));
    const logs = await captureLogs(() =>
      mailOnce(db, quotaSpent, channel, NOW, { alertTimeout: "30 millis" }),
    );
    expect(logs.split("\n").find((text) => text.includes(UNDELIVERED))).toContain("timeout");
  });

  const binding = { send: () => Promise.resolve({ messageId: "sent" }) };
  const complete = {
    OPS_EMAIL: binding,
    CIRE_OPS_EMAIL: ` ${OPERATOR} `,
    CIRE_OPS_EMAIL_FROM: " hello@cireweddings.com ",
  };
  it.each([
    ["dev", "dev"],
    ["staging", "dev"],
    ["production", "production"],
  ] as const)("N7 goes from the %s tier once all of it is set, marked %s", (tier, env) => {
    expect(opsAlertChannel({ ...complete, tier })).toEqual({
      binding,
      to: OPERATOR,
      from: "hello@cireweddings.com",
      env,
    });
  });

  it.each([
    ["the binding", { OPS_EMAIL: undefined }],
    ["the operator's address", { CIRE_OPS_EMAIL: undefined }],
    ["the operator's address, blank", { CIRE_OPS_EMAIL: "  " }],
    ["the sender", { CIRE_OPS_EMAIL_FROM: undefined }],
    ["the sender, blank", { CIRE_OPS_EMAIL_FROM: "  " }],
    ["a deployed tier", { tier: "local" as const }],
  ])("N7b goes nowhere without %s", (_, missing) => {
    expect(opsAlertChannel({ ...complete, tier: "production", ...missing })).toBeNull();
  });

  it.each<[string, () => Promise<{ messageId: string }>]>([
    ["never answers", () => new Promise(() => {})],
    [
      "throws",
      () => {
        throw new Error("broken");
      },
    ],
  ])("N6 that %s leaves the email waiting as it was", async (_, answer) => {
    const db = guestMailDb();
    const { got, channel } = operator(answer);
    await mailOnce(db, quotaSpent, channel, NOW, { alertTimeout: "30 millis" });
    expect(got).toHaveLength(1);
    const [row, ...others] = db.select().from(guestMailWaiting).all();
    expect(row?.nextAt).toEqual(Temporal.Instant.from("2026-12-16T00:00:00Z"));
    expect(row?.unsureSince).toBeNull();
    expect(others).toEqual([]);
  });
});
