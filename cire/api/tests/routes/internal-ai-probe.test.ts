import { describe, expect, it } from "bun:test";

import type { RateLimiterBackend } from "@shared/rate-limit";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { AiBinding } from "../../src/lib/ai-worker";
import { recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";

const SECRET = "ai-probe-".repeat(4);
const PATH = "/internal/ai/probe";
const IP = "203.0.113.7";
const PROFILE = "usr_asks";

interface Asked {
  readonly callId: string;
  readonly profile: string;
  readonly group: string;
  readonly feature: string;
  readonly input: { readonly text: string };
  readonly asked: boolean;
}

function allowing() {
  const keys: string[] = [];
  const limiter: RateLimiterBackend = {
    check: async (key) => {
      keys.push(key);
      return true;
    },
  };
  return { keys, limiter };
}

function probe(
  options: Partial<AppOptions> = {},
  answer: () => unknown = () => ({ ok: true, output: { reply: "A secret reply." }, paidBy: "own" }),
) {
  const calls: Asked[] = [];
  const binding = {
    run: async (input: Asked) => {
      calls.push(input);
      return answer();
    },
  } as unknown as AiBinding;
  const db = createDb(":memory:");
  const statements = recordStatements(db);
  const app = createApp(db, {
    aiProbe: { tier: "dev", secret: SECRET },
    aiProbeLimiter: allowing().limiter,
    ai: { binding, expected: true },
    ...options,
  });
  return { app, calls, statements };
}

interface Call {
  readonly raw?: string;
  readonly authorization?: string | null;
  readonly ip?: string | null;
}

const send = (
  { app }: { app: ReturnType<typeof createApp> },
  {
    raw = JSON.stringify({ profileId: PROFILE }),
    authorization = `Bearer ${SECRET}`,
    ip = IP,
  }: Call = {},
): Promise<Response> => {
  const headers = new Headers({ "content-type": "application/json" });
  if (authorization !== null) headers.set("authorization", authorization);
  if (ip !== null) headers.set("cf-connecting-ip", ip);
  return Promise.resolve(
    app.fetch(new Request(`http://localhost${PATH}`, { method: "POST", headers, body: raw })),
  );
};

const untouched = ({ calls, statements }: ReturnType<typeof probe>) => {
  expect(calls).toEqual([]);
  expect(statements).toEqual([]);
};

describe("POST /internal/ai/probe", () => {
  it.each(["dev", "local"])(
    "on %s runs the probe for the profile, in a group of its own, and answers the call's id and payer alone",
    async (tier) => {
      const on = probe({ aiProbe: { tier, secret: SECRET } });
      let text = "";
      const logs = await captureLogs(async () => {
        const res = await send(on);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        text = await res.text();
        await send(on);
      });
      const [first, second] = on.calls;
      expect(JSON.parse(text)).toEqual({ callId: first!.callId, paidBy: "own" });
      expect(first).toEqual({
        callId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        profile: PROFILE,
        group: expect.stringMatching(/^probe_[0-9a-f-]{36}$/),
        feature: "probe",
        input: { text: expect.stringMatching(/\S/) },
        asked: true,
      });
      expect(second!.input).toEqual(first!.input);
      expect(second!.group).not.toBe(first!.group);
      expect(logs).not.toContain("A secret reply.");
      expect(on.statements).toEqual([]);
    },
  );

  it.each([undefined, "", "production", "staging", "DEV"])(
    "answers 404 where OSN_ENV is %j, whatever the caller holds",
    async (tier) => {
      const off = probe({ aiProbe: { tier, secret: SECRET } });
      expect((await send(off)).status).toBe(404);
      expect((await send(off, { authorization: null })).status).toBe(404);
      untouched(off);
    },
  );

  it("answers 404 where the app is given no tier at all", async () => {
    const off = probe({ aiProbe: undefined });
    expect((await send(off)).status).toBe(404);
    untouched(off);
  });

  it.each([null, "", SECRET.slice(0, 31)])(
    "answers 501 while the secret is %j, to a caller who presents it too",
    async (secret) => {
      const off = probe({ aiProbe: { tier: "dev", secret } });
      expect((await send(off, { authorization: `Bearer ${secret ?? ""}` })).status).toBe(501);
      untouched(off);
    },
  );

  it.each([null, "Bearer wrong", SECRET, `bearer ${SECRET}`])(
    "answers 401 to the authorization %j, and spends none of the limit",
    async (authorization) => {
      const { keys, limiter } = allowing();
      const on = probe({ aiProbeLimiter: limiter });
      expect((await send(on, { authorization, raw: "not json" })).status).toBe(401);
      expect(keys).toEqual([]);
      untouched(on);
    },
  );

  it("takes a secret of 32 characters and a profile id of 64", async () => {
    const secret = SECRET.slice(0, 32);
    const profileId = `usr_${"a".repeat(60)}`;
    const on = probe({ aiProbe: { tier: "dev", secret } });
    const res = await send(on, {
      authorization: `Bearer ${secret}`,
      raw: JSON.stringify({ profileId }),
    });
    expect(res.status).toBe(200);
    expect(on.calls.map((call) => call.profile)).toEqual([profileId]);
  });

  it("counts callers by IP", async () => {
    const { keys, limiter } = allowing();
    await send(probe({ aiProbeLimiter: limiter }));
    expect(keys).toEqual([`ai-probe:${IP}`]);
  });

  it.each<[string, RateLimiterBackend["check"], string | null]>([
    ["is over the limit", async () => false, IP],
    ["cannot be counted", () => Promise.reject(new Error("limiter down")), IP],
    ["has no IP that resolves", async () => true, null],
  ])("answers 429 when the caller %s, before it reads the body", async (_what, check, ip) => {
    const on = probe({ aiProbeLimiter: { check } });
    expect((await send(on, { ip, raw: "not json" })).status).toBe(429);
    untouched(on);
  });

  it.each([
    ["is not JSON", "not json"],
    ["is empty", ""],
    ["is a list", "[]"],
    ["names no profile", "{}"],
    ["names an account", '{"profileId":"acc_asks"}'],
    ["names too long a profile", `{"profileId":"usr_${"a".repeat(61)}"}`],
    ["brings a text of its own", '{"profileId":"usr_asks","text":"Say this"}'],
  ])("answers 400 to a body that %s", async (_what, raw) => {
    const on = probe();
    expect((await send(on, { raw })).status).toBe(400);
    untouched(on);
  });

  it.each([
    ["refuses", () => ({ ok: false, error: "no_payer" }), "no_payer"],
    ["answers outside the contract", () => null, "unavailable"],
    ["throws", () => Promise.reject(new Error("usr_asks is bad")), "unavailable"],
  ])(
    "answers 502 with the reason and the id of the call when the Worker %s",
    async (_what, answer, error) => {
      const on = probe({}, answer);
      const res = await send(on);
      expect(res.status).toBe(502);
      expect(on.calls).toHaveLength(1);
      expect(await res.json()).toEqual({ error, callId: on.calls[0]!.callId });
    },
  );

  it("answers 502 where no Worker is bound", async () => {
    const res = await send(probe({ ai: { binding: null, expected: true } }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: "unavailable",
      callId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });
});
