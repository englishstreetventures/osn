import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { gzipSync } from "node:zlib";

import { mintArcKid } from "@shared/crypto/arc-kid";
import { exportKeyToJwk, generateArcKeyPair, signArcToken } from "@shared/crypto/jwk";
import { makeAccessTokenSigner } from "@shared/crypto/testing";
import { PRODUCTION_STAGE_HOSTS, stageHosts, type StageHosts } from "@shared/infra/no-alchemy";
import { createSchemaSql } from "@zap/db/testing";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { zapDeclaration, zapProductionApis } from "../../src/declaration";
import { buildZapApi, modulesOf, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const KID_SECRET = "kid-secret-kid-secret-kid-secret-kid";
const RUNTIME_COMPILER = [
  "Code generation from strings disallowed",
  "EvalError",
  "exactMirror",
  "[elysia-aot]",
];
const SERVICE_SECRET = "service-secret-service-secret-service";
const REPLAY_SECRET = "replay-secret-replay-secret-replay-secret";
const ALICE = "usr_alice";
const BOB = "usr_bob";
const CAROL = "usr_carol";

type Stage = "dev" | "production";

interface WorkerVars {
  readonly vars: Readonly<Record<string, string>>;
  readonly issuer: string;
}

function varsOf(stage: Stage): WorkerVars {
  const hosts: StageHosts =
    stage === "production" ? PRODUCTION_STAGE_HOSTS : stageHosts("example.test", "dev");
  const api =
    stage === "production"
      ? zapProductionApis({ hosts, generatedDir: ".generated" }).zapApi
      : zapDeclaration({ stage, hosts, generatedDir: ".generated" }).zapApi;
  const issuer = api.vars.OSN_ISSUER_URL;
  if (issuer === undefined) throw new Error("zap-api declares no OSN_ISSUER_URL");
  return { vars: api.vars, issuer };
}

interface Keys {
  readonly accessJwk: object;
  readonly arcJwk: object;
  readonly serviceJwk: string;
  readonly access: (profileId: string) => Promise<string>;
  readonly arc: (scope: string) => Promise<string>;
  readonly service: (scope: string) => Promise<string>;
}

const SERVICE_ID = "cire-api";
const SERVICE_KEY_ID = "k11-service-key";

async function keysFor(issuer: string): Promise<Keys> {
  const signer = await makeAccessTokenSigner();
  const accessJwk = {
    ...JSON.parse(await exportKeyToJwk(signer.publicKey)),
    kid: "test-kid",
    alg: "ES256",
    use: "sig",
  };
  const pair = await generateArcKeyPair();
  const kid = await mintArcKid({ kidSecret: KID_SECRET }, Math.floor(Date.now() / 1000) + 3600);
  const arcJwk = {
    ...JSON.parse(await exportKeyToJwk(pair.publicKey)),
    kid,
    alg: "ES256",
    use: "sig",
  };
  const servicePair = await generateArcKeyPair();
  return {
    accessJwk,
    arcJwk,
    serviceJwk: await exportKeyToJwk(servicePair.publicKey),
    access: (profileId) => signer.sign(profileId, { issuer }),
    arc: async (scope) =>
      `ARC ${await signArcToken(pair.privateKey, { iss: "osn-api", aud: "zap-api", scope, kid })}`,
    service: async (scope) =>
      `ARC ${await signArcToken(servicePair.privateKey, {
        iss: SERVICE_ID,
        aud: "zap-api",
        scope,
        kid: SERVICE_KEY_ID,
      })}`,
  };
}

function bindingsOf(stage: Stage): Record<string, string> {
  return {
    ...varsOf(stage).vars,
    INTERNAL_SERVICE_SECRET: SERVICE_SECRET,
    OSN_ARC_KID_SECRET: KID_SECRET,
    ZAP_DELETION_REPLAY_SECRET: REPLAY_SECRET,
  };
}

const logs: string[] = [];

const D1 = ["DB"];
const R2 = ["DELETION_RECORDS"];

const served = (stage: Stage): string[] => [...D1, ...R2, ...Object.keys(bindingsOf(stage))];

async function boot(outdir: string, built: BuiltWorker, stage: Stage, keys: Keys) {
  const { issuer } = varsOf(stage);
  const mf = new Miniflare({
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    d1Databases: Object.fromEntries(D1.map((name) => [name, ":memory:"])),
    r2Buckets: R2,
    bindings: bindingsOf(stage),
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
    outboundService: (request: Request) => {
      const url = new URL(request.url);
      if (url.href.startsWith(`${issuer}/.well-known/jwks.json`))
        return Response.json({ keys: [keys.accessJwk] });
      if (url.href.startsWith(`${issuer}/.well-known/arc-jwks.json`))
        return Response.json({ keys: [keys.arcJwk] });
      return new Response("not served", { status: 502 });
    },
  });
  const db = await mf.getD1Database("DB");
  for (const statement of createSchemaSql()) await db.prepare(statement).run();
  return mf;
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly auth?: "access" | "arc" | "service" | "internal" | "replay";
  readonly scope?: string;
  readonly body?: unknown;
}

interface Row {
  readonly route: string;
  readonly ok: Call;
  readonly okStatus: number;
  readonly bad?: Call;
}

const CHAT = ":chat";
const C2B = ":c2b";
const NOW = Date.now();

const ROWS: readonly Row[] = [
  { route: "GET /", ok: { method: "GET", path: "/" }, okStatus: 200 },
  { route: "GET /health", ok: { method: "GET", path: "/health" }, okStatus: 200 },
  { route: "GET /ready", ok: { method: "GET", path: "/ready" }, okStatus: 200 },
  {
    route: "POST /chats/",
    ok: { method: "POST", path: "/chats/", auth: "access", body: { type: "group", title: "K11" } },
    okStatus: 201,
    bad: { method: "POST", path: "/chats/", auth: "access", body: { type: 7 } },
  },
  {
    route: "GET /chats/",
    ok: { method: "GET", path: "/chats/?limit=5", auth: "access" },
    okStatus: 200,
  },
  {
    route: "GET /chats/:id",
    ok: { method: "GET", path: `/chats/${CHAT}`, auth: "access" },
    okStatus: 200,
  },
  {
    route: "PATCH /chats/:id",
    ok: { method: "PATCH", path: `/chats/${CHAT}`, auth: "access", body: { title: "K11b" } },
    okStatus: 200,
    bad: { method: "PATCH", path: `/chats/${CHAT}`, auth: "access", body: { title: 7 } },
  },
  {
    route: "GET /chats/:id/members",
    ok: { method: "GET", path: `/chats/${CHAT}/members`, auth: "access" },
    okStatus: 200,
  },
  {
    route: "POST /chats/:id/members",
    ok: {
      method: "POST",
      path: `/chats/${CHAT}/members`,
      auth: "access",
      body: { profileId: BOB },
    },
    okStatus: 403,
    bad: { method: "POST", path: `/chats/${CHAT}/members`, auth: "access", body: {} },
  },
  {
    route: "POST /chats/:id/messages",
    ok: {
      method: "POST",
      path: `/chats/${CHAT}/messages`,
      auth: "access",
      body: { ciphertext: "deadbeef", nonce: "nonce123" },
    },
    okStatus: 201,
    bad: { method: "POST", path: `/chats/${CHAT}/messages`, auth: "access", body: { nonce: 1 } },
  },
  {
    route: "GET /chats/:id/messages",
    ok: { method: "GET", path: `/chats/${CHAT}/messages?limit=5`, auth: "access" },
    okStatus: 200,
  },
  {
    route: "DELETE /chats/:id/members/:profileId",
    ok: { method: "DELETE", path: `/chats/${CHAT}/members/${BOB}`, auth: "access" },
    okStatus: 404,
  },
  {
    route: "POST /internal/register-service",
    ok: {
      method: "POST",
      path: "/internal/register-service",
      auth: "internal",
      body: {
        serviceId: SERVICE_ID,
        keyId: SERVICE_KEY_ID,
        publicKeyJwk: ":jwk",
        allowedScopes: "chat:c2b",
      },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: "/internal/register-service",
      auth: "internal",
      body: { serviceId: "" },
    },
  },
  {
    route: "POST /internal/chats",
    ok: {
      method: "POST",
      path: "/internal/chats",
      auth: "service",
      scope: "chat:c2b",
      body: { memberProfileIds: [ALICE, BOB], createdByProfileId: ALICE, title: "c2b" },
    },
    okStatus: 201,
    bad: { method: "POST", path: "/internal/chats", auth: "service", scope: "chat:c2b", body: {} },
  },
  {
    route: "POST /internal/chats/:chatId/members",
    ok: {
      method: "POST",
      path: `/internal/chats/${C2B}/members`,
      auth: "service",
      scope: "chat:c2b",
      body: { profileId: CAROL },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: `/internal/chats/${C2B}/members`,
      auth: "service",
      scope: "chat:c2b",
      body: {},
    },
  },
  {
    route: "POST /internal/chats/:chatId/messages",
    ok: {
      method: "POST",
      path: `/internal/chats/${C2B}/messages`,
      auth: "service",
      scope: "chat:c2b",
      body: { senderProfileId: ALICE, body: "hello" },
    },
    okStatus: 201,
    bad: {
      method: "POST",
      path: `/internal/chats/${C2B}/messages`,
      auth: "service",
      scope: "chat:c2b",
      body: { body: "" },
    },
  },
  {
    route: "GET /internal/chats/:chatId/messages",
    ok: {
      method: "GET",
      path: `/internal/chats/${C2B}/messages?limit=5`,
      auth: "service",
      scope: "chat:c2b",
    },
    okStatus: 200,
    bad: {
      method: "GET",
      path: `/internal/chats/${C2B}/messages?limit=many`,
      auth: "service",
      scope: "chat:c2b",
    },
  },
  {
    route: "POST /internal/account-export",
    ok: {
      method: "POST",
      path: "/internal/account-export",
      auth: "arc",
      scope: "account:export",
      body: { account_id: "acc_k11", profile_ids: [ALICE] },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: "/internal/account-export",
      auth: "arc",
      scope: "account:export",
      body: { account_id: 1 },
    },
  },
  {
    route: "POST /internal/account-deletion-preview",
    ok: {
      method: "POST",
      path: "/internal/account-deletion-preview",
      auth: "arc",
      scope: "account:deletion-preview",
      body: { profileIds: [ALICE], deletesAt: 0 },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: "/internal/account-deletion-preview",
      auth: "arc",
      scope: "account:deletion-preview",
      body: { profileIds: "x" },
    },
  },
  {
    route: "POST /internal/account-deleted",
    ok: {
      method: "POST",
      path: "/internal/account-deleted",
      auth: "arc",
      scope: "account:erase",
      body: { accountId: "acc_k11", profileIds: [BOB] },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: "/internal/account-deleted",
      auth: "arc",
      scope: "account:erase",
      body: { accountId: "" },
    },
  },
  {
    route: "POST /internal/deletion-records/replay",
    ok: {
      method: "POST",
      path: "/internal/deletion-records/replay",
      auth: "replay",
      body: { since: NOW - 3_600_000, restoredAt: NOW - 60_000, run: NOW, dryRun: true },
    },
    okStatus: 200,
    bad: {
      method: "POST",
      path: "/internal/deletion-records/replay",
      auth: "replay",
      body: { dryRun: "yes" },
    },
  },
  {
    route: "DELETE /internal/service-keys/:keyId",
    ok: { method: "DELETE", path: `/internal/service-keys/${SERVICE_KEY_ID}`, auth: "internal" },
    okStatus: 200,
  },
  { route: "OPTIONS /", ok: { method: "OPTIONS", path: "/" }, okStatus: 204 },
  { route: "OPTIONS /*", ok: { method: "OPTIONS", path: "/chats/" }, okStatus: 204 },
];

interface Outcome {
  readonly route: string;
  readonly ok: number;
  readonly bad?: number;
}

async function send(mf: Miniflare, keys: Keys, call: Call, ids: Ids) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "cf-connecting-ip": "203.0.113.7",
  };
  if (call.auth === "access") headers.authorization = `Bearer ${await keys.access(ALICE)}`;
  if (call.auth === "arc") headers.authorization = await keys.arc(call.scope ?? "");
  if (call.auth === "service") headers.authorization = await keys.service(call.scope ?? "");
  if (call.auth === "internal") headers.authorization = `Bearer ${SERVICE_SECRET}`;
  if (call.auth === "replay") headers.authorization = `Bearer ${REPLAY_SECRET}`;
  const response = await mf.dispatchFetch(
    `https://zap.example.test${call.path.replace(CHAT, ids.chat).replace(C2B, ids.c2b)}`,
    {
      method: call.method,
      headers,
      ...(call.body === undefined
        ? {}
        : { body: JSON.stringify(call.body).replace('":jwk"', JSON.stringify(keys.serviceJwk)) }),
    },
  );
  return response;
}

interface Ids {
  chat: string;
  c2b: string;
}

async function runTable(mf: Miniflare, keys: Keys): Promise<Outcome[]> {
  const ids: Ids = { chat: "chat_missing", c2b: "chat_missing" };
  const outcomes: Outcome[] = [];
  for (const row of ROWS) {
    const ok = await send(mf, keys, row.ok, ids);
    const text = await ok.text();
    if (row.route === "POST /chats/" && ok.status === 201) ids.chat = JSON.parse(text).chat.id;
    if (row.route === "POST /internal/chats" && ok.status === 201)
      ids.c2b = JSON.parse(text).chatId;
    const bad = row.bad === undefined ? undefined : await send(mf, keys, row.bad, ids);
    await bad?.text();
    outcomes.push({ route: row.route, ok: ok.status, bad: bad?.status });
  }
  const unknown = await mf.dispatchFetch("https://zap.example.test/no-such-route");
  await unknown.text();
  outcomes.push({ route: "unknown path", ok: unknown.status });
  return outcomes;
}

const expected = (): Outcome[] => [
  ...ROWS.map((row) => ({
    route: row.route,
    ok: row.okStatus,
    bad: row.bad === undefined ? undefined : 422,
  })),
  { route: "unknown path", ok: 404 },
];

const report: Record<string, unknown> = {};

afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(join(ARTIFACTS, "k11.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe.each(["dev", "production"] as const)("zap-api's AOT bundle on workerd (%s)", (stage) => {
  const outdir = join(ARTIFACTS, `bundle-${stage}`);
  let built: BuiltWorker;
  let mf: Miniflare;
  let outcomes: Outcome[];

  beforeAll(async () => {
    built = buildZapApi(stage, outdir);
    const keys = await keysFor(varsOf(stage).issuer);
    mf = await boot(outdir, built, stage, keys);
    outcomes = await runTable(mf, keys);
    const code = readFileSync(join(outdir, built.main));
    report[stage] = {
      outcomes,
      bundleBytes: code.byteLength,
      bundleGzipBytes: gzipSync(code).byteLength,
    };
  }, 300_000);

  afterAll(async () => {
    await mf?.dispose();
  });

  test("K11: the Worker is booted with every name the stack binds", () => {
    expect(Object.keys(built.bindings).filter((name) => !served(stage).includes(name))).toEqual([]);
  });

  test("K11: the bundle is the one the provider's own diff built, the one a deploy uploads", () => {
    expect(built.built).toBe("diff");
  });

  test("K11: the AOT bundle is one module, so rolldown's own execution order splits no chunk", () => {
    expect(built.modules.filter((module) => !module.endsWith(".map"))).toEqual([built.main]);
  });

  test("K11: the table names every route the capture holds, no more and no fewer", () => {
    expect(ROWS.map((row) => row.route).toSorted()).toEqual([...built.routes]);
  });

  test("K11: every route answers its expected status, every validated route refuses bad input with 422, and an unknown path answers 404", () => {
    expect(outcomes).toEqual(expected());
  });

  test("K11: no route was compiled at runtime or drifted from its build", () => {
    const log = logs.join("");
    expect(RUNTIME_COMPILER.filter((line) => log.includes(line))).toEqual([]);
  });
});
