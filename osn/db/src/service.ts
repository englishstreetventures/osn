import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import type { D1Database } from "@cloudflare/workers-types";
import { makeDbLive, makeD1DbLive, type Db as DbHandle } from "@shared/db-utils";
import { Context, type Layer } from "effect";

const resolveLocalDbPath = (): string =>
  process.env.OSN_DATABASE_URL ||
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../data/osn.db");

export interface DbService {
  readonly db: DbHandle;
}

export class Db extends Context.Service<Db, DbService>()("@osn/db/Db") {}

/** bun:sqlite-backed layer — the `local` environment (dev servers + tests). */
export const DbLive = makeDbLive(Db, resolveLocalDbPath);

/** D1-backed layer for the Workers runtime (`dev`/`staging`/`prod`). */
export const makeDbD1Live = (d1: D1Database): Layer.Layer<Db> => makeD1DbLive(Db, d1);
