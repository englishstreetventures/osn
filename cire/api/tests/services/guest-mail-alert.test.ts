import { describe, expect, it } from "bun:test";

import { guestMailWaiting } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import type { OpsAlertChannel, OpsMessage } from "../../src/lib/guest-mail-alert";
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
  WEDDING,
} from "../test-helpers/guest-mail";

const HOUR = 3_600_000;
const OPERATOR = "ops@example.test";
const LINE = "guest email is failing";

const refusedAs = (status: number, providerError: string) =>
  new EmailError({
    reason: status === 429 ? "rate_limited" : "dispatch_failed",
    status,
    providerError,
  });
const quotaSpent = refusedAs(429, "daily_quota_exceeded");
const keyRevoked = refusedAs(401, "invalid_api_key");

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

  it("N3 with nowhere to send it, is one error line and nothing else", async () => {
    const db = guestMailDb();
    const logs = await captureLogs(async () => {
      await mailOnce(db, quotaSpent, null);
      await mailOnce(db, quotaSpent, null);
      await hourlyRun(db, null, later(HOUR / 2));
    });
    expect(count(logs, LINE)).toBe(1);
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
