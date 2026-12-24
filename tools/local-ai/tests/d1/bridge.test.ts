import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AiAccountCalls, CireAiCalls } from "@musubi/ai/contract";
import { DEV_APPS } from "@shared/dev-urls";

import { localAiBinding as cireBinding } from "../../../../cire/api/src/lib/local-ai";
import { localAiBinding as osnBinding } from "../../../../osn/api/src/lib/local-ai";
import { type Bridge, startBridge } from "../../src/bridge";
import { readConfig } from "../../src/config";
import { PROBE_REPLY } from "../../src/outbound";
import { type LocalAi, SECRET_HEADER, startLocalAi } from "../../src/runner";
import { writeResult } from "./support/results";

setDefaultTimeout(120_000);

const PROFILE = "usr_bridge";
const WALLET = "wallet_bridge";
const GROUP = "probe_bridge";

const states: string[] = [];
const newState = () => {
  const state = mkdtempSync(join(tmpdir(), "local-ai-bridge-"));
  states.push(state);
  return state;
};

const start = async (stateDir: string) => {
  const ai = await startLocalAi({}, { stateDir, answersProbes: true });
  return { ai, bridge: startBridge(ai, 0) };
};

const stop = async ({ ai, bridge }: { ai: LocalAi; bridge: Bridge }) => {
  await bridge.stop();
  await ai.stop();
};

const running: { ai: LocalAi; bridge: Bridge }[] = [];
let ai: LocalAi;
let bridge: Bridge;

beforeAll(async () => {
  const started = await start(newState());
  running.push(started);
  ({ ai, bridge } = started);
});

afterAll(async () => {
  await Promise.all(running.map(stop));
  for (const state of states) rmSync(state, { recursive: true, force: true });
});

const cire = (url: string) => cireBinding({ AI_HTTP_URL: url })!;
const osn = (url: string) => osnBinding({ AI_HTTP_URL: url })!;

const include = async (on: LocalAi, group: string) => {
  expect(
    await on.cire.call("setIncluded", { group, amount: 1_000_000, owner: PROFILE, free: false }),
  ).toEqual({ ok: true });
};

const probe = (callId: string, group: string) => ({
  callId,
  profile: PROFILE,
  group,
  feature: "probe",
  input: { text: "Does this work?" },
  asked: true,
});

const post = (path: string, body: unknown = [{}], headers: Record<string, string> = {}) =>
  fetch(`${bridge.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const wallets = async (on: LocalAi) =>
  (await on.db.prepare("SELECT id FROM wallets ORDER BY id").all<{ id: string }>()).results;

describe("the bridge", () => {
  test("carries a probe through cire-api's local binding, and answers it with the fixed reply", async () => {
    await include(ai, GROUP);
    const binding = cire(bridge.url);
    const paidBy = await binding.whoPays({
      profile: PROFILE,
      group: GROUP,
      feature: "probe",
      asked: true,
    });
    const first = await binding.run(probe("call_bridge_1", GROUP));
    const second = await binding.run(probe("call_bridge_2", GROUP));
    expect(paidBy).toEqual({ ok: true, paidBy: "included" });
    expect(first).toEqual({ ok: true, output: { reply: PROBE_REPLY }, paidBy: "included" });
    expect(second).toEqual(first);
    expect(ai.provider.requests).toHaveLength(2);
    expect(ai.provider.refused).toEqual([]);
    writeResult("bridge: a probe", { paidBy, first, second });
  });

  test("carries a wallet through osn-api's local binding", async () => {
    const binding = osn(bridge.url);
    const opened = await binding.openWallet({ wallet: WALLET });
    const approved = await binding.approve({
      wallet: WALLET,
      product: "cire",
      profile: PROFILE,
      monthlyLimit: 1_000,
    });
    expect(opened).toEqual({ ok: true });
    expect(approved).toEqual({ ok: true, permission: expect.any(String) });
    expect(await binding.health()).toMatchObject({ ok: true });
    expect(await wallets(ai)).toEqual([{ id: WALLET }]);
    writeResult("bridge: a wallet", { opened, approved });
  });

  const ACCOUNT_ONLY = [
    "openWallet",
    "approve",
    "lend",
    "changeLimit",
    "endPermission",
    "usage",
    "exportRows",
    "forget",
    "tidy",
    "health",
  ] as const satisfies readonly (keyof AiAccountCalls)[];
  const CIRE_ONLY = [
    "run",
    "whoPays",
    "setIncluded",
    "endLoans",
    "forgetGroup",
  ] as const satisfies readonly (keyof CireAiCalls)[];

  test("answers 404 to a method of the other class, and to a name that is none", async () => {
    const before = await wallets(ai);
    const paths = [
      ...ACCOUNT_ONLY.map((method) => `/cire/${method}`),
      ...CIRE_ONLY.map((method) => `/account/${method}`),
      "/openWallet",
      "/run",
      "/cire",
      "/cire/constructor",
      "/cire/fetch",
      "/account/openWallet/more",
      "/other/openWallet",
      "/",
    ];
    const statuses = await Promise.all(
      paths.map(async (path) => [path, (await post(path, [{ wallet: "wallet_other" }])).status]),
    );
    expect(statuses).toEqual(paths.map((path) => [path, 404]));
    expect(await wallets(ai)).toEqual(before);
  });

  test("reaches every method of each class by its own path", async () => {
    const paths = [
      ...ACCOUNT_ONLY.map((method) => `/account/${method}`),
      ...CIRE_ONLY.map((method) => `/cire/${method}`),
    ];
    const answers = await Promise.all(
      paths.map(async (path) => {
        const response = await post(path, [null]);
        return [path, response.status === 404];
      }),
    );
    expect(answers).toEqual(paths.map((path) => [path, false]));
  });

  test("answers 415 to a body that is not JSON by its type, and 400 to one that is no list", async () => {
    expect((await post("/account/health", [], { "content-type": "text/plain" })).status).toBe(415);
    expect((await post("/account/health", {})).status).toBe(400);
    const broken = await fetch(`${bridge.url}/account/health`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    });
    expect(broken.status).toBe(400);
  });

  test("answers 404 to a GET", async () => {
    expect((await fetch(`${bridge.url}/account/health`)).status).toBe(404);
  });

  const statusOf = (headers: Readonly<Record<string, string>>): Promise<number> =>
    new Promise((resolve, reject) => {
      const { port } = new URL(bridge.url);
      const socket = connect(Number(port), "127.0.0.1");
      let answer = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        answer += chunk;
        const status = /^HTTP\/1\.1 (\d{3}) /.exec(answer)?.[1];
        if (status === undefined) return;
        resolve(Number(status));
        socket.destroy();
      });
      socket.on("error", reject);
      const sent = {
        Host: `127.0.0.1:${port}`,
        "Content-Type": "application/json",
        "Content-Length": "2",
        Connection: "close",
        ...headers,
      };
      const lines = Object.entries(sent).map(([name, value]) => `${name}: ${value}`);
      socket.write(`POST /account/health HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n[]`);
    });

  test.each([
    ["a Host that is not loopback", { Host: "evil.test" }],
    ["a Host that only starts with a loopback name", { Host: "127.0.0.1.evil.test" }],
    ["an Origin, which a browser sends", { Origin: "http://localhost" }],
    ["a proxy's word for another machine", { "X-Forwarded-For": "192.168.1.20" }],
    ["another machine behind a loopback one", { "X-Forwarded-For": "127.0.0.1, 192.168.1.20" }],
    ["a proxy's name that is not local", { "X-Forwarded-Host": "ai.example.test" }],
  ])("answers 403 to %s", async (_what, headers) => {
    expect(await statusOf(headers)).toBe(403);
  });

  test("takes what portless passes on from this machine", async () => {
    expect(
      await statusOf({
        Host: "worker.localhost",
        "X-Forwarded-For": "127.0.0.1",
        "X-Forwarded-Host": "worker.localhost",
      }),
    ).toBe(200);
  });

  test("answers 500 with none of its words when the Worker throws", async () => {
    const failing = { attempt: async () => ({ threw: "wallet_secret is locked" }) };
    const broken = startBridge({ cire: failing, account: failing } as unknown as LocalAi, 0);
    try {
      const response = await fetch(`${broken.url}/account/health`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "[]",
      });
      expect(response.status).toBe(500);
      expect(await response.text()).toBe("the Musubi AI Worker failed the call");
    } finally {
      await broken.stop();
    }
  });
});

test("a second start on the same folder keeps the database and applies no migration again", async () => {
  const state = newState();
  const before = await start(state);
  try {
    expect(before.ai.applied.length).toBeGreaterThan(0);
    expect(await osn(before.bridge.url).openWallet({ wallet: "wallet_kept" })).toEqual({
      ok: true,
    });
  } finally {
    await stop(before);
  }
  const after = await start(state);
  try {
    expect(after.ai.applied).toEqual([]);
    expect(await wallets(after.ai)).toEqual([{ id: "wallet_kept" }]);
    writeResult("bridge: a restart", {
      applied: after.ai.applied,
      wallets: await wallets(after.ai),
    });
  } finally {
    await stop(after);
  }
});

test("the Worker's own port, which the bridge does not guard, answers neither class without the boot's secret", async () => {
  const call = (binding: string, method: string, args: readonly unknown[], secret?: string) =>
    fetch(ai.origin, {
      method: "POST",
      headers: secret === undefined ? {} : { [SECRET_HEADER]: secret },
      body: JSON.stringify({ binding, method, args }),
    });
  const open = [{ wallet: "wallet_unguarded" }];
  const refusals = await Promise.all([
    call("ACCOUNT", "openWallet", open),
    call("ACCOUNT", "openWallet", open, "0".repeat(64)),
    call("CIRE", "endLoans", [{ group: GROUP }]),
  ]);
  expect(refusals.map(({ status }) => status)).toEqual([403, 403, 403]);
  expect(
    await ai.db.prepare("SELECT id FROM wallets WHERE id = 'wallet_unguarded'").all(),
  ).toMatchObject({
    results: [],
  });
});

describe("the command", () => {
  test("listens where dev-env says it does when nothing else names a port", () => {
    expect(readConfig({}).port).toBe(DEV_APPS["@tools/local-ai"].port);
    expect(readConfig({ PORT: "4123" }).port).toBe(4123);
    expect(readConfig({ PORT: "4123", AI_LOCAL_PORT: "0" }).port).toBe(0);
  });

  const spawn = (env: Record<string, string>) =>
    Bun.spawn(["bun", "--no-env-file", "src/main.ts"], {
      cwd: join(import.meta.dir, "../.."),
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
      stdout: "ignore",
      stderr: "pipe",
    });

  test("serves the bridge until it is told to stop, and never uses a key it is given", async () => {
    const child = spawn({
      AI_LOCAL_PORT: "0",
      AI_LOCAL_STATE: newState(),
      MUSUBI_AI_ANTHROPIC_KEY: "placeholder",
    });
    let said = "";
    let url = "";
    try {
      const decoder = new TextDecoder();
      for await (const chunk of child.stderr) {
        said += decoder.decode(chunk, { stream: true });
        if (/on http:\S+\n/.test(said)) break;
      }
      url = /on (http:\S+)\n/.exec(said)?.[1] ?? "";
      const included = await fetch(`${url}/cire/setIncluded`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([{ group: GROUP, amount: 1_000_000, owner: PROFILE, free: false }]),
      });
      expect(await included.json()).toEqual({ ok: true });
      expect(await cire(url).run(probe("call_command", GROUP))).toEqual({
        ok: true,
        output: { reply: PROBE_REPLY },
        paidBy: "included",
      });
    } finally {
      child.kill("SIGTERM");
    }
    await child.exited;
    await expect(fetch(url)).rejects.toThrow();
  });

  test.each(["abc", "70000", "-1", "0x50"])("refuses the port %s and names it", async (port) => {
    const child = spawn({ AI_LOCAL_PORT: port, AI_LOCAL_STATE: newState() });
    expect(await child.exited).toBe(1);
    expect(await new Response(child.stderr).text()).toContain("AI_LOCAL_PORT");
  });
});
