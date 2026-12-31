import { describe, expect, it, setDefaultTimeout } from "bun:test";

import { Effect } from "effect";

import type { Env } from "../../src/index";
import { fromEpochSeconds, now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { hardDeleteAccount } from "../../src/services/account-erasure";
import { aiWorker, cronOnD1, supportWorker } from "../helpers/cron-d1";

setDefaultTimeout(60_000);

const cron = cronOnD1();

describe("a hard delete refused inside its batch, on D1", () => {
  it("queues no profile for the Musubi support Worker, and keeps the account", async () => {
    await cron.account("back", ["back"]);
    await cron.deletion("back", false);
    const now = toEpochSeconds(clockNow());
    const outcome = await cron.run(
      Effect.result(
        hardDeleteAccount(
          { accountId: "acc_back", purgeStartedAt: now, choices: null },
          fromEpochSeconds(now),
          { aiExpected: false, supportExpected: true },
        ),
      ),
    );
    expect(outcome._tag).toBe("Failure");
    expect(await cron.supportQueued()).toEqual([]);
    expect(await cron.count("accounts")).toBe(1);
  });
});

describe("the cron's Musubi support forget, on D1", () => {
  it("asks in the same run for what its hard delete queued and nothing of a live account, and once more an hour or more later", async () => {
    await cron.account("gone", ["gone", "gone2"]);
    await cron.deletion("gone", true);
    await cron.account("live", ["live"]);
    const support = supportWorker();
    await cron.runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toEqual([["usr_gone", "usr_gone2"]]);
    expect(await cron.supportQueued()).toEqual([
      ["usr_gone", true, false],
      ["usr_gone2", true, false],
    ]);
    expect(await cron.count("accounts")).toBe(1);

    await cron.runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toHaveLength(1);

    await cron.d1.prepare("UPDATE support_forgets SET answered_at = answered_at - 3600000").run();
    await cron.runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toHaveLength(2);
    expect(await cron.supportQueued()).toEqual([]);
  });

  it.each([
    ["AI", { ok: false, error: "unavailable" }, { ok: true }],
    ["support", { ok: true }, { ok: false, error: "unavailable" }],
  ])(
    "goes on beside the Musubi AI forget where the %s Worker fails",
    async (_, ofAi, ofSupport) => {
      await cron.account("gone", ["gone"]);
      await cron.deletion("gone", true);
      const [ai, support] = [aiWorker(ofAi), supportWorker(ofSupport)];
      await cron.runCron({ AI: ai.AI, SUPPORT: support.SUPPORT });
      expect(await cron.queued()).toEqual(ofAi.ok ? [] : ["usr_gone", "wal_gone"]);
      expect(await cron.supportQueued()).toEqual([["usr_gone", ofSupport.ok, !ofSupport.ok]]);
    },
  );

  it("goes on beside the Musubi AI forget where the database refuses the AI queue's read, and the reverse", async () => {
    await cron.d1.batch([
      cron.d1.prepare(
        "INSERT INTO ai_forgets (kind, id, queued_at) VALUES ('profile', 'usr_gone', 1)",
      ),
      cron.d1.prepare("INSERT INTO support_forgets (profile_id, queued_at) VALUES ('usr_gone', 1)"),
    ]);
    const [ai, support] = [aiWorker(), supportWorker()];
    const env = { AI: ai.AI, SUPPORT: support.SUPPORT };
    await cron.d1.prepare("ALTER TABLE ai_forgets RENAME TO ai_forgets_away").run();
    await cron.runCron(env);
    expect([ai.calls.length, support.calls.length]).toEqual([0, 1]);

    await cron.d1.prepare("ALTER TABLE ai_forgets_away RENAME TO ai_forgets").run();
    await cron.d1.prepare("ALTER TABLE support_forgets RENAME TO support_forgets_away").run();
    await cron.runCron(env);
    expect([ai.calls.length, support.calls.length]).toEqual([1, 1]);
  });

  it("with the Worker expected and no binding, keeps the rows and logs an error with no id", async () => {
    await cron.account("gone", ["gone"]);
    await cron.deletion("gone", true);
    const lines = cron.capturedConsole();
    await cron.runCron({ SUPPORT_EXPECTED: "true" });
    expect(await cron.supportQueued()).toEqual([["usr_gone", false, false]]);
    const failed = lines.filter((line) => line.includes("Musubi support forget failed"));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/ERROR/);
    expect(lines.join("\n")).not.toContain("usr_gone");
  });

  it("where the Worker is not expected, as on production, queues nothing", async () => {
    await cron.account("gone", ["gone"]);
    await cron.deletion("gone", true);
    await cron.runCron({ AI_EXPECTED: "true" });
    expect(await cron.count("accounts")).toBe(0);
    expect(await cron.supportQueued()).toEqual([]);
  });

  it("sends nothing while the sweep stop stands", async () => {
    const bucket = await cron.bucket();
    await cron.d1
      .prepare("INSERT INTO support_forgets (profile_id, queued_at) VALUES ('usr_earlier', 1)")
      .run();
    await bucket.put("sweep/stop", "restore");
    const support = supportWorker();
    await cron.runCron({
      SUPPORT: support.SUPPORT,
      DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"],
    });
    expect(support.calls).toEqual([]);
    expect(await cron.supportQueued()).toEqual([["usr_earlier", false, false]]);
  });
});
