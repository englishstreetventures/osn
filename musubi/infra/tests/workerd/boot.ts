import type { Readable } from "node:stream";

import { createSchemaSql } from "@osn/db/testing";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import { PRODUCTION_STAGE_HOSTS, stageHosts, tierSecrets } from "@shared/infra/no-alchemy";
import { Miniflare, Response as MiniflareResponse } from "miniflare";

import { musubiDeclaration, musubiProductionApis } from "../../src/declaration";
import { AI_WORKER, aiWorkerOptions, migrateAi, type BuiltAi } from "./ai-worker";
import { modulesOf, type BuiltWorker } from "./build";
import {
  migrateSupport,
  SUPPORT_WORKER,
  supportWorkerOptions,
  type BuiltSupport,
} from "./support-worker";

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

/**
 * Boots a built osn-api in Miniflare with every binding, var and secret the
 * declaration gives it; an outbound call answers 502, and a service binding
 * 503. Given `ai`, each service binding the declaration points at the Musubi AI
 * Worker reaches that one instead, on a migrated database, and so does the one
 * at the Musubi support Worker given `support`. `extraSecrets` are those a
 * person sets by hand, which the inventory does not list.
 */
export async function bootOsnApi(
  outdir: string,
  built: BuiltWorker,
  stage: Stage,
  ai?: BuiltAi,
  extraSecrets: Readonly<Record<string, string>> = {},
  support?: BuiltSupport,
): Promise<Booted> {
  const api = osnApiOf(stage);
  const secrets = { ...(await secretsOf(stage)), ...extraSecrets };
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
                  : support !== undefined && binding.target.worker === "MusubiSupport"
                    ? { name: SUPPORT_WORKER, entrypoint: binding.target.entrypoint }
                    : () => new MiniflareResponse(null, { status: 503 }),
              ],
            ]
          : [],
      ),
    ),
    outboundService: () => new MiniflareResponse("not served", { status: 502 }),
  };
  const mf = new Miniflare({
    workers: [
      osnApi,
      ...(ai === undefined ? [] : [aiWorkerOptions(ai)]),
      ...(support === undefined ? [] : [supportWorkerOptions(support)]),
    ],
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
  if (ai !== undefined) await migrateAi(mf);
  if (support !== undefined) await migrateSupport(mf);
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
