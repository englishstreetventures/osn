#!/usr/bin/env bun
/**
 * One-shot operator actions on production, run by
 * .github/workflows/production-operator.yml. Each action that touches
 * production runs in a job bound to the `production` Environment, so a person
 * approves it first, and no agent or laptop holds a production credential.
 *
 *   bun --no-install scripts/production-operator.ts <action>
 *
 *   check-window            WINDOW_START, WINDOW_END. No secret, no request.
 *   plan-register           GITHUB_TOKEN, GITHUB_REPOSITORY. Reads which commit
 *                           production cire-api and osn-api run, the scopes
 *                           cire-api signs with there, and how osn-api there
 *                           takes them. Writes `commit`, `scopes` and `method`
 *                           to GITHUB_OUTPUT. No production secret.
 *   register-cire-arc       INTERNAL_SERVICE_SECRET, EXPECTED_COMMIT,
 *                           EXPECTED_METHOD, GITHUB_TOKEN, GITHUB_REPOSITORY.
 *                           Renews the scopes of cire-api's registration at
 *                           production osn-api.
 *   count-deletion-fanouts  CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN,
 *                           WINDOW_START, WINDOW_END. Two counts from
 *                           production zap-db-prod.
 *   check-notice            NOTICE_ID, DRY_RUN, RESEND_UNCONFIRMED, MAX_SENDS,
 *                           GITHUB_TOKEN, GITHUB_REPOSITORY. Reads the
 *                           change notice in the registry at the commit
 *                           production osn-api runs, shows it in full, and
 *                           writes `osn_commit` and `notice_digest` to
 *                           GITHUB_OUTPUT. No production secret.
 *   send-change-notice      OSN_CHANGE_NOTICE_SECRET, the four inputs above,
 *                           EXPECTED_OSN_COMMIT, EXPECTED_NOTICE_DIGEST,
 *                           GITHUB_TOKEN, GITHUB_REPOSITORY. Mails the notice
 *                           to every account through production osn-api, at
 *                           most MAX_SENDS addresses this run, or with DRY_RUN
 *                           only counts them. osn-api holds the addresses; the
 *                           runner sees counts.
 *   plan-display-names      DRY_RUN. No secret, no request. Says what the
 *                           display-name run will do.
 *   normalise-display-names OSN_CHANGE_NOTICE_SECRET, DRY_RUN. Applies the
 *                           display-name rule to every profile's stored name
 *                           through production osn-api, call after call until
 *                           the run finishes, or with DRY_RUN only counts what
 *                           it would change. osn-api reads the names; the
 *                           runner sees counts.
 *   plan-cire-manage-data-link
 *                           No secret, no request. Shows the database, the
 *                           client id and the address that
 *                           set-cire-manage-data-link writes.
 *   set-cire-manage-data-link
 *                           CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN. Sets
 *                           `manage_data_url` on cire's client row in
 *                           production osn-db-prod, with one UPDATE whose two
 *                           values are bound parameters, and prints how many
 *                           rows changed.
 *   check-replay            PRODUCT, RESTORE_POINT, RESTORED_AT, DRY_RUN,
 *                           LOST_WITHDRAWALS_BEFORE, RELEASE_HOLDS. No secret,
 *                           no request: checks the inputs and says what the
 *                           run will do and by when it must start.
 *   replay-deletions        the same inputs, and the chosen product's
 *                           OSN_DELETION_REPLAY_SECRET or
 *                           ZAP_DELETION_REPLAY_SECRET. Replays that product's
 *                           deletion records after a restore of its database
 *                           (wiki/compliance/backup-dr.md), call after call
 *                           until done, or releases the osn holds RELEASE_HOLDS
 *                           names. The runner sees counts.
 *
 * Run logs on this repository are public. No path prints a token, a bearer,
 * an account id, a row or any response body: a refusal prints the HTTP status,
 * a fixed hint, Cloudflare's numeric error codes, or an error's class name.
 * A request never follows a redirect, so a bearer goes to the host named here
 * and nowhere else.
 *
 * register-cire-arc writes no key of cire-api's own. osn-api keeps a service's
 * scopes on the service (`service_accounts`, osn/db/src/schema/index.ts) and
 * checks a token against them through whichever live key signed it
 * (shared/crypto/src/arc.ts, resolvePublicKey). How the action sets them
 * depends on the commit production osn-api runs:
 *
 *   renew     the commit has `PUT /graph/internal/service-scopes/:serviceId`
 *             (osn/api/src/routes/graph-internal.ts): one request with the
 *             scopes and no key. osn-api refuses it, writing nothing, unless
 *             cire-api already has a row and a live key.
 *   fallback  it has not: the action registers a key generated here through
 *             `POST /graph/internal/register-service`, under a new key id,
 *             already expired, whose private half is never exported, and then
 *             revokes that key id. The scopes reach cire-api's real key through
 *             the service row, and the throwaway key verifies nothing; each run
 *             leaves one expired, revoked row under cire-api in
 *             `service_account_keys`.
 *
 * The scopes are the `ARC_*_SCOPE` constants of
 * cire/api/src/services/osn-bridge.ts at the commit production cire-api runs,
 * as the release planner finds it (scripts/release-plan.ts, lastDeployed), and
 * each must be in `PERMITTED_SCOPES` at the commit production osn-api runs. The
 * register job reads them again when it runs and refuses, before any request,
 * unless cire-api's commit and the method are still the ones the check job
 * showed the approver.
 *
 * set-cire-manage-data-link writes an address built here, never one typed at
 * dispatch: cire's removal screen on the organiser portal's production host,
 * by the rule the musubi stack's dev seed uses
 * (musubi/infra/src/manage-data-links.ts). The check job shows it to the
 * approver, and both jobs build it from the run's one commit. Setting one
 * fixed value, the update is safe to send again.
 *
 * Everything it loads, smoke-check.ts (for CI_USER_AGENT),
 * manage-data-links.ts, and release-plan.ts with what they import, imports
 * only Bun, Node built-ins and other repository files, so `--no-install`
 * holds: a package import fails rather than being fetched beside a
 * production secret. Test R14 walks that import graph. Top-level code in any
 * of those files runs beside the secret too.
 * release-plan.ts is loaded only by the two actions that read deployment
 * records.
 *
 * Exit codes: 0 done; 1 refused, or a request failed; 2 a usage error, before
 * any request.
 */

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { cireManageDataUrl } from "../musubi/infra/src/manage-data-links";
import {
  type ChangeNotice,
  NOTICE_ID_PATTERN,
  noticeDigest,
  parseChangeNotices,
  takesEffectSeconds,
} from "../osn/api/src/services/change-notice-registry";
import { PRODUCTION_HOSTS } from "../shared/infra/src/production-sites";
import { CI_USER_AGENT } from "./smoke-check";

/** The production D1 database zap-api's erasures are recorded in (zap/api/wrangler.toml, `[[env.production.d1_databases]]`). */
export const ZAP_DATABASE = "zap-db-prod";
/** The production D1 database osn-api reads (osn/api/wrangler.toml, `[[env.production.d1_databases]]`). */
export const OSN_DATABASE = "osn-db-prod";
/** cire's OIDC client at production osn-api (osn/api/wrangler.toml, `CIRE_OIDC_CLIENT_ID`). */
export const CIRE_CLIENT_ID = "cid_cire";
/** cire's manage-your-data link in production: the organiser portal's removal screen. */
export const CIRE_MANAGE_DATA_URL = cireManageDataUrl(`https://${PRODUCTION_HOSTS.cireHost}`);
/**
 * The one write set-cire-manage-data-link sends: the address, then the client
 * id, both bound. `client_id` is unique, so it returns at most one row, and
 * the rows it returns are what the action counts.
 */
export const SET_MANAGE_DATA_SQL =
  "UPDATE oauth_clients SET manage_data_url = ? WHERE client_id = ? RETURNING client_id";
/** The migration that adds `oauth_clients.manage_data_url` (osn/db/drizzle). */
const MANAGE_DATA_MIGRATION = "20261119150713_oauth_clients_manage_data_url";
export const SERVICE_ID = "cire-api";
export const OSN_BRIDGE = "cire/api/src/services/osn-bridge.ts";
export const GRAPH_INTERNAL = "osn/api/src/routes/graph-internal.ts";
/** osn-api's scope renewal, under `/graph/internal`, the route group's prefix. */
export const RENEW_PATH = `/graph/internal/service-scopes/${encodeURIComponent(SERVICE_ID)}`;
const OSN_API_ORIGIN = `https://${PRODUCTION_HOSTS.osnApi}`;
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const ROOT = join(import.meta.dir, "..");

// Removed by englishstreetventures/osn#2432 with the fallback below.
/** How far in the past the throwaway key expires, in seconds. */
const EXPIRED_BY = 60;
const OSN_TIMEOUT_MS = 30_000;
const CLOUDFLARE_TIMEOUT_MS = 15_000;
/** Waits between tries of one Cloudflare request after a network error, a 429 or a 5xx. */
const RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000];

export interface Deps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  /** One line to stdout. */
  readonly out: (line: string) => void;
  /** One line to stderr. */
  readonly err: (line: string) => void;
  readonly appendFile: (path: string, text: string) => void;
  /** Unix seconds. */
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly randomUUID: () => string;
  /** A fresh public JWK whose private half is never exported. */
  readonly generatePublicJwk: () => Promise<string>;
  /** A file of this checkout, by repository path. */
  readonly readFile: (path: string) => string;
  /** A file at a commit, or undefined when git cannot show it. */
  readonly gitShow: (commit: string, path: string) => string | undefined;
  /** The commit each of cire_api and osn_api last deployed to production. */
  readonly productionCommits: () => Promise<ReadonlyMap<string, string>>;
}

/** A refusal whose message is written here and holds nothing read from outside. */
class Refusal extends Error {
  override readonly name = "Refusal";
}

/** A usage error, raised before any request. */
class UsageError extends Error {
  override readonly name = "UsageError";
}

const SHA = /^[0-9a-f]{40}$/;
const SCOPE = /^[a-z0-9_:-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const required = (env: Deps["env"], name: string): string => {
  const value = env[name] ?? "";
  if (value === "") throw new UsageError(`${name} is not set.`);
  return value;
};

// ── the window ──────────────────────────────────────────────────────────────

export interface Window {
  readonly start: number;
  readonly end: number;
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function parseInstant(name: string, value: string | undefined): number {
  if (value === undefined || !INSTANT.test(value)) {
    throw new UsageError(`${name} must be an instant written YYYY-MM-DDTHH:MM:SSZ.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value.replace("Z", ".000Z")) {
    throw new UsageError(`${name} is not a date and time that exists.`);
  }
  return ms / 1000;
}

/** The window from WINDOW_START and WINDOW_END, in unix seconds, both ends included. */
export function parseWindow(env: Deps["env"]): Window {
  const start = parseInstant("WINDOW_START", env.WINDOW_START);
  const end = parseInstant("WINDOW_END", env.WINDOW_END);
  if (end <= start) throw new UsageError("WINDOW_END must be after WINDOW_START.");
  return { start, end };
}

/** One read-only statement: the rows inside the window, and every row. */
export function countSql(window: Window): string {
  for (const edge of [window.start, window.end]) {
    if (!Number.isSafeInteger(edge)) throw new UsageError("A window edge is not a whole second.");
  }
  return `SELECT (SELECT COUNT(*) FROM zap_account_purges WHERE processed_at BETWEEN ${window.start} AND ${window.end}) AS in_window, (SELECT COUNT(*) FROM zap_account_purges) AS total`;
}

// ── Cloudflare ──────────────────────────────────────────────────────────────

interface Envelope {
  readonly status: number;
  readonly success: boolean;
  readonly codes: readonly number[];
  readonly result: unknown;
}

type Json = string | number | boolean | null | readonly Json[] | Answered;
/** An object an API answered, each field checked before use. */
interface Answered {
  readonly [key: string]: Json;
}

const isRecord = (value: unknown): value is Answered =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Request headers carrying `bearer`, and a JSON content type when there is a body. */
function bearerHeaders(bearer: string, body: unknown): Headers {
  const headers = new Headers({ authorization: `Bearer ${bearer}` });
  if (body !== undefined) headers.set("content-type", "application/json");
  return headers;
}

/**
 * Headers for a request to osn-api's public host. It carries CI_USER_AGENT,
 * as every check of a deployed host does: Cloudflare's Bot Fight Mode answers
 * a GitHub runner's request that carries Bun's own user agent with a
 * challenge, in the Worker's place (scripts/smoke-check.ts). The Cloudflare
 * API is not behind it, so its requests keep Bun's.
 */
function osnApiHeaders(bearer: string, body: unknown): Headers {
  const headers = bearerHeaders(bearer, body);
  headers.set("user-agent", CI_USER_AGENT);
  return headers;
}

/**
 * One request to the v4 API, tried again after a network error, a 429 or a
 * 5xx. Each request this script sends is a read, or the one UPDATE that sets a
 * fixed value, so a second try changes nothing the first did not. `label`
 * names the request in every message; the URL, which holds the account id, is
 * never printed.
 */
async function cloudflareRequest(
  deps: Deps,
  label: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<Envelope> {
  const account = required(deps.env, "CLOUDFLARE_ACCOUNT_ID");
  const token = required(deps.env, "CLOUDFLARE_API_TOKEN");
  let last = "";
  for (const delay of [...RETRY_DELAYS_MS, undefined]) {
    let response: Response;
    try {
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      response = await deps.fetch(`${CLOUDFLARE_API}/accounts/${account}${path}`, {
        method,
        headers: bearerHeaders(token, body),
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
      });
    } catch (error) {
      last = `did not complete (${error instanceof Error ? error.name : "unknown error"})`;
      if (delay === undefined) break;
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      await deps.sleep(delay);
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      last = `answered ${response.status}`;
      if (delay === undefined) break;
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      await deps.sleep(delay);
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- one answer per try
    const answer: unknown = await response.json().catch(() => undefined);
    const errors = isRecord(answer) && Array.isArray(answer.errors) ? answer.errors : [];
    const codes = errors.flatMap((error: unknown) =>
      isRecord(error) && typeof error.code === "number" && Number.isSafeInteger(error.code)
        ? [error.code]
        : [],
    );
    const envelope: Envelope = {
      status: response.status,
      success: response.status === 200 && isRecord(answer) && answer.success === true,
      codes,
      result: isRecord(answer) ? answer.result : undefined,
    };
    if (!envelope.success) {
      const listed = codes.length > 0 ? `, codes ${codes.join(", ")}` : "";
      throw new Refusal(
        `${label} answered ${envelope.status}${listed}. Nothing from the answer is printed.`,
      );
    }
    return envelope;
  }
  throw new Refusal(`${label} failed after ${RETRY_DELAYS_MS.length + 1} tries; the last ${last}.`);
}

/** The id of the one D1 database in the account named exactly `name`. */
async function databaseId(deps: Deps, name: string): Promise<string> {
  const listing = await cloudflareRequest(
    deps,
    `Listing the D1 databases named ${name}`,
    "GET",
    `/d1/database?name=${encodeURIComponent(name)}&per_page=100`,
  );
  const databases = Array.isArray(listing.result) ? listing.result : [];
  const exact = databases.filter((database) => isRecord(database) && database.name === name);
  if (exact.length !== 1) {
    throw new Refusal(
      `Found ${exact.length} D1 databases named exactly ${name} in the account; expected one.`,
    );
  }
  const [database] = exact;
  const uuid = isRecord(database) ? database.uuid : undefined;
  if (typeof uuid !== "string" || !UUID.test(uuid)) {
    throw new Refusal(`The listing's ${name} has no database id of the expected form.`);
  }
  return uuid;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

interface PurgeCounts {
  readonly inWindow: number;
  readonly total: number;
}

/** The two counts the query answers, or a refusal that prints nothing from the answer. */
function readCounts(result: unknown): PurgeCounts {
  const unreadable = new Refusal(
    "The count query answered in a form this script does not read; nothing from it is printed.",
  );
  if (!Array.isArray(result) || result.length !== 1) throw unreadable;
  const [statement] = result;
  if (!isRecord(statement) || statement.success !== true || !Array.isArray(statement.results)) {
    throw unreadable;
  }
  if (statement.results.length !== 1) throw unreadable;
  const [row] = statement.results;
  if (!isRecord(row) || Object.keys(row).toSorted().join(",") !== "in_window,total") {
    throw unreadable;
  }
  const { in_window: inWindow, total } = row;
  if (!isCount(inWindow) || !isCount(total) || inWindow > total) throw unreadable;
  return { inWindow, total };
}

async function countDeletionFanouts(deps: Deps): Promise<void> {
  const window = parseWindow(deps.env);
  required(deps.env, "CLOUDFLARE_ACCOUNT_ID");
  required(deps.env, "CLOUDFLARE_API_TOKEN");
  const uuid = await databaseId(deps, ZAP_DATABASE);
  const answer = await cloudflareRequest(
    deps,
    "The count query",
    "POST",
    `/d1/database/${uuid}/query`,
    {
      sql: countSql(window),
    },
  );
  const { inWindow, total } = readCounts(answer.result);
  const lines = [
    `Zap erasures recorded in zap_account_purges (${ZAP_DATABASE}):`,
    `  processed from ${deps.env.WINDOW_START} to ${deps.env.WINDOW_END}, both ends included: ${inWindow}`,
    `  total: ${total}`,
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

// ── cire's manage-your-data link ────────────────────────────────────────────

/** Ends every refusal of the update: the one step the operator may take next. */
const SEND_AGAIN = "Dispatching again is safe: the action sets one fixed value.";

/**
 * How many rows the update returned, or a refusal that prints nothing from the
 * answer. Each row must be exactly cire's client id, as `RETURNING client_id`
 * sends it.
 */
function readReturned(result: unknown): number {
  const unreadable = new Refusal(
    `The update answered in a form this script does not read; it may have changed the row. Nothing from the answer is printed. ${SEND_AGAIN}`,
  );
  if (!Array.isArray(result) || result.length !== 1) throw unreadable;
  const [statement] = result;
  if (!isRecord(statement) || statement.success !== true || !Array.isArray(statement.results)) {
    throw unreadable;
  }
  for (const row of statement.results) {
    if (
      !isRecord(row) ||
      Object.keys(row).join(",") !== "client_id" ||
      row.client_id !== CIRE_CLIENT_ID
    ) {
      throw unreadable;
    }
  }
  return statement.results.length;
}

function planCireManageDataLink(deps: Deps): void {
  const lines = [
    `Database: ${OSN_DATABASE}, table oauth_clients.`,
    `Client id: ${CIRE_CLIENT_ID}`,
    `Address: ${CIRE_MANAGE_DATA_URL}`,
    "Approving set-cire-manage-data-link sets that client's manage_data_url to that address and prints how many rows changed.",
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

async function setCireManageDataLink(deps: Deps): Promise<void> {
  required(deps.env, "CLOUDFLARE_ACCOUNT_ID");
  required(deps.env, "CLOUDFLARE_API_TOKEN");
  const setting = `Setting manage_data_url of client ${CIRE_CLIENT_ID} in ${OSN_DATABASE} to ${CIRE_MANAGE_DATA_URL}.`;
  deps.out(setting);
  const uuid = await databaseId(deps, OSN_DATABASE);
  let answer: Envelope;
  try {
    answer = await cloudflareRequest(deps, "The update", "POST", `/d1/database/${uuid}/query`, {
      sql: SET_MANAGE_DATA_SQL,
      params: [CIRE_MANAGE_DATA_URL, CIRE_CLIENT_ID],
    });
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    throw new Refusal(
      `${error.message} ${SEND_AGAIN} If ${OSN_DATABASE} has no manage_data_url column yet, D1 refuses the statement and writes nothing: run the action after the release that ships migration ${MANAGE_DATA_MIGRATION}.`,
    );
  }
  const rows = readReturned(answer.result);
  if (rows === 0) {
    throw new Refusal(
      `No row of oauth_clients in ${OSN_DATABASE} has client_id ${CIRE_CLIENT_ID}, so nothing changed. Register cire's client first (wiki/shared/production-deploy.md §3.5).`,
    );
  }
  if (rows !== 1) {
    throw new Refusal(
      `The update returned ${rows} rows, not 1, though client_id is unique. Nothing from them is printed.`,
    );
  }
  deps.out("1 row changed");
  summary(deps, [setting, "1 row changed"]);
}

// ── the scopes production cire-api signs with ───────────────────────────────

/**
 * The scopes a version of osn-bridge.ts signs with: each `const ARC_…SCOPE`
 * at the start of a line, in source order, once each. A constant inside a
 * comment does not start a line with `const`, so it never counts.
 */
export function scopesIn(source: string): string[] {
  const scopes: string[] = [];
  for (const match of source.matchAll(/^const ARC_\w*SCOPE = "([^"]+)";$/gm)) {
    const scope = match[1] ?? "";
    if (!SCOPE.test(scope)) throw new Refusal("An ARC_*_SCOPE constant is not a scope name.");
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  return scopes;
}

/** The scopes a version of graph-internal.ts lets a service register. */
export function permittedIn(source: string): string[] {
  const block = /const PERMITTED_SCOPES = new Set\(\[([\s\S]*?)\]\)/.exec(source)?.[1] ?? "";
  return [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
}

/**
 * Whether a version of graph-internal.ts declares the scope renewal: a line
 * that starts, after spaces, with `.put(`, and the route's path next, on that
 * line or the one after, as the formatter writes it. A `//` or ` * ` comment
 * line never starts that way. Two things it would still count, and that no
 * version has held: the route inside a block comment whose lines carry no
 * leading `*`, and the route written in the file but not mounted.
 */
export function renewRouteIn(source: string): boolean {
  return /^[ \t]*\.put\(\s*"\/service-scopes\/:serviceId"/m.test(source);
}

/** How the action sets the scopes; `fallback` goes with englishstreetventures/osn#2432. */
export type Method = "renew" | "fallback";
const METHODS: readonly string[] = ["renew", "fallback"] satisfies readonly Method[];

interface ProductionScopes {
  readonly cireCommit: string;
  readonly osnCommit: string;
  readonly scopes: readonly string[];
  readonly method: Method;
}

async function productionScopes(deps: Deps): Promise<ProductionScopes> {
  required(deps.env, "GITHUB_TOKEN");
  required(deps.env, "GITHUB_REPOSITORY");
  let commits: ReadonlyMap<string, string>;
  try {
    commits = await deps.productionCommits();
  } catch (error) {
    throw new Refusal(
      `Reading production's deployment records failed (${error instanceof Error ? error.name : "unknown error"}).`,
    );
  }
  const commitOf = (surface: string): string => {
    const commit = commits.get(surface) ?? "";
    if (!SHA.test(commit)) {
      throw new Refusal(`No trusted production deployment record names ${surface}'s commit.`);
    }
    return commit;
  };
  const cireCommit = commitOf("cire_api");
  const osnCommit = commitOf("osn_api");
  const bridge = deps.gitShow(cireCommit, OSN_BRIDGE);
  if (bridge === undefined) {
    throw new Refusal(
      `git cannot show ${OSN_BRIDGE} at production cire-api's commit ${cireCommit}.`,
    );
  }
  const scopes = scopesIn(bridge);
  if (scopes.length === 0) {
    throw new Refusal(`${OSN_BRIDGE} at ${cireCommit} has no ARC_*_SCOPE constant.`);
  }
  const graph = deps.gitShow(osnCommit, GRAPH_INTERNAL);
  if (graph === undefined) {
    throw new Refusal(
      `git cannot show ${GRAPH_INTERNAL} at production osn-api's commit ${osnCommit}.`,
    );
  }
  const permitted = permittedIn(graph);
  if (permitted.length === 0) {
    throw new Refusal(`${GRAPH_INTERNAL} at ${osnCommit} has no PERMITTED_SCOPES.`);
  }
  const refused = scopes.filter((scope) => !permitted.includes(scope));
  if (refused.length > 0) {
    throw new Refusal(
      `Production osn-api (${osnCommit}) does not permit ${refused.join(", ")}, which production cire-api (${cireCommit}) signs with. Release osn-api first.`,
    );
  }
  return { cireCommit, osnCommit, scopes, method: renewRouteIn(graph) ? "renew" : "fallback" };
}

/** The line that tells the approver, and the run's log, how the scopes are sent. */
const methodLine = (planned: ProductionScopes): string =>
  planned.method === "renew"
    ? `Production osn-api serves PUT /graph/internal/service-scopes/:serviceId: the run sets the scopes and registers no key.`
    : `Production osn-api (${planned.osnCommit}) predates PUT /graph/internal/service-scopes/:serviceId: the run registers a throwaway key, already expired, and revokes it (englishstreetventures/osn#2432 removes this path).`;

async function planRegister(deps: Deps): Promise<void> {
  const planned = await productionScopes(deps);
  const lines = [
    `Production cire-api runs ${planned.cireCommit}; production osn-api runs ${planned.osnCommit}.`,
    `Approving register-cire-arc sets cire-api's ${planned.scopes.length} scopes at osn-api to: ${planned.scopes.join(", ")}.`,
    methodLine(planned),
  ];
  for (const line of lines) deps.out(line);
  const onMain = scopesIn(deps.readFile(OSN_BRIDGE));
  if (onMain.join(",") !== planned.scopes.join(",")) {
    deps.out(
      `::notice::main's ${OSN_BRIDGE} lists ${onMain.join(", ") || "no scope"}; production cire-api's lists ${planned.scopes.join(", ")}. The run registers production's.`,
    );
  }
  const output = deps.env.GITHUB_OUTPUT ?? "";
  if (output !== "") {
    deps.appendFile(
      output,
      `commit=${planned.cireCommit}\nscopes=${planned.scopes.join(",")}\nmethod=${planned.method}\n`,
    );
  }
  summary(deps, lines);
}

// ── register-cire-arc ───────────────────────────────────────────────────────

/** What each status of the fallback's registration means. */
const REGISTER_HINTS = new Map([
  [400, "osn-api refused the body: a scope it does not permit, or a key it cannot import."],
  [
    401,
    "osn-api refused the bearer: the production Environment's INTERNAL_SERVICE_SECRET is not the value osn-api holds.",
  ],
  [403, "Something in front of osn-api refused the request."],
  [404, "osn-api has no such route on this host."],
  [
    409,
    "osn-api refused the key id as revoked or as another service's; a fresh one never should be.",
  ],
  [422, "osn-api found the body malformed."],
  [429, "osn-api or Cloudflare limited the rate; dispatch again later."],
  [501, "osn-api holds no INTERNAL_SERVICE_SECRET, so registration is off."],
  [503, "osn-api is unavailable; dispatch again later."],
]);

/** What each status of the renewal means, beside the two refusals `RENEW_REFUSALS` names. */
const RENEW_HINTS = new Map([
  [400, "osn-api refused a scope it does not permit."],
  [
    401,
    "osn-api refused the bearer: the production Environment's INTERNAL_SERVICE_SECRET is not the value osn-api holds.",
  ],
  [403, "Something in front of osn-api refused the request."],
  [404, "osn-api has no such route on this host."],
  [409, "osn-api refused the renewal."],
  [422, "osn-api found the body malformed."],
  [429, "osn-api or Cloudflare limited the rate; dispatch again later."],
  [501, "osn-api holds no INTERNAL_SERVICE_SECRET, so registration is off."],
  [503, "osn-api is unavailable; dispatch again later."],
]);

/**
 * The renewal's two refusals, by the fixed token in the answer's `error`, the
 * only field of a body this script reads, and the one status osn-api sends it
 * with. A token under any other status gets that status's hint.
 */
const RENEW_REFUSALS = new Map([
  [
    "unknown_service",
    {
      status: 404,
      hint: "osn-api holds no registration for cire-api: register cire-api's key first, as wiki/shared/production-deploy.md §6.2 says.",
    },
  ],
  [
    "no_live_key",
    {
      status: 409,
      hint: "osn-api holds no live key for cire-api: each is revoked or expired. Register cire-api's new key first, as wiki/shared/production-deploy.md §6.2 says.",
    },
  ],
]);

/**
 * What the status means. `mitigated` is Cloudflare's `cf-mitigated` header:
 * null when absent, else its value when that is one short lower-case word, or
 * "" when it is anything else, which is never printed. `refusal` is one of
 * `RENEW_REFUSALS`' tokens, or undefined.
 */
const hintFor = (
  hints: ReadonlyMap<number, string>,
  sent: { readonly status: number; readonly mitigated: string | null; readonly refusal?: string },
): string => {
  if (sent.mitigated !== null) {
    const named = sent.mitigated === "" ? "cf-mitigated" : `cf-mitigated: ${sent.mitigated}`;
    return `Cloudflare answered in osn-api's place (${named}); the request never reached osn-api.`;
  }
  const refusal = sent.refusal === undefined ? undefined : RENEW_REFUSALS.get(sent.refusal);
  return (
    (refusal?.status === sent.status ? refusal.hint : undefined) ??
    hints.get(sent.status) ??
    (sent.status >= 300 && sent.status < 400
      ? "osn-api answered a redirect, which this script never follows with the bearer."
      : "osn-api did not store the scopes.")
  );
};

/** A `cf-mitigated` value fit to print: one short lower-case word, else "". */
const mitigation = (value: string | null): string | null =>
  value === null ? null : /^[a-z_-]{1,20}$/.test(value) ? value : "";

type Sent =
  | {
      readonly status: number;
      readonly ok: boolean;
      readonly mitigated: string | null;
      /** The answer's `error` when it is exactly one of `RENEW_REFUSALS`' tokens. */
      readonly refusal: string | undefined;
    }
  | { readonly failed: string };

/**
 * One request to osn-api with the bearer: its status, whether it said
 * `ok: true`, and its `error` only when that is one of the fixed refusal
 * tokens. Nothing else of the body is kept.
 */
async function toOsnApi(
  deps: Deps,
  bearer: string,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<Sent> {
  try {
    const response = await deps.fetch(`${OSN_API_ORIGIN}${path}`, {
      method,
      headers: osnApiHeaders(bearer, body),
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(OSN_TIMEOUT_MS),
    });
    const answer: unknown = await response.json().catch(() => undefined);
    const error = isRecord(answer) ? answer.error : undefined;
    return {
      status: response.status,
      ok: isRecord(answer) && answer.ok === true,
      mitigated: mitigation(response.headers.get("cf-mitigated")),
      refusal: typeof error === "string" && RENEW_REFUSALS.has(error) ? error : undefined,
    };
  } catch (error) {
    return { failed: error instanceof Error ? error.name : "unknown error" };
  }
}

async function registerCireArc(deps: Deps): Promise<void> {
  const bearer = required(deps.env, "INTERNAL_SERVICE_SECRET");
  const expected = required(deps.env, "EXPECTED_COMMIT");
  if (!SHA.test(expected)) throw new UsageError("EXPECTED_COMMIT is not a full commit SHA.");
  const expectedMethod = required(deps.env, "EXPECTED_METHOD");
  if (!METHODS.includes(expectedMethod)) {
    throw new UsageError(`EXPECTED_METHOD is not one of ${METHODS.join(", ")}.`);
  }
  const planned = await productionScopes(deps);
  if (planned.cireCommit !== expected) {
    throw new Refusal(
      `Production cire-api now runs ${planned.cireCommit}, not ${expected}, which the check job read and the approver saw. Nothing was sent. Dispatch again.`,
    );
  }
  if (planned.method !== expectedMethod) {
    throw new Refusal(
      `Production osn-api now runs ${planned.osnCommit}, which takes the scopes by the ${planned.method} method, not the ${expectedMethod} method the approver saw. Nothing was sent. Dispatch again.`,
    );
  }
  deps.out(methodLine(planned));
  if (planned.method === "renew") {
    await renewScopes(deps, bearer, planned);
  } else {
    await registerThrowaway(deps, bearer, planned);
  }
}

/** What a 200 that said `ok` shows, in the log and the run summary. */
function stored(deps: Deps, planned: ProductionScopes): void {
  const lines = [
    `osn-api answered 200: cire-api's ${planned.scopes.length} scopes are now ${planned.scopes.join(", ")}.`,
    "Each osn-api isolate keeps a key's scopes for up to 5 minutes, so a host's removal of their Cire data may answer 503 until then.",
    "A 200 shows osn-api stored the scopes; they apply only while cire-api's own key, CIRE_API_ARC_KEY_ID, is registered and live.",
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

/** One PUT of the scopes, with no key. osn-api writes nothing unless cire-api has a row and a live key. */
async function renewScopes(deps: Deps, bearer: string, planned: ProductionScopes): Promise<void> {
  const renewed = await toOsnApi(deps, bearer, "PUT", RENEW_PATH, { scopes: planned.scopes });
  if ("failed" in renewed) {
    throw new Refusal(
      `The renewal did not complete (${renewed.failed}); osn-api may or may not have stored the scopes. The renewal sets the whole list, so dispatching again is safe.`,
    );
  }
  if (renewed.status !== 200 || !renewed.ok) {
    throw new Refusal(
      `The renewal answered ${renewed.status}${renewed.status === 200 ? " without ok" : ""}. ${hintFor(RENEW_HINTS, renewed)}`,
    );
  }
  stored(deps, planned);
}

// Removed by englishstreetventures/osn#2432 once production osn-api serves the renewal.
/** The fallback: a throwaway key, registered already expired with the scopes, then revoked. */
async function registerThrowaway(
  deps: Deps,
  bearer: string,
  planned: ProductionScopes,
): Promise<void> {
  const keyId = deps.randomUUID();
  const registered = await toOsnApi(deps, bearer, "POST", "/graph/internal/register-service", {
    serviceId: SERVICE_ID,
    keyId,
    publicKeyJwk: await deps.generatePublicJwk(),
    allowedScopes: planned.scopes.join(","),
    expiresAt: deps.now() - EXPIRED_BY,
  });
  // The throwaway key may exist after a 200, a 5xx or a lost answer, so it is
  // revoked then. A 3xx or 4xx is a refusal before any write, and a 409 there
  // names a key id held by another service or already revoked, which this run
  // must not touch.
  const mayHaveWritten =
    "failed" in registered || registered.status === 200 || registered.status >= 500;
  const revoked = mayHaveWritten
    ? await toOsnApi(
        deps,
        bearer,
        "DELETE",
        `/graph/internal/service-keys/${encodeURIComponent(keyId)}`,
      )
    : undefined;

  if ("failed" in registered) {
    throw new Refusal(
      `The registration did not complete (${registered.failed}); osn-api may or may not have stored the scopes. Dispatch again.`,
    );
  }
  if (registered.status !== 200 || !registered.ok) {
    throw new Refusal(
      `The registration answered ${registered.status}${registered.status === 200 ? " without ok" : ""}. ${hintFor(REGISTER_HINTS, { status: registered.status, mitigated: registered.mitigated })}`,
    );
  }
  stored(deps, planned);
  if (revoked === undefined) return;
  if ("failed" in revoked) {
    deps.out(
      `::warning::Revoking the throwaway key did not complete (${revoked.failed}). It was registered already expired, so it verifies nothing.`,
    );
  } else if (revoked.status === 200) {
    deps.out("Revoking the throwaway key answered 200.");
  } else {
    deps.out(
      `::warning::Revoking the throwaway key answered ${revoked.status}. It was registered already expired, so it verifies nothing.`,
    );
  }
}

// ── change notices ──────────────────────────────────────────────────────────

/** The change-notice registry, by repository path, as production osn-api ships it. */
export const CHANGE_NOTICES_FILE = "osn/api/src/services/change-notices.json";
/** The most addresses one run may send: 1,000 calls of 100. */
const MAX_SENDS_CEILING = 100_000;
/** One call of osn-api sends at most this many. */
const NOTICE_BATCH = 100;
/** The pause between accepted batches: one request a second of Resend's ten per team. */
const NOTICE_GAP_MS = 1_000;
/** Waits after a 429, before giving up: Resend's rate limit, or its quota. */
const NOTICE_RATE_WAITS_MS: readonly number[] = [30_000, 60_000, 120_000];
/** Waits after a busy answer or an unknown outcome, before giving up. */
const NOTICE_RETRY_WAITS_MS: readonly number[] = [5_000, 10_000, 20_000];
/** A notice that takes effect sooner than this gets a warning in the check job. */
const NOTICE_LATE_SECONDS = 30 * 24 * 60 * 60;
const DIGEST = /^[0-9a-f]{64}$/;
const NOTICE_ID = new RegExp(NOTICE_ID_PATTERN);

interface NoticeInputs {
  readonly noticeId: string;
  readonly dryRun: boolean;
  readonly resendUnconfirmed: boolean;
  readonly maxSends: number;
}

const flag = (env: Deps["env"], name: string): boolean => {
  const value = env[name] ?? "";
  if (value !== "true" && value !== "false") throw new UsageError(`${name} must be true or false.`);
  return value === "true";
};

/** The dispatch's inputs, each checked before anything is read. */
function noticeInputs(env: Deps["env"]): NoticeInputs {
  const noticeId = required(env, "NOTICE_ID");
  if (!NOTICE_ID.test(noticeId)) throw new UsageError(`NOTICE_ID must match ${NOTICE_ID_PATTERN}.`);
  const dryRun = flag(env, "DRY_RUN");
  const resendUnconfirmed = flag(env, "RESEND_UNCONFIRMED");
  const raw = required(env, "MAX_SENDS");
  const maxSends = /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(maxSends >= 1 && maxSends <= MAX_SENDS_CEILING)) {
    throw new UsageError(`MAX_SENDS must be a whole number from 1 to ${MAX_SENDS_CEILING}.`);
  }
  return { noticeId, dryRun, resendUnconfirmed, maxSends };
}

interface ProductionNotice {
  readonly osnCommit: string;
  readonly notice: ChangeNotice;
  readonly digest: string;
}

/** The notice as production osn-api holds it: the registry at the commit it runs. */
async function productionNotice(deps: Deps, noticeId: string): Promise<ProductionNotice> {
  required(deps.env, "GITHUB_TOKEN");
  required(deps.env, "GITHUB_REPOSITORY");
  let commits: ReadonlyMap<string, string>;
  try {
    commits = await deps.productionCommits();
  } catch (error) {
    throw new Refusal(
      `Reading production's deployment records failed (${error instanceof Error ? error.name : "unknown error"}).`,
    );
  }
  const osnCommit = commits.get("osn_api") ?? "";
  if (!SHA.test(osnCommit)) {
    throw new Refusal("No trusted production deployment record names osn_api's commit.");
  }
  const source = deps.gitShow(osnCommit, CHANGE_NOTICES_FILE);
  if (source === undefined) {
    throw new Refusal(
      `git cannot show ${CHANGE_NOTICES_FILE} at production osn-api's commit ${osnCommit}: release osn-api with the notice first.`,
    );
  }
  let notices: ReadonlyMap<string, ChangeNotice>;
  try {
    notices = parseChangeNotices(JSON.parse(source));
  } catch (error) {
    throw new Refusal(
      `${CHANGE_NOTICES_FILE} at ${osnCommit} does not parse (${error instanceof Error ? error.name : "unknown error"}).`,
    );
  }
  const notice = notices.get(noticeId);
  if (notice === undefined) {
    throw new Refusal(
      `Production osn-api (${osnCommit}) holds no notice ${noticeId}: release osn-api with it first.`,
    );
  }
  return { osnCommit, notice, digest: await noticeDigest(notice) };
}

async function checkNotice(deps: Deps): Promise<void> {
  const inputs = noticeInputs(deps.env);
  const planned = await productionNotice(deps, inputs.noticeId);
  const { notice } = planned;
  const lines = [
    `Production osn-api runs ${planned.osnCommit}. The notice it would send, ${inputs.noticeId}:`,
    `  page: the ${notice.document}, at ${notice.path}`,
    `  takes effect: ${notice.takesEffect}`,
    "  what changes:",
    ...notice.changes.map((line) => `    - ${line}`),
    `  digest: ${planned.digest}`,
    inputs.dryRun
      ? "Approving counts the accounts it would reach, and sends nothing."
      : `Approving sends it to at most ${inputs.maxSends} accounts this run${inputs.resendUnconfirmed ? ", first sending again a batch whose outcome osn-api could not confirm: some in it may get the notice twice" : ""}.`,
  ];
  const ahead = takesEffectSeconds(notice) - deps.now();
  // The email says the changes "take effect on" the day: a day already past
  // needs a notice of its own, in words that hold.
  if (ahead <= 0) {
    throw new Refusal(
      `${inputs.noticeId} took effect on ${notice.takesEffect}: its email would announce a change already made. Add a notice with words and a day that hold, and send that.`,
    );
  }
  for (const line of lines) deps.out(line);
  if (ahead < NOTICE_LATE_SECONDS) {
    deps.out(
      `::warning::${inputs.noticeId} takes effect on ${notice.takesEffect}, under 30 days from now.`,
    );
  }
  const output = deps.env.GITHUB_OUTPUT ?? "";
  if (output !== "") {
    deps.appendFile(output, `osn_commit=${planned.osnCommit}\nnotice_digest=${planned.digest}\n`);
  }
  summary(deps, lines);
}

/** The counts and booleans a 200 from the route may hold, and nothing else. */
const NOTICE_COUNTS = new Set([
  "sent",
  "failed",
  "sentSoFar",
  "failedSoFar",
  "toSend",
  "skipped",
  "unconfirmed",
]);
const NOTICE_FLAGS = new Set(["ok", "dryRun", "finished"]);
/** The refusals the route answers with, by their fixed token. */
const NOTICE_ERRORS = new Set([
  "busy",
  "unconfirmed_batch",
  "pending_exceeds_limit",
  "notice_changed",
  "rate_limited",
  "refused",
  "unknown_outcome",
  "unknown_notice",
  "no_batch_transport",
  "bad_registry",
  "internal",
]);

/** One live call's body, as osn-api's route reads it. */
interface NoticeSendBody {
  readonly dryRun: false;
  readonly expect: string;
  readonly limit: number;
  resendUnconfirmed?: true;
}

type NoticeAnswer =
  | {
      readonly status: number;
      /** Every count and flag a 200 held, each checked; undefined for any other status or shape. */
      readonly counts: ReadonlyMap<string, number | boolean> | undefined;
      /** The refusal token, when the body held one this script knows. */
      readonly error: string | undefined;
      /** The `unconfirmed` or `pending` count a 409 carried. */
      readonly count: number | undefined;
      readonly mitigated: string | null;
    }
  | { readonly failed: string };

/** One call of the route. Keeps only checked counts, flags and a known token. */
async function noticeCall(
  deps: Deps,
  bearer: string,
  path: string,
  body: unknown,
): Promise<NoticeAnswer> {
  try {
    const response = await deps.fetch(`${OSN_API_ORIGIN}${path}`, {
      method: "POST",
      headers: osnApiHeaders(bearer, body),
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(OSN_TIMEOUT_MS),
    });
    const answer: unknown = await response.json().catch(() => undefined);
    let counts: Map<string, number | boolean> | undefined;
    if (response.status === 200 && isRecord(answer) && answer.ok === true) {
      counts = new Map();
      for (const [key, value] of Object.entries(answer)) {
        if (NOTICE_FLAGS.has(key) && typeof value === "boolean") counts.set(key, value);
        else if (NOTICE_COUNTS.has(key) && isCount(value)) counts.set(key, value);
        else {
          counts = undefined;
          break;
        }
      }
    }
    const error = isRecord(answer) ? answer.error : undefined;
    const known = typeof error === "string" && NOTICE_ERRORS.has(error) ? error : undefined;
    const count = isRecord(answer)
      ? [answer.unconfirmed, answer.pending].find((value) => isCount(value))
      : undefined;
    return {
      status: response.status,
      counts,
      error: known,
      count: typeof count === "number" ? count : undefined,
      mitigated: mitigation(response.headers.get("cf-mitigated")),
    };
  } catch (error) {
    return { failed: error instanceof Error ? error.name : "unknown error" };
  }
}

/** A count the answer must hold. */
const countOf = (counts: ReadonlyMap<string, number | boolean>, key: string): number => {
  const value = counts.get(key);
  if (typeof value !== "number") {
    throw new Refusal(
      "osn-api answered in a form this script does not read; nothing from it is printed.",
    );
  }
  return value;
};

/** Why a refusal of the route stopped the run, by status and token. */
function noticeRefusal(answer: Exclude<NoticeAnswer, { readonly failed: string }>): string {
  if (answer.mitigated !== null) {
    return `Cloudflare answered in osn-api's place (${answer.mitigated === "" ? "cf-mitigated" : `cf-mitigated: ${answer.mitigated}`}); the request never reached osn-api.`;
  }
  switch (answer.error) {
    case "notice_changed":
      return "osn-api answered 409 notice_changed: the words it holds are not the words the approver saw. Nothing was sent. Dispatch again and read the check job's notice.";
    case "unknown_notice":
      return "osn-api answered 404 unknown_notice: release osn-api with the notice first.";
    case "pending_exceeds_limit":
      return `osn-api answered 409: the batch in hand holds ${answer.count ?? "more"} addresses, more than this run may still send. Dispatch again with max_sends of at least that many.`;
    case "unconfirmed_batch":
      return `osn-api answered 409 unconfirmed_batch: it cannot tell whether a batch of ${answer.count ?? "some"} addresses went. Nothing more was sent. To send that batch again, some of whom may get the notice twice, dispatch with resend_unconfirmed: true.`;
    case "refused":
      return "osn-api answered 502: Resend refused the batch. osn-api's log line `change notice batch not sent` holds Resend's status. Nothing in the batch was counted sent.";
    case "no_batch_transport":
      return "osn-api answered 501: its mail transport cannot send keyed batches.";
    case "bad_registry":
      return "osn-api answered 500 bad_registry: its change-notice registry does not parse.";
    default:
      break;
  }
  if (answer.status === 501) {
    return "osn-api answered 501: it holds no OSN_CHANGE_NOTICE_SECRET of at least 32 characters, so change notices are off.";
  }
  if (answer.status === 401) {
    return "osn-api answered 401: the production Environment's OSN_CHANGE_NOTICE_SECRET is not the value osn-api holds.";
  }
  if (answer.status >= 300 && answer.status < 400) {
    return `osn-api answered ${answer.status}, a redirect, which this script never follows with the bearer.`;
  }
  return `osn-api answered ${answer.status}. Nothing from the answer is printed.`;
}

async function sendChangeNotice(deps: Deps): Promise<void> {
  const bearer = required(deps.env, "OSN_CHANGE_NOTICE_SECRET");
  const inputs = noticeInputs(deps.env);
  const expectedCommit = required(deps.env, "EXPECTED_OSN_COMMIT");
  if (!SHA.test(expectedCommit))
    throw new UsageError("EXPECTED_OSN_COMMIT is not a full commit SHA.");
  const expected = required(deps.env, "EXPECTED_NOTICE_DIGEST");
  if (!DIGEST.test(expected))
    throw new UsageError("EXPECTED_NOTICE_DIGEST is not a SHA-256 digest.");
  const planned = await productionNotice(deps, inputs.noticeId);
  if (planned.osnCommit !== expectedCommit) {
    throw new Refusal(
      `Production osn-api now runs ${planned.osnCommit}, not ${expectedCommit}, which the check job read and the approver saw. Nothing was sent. Dispatch again.`,
    );
  }
  if (planned.digest !== expected) {
    throw new Refusal(
      "The notice's words at production osn-api's commit are not the words the check job showed. Nothing was sent. Dispatch again.",
    );
  }
  const path = `/internal/change-notices/${encodeURIComponent(inputs.noticeId)}/send`;

  if (inputs.dryRun) {
    const answer = await noticeCall(deps, bearer, path, { dryRun: true, expect: expected });
    if ("failed" in answer) throw new Refusal(`The dry run did not complete (${answer.failed}).`);
    if (answer.counts === undefined || answer.counts.get("dryRun") !== true) {
      throw new Refusal(
        answer.status === 200
          ? "osn-api answered in a form this script does not read; nothing from it is printed."
          : noticeRefusal(answer),
      );
    }
    const c = answer.counts;
    const lines = [
      `Dry run of ${inputs.noticeId}: nothing was sent.`,
      `  to send: ${countOf(c, "toSend")}`,
      `  skipped, their processing restricted: ${countOf(c, "skipped")}`,
      `  sent so far: ${countOf(c, "sentSoFar")}; refused by Resend so far: ${countOf(c, "failedSoFar")}`,
      `  in a batch osn-api could not confirm: ${countOf(c, "unconfirmed")}`,
      `  finished: ${c.get("finished") === true ? "yes" : "no"}`,
    ];
    for (const line of lines) deps.out(line);
    summary(deps, lines);
    return;
  }

  let sent = 0;
  let failed = 0;
  let first = true;
  let rateTries = 0;
  let retryTries = 0;
  let batches = 0;
  const report = (finished: boolean, sentSoFar: number, failedSoFar: number) => {
    const lines = [
      `${inputs.noticeId}: this run sent ${sent}, and Resend refused ${failed} addresses on their own.`,
      `In all: ${sentSoFar} sent, ${failedSoFar} refused.`,
      finished
        ? "Finished: every account in the audience has been passed."
        : "Not finished: dispatch again to go on.",
    ];
    for (const line of lines) deps.out(line);
    summary(deps, lines);
  };

  for (let call = 0; call < inputs.maxSends + NOTICE_BATCH; call += 1) {
    const room = inputs.maxSends - sent - failed;
    if (room < 1) {
      deps.out(`max_sends reached: ${sent + failed} addresses this run.`);
      report(false, sent, failed);
      return;
    }
    const body: NoticeSendBody = {
      dryRun: false,
      expect: expected,
      limit: Math.min(NOTICE_BATCH, room),
    };
    // The approval to send an unconfirmed batch again covers the one batch
    // the approver was told of: the first call's.
    if (first && inputs.resendUnconfirmed) body.resendUnconfirmed = true;
    // oxlint-disable-next-line no-await-in-loop -- each call resumes where the last stopped
    const answer = await noticeCall(deps, bearer, path, body);
    // Whatever it answered: a retry of a lost answer must not carry the flag
    // to a batch the approver was never told of.
    first = false;
    const unknown =
      "failed" in answer || answer.error === "unknown_outcome" || answer.error === "busy";
    if (unknown) {
      const wait = NOTICE_RETRY_WAITS_MS[retryTries];
      if (wait === undefined) {
        throw new Refusal(
          `osn-api could not confirm the batch in hand ${retryTries + 1} times (${"failed" in answer ? answer.failed : answer.error}). Nothing is lost: dispatch again within 23 hours, and the batch is retried under the key Resend dedupes on.`,
        );
      }
      retryTries += 1;
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      await deps.sleep(wait);
      continue;
    }
    if (answer.error === "rate_limited" || answer.status === 429) {
      const wait = NOTICE_RATE_WAITS_MS[rateTries];
      if (wait === undefined) {
        report(false, sent, failed);
        throw new Refusal(
          "Resend refused for its rate limit or its quota four times. The run resumes where it stopped: dispatch again later, after the quota resets.",
        );
      }
      rateTries += 1;
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      await deps.sleep(wait);
      continue;
    }
    if (answer.status !== 200 || answer.counts === undefined) {
      if (sent + failed > 0) report(false, sent, failed);
      throw new Refusal(
        answer.status === 200
          ? "osn-api answered in a form this script does not read; nothing from it is printed."
          : noticeRefusal(answer),
      );
    }
    rateTries = 0;
    retryTries = 0;
    const c = answer.counts;
    if (c.get("finished") === true) {
      report(true, countOf(c, "sentSoFar"), countOf(c, "failedSoFar"));
      return;
    }
    const batchSent = countOf(c, "sent");
    const batchFailed = countOf(c, "failed");
    sent += batchSent;
    failed += batchFailed;
    batches += 1;
    deps.out(
      `Batch ${batches}: ${batchSent} sent, ${batchFailed} refused by Resend; ${countOf(c, "sentSoFar")} sent in all.`,
    );
    // oxlint-disable-next-line no-await-in-loop -- one request a second, leaving Resend room for sign-in mail
    await deps.sleep(NOTICE_GAP_MS);
  }
  report(false, sent, failed);
  throw new Refusal("The run made more calls than max_sends allows for; dispatch again.");
}

// ── display names ───────────────────────────────────────────────────────────

/** osn-api's display-name run (osn/api/src/routes/display-name-sweep.ts). */
export const DISPLAY_NAME_PATH = "/internal/display-names/normalise";
/** The most calls one run makes: 200 profiles a call at the most, 25 changed. */
const DISPLAY_NAME_CALL_CEILING = 100_000;
/** Waits after a call that did not answer with counts, before giving up. */
const DISPLAY_NAME_RETRY_WAITS_MS: readonly number[] = [5_000, 10_000, 20_000];
/** Each count a call's 200 holds, as the route names it, and what it means here. */
export const DISPLAY_NAME_COUNTS: readonly (readonly [string, string])[] = [
  ["scanned", "profiles read"],
  ["kept", "kept as they are"],
  ["trimmed", "trimmed of spaces at either end"],
  ["blanked", "only spaces, stored as none"],
  ["tooLong", "refused, too long, stored as none"],
  ["unassigned", "refused, a character Unicode has not assigned, stored as none"],
  ["hidden", "refused, a hidden or control character, stored as none"],
  ["marks", "refused, too many marks on one letter, stored as none"],
  ["invisible", "refused, nothing that shows, stored as none"],
  ["notText", "refused, not stored as text, stored as none"],
  ["written", "written"],
];
const DISPLAY_NAME_COUNT_KEYS = new Set(DISPLAY_NAME_COUNTS.map(([key]) => key));
const DISPLAY_NAME_FLAGS = new Set(["ok", "dryRun", "finished"]);
const DISPLAY_NAME_ERRORS = new Set(["no_run", "busy", "internal"]);
/** The later runs an applied run needs. */
const DISPLAY_NAME_AGAIN =
  "Run it again at least 7 days after the first applied run finished, and after any restore of osn-db-prod.";

type DisplayNameAnswer =
  | {
      readonly status: number;
      /** Every count and flag a 200 held, each checked; undefined for any other status or shape. */
      readonly counts: ReadonlyMap<string, number | boolean> | undefined;
      /** The run's id, when a 200 held one of osn-api's form. */
      readonly runId: string | undefined;
      /** The refusal token, when the body held one this script knows. */
      readonly error: string | undefined;
      readonly mitigated: string | null;
    }
  | { readonly failed: string };

/** One call of the route. Keeps only checked counts, flags, a run id and a known token. */
async function displayNameCall(
  deps: Deps,
  bearer: string,
  body: { readonly dryRun: boolean; readonly runId?: string },
): Promise<DisplayNameAnswer> {
  try {
    const response = await deps.fetch(`${OSN_API_ORIGIN}${DISPLAY_NAME_PATH}`, {
      method: "POST",
      headers: osnApiHeaders(bearer, body),
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(OSN_TIMEOUT_MS),
    });
    const answer: unknown = await response.json().catch(() => undefined);
    let counts: Map<string, number | boolean> | undefined;
    let runId: string | undefined;
    if (response.status === 200 && isRecord(answer) && answer.ok === true) {
      counts = new Map();
      for (const [key, value] of Object.entries(answer)) {
        if (DISPLAY_NAME_FLAGS.has(key) && typeof value === "boolean") counts.set(key, value);
        else if (DISPLAY_NAME_COUNT_KEYS.has(key) && isCount(value)) counts.set(key, value);
        else if (key === "runId" && typeof value === "string" && UUID.test(value)) runId = value;
        else {
          counts = undefined;
          break;
        }
      }
      if (counts !== undefined && counts.size !== DISPLAY_NAME_COUNTS.length + 3) {
        counts = undefined;
      }
    }
    const error = isRecord(answer) ? answer.error : undefined;
    return {
      status: response.status,
      counts,
      runId: counts === undefined ? undefined : runId,
      error: typeof error === "string" && DISPLAY_NAME_ERRORS.has(error) ? error : undefined,
      mitigated: mitigation(response.headers.get("cf-mitigated")),
    };
  } catch (error) {
    return { failed: error instanceof Error ? error.name : "unknown error" };
  }
}

/** Why a refusal of the route stopped the run, by status and token. */
function displayNameRefusal(
  answer: Exclude<DisplayNameAnswer, { readonly failed: string }>,
): string {
  if (answer.mitigated !== null) {
    return `Cloudflare answered in osn-api's place (${answer.mitigated === "" ? "cf-mitigated" : `cf-mitigated: ${answer.mitigated}`}); the request never reached osn-api.`;
  }
  if (answer.error === "no_run") {
    return "osn-api answered 409 no_run: another dispatch started a run of its own, which ended this one. Only the newest run goes on.";
  }
  if (answer.status === 404) {
    return "osn-api answered 404: production osn-api has no display-name run yet. Release osn-api first.";
  }
  if (answer.status === 501) {
    return "osn-api answered 501: it holds no OSN_CHANGE_NOTICE_SECRET of at least 32 characters. Set it once, as wiki/osn/change-notices.md says.";
  }
  if (answer.status === 401) {
    return "osn-api answered 401: the production Environment's OSN_CHANGE_NOTICE_SECRET is not the value osn-api holds.";
  }
  if (answer.status >= 300 && answer.status < 400) {
    return `osn-api answered ${answer.status}, a redirect, which this script never follows with the bearer.`;
  }
  if (answer.status === 200) {
    return "osn-api answered in a form this script does not read; nothing from it is printed.";
  }
  return `osn-api answered ${answer.status}. Nothing from the answer is printed.`;
}

function planDisplayNames(deps: Deps): void {
  const dryRun = flag(deps.env, "DRY_RUN");
  const lines = [
    dryRun
      ? "Approving reads every profile's display name at production osn-api and counts, by reason, those the display-name rule would change. It changes nothing."
      : "Approving applies the display-name rule to every profile's display name at production osn-api: it trims spaces at either end, and stores none, so apps show the handle, for a name of spaces or one the rule refuses.",
    "osn-api reads the names; this job sees counts alone.",
    ...(dryRun ? [] : [DISPLAY_NAME_AGAIN]),
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

async function normaliseDisplayNames(deps: Deps): Promise<void> {
  const bearer = required(deps.env, "OSN_CHANGE_NOTICE_SECRET");
  const dryRun = flag(deps.env, "DRY_RUN");
  const totals = new Map(DISPLAY_NAME_COUNTS.map(([key]) => [key, 0]));
  let runId: string | undefined;
  let lost = 0;
  let retryTries = 0;
  let calls = 0;
  const report = (finished: boolean) => {
    const lines = [
      `${dryRun ? "Dry run" : "Applied run"} of the display-name rule${finished ? ", finished" : ", not finished"}${dryRun ? ": nothing was changed." : "."}`,
      ...DISPLAY_NAME_COUNTS.filter(([key]) => !(dryRun && key === "written")).map(
        ([key, label]) => `  ${label}: ${totals.get(key) ?? 0}`,
      ),
      ...(lost > 0
        ? [
            `  calls whose answer was lost: ${lost}. Their counts are not above, and any name they changed stays changed.`,
          ]
        : []),
      ...(finished ? [] : ["Dispatch again: a new run starts from the first profile."]),
      ...(finished && !dryRun ? [DISPLAY_NAME_AGAIN] : []),
    ];
    for (const line of lines) deps.out(line);
    summary(deps, lines);
  };

  while (calls < DISPLAY_NAME_CALL_CEILING) {
    calls += 1;
    // oxlint-disable-next-line no-await-in-loop -- each call goes on from the cursor the last one moved
    const answer = await displayNameCall(
      deps,
      bearer,
      runId === undefined ? { dryRun } : { dryRun, runId },
    );
    // 501 is the route switched off, which waiting does not change.
    const failed = "failed" in answer || (answer.status >= 500 && answer.status !== 501);
    if (failed || answer.error === "busy") {
      // A busy answer changed nothing. Any other may have changed names and
      // moved the cursor before its answer was lost.
      if (failed) lost += 1;
      const wait = DISPLAY_NAME_RETRY_WAITS_MS[retryTries];
      if (wait === undefined) {
        report(false);
        throw new Refusal(
          `osn-api did not answer with counts ${retryTries + 1} times in a row (${"failed" in answer ? answer.failed : answer.error === undefined ? `status ${answer.status}` : answer.error}).`,
        );
      }
      retryTries += 1;
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
      await deps.sleep(wait);
      continue;
    }
    const c = answer.counts;
    if (
      answer.status !== 200 ||
      c === undefined ||
      answer.runId === undefined ||
      c.get("dryRun") !== dryRun ||
      (runId !== undefined && answer.runId !== runId)
    ) {
      if (runId !== undefined || lost > 0) report(false);
      throw new Refusal(displayNameRefusal(answer));
    }
    retryTries = 0;
    runId = answer.runId;
    for (const [key] of DISPLAY_NAME_COUNTS) {
      totals.set(key, (totals.get(key) ?? 0) + countOf(c, key));
    }
    const refused = ["tooLong", "unassigned", "hidden", "marks", "invisible", "notText"].reduce(
      (sum, key) => sum + countOf(c, key),
      0,
    );
    deps.out(
      `Call ${calls}: ${countOf(c, "scanned")} read, ${countOf(c, "trimmed")} trimmed, ${countOf(c, "blanked")} blank, ${refused} refused${dryRun ? "" : `, ${countOf(c, "written")} written`}.`,
    );
    if (c.get("finished") === true) {
      report(true);
      return;
    }
  }
  report(false);
  throw new Refusal(`The run made ${DISPLAY_NAME_CALL_CEILING} calls without finishing.`);
}

// ── replay-deletions ────────────────────────────────────────────────────────

/**
 * What the replay route of each product takes and answers, as literals: this
 * script imports no package, so a parity test holds them to
 * `@shared/db-utils/deletion-replay` and each product's service.
 */
export const REPLAY = {
  path: "/internal/deletion-records/replay",
  /** `REPLAY_MAX_AGE_MS`: 31 days, less the lookback minute and this job's 60 minutes. */
  maxAgeMs: 31 * 86_400_000 - 60_000 - 60 * 60_000,
  /** `REPLAY_RELEASE_MAX`: hold keys one release call takes. */
  releaseMax: 200,
  /** `REPLAY_CURSOR_PATTERN`: a record key without its prefix and suffix. */
  cursorPattern: "^\\d{13}-[a-z_]{1,40}-[0-9a-f]{32}$",
  outcomes: ["applied", "unchanged", "refused", "needs_operator"],
  products: {
    osn: {
      host: PRODUCTION_HOSTS.osnApi,
      secret: "OSN_DELETION_REPLAY_SECRET",
      bucket: "osn-deletion-records",
      kinds: ["account_deletion_requested", "account_deletion_withdrawn", "profile_deleted"],
    },
    zap: {
      host: PRODUCTION_HOSTS.zapApi,
      secret: "ZAP_DELETION_REPLAY_SECRET",
      bucket: "zap-deletion-records",
      kinds: ["account_erased"],
    },
  },
} as const;
type Product = keyof typeof REPLAY.products;

const HOLD_KEY = /^[0-9a-f]{32}$/;
/** Tries of one call whose answer was lost, with the same cursor. */
const REPLAY_RETRIES = 2;
const REPLAY_RETRY_WAIT_MS = 2_000;
/** Calls one run makes at most: a 700-record window takes about 230 live osn calls. */
const REPLAY_MAX_CALLS = 1_000;
const pad13 = (ms: number): string => String(ms).padStart(13, "0");

interface ReplayInputs {
  readonly product: Product;
  readonly dryRun: boolean;
  /** Unix milliseconds. */
  readonly since: number;
  readonly restoredAt: number;
  readonly holdRequestsBefore: number | null;
  /** Hold keys to release; empty for a replay. */
  readonly release: readonly string[];
}

/** The dispatch's inputs, each checked before anything is read. */
export function replayInputs(env: Deps["env"], nowSeconds: number): ReplayInputs {
  const product = env.PRODUCT ?? "";
  if (product !== "osn" && product !== "zap") throw new UsageError("PRODUCT must be osn or zap.");
  const dryRun = flag(env, "DRY_RUN");
  const release = (env.RELEASE_HOLDS ?? "").split(/[\s,]+/).filter((key) => key !== "");
  if (release.length > 0) {
    if (product !== "osn") throw new UsageError("RELEASE_HOLDS is for osn alone.");
    if (!release.every((key) => HOLD_KEY.test(key)) || new Set(release).size !== release.length) {
      throw new UsageError("RELEASE_HOLDS must be distinct hold keys of 32 hex characters.");
    }
    return { product, dryRun, since: 0, restoredAt: 0, holdRequestsBefore: null, release };
  }
  const since = parseInstant("RESTORE_POINT", env.RESTORE_POINT) * 1_000;
  const restoredAt = parseInstant("RESTORED_AT", env.RESTORED_AT) * 1_000;
  const now = nowSeconds * 1_000;
  if (since < now - REPLAY.maxAgeMs) {
    throw new UsageError(
      "RESTORE_POINT is older than the deletion records' lifecycle allows a run to start: the oldest records may be gone.",
    );
  }
  if (restoredAt <= since || restoredAt > now) {
    throw new UsageError("RESTORED_AT must be after RESTORE_POINT and not in the future.");
  }
  const lost = env.LOST_WITHDRAWALS_BEFORE ?? "";
  if (lost !== "" && product !== "osn") {
    throw new UsageError("LOST_WITHDRAWALS_BEFORE is for osn alone.");
  }
  const holdRequestsBefore =
    lost === "" ? null : parseInstant("LOST_WITHDRAWALS_BEFORE", lost) * 1_000;
  if (
    holdRequestsBefore !== null &&
    (holdRequestsBefore < since - 60_000 || holdRequestsBefore > restoredAt)
  ) {
    throw new UsageError(
      "LOST_WITHDRAWALS_BEFORE must fall between a minute before RESTORE_POINT and RESTORED_AT.",
    );
  }
  return { product, dryRun, since, restoredAt, holdRequestsBefore, release: [] };
}

const instant = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");

/** The `check` job's account of what the run will do. No secret, no request. */
function checkReplay(deps: Deps): void {
  const inputs = replayInputs(deps.env, deps.now());
  const what = inputs.dryRun ? "counts what it would do, and writes nothing" : "writes";
  const lines =
    inputs.release.length > 0
      ? [
          `Releases ${inputs.release.length} hold${inputs.release.length === 1 ? "" : "s"} on production osn-api's deletion jobs (${inputs.dryRun ? "a dry run: counts them" : "the deletion sweeps then take each job"}).`,
        ]
      : [
          `Replays production ${inputs.product}-api's deletion records from ${instant(inputs.since)} (the restore point) to ${instant(inputs.restoredAt)} (the restore finished); the run ${what}.`,
          ...(inputs.product === "osn"
            ? [
                inputs.dryRun
                  ? "A live osn run first holds every deletion job that stood at the restore point."
                  : "It first holds every deletion job that stood at the restore point; only a release frees one. It refuses unless osn-deletion-records holds sweep/stop.",
                inputs.holdRequestsBefore === null
                  ? "No lost withdrawal named."
                  : `Every request recorded before ${instant(inputs.holdRequestsBefore)} goes to the operator.`,
              ]
            : []),
          `Start it before ${instant(inputs.since + REPLAY.maxAgeMs)}, after which the oldest records may be gone.`,
        ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

/** A replay call's body, as both routes read it. */
interface ReplayCallBody {
  readonly since: number;
  readonly restoredAt: number;
  readonly run: number;
  readonly dryRun: boolean;
  cursor?: string;
  holdRequestsBefore?: number;
}

/** A release call's body, as osn-api's route reads it. */
interface ReleaseCallBody {
  readonly release: readonly string[];
  readonly dryRun: boolean;
}

/** What one call of the route answered, every field checked; never the body itself. */
interface ReplayAnswer {
  readonly status: number;
  readonly error: string | undefined;
  readonly ok: boolean;
  readonly done: boolean;
  readonly cursor: string | null;
  readonly counts: ReadonlyMap<string, number>;
  readonly numbers: ReadonlyMap<string, number | null>;
  readonly flags: ReadonlyMap<string, boolean | null>;
  readonly operatorList: number | "not_written" | null;
  readonly mitigated: string | null;
}

/** The refusal tokens the two routes answer with. */
export const REPLAY_ERRORS: ReadonlySet<string> = new Set([
  "no_bucket",
  "bad_restore_point",
  "bad_restored_at",
  "bad_hold_requests_before",
  "bad_cursor",
  "bad_release",
  "window_too_large",
  "sweeps_not_stopped",
  "window_changed",
  "bucket_unavailable",
  "internal",
]);
const REPLAY_NUMBERS = ["records", "unreadable", "holdsPlaced", "held", "released", "notHeld"];
const REPLAY_FLAGS = ["sweepsStopped", "holdsList"];
const CURSOR = new RegExp(REPLAY.cursorPattern);

async function replayCall(
  deps: Deps,
  product: Product,
  bearer: string,
  body: ReplayCallBody | ReleaseCallBody,
): Promise<ReplayAnswer | { readonly failed: string }> {
  try {
    const response = await deps.fetch(`https://${REPLAY.products[product].host}${REPLAY.path}`, {
      method: "POST",
      headers: osnApiHeaders(bearer, body),
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(OSN_TIMEOUT_MS),
    });
    const answer: unknown = await response.json().catch(() => undefined);
    const record = isRecord(answer) ? answer : {};
    const counts = new Map<string, number>();
    const raw = record.counts;
    if (isRecord(raw)) {
      for (const kind of REPLAY.products[product].kinds) {
        const cells = raw[kind];
        for (const outcome of REPLAY.outcomes) {
          const value = isRecord(cells) ? cells[outcome] : undefined;
          if (isCount(value)) counts.set(`${kind}:${outcome}`, value);
        }
      }
    }
    const numbers = new Map<string, number | null>();
    for (const key of REPLAY_NUMBERS) {
      const value = record[key];
      if (isCount(value) || value === null) numbers.set(key, value);
    }
    const flags = new Map<string, boolean | null>();
    for (const key of REPLAY_FLAGS) {
      const value = record[key];
      if (typeof value === "boolean" || value === null) flags.set(key, value);
    }
    const list = record.operatorList;
    const cursor = record.cursor;
    const error = record.error;
    return {
      status: response.status,
      error: typeof error === "string" && REPLAY_ERRORS.has(error) ? error : undefined,
      ok: response.status === 200 && record.ok === true,
      done: record.done === true,
      cursor: typeof cursor === "string" && CURSOR.test(cursor) ? cursor : null,
      counts,
      numbers,
      flags,
      operatorList: isCount(list) || list === "not_written" ? list : null,
      mitigated: mitigation(response.headers.get("cf-mitigated")),
    };
  } catch (error) {
    return { failed: error instanceof Error ? error.name : "unknown error" };
  }
}

/** Why a refusal stopped the run, by status and token; nothing of the body. */
function replayRefusal(product: Product, answer: ReplayAnswer): string {
  const api = `${product}-api`;
  const secret = REPLAY.products[product].secret;
  if (answer.mitigated !== null) {
    return `Cloudflare answered in ${api}'s place (${answer.mitigated === "" ? "cf-mitigated" : `cf-mitigated: ${answer.mitigated}`}); the request never reached ${api}.`;
  }
  switch (answer.error) {
    case "window_too_large":
      return `${api} answered 409: the window holds ${answer.numbers.get("records") ?? "more"} records, more than one call reads. Nothing was replayed${product === "osn" ? "; the jobs that stood at the restore point are held" : ""}. See the runbook.`;
    case "sweeps_not_stopped":
      return `${api} answered 409: ${REPLAY.products[product].bucket} holds no sweep/stop. Put it, as the runbook's first step says, then dispatch again.`;
    case "no_bucket":
      return `${api} answered 501: it has no deletion-record bucket bound.`;
    case "bucket_unavailable":
      return `${api} answered 503: its deletion-record bucket did not answer. Dispatch again; every step is safe to repeat.`;
    case "internal":
      return `${api} answered 500. A database restored to before the hold's migration answers so: release ${api} first, then dispatch again.`;
    default:
      break;
  }
  if (answer.status === 501) {
    return `${api} answered 501: it holds no ${secret} of at least 32 characters, so the replay is off.`;
  }
  if (answer.status === 401) {
    return `${api} answered 401: the production Environment's ${secret} is not the value ${api} holds.`;
  }
  if (answer.status === 404) {
    return `${api} answered 404: the Worker production runs predates the replay. Release it first.`;
  }
  if (answer.status >= 300 && answer.status < 400) {
    return `${api} answered ${answer.status}, a redirect, which this script never follows with the bearer.`;
  }
  return `${api} answered ${answer.status}${answer.error === undefined ? "" : ` ${answer.error}`}. Nothing from the answer is printed.`;
}

/** One call, tried again with the same body when its answer is lost. */
async function replayCallRetried(
  deps: Deps,
  product: Product,
  bearer: string,
  body: ReplayCallBody | ReleaseCallBody,
): Promise<{ answer: ReplayAnswer; retried: boolean }> {
  for (let tries = 0; ; tries += 1) {
    // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
    const answer = await replayCall(deps, product, bearer, body);
    if (!("failed" in answer)) return { answer, retried: tries > 0 };
    if (tries === REPLAY_RETRIES) {
      throw new Refusal(
        `${product}-api's answer was lost ${tries + 1} times (${answer.failed}). Dispatch again: every step is safe to repeat.`,
      );
    }
    // oxlint-disable-next-line no-await-in-loop -- a retry waits for the try before it
    await deps.sleep(REPLAY_RETRY_WAIT_MS);
  }
}

async function releaseHolds(deps: Deps, inputs: ReplayInputs, bearer: string): Promise<void> {
  let released = 0;
  let notHeld = 0;
  let held: number | null = null;
  let listWritten = true;
  for (let start = 0; start < inputs.release.length; start += REPLAY.releaseMax) {
    const keys = inputs.release.slice(start, start + REPLAY.releaseMax);
    // oxlint-disable-next-line no-await-in-loop -- one release at a time
    const { answer } = await replayCallRetried(deps, "osn", bearer, {
      release: keys,
      dryRun: inputs.dryRun,
    });
    if (!answer.ok) throw new Refusal(replayRefusal("osn", answer));
    released += answer.numbers.get("released") ?? 0;
    notHeld += answer.numbers.get("notHeld") ?? 0;
    held = answer.numbers.get("held") ?? held;
    if (answer.flags.get("holdsList") === false) listWritten = false;
  }
  const lines = [
    `${inputs.dryRun ? "Dry run: would release" : "Released"} ${released} hold${released === 1 ? "" : "s"}; ${notHeld} key${notHeld === 1 ? " names" : "s name"} no held job.`,
    ...(inputs.dryRun
      ? []
      : [
          `Jobs still held: ${held ?? "unknown"}.`,
          listWritten
            ? `Read the holds list: bunx wrangler r2 object get ${REPLAY.products.osn.bucket}/operator/holds.json --remote --pipe`
            : "The holds list could not be written: dispatch a release again to write it.",
        ]),
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

async function replayDeletions(deps: Deps): Promise<void> {
  const inputs = replayInputs(deps.env, deps.now());
  const { secret, bucket, kinds } = REPLAY.products[inputs.product];
  const bearer = required(deps.env, secret);
  if (inputs.release.length > 0) return releaseHolds(deps, inputs, bearer);

  const totals = new Map<string, number>();
  let records = 0;
  let unreadable = 0;
  let holdsPlaced: number | null = null;
  let held: number | null = null;
  let operatorList: number | "not_written" | null = null;
  let sweepsStopped: boolean | null = null;
  let retried = false;
  let restarts = 0;
  let runId = deps.now() * 1_000;
  let cursor: string | null = null;
  let calls = 0;
  for (; calls < REPLAY_MAX_CALLS; calls += 1) {
    const body: ReplayCallBody = {
      since: inputs.since,
      restoredAt: inputs.restoredAt,
      run: runId,
      dryRun: inputs.dryRun,
    };
    if (cursor !== null) body.cursor = cursor;
    if (inputs.holdRequestsBefore !== null) body.holdRequestsBefore = inputs.holdRequestsBefore;
    // oxlint-disable-next-line no-await-in-loop -- each call goes on from the last
    const call = await replayCallRetried(deps, inputs.product, bearer, body);
    retried ||= call.retried;
    const { answer } = call;
    if (answer.error === "window_changed" && restarts === 0) {
      // The window moved under the run: begin once more, from the start.
      restarts += 1;
      totals.clear();
      runId = deps.now() * 1_000 + 1;
      cursor = null;
      continue;
    }
    if (!answer.ok) throw new Refusal(replayRefusal(inputs.product, answer));
    for (const [key, value] of answer.counts) totals.set(key, (totals.get(key) ?? 0) + value);
    if (cursor === null) {
      records = answer.numbers.get("records") ?? 0;
      unreadable = answer.numbers.get("unreadable") ?? 0;
      holdsPlaced = answer.numbers.get("holdsPlaced") ?? null;
    }
    held = answer.numbers.get("held") ?? held;
    operatorList = answer.operatorList;
    sweepsStopped = answer.flags.get("sweepsStopped") ?? sweepsStopped;
    if (answer.done) break;
    if (answer.cursor === null) {
      throw new Refusal(
        `${inputs.product}-api answered in a form this script does not read; nothing from it is printed.`,
      );
    }
    cursor = answer.cursor;
  }
  if (calls === REPLAY_MAX_CALLS) {
    throw new Refusal(`The run did not finish in ${REPLAY_MAX_CALLS} calls. Dispatch again.`);
  }

  const lines = [
    `${inputs.dryRun ? "Dry run: nothing was written. " : ""}Records in the window: ${records}; unreadable: ${unreadable}.`,
    ...kinds.map(
      (kind) =>
        `  ${kind}: ${REPLAY.outcomes.map((outcome) => `${outcome} ${totals.get(`${kind}:${outcome}`) ?? 0}`).join(", ")}`,
    ),
    ...(retried
      ? ["A lost answer was retried: a step it had applied may be counted unchanged."]
      : []),
    ...(inputs.product === "osn"
      ? [
          `Holds ${inputs.dryRun ? "a live run would place" : "placed"}: ${holdsPlaced ?? 0}.${held === null ? "" : ` Jobs held now: ${held}.`}`,
          `Deletion sweeps stopped: ${sweepsStopped === true ? "yes" : "no"}.`,
        ]
      : []),
    ...(inputs.dryRun
      ? []
      : operatorList === "not_written" || operatorList === null
        ? ["The operator list could not be written: dispatch again, a new run writes its own."]
        : [
            `Records left to the operator: ${operatorList}. Read them: bunx wrangler r2 object get ${bucket}/operator/${pad13(inputs.since)}-${pad13(runId)}.json --remote --pipe`,
            ...(inputs.product === "osn"
              ? [
                  `Read the holds: bunx wrangler r2 object get ${bucket}/operator/holds.json --remote --pipe`,
                ]
              : []),
          ]),
  ];
  for (const line of lines) deps.out(line);
  summary(deps, lines);
}

// ── running ─────────────────────────────────────────────────────────────────

function summary(deps: Deps, lines: readonly string[]): void {
  const path = deps.env.GITHUB_STEP_SUMMARY ?? "";
  if (path !== "") deps.appendFile(path, `${lines.join("\n")}\n`);
}

function checkWindow(deps: Deps): void {
  parseWindow(deps.env);
  deps.out(`Window: ${deps.env.WINDOW_START} to ${deps.env.WINDOW_END}, both ends included.`);
}

/** Each action by name. A Map, so a name such as `constructor` finds nothing. */
const ACTIONS = new Map<string, (deps: Deps) => Promise<void> | void>([
  ["check-window", checkWindow],
  ["plan-register", planRegister],
  ["register-cire-arc", registerCireArc],
  ["count-deletion-fanouts", countDeletionFanouts],
  ["check-notice", checkNotice],
  ["send-change-notice", sendChangeNotice],
  ["plan-display-names", planDisplayNames],
  ["normalise-display-names", normaliseDisplayNames],
  ["plan-cire-manage-data-link", planCireManageDataLink],
  ["set-cire-manage-data-link", setCireManageDataLink],
  ["check-replay", checkReplay],
  ["replay-deletions", replayDeletions],
]);

/** Runs one action; the exit code. Prints nothing an error carries but a message written here. */
export async function run(argv: readonly string[], deps: Deps): Promise<number> {
  const [name, ...rest] = argv;
  const action = name === undefined ? undefined : ACTIONS.get(name);
  if (action === undefined || rest.length > 0) {
    deps.err(
      `::error::production-operator: usage: production-operator.ts <${[...ACTIONS.keys()].join("|")}>`,
    );
    return 2;
  }
  try {
    await action(deps);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      deps.err(`::error::${name}: ${error.message}`);
      return 2;
    }
    if (error instanceof Refusal) {
      deps.err(`::error::${name}: ${error.message}`);
      return 1;
    }
    deps.err(`::error::${name} failed (${error instanceof Error ? error.name : "unknown error"}).`);
    return 1;
  }
}

// ── the real dependencies ───────────────────────────────────────────────────

/** Unix seconds, whole. */
export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** A fresh ECDSA P-256 public key as `kty`, `crv`, `x` and `y`; the private half is not extractable. */
export async function generatePublicJwk(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return JSON.stringify({ kty, crv, x, y });
}

/** A file at a commit of this checkout, or undefined; git's own output is never printed. */
export function gitShow(commit: string, path: string): string | undefined {
  const proc = Bun.spawnSync(["git", "show", `${commit}:${path}`], {
    cwd: ROOT,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return proc.exitCode === 0 ? proc.stdout.toString() : undefined;
}

/** The commits production cire-api and osn-api run, from the release planner's trusted records. */
export async function lookupProductionCommits(
  fetchImpl: typeof fetch,
  env: Deps["env"],
): Promise<ReadonlyMap<string, string>> {
  const { lastDeployed, restReader } = await import("./release-plan");
  // The reader sends GITHUB_TOKEN with every request; a redirect fails rather
  // than carrying it to another host.
  const noRedirect = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      fetchImpl(input, { ...init, redirect: "error" }),
    { preconnect: fetchImpl.preconnect },
  );
  const reader = restReader({
    fetch: noRedirect,
    token: env.GITHUB_TOKEN ?? "",
    repository: env.GITHUB_REPOSITORY ?? "",
    apiUrl: env.GITHUB_API_URL || "https://api.github.com",
  });
  return lastDeployed(reader, "production", ["cire_api", "osn_api"]);
}

if (import.meta.main) {
  const env = process.env;
  const code = await run(process.argv.slice(2), {
    env,
    fetch,
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    appendFile: appendFileSync,
    now: nowSeconds,
    sleep: (ms) => Bun.sleep(ms),
    randomUUID: () => crypto.randomUUID(),
    generatePublicJwk,
    readFile: (path) => readFileSync(join(ROOT, path), "utf8"),
    gitShow,
    productionCommits: () => lookupProductionCommits(fetch, env),
  });
  process.exit(code);
}
