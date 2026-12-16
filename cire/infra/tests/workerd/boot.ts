import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";

import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { PRODUCTION_STAGE_HOSTS, stageHosts, tierSecrets } from "@shared/infra";
import { Miniflare, Response as MiniflareResponse } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { cireDeclaration, cireProductionApis } from "../../src/declaration";
import { modulesOf, type BuiltWorker } from "./build";

export type Stage = "dev" | "production";

const MIGRATIONS = resolve(import.meta.dirname, "../../../db/migrations");

/** cire-api as the stack declares it on `stage`. */
export function cireApiOf(stage: Stage) {
  return stage === "production"
    ? cireProductionApis({ hosts: PRODUCTION_STAGE_HOSTS, generatedDir: ".generated" }).cireApi
    : cireDeclaration({
        stage,
        hosts: stageHosts("example.test", "dev"),
        generatedDir: ".generated",
        ownerSeat: false,
      }).cireApi;
}

const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/** The secret names `stage`'s tier gives cire-api, or with `everyTier` every name any tier may hold that `stage` does not forbid. */
export function secretNamesOf(stage: Stage, everyTier = false): string[] {
  const own = tierSecrets("cire-api", stage);
  if (!everyTier) return [...own.secrets, ...own.optional];
  const forbidden = new Set(own.forbidden);
  return [
    ...new Set(
      (["dev", "production"] as const).flatMap((tier) => {
        const row = tierSecrets("cire-api", tier);
        return row.secrets.concat(row.optional);
      }),
    ),
  ].filter((name) => !forbidden.has(name));
}

async function secretsOf(names: readonly string[]): Promise<Record<string, string>> {
  const pair = await generateArcKeyPair();
  const parsed: Record<string, string> = {
    CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk(pair.privateKey),
    OSN_API_URL: "https://osn.k11.invalid",
    STRIPE_SECRET_KEY: `sk_test_${randomHex(24)}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${randomHex(24)}`,
    STRIPE_PLATFORM_WEBHOOK_SECRET: `whsec_${randomHex(24)}`,
    STRIPE_CONNECT_CLIENT_ID: `ca_${randomHex(16)}`,
    CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: "",
    CIRE_OPS_EMAIL: "ops@k11.invalid",
  };
  return Object.fromEntries(names.map((name) => [name, parsed[name] ?? randomHex(32)]));
}

/** A booted cire-api, the `env` names and secret values it was given, and what workerd logged. */
export interface Booted {
  readonly mf: Miniflare;
  readonly served: readonly string[];
  readonly secrets: Readonly<Record<string, string>>;
  readonly logs: string[];
}

/** Boots a built cire-api in Miniflare with every binding and var the declaration gives it and the named secrets; outbound calls answer 502. */
export async function bootCireApi(
  outdir: string,
  built: BuiltWorker,
  stage: Stage,
  secretNames: readonly string[] = secretNamesOf(stage),
): Promise<Booted> {
  const api = cireApiOf(stage);
  const secrets = await secretsOf(secretNames);
  const bindings = Object.entries(api.bindings);
  const named = (kind: string) => bindings.filter(([, binding]) => binding.kind === kind);
  const [images] = named("images");
  const logs: string[] = [];
  const mf = new Miniflare({
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings: { ...api.vars, ...secrets },
    d1Databases: Object.fromEntries(named("d1").map(([name]) => [name, ":memory:"])),
    r2Buckets: named("r2").map(([name]) => name),
    ...(images === undefined ? {} : { images: { binding: images[0] } }),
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
      named("service").map(([name]) => [name, () => new MiniflareResponse(null, { status: 503 })]),
    ),
    outboundService: () => new MiniflareResponse("not served", { status: 502 }),
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
  for (const [name] of named("d1")) {
    const database = await mf.getD1Database(name);
    for (const file of listMigrations(MIGRATIONS)) {
      for (const statement of migrationStatements(readFileSync(join(MIGRATIONS, file), "utf8")))
        await database.prepare(statement).run();
    }
  }
  return {
    mf,
    served: [...Object.keys(api.vars), ...Object.keys(secrets), ...bindings.map(([name]) => name)],
    secrets,
    logs,
  };
}
