import { beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import { Effect } from "effect";

import type { Env } from "../../src/index";
import { fromEpochSeconds, now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { hardDeleteAccount } from "../../src/services/account-erasure";
import { walletOf } from "../../src/services/ai-wallets";
import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { aiWorker, cronOnD1 } from "../helpers/cron-d1";

setDefaultTimeout(60_000);

const cron = cronOnD1();

let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

describe("walletOf on D1", () => {
  it("gives two requests at once the same wallet", async () => {
    await cron.account("pair", ["pair"], false);
    const insert = cron.hold(/^insert into "ai_wallets"/);
    const first = cron.run(walletOf("acc_pair"));
    await insert.reached;
    const second = await cron.run(walletOf("acc_pair"));
    insert.release();
    expect(await first).toBe(second);
    expect(await cron.count("ai_wallets")).toBe(1);
  });
});

describe("a deletion refused inside its batch, on D1", () => {
  it("queues the profile that went and not the one the batch kept as the last", async () => {
    await cron.account("two", ["main", "alt"]);
    const profiles = createProfileService(auth, { aiExpected: true, supportExpected: true });
    const batch = cron.hold(/^delete from "connections"/);
    const first = cron.run(Effect.result(profiles.deleteProfile("acc_two", "usr_main")));
    await batch.reached;
    await cron.run(profiles.deleteProfile("acc_two", "usr_alt"));
    batch.release();
    expect((await first)._tag).toBe("Failure");
    expect(await cron.queued()).toEqual(["usr_alt"]);
    expect(await cron.supportQueued()).toEqual([["usr_alt", false, false]]);
  });

  it("queues nothing for a profile that came to own an organisation first", async () => {
    await cron.account("owner", ["stays", "owns"]);
    const profiles = createProfileService(auth, { aiExpected: true, supportExpected: true });
    const batch = cron.hold(/^delete from "connections"/);
    const refused = cron.run(Effect.result(profiles.deleteProfile("acc_owner", "usr_owns")));
    await batch.reached;
    await cron.d1
      .prepare(
        "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_new', 'neworg', 'New', 'usr_owns', 0, 0)",
      )
      .run();
    batch.release();
    expect((await refused)._tag).toBe("Failure");
    expect(await cron.queued()).toEqual([]);
    expect(await cron.supportQueued()).toEqual([]);
  });

  it("queues nothing for an account whose hard delete rolls back", async () => {
    await cron.account("back", ["back"]);
    await cron.deletion("back", false);
    const now = toEpochSeconds(clockNow());
    const outcome = await cron.run(
      Effect.result(
        hardDeleteAccount(
          { accountId: "acc_back", purgeStartedAt: now, choices: null },
          fromEpochSeconds(now),
          { aiExpected: true, supportExpected: true },
        ),
      ),
    );
    expect(outcome._tag).toBe("Failure");
    expect(await cron.queued()).toEqual([]);
    expect(await cron.supportQueued()).toEqual([]);
    expect(await cron.count("ai_wallets")).toBe(1);
  });
});

describe("the cron's Musubi AI forget, on D1", () => {
  it("forgets in the same run what its hard delete queued, and nothing of a live account", async () => {
    await cron.account("gone", ["gone", "gone2"]);
    await cron.deletion("gone", true);
    await cron.account("live", ["live"]);
    const ai = aiWorker();
    await cron.runCron({ AI: ai.AI });
    expect(
      ai.calls.map(({ wallets, profiles }) => ({ wallets, profiles: profiles.toSorted() })),
    ).toEqual([{ wallets: ["wal_gone"], profiles: ["usr_gone", "usr_gone2"] }]);
    expect(await cron.queued()).toEqual([]);
    expect(await cron.count("accounts")).toBe(1);
  });

  it("with the Worker expected and no binding, keeps the rows and logs an error with no id", async () => {
    await cron.account("gone", ["gone"]);
    await cron.deletion("gone", true);
    const lines = cron.capturedConsole();
    await cron.runCron({ AI_EXPECTED: "true" });
    expect(await cron.queued()).toEqual(["usr_gone", "wal_gone"]);
    const failed = lines.filter((line) => line.includes("Musubi AI forget failed"));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/ERROR/);
    expect(lines.join("\n")).not.toMatch(/usr_gone|wal_gone/);
  });

  it("where the Worker is not expected, queues the wallet and no profile", async () => {
    await cron.account("gone", ["gone"]);
    await cron.deletion("gone", true);
    await cron.account("plain", ["plain"], false);
    await cron.deletion("plain", true);
    await cron.runCron({});
    expect(await cron.count("accounts")).toBe(0);
    expect(await cron.queued()).toEqual(["wal_gone"]);
  });

  it("sends nothing while the sweep stop stands, and every row once it is gone", async () => {
    const bucket = await cron.bucket();
    await cron.d1
      .prepare("INSERT INTO ai_forgets (kind, id, queued_at) VALUES ('profile', 'usr_earlier', 1)")
      .run();
    await bucket.put("sweep/stop", "restore");
    const ai = aiWorker();
    const env = { AI: ai.AI, DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"] };
    await cron.runCron(env);
    expect(ai.calls).toEqual([]);
    expect(await cron.queued()).toEqual(["usr_earlier"]);

    await bucket.delete("sweep/stop");
    await cron.runCron(env);
    expect(ai.calls).toEqual([{ wallets: [], profiles: ["usr_earlier"] }]);
    expect(await cron.queued()).toEqual([]);
  });
});
