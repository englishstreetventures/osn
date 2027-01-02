import { describe, expect, it, setDefaultTimeout } from "bun:test";

import type { Env } from "../../src/index";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { aiWorker, cronOnD1, supportWorker } from "../helpers/cron-d1";

setDefaultTimeout(60_000);

const DAY = 86_400;
const D1_QUERIES_A_RUN = 50;

const cron = cronOnD1();

describe("the whole cron, on D1", () => {
  it.each([
    ["makes 48, which leaves the 2 that replacing a key takes", false, D1_QUERIES_A_RUN - 2],
    ["that finds the key it wrote gone, and writes another, makes all 50", true, D1_QUERIES_A_RUN],
  ])(
    "of the 50 queries Workers Free allows, a run with every sweep at dev's caps %s",
    async (_, keyGone, expected) => {
      const nowSec = toEpochSeconds(clockNow());
      await cron.account("ok", ["ok"]);
      await cron.deletion("ok", true, 2 * DAY);
      for (const bad of ["bad1", "bad2", "bad3"]) {
        // oxlint-disable-next-line no-await-in-loop -- one database
        await cron.account(bad, [bad]);
        // oxlint-disable-next-line no-await-in-loop -- one database
        await cron.deletion(bad, true);
      }
      for (const waiting of ["wait1", "wait2", "wait3", "wait4", "wait5"]) {
        // oxlint-disable-next-line no-await-in-loop -- one database
        await cron.account(waiting, [waiting]);
        // oxlint-disable-next-line no-await-in-loop -- one database
        await cron.deletion(waiting, false);
      }
      await cron.account("host", ["host", "guest"]);
      if (keyGone) {
        await cron.d1.batch([
          cron.d1.prepare("CREATE TABLE keys_gone (id TEXT)"),
          cron.d1.prepare(
            "CREATE TRIGGER first_key_gone AFTER INSERT ON arc_outbound_keys WHEN NOT EXISTS (SELECT 1 FROM keys_gone) BEGIN INSERT INTO keys_gone VALUES (NEW.key_id); DELETE FROM arc_outbound_keys WHERE key_id = NEW.key_id; END",
          ),
        ]);
      }
      const many = (rows: number, insert: string) =>
        cron.d1.prepare(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows}) ${insert}`,
        );
      await cron.d1.batch([
        cron.d1.prepare(
          "CREATE TRIGGER keep_bad BEFORE DELETE ON accounts WHEN OLD.id LIKE 'acc_bad%' BEGIN SELECT RAISE(ABORT, 'kept'); END",
        ),
        many(
          6_000,
          "INSERT INTO rotated_sessions (token_hash, family_id, account_id, rotated_at, expires_at) SELECT 'rot_' || i, 'f', 'acc_host', 0, 1 FROM n",
        ),
        many(
          1_500,
          "INSERT INTO security_events (id, account_id, kind, created_at) SELECT 'sev_' || i, 'acc_host', 'email_changed', 1 FROM n",
        ),
        many(
          1_500,
          "INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at) SELECT 'ech_' || i, 'acc_host', 'a@example.com', 'b@example.com', 1 FROM n",
        ),
        many(
          1_500,
          "INSERT INTO handle_holds (handle, account_id, release_at, created_at) SELECT printf('%-64s', 'hold_' || i), NULL, 1, 0 FROM n",
        ),
        many(
          20,
          "INSERT INTO organisation_billing_forgets (organisation_id, queued_at) SELECT 'org_' || i, i FROM n",
        ),
        many(
          300,
          "INSERT INTO ai_forgets (kind, id, queued_at) SELECT 'profile', 'usr_gone_' || i, i FROM n",
        ),
        many(
          300,
          "INSERT INTO support_forgets (profile_id, queued_at, answered_at) SELECT 'usr_gone_' || i, i, iif(i % 2, i, NULL) FROM n",
        ),
        cron.d1.prepare(
          "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_host', 'hostorg', 'Host', 'usr_host', 0, 0)",
        ),
        cron.d1
          .prepare(
            "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES ('orgi_old', 'org_host', 'usr_guest', 'usr_host', 'member', 'member', 0, ?1)",
          )
          .bind(nowSec - 1),
      ]);

      cron.answerFetch((url) =>
        url.startsWith("https://zap.")
          ? Response.json({ kept: [] })
          : new Response("down", { status: 500 }),
      );
      let queries = 0;
      const originals = new WeakMap<object, object>();
      const counting = <T extends object>(target: T): T => {
        const proxy = new Proxy(target, {
          get(on, key) {
            const value = Reflect.get(on, key, on) as unknown;
            if (typeof value !== "function") return value;
            return (...args: unknown[]) => {
              if (["run", "all", "raw", "first", "batch", "exec"].includes(String(key)))
                queries += 1;
              const given =
                key === "batch"
                  ? [
                      (args[0] as object[]).map(
                        (statement) => originals.get(statement) ?? statement,
                      ),
                    ]
                  : args;
              const answer = (value as (...a: unknown[]) => unknown).apply(on, given);
              return key === "prepare" || key === "bind" ? counting(answer as object) : answer;
            };
          },
        });
        originals.set(proxy, target);
        return proxy;
      };

      const ai = aiWorker({ ok: false, error: "unavailable" });
      const support = supportWorker({ ok: false, error: "unavailable" });
      await cron.runCron({
        DB: counting(cron.d1),
        AI: ai.AI,
        SUPPORT: support.SUPPORT,
        BILLING: {
          forget: async () => ({ ok: true, forgotten: true }),
        } as unknown as Env["BILLING"],
        OSN_ISSUER_URL: "https://id.example.test",
        ZAP_API_URL: "https://zap.example.test",
        CIRE_API_URL: "https://cire.example.test",
        OSN_DELETION_ABSENT_APPS: "pulse",
      });

      expect({
        hardDeleted: await cron.count("accounts WHERE id = 'acc_ok'"),
        hardDeletesFailed: await cron.count(
          "deletion_jobs WHERE hard_delete_failed_at IS NOT NULL",
        ),
        fanOutsFailed: await cron.count("deletion_jobs WHERE fanout_failed_at IS NOT NULL"),
        billing: await cron.count("organisation_billing_forgets"),
        aiFailed: await cron.count("ai_forgets WHERE failed_at IS NOT NULL"),
        aiCalls: ai.calls.length,
        supportFailed: await cron.count("support_forgets WHERE failed_at IS NOT NULL"),
        supportCalls: support.calls.length,
        rotated: await cron.count("rotated_sessions"),
        securityEvents: await cron.count(
          "security_events WHERE id LIKE 'sev_%' AND created_at = 1",
        ),
        emailChanges: await cron.count("email_changes"),
        handleHolds: await cron.count("handle_holds"),
        invites: await cron.count("organisation_invites"),
      }).toEqual({
        hardDeleted: 0,
        hardDeletesFailed: 3,
        fanOutsFailed: 4,
        billing: 12,
        aiFailed: 200,
        aiCalls: 3,
        supportFailed: 200,
        supportCalls: 3,
        rotated: 3_000,
        securityEvents: 500,
        emailChanges: 500,
        handleHolds: 500,
        invites: 0,
      });
      expect({
        queries,
        keysServed: await cron.count("arc_outbound_keys"),
      }).toEqual({ queries: expected, keysServed: 1 });
      if (keyGone) expect(await cron.count("keys_gone")).toBe(1);
    },
  );
});
