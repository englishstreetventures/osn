import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  FREEZE_MIGRATION,
  migrationFiles,
  migrationHash,
  type MigrationSources,
} from "../src/migrations";
import {
  adoptedWorkerOf,
  countLedger,
  declaredRule,
  judgeLive,
  lostSecrets,
  readProductionLive,
  runReadLiveCli,
  type AdoptedResources,
  type LedgerCounts,
  type LiveState,
  type LiveWorker,
} from "../src/production-live";
import { tierSecrets } from "../src/secrets/inventory";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`;

/** Production's one lifecycle rule on cire's buckets, as declared. */
const ABORT_RULE = {
  id: "Default Multipart Abort Rule",
  enabled: true,
  prefix: "",
  abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 604800 } },
};

const ADOPTED: AdoptedResources = {
  workers: {
    CireApi: {
      name: "cire-api-production",
      worker: "cire-api",
      crons: ["0 4 * * *"],
      durableObjects: { REALTIME_HUB: "TopicHub" },
      envNames: ["OSN_ENV", "DB", "REALTIME_HUB"],
      previews: false,
      observability: {
        logs: true,
        headSamplingRate: 1,
        redactQueryString: true,
        traces: { enabled: false },
        invocationLogs: false,
        issues: true,
      },
    },
  },
  databases: { CireDb: { name: "cire-db", readReplication: "auto", migrations: null } },
  buckets: {
    CireAssets: {
      name: "cire-assets",
      lifecycleRules: [declaredRule(ABORT_RULE)],
      cors: [],
      publicAccess: false,
      domains: [],
    },
  },
};

const ok = (result: unknown, resultInfo?: unknown) =>
  Response.json({ success: true, errors: [], messages: [], result, result_info: resultInfo });
const failed = (status: number, code: number) =>
  Response.json({ success: false, errors: [{ code, message: "no" }], result: null }, { status });

/** Every secret cire-api must hold on production, live. */
const REQUIRED = tierSecrets("cire-api", "production").secrets;

/**
 * A scripted Cloudflare API holding cire's adopted resources as production has
 * them. `query`, when given, answers each POST to cire-db's `/query`, by SQL.
 */
function scripted(
  overrides: Readonly<Record<string, () => Response>> = {},
  query?: (sql: string) => Response,
) {
  const calls: string[] = [];
  const queries: string[] = [];
  const routes: Record<string, () => Response> = {
    "/workers/scripts/cire-api-production/settings": () =>
      ok({
        observability: {
          enabled: true,
          logs: { enabled: true, invocation_logs: false },
          traces: { enabled: false },
          redact_query_string: true,
        },
      }),
    "/workers/scripts/cire-api-production/secrets": () =>
      ok([...REQUIRED, "UPSTASH_REDIS_REST_URL"].map((name) => ({ name, type: "secret_text" }))),
    "/workers/scripts/cire-api-production/schedules": () =>
      ok({ schedules: [{ cron: "0 4 * * *" }] }),
    "/workers/domains?service=cire-api-production": () =>
      ok([
        {
          hostname: "api.cireweddings.com",
          service: "cire-api-production",
          previews_enabled: null,
        },
      ]),
    "/workers/durable_objects/namespaces?page=1&per_page=1000": () =>
      ok([
        { id: "n1", class: "TopicHub", script: "cire-api-production", use_sqlite: true },
        { id: "n2", class: "CoordinationStore", script: "osn-api-production", use_sqlite: true },
      ]),
    "/d1/database?name=cire-db&page=1&per_page=100": () =>
      ok([
        { uuid: "u-dev", name: "cire-db-dev" },
        { uuid: "u-prod", name: "cire-db" },
      ]),
    "/d1/database/u-prod": () => ok({ uuid: "u-prod", read_replication: { mode: "auto" } }),
    "/r2/buckets/cire-assets": () => ok({ name: "cire-assets" }),
    "/r2/buckets/cire-assets/lifecycle": () =>
      ok({
        rules: [
          {
            id: "Default Multipart Abort Rule",
            enabled: true,
            conditions: { prefix: "" },
            abortMultipartUploadsTransition: { condition: { maxAge: 604800, type: "Age" } },
          },
        ],
      }),
    "/r2/buckets/cire-assets/cors": () => failed(404, 10059),
    "/r2/buckets/cire-assets/domains/managed": () =>
      ok({ bucketId: "b", domain: "pub-x.r2.dev", enabled: false }),
    "/r2/buckets/cire-assets/domains/custom": () => ok({ domains: [] }),
    ...overrides,
  };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = request.url;
    calls.push(url);
    if (
      request.method === "POST" &&
      query !== undefined &&
      url === `${API}/d1/database/u-prod/query`
    ) {
      const { sql } = (await request.json()) as { readonly sql: string };
      queries.push(sql);
      return query(sql);
    }
    if (request.method !== "GET") return failed(405, 0);
    const route = routes[url.slice(API.length)];
    return route === undefined ? failed(404, 0) : route();
  }) as unknown as typeof fetch;
  return { fetch: fetcher, calls, queries };
}

const api = (fetcher: typeof fetch) => ({
  account: ACCOUNT,
  token: "token-value",
  fetch: fetcher,
  sleep: async () => undefined,
});

describe("LR1: the live read reads each adopted resource as the provider would", () => {
  test("reads names and settings only, defaulting as the provider does", async () => {
    const live = await readProductionLive(ADOPTED, api(scripted().fetch));
    expect(live.workers.CireApi).toEqual({
      exists: true,
      secrets: [...REQUIRED, "UPSTASH_REDIS_REST_URL"].toSorted(),
      crons: ["0 4 * * *"],
      durableObjectClasses: ["TopicHub"],
      // A null previews flag reads as off.
      domains: [{ hostname: "api.cireweddings.com", previews: false }],
      observability: expect.objectContaining({ enabled: true }),
    });
    // Only the exact name counts among the databases the name filter lists.
    expect(live.databases.CireDb).toEqual({ exists: true, readReplication: "auto" });
    // No CORS configuration reads as none.
    expect(live.buckets.CireAssets).toEqual({
      exists: true,
      lifecycleRules: [declaredRule(ABORT_RULE)],
      corsRules: 0,
      managedDomain: false,
      customDomains: [],
    });
  });

  test("LR2: a Worker, database or bucket that does not exist reads as absent", async () => {
    const live = await readProductionLive(
      ADOPTED,
      api(
        scripted({
          "/workers/scripts/cire-api-production/settings": () => failed(404, 10007),
          "/d1/database?name=cire-db&page=1&per_page=100": () =>
            ok([{ uuid: "u", name: "cire-db-dev" }]),
          "/r2/buckets/cire-assets": () => failed(404, 10006),
        }).fetch,
      ),
    );
    expect(live.workers.CireApi?.exists).toBe(false);
    expect(live.databases.CireDb).toEqual({ exists: false, readReplication: "disabled" });
    expect(live.buckets.CireAssets?.exists).toBe(false);
  });

  // A full page means another may follow: a class or a database listed past
  // the first page is still found, so the adoption check sees every class.
  test("LR5: reads every page of Durable Object namespaces and of databases the name filter lists", async () => {
    const others = (count: number, make: (i: number) => Record<string, string>) =>
      Array.from({ length: count }, (_, i) => make(i));
    const paged = scripted({
      "/workers/durable_objects/namespaces?page=1&per_page=1000": () =>
        ok(others(1000, (i) => ({ id: `o${i}`, class: `Other${i}`, script: "elsewhere" }))),
      "/workers/durable_objects/namespaces?page=2&per_page=1000": () =>
        ok([
          { id: "n1", class: "TopicHub", script: "cire-api-production" },
          { id: "n3", class: "OldHub", script: "cire-api-production" },
        ]),
      "/d1/database?name=cire-db&page=1&per_page=100": () =>
        ok(others(100, (i) => ({ uuid: `u${i}`, name: `cire-db-copy-${i}` }))),
      "/d1/database?name=cire-db&page=2&per_page=100": () =>
        ok([{ uuid: "u-prod", name: "cire-db" }]),
    });
    const live = await readProductionLive(ADOPTED, api(paged.fetch));
    expect(live.workers.CireApi?.durableObjectClasses.toSorted()).toEqual(["OldHub", "TopicHub"]);
    expect(live.databases.CireDb).toEqual({ exists: true, readReplication: "auto" });
    // A short page ends the listing: no third page is asked for.
    expect(paged.calls.filter((url) => url.includes("page=3"))).toEqual([]);
  });

  // Cloudflare may serve fewer per page than asked: the page count it reports
  // decides, so a class on a later page is still found.
  test("LR6: follows the page count Cloudflare reports, whatever page size it served", async () => {
    const paged = scripted({
      "/workers/durable_objects/namespaces?page=1&per_page=1000": () =>
        ok(
          Array.from({ length: 100 }, (_, i) => ({ id: `o${i}`, class: `Other${i}`, script: "x" })),
          { page: 1, per_page: 100, total_pages: 2 },
        ),
      "/workers/durable_objects/namespaces?page=2&per_page=1000": () =>
        ok([{ id: "n3", class: "OldHub", script: "cire-api-production" }], {
          page: 2,
          per_page: 100,
          total_pages: 2,
        }),
    });
    const live = await readProductionLive(ADOPTED, api(paged.fetch));
    expect(live.workers.CireApi?.durableObjectClasses).toEqual(["OldHub"]);
  });

  test("LR3: a database with no read replication setting reads as disabled, as the provider reads it", async () => {
    const live = await readProductionLive(
      ADOPTED,
      api(
        scripted({ "/d1/database/u-prod": () => ok({ uuid: "u-prod", read_replication: null }) })
          .fetch,
      ),
    );
    expect(live.databases.CireDb?.readReplication).toBe("disabled");
  });

  test("LR4: a refused read or three failed tries throws, naming no account id", async () => {
    const forbidden = scripted({
      "/workers/scripts/cire-api-production/secrets": () => failed(403, 10000),
    });
    await expect(readProductionLive(ADOPTED, api(forbidden.fetch))).rejects.toThrow(/answered 403/);
    const down = scripted({
      "/r2/buckets/cire-assets/lifecycle": () => new Response("busy", { status: 503 }),
    });
    const error = await readProductionLive(ADOPTED, api(down.fetch)).catch((e: unknown) => e);
    expect(String(error)).toContain("failed three times");
    expect(String(error)).not.toContain(ACCOUNT);
    expect(down.calls.filter((url) => url.endsWith("/lifecycle"))).toHaveLength(3);
  });
});

/** A live state matching ADOPTED exactly. */
const matching = (): LiveState => ({
  workers: {
    CireApi: {
      exists: true,
      secrets: [...REQUIRED],
      crons: ["0 4 * * *"],
      durableObjectClasses: ["TopicHub"],
      domains: [{ hostname: "api.cireweddings.com", previews: false }],
      observability: {
        enabled: true,
        logs: { enabled: true, invocation_logs: false },
        traces: { enabled: false },
        redact_query_string: true,
      },
    },
  },
  databases: { CireDb: { exists: true, readReplication: "auto" } },
  buckets: {
    CireAssets: {
      exists: true,
      lifecycleRules: [declaredRule(ABORT_RULE)],
      corsRules: 0,
      managedDomain: false,
      customDomains: [],
    },
  },
});

const withWorker = (live: LiveState, worker: Partial<LiveWorker>): LiveState => ({
  ...live,
  workers: { CireApi: { ...live.workers.CireApi!, ...worker } },
});

const ALL = new Set(["CireApi", "CireDb", "CireAssets"]);

describe("LJ: the guard's judgement of the live state", () => {
  test("LJ1: live state equal to the declaration passes, adopting or not", () => {
    expect(judgeLive({ adopted: ADOPTED, live: matching(), adopting: ALL })).toEqual({
      refusals: [],
      notices: [],
    });
    expect(judgeLive({ adopted: ADOPTED, live: matching(), adopting: new Set() }).refusals).toEqual(
      [],
    );
  });

  test("LJ2: an adopted resource that does not exist live is refused on every release", () => {
    const live = matching();
    const gone: LiveState = {
      workers: { CireApi: { ...live.workers.CireApi!, exists: false } },
      databases: { CireDb: { exists: false, readReplication: "disabled" } },
      buckets: { CireAssets: { ...live.buckets.CireAssets!, exists: false } },
    };
    const refused = judgeLive({ adopted: ADOPTED, live: gone, adopting: new Set() }).refusals;
    expect(refused).toHaveLength(3);
    expect(refused.join("\n")).toContain("no Worker cire-api-production exists live");
    expect(refused.join("\n")).toContain("no D1 database cire-db exists live");
    expect(refused.join("\n")).toContain("no R2 bucket cire-assets exists live");
    // A resource the read did not cover is refused too.
    expect(
      judgeLive({
        adopted: ADOPTED,
        live: { workers: {}, databases: {}, buckets: {} },
        adopting: ALL,
      }).refusals,
    ).toHaveLength(3);
  });

  test("LJ3: a missing required secret or a forbidden one present is refused on every release, naming it; an unknown one is kept and listed", () => {
    const [first] = REQUIRED;
    const live = withWorker(matching(), {
      secrets: [
        ...REQUIRED.filter((name) => name !== first),
        "RESEND_API_URL",
        "UPSTASH_REDIS_REST_URL",
      ],
    });
    const judged = judgeLive({ adopted: ADOPTED, live, adopting: new Set() });
    expect(judged.refusals).toEqual([
      `cire-api-production lacks secrets it needs on production: ${first}; set each on the Worker (wrangler secret put) before releasing`,
      "cire-api-production holds secrets it must not: RESEND_API_URL; delete each with wrangler secret delete before releasing",
    ]);
    expect(judged.notices).toEqual([
      "cire-api-production keeps live secrets the inventory does not list: UPSTASH_REDIS_REST_URL",
    ]);
  });

  test("LJ4: a declared var or binding named like a live secret is refused: the upload would replace the secret", () => {
    const live = withWorker(matching(), { secrets: [...REQUIRED, "OSN_ENV"] });
    expect(judgeLive({ adopted: ADOPTED, live, adopting: new Set() }).refusals).toContain(
      "cire-api-production declares vars or bindings named like its live secrets, which the upload would replace: OSN_ENV",
    );
  });

  // The provider adds its own plain-text vars to every upload, and ASSETS to a
  // Worker with static assets; a live secret of one of those names is replaced too.
  test("LJ4b: the names the provider adds to every upload count as declared", () => {
    const declared = {
      name: "cire-invites",
      worker: "cire-invites" as const,
      crons: [],
      vars: {},
      bindings: {},
      observability: ADOPTED.workers.CireApi!.observability,
    };
    const PROVIDER = [
      "ALCHEMY_CLOUDFLARE_ACCOUNT_ID",
      "ALCHEMY_PHASE",
      "ALCHEMY_STACK_NAME",
      "ALCHEMY_STAGE",
      "ALCHEMY_WORKER_NAME",
    ];
    expect(adoptedWorkerOf({ ...declared, assets: null }).envNames).toEqual(PROVIDER);
    expect(adoptedWorkerOf({ ...declared, assets: { directory: "dist/client" } }).envNames).toEqual(
      ["ASSETS", ...PROVIDER].toSorted(),
    );
    const live = withWorker(matching(), { secrets: [...REQUIRED, "ALCHEMY_STAGE"] });
    const adopted: AdoptedResources = {
      ...ADOPTED,
      workers: {
        CireApi: {
          ...ADOPTED.workers.CireApi!,
          envNames: adoptedWorkerOf({ ...declared, assets: null }).envNames,
        },
      },
    };
    expect(judgeLive({ adopted, live, adopting: new Set() }).refusals).toContain(
      "cire-api-production declares vars or bindings named like its live secrets, which the upload would replace: ALCHEMY_STAGE",
    );
  });

  test("LJ5: while adopting, a cron, Durable Object class, read replication or bucket difference is refused; once adopted, only the class is, and the cron is listed", () => {
    const live: LiveState = {
      workers: {
        CireApi: {
          ...matching().workers.CireApi!,
          crons: ["0 4 * * *", "*/5 * * * *"],
          durableObjectClasses: ["TopicHub", "OldHub"],
        },
      },
      databases: { CireDb: { exists: true, readReplication: "disabled" } },
      buckets: {
        CireAssets: {
          exists: true,
          lifecycleRules: [],
          corsRules: 1,
          managedDomain: true,
          customDomains: ["assets.cireweddings.com"],
        },
      },
    };
    const refused = judgeLive({ adopted: ADOPTED, live, adopting: ALL }).refusals.join("\n");
    expect(refused).toContain(
      "live cron schedule [0 4 * * *, */5 * * * *] differs from the declared [0 4 * * *]",
    );
    expect(refused).toContain("hosts Durable Object classes no declared binding names: OldHub");
    expect(refused).toContain("cire-db's read replication is disabled live and auto declared");
    expect(refused).toContain(
      "cire-assets: its lifecycle rules, its CORS rules, its r2.dev access, its custom domains differ live",
    );
    // A class no declared binding names is deleted by any upload, adopting or
    // not: a binding taken out of a declaration after the first release.
    const adopted = judgeLive({ adopted: ADOPTED, live, adopting: new Set() });
    expect(adopted.refusals).toEqual([
      "cire-api-production hosts Durable Object classes no declared binding names: OldHub; the deploy would delete each, with its storage",
    ]);
    expect(adopted.notices.join("\n")).toContain(
      "live cron schedule [0 4 * * *, */5 * * * *] differs from the declared [0 4 * * *]; the deploy replaces it",
    );
    const classesOnly = withWorker(matching(), { durableObjectClasses: ["TopicHub"] });
    expect(
      judgeLive({ adopted: ADOPTED, live: classesOnly, adopting: new Set() }).refusals,
    ).toEqual([]);
  });

  test("LJ6: a custom domain whose previews flag differs is listed while adopting and refused otherwise", () => {
    const live = withWorker(matching(), {
      domains: [{ hostname: "api.cireweddings.com", previews: true }],
    });
    const adopting = judgeLive({ adopted: ADOPTED, live, adopting: new Set(["CireDb"]) });
    expect(adopting.refusals).toEqual([]);
    expect(adopting.notices.join("\n")).toContain("detaches it and attaches it again");
    expect(
      judgeLive({ adopted: ADOPTED, live, adopting: new Set() }).refusals.join("\n"),
    ).toContain("change it in the Cloudflare dashboard first");
  });

  test("LJ7: a lifecycle rule read in another key order or with absent fields equals its declaration", () => {
    const live: LiveState = {
      ...matching(),
      buckets: {
        CireAssets: {
          ...matching().buckets.CireAssets!,
          lifecycleRules: [
            {
              prefix: "",
              abortMultipartUploadsTransition: { condition: { maxAge: 604800, type: "Age" } },
              enabled: true,
              id: "Default Multipart Abort Rule",
            },
          ],
        },
      },
    };
    expect(judgeLive({ adopted: ADOPTED, live, adopting: ALL }).refusals).toEqual([]);
  });

  test("LJ8: an observability difference is listed while adopting, never refused", () => {
    const live = withWorker(matching(), { observability: null });
    const judged = judgeLive({ adopted: ADOPTED, live, adopting: ALL });
    expect(judged.refusals).toEqual([]);
    expect(judged.notices.join("\n")).toContain("observability changes from [none]");
  });
});

describe("LS: the check after a deploy", () => {
  test("LS1: a secret name live before the deploy and gone after it is named", () => {
    const before = withWorker(matching(), { secrets: [...REQUIRED, "CIRE_OPS_EMAIL"] });
    expect(lostSecrets(before, matching())).toEqual(["CireApi: CIRE_OPS_EMAIL"]);
    expect(lostSecrets(matching(), before)).toEqual([]);
  });

  test("LS2: read-live with --kept exits 1 naming a lost secret, 0 when every one is kept, and writes the state either way", async () => {
    const dir = mkdtempSync(join(tmpdir(), "read-live-"));
    const before = join(dir, "before.json");
    const after = join(dir, "after.json");
    const env = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "token-value" };
    const run = async (argv: string[], fetcher = scripted().fetch) => {
      const out: string[] = [];
      const code = await runReadLiveCli({
        adopted: ADOPTED,
        argv,
        env,
        fetch: fetcher,
        sleep: async () => undefined,
        out: (text) => out.push(text),
      });
      return { code, out: out.join("") };
    };
    expect((await run(["--", "--out", before])).code).toBe(0);
    const kept = await run(["--out", after, "--kept", before]);
    expect(kept.code).toBe(0);
    expect(kept.out).toContain("Every secret live before the deploy is live after it.");
    const dropped = scripted({
      "/workers/scripts/cire-api-production/secrets": () =>
        ok(REQUIRED.map((name) => ({ name, type: "secret_text" }))),
    });
    const lost = await run(["--out", after, "--kept", before], dropped.fetch);
    expect(lost.code).toBe(1);
    expect(lost.out).toContain("CireApi: UPSTASH_REDIS_REST_URL");
    expect(JSON.parse(readFileSync(after, "utf8"))).toHaveProperty("workers.CireApi.exists", true);
    // Nothing printed is a value: the token never appears.
    expect(lost.out + kept.out).not.toContain("token-value");
    // After a deploy it reads secret names alone: a failing bucket or
    // database read cannot fail the check, and no other path is asked.
    const narrow = scripted({ "/r2/buckets/cire-assets": () => failed(403, 10000) });
    expect((await run(["--out", after, "--kept", before], narrow.fetch)).code).toBe(0);
    expect(
      narrow.calls.filter(
        (url) => !/\/workers\/scripts\/cire-api-production\/(settings|secrets)$/.test(url),
      ),
    ).toEqual([]);
  });

  test("LS3: a bad argument, a missing credential or a failed read exits 2, naming no account", async () => {
    const dir = mkdtempSync(join(tmpdir(), "read-live-"));
    const out: string[] = [];
    const base = {
      adopted: ADOPTED,
      fetch: scripted().fetch,
      sleep: async () => undefined,
      out: (text: string) => out.push(text),
    };
    const env = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "token-value" };
    expect(await runReadLiveCli({ ...base, argv: [], env })).toBe(2);
    expect(
      await runReadLiveCli({ ...base, argv: ["--out", join(dir, "a.json"), "--kept"], env }),
    ).toBe(2);
    expect(await runReadLiveCli({ ...base, argv: ["--out", join(dir, "a.json")], env: {} })).toBe(
      2,
    );
    // A --kept file that is not a state read-live wrote, after a good read.
    for (const kept of ["not json", "{}", '{"workers":{"CireApi":{}}}']) {
      writeFileSync(join(dir, "bad.json"), kept);
      expect(
        await runReadLiveCli({
          ...base,
          argv: ["--out", join(dir, "a.json"), "--kept", join(dir, "bad.json")],
          env,
        }),
      ).toBe(2);
    }
    expect(out.join("")).toContain("is not a state read-live wrote");
    const failing = scripted({ "/r2/buckets/cire-assets": () => failed(403, 10000) });
    expect(
      await runReadLiveCli({
        ...base,
        fetch: failing.fetch,
        argv: ["--out", join(dir, "a.json")],
        env,
      }),
    ).toBe(2);
    expect(out.join("")).not.toContain(ACCOUNT);
  });
});

/**
 * A cire-shaped pair of migrations directories: the live baseline and later
 * files, and an archive whose names a production ledger also holds.
 */
function migrationSources(): Required<Omit<MigrationSources, "longLived">> {
  const root = mkdtempSync(join(tmpdir(), "ledger-"));
  const source = join(root, "migrations");
  const archive = join(root, "migrations-archive");
  mkdirSync(source);
  mkdirSync(archive);
  for (const [name, sql] of [
    ["0001_initial.sql", "CREATE TABLE weddings (id TEXT);\n"],
    ["0082_live.sql", "ALTER TABLE weddings ADD COLUMN a TEXT;\n"],
    ["20261021132850_late.sql", "CREATE INDEX w_a ON weddings (a);\n"],
    ["20261101000000_new.sql", "ALTER TABLE weddings ADD COLUMN b TEXT;\n"],
  ] as const) {
    writeFileSync(join(source, name), sql);
  }
  for (const name of ["0001_initial.sql", "0002_two.sql", "0010_ten.sql"]) {
    writeFileSync(join(archive, name), "DROP TABLE weddings;\n");
  }
  return { source, archive, freeze: true };
}

/** Everything production's ledger held when Wrangler last migrated it. */
const WRANGLER_LEDGER = [
  "0001_initial.sql",
  "0002_two.sql",
  "0010_ten.sql",
  "0082_live.sql",
  "20261021132850_late.sql",
];

const counted = (input: {
  readonly wrangler?: readonly string[] | null;
  readonly alchemy?: readonly { readonly name: string; readonly hash: string | null }[] | null;
  readonly present?: readonly string[];
  readonly objects?: number | null;
}) => {
  const files = migrationFiles(migrationSources());
  const present = input.present ?? [
    ...(input.wrangler === null ? [] : ["d1_migrations"]),
    ...(input.alchemy === undefined || input.alchemy === null ? [] : ["__alchemy_migrations"]),
  ];
  return countLedger({
    present,
    wrangler: input.wrangler === undefined ? WRANGLER_LEDGER : input.wrangler,
    alchemy: input.alchemy ?? null,
    objects: input.objects ?? null,
    files,
  });
};

/**
 * A database nothing has migrated, handed a chain with no archive (as a new
 * database is): no ledger row, and `objects` schema objects of its own.
 * `present` names the ledger table a failed first build leaves, Alchemy's,
 * empty; none by default.
 */
const emptyLedger = (objects: number | null = 0, present: readonly string[] = []) =>
  countLedger({
    present,
    wrangler: null,
    alchemy: present.includes("__alchemy_migrations") ? [] : null,
    objects,
    files: migrationFiles({ source: migrationSources().source }),
  });

/** The Alchemy ledger a clean conversion of `names` leaves: each row hashed as the local file. */
const converted = (names: readonly string[]) => {
  const files = migrationFiles(migrationSources());
  return names.map((name) => ({
    name,
    hash: migrationHash(files.find((file) => file.name === name)?.sql ?? ""),
  }));
};

describe("LL: the live read of a database's migration ledger", () => {
  test("LL2: counts rows, matches, files to apply, and the ones the chain was applied without", () => {
    // Production before the conversion: everything Wrangler applied matches,
    // and the file merged since and the freeze are to apply.
    expect(counted({})).toEqual({
      table: "d1_migrations",
      foreign: 0,
      frozen: false,
      rows: 5,
      duplicates: 0,
      matched: 5,
      unmatched: 0,
      rewritten: 0,
      pending: 2,
      skipped: 0,
      late: 0,
      wranglerRows: 5,
      frozenMissing: 0,
      thawed: false,
      objects: null,
    } satisfies LedgerCounts);
    // An archived name the ledger lacks: the placeholder would refuse, so it counts as skipped.
    expect(
      counted({ wrangler: WRANGLER_LEDGER.filter((name) => name !== "0002_two.sql") }),
    ).toMatchObject({ pending: 3, skipped: 1, late: 0 });
    // A numbered live file missing behind a later applied one: the chain went on without it.
    expect(
      counted({ wrangler: WRANGLER_LEDGER.filter((name) => name !== "0082_live.sql") }),
    ).toMatchObject({ pending: 3, skipped: 1, late: 0 });
    // A timestamped file merged late, behind a newer applied one: listed, not skipped.
    expect(
      counted({
        wrangler: [
          ...WRANGLER_LEDGER.filter((name) => name !== "20261021132850_late.sql"),
          "20261101000000_new.sql",
        ],
      }),
    ).toMatchObject({ pending: 2, skipped: 0, late: 1 });
    // A ledger holding the baseline alone: every archived name is missing.
    expect(counted({ wrangler: ["0001_initial.sql"] })).toMatchObject({ skipped: 2 });
    // A row that names no file, and one recorded twice.
    expect(
      counted({ wrangler: [...WRANGLER_LEDGER, "0050_stray.sql", "0082_live.sql"] }),
    ).toMatchObject({ rows: 7, duplicates: 1, matched: 5, unmatched: 1 });
  });

  test("LL3: with both ledgers, counts Wrangler's names Alchemy's lacks, and Alchemy's rows whose file changed", () => {
    const clean = converted([...WRANGLER_LEDGER, FREEZE_MIGRATION.name]);
    expect(
      counted({
        alchemy: clean,
        present: ["d1_migrations", "__alchemy_migrations", "d1_migrations_frozen"],
      }),
    ).toMatchObject({
      table: "__alchemy_migrations",
      frozen: true,
      rows: 6,
      matched: 6,
      pending: 1,
      wranglerRows: 5,
      frozenMissing: 0,
      rewritten: 0,
    });
    // A conversion that copied part of Wrangler's ledger.
    expect(counted({ alchemy: clean.filter((row) => row.name !== "0010_ten.sql") })).toMatchObject({
      frozenMissing: 1,
      skipped: 1,
    });
    // A file whose bytes changed after Alchemy recorded it: a squash, or a rewrite.
    expect(
      counted({
        alchemy: clean.map((row) =>
          row.name === "0082_live.sql"
            ? { name: row.name, hash: migrationHash("something else") }
            : row,
        ),
      }),
    ).toMatchObject({ rewritten: 1 });
    // An empty Alchemy ledger beside Wrangler's: a first conversion that read none of it.
    expect(counted({ alchemy: [] })).toMatchObject({
      table: "__alchemy_migrations",
      rows: 0,
      wranglerRows: 5,
      frozenMissing: 5,
    });
  });

  test("LL10: the trigger counts as thawed only when Alchemy's ledger records the freeze and the trigger is gone", () => {
    const clean = converted([...WRANGLER_LEDGER, FREEZE_MIGRATION.name]);
    const both = ["d1_migrations", "__alchemy_migrations"];
    // Converted and frozen.
    expect(counted({ alchemy: clean, present: [...both, "d1_migrations_frozen"] })).toMatchObject({
      frozen: true,
      thawed: false,
    });
    // The freeze recorded, its trigger dropped: nothing would put it back.
    expect(counted({ alchemy: clean, present: both })).toMatchObject({
      frozen: false,
      thawed: true,
    });
    // The freeze not yet recorded: the migrate step applies it, trigger and row together.
    expect(counted({ alchemy: converted(WRANGLER_LEDGER), present: both })).toMatchObject({
      frozen: false,
      thawed: false,
      pending: 2,
    });
    // Wrangler's ledger alone, frozen: Alchemy's ledger was there once and is gone.
    expect(counted({ present: ["d1_migrations", "d1_migrations_frozen"] })).toMatchObject({
      table: "d1_migrations",
      frozen: true,
      thawed: false,
    });
  });

  test("LL6: a drizzle or Prisma ledger, which Alchemy would read first, is counted", () => {
    expect(
      counted({ present: ["d1_migrations", "__drizzle_migrations", "_prisma_migrations"] }),
    ).toMatchObject({ foreign: 2 });
    expect(counted({ wrangler: null, present: [] })).toMatchObject({
      table: "none",
      rows: 0,
      pending: 7,
    });
  });

  /** A new database's `/query`: no ledger table, and `counts` the rows its schema object count answers. */
  const emptyDatabase =
    (counts: readonly unknown[] = [{ objects: 0 }]) =>
    (sql: string): Response =>
      sql.includes("count(*)")
        ? d1(counts)
        : sql.includes("FROM sqlite_master")
          ? d1([])
          : failed(400, 7500);

  test("LL11: with no ledger table, counts the schema objects SQLite's and Cloudflare's own names aside, by prefix and never by LIKE", async () => {
    const fake = scripted({}, emptyDatabase());
    const live = await readProductionLive(migrated(migrationSources()), api(fake.fetch));
    expect(live.databases.CireDb?.ledger).toMatchObject({ table: "none", rows: 0, objects: 0 });
    expect(fake.queries).toEqual([
      "SELECT type, name FROM sqlite_master WHERE name IN ('d1_migrations', '__alchemy_migrations', '__drizzle_migrations', '_prisma_migrations', 'd1_migrations_frozen')",
      "SELECT count(*) AS objects FROM sqlite_master WHERE substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_' AND name <> '__alchemy_migrations'",
    ]);
    // `_` is a wildcard in LIKE and LIKE ignores case, so it would skip a user table named `scfg`.
    for (const sql of fake.queries) expect(sql).not.toMatch(/\bLIKE\b/i);
    // A ledger table present: the count is not read, and the counts say so.
    const ledgered = scripted({}, wranglerLedger);
    const read = await readProductionLive(migrated(migrationSources()), api(ledgered.fetch));
    expect(read.databases.CireDb?.ledger?.objects).toBeNull();
    expect(ledgered.queries.some((sql) => sql.includes("count(*)"))).toBe(false);
  });

  test("LL14: with Alchemy's ledger alone and no row in it, counts the schema objects after the ledger, that empty table aside; with a row, counts none", async () => {
    const alchemyOnly =
      (rows: readonly unknown[]) =>
      (sql: string): Response =>
        sql.includes("count(*)")
          ? d1([{ objects: 0 }])
          : sql.includes("FROM sqlite_master")
            ? d1([{ type: "table", name: "__alchemy_migrations" }])
            : sql === 'SELECT name, hash FROM "__alchemy_migrations" ORDER BY id'
              ? d1(rows)
              : failed(400, 7500);
    const empty = scripted({}, alchemyOnly([]));
    const live = await readProductionLive(migrated(migrationSources()), api(empty.fetch));
    expect(live.databases.CireDb?.ledger).toMatchObject({
      table: "__alchemy_migrations",
      rows: 0,
      objects: 0,
    });
    expect(empty.queries).toEqual([
      "SELECT type, name FROM sqlite_master WHERE name IN ('d1_migrations', '__alchemy_migrations', '__drizzle_migrations', '_prisma_migrations', 'd1_migrations_frozen')",
      'SELECT name, hash FROM "__alchemy_migrations" ORDER BY id',
      "SELECT count(*) AS objects FROM sqlite_master WHERE substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_' AND name <> '__alchemy_migrations'",
    ]);
    const applied = scripted({}, alchemyOnly(converted(WRANGLER_LEDGER)));
    const read = await readProductionLive(migrated(migrationSources()), api(applied.fetch));
    expect(read.databases.CireDb?.ledger).toMatchObject({ rows: 5, objects: null });
    expect(applied.queries.some((sql) => sql.includes("count(*)"))).toBe(false);
  });

  test("LL12: a schema object count that is not a whole number, or no count row, throws, naming the column and never a value", async () => {
    for (const odd of ["7", -1, 1.5, null]) {
      const fake = scripted({}, emptyDatabase([{ objects: odd }]));
      const error = await readProductionLive(migrated(migrationSources()), api(fake.fetch)).catch(
        (e: unknown) => e,
      );
      expect(String(error)).toContain("the schema object count is not a whole number");
    }
    const none = scripted({}, emptyDatabase([]));
    await expect(readProductionLive(migrated(migrationSources()), api(none.fetch))).rejects.toThrow(
      "the schema object count is not a whole number",
    );
  });

  test("LL13: read-live prints an empty database's counts, and its schema object count", async () => {
    const dir = mkdtempSync(join(tmpdir(), "read-live-"));
    const out: string[] = [];
    const code = await runReadLiveCli({
      adopted: migrated(migrationSources()),
      argv: ["--out", join(dir, "live.json")],
      env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "token-value" },
      fetch: scripted({}, emptyDatabase()).fetch,
      sleep: async () => undefined,
      out: (text) => out.push(text),
    });
    expect(code).toBe(0);
    expect(out.join("")).toContain(
      "CireDb: none, 0 rows, 0 match a migration file, 0 match none, 0 changed since applied; 7 to apply, 2 skipped, 0 applied out of order; Wrangler's ledger not frozen; 0 schema objects of its own",
    );
  });

  /** cire's adopted resources with its database migrated from `sources`. */
  const migrated = (sources: MigrationSources): AdoptedResources => ({
    ...ADOPTED,
    databases: { CireDb: { name: "cire-db", readReplication: "auto", migrations: sources } },
  });

  const d1 = (results: readonly unknown[]) =>
    ok([{ results, success: true, meta: { served_by_primary: true } }]);

  /** cire-db's `/query`, answering with a production-shaped Wrangler ledger. */
  const wranglerLedger = (sql: string): Response => {
    if (sql.includes("FROM sqlite_master")) {
      return d1([{ type: "table", name: "d1_migrations" }]);
    }
    if (sql === 'SELECT name FROM "d1_migrations" ORDER BY id') {
      return d1(WRANGLER_LEDGER.map((name) => ({ name })));
    }
    return failed(400, 7500);
  };

  test("LL1: reads each ledger table present with read-only SQL, and keeps counts, never a name", async () => {
    const sources = migrationSources();
    const fake = scripted({}, wranglerLedger);
    const live = await readProductionLive(migrated(sources), api(fake.fetch));
    expect(live.databases.CireDb?.ledger).toEqual(counted({}));
    expect(fake.queries).toEqual([
      "SELECT type, name FROM sqlite_master WHERE name IN ('d1_migrations', '__alchemy_migrations', '__drizzle_migrations', '_prisma_migrations', 'd1_migrations_frozen')",
      'SELECT name FROM "d1_migrations" ORDER BY id',
    ]);
    for (const sql of fake.queries) expect(sql).toMatch(/^SELECT /);
    expect(JSON.stringify(live)).not.toContain("0082_live");
    // Both ledgers present: both are read.
    const both = scripted({}, (sql) =>
      sql.includes("FROM sqlite_master")
        ? d1([
            { type: "table", name: "d1_migrations" },
            { type: "table", name: "__alchemy_migrations" },
          ])
        : sql === 'SELECT name, hash FROM "__alchemy_migrations" ORDER BY id'
          ? d1(converted(WRANGLER_LEDGER))
          : wranglerLedger(sql),
    );
    const read = await readProductionLive(migrated(sources), api(both.fetch));
    expect(read.databases.CireDb?.ledger).toMatchObject({ table: "__alchemy_migrations", rows: 5 });
    expect(both.queries).toContain('SELECT name, hash FROM "__alchemy_migrations" ORDER BY id');
  });

  test("LL4: a refused or unreadable /query throws, naming no account and no row", async () => {
    const refused = scripted({}, () => failed(400, 7500));
    const error = await readProductionLive(migrated(migrationSources()), api(refused.fetch)).catch(
      (e: unknown) => e,
    );
    expect(String(error)).toMatch(/answered 400/);
    expect(String(error)).not.toContain(ACCOUNT);
    const shapeless = scripted({}, () => ok({ not: "a list" }));
    await expect(
      readProductionLive(migrated(migrationSources()), api(shapeless.fetch)),
    ).rejects.toThrow(/query/);
    // Three tries on a 5xx, as every read: a read-only query is safe to send again.
    const busy = scripted({}, () => new Response("busy", { status: 503 }));
    await expect(readProductionLive(migrated(migrationSources()), api(busy.fetch))).rejects.toThrow(
      /failed three times/,
    );
    expect(busy.queries).toHaveLength(3);
  });

  test("LL5: a database with no migrations is not queried, and the check after a deploy queries none", async () => {
    const fake = scripted({}, wranglerLedger);
    const live = await readProductionLive(ADOPTED, api(fake.fetch));
    expect(fake.queries).toEqual([]);
    expect(live.databases.CireDb).toEqual({ exists: true, readReplication: "auto" });
    const after = scripted({}, wranglerLedger);
    await readProductionLive(migrated(migrationSources()), api(after.fetch), { secretsOnly: true });
    expect(after.queries).toEqual([]);
  });

  test("LL7: read-live prints each database's counts, and no migration name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "read-live-"));
    const out: string[] = [];
    const code = await runReadLiveCli({
      adopted: migrated(migrationSources()),
      argv: ["--out", join(dir, "live.json")],
      env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "token-value" },
      fetch: scripted({}, wranglerLedger).fetch,
      sleep: async () => undefined,
      out: (text) => out.push(text),
    });
    expect(code).toBe(0);
    // The whole line: a ledgered database prints no schema object count.
    expect(out.join("").split("\n")).toContain(
      "CireDb: d1_migrations, 5 rows, 5 match a migration file, 0 match none, 0 changed since applied; 2 to apply, 0 skipped, 0 applied out of order; Wrangler's ledger not frozen",
    );
    expect(out.join("") + readFileSync(join(dir, "live.json"), "utf8")).not.toMatch(
      /0082_live|_late|_new|0002_two/,
    );
  });

  test("LL8: a ledger row whose name is not text throws, naming the column and never the value", async () => {
    const odd = scripted({}, (sql) =>
      sql === 'SELECT name FROM "d1_migrations" ORDER BY id'
        ? d1([{ name: "0001_initial.sql" }, { name: 4242424242 }])
        : wranglerLedger(sql),
    );
    const error = await readProductionLive(migrated(migrationSources()), api(odd.fetch)).catch(
      (e: unknown) => e,
    );
    expect(String(error)).toContain("a migration ledger row's name is not text");
    expect(String(error)).not.toContain("4242424242");
  });

  // Alchemy flags a changed file only when the row records a hash
  // (`AlchemyFormat.ts`, `row?.hash && …`); a converted row can hold an empty one.
  test("LL9: an Alchemy row with an empty or null hash is never counted as rewritten", async () => {
    const rows = converted(WRANGLER_LEDGER).map((row) =>
      row.name === "0082_live.sql" ? { name: row.name, hash: "" } : row,
    );
    const read = scripted({}, (sql) =>
      sql.includes("FROM sqlite_master")
        ? d1([
            { type: "table", name: "d1_migrations" },
            { type: "table", name: "__alchemy_migrations" },
          ])
        : sql === 'SELECT name, hash FROM "__alchemy_migrations" ORDER BY id'
          ? d1([...rows, { name: "0010_ten.sql", hash: null }])
          : wranglerLedger(sql),
    );
    const live = await readProductionLive(migrated(migrationSources()), api(read.fetch));
    expect(live.databases.CireDb?.ledger).toMatchObject({ rewritten: 0, duplicates: 1 });
    expect(counted({ alchemy: [...rows, { name: "0002_two.sql", hash: null }] })).toMatchObject({
      rewritten: 0,
    });
  });
});

describe("LJ: the guard's judgement of a migrated database's ledger", () => {
  const adopted: AdoptedResources = {
    ...ADOPTED,
    databases: {
      CireDb: { name: "cire-db", readReplication: "auto", migrations: { source: "unused" } },
    },
  };
  const withLedger = (ledger: LedgerCounts | undefined, readReplication = "auto"): LiveState => ({
    ...matching(),
    databases: {
      CireDb: { exists: true, readReplication, ...(ledger === undefined ? {} : { ledger }) },
    },
  });
  const judged = (ledger: LedgerCounts | undefined, adopting = new Set<string>()) =>
    judgeLive({ adopted, live: withLedger(ledger), adopting });

  test("LJ9: a consistent ledger passes, and its counts are listed with no name", () => {
    const { refusals, notices } = judged(counted({}));
    expect(refusals).toEqual([]);
    expect(notices).toEqual([
      "cire-db migration ledger (d1_migrations): 5 rows, 5 match a migration file, 0 match none; 2 to apply, 0 of them older than the newest applied; Wrangler's ledger not frozen",
    ]);
  });

  test("LJ10 (J1, J2): a ledger not read, absent, or empty is refused", () => {
    expect(judged(undefined).refusals.join("\n")).toContain(
      "cire-db's migration ledger was not read",
    );
    expect(judged(counted({ wrangler: null, present: [] })).refusals.join("\n")).toContain(
      "cire-db has no migration ledger",
    );
    expect(judged(counted({ alchemy: [] })).refusals.join("\n")).toContain(
      "cire-db's __alchemy_migrations is empty beside 5 rows of d1_migrations",
    );
  });

  test("LJ21: a database the plan adopts that holds nothing passes, listed as built from every migration", () => {
    const { refusals, notices } = judged(emptyLedger(), new Set(["CireDb"]));
    expect(refusals).toEqual([]);
    expect(notices).toContain(
      "cire-db is empty: no migration ledger and no schema object of its own, so the migrate step builds it from its 4 migrations",
    );
  });

  test("LJ22: an empty database the plan does not adopt is refused: a database in state that lost its ledger and tables is never rebuilt unseen", () => {
    expect(judged(emptyLedger()).refusals.join("\n")).toContain("cire-db has no migration ledger");
  });

  test("LJ23: a database with no ledger is refused, adopting or not, while it holds a schema object or its objects were not counted", () => {
    for (const adopting of [new Set<string>(), new Set(["CireDb"])]) {
      for (const objects of [1, null]) {
        expect(judged(emptyLedger(objects), adopting).refusals.join("\n")).toContain(
          "cire-db has no migration ledger",
        );
      }
    }
  });

  test("LJ24: an empty __alchemy_migrations beside no other object, left by a first build that failed, passes while the release builds the database, and is refused otherwise", () => {
    const failedBuild = emptyLedger(0, ["__alchemy_migrations"]);
    const { refusals, notices } = judged(failedBuild, new Set(["CireDb"]));
    expect(refusals).toEqual([]);
    expect(notices).toContain(
      "cire-db is empty: an empty __alchemy_migrations and no other schema object of its own, so the migrate step builds it from its 4 migrations",
    );
    expect(judged(failedBuild).refusals.join("\n")).toContain(
      "cire-db's __alchemy_migrations is empty",
    );
    for (const objects of [1, null]) {
      expect(
        judged(emptyLedger(objects, ["__alchemy_migrations"]), new Set(["CireDb"])).refusals.join(
          "\n",
        ),
      ).toContain("cire-db's __alchemy_migrations is empty");
    }
  });

  test("LJ25: a database counts as built by the release while the plan adopts every Worker that binds it, and not while one of them is in state", () => {
    const bound = (boundBy?: readonly string[]): AdoptedResources => ({
      ...adopted,
      databases: {
        CireDb: { ...adopted.databases.CireDb!, ...(boundBy === undefined ? {} : { boundBy }) },
      },
    });
    const judge = (resources: AdoptedResources, adopting: ReadonlySet<string>) =>
      judgeLive({ adopted: resources, live: withLedger(emptyLedger()), adopting });
    expect(judge(bound(["CireApi"]), new Set(["CireApi"])).refusals).toEqual([]);
    for (const [resources, adopting] of [
      [bound(["CireApi"]), new Set<string>()],
      [bound([]), new Set(["CireApi"])],
      [bound(), new Set(["CireApi"])],
    ] as const) {
      expect(judge(resources, adopting).refusals.join("\n")).toContain(
        "cire-db has no migration ledger",
      );
    }
  });

  test("LJ11 (J3): a ledger row that names no migration file is refused", () => {
    expect(
      judged(counted({ wrangler: [...WRANGLER_LEDGER, "0050_stray.sql"] })).refusals.join("\n"),
    ).toContain("1 row of cire-db's d1_migrations names no migration file");
  });

  test("LJ12 (J4): a migration the chain was applied without is refused", () => {
    expect(
      judged(
        counted({ wrangler: WRANGLER_LEDGER.filter((name) => name !== "0002_two.sql") }),
      ).refusals.join("\n"),
    ).toContain(
      "1 migration file of cire-db is missing from its ledger behind ones applied after it",
    );
  });

  test("LJ13 (J5): Wrangler's names missing from Alchemy's ledger are refused", () => {
    const clean = converted(WRANGLER_LEDGER);
    expect(
      judged(
        counted({ alchemy: clean.filter((row) => row.name !== "0010_ten.sql") }),
      ).refusals.join("\n"),
    ).toContain("1 name in cire-db's d1_migrations is missing from __alchemy_migrations");
  });

  test("LJ14 (J6): a migration file changed since Alchemy applied it is refused", () => {
    const changed = converted(WRANGLER_LEDGER).map((row) =>
      row.name === "0082_live.sql" ? { name: row.name, hash: "0".repeat(64) } : row,
    );
    expect(judged(counted({ alchemy: changed })).refusals.join("\n")).toContain(
      "1 migration file of cire-db changed after it was applied",
    );
  });

  test("LJ15 (J7): read replication that differs is refused on every release, the migrate step patches it", () => {
    const live = withLedger(counted({}), "disabled");
    expect(judgeLive({ adopted, live, adopting: new Set() }).refusals.join("\n")).toContain(
      "cire-db's read replication is disabled live and auto declared",
    );
  });

  test("LJ16 (J8): a drizzle or Prisma ledger, which Alchemy reads before Wrangler's, is refused", () => {
    expect(
      judged(counted({ present: ["d1_migrations", "__drizzle_migrations"] })).refusals.join("\n"),
    ).toContain("cire-db holds 1 other migration ledger");
  });

  test("LJ18 (J9): a frozen Wrangler ledger with no Alchemy ledger beside it is refused", () => {
    // Every migration since the move is recorded only in the Alchemy ledger
    // that is gone, so a conversion from Wrangler's would apply each again.
    const { refusals } = judged(counted({ present: ["d1_migrations", "d1_migrations_frozen"] }));
    expect(refusals).toEqual([
      "cire-db's d1_migrations is frozen and its __alchemy_migrations is gone: Wrangler's ledger stopped at the move, so the migrate step would apply again every migration since (wiki/shared/production-deploy.md §4.2)",
    ]);
  });

  test("LJ19 (J10): a trigger dropped after Alchemy recorded the freeze is refused; one still to apply is not", () => {
    const clean = converted([...WRANGLER_LEDGER, FREEZE_MIGRATION.name]);
    const both = ["d1_migrations", "__alchemy_migrations"];
    expect(judged(counted({ alchemy: clean, present: both })).refusals).toEqual([
      "cire-db's d1_migrations_frozen trigger is gone, and Alchemy's ledger records the freeze as applied, so no release puts it back (wiki/shared/production-deploy.md §4.2)",
    ]);
    expect(
      judged(counted({ alchemy: converted(WRANGLER_LEDGER), present: both })).refusals,
    ).toEqual([]);
  });

  test("LJ20 (J11): a timestamped migration merged behind a newer applied one is refused", () => {
    // Alchemy, from 2.0.0-beta.86, refuses a pending migration that sorts before
    // one the database applied, so the migrate step would fail after approval.
    const late = counted({
      wrangler: [
        ...WRANGLER_LEDGER.filter((name) => name !== "20261021132850_late.sql"),
        "20261101000000_new.sql",
      ],
    });
    expect(judged(late).refusals).toEqual([
      "1 migration file of cire-db sorts before one its ledger already records, which Alchemy from 2.0.0-beta.86 refuses to apply; rename it after the newest migration on main and release again (wiki/shared/production-deploy.md §4.2)",
    ]);
    expect(judged({ ...late, pending: 3, late: 2 }).refusals).toEqual([
      "2 migration files of cire-db sort before one its ledger already records, which Alchemy from 2.0.0-beta.86 refuses to apply; rename them after the newest migration on main and release again (wiki/shared/production-deploy.md §4.2)",
    ]);
  });

  test("LJ17: an empty Wrangler ledger is refused; counts of more than one read in the plural; late files are counted beside their refusal", () => {
    expect(judged(counted({ wrangler: [] })).refusals.join("\n")).toContain(
      "cire-db's d1_migrations is empty, so the migrate step would apply every migration",
    );
    const twice = judged(
      counted({
        wrangler: [...WRANGLER_LEDGER, "0050_stray.sql", "0060_stray.sql"].filter(
          (name) => name !== "0002_two.sql" && name !== "0010_ten.sql",
        ),
      }),
    ).refusals.join("\n");
    expect(twice).toContain("2 rows of cire-db's d1_migrations name no migration file");
    expect(twice).toContain("2 migration files of cire-db are missing from its ledger");
    const late = judged(
      counted({
        wrangler: [
          ...WRANGLER_LEDGER.filter((name) => name !== "20261021132850_late.sql"),
          "20261101000000_new.sql",
        ],
      }),
    );
    expect(late.refusals).toHaveLength(1);
    expect(late.notices).toEqual([
      "cire-db migration ledger (d1_migrations): 5 rows, 5 match a migration file, 0 match none; 2 to apply, 1 of them older than the newest applied; Wrangler's ledger not frozen",
    ]);
  });
});
