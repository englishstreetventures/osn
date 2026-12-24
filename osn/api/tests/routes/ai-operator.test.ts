import type { RateLimiterBackend } from "@shared/rate-limit";
import { Logger } from "effect";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps } from "../../src/build-deps";
import { handler, type Env } from "../../src/index";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import { osnLoggerLayer } from "../../src/observability";
import { createAiOperatorRoutes, type AiOperatorConfig } from "../../src/routes/ai-operator";
import type { AiAccountBinding } from "../../src/services/ai-account";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import { createTestLayerWithSqlite } from "../helpers/db";

const SECRET = "operator-".repeat(4);
const IP = "203.0.113.7";
const BODY = { profileId: "usr_alice", monthlyLimit: 5_000 };
const PATH = "/internal/ai/wallet";

const people = () => {
  const { sqlite, layer } = createTestLayerWithSqlite();
  for (const [name, deletedAt] of [
    ["alice", null],
    ["pending", null],
    ["gone", 1],
  ] as const) {
    sqlite.run(
      "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 0, 0, ?)",
      [`acc_${name}`, `${name}@example.com`, `pku_${name}`, deletedAt],
    );
    sqlite.run(
      "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)",
      [`usr_${name}`, `acc_${name}`, name],
    );
  }
  sqlite.run(
    "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at) VALUES ('acc_pending', 1, 2)",
  );
  const wallets = () =>
    sqlite.query("SELECT account_id AS account, wallet_id AS wallet FROM ai_wallets").all() as {
      account: string;
      wallet: string;
    }[];
  return { layer, sqlite, wallets };
};

type Operator = NonNullable<AiOperatorConfig["ai"]>;

const worker = (over: { openWallet?: () => unknown; approve?: () => unknown } = {}) => {
  const answering = (answer: () => unknown) =>
    vi.fn(async (_input: unknown) => answer() as Awaited<ReturnType<Operator["approve"]>>);
  return {
    openWallet: answering(over.openWallet ?? (() => ({ ok: true }))),
    approve: answering(over.approve ?? (() => ({ ok: true, permission: "perm_1" }))),
  };
};

const allowing = () => {
  const keys: string[] = [];
  const limiter: RateLimiterBackend = {
    check: async (key) => {
      keys.push(key);
      return true;
    },
  };
  return { keys, limiter };
};

const operator = (over: Partial<AiOperatorConfig> = {}) => {
  const held = people();
  const lines: unknown[] = [];
  const logger = Logger.layer([
    Logger.map(Logger.formatStructured, ({ level, message, annotations }) => {
      lines.push({ level, message, annotations });
    }),
  ]);
  const ai = worker();
  const config: AiOperatorConfig = {
    tier: "dev",
    secret: SECRET,
    ai,
    limiter: allowing().limiter,
    timeoutMs: 30,
    ...over,
  };
  const app = createAiOperatorRoutes(config, held.layer, logger, { trustedProxyCount: 1 });
  return { ...held, app, ai, lines };
};

interface Call {
  readonly body?: unknown;
  readonly raw?: string;
  readonly authorization?: string | null;
  readonly ip?: string | null;
}

const request = ({
  body = BODY,
  raw,
  authorization = `Bearer ${SECRET}`,
  ip = IP,
}: Call = {}): Request =>
  new Request(`http://localhost${PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization === null ? undefined : { authorization }),
      ...(ip === null ? undefined : { "x-forwarded-for": ip }),
    },
    body: raw ?? JSON.stringify(body),
  });

const untouched = ({ ai, wallets }: ReturnType<typeof operator>) => {
  expect(ai.openWallet).not.toHaveBeenCalled();
  expect(ai.approve).not.toHaveBeenCalled();
  expect(wallets()).toEqual([]);
};

describe("POST /internal/ai/wallet", () => {
  it("gives a call 10 seconds where no limit is passed in", async () => {
    vi.useFakeTimers();
    try {
      const asked = Promise.withResolvers<void>();
      const ai = worker({
        openWallet: () => {
          asked.resolve();
          return new Promise(() => {});
        },
      });
      const on = operator({ ai, timeoutMs: undefined });
      let status: number | undefined;
      const answering = on.app.handle(request()).then((res) => {
        status = res.status;
        return status;
      });
      await asked.promise;

      await vi.advanceTimersByTimeAsync(9_999);
      expect(status).toBeUndefined();

      await vi.advanceTimersByTimeAsync(1);
      expect(status).toBe(503);
      await answering;
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["dev", "local"])(
    "on %s opens the profile's account a wallet and approves cire, and answers the same wallet again",
    async (tier) => {
      const on = operator({ tier });
      const res = await on.app.handle(request());
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const answer = (await res.json()) as { wallet: string; permission: string };
      expect(answer).toEqual({
        wallet: expect.stringMatching(/^wal_[0-9a-f]{32}$/),
        permission: "perm_1",
      });
      expect(on.wallets()).toEqual([{ account: "acc_alice", wallet: answer.wallet }]);
      expect(on.ai.openWallet.mock.calls).toEqual([[{ wallet: answer.wallet }]]);
      expect(on.ai.approve.mock.calls).toEqual([
        [{ wallet: answer.wallet, product: "cire", profile: "usr_alice", monthlyLimit: 5_000 }],
      ]);

      const again = await on.app.handle(request({ body: { ...BODY, monthlyLimit: 0 } }));
      expect(await again.json()).toEqual(answer);
      expect(on.ai.approve.mock.lastCall?.[0]).toMatchObject({ monthlyLimit: 0 });
      expect(on.wallets()).toHaveLength(1);
      expect(on.lines).toEqual([]);
    },
  );

  it.each([undefined, "", "production", "staging", "DEV"])(
    "answers 404 where OSN_ENV is %j, whatever the caller holds",
    async (tier) => {
      const off = operator({ tier });
      expect((await off.app.handle(request())).status).toBe(404);
      expect((await off.app.handle(request({ authorization: null }))).status).toBe(404);
      untouched(off);
    },
  );

  it("takes a secret of 32 characters and a profile id of 64", async () => {
    const secret = SECRET.slice(0, 32);
    const profileId = `usr_${"a".repeat(60)}`;
    const on = operator({ secret });
    on.sqlite.run(
      "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, 'acc_alice', 'alice_long', 0, 0, 0)",
      [profileId],
    );
    const res = await on.app.handle(
      request({ authorization: `Bearer ${secret}`, body: { ...BODY, profileId } }),
    );
    expect(res.status).toBe(200);
    expect(on.ai.approve).toHaveBeenCalledWith(expect.objectContaining({ profile: profileId }));
  });

  it.each([null, "", SECRET.slice(0, 31)])(
    "answers 501 while the secret is %j, to a caller who presents it too",
    async (secret) => {
      const off = operator({ secret });
      const res = await off.app.handle(request({ authorization: `Bearer ${secret ?? ""}` }));
      expect(res.status).toBe(501);
      untouched(off);
    },
  );

  it.each([null, "Bearer wrong", SECRET, `bearer ${SECRET}`])(
    "answers 401 to the authorization %j, and spends none of the limit",
    async (authorization) => {
      const { keys, limiter } = allowing();
      const on = operator({ limiter });
      const res = await on.app.handle(request({ authorization, raw: "not json" }));
      expect(res.status).toBe(401);
      expect(keys).toEqual([]);
      untouched(on);
    },
  );

  it("counts callers by IP, apart from GET /health/ai's own count", async () => {
    const { keys, limiter } = allowing();
    await operator({ limiter }).app.handle(request());
    expect(keys).toEqual([`ai-operator:${IP}`]);
  });

  it.each<[string, RateLimiterBackend["check"], string | null]>([
    ["is over the limit", async () => false, IP],
    ["cannot be counted", () => Promise.reject(new Error("limiter down")), IP],
    ["has no IP that resolves", async () => true, null],
  ])("answers 429 when the caller %s, before it reads the body", async (_what, check, ip) => {
    const on = operator({ limiter: { check } });
    expect((await on.app.handle(request({ ip, raw: "not json" }))).status).toBe(429);
    untouched(on);
  });

  it.each([
    ["is not JSON", "not json"],
    ["is empty", ""],
    ["is a list", "[]"],
    ["names no profile", '{"monthlyLimit":1}'],
    ["names no limit", '{"profileId":"usr_alice"}'],
    ["names an account", '{"profileId":"acc_alice","monthlyLimit":1}'],
    ["names too long a profile", `{"profileId":"usr_${"a".repeat(61)}","monthlyLimit":1}`],
    ["has a limit below zero", '{"profileId":"usr_alice","monthlyLimit":-1}'],
    ["has a limit that is not whole", '{"profileId":"usr_alice","monthlyLimit":0.5}'],
    ["has a limit past what a number holds", '{"profileId":"usr_alice","monthlyLimit":1e16}'],
    ["has a limit that is text", '{"profileId":"usr_alice","monthlyLimit":"5"}'],
    ["names a wallet", '{"profileId":"usr_alice","monthlyLimit":1,"wallet":"wal_1"}'],
  ])("answers 400 to a body that %s", async (_what, raw) => {
    const on = operator();
    expect((await on.app.handle(request({ raw }))).status).toBe(400);
    untouched(on);
  });

  it.each(["usr_nobody", "usr_pending", "usr_gone"])(
    "answers 404 for %s, who is not there, is leaving or has left",
    async (profileId) => {
      const on = operator();
      const res = await on.app.handle(request({ body: { ...BODY, profileId } }));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "no_such_profile" });
      untouched(on);
    },
  );

  it("answers 409 when another wallet holds the profile's approval", async () => {
    const ai = worker({ approve: () => ({ ok: false, error: "bad_request" }) });
    const on = operator({ ai });
    const res = await on.app.handle(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "held_by_another_wallet" });
    expect(on.lines).toEqual([]);
  });

  it("answers 503 and opens no wallet where no Worker is bound", async () => {
    const on = operator({ ai: null });
    expect((await on.app.handle(request())).status).toBe(503);
    expect(on.wallets()).toEqual([]);
    expect(on.lines).toEqual([
      {
        level: "ERROR",
        message: ["Musubi AI operator wallet failed", { reason: "not_bound" }],
        annotations: {},
      },
    ]);
  });

  it.each(["usr_nobody", "usr_pending", "usr_gone"])(
    "answers 404 for %s where no Worker is bound too, and logs nothing",
    async (profileId) => {
      const on = operator({ ai: null });
      const res = await on.app.handle(request({ body: { ...BODY, profileId } }));
      expect(res.status).toBe(404);
      expect(on.lines).toEqual([]);
    },
  );

  it.each(["users", "ai_wallets"])(
    "answers 503 when the database fails on %s, and logs the error's tag and no id",
    async (table) => {
      const on = operator();
      on.sqlite.run("PRAGMA foreign_keys = OFF");
      on.sqlite.run(`DROP TABLE ${table}`);
      const res = await on.app.handle(request());
      expect(res.status).toBe(503);
      expect(on.lines).toEqual([
        {
          level: "ERROR",
          message: [
            "Musubi AI operator wallet failed",
            { reason: "database_failed", _tag: "DatabaseError", message: "" },
          ],
          annotations: {},
        },
      ]);
    },
  );

  const throwing = () => {
    throw new Error("wal_secret_id of usr_alice");
  };

  it.each<[string, string, Parameters<typeof worker>[0]]>([
    ["openWallet throws", "threw", { openWallet: throwing }],
    ["openWallet never answers", "timed_out", { openWallet: () => new Promise(() => {}) }],
    [
      "openWallet refuses",
      "bad_request",
      { openWallet: () => ({ ok: false, error: "bad_request" }) },
    ],
    ["openWallet answers nothing", "answer_outside_contract", { openWallet: () => undefined }],
    ["approve throws", "threw", { approve: throwing }],
    ["approve refuses", "unavailable", { approve: () => ({ ok: false, error: "unavailable" }) }],
    ["approve names no permission", "answer_outside_contract", { approve: () => ({ ok: true }) }],
    [
      "approve refuses in words of its own",
      "answer_outside_contract",
      { approve: () => ({ ok: false, error: "wal_secret_id is held" }) },
    ],
  ])("answers 503 when %s, and logs %s and no id", async (_what, reason, over) => {
    const on = operator({ ai: worker(over) });
    const res = await on.app.handle(request());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(on.lines).toEqual([
      {
        level: "ERROR",
        message: ["Musubi AI operator wallet failed", { reason }],
        annotations: {},
      },
    ]);
  });
});

describe("the operator's wallet route in the app", () => {
  it.each([
    ["local", 200],
    [undefined, 404],
  ])("takes its tier from OSN_ENV: %s answers %i", async (tier, status) => {
    const { layer } = people();
    const ai = worker();
    const built = await buildAppDeps(
      { ...(tier === undefined ? undefined : { OSN_ENV: tier }), TRUSTED_PROXY_COUNT: "1" },
      {
        coordination: () => createInMemoryCoordination(),
        dbAndEmailLayer: layer,
        observabilityLayer: osnLoggerLayer,
        includeObservabilityPlugin: false,
        ai: ai as unknown as AiAccountBinding,
        aiOperatorSecret: SECRET,
      },
    );
    expect((await createApp(built.deps).handle(request())).status).toBe(status);
  });

  it("reads the secret each request arrives with, so one deleted refuses the next at once", async () => {
    const env = {
      OSN_ENV: "local",
      TRUSTED_PROXY_COUNT: "1",
      DB: {},
      COORDINATION: createFakeNamespace().ns,
    } as unknown as Env;
    const ask = async (over: Partial<Env>) =>
      (await handler.fetch(request({ raw: "{}" }), { ...env, ...over })).status;
    expect(await ask({})).toBe(501);
    expect(await ask({ OSN_AI_OPERATOR_SECRET: SECRET })).toBe(400);
    expect(await ask({ OSN_AI_OPERATOR_SECRET: `${SECRET}-new` })).toBe(401);
    expect(await ask({})).toBe(501);
  });
});
