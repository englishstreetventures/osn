import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";

import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto/jwk";
import {
  PRODUCTION_STAGE_HOSTS,
  type ServiceTarget,
  stageHosts,
  tierSecrets,
} from "@shared/infra/no-alchemy";
import {
  Miniflare,
  type Request as MiniflareRequest,
  Response as MiniflareResponse,
} from "miniflare";

import {
  AI_WORKER,
  aiWorkerOptions,
  migrateAi,
  type BuiltAi,
} from "../../../../musubi/infra/tests/workerd/ai-worker";
import {
  migrateSupport,
  SUPPORT_WORKER,
  supportWorkerOptions,
  type BuiltSupport,
} from "../../../../musubi/infra/tests/workerd/support-worker";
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

const CALLER = `
export default {
  async fetch(request, env) {
    const { binding, method, input } = await request.json();
    return Response.json(await env[binding][method](input));
  },
};
`;

/** The Worker that calls the Musubi AI Worker's two classes for a test: `POST { binding: "CIRE" | "ACCOUNT", method, input }`. */
export const AI_CALLER_WORKER = "ai-caller";

/** The Worker that calls the Musubi support Worker's `CireSupport` past cire-api: `POST { binding: "SUPPORT", method, input }`. */
export const SUPPORT_CALLER_WORKER = "support-caller";

/** The Musubi Workers for cire-api's bindings to reach, and what a test sets that the declaration does not. */
export interface Beside {
  /** For `AI`. */
  readonly ai?: BuiltAi;
  /** For `SUPPORT`. */
  readonly support?: BuiltSupport;
  /** The secrets a person sets by hand, which the inventory does not list. */
  readonly extraSecrets?: Readonly<Record<string, string>>;
  /** The vars no tier declares yet. */
  readonly extraVars?: Readonly<Record<string, string>>;
  /** Answers cire-api's outbound calls; the ones it leaves answer 502. */
  readonly outbound?: (request: MiniflareRequest) => Promise<MiniflareResponse | undefined>;
}

/**
 * Boots a built cire-api in Miniflare with every binding and var the
 * declaration gives it and the named secrets; an outbound call answers 502 and
 * a service binding 503. A binding the declaration points at a Musubi Worker
 * that `beside` holds reaches that one instead, on a migrated database, and
 * {@link AI_CALLER_WORKER} runs beside Musubi AI's, {@link SUPPORT_CALLER_WORKER}
 * beside Musubi support's.
 */
export async function bootCireApi(
  outdir: string,
  built: BuiltWorker,
  stage: Stage,
  secretNames: readonly string[] = secretNamesOf(stage),
  { ai, support, extraSecrets, extraVars, outbound }: Beside = {},
): Promise<Booted> {
  const api = cireApiOf(stage);
  const secrets = { ...(await secretsOf(secretNames)), ...extraSecrets };
  const bindings = Object.entries(api.bindings);
  const named = (kind: string) => bindings.filter(([, binding]) => binding.kind === kind);
  const [images] = named("images");
  const logs: string[] = [];
  const bound: Readonly<Record<string, string | undefined>> = {
    MusubiAi: ai && AI_WORKER,
    MusubiSupport: support && SUPPORT_WORKER,
  };
  const reached = ({ worker, entrypoint }: ServiceTarget) => {
    const name = bound[worker];
    return name === undefined
      ? () => new MiniflareResponse(null, { status: 503 })
      : { name, entrypoint };
  };
  const cireApi = {
    name: "cire-api",
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings: { ...api.vars, ...extraVars, ...secrets },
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
      bindings.flatMap(([name, binding]) =>
        binding.kind === "service" ? [[name, reached(binding.target)]] : [],
      ),
    ),
    outboundService: async (request: MiniflareRequest) =>
      (await outbound?.(request)) ?? new MiniflareResponse("not served", { status: 502 }),
  };
  const mf = new Miniflare({
    workers: [
      cireApi,
      ...(ai === undefined
        ? []
        : [
            aiWorkerOptions(ai),
            {
              name: AI_CALLER_WORKER,
              modules: true,
              script: CALLER,
              compatibilityDate: built.compatibility.date,
              serviceBindings: {
                CIRE: { name: AI_WORKER, entrypoint: "CireAi" },
                ACCOUNT: { name: AI_WORKER, entrypoint: "AiAccount" },
              },
            },
          ]),
      ...(support === undefined
        ? []
        : [
            supportWorkerOptions(support),
            {
              name: SUPPORT_CALLER_WORKER,
              modules: true,
              script: CALLER,
              compatibilityDate: built.compatibility.date,
              serviceBindings: {
                SUPPORT: { name: SUPPORT_WORKER, entrypoint: "CireSupport" },
              },
            },
          ]),
    ],
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
  if (ai !== undefined) await migrateAi(mf);
  if (support !== undefined) await migrateSupport(mf);
  for (const [name] of named("d1")) {
    const database = await mf.getD1Database(name);
    for (const file of listMigrations(MIGRATIONS)) {
      for (const statement of migrationStatements(readFileSync(join(MIGRATIONS, file), "utf8")))
        await database.prepare(statement).run();
    }
  }
  return {
    mf,
    served: [
      ...Object.keys({ ...api.vars, ...extraVars, ...secrets }),
      ...bindings.map(([name]) => name),
    ],
    secrets,
    logs,
  };
}
