import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { CloudflareEnvironment } from "@alchemy.run/cloudflare/CloudflareEnvironment";
import { Credentials } from "@alchemy.run/cloudflare/Credentials";
import * as D1 from "@alchemy.run/cloudflare/D1/Database";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Temporal } from "@shared/temporal";
import * as Provider from "alchemy/Provider";
import { Cause, Effect, Exit, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  BILLING_DB_MIGRATIONS,
  CIRE_DB_LONG_LIVED_MIGRATIONS,
  CIRE_DB_MIGRATIONS,
  CIRE_DB_PRODUCTION_MIGRATIONS,
} from "../../../../cire/infra/src/declaration";
import { OSN_DB_PRODUCTION_MIGRATIONS } from "../../../../musubi/infra/src/declaration";
import { ZAP_DB_PRODUCTION_MIGRATIONS } from "../../../../zap/infra/src/declaration";
import {
  FREEZE_MIGRATION,
  flattenMigrations,
  migrationFiles,
  migrationHash,
  type MigrationSources,
} from "../../src/migrations";
import {
  judgeLedger,
  readLedger,
  type LedgerCounts,
  type LedgerRow,
} from "../../src/production-live";
import { retainedD1Props } from "../../src/storage";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const CIRE_API = join(REPO, "cire", "api");
const WRANGLER = join(CIRE_API, "node_modules", ".bin", "wrangler");
const TIER = process.env.INFRA_D1_TIER === "1";
const API = "https://api.cloudflare.test/client/v4";
const ACCOUNT = "account";

interface LocalStatement {
  all(): Promise<{ readonly results: Record<string, unknown>[] }>;
  run(): Promise<unknown>;
}

interface LocalD1 {
  prepare(sql: string): LocalStatement;
  batch(statements: LocalStatement[]): Promise<{ readonly results: unknown[] }[]>;
}

interface WranglerModule {
  readonly getPlatformProxy: (options: {
    readonly configPath: string;
    readonly persist: { readonly path: string };
  }) => Promise<{ readonly env: { readonly DB: LocalD1 }; readonly dispose: () => Promise<void> }>;
  readonly unstable_splitSqlQuery: (sql: string) => string[];
}

let wrangler: WranglerModule;

interface Target {
  readonly name: string;
  readonly stack: string;
  readonly sources: MigrationSources;
  readonly history: readonly string[];
  readonly readReplication: "auto" | "disabled";
}

const TARGETS: readonly Target[] = [
  {
    name: "cire-db",
    stack: join(REPO, "cire", "infra"),
    sources: CIRE_DB_PRODUCTION_MIGRATIONS,
    history: [
      join(REPO, "cire/db/migrations-archive"),
      join(REPO, "cire/db/migrations-archive/long-lived"),
      join(REPO, "cire/db/migrations"),
    ],
    readReplication: "auto",
  },
  {
    name: "osn-db-prod",
    stack: join(REPO, "musubi", "infra"),
    sources: OSN_DB_PRODUCTION_MIGRATIONS,
    history: [join(REPO, "osn/db/drizzle")],
    readReplication: "disabled",
  },
  {
    name: "zap-db-prod",
    stack: join(REPO, "zap", "infra"),
    sources: ZAP_DB_PRODUCTION_MIGRATIONS,
    history: [join(REPO, "zap/db/drizzle")],
    readReplication: "disabled",
  },
];

const [CIRE, , ZAP] = TARGETS as [Target, Target, Target];

let root: string;
const artifact: Record<string, Record<string, unknown>> = {};
const record = (target: Target, label: string, value: unknown) => {
  artifact[target.name] = { ...artifact[target.name], [label]: value };
};

const stable = (sql: readonly string[]) =>
  sql.map((text) => text.replaceAll(/'\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}'/g, "'<applied_at>'"));

interface LocalDb {
  readonly target: Target;
  readonly dir: string;
  readonly persist: string;
}

function configFor(db: LocalDb, migrationsDir: string): string {
  const path = join(db.dir, `wrangler-${migrationsDir.replaceAll(/[^a-z0-9]+/gi, "-")}.toml`);
  writeFileSync(
    path,
    [
      `name = "conversion-${db.target.name}"`,
      'compatibility_date = "2025-03-01"',
      "[[d1_databases]]",
      'binding = "DB"',
      `database_name = "${db.target.name}"`,
      `database_id = "local:${db.target.name}"`,
      `migrations_dir = "${migrationsDir}"`,
      "",
    ].join("\n"),
  );
  return path;
}

function wranglerRun(args: readonly string[]): {
  readonly exitCode: number;
  readonly output: string;
} {
  const result = spawnSync(WRANGLER, args, {
    cwd: CIRE_API,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
  });
  return { exitCode: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

const wranglerApply = (db: LocalDb, migrationsDir: string) =>
  wranglerRun([
    "d1",
    "migrations",
    "apply",
    db.target.name,
    "--local",
    "--persist-to",
    db.persist,
    "--config",
    configFor(db, migrationsDir),
  ]);

const histories = new Map<string, LocalDb>();

function history(target: Target): LocalDb {
  const key = [target.name, ...target.history].join("\n");
  const built = histories.get(key);
  if (built !== undefined) return built;
  const dir = join(root, `${target.name}-history-${histories.size}`);
  mkdirSync(dir, { recursive: true });
  const db: LocalDb = { target, dir, persist: join(dir, "persist") };
  for (const migrations of target.history) {
    const applied = wranglerApply(db, migrations);
    if (applied.exitCode !== 0) {
      throw new Error(`wrangler could not apply ${migrations}:\n${applied.output}`);
    }
  }
  histories.set(key, db);
  return db;
}

function copyOfHistory(target: Target, label: string): LocalDb {
  const dir = join(root, `${target.name}-${label}`);
  mkdirSync(dir, { recursive: true });
  cpSync(history(target).persist, join(dir, "persist"), { recursive: true });
  return { target, dir, persist: join(dir, "persist") };
}

const open = (db: LocalDb) =>
  wrangler.getPlatformProxy({
    configPath: configFor(db, db.target.history[0]!),
    persist: { path: join(db.persist, "v3") },
  });

const rows = async (DB: LocalD1, sql: string) => (await DB.prepare(sql).all()).results;

const names = async (DB: LocalD1, table: string) =>
  (await rows(DB, `SELECT name FROM "${table}" ORDER BY id`)).map((row) => String(row.name));

async function snapshot(DB: LocalD1) {
  const objects = await rows(
    DB,
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
  );
  const counts: Record<string, unknown> = {};
  for (const { name } of objects.filter((object) => object.type === "table")) {
    // oxlint-disable-next-line no-await-in-loop -- one count per table, in order
    counts[String(name)] = (await rows(DB, `SELECT count(*) AS n FROM "${String(name)}"`))[0]?.n;
  }
  return { objects, counts };
}

const withoutAlchemy = (taken: Awaited<ReturnType<typeof snapshot>>) => ({
  objects: taken.objects.filter(
    (object) => object.name !== "__alchemy_migrations" && object.name !== "d1_migrations_frozen",
  ),
  counts: Object.fromEntries(
    Object.entries(taken.counts).filter(([name]) => name !== "__alchemy_migrations"),
  ),
});

type QueryAction = "run" | "lose-reply" | "fail-before" | "refuse";

function cloudflare(DB: LocalD1, target: Target, hook: (sql: string) => QueryAction = () => "run") {
  const sent: string[] = [];
  const answer = (body: unknown, status: number) => Response.json(body, { status });
  const refused = (message: string) =>
    answer({ success: false, errors: [{ code: 7500, message }], messages: [], result: null }, 400);
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.replace(/^\/client\/v4/, "");
    if (
      request.method === "POST" &&
      path === `/accounts/${ACCOUNT}/d1/database/database-id/query`
    ) {
      const { sql } = (await request.json()) as { readonly sql: string };
      sent.push(sql);
      const action = hook(sql);
      if (action === "fail-before") return new Response("busy", { status: 503 });
      if (action === "refuse") return refused("refused by the scripted API");
      let results: { readonly results: unknown[] }[];
      try {
        const statements = wrangler.unstable_splitSqlQuery(sql);
        results = await DB.batch(statements.map((statement) => DB.prepare(statement)));
      } catch (error) {
        return refused(String(error));
      }
      if (action === "lose-reply") return new Response("lost", { status: 503 });
      return answer(
        {
          success: true,
          errors: [],
          messages: [],
          result: results.map((result) => ({ results: result.results, success: true, meta: {} })),
        },
        200,
      );
    }
    if (request.method === "GET" && path === `/accounts/${ACCOUNT}/d1/database`) {
      return answer(
        {
          success: true,
          errors: [],
          messages: [],
          result: [{ uuid: "database-id", name: target.name }],
          result_info: { page: 1, per_page: 100, count: 1, total_count: 1, total_pages: 1 },
        },
        200,
      );
    }
    if (request.method === "GET" && path === `/accounts/${ACCOUNT}/d1/database/database-id`) {
      return answer(
        {
          success: true,
          errors: [],
          messages: [],
          result: {
            uuid: "database-id",
            name: target.name,
            read_replication: { mode: target.readReplication },
          },
        },
        200,
      );
    }
    return answer({ success: false, errors: [{ code: 1, message: path }], result: null }, 404);
  };
  return { fetch: fetch as typeof globalThis.fetch, sent };
}

type Attributes = D1.Database["Attributes"];

function withProvider<A>(
  fetch: typeof globalThis.fetch,
  use: (provider: Provider.ProviderService<D1.Database>) => Effect.Effect<A, unknown, unknown>,
): Promise<Exit.Exit<A, unknown>> {
  const program = Effect.gen(function* () {
    const provider = yield* Provider.Provider<D1.Database>("Cloudflare.D1Database");
    return yield* use(provider);
  }).pipe(
    Effect.provide(D1.ProviderLive()),
    Effect.provideService(
      CloudflareEnvironment,
      Effect.succeed({
        type: "apiToken" as const,
        apiToken: Redacted.make("token"),
        accountId: ACCOUNT,
        source: { type: "env" as const },
      }),
    ),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.provideService(
      Credentials,
      Effect.succeed({
        type: "apiToken" as const,
        apiToken: Redacted.make("token"),
        apiBaseUrl: API,
      }),
    ),
    Effect.provide(BunServices.layer),
  );
  return Effect.runPromiseExit(program as Effect.Effect<A, unknown, never>);
}

const value = <A>(exit: Exit.Exit<A, unknown>): A => {
  if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause));
  return exit.value;
};

const failure = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) throw new Error("expected the provider to fail");
  const error = Cause.squash(exit.cause);
  return error instanceof Error ? `${error.name}: ${error.message}` : JSON.stringify(error);
};

const flattened = (target: Target, dir: string, sources: MigrationSources = target.sources) =>
  flattenMigrations({ ...sources, target: join(dir, "migrations") }, target.stack);

const productionProps = (target: Target, migrations: string) =>
  retainedD1Props({
    name: target.name,
    stage: "production",
    readReplication: target.readReplication,
    jurisdiction: "default",
    locationHint: null,
    migrations,
    importFiles: [],
  });

async function adoptedState(fetch: typeof globalThis.fetch, target: Target): Promise<Attributes> {
  const adopted = {
    name: target.name,
    readReplication: { mode: target.readReplication },
    jurisdiction: "default",
  };
  const exit = await withProvider(fetch, (provider) =>
    provider.read!({ id: "Db", olds: adopted, output: undefined } as never),
  );
  return value(exit) as Attributes;
}

const diffOf = async (fetch: typeof globalThis.fetch, news: object, output: Attributes) =>
  value(
    await withProvider(fetch, (provider) =>
      provider.diff!({ id: "Db", olds: news, news, output } as never),
    ),
  );

const reconcile = (fetch: typeof globalThis.fetch, news: object, output: Attributes) =>
  withProvider(
    fetch,
    (provider) =>
      provider.reconcile({ id: "Db", olds: news, news, output } as never) as Effect.Effect<
        Attributes,
        unknown,
        unknown
      >,
  );

const writes = (sent: readonly string[]) =>
  sent.filter((sql) => !/^\s*(?:PRAGMA table_info|SELECT )/.test(sql));

async function counted(DB: LocalD1, target: Target, building = false) {
  const ledger = await readLedger(
    async (sql) => (await DB.prepare(sql).all()).results as LedgerRow[],
    migrationFiles(target.sources, target.stack),
  );
  return { ledger, judged: judgeLedger(target.name, ledger, building) };
}

const FREEZE_WRITE = `${FREEZE_MIGRATION.sql.trim()}\nINSERT INTO "__alchemy_migrations" (hash, created_at, name, applied_at) VALUES ('${migrationHash(FREEZE_MIGRATION.sql)}', NULL, '${FREEZE_MIGRATION.name}', datetime('now'));`;

const recordFreeze = (DB: LocalD1) =>
  DB.batch(wrangler.unstable_splitSqlQuery(FREEZE_WRITE).map((sql) => DB.prepare(sql)));

async function moveToAlchemy(
  DB: LocalD1,
  target: Target,
  dir: string,
  sources: MigrationSources = target.sources,
): Promise<Attributes> {
  const api = cloudflare(DB, target);
  const news = productionProps(target, flattened(target, dir, { ...sources, freeze: false }));
  const state = value(await reconcile(api.fetch, news, await adoptedState(api.fetch, target)));
  await recordFreeze(DB);
  return {
    ...state,
    migrationsHashes: {
      ...state.migrationsHashes,
      [FREEZE_MIGRATION.name]: migrationHash(FREEZE_MIGRATION.sql),
    },
  };
}

async function converted(label: string, target: Target = ZAP) {
  const db = copyOfHistory(target, label);
  const local = await open(db);
  const { DB } = local.env;
  const state = await moveToAlchemy(DB, target, join(db.dir, "move"));
  const migrations = flattened(target, join(db.dir, "stack"));
  return { db, local, DB, migrations, news: productionProps(target, migrations), state };
}

beforeAll(async () => {
  if (!TIER) return;
  wrangler = (await import(
    /* @vite-ignore */ createRequire(join(CIRE_API, "package.json")).resolve("wrangler")
  )) as WranglerModule;
  root = mkdtempSync(join(tmpdir(), "ledger-conversion-"));
});

afterAll(() => {
  if (!TIER) return;
  mkdirSync(join(PACKAGE, "d1-artifacts"), { recursive: true });
  writeFileSync(
    join(PACKAGE, "d1-artifacts", "ledger-conversion.json"),
    `${JSON.stringify(artifact, null, 2)}\n`,
  );
  rmSync(root, { recursive: true, force: true });
});

const PROBE = "29991231235959_conversion_probe.sql";
const PROBE_SQL =
  "CREATE TABLE conversion_probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);\n" +
  "--> statement-breakpoint\n" +
  "INSERT INTO conversion_probe (note) VALUES ('applied once');\n";

describe.skipIf(!TIER)(
  "each production database, moved from Wrangler's migrator to Alchemy's",
  () => {
    for (const target of TARGETS) {
      test(`C1 ${target.name}: the move left its data as it was and its ledger frozen; a release then writes nothing; a new migration applies once; a Wrangler run applies nothing`, async () => {
        const db = copyOfHistory(target, "move");
        const local = await open(db);
        const { DB } = local.env;
        let wranglerLedger: string[] = [];
        try {
          await DB.prepare(
            "CREATE TABLE conversion_sentinel (id INTEGER PRIMARY KEY, note TEXT NOT NULL)",
          ).run();
          await DB.prepare("INSERT INTO conversion_sentinel (note) VALUES ('kept')").run();
          wranglerLedger = await names(DB, "d1_migrations");
          record(target, "wranglerRows", wranglerLedger.length);
          const before = await snapshot(DB);

          const moved = await moveToAlchemy(DB, target, join(db.dir, "move"));
          expect(moved.migrationsTable).toBe("__alchemy_migrations");

          const after = await snapshot(DB);
          expect(withoutAlchemy(after)).toEqual(before);
          expect(await names(DB, "__alchemy_migrations")).toEqual([
            ...wranglerLedger,
            FREEZE_MIGRATION.name,
          ]);
          expect(await names(DB, "d1_migrations")).toEqual(wranglerLedger);

          const post = await counted(DB, target);
          record(target, "countsAfterTheMove", post.ledger);
          expect(post.ledger).toMatchObject({
            table: "__alchemy_migrations",
            rows: wranglerLedger.length + 1,
            unmatched: 0,
            rewritten: 0,
            pending: 0,
            skipped: 0,
            late: 0,
            freezeBehind: false,
            frozen: true,
            frozenMissing: 0,
            thawed: false,
          } satisfies Partial<LedgerCounts>);
          expect(post.judged.refusals).toEqual([]);

          const migrations = flattened(target, join(db.dir, "stack"));
          const news = productionProps(target, migrations);
          const api = cloudflare(DB, target);
          expect(await diffOf(api.fetch, news, moved)).toBeUndefined();
          api.sent.length = 0;
          value(await reconcile(api.fetch, news, moved));
          record(target, "writesOfARelease", stable(writes(api.sent)));
          expect(writes(api.sent)).toEqual([]);
          expect(await snapshot(DB)).toEqual(after);

          writeFileSync(join(migrations, PROBE), PROBE_SQL);
          expect(await diffOf(api.fetch, news, moved)).toEqual({ action: "update" });
          api.sent.length = 0;
          const migrated = value(await reconcile(api.fetch, news, moved));
          record(target, "writesOfANewMigration", stable(writes(api.sent)));
          expect(writes(api.sent)).toEqual([
            "CREATE TABLE conversion_probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);\n" +
              "INSERT INTO conversion_probe (note) VALUES ('applied once');\n" +
              `INSERT INTO "__alchemy_migrations" (hash, created_at, name, applied_at) VALUES ('${migrated.migrationsHashes[PROBE]}', ${Temporal.Instant.from("2999-12-31T23:59:59Z").epochMilliseconds}, '${PROBE}', datetime('now'));`,
          ]);
          api.sent.length = 0;
          value(await reconcile(api.fetch, news, migrated));
          expect(writes(api.sent)).toEqual([]);
          expect(await rows(DB, "SELECT note FROM conversion_probe")).toEqual([
            { note: "applied once" },
          ]);
        } finally {
          await local.dispose();
        }

        const stale = join(db.dir, "older-checkout");
        mkdirSync(stale);
        for (const file of migrationFiles({ source: target.history.at(-1)! })) {
          writeFileSync(join(stale, file.name), file.sql);
        }
        writeFileSync(
          join(stale, "29991231235958_replay_probe.sql"),
          "CREATE TABLE replay_probe (id INTEGER);\n",
        );
        const replay = wranglerApply(db, stale);
        record(target, "wranglerAfterTheFreeze", { exitCode: replay.exitCode });
        expect(replay.exitCode).not.toBe(0);
        expect(replay.output).toContain("d1_migrations is frozen");
        const reopened = await open(db);
        try {
          expect(
            await rows(
              reopened.env.DB,
              "SELECT name FROM sqlite_master WHERE name = 'replay_probe'",
            ),
          ).toEqual([]);
          expect(await names(reopened.env.DB, "d1_migrations")).toEqual(wranglerLedger);
        } finally {
          await reopened.dispose();
        }
      });
    }

    test("C2 cire-db: without the archive's names, Alchemy refuses the ledger before it writes anything", async () => {
      const db = copyOfHistory(CIRE, "no-archive");
      const local = await open(db);
      try {
        const { DB } = local.env;
        const before = await snapshot(DB);
        const migrations = flattened(CIRE, join(db.dir, "stack"), {
          source: CIRE.sources.source,
          longLived: CIRE.sources.longLived,
          freeze: true,
        });
        const api = cloudflare(DB, CIRE);
        const exit = await reconcile(
          api.fetch,
          productionProps(CIRE, migrations),
          await adoptedState(api.fetch, CIRE),
        );
        const refusal = failure(exit);
        record(CIRE, "withoutTheArchive", {
          refusal: refusal.split(":")[0],
          writes: writes(api.sent),
        });
        expect(refusal).toContain("MigrationHistoryConflictError");
        expect(refusal).toContain("80 recorded migration(s) match no local file");
        expect(writes(api.sent)).toEqual([]);
        expect(await snapshot(DB)).toEqual(before);
      } finally {
        await local.dispose();
      }
    });

    test("C3 cire-db: a ledger that lost one archived migration's row is refused by the release check, and Alchemy refuses to apply its placeholder before it writes anything", async () => {
      const moved = await converted("archive-gap", CIRE);
      try {
        const { DB } = moved;
        for (const table of ["d1_migrations", "__alchemy_migrations"]) {
          // oxlint-disable-next-line no-await-in-loop -- one ledger, then the other
          await DB.prepare(`DELETE FROM "${table}" WHERE name = '0040_vendors.sql'`).run();
        }
        const { ledger, judged } = await counted(DB, CIRE);
        record(CIRE, "countsWithAnArchiveGap", ledger);
        expect(ledger).toMatchObject({ skipped: 1, unmatched: 0 });
        expect(judged.refusals.join("\n")).toContain(
          "1 migration file of cire-db is missing from its ledger",
        );
        const before = await snapshot(DB);
        const api = cloudflare(DB, CIRE);
        const refusal = failure(await reconcile(api.fetch, moved.news, moved.state));
        expect(refusal).toContain("NonLinearMigrationHistoryError");
        expect(refusal).toContain("0040_vendors.sql");
        expect(writes(api.sent)).toEqual([]);
        expect(await snapshot(DB)).toEqual(before);
      } finally {
        await moved.local.dispose();
      }
    });

    test("C3b cire-db: a ledger that stops inside the archive is refused by the release check, and Alchemy's run of the next archived file fails on its placeholder, leaving the data and the ledger as they were", async () => {
      const dir = join(root, "cire-db-short-archive");
      const archive = join(dir, "archive");
      mkdirSync(archive, { recursive: true });
      const archived = readdirSync(CIRE.history[0]!)
        .filter((file) => file.endsWith(".sql"))
        .toSorted();
      const stop = archived.indexOf("0040_vendors.sql") + 1;
      for (const file of archived.slice(0, stop)) {
        copyFileSync(join(CIRE.history[0]!, file), join(archive, file));
      }
      const db: LocalDb = { target: CIRE, dir, persist: join(dir, "persist") };
      const applied = wranglerApply(db, archive);
      if (applied.exitCode !== 0)
        throw new Error(`wrangler could not apply it:\n${applied.output}`);
      const local = await open(db);
      try {
        const { DB } = local.env;
        const before = await snapshot(DB);
        const { ledger, judged } = await counted(DB, CIRE);
        record(CIRE, "countsWithAShortArchive", ledger);
        expect(judged.refusals.join("\n")).toContain(
          "migration files of cire-db are missing from its ledger",
        );
        const api = cloudflare(DB, CIRE);
        const refusal = failure(
          await reconcile(
            api.fetch,
            productionProps(CIRE, flattened(CIRE, join(dir, "stack"))),
            await adoptedState(api.fetch, CIRE),
          ),
        );
        expect(refusal).toContain(`${archived[stop]} was never applied to this database`);
        expect(await names(DB, "__alchemy_migrations")).toEqual(archived.slice(0, stop));
        expect(withoutAlchemy(await snapshot(DB))).toEqual(before);
      } finally {
        await local.dispose();
      }
    });

    test("C4 zap-db-prod: a first contact that cannot read Wrangler's ledger changes no data and leaves the mark the release check refuses", async () => {
      const db = copyOfHistory(ZAP, "unread-ledger");
      const local = await open(db);
      try {
        const { DB } = local.env;
        const before = await snapshot(DB);
        const migrations = flattened(ZAP, join(db.dir, "stack"));
        const api = cloudflare(DB, ZAP, (sql) =>
          sql === 'PRAGMA table_info("d1_migrations");' ? "refuse" : "run",
        );
        const exit = await reconcile(
          api.fetch,
          productionProps(ZAP, migrations),
          await adoptedState(api.fetch, ZAP),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(withoutAlchemy(await snapshot(DB))).toEqual(before);
        const { ledger, judged } = await counted(DB, ZAP);
        record(ZAP, "countsAfterAnUnreadLedger", ledger);
        const zapChain = readdirSync(ZAP.history[0]!).filter((file) =>
          file.endsWith(".sql"),
        ).length;
        expect(ledger).toMatchObject({
          table: "__alchemy_migrations",
          rows: 0,
          wranglerRows: zapChain,
        });
        expect(judged.refusals.join("\n")).toContain(
          `zap-db-prod's __alchemy_migrations is empty beside ${zapChain} rows of d1_migrations`,
        );
      } finally {
        await local.dispose();
      }
    });

    test("C5 zap-db-prod: a migration that fails part-way leaves no table and no ledger row", async () => {
      const moved = await converted("failing-migration");
      try {
        writeFileSync(
          join(moved.migrations, "29991231235957_failing_probe.sql"),
          "CREATE TABLE failing_probe (id INTEGER);\n--> statement-breakpoint\nINSERT INTO no_such_table VALUES (1);\n",
        );
        const api = cloudflare(moved.DB, ZAP);
        expect(Exit.isFailure(await reconcile(api.fetch, moved.news, moved.state))).toBe(true);
        expect(
          await rows(moved.DB, "SELECT name FROM sqlite_master WHERE name = 'failing_probe'"),
        ).toEqual([]);
        expect(await names(moved.DB, "__alchemy_migrations")).not.toContain(
          "29991231235957_failing_probe.sql",
        );
      } finally {
        await moved.local.dispose();
      }
    });

    test("C6 zap-db-prod: a reply lost after the migration landed is not sent again; one that never arrived is, once", async () => {
      const moved = await converted("lost-replies");
      try {
        writeFileSync(
          join(moved.migrations, "29991231235956_lost_reply_probe.sql"),
          "CREATE TABLE lost_reply_probe (id INTEGER);\n--> statement-breakpoint\nINSERT INTO lost_reply_probe VALUES (1);\n",
        );
        const lost = new Set<string>();
        const lostReply = cloudflare(moved.DB, ZAP, (sql) => {
          if (!sql.includes("CREATE TABLE lost_reply_probe") || lost.has("lost")) return "run";
          lost.add("lost");
          return "lose-reply";
        });
        const afterLost = value(await reconcile(lostReply.fetch, moved.news, moved.state));
        expect(
          lostReply.sent.filter((sql) => sql.includes("CREATE TABLE lost_reply_probe")),
        ).toHaveLength(1);
        expect(await rows(moved.DB, "SELECT count(*) AS n FROM lost_reply_probe")).toEqual([
          { n: 1 },
        ]);

        writeFileSync(
          join(moved.migrations, "29991231235957_retry_probe.sql"),
          "CREATE TABLE retry_probe (id INTEGER);\n--> statement-breakpoint\nINSERT INTO retry_probe VALUES (1);\n",
        );
        const busy = new Set<string>();
        const failedBefore = cloudflare(moved.DB, ZAP, (sql) => {
          if (!sql.includes("CREATE TABLE retry_probe") || busy.has("busy")) return "run";
          busy.add("busy");
          return "fail-before";
        });
        value(await reconcile(failedBefore.fetch, moved.news, afterLost));
        expect(
          failedBefore.sent.filter((sql) => sql.includes("CREATE TABLE retry_probe")),
        ).toHaveLength(2);
        expect(await rows(moved.DB, "SELECT count(*) AS n FROM retry_probe")).toEqual([{ n: 1 }]);
      } finally {
        await moved.local.dispose();
      }
    });

    test("C7 zap-db-prod: a ledger never moved is refused by the release check and by Alchemy, which changes no data; the freeze recorded by hand then lets a release through", async () => {
      const db = copyOfHistory(ZAP, "never-moved");
      const local = await open(db);
      try {
        const { DB } = local.env;
        const wranglerLedger = await names(DB, "d1_migrations");
        const pre = await counted(DB, ZAP);
        record(ZAP, "countsOfALedgerNeverMoved", pre.ledger);
        expect(pre.ledger).toEqual({
          table: "d1_migrations",
          foreign: 0,
          frozen: false,
          rows: wranglerLedger.length,
          duplicates: 0,
          matched: wranglerLedger.length,
          unmatched: 0,
          rewritten: 0,
          pending: 1,
          skipped: 0,
          late: 0,
          freezeBehind: true,
          wranglerRows: wranglerLedger.length,
          frozenMissing: 0,
          thawed: false,
          objects: null,
        } satisfies LedgerCounts);
        expect(pre.judged.refusals.join("\n")).toContain(`lacks ${FREEZE_MIGRATION.name}`);

        const before = await snapshot(DB);
        const news = productionProps(ZAP, flattened(ZAP, join(db.dir, "stack")));
        const api = cloudflare(DB, ZAP);
        const adopted = await adoptedState(api.fetch, ZAP);
        const refusal = failure(await reconcile(api.fetch, news, adopted));
        expect(refusal).toContain("NonLinearMigrationHistoryError");
        expect(refusal).toContain(FREEZE_MIGRATION.name);
        expect(withoutAlchemy(await snapshot(DB))).toEqual(before);

        const left = await counted(DB, ZAP);
        record(ZAP, "countsAfterAlchemyRefusedTheFreeze", left.ledger);
        expect(left.ledger).toMatchObject({
          table: "__alchemy_migrations",
          rows: wranglerLedger.length,
          freezeBehind: true,
          frozenMissing: 0,
        });
        expect(left.judged.refusals).toHaveLength(1);

        await recordFreeze(DB);
        expect((await counted(DB, ZAP)).judged.refusals).toEqual([]);
        api.sent.length = 0;
        value(await reconcile(api.fetch, news, adopted));
        expect(writes(api.sent)).toEqual([]);
      } finally {
        await local.dispose();
      }
    });

    test("C9 zap-db-prod: a migration file changed after it applied is refused by the release check, and Alchemy refuses it before it writes anything", async () => {
      const moved = await converted("rewritten-file");
      try {
        const [first] = migrationFiles({ source: moved.migrations });
        writeFileSync(join(moved.migrations, first!.name), `${first!.sql}-- rewritten\n`);
        const ledger = await readLedger(
          async (sql) => (await moved.DB.prepare(sql).all()).results as LedgerRow[],
          migrationFiles({ source: moved.migrations }),
        );
        record(ZAP, "countsWithARewrittenFile", ledger);
        expect(ledger).toMatchObject({ rewritten: 1, unmatched: 0, pending: 0 });
        expect(judgeLedger(ZAP.name, ledger).refusals.join("\n")).toContain(
          "1 migration file of zap-db-prod changed after it was applied",
        );
        const before = await snapshot(moved.DB);
        const api = cloudflare(moved.DB, ZAP);
        const refusal = failure(await reconcile(api.fetch, moved.news, moved.state));
        expect(refusal).toContain("RewrittenMigrationHistoryError");
        expect(refusal).toContain(first!.name);
        expect(writes(api.sent)).toEqual([]);
        expect(await snapshot(moved.DB)).toEqual(before);
      } finally {
        await moved.local.dispose();
      }
    });

    test("C10 zap-db-prod: a dropped trigger, and a dropped Alchemy ledger, are refused by the release check; the trigger's own statement restores it", async () => {
      const moved = await converted("after-the-move");
      try {
        const { DB } = moved;
        const ledgerSql = () => counted(DB, ZAP);
        expect((await ledgerSql()).judged.refusals).toEqual([]);

        await DB.prepare('DROP TRIGGER "d1_migrations_frozen"').run();
        const thawed = await ledgerSql();
        record(ZAP, "countsWithTheTriggerDropped", thawed.ledger);
        expect(thawed.ledger).toMatchObject({ frozen: false, thawed: true, pending: 0 });
        expect(thawed.judged.refusals.join("\n")).toContain(
          "zap-db-prod's d1_migrations_frozen trigger is gone",
        );
        const api = cloudflare(DB, ZAP);
        value(await reconcile(api.fetch, moved.news, moved.state));
        expect(writes(api.sent)).toEqual([]);
        await DB.prepare(FREEZE_MIGRATION.sql).run();
        expect((await ledgerSql()).judged.refusals).toEqual([]);

        await DB.prepare('DROP TABLE "__alchemy_migrations"').run();
        const dropped = await ledgerSql();
        record(ZAP, "countsWithAlchemysLedgerDropped", dropped.ledger);
        expect(dropped.ledger).toMatchObject({ table: "d1_migrations", frozen: true });
        expect(dropped.judged.refusals.join("\n")).toContain(
          "zap-db-prod's d1_migrations is frozen and its __alchemy_migrations is gone",
        );
      } finally {
        await moved.local.dispose();
      }
    });

    test("C8: each production database's Wrangler config names no migrations directory, so Wrangler's migrator stops before it reads a ledger; cire's top-level block still migrates local databases", () => {
      const persist = join(root, "routes");
      for (const [config, database] of [
        ["cire/api/wrangler.toml", "cire-db"],
        ["osn/api/wrangler.toml", "osn-db-prod"],
        ["zap/api/wrangler.toml", "zap-db-prod"],
      ] as const) {
        const refused = wranglerRun([
          "d1",
          "migrations",
          "apply",
          database,
          "--env",
          "production",
          "--local",
          "--persist-to",
          persist,
          "--config",
          join(REPO, config),
        ]);
        expect({ config, exitCode: refused.exitCode }).toEqual({ config, exitCode: 1 });
        expect(refused.output).toContain("No migrations present");
      }
      const local = wranglerRun([
        "d1",
        "migrations",
        "list",
        "cire-db",
        "--local",
        "--persist-to",
        persist,
      ]);
      expect(local.exitCode).toBe(0);
      expect(local.output).toContain("0001_initial.sql");
    });
  },
);

describe.skipIf(!TIER)("billing-db-prod: the empty database the release adopts", () => {
  const BILLING: Target = {
    name: "billing-db-prod",
    stack: join(REPO, "cire", "infra"),
    sources: BILLING_DB_MIGRATIONS,
    history: [join(REPO, "shared/billing-worker/migrations")],
    readReplication: "disabled",
  };

  test("B1: a new database reads no ledger and no object of its own, passes the guard while adopted, is built by the migrate step, then holds nothing to apply", async () => {
    const dir = join(root, "billing-db-prod-new");
    mkdirSync(join(dir, "persist"), { recursive: true });
    const db: LocalDb = { target: BILLING, dir, persist: join(dir, "persist") };
    const local = await open(db);
    try {
      const { DB } = local.env;
      const files = migrationFiles(BILLING.sources, BILLING.stack);

      const pre = await counted(DB, BILLING, true);
      record(BILLING, "countsBeforeTheBuild", pre.ledger);
      expect(pre.ledger).toMatchObject({
        table: "none",
        rows: 0,
        pending: files.length,
        skipped: 0,
        foreign: 0,
        objects: 0,
      } satisfies Partial<LedgerCounts>);
      expect(pre.judged.refusals).toEqual([]);
      expect(pre.judged.notices).toContain(
        `billing-db-prod is empty: no migration ledger and no schema object of its own, so the migrate step builds it from its ${files.length === 1 ? "1 migration" : `${files.length} migrations`}`,
      );
      const kept = await counted(DB, BILLING);
      expect(kept.judged.refusals.join("\n")).toContain("billing-db-prod has no migration ledger");

      const migrations = flattened(BILLING, join(dir, "stack"));
      const news = productionProps(BILLING, migrations);
      const api = cloudflare(DB, BILLING);
      const adopted = await adoptedState(api.fetch, BILLING);
      expect(adopted.migrationsTable).toBeUndefined();
      api.sent.length = 0;
      const built = value(await reconcile(api.fetch, news, adopted));
      const sent = writes(api.sent);
      record(BILLING, "writesOfTheBuild", sent);
      expect(sent).toHaveLength(1 + files.length);
      expect(sent[0]).toMatch(/^CREATE TABLE IF NOT EXISTS "__alchemy_migrations" \(/);
      for (const [at, file] of files.entries()) {
        expect(sent[at + 1]).toContain(`'${file.name}', datetime('now'));`);
      }
      expect(built.migrationsTable).toBe("__alchemy_migrations");

      const post = await counted(DB, BILLING);
      record(BILLING, "countsAfterTheBuild", post.ledger);
      expect(post.ledger).toMatchObject({
        table: "__alchemy_migrations",
        rows: files.length,
        matched: files.length,
        unmatched: 0,
        rewritten: 0,
        pending: 0,
        skipped: 0,
        objects: null,
      } satisfies Partial<LedgerCounts>);
      expect(post.judged.refusals).toEqual([]);

      api.sent.length = 0;
      value(await reconcile(api.fetch, news, built));
      expect(writes(api.sent)).toEqual([]);
    } finally {
      await local.dispose();
    }
  });

  async function fresh(label: string) {
    const dir = join(root, `billing-db-prod-${label}`);
    mkdirSync(join(dir, "persist"), { recursive: true });
    const local = await open({ target: BILLING, dir, persist: join(dir, "persist") });
    return { dir, local, DB: local.env.DB };
  }

  test("B2: a first build whose migration fails leaves an empty __alchemy_migrations, which passes the guard only while the release builds the database; the next migrate step builds it", async () => {
    const { dir, local, DB } = await fresh("failed-build");
    try {
      const files = migrationFiles(BILLING.sources, BILLING.stack);
      const news = productionProps(BILLING, flattened(BILLING, join(dir, "stack")));
      const failing = cloudflare(DB, BILLING, (sql) =>
        sql.includes("datetime('now')") ? "refuse" : "run",
      );
      const adopted = await adoptedState(failing.fetch, BILLING);
      expect(Exit.isFailure(await reconcile(failing.fetch, news, adopted))).toBe(true);

      const left = await counted(DB, BILLING, true);
      record(BILLING, "countsAfterAFailedBuild", left.ledger);
      expect(left.ledger).toMatchObject({
        table: "__alchemy_migrations",
        rows: 0,
        pending: files.length,
        skipped: 0,
        objects: 0,
      } satisfies Partial<LedgerCounts>);
      expect(left.judged.refusals).toEqual([]);
      expect(left.judged.notices).toContain(
        `billing-db-prod is empty: an empty __alchemy_migrations and no other schema object of its own, so the migrate step builds it from its ${files.length === 1 ? "1 migration" : `${files.length} migrations`}`,
      );
      expect((await counted(DB, BILLING)).judged.refusals.join("\n")).toContain(
        "billing-db-prod's __alchemy_migrations is empty",
      );

      const api = cloudflare(DB, BILLING);
      expect(value(await reconcile(api.fetch, news, adopted)).migrationsTable).toBe(
        "__alchemy_migrations",
      );
      const post = await counted(DB, BILLING);
      expect(post.ledger).toMatchObject({
        rows: files.length,
        pending: 0,
        objects: null,
      } satisfies Partial<LedgerCounts>);
      expect(post.judged.refusals).toEqual([]);
    } finally {
      await local.dispose();
    }
  });

  test("B4: a database the musubi stack built from musubi/billing-api/migrations, then adopted by the cire stack from shared/billing-worker/migrations, applies nothing: its ledger, its objects and its rows stay as they were", async () => {
    const { dir, local, DB } = await fresh("moved-source");
    try {
      const tree = join(dir, "before-the-move");
      const moved = join(tree, "musubi", "billing-api", "migrations");
      mkdirSync(join(tree, "musubi", "infra"), { recursive: true });
      mkdirSync(moved, { recursive: true });
      for (const name of readdirSync(BILLING.history[0]!)) {
        copyFileSync(join(BILLING.history[0]!, name), join(moved, name));
      }
      const MUSUBI: Target = {
        ...BILLING,
        stack: join(tree, "musubi", "infra"),
        sources: { source: "../billing-api/migrations" },
      };
      const before = cloudflare(DB, MUSUBI);
      const built = value(
        await reconcile(
          before.fetch,
          productionProps(MUSUBI, flattened(MUSUBI, join(dir, "musubi-stack"))),
          await adoptedState(before.fetch, MUSUBI),
        ),
      );
      expect(built.migrationsTable).toBe("__alchemy_migrations");
      await DB.prepare(
        "INSERT INTO billing_customers (id, customer_ref, created_at) VALUES ('cus_kept', 'ref_kept', 1)",
      ).run();
      const ledger = await rows(DB, 'SELECT * FROM "__alchemy_migrations" ORDER BY id');
      const held = await snapshot(DB);
      const files = migrationFiles(BILLING.sources, BILLING.stack);
      expect(ledger.map((row) => String(row.name))).toEqual(files.map((file) => file.name));

      const api = cloudflare(DB, BILLING);
      const adopted = await adoptedState(api.fetch, BILLING);
      api.sent.length = 0;
      const news = productionProps(BILLING, flattened(BILLING, join(dir, "cire-stack")));
      expect(value(await reconcile(api.fetch, news, adopted)).migrationsTable).toBe(
        "__alchemy_migrations",
      );
      const sent = writes(api.sent);
      record(BILLING, "writesOfTheAdoptionFromTheMovedChain", sent);
      expect(sent).toEqual([]);
      expect(await rows(DB, 'SELECT * FROM "__alchemy_migrations" ORDER BY id')).toEqual(ledger);
      expect(await snapshot(DB)).toEqual(held);
      expect(await rows(DB, "SELECT id FROM billing_customers")).toEqual([{ id: "cus_kept" }]);
      const post = await counted(DB, BILLING);
      record(BILLING, "countsAfterTheAdoptionFromTheMovedChain", post.ledger);
      expect(post.ledger).toMatchObject({
        table: "__alchemy_migrations",
        rows: files.length,
        matched: files.length,
        unmatched: 0,
        rewritten: 0,
        pending: 0,
        skipped: 0,
      } satisfies Partial<LedgerCounts>);
      expect(post.judged.refusals).toEqual([]);
    } finally {
      await local.dispose();
    }
  });

  test("B3: a table and an index of its own are both counted and refused, built by the release or not; no table of its own can take a `_cf_` name; once the table is dropped the database counts none", async () => {
    const { local, DB } = await fresh("own-objects");
    try {
      await DB.prepare("CREATE TABLE scfg (id INTEGER PRIMARY KEY, note TEXT)").run();
      await DB.prepare("CREATE INDEX scfg_note ON scfg (note)").run();
      await expect(DB.prepare("CREATE TABLE _cf_probe (id INTEGER)").run()).rejects.toThrow(
        /not authorized/i,
      );
      for (const building of [true, false]) {
        const held = await counted(DB, BILLING, building);
        expect(held.ledger).toMatchObject({ table: "none", objects: 2 });
        expect(held.judged.refusals.join("\n")).toContain(
          "billing-db-prod has no migration ledger",
        );
      }
      await DB.prepare("DROP TABLE scfg").run();
      const dropped = await counted(DB, BILLING, true);
      expect(dropped.ledger).toMatchObject({ table: "none", objects: 0 });
      expect(dropped.judged.refusals).toEqual([]);
    } finally {
      await local.dispose();
    }
  });
});

const SQUASH_LIVE_DIRECTORIES: readonly (readonly [
  key: string,
  label: string,
  make: () => string,
])[] = [
  ["live", "the live directory", () => join(REPO, "cire/db/migrations")],
  [
    "live+1",
    "the live directory and one migration after it",
    () => {
      const dir = join(root, "live-plus-one");
      mkdirSync(dir, { recursive: true });
      for (const file of migrationFiles({ source: join(REPO, "cire/db/migrations") })) {
        copyFileSync(file.path!, join(dir, file.name));
      }
      writeFileSync(
        join(dir, "99991231235959_after_the_squash.sql"),
        "CREATE TABLE `after_the_squash` (\n\t`id` integer PRIMARY KEY NOT NULL\n);\n",
      );
      return dir;
    },
  ],
];

for (const [key, over, make] of SQUASH_LIVE_DIRECTORIES) {
  describe.skipIf(!TIER)(`cire-db: the squash, over ${over}`, () => {
    const LONG_LIVED = join(REPO, "cire/db/migrations-archive/long-lived");
    const ARCHIVE = join(REPO, "cire/db/migrations-archive");
    const DEV_SEED = join(REPO, "cire/db/seed/dev-seed.sql");

    let made: { live: string; atTheSquash: string } | undefined;
    const dirs = () => {
      if (made !== undefined) return made;
      const live = make();
      const atTheSquash = join(root, `${key.replace(/\W/g, "-")}-at-the-squash`);
      mkdirSync(atTheSquash, { recursive: true });
      const [baseline] = migrationFiles({ source: live });
      copyFileSync(baseline!.path!, join(atTheSquash, baseline!.name));
      made = { live, atTheSquash };
      return made;
    };
    const later = () => migrationFiles({ source: dirs().live }).slice(1);

    const PRE_SQUASH_PRODUCTION: MigrationSources = {
      source: "../db/migrations-archive/long-lived",
      archive: "../db/migrations-archive",
      freeze: true,
    };
    const PRE_SQUASH_DEV: MigrationSources = { source: "../db/migrations-archive/long-lived" };

    const production = (source: string): Target => ({
      ...CIRE,
      sources: { ...CIRE_DB_PRODUCTION_MIGRATIONS, source },
      history: [ARCHIVE, LONG_LIVED, dirs().atTheSquash],
    });
    const dev = (source: string): Target => ({
      name: "cire-db-dev",
      stack: CIRE.stack,
      sources: { ...CIRE_DB_LONG_LIVED_MIGRATIONS, source },
      history: [LONG_LIVED],
      readReplication: "auto",
    });
    const fresh = (source: string): Target => ({
      name: "cire-db-probe",
      stack: CIRE.stack,
      sources: { ...CIRE_DB_MIGRATIONS, source },
      history: [source],
      readReplication: "auto",
    });
    const SQUASH = () => dirs().atTheSquash;
    const LATER = () => dirs().live;

    const at = (name: string) => `${key}:${name}`;

    const stampMillis = (name: string): number => {
      const [, year, month, day, hour, minute, second] =
        /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_/.exec(name) ?? [];
      expect(second, `${name} is not timestamped`).toBeDefined();
      return Temporal.PlainDateTime.from(
        {
          year: Number(year),
          month: Number(month),
          day: Number(day),
          hour: Number(hour),
          minute: Number(minute),
          second: Number(second),
        },
        { overflow: "reject" },
      ).toZonedDateTime("UTC").epochMilliseconds;
    };

    const appliedAs = (
      file: { readonly name: string; readonly sql: string },
      hashes: Record<string, string>,
    ) =>
      [
        ...file.sql
          .split(/\s*-->\s*statement-breakpoint\s*/)
          .map((sql) => sql.trim())
          .filter((sql) => sql.length > 0)
          .map((sql) => (sql.endsWith(";") ? sql : `${sql};`)),
        `INSERT INTO "__alchemy_migrations" (hash, created_at, name, applied_at) VALUES ('${hashes[file.name]}', ${stampMillis(file.name)}, '${file.name}', datetime('now'));`,
      ].join("\n");

    const devProps = (target: Target, migrations: string) =>
      retainedD1Props({
        name: target.name,
        stage: target.name === "cire-db-dev" ? "dev" : "probe",
        readReplication: target.readReplication,
        jurisdiction: "default",
        locationHint: null,
        migrations,
        importFiles: [],
      });

    async function dump(DB: LocalD1) {
      const tables = await rows(
        DB,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      );
      const out: Record<string, string[]> = {};
      for (const { name } of tables) {
        // oxlint-disable-next-line no-await-in-loop -- one read per table, in order
        out[String(name)] = (await rows(DB, `SELECT * FROM "${String(name)}"`))
          .map((row) => JSON.stringify(row))
          .toSorted();
      }
      return out;
    }

    async function schemaOf(DB: LocalD1) {
      return rows(
        DB,
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('__alchemy_migrations', 'd1_migrations', 'd1_migrations_frozen') ORDER BY type, name",
      );
    }

    function emptyDb(target: Target, label: string): LocalDb {
      const dir = join(root, `${key.replace(/\W/g, "-")}-${target.name}-${label}`);
      mkdirSync(join(dir, "persist"), { recursive: true });
      return { target, dir, persist: join(dir, "persist") };
    }

    async function builtByAlchemy(target: Target, label: string, sources: MigrationSources) {
      const db = emptyDb(target, label);
      const local = await open(db);
      const { DB } = local.env;
      const api = cloudflare(DB, target);
      const migrations = flattened(target, join(db.dir, "built"), sources);
      const state = value(
        await reconcile(
          api.fetch,
          devProps(target, migrations),
          await adoptedState(api.fetch, target),
        ),
      );
      return { db, local, DB, api, state };
    }

    async function productionBeforeTheSquash(
      target: Target,
      label: string,
      sources: MigrationSources,
    ) {
      const db = copyOfHistory(target, `${key.replace(/\W/g, "-")}-${label}`);
      const local = await open(db);
      const { DB } = local.env;
      const state = await moveToAlchemy(DB, target, join(db.dir, "before"), sources);
      return { db, local, DB, api: cloudflare(DB, target), state };
    }

    test("S1 production: a ledger that holds the whole chain takes the release that ships the squash with no write", async () => {
      const target = production(SQUASH());
      const { db, local, DB, api, state } = await productionBeforeTheSquash(
        target,
        "squash-level",
        PRE_SQUASH_PRODUCTION,
      );
      try {
        const before = await dump(DB);
        const after = flattened(target, join(db.dir, "after"));
        const news = productionProps(target, after);
        expect(await diffOf(api.fetch, news, state)).toBeUndefined();
        api.sent.length = 0;
        value(await reconcile(api.fetch, news, state));
        record(CIRE, at("squashReleaseWrites"), stable(writes(api.sent)));
        expect(writes(api.sent)).toEqual([]);
        expect(await dump(DB)).toEqual(before);
        const { ledger, judged } = await counted(DB, target);
        record(CIRE, at("countsAfterTheSquash"), ledger);
        expect(ledger).toMatchObject({
          table: "__alchemy_migrations",
          unmatched: 0,
          rewritten: 0,
          pending: 0,
          skipped: 0,
          late: 0,
        } satisfies Partial<LedgerCounts>);
        expect(judged.refusals).toEqual([]);
      } finally {
        await local.dispose();
      }
    });

    test("S2 production: a ledger one migration behind takes the squash release with that migration's write alone, then nothing", async () => {
      const chain = migrationFiles({ source: LONG_LIVED });
      const last = chain.at(-1)!;
      const behind = join(root, `${key.replace(/\W/g, "-")}-long-lived-behind`);
      mkdirSync(behind, { recursive: true });
      for (const file of chain.slice(0, -1)) copyFileSync(file.path!, join(behind, file.name));
      const lagging: Target = { ...production(SQUASH()), history: [ARCHIVE, behind] };
      const { db, local, DB, api, state } = await productionBeforeTheSquash(
        lagging,
        "squash-behind",
        { ...PRE_SQUASH_PRODUCTION, source: behind },
      );
      try {
        const pre = await counted(DB, lagging);
        record(CIRE, at("countsOneBehindBeforeTheSquash"), pre.ledger);
        expect(pre.ledger).toMatchObject({
          pending: 1,
          skipped: 0,
          late: 0,
          rewritten: 0,
          unmatched: 0,
        });
        expect(pre.judged.refusals).toEqual([]);

        const news = productionProps(lagging, flattened(lagging, join(db.dir, "after")));
        api.sent.length = 0;
        const migrated = value(await reconcile(api.fetch, news, state));
        const sent = writes(api.sent);
        record(
          CIRE,
          at("squashReleaseWritesOneBehind"),
          stable(sent).map((sql) => sql.slice(-200)),
        );
        expect(sent).toEqual([appliedAs(last, migrated.migrationsHashes)]);
        api.sent.length = 0;
        value(await reconcile(api.fetch, news, migrated));
        expect(writes(api.sent)).toEqual([]);
        expect((await counted(DB, lagging)).ledger).toMatchObject({ pending: 0, rewritten: 0 });
      } finally {
        await local.dispose();
      }
    });

    test("S3 dev: a database Alchemy built from the chain before the squash takes the release that ships it with no write", async () => {
      const target = dev(SQUASH());
      const { db, local, DB, api, state } = await builtByAlchemy(target, "squash", PRE_SQUASH_DEV);
      try {
        const before = await dump(DB);
        const news = devProps(target, flattened(target, join(db.dir, "after")));
        expect(await diffOf(api.fetch, news, state)).toBeUndefined();
        api.sent.length = 0;
        value(await reconcile(api.fetch, news, state));
        record(target, at("squashReleaseWrites"), writes(api.sent));
        expect(writes(api.sent)).toEqual([]);
        expect(await dump(DB)).toEqual(before);
      } finally {
        await local.dispose();
      }
    });

    test("S4 a new database builds the whole schema from the baseline in one migration", async () => {
      const target = fresh(SQUASH());
      const { local, api } = await builtByAlchemy(target, "build", target.sources);
      try {
        const sent = writes(api.sent);
        const baseline = readFileSync(join(SQUASH(), "0001_initial.sql"), "utf8");
        const created = baseline.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER|VIEW) /gm) ?? [];
        record(target, at("buildWrites"), {
          count: sent.length,
          ledgerTable: sent[0]?.split("\n")[0],
          objectsCreated: created.length,
        });
        expect(sent).toHaveLength(2);
        expect(sent[0]).toMatch(/^CREATE TABLE IF NOT EXISTS "__alchemy_migrations" \(/);
        expect(sent[1]).toContain(`'0001_initial.sql', datetime('now'));`);
        expect(sent[1]!.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER|VIEW) /gm)).toHaveLength(
          created.length,
        );
      } finally {
        await local.dispose();
      }
    });

    test("S5 production, dev and a new database hold one schema at the squash", async () => {
      const atProduction = await productionBeforeTheSquash(
        production(SQUASH()),
        "squash-schema",
        PRE_SQUASH_PRODUCTION,
      );
      const atDev = await builtByAlchemy(dev(SQUASH()), "schema", PRE_SQUASH_DEV);
      const target = fresh(SQUASH());
      const atFresh = await builtByAlchemy(target, "schema", target.sources);
      try {
        const schema = await schemaOf(atFresh.DB);
        record(target, at("schemaObjects"), schema.length);
        expect(await schemaOf(atDev.DB)).toEqual(schema);
        expect(await schemaOf(atProduction.DB)).toEqual(schema);
      } finally {
        await atProduction.local.dispose();
        await atDev.local.dispose();
        await atFresh.local.dispose();
      }
    });

    test("S6 a database built before the squash, handed the new database's directory, is refused before any write", async () => {
      const target = dev(SQUASH());
      const { db, local, DB, state } = await builtByAlchemy(target, "refused", PRE_SQUASH_DEV);
      try {
        const before = await dump(DB);
        const api = cloudflare(DB, target);
        const exit = await reconcile(
          api.fetch,
          devProps(target, flattened(target, join(db.dir, "fresh"), fresh(SQUASH()).sources)),
          state,
        );
        const refusal = failure(exit);
        record(target, at("handedTheNewDirectory"), {
          refusal: refusal.split(":")[0],
          writes: writes(api.sent),
        });
        expect(refusal).toContain("RewrittenMigrationHistoryError");
        expect(writes(api.sent)).toEqual([]);
        expect(await dump(DB)).toEqual(before);
      } finally {
        await local.dispose();
      }
    });

    test("S7 production: each release after the squash applies the migrations it adds once, in order, then nothing", async () => {
      const atSquash = production(SQUASH());
      const { db, local, DB, api, state } = await productionBeforeTheSquash(
        atSquash,
        "after-the-squash",
        PRE_SQUASH_PRODUCTION,
      );
      try {
        const squashed = value(
          await reconcile(
            api.fetch,
            productionProps(atSquash, flattened(atSquash, join(db.dir, "squash"))),
            state,
          ),
        );
        const target = production(LATER());
        const news = productionProps(target, flattened(target, join(db.dir, "later")));
        api.sent.length = 0;
        const migrated = value(await reconcile(api.fetch, news, squashed));
        const sent = writes(api.sent);
        record(
          CIRE,
          at("laterReleaseWrites"),
          stable(sent).map((sql) => sql.slice(-200)),
        );
        expect(sent).toEqual(later().map((file) => appliedAs(file, migrated.migrationsHashes)));
        api.sent.length = 0;
        value(await reconcile(api.fetch, news, migrated));
        expect(writes(api.sent)).toEqual([]);
        const { ledger, judged } = await counted(DB, target);
        expect(ledger).toMatchObject({ unmatched: 0, rewritten: 0, pending: 0, skipped: 0 });
        expect(judged.refusals).toEqual([]);
      } finally {
        await local.dispose();
      }
    });

    test("S8 dev and a new database take the same later migrations, all three hold one schema, and the dev seed fills dev's and a new one's alike", async () => {
      const atSquash = production(SQUASH());
      const atProduction = await productionBeforeTheSquash(
        atSquash,
        "after-the-squash-schema",
        PRE_SQUASH_PRODUCTION,
      );
      const atDev = await builtByAlchemy(dev(SQUASH()), "after-the-squash", PRE_SQUASH_DEV);
      const target = fresh(LATER());
      const atFresh = await builtByAlchemy(target, "after-the-squash", target.sources);
      try {
        const productionTarget = production(LATER());
        value(
          await reconcile(
            atProduction.api.fetch,
            productionProps(
              productionTarget,
              flattened(productionTarget, join(atProduction.db.dir, "later")),
            ),
            atProduction.state,
          ),
        );
        const devTarget = dev(LATER());
        atDev.api.sent.length = 0;
        value(
          await reconcile(
            atDev.api.fetch,
            devProps(devTarget, flattened(devTarget, join(atDev.db.dir, "later"))),
            atDev.state,
          ),
        );
        expect(writes(atDev.api.sent)).toHaveLength(later().length);
        const built = writes(atFresh.api.sent);
        expect(built).toHaveLength(2 + later().length);
        later().forEach((file, i) =>
          expect(built[2 + i]).toContain(`'${file.name}', datetime('now'));`),
        );
        const schema = await schemaOf(atFresh.DB);
        record(target, at("schemaObjectsAfterTheSquash"), schema.length);
        expect(await schemaOf(atDev.DB)).toEqual(schema);
        expect(await schemaOf(atProduction.DB)).toEqual(schema);

        const seed = wrangler.unstable_splitSqlQuery(readFileSync(DEV_SEED, "utf8"));
        const counts: Record<string, unknown>[] = [];
        for (const DB of [atDev.DB, atFresh.DB]) {
          // oxlint-disable-next-line no-await-in-loop -- one database, then the other
          await DB.batch(seed.map((statement) => DB.prepare(statement)));
          // oxlint-disable-next-line no-await-in-loop -- one database, then the other
          const { counts: each } = await snapshot(DB);
          counts.push(
            Object.fromEntries(
              Object.entries(each).filter(([name]) => name !== "__alchemy_migrations"),
            ),
          );
        }
        record(target, at("seededRowCounts"), counts[1]);
        expect(counts[0]).toEqual(counts[1]);
      } finally {
        await atProduction.local.dispose();
        await atDev.local.dispose();
        await atFresh.local.dispose();
      }
    });
  });
}
