import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { stageHosts } from "@shared/infra";
import {
  Response as MiniflareResponse,
  type Miniflare,
  type Request as MiniflareRequest,
} from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { musubiDeclaration } from "../../src/declaration";
import { modulesOf, type BuiltWorker } from "./build";

/** The name the Musubi AI Worker runs under beside the Worker that calls it. */
export const AI_WORKER = "musubi-ai";

const MIGRATIONS = resolve(import.meta.dirname, "../../../ai/migrations");

/** Its provider: the key it calls with, and what answers its outbound calls. */
export interface AiProvider {
  readonly key: string;
  handle(request: Request): Promise<Response>;
}

/** A built Musubi AI Worker, for a service binding to reach. */
export interface BuiltAi {
  readonly outdir: string;
  readonly built: BuiltWorker;
  /** Unset, it has no key and each outbound call answers 502. */
  readonly provider?: AiProvider;
}

const outboundTo = (provider: AiProvider | undefined) => async (request: MiniflareRequest) => {
  if (provider === undefined) return new MiniflareResponse("not served", { status: 502 });
  const answer = await provider.handle(
    new Request(request.url, {
      method: request.method,
      headers: [...request.headers],
      body: request.method === "GET" ? null : await request.arrayBuffer(),
    }),
  );
  return new MiniflareResponse(await answer.text(), {
    status: answer.status,
    headers: [...answer.headers],
  });
};

/** Miniflare's options for a built Musubi AI Worker: the vars, database and limiter dev declares, and `provider`. */
export function aiWorkerOptions({ outdir, built, provider }: BuiltAi) {
  const { vars, bindings } = musubiDeclaration({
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
    bindings: {
      ...vars,
      ...(provider === undefined ? undefined : { MUSUBI_AI_ANTHROPIC_KEY: provider.key }),
    },
    d1Databases: { DB: "musubi-ai-db" },
    ratelimits: Object.fromEntries(
      Object.entries(bindings).flatMap(([name, binding]) =>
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
    outboundService: outboundTo(provider),
  };
}

/** Applies the Musubi AI Worker's migrations to its database in `mf`. */
export async function migrateAi(mf: Miniflare): Promise<void> {
  const database = await mf.getD1Database("DB", AI_WORKER);
  for (const file of listMigrations(MIGRATIONS)) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8");
    for (const statement of migrationStatements(sql)) await database.prepare(statement).run();
  }
}
