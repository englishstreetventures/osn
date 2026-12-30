import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { stageHosts } from "@shared/infra";
import { Response as MiniflareResponse, type Miniflare } from "miniflare";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { musubiDeclaration } from "../../src/declaration";
import { modulesOf, type BuiltWorker } from "./build";

/** The name the Musubi support Worker runs under beside the Worker that calls it. */
export const SUPPORT_WORKER = "musubi-support";

const MIGRATIONS = resolve(import.meta.dirname, "../../../support/migrations");

/** A built Musubi support Worker, for a service binding to reach. */
export interface BuiltSupport {
  readonly outdir: string;
  readonly built: BuiltWorker;
}

/**
 * Miniflare's options for a built Musubi support Worker: the vars, database
 * and mail binding dev declares, and none of the inbox's three settings.
 * Miniflare's mail binding refuses any sender the declaration does not list
 * and writes what is sent to a file.
 */
export function supportWorkerOptions({ outdir, built }: BuiltSupport) {
  const { vars, bindings } = musubiDeclaration({
    stage: "dev",
    hosts: stageHosts("example.test", "dev"),
    generatedDir: ".generated",
  }).musubiSupport;
  return {
    name: SUPPORT_WORKER,
    modules: modulesOf(outdir, built),
    modulesRoot: outdir,
    compatibilityDate: built.compatibility.date,
    compatibilityFlags: [...built.compatibility.flags],
    bindings: { ...vars },
    d1Databases: { DB: "musubi-support-db" },
    email: {
      send_email: Object.entries(bindings).flatMap(([name, binding]) =>
        binding.kind === "send-email"
          ? [{ name, allowed_sender_addresses: [...binding.senders] }]
          : [],
      ),
    },
    outboundService: () => new MiniflareResponse("not served", { status: 502 }),
  };
}

/** Applies the Musubi support Worker's migrations to its database in `mf`. */
export async function migrateSupport(mf: Miniflare): Promise<void> {
  const database = await mf.getD1Database("DB", SUPPORT_WORKER);
  for (const file of listMigrations(MIGRATIONS)) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8");
    for (const statement of migrationStatements(sql)) await database.prepare(statement).run();
  }
}
