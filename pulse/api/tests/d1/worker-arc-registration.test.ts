import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { verifyArcToken } from "@shared/crypto";
import { exportKeyToJwk, importKeyFromJwk } from "@shared/crypto/jwk";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import {
  Miniflare,
  Response as MiniflareResponse,
  type Request as MiniflareRequest,
} from "miniflare";

/**
 * pulse-api's Worker on workerd, the bundle `wrangler deploy` uploads, keeping
 * its two outbound ARC keys registered with osn-api (`src/lib/worker-arc-keys.ts`).
 * osn-api is a stand-in behind Miniflare's outbound service: it registers keys
 * as `POST /graph/internal/register-service` does, serves the access-token
 * JWKS, and answers an ARC call only when the token's kid is one it accepted
 * and the token verifies against that key, as osn-api's ARC middleware does.
 *
 * Each case boots a fresh Miniflare, so a fresh isolate with no key registered.
 *
 * It ends by writing `e2e-artifacts/pulse-api-workerd/results.json`: per case,
 * each request's status and the registrations it sent, how the stand-in
 * answered each ARC call, and any other outbound call. No kid, token, secret
 * or time goes in it, so a rerun writes the same bytes.
 */

const HOOK_TIMEOUT_MS = 120_000;
setDefaultTimeout(60_000);

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const PACKAGE_ROOT = join(import.meta.dirname, "../..");
const ARTIFACT_DIR = join(REPO_ROOT, "e2e-artifacts", "pulse-api-workerd");

const OSN = "https://osn.example";
const PULSE = "https://api.pulse.example";
const SECRET = "pulse-workerd-e2e-internal-service-secret";
const SCOPES = "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write";
/** The leave-app key's life here, so a registration shows which key it is for. */
const LEAVE_APP_KEY_HOURS = 48;
const HOUR_S = 3_600;
/** `BLOCK_BUDGET_MS` in `src/lib/worker-arc-keys.ts`. */
const BLOCK_BUDGET_MS = 3_000;

interface WranglerToml {
  readonly compatibility_date: string;
  readonly compatibility_flags: string[];
}

const wrangler = Bun.TOML.parse(
  await Bun.file(join(PACKAGE_ROOT, "wrangler.toml")).text(),
) as WranglerToml;

type KeyName = "graph" | "leave-app";

interface Registration {
  readonly step: string;
  readonly key: KeyName;
  readonly kid: string;
  readonly serviceId: unknown;
  readonly allowedScopes: unknown;
  /** Seconds from when it arrived to the key's end. */
  readonly lifeSeconds: number;
  readonly bearer: boolean;
  readonly jwk: string;
  status?: number;
}

interface ArcCall {
  readonly step: string;
  readonly path: string;
  readonly kid: string | null;
  readonly verified: boolean;
}

interface Step {
  readonly step: string;
  readonly method: string;
  readonly path: string;
  /** 0 until the answer arrives. */
  status: number;
}

/** osn-api as pulse-api's Worker reaches it, recording each call. */
class OsnStandIn {
  readonly registrations: Registration[] = [];
  readonly arcCalls: ArcCall[] = [];
  readonly stray: string[] = [];
  /** Accepted kids and their public keys. */
  readonly accepted = new Map<string, CryptoKey>();
  /** Registrations held unanswered while `holding`, until each is released. */
  readonly held: { readonly key: KeyName; release(): void }[] = [];
  holding = false;
  /** The first this many registrations are refused with 503. */
  refuseFirst = 0;
  answered = 0;
  step = "";
  private readonly wakers: (() => void)[] = [];

  constructor(private readonly signer: AccessTokenSigner) {}

  /** Settles at the stand-in's next change: a registration held or answered. */
  changed(): Promise<void> {
    return new Promise((resolve) => this.wakers.push(resolve));
  }

  private notify(): void {
    for (const wake of this.wakers.splice(0)) wake();
  }

  async handle(request: MiniflareRequest): Promise<MiniflareResponse> {
    const url = new URL(request.url);
    const route = `${request.method} ${url.origin}${url.pathname}`;
    if (route === `POST ${OSN}/graph/internal/register-service`) return this.register(request);
    if (route === `GET ${OSN}/.well-known/jwks.json`) return this.jwks();
    if (route === `GET ${OSN}/graph/internal/connections`) {
      return this.arc(request, url.pathname, "graph:read", { connectionIds: [] });
    }
    if (route === `POST ${OSN}/internal/step-up/verify`) {
      return this.arc(request, url.pathname, "step-up:verify", { ok: false });
    }
    this.stray.push(route);
    return new MiniflareResponse("not found", { status: 404 });
  }

  private async register(request: MiniflareRequest): Promise<MiniflareResponse> {
    const body = (await request.json()) as Record<string, unknown>;
    const lifeSeconds = Number(body["expiresAt"]) - Math.floor(Date.now() / 1_000);
    const registration: Registration = {
      step: this.step,
      key: lifeSeconds > 36 * HOUR_S ? "leave-app" : "graph",
      kid: String(body["keyId"]),
      serviceId: body["serviceId"],
      allowedScopes: body["allowedScopes"],
      lifeSeconds,
      bearer: request.headers.get("authorization") === `Bearer ${SECRET}`,
      jwk: String(body["publicKeyJwk"]),
    };
    const index = this.registrations.push(registration) - 1;
    if (this.holding) {
      await new Promise<void>((release) => {
        this.held.push({ key: registration.key, release });
        this.notify();
      });
    }
    let status = 200;
    if (index < this.refuseFirst || !registration.bearer) status = 503;
    else this.accepted.set(registration.kid, await importKeyFromJwk(registration.jwk));
    registration.status = status;
    this.answered += 1;
    this.notify();
    return MiniflareResponse.json({ ok: status === 200 }, { status });
  }

  private async jwks(): Promise<MiniflareResponse> {
    const jwk = JSON.parse(await exportKeyToJwk(this.signer.publicKey)) as Record<string, unknown>;
    return MiniflareResponse.json({
      keys: [{ ...jwk, kid: "test-kid", alg: "ES256", use: "sig" }],
    });
  }

  private async arc(
    request: MiniflareRequest,
    path: string,
    scope: string,
    answer: unknown,
  ): Promise<MiniflareResponse> {
    const token = (request.headers.get("authorization") ?? "").replace(/^ARC /, "");
    const kid = kidOf(token);
    const key = kid === null ? undefined : this.accepted.get(kid);
    let verified = false;
    if (key) {
      verified = await verifyArcToken(token, key, "osn-api", scope, "pulse-api").then(
        () => true,
        () => false,
      );
    }
    this.arcCalls.push({ step: this.step, path, kid, verified });
    return verified
      ? MiniflareResponse.json(answer)
      : MiniflareResponse.json({ error: "unauthorized" }, { status: 401 });
  }
}

function kidOf(token: string): string | null {
  try {
    const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()) as {
      kid?: unknown;
    };
    return typeof header.kid === "string" ? header.kid : null;
  } catch {
    return null;
  }
}

let outdir: string;
let signer: AccessTokenSigner;
let mf: Miniflare | undefined;
let osn: OsnStandIn;
let steps: Step[];
const results: Record<string, unknown> = {};

beforeAll(async () => {
  outdir = await mkdtemp(join(tmpdir(), "pulse-api-workerd-build-"));
  // Wrangler's own bundle, as a deploy uploads it. wrangler compiles the
  // shell's NODE_ENV into the bundle and `bun test` sets it to `test`; a deploy
  // runs with none, which compiles `production`, so the child gets none.
  const { NODE_ENV: _unset, ...childEnv } = process.env;
  const build = Bun.spawnSync(
    ["bunx", "wrangler", "deploy", "--dry-run", "--env=", "--outdir", outdir],
    { cwd: PACKAGE_ROOT, env: childEnv, stdout: "pipe", stderr: "pipe" },
  );
  if (build.exitCode !== 0) throw new Error(`wrangler build failed: ${build.stderr.toString()}`);
  signer = await makeAccessTokenSigner();
}, HOOK_TIMEOUT_MS);

afterEach(async () => {
  await mf?.dispose();
  mf = undefined;
});

afterAll(async () => {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await writeFile(join(ARTIFACT_DIR, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  if (outdir) await rm(outdir, { recursive: true, force: true });
}, HOOK_TIMEOUT_MS);

/** A fresh isolate of the bundle, its outbound calls going to a fresh stand-in. */
async function boot(): Promise<void> {
  osn = new OsnStandIn(signer);
  steps = [];
  mf = new Miniflare({
    // Listed rather than `scriptPath`: the bundle holds one `import()` of a
    // computed specifier (`@shared/db-utils`' Bun-only driver, never reached
    // on workerd), which Miniflare refuses to follow when it walks the module.
    modulesRoot: outdir,
    modules: [{ type: "ESModule", path: join(outdir, "index.js") }],
    compatibilityDate: wrangler.compatibility_date,
    compatibilityFlags: wrangler.compatibility_flags,
    bindings: {
      OSN_ENV: "dev",
      OSN_API_URL: OSN,
      OSN_ISSUER_URL: OSN,
      OSN_JWKS_URL: `${OSN}/.well-known/jwks.json`,
      PULSE_CORS_ORIGIN: "https://pulse.example",
      INTERNAL_SERVICE_SECRET: SECRET,
      PULSE_LEAVE_ARC_KEY_TTL_HOURS: String(LEAVE_APP_KEY_HOURS),
    },
    d1Databases: { DB: "pulse-workerd-arc" },
    outboundService: (request: MiniflareRequest) => osn.handle(request),
  });
  await mf.ready;
}

interface CallOptions {
  readonly method?: "GET" | "DELETE";
  readonly bearer?: string;
  readonly body?: Readonly<Record<string, string>>;
}

/** Starts one request to the Worker as step `step`; settles with its status. */
function call(step: string, path: string, options: CallOptions = {}): Promise<number> {
  const method = options.method ?? "GET";
  osn.step = step;
  // Recorded in the order the requests start, so concurrent ones keep theirs.
  const entry: Step = { step, method, path, status: 0 };
  steps.push(entry);
  const headers = new Headers();
  if (options.bearer !== undefined) headers.set("authorization", `Bearer ${options.bearer}`);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  return mf!
    .dispatchFetch(`${PULSE}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
    .then(async (res) => {
      await res.arrayBuffer();
      entry.status = res.status;
      return res.status;
    });
}

/** Settles once `ready()` holds, checked at each change of the stand-in. */
async function until(what: string, ready: () => boolean, ms = 10_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms);
  });
  try {
    while (!ready()) {
      // eslint-disable-next-line no-await-in-loop -- one wait per change
      await Promise.race([osn.changed(), limit]);
    }
  } finally {
    clearTimeout(timer);
  }
}

const sentIn = (step: string) => osn.registrations.filter((r) => r.step === step);

/** What the artifact keeps of a case: no kid, token, secret or time. */
function record(name: string): void {
  const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);
  results[name] = {
    steps: steps.map(({ step, method, path, status }) => ({
      step,
      method,
      path,
      status,
      registrations: sentIn(step)
        .map((r) => ({
          key: r.key,
          status: r.status ?? null,
          serviceId: r.serviceId,
          scopes: r.allowedScopes === SCOPES ? "full union" : "other",
        }))
        .toSorted(byKey),
    })),
    arcCalls: osn.arcCalls.map(({ step, path, verified }) => ({ step, path, verified })),
    strayOutbound: osn.stray,
  };
}

/** Both outbound keys at work: each route below calls osn-api with one of them. */
async function callOsnWithBothKeys(): Promise<void> {
  const bearer = await signer.sign("usr_workerd_e2e", { issuer: OSN });
  // The graph key: an unverified token would make this route answer 502.
  expect(await call("graph call", "/close-friends/candidates", { bearer })).toBe(200);
  // The leave-app key: the route answers 403 either way (the stand-in never
  // confirms a step-up), so the stand-in's record is the proof.
  expect(
    await call("leave-app call", "/account", {
      method: "DELETE",
      bearer,
      body: { step_up_token: "workerd-e2e-step-up" },
    }),
  ).toBe(403);
  expect(osn.arcCalls.map(({ path, verified }) => ({ path, verified }))).toEqual([
    { path: "/graph/internal/connections", verified: true },
    { path: "/internal/step-up/verify", verified: true },
  ]);
}

describe("pulse-api on workerd keeps its two ARC keys registered with osn-api", () => {
  it("answers its first requests after registering both keys", async () => {
    await boot();
    osn.holding = true;
    // Each request notes how many registrations osn-api had answered when it got its own answer.
    const answeredAt: number[] = [];
    const first = call("first request", "/health").then((status) => {
      answeredAt.push(osn.answered);
      return status;
    });
    const concurrent = call("concurrent first request", "/health").then((status) => {
      answeredAt.push(osn.answered);
      return status;
    });

    await until("both registrations", () => osn.held.length === 2);
    for (const h of osn.held) h.release();
    expect(await first).toBe(200);
    expect(await concurrent).toBe(200);
    expect(answeredAt).toEqual([2, 2]);

    // Two registrations, one per key, each its own kid and the full scope union.
    expect(osn.registrations).toHaveLength(2);
    expect(osn.registrations.map((r) => r.key).toSorted()).toEqual(["graph", "leave-app"]);
    expect(new Set(osn.registrations.map((r) => r.kid)).size).toBe(2);
    for (const r of osn.registrations) {
      expect(r.serviceId).toBe("pulse-api");
      expect(r.allowedScopes).toBe(SCOPES);
      expect(r.bearer).toBe(true);
      expect(r.status).toBe(200);
      const hours = r.key === "graph" ? 24 : LEAVE_APP_KEY_HOURS;
      expect(Math.abs(r.lifeSeconds - hours * HOUR_S)).toBeLessThan(60);
      // eslint-disable-next-line no-await-in-loop -- two keys
      await expect(importKeyFromJwk(r.jwk)).resolves.toBeDefined();
    }

    await callOsnWithBothKeys();
    expect(osn.registrations).toHaveLength(2);
    expect(osn.stray).toEqual([]);
    record("first requests are answered after both keys register");
  });

  it.each<[string, KeyName]>([
    ["graph", "graph"],
    ["leave-app", "leave-app"],
  ])(
    "holds a first request while the other key is unregistered, answers it after the wait budget, and finishes that registration after the answer (%s key answered)",
    async (_, answered) => {
      await boot();
      osn.holding = true;

      const started = Date.now();
      const first = call("first request", "/health").then((status) => ({
        status,
        elapsed: Date.now() - started,
        answered: osn.answered,
      }));
      await until("both registrations", () => osn.held.length === 2);
      osn.held.find((h) => h.key === answered)!.release();

      // One key registered and the other not: the request goes ahead only
      // once the budget passes, its own timer started before either was sent.
      const result = await first;
      expect(result.status).toBe(200);
      expect(result.answered).toBe(1);
      expect(result.elapsed).toBeGreaterThanOrEqual(BLOCK_BUDGET_MS - 50);

      // The other registration finishes under the first request's waitUntil.
      osn.held.find((h) => h.key !== answered)!.release();
      await until("the second answer", () => osn.answered === 2);
      expect(await call("next request", "/health")).toBe(200);
      expect(sentIn("next request")).toEqual([]);

      await callOsnWithBothKeys();
      expect(osn.registrations).toHaveLength(2);
      expect(osn.stray).toEqual([]);
      record(
        `a request past the wait budget leaves its registration running (${answered} key answered)`,
      );
    },
  );

  it("sends a failed registration again on the next request, then calls osn-api with a kid it accepted", async () => {
    await boot();
    osn.refuseFirst = 2;

    expect(await call("request 1", "/health")).toBe(200);
    expect(
      sentIn("request 1")
        .map((r) => [r.key, r.status])
        .toSorted(),
    ).toEqual([
      ["graph", 503],
      ["leave-app", 503],
    ]);

    expect(await call("request 2", "/health")).toBe(200);
    expect(
      sentIn("request 2")
        .map((r) => [r.key, r.status])
        .toSorted(),
    ).toEqual([
      ["graph", 200],
      ["leave-app", 200],
    ]);

    expect(await call("request 3", "/health")).toBe(200);
    expect(sentIn("request 3")).toEqual([]);

    await callOsnWithBothKeys();
    const refused = new Set(sentIn("request 1").map((r) => r.kid));
    for (const { kid } of osn.arcCalls) {
      expect(osn.accepted.has(kid!)).toBe(true);
      expect(refused.has(kid!)).toBe(false);
    }
    expect(osn.stray).toEqual([]);
    record("a failed registration is sent again on the next request");
  });
});
