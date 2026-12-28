import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";

import { createSchemaSql } from "@osn/db/testing";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { PRODUCTION_STAGE_HOSTS, stageHosts, tierSecrets } from "@shared/infra/no-alchemy";
import { Miniflare, Response as MiniflareResponse } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { musubiDeclaration, musubiProductionApis } from "../../src/declaration";
import { modulesOf, type BuiltWorker } from "./build";

export type Stage = "dev" | "production";

/** osn-api as the stack declares it on `stage`. */
export function osnApiOf(stage: Stage) {
  return stage === "production"
    ? musubiProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" }).osnApi
    : musubiDeclaration({
        stage,
        hosts: stageHosts("example.test", "dev"),
        generatedDir: ".generated",
      }).osnApi;
}

const randomBase64 = (bytes: number): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));

async function secretsOf(stage: Stage): Promise<Record<string, string>> {
  const row = tierSecrets("osn-api", stage);
  const pair = await generateArcKeyPair();
  const parsed: Record<string, string> = {
    OSN_JWT_PRIVATE_KEY: btoa(await exportKeyToJwk(pair.privateKey)),
    OSN_JWT_PUBLIC_KEY: btoa(await exportKeyToJwk(pair.publicKey)),
    OSN_TOTP_ENCRYPTION_KEY: randomBase64(32),
    OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: randomBase64(32),
  };
  return Object.fromEntries(
    [...row.secrets, ...row.optional].map((name) => [name, parsed[name] ?? randomBase64(48)]),
  );
}

/** A booted osn-api, the `env` names and secrets it was given, and what workerd logged. */
export interface Booted {
  readonly mf: Miniflare;
  readonly served: readonly string[];
  readonly secrets: Readonly<Record<string, string>>;
  readonly logs: string[];
}

/** The name the Musubi AI Worker runs under beside osn-api. */
export const AI_WORKER = "musubi-ai";

const AI_MIGRATIONS = resolve(import.meta.dirname, "../../../ai/migrations");

/** A built Musubi AI Worker, for osn-api's `AI` to reach. */
export interface BuiltAi {
  readonly outdir: string;
  readonly built: BuiltWorker;
}

const aiWorker = ({ outdir, built }: BuiltAi) => {
  const { vars } = musubiDeclaration({
    stage: "dev",
    hosts: stageHosts("example.test", "dev"),
    generatedDir: ".generated",
  }).musubiAi;
  return {
    name: AI_WORKER,
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings: { ...vars },
    d1Databases: { DB: "musubi-ai-db" },
  };
};

async function migrateAi(mf: Miniflare): Promise<void> {
  const database = await mf.getD1Database("DB", AI_WORKER);
  for (const file of listMigrations(AI_MIGRATIONS)) {
    const sql = readFileSync(join(AI_MIGRATIONS, file), "utf8");
    for (const statement of migrationStatements(sql)) await database.prepare(statement).run();
  }
}

/**
 * Boots a built osn-api in Miniflare with every binding, var and secret the
 * declaration gives it; an outbound call answers 502, and a service binding
 * 503. Given `ai`, each service binding the declaration points at the Musubi AI
 * Worker reaches that one instead, on a migrated database.
 */
export async function bootOsnApi(
  outdir: string,
  built: BuiltWorker,
  stage: Stage,
  ai?: BuiltAi,
): Promise<Booted> {
  const api = osnApiOf(stage);
  const secrets = await secretsOf(stage);
  const bindings = Object.entries(api.bindings);
  const named = (kind: string) => bindings.filter(([, binding]) => binding.kind === kind);
  const logs: string[] = [];
  const osnApi = {
    name: "osn-api",
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings: { ...api.vars, ...secrets },
    d1Databases: Object.fromEntries(named("d1").map(([name]) => [name, ":memory:"])),
    r2Buckets: named("r2").map(([name]) => name),
    durableObjects: Object.fromEntries(
      bindings.flatMap(([name, binding]) =>
        binding.kind === "durable-object"
          ? [[name, { className: binding.className, useSQLite: true }]]
          : [],
      ),
    ),
    ratelimits: Object.fromEntries(
      bindings.flatMap(([name, binding]) =>
        binding.kind === "ratelimit"
          ? [
              [
                name,
                {
                  namespace_id: String(binding.namespaceId),
                  simple: { limit: binding.limit, period: binding.period },
                },
              ],
            ]
          : [],
      ),
    ),
    serviceBindings: Object.fromEntries(
      bindings.flatMap(([name, binding]) =>
        binding.kind === "service"
          ? [
              [
                name,
                ai !== undefined && binding.target.worker === "MusubiAi"
                  ? { name: AI_WORKER, entrypoint: binding.target.entrypoint }
                  : () => new MiniflareResponse(null, { status: 503 }),
              ],
            ]
          : [],
      ),
    ),
    outboundService: () => new MiniflareResponse("not served", { status: 502 }),
  };
  const mf = new Miniflare({
    workers: ai === undefined ? [osnApi] : [osnApi, aiWorker(ai)],
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
  if (ai !== undefined) await migrateAi(mf);
  const [db] = named("d1");
  if (db !== undefined) {
    const database = await mf.getD1Database(db[0]);
    for (const statement of createSchemaSql()) await database.prepare(statement).run();
  }
  return {
    mf,
    secrets,
    served: [...Object.keys(api.vars), ...Object.keys(secrets), ...bindings.map(([name]) => name)],
    logs,
  };
}
