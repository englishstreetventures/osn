import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  noticeDigest,
  parseChangeNotices,
} from "../../osn/api/src/services/change-notice-registry";
import { PRODUCTION_HOSTS } from "../../shared/infra/src/production-sites";
import { listMigrations, migrationStatements } from "../migration-files";
import {
  CHANGE_NOTICES_FILE,
  CIRE_CLIENT_ID,
  CIRE_MANAGE_DATA_URL,
  countSql,
  type Deps,
  DISPLAY_NAME_COUNTS,
  DISPLAY_NAME_PATH,
  generatePublicJwk,
  gitShow,
  lookupProductionCommits,
  nowSeconds,
  OSN_DATABASE,
  parseWindow,
  permittedIn,
  RENEW_PATH,
  renewRouteIn,
  REPLAY,
  REPLAY_ERRORS,
  run,
  scopesIn,
  SET_MANAGE_DATA_SQL,
  ZAP_DATABASE,
} from "../production-operator";
import { CI_USER_AGENT } from "../smoke-check";

const root = join(import.meta.dir, "..", "..");
const readRepo = (path: string): string => readFileSync(join(root, path), "utf8");

const CANARY = "CANARY-row-or-body-7f3a";
const BEARER = "internal-service-secret-for-tests-0123456789";
const TOKEN = "cloudflare-token-for-tests-0123456789";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const GH_TOKEN = "github-token-for-tests-0123456789";
const UUID = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const CIRE_COMMIT = "a".repeat(40);
const OSN_COMMIT = "b".repeat(40);
const KID = "11111111-2222-4333-8444-555555555555";
const PUBLIC_JWK = JSON.stringify({
  kty: "EC",
  crv: "P-256",
  x: "x-coordinate-for-tests-AAAAAAAAAAAAAAAAAAAAA",
  y: "y-coordinate-for-tests-BBBBBBBBBBBBBBBBBBBBB",
});
const NOW = 1_795_000_000;
const FIVE = [
  "graph:read",
  "graph:resolve-account",
  "org:read",
  "account:email-read",
  "step-up:verify",
];

const BRIDGE = `// cire-api's bridge
const ARC_SCOPE = "graph:read";
const ARC_RESOLVE_ACCOUNT_SCOPE = "graph:resolve-account";
// const ARC_RETIRED_SCOPE = "graph:write";
const ARC_ORG_READ_SCOPE = "org:read";
const ARC_ACCOUNT_EMAIL_SCOPE = "account:email-read";
  /* const ARC_INDENTED_SCOPE = "indented:never"; */
const ARC_STEP_UP_SCOPE = "step-up:verify";
`;
const GRAPH_BEFORE_RENEW = `const PERMITTED_SCOPES = new Set([
  "graph:read",
  "graph:resolve-account",
  "account:erase",
  "step-up:verify",
  "app-enrollment:write",
  "org:read",
  "account:email-read",
]);
`;
const RENEW_ROUTE = `      .put(
        "/service-scopes/:serviceId",
        async ({ params, body, headers, set }) => {
`;
const GRAPH = `${GRAPH_BEFORE_RENEW}${RENEW_ROUTE}`;

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: string | undefined;
  readonly redirect: RequestInit["redirect"];
}

type Answer = Response | Error | ((sent: Sent) => Response | Error);

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const cfOk = (result: unknown): Response =>
  json(200, { success: true, errors: [], messages: [], result });

function fakeFetch(routes: Record<string, Answer[]>) {
  const sent: Sent[] = [];
  const impl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const record: Sent = {
      method,
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
      redirect: init?.redirect,
    };
    sent.push(record);
    const key = Object.keys(routes).find((prefix) => `${method} ${url}`.startsWith(prefix));
    const queue = key === undefined ? undefined : routes[key];
    const next = queue?.shift();
    if (next === undefined) throw new Error(`unexpected ${method} ${url}`);
    const answer = typeof next === "function" ? next(record) : next;
    if (answer instanceof Error) throw answer;
    return answer;
  }) as typeof fetch;
  return { impl, sent };
}

interface Harness {
  readonly deps: Deps;
  readonly out: string[];
  readonly files: Map<string, string>;
  readonly sent: Sent[];
  readonly shown: { commit: string; path: string }[];
  readonly text: () => string;
}

function harness(
  options: {
    env?: Record<string, string | undefined>;
    routes?: Record<string, Answer[]>;
    deps?: Partial<Deps>;
    show?: (commit: string, path: string) => string | undefined;
  } = {},
): Harness {
  const out: string[] = [];
  const files = new Map<string, string>();
  const shown: { commit: string; path: string }[] = [];
  const { impl, sent } = fakeFetch(options.routes ?? {});
  const deps: Deps = {
    env: {
      GITHUB_OUTPUT: "/github/output",
      GITHUB_STEP_SUMMARY: "/github/summary",
      ...options.env,
    },
    fetch: impl,
    out: (line) => out.push(line),
    err: (line) => out.push(line),
    appendFile: (path, text) => files.set(path, (files.get(path) ?? "") + text),
    now: () => NOW,
    sleep: async () => {},
    randomUUID: () => KID,
    generatePublicJwk: async () => PUBLIC_JWK,
    readFile: (path) => (path.endsWith("osn-bridge.ts") ? BRIDGE : GRAPH),
    gitShow: (commit, path) => {
      shown.push({ commit, path });
      if (options.show !== undefined) return options.show(commit, path);
      return path.endsWith("osn-bridge.ts") ? BRIDGE : GRAPH;
    },
    productionCommits: async () =>
      new Map([
        ["cire_api", CIRE_COMMIT],
        ["osn_api", OSN_COMMIT],
      ]),
    ...options.deps,
  };
  return {
    deps,
    out,
    files,
    sent,
    shown,
    text: () => [...out, ...files.values()].join("\n"),
  };
}

function expectClean(h: Harness): void {
  const text = h.text();
  for (const value of [
    CANARY,
    BEARER,
    TOKEN,
    ACCOUNT,
    GH_TOKEN,
    KID,
    "x-coordinate",
    "y-coordinate",
  ]) {
    expect({ value, printed: text.includes(value) }).toEqual({ value, printed: false });
  }
}

describe("the window", () => {
  const START = "2026-11-16T02:17:49Z";
  const END = "2026-11-17T00:59:22Z";

  test("W1: a value that is not YYYY-MM-DDTHH:MM:SSZ is a usage error that names the input, before any request", async () => {
    for (const bad of [
      "2026-11-16",
      "2026-11-16T02:17:49+10:00",
      "2026-11-16T02:17:49.000Z",
      "2026-11-16 02:17:49Z",
      "yesterday",
      "",
    ]) {
      const h = harness({
        env: {
          WINDOW_START: bad,
          WINDOW_END: END,
          CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
          CLOUDFLARE_API_TOKEN: TOKEN,
        },
      });
      expect(await run(["count-deletion-fanouts"], h.deps)).toBe(2);
      expect(h.text()).toContain("WINDOW_START");
      expect(h.sent).toEqual([]);
    }
    const missing = harness({ env: { WINDOW_START: START } });
    expect(await run(["check-window"], missing.deps)).toBe(2);
    expect(missing.text()).toContain("WINDOW_END");
  });

  test("W2: a date that does not exist is a usage error", () => {
    expect(() => parseWindow({ WINDOW_START: "2026-02-30T00:00:00Z", WINDOW_END: END })).toThrow(
      "WINDOW_START",
    );
    expect(() => parseWindow({ WINDOW_START: START, WINDOW_END: "2026-11-17T24:00:00Z" })).toThrow(
      "WINDOW_END",
    );
  });

  test("W3: an end that is not after the start is a usage error", async () => {
    expect(() => parseWindow({ WINDOW_START: END, WINDOW_END: START })).toThrow("after");
    expect(() => parseWindow({ WINDOW_START: START, WINDOW_END: START })).toThrow("after");
    const h = harness({ env: { WINDOW_START: END, WINDOW_END: START } });
    expect(await run(["check-window"], h.deps)).toBe(2);
  });

  test("W4: a good window gives its unix seconds, and check-window prints it and nothing else", async () => {
    expect(parseWindow({ WINDOW_START: START, WINDOW_END: END })).toMatchObject({
      start: 1794795469,
      end: 1794877162,
    });
    const h = harness({ env: { WINDOW_START: START, WINDOW_END: END } });
    expect(await run(["check-window"], h.deps)).toBe(0);
    expect(h.out).toEqual([`Window: ${START} to ${END}, both ends included.`]);
    expect(h.sent).toEqual([]);
  });
});

describe("count-deletion-fanouts", () => {
  const LIST = `GET https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database?`;
  const QUERY = `POST https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${UUID}/query`;
  const env = {
    WINDOW_START: "2026-11-16T02:17:49Z",
    WINDOW_END: "2026-11-17T00:59:22Z",
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    CLOUDFLARE_API_TOKEN: TOKEN,
  };
  const listed = (databases: unknown[]) => cfOk(databases);
  const zap = { uuid: UUID, name: ZAP_DATABASE, version: "production", num_tables: 4 };
  const counted = (row: unknown) =>
    cfOk([{ results: [row], success: true, meta: { rows_read: 9, duration: 1 } }]);

  test("C1: one listing, one read-only query, and the two counts with their labels, nothing else", async () => {
    const h = harness({
      env,
      routes: {
        [LIST]: [listed([{ ...zap, name: "zap-db-prod-old", uuid: CANARY }, zap])],
        [QUERY]: [counted({ in_window: 2, total: 7 })],
      },
    });
    expect(await run(["count-deletion-fanouts"], h.deps)).toBe(0);
    expect(h.sent.map((s) => s.method)).toEqual(["GET", "POST"]);
    expect(h.sent[0]?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database?name=zap-db-prod&per_page=100`,
    );
    for (const s of h.sent) {
      expect(s.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(s.redirect).toBe("manual");
    }
    expect(JSON.parse(h.sent[1]?.body ?? "")).toEqual({
      sql: countSql({ start: 1794795469, end: 1794877162 }),
    });
    const lines = [
      "Zap erasures recorded in zap_account_purges (zap-db-prod):",
      "  processed from 2026-11-16T02:17:49Z to 2026-11-17T00:59:22Z, both ends included: 2",
      "  total: 7",
    ];
    expect(h.out).toEqual(lines);
    expect(h.files.get("/github/summary")).toBe(`${lines.join("\n")}\n`);
    expect(h.files.has("/github/output")).toBe(false);
    expectClean(h);
  });

  test("C2: the query counts rows on both edges as inside, one second past either edge as outside, and every row in the total", () => {
    const db = new Database(":memory:");
    const dir = join(root, "zap/db/drizzle");
    for (const file of listMigrations(dir)) {
      for (const statement of migrationStatements(readFileSync(join(dir, file), "utf8"))) {
        db.exec(statement);
      }
    }
    const start = 1794795469;
    const end = 1794877162;
    const insert = db.prepare(
      "INSERT INTO zap_account_purges (account_id, processed_at, kept_messages) VALUES (?, ?, 0)",
    );
    for (const [id, at] of [
      ["before", start - 1],
      ["start", start],
      ["middle", start + 3600],
      ["end", end],
      ["after", end + 1],
    ] as const) {
      insert.run(id, at);
    }
    const row = db.query(countSql({ start, end })).get();
    expect(row).toEqual({ in_window: 3, total: 5 });
    expect(() => countSql({ start: 1.5, end })).toThrow();
  });

  test("C3: no database of that exact name, or two, refuses before any query", async () => {
    for (const databases of [
      [],
      [{ ...zap, name: "zap-db-prod-2" }],
      [zap, { ...zap, uuid: "7f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b" }],
      [{ ...zap, uuid: CANARY }],
    ]) {
      const h = harness({ env, routes: { [LIST]: [listed(databases)] } });
      expect(await run(["count-deletion-fanouts"], h.deps)).toBe(1);
      expect(h.sent.map((s) => s.method)).toEqual(["GET"]);
      expectClean(h);
    }
  });

  test("C4: a refusal prints the status and Cloudflare's error codes, never the body or the account", async () => {
    for (const answer of [
      json(403, { success: false, errors: [{ code: 10000, message: CANARY }], result: null }),
      json(404, { success: false, errors: [{ code: 7003, message: `${CANARY} ${ACCOUNT}` }] }),
      json(200, { success: false, errors: [{ code: 7500, message: CANARY }], result: CANARY }),
      new Response(`<html>${CANARY}</html>`, { status: 400 }),
      new Response(CANARY, { status: 302, headers: { location: `https://${CANARY}.example` } }),
    ]) {
      const h = harness({ env, routes: { [LIST]: [answer] } });
      expect(await run(["count-deletion-fanouts"], h.deps)).toBe(1);
      expect(h.text()).toContain(`answered ${answer.status}`);
      expectClean(h);
    }
    const codes = harness({
      env,
      routes: {
        [LIST]: [json(403, { success: false, errors: [{ code: 10000, message: CANARY }] })],
      },
    });
    await run(["count-deletion-fanouts"], codes.deps);
    expect(codes.text()).toContain("codes 10000");

    const mixed = harness({
      env,
      routes: {
        [LIST]: [
          json(403, {
            success: false,
            errors: [{ code: CANARY }, { code: 1.5 }, { code: `${CANARY}9` }, { code: 9109 }],
          }),
        ],
      },
    });
    expect(await run(["count-deletion-fanouts"], mixed.deps)).toBe(1);
    expect(mixed.text()).toContain("answered 403, codes 9109.");
    expect(mixed.text()).not.toContain("1.5");
    expectClean(mixed);
  });

  test("C5: a network error, a 429 or a 5xx is tried again after 1 s then 2 s; three in a row refuse, naming the last error's class alone", async () => {
    const h = harness({
      env,
      routes: {
        [LIST]: [
          new TypeError(CANARY),
          json(503, { errors: [{ message: CANARY }] }),
          listed([zap]),
        ],
        [QUERY]: [json(429, {}), counted({ in_window: 0, total: 0 })],
      },
    });
    expect(await run(["count-deletion-fanouts"], h.deps)).toBe(0);
    expect(h.out.at(-1)).toBe("  total: 0");
    expectClean(h);

    const waits: number[] = [];
    const down = harness({
      env,
      routes: { [LIST]: [new TypeError(CANARY), json(500, {}), json(502, { e: CANARY })] },
      deps: { sleep: async (ms) => void waits.push(ms) },
    });
    expect(await run(["count-deletion-fanouts"], down.deps)).toBe(1);
    expect(down.sent).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
    expect(down.text()).toContain("the last answered 502");
    expectClean(down);

    const unreachable = harness({
      env,
      routes: {
        [LIST]: [
          new TypeError(`${CANARY}1`),
          new TypeError(`${CANARY}2`),
          new DOMException(`${CANARY}3 ${ACCOUNT}`, "TimeoutError"),
        ],
      },
    });
    expect(await run(["count-deletion-fanouts"], unreachable.deps)).toBe(1);
    expect(unreachable.text()).toContain("did not complete (TimeoutError)");
    expectClean(unreachable);
  });

  test("C6: a query answer of any other shape refuses and prints nothing from it", async () => {
    const shapes: Response[] = [
      new Response(CANARY, { status: 200 }),
      json(200, { success: true, result: CANARY }),
      cfOk([{ results: [{ in_window: 1, total: 2 }], success: false, error: CANARY }]),
      cfOk([
        { results: [{ in_window: 1, total: 2 }], success: true },
        { results: [{ in_window: CANARY }], success: true },
      ]),
      counted(undefined),
      cfOk([{ results: [], success: true }]),
      cfOk([
        {
          results: [
            { in_window: 1, total: 2 },
            { in_window: 1, total: 2 },
          ],
          success: true,
        },
      ]),
      counted({ in_window: CANARY, total: 2 }),
      counted({ in_window: 1.5, total: 2 }),
      counted({ in_window: -1, total: 2 }),
      counted({ in_window: 3, total: 2 }),
      counted({ in_window: 1, total: 2, account_id: CANARY }),
    ];
    for (const answer of shapes) {
      const h = harness({ env, routes: { [LIST]: [listed([zap])], [QUERY]: [answer] } });
      expect(await run(["count-deletion-fanouts"], h.deps)).toBe(1);
      expect(h.out.some((line) => line.startsWith("  total"))).toBe(false);
      expectClean(h);
    }
  });

  test("C7: without either Cloudflare variable it is a usage error, before any request", async () => {
    for (const drop of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
      const h = harness({ env: { ...env, [drop]: "" } });
      expect(await run(["count-deletion-fanouts"], h.deps)).toBe(2);
      expect(h.text()).toContain(drop);
      expect(h.sent).toEqual([]);
    }
  });
});

describe("set-cire-manage-data-link", () => {
  const LIST = `GET https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database?`;
  const QUERY = `POST https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${UUID}/query`;
  const env = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN };
  const osnDb = { uuid: UUID, name: OSN_DATABASE, version: "production", num_tables: 40 };
  const ADDRESS = "https://host.cireweddings.com/#/remove-data";
  const returned = (rows: unknown[]) =>
    cfOk([{ results: rows, success: true, meta: { changes: rows.length, duration: 1 } }]);
  const setLine = `Setting manage_data_url of client ${CIRE_CLIENT_ID} in ${OSN_DATABASE} to ${ADDRESS}.`;
  const AGAIN = "Dispatching again is safe";

  function osnSchema(withCire: boolean): Database {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const dir = join(root, "osn/db/drizzle");
    for (const file of listMigrations(dir)) {
      for (const statement of migrationStatements(readFileSync(join(dir, file), "utf8"))) {
        db.exec(statement);
      }
    }
    const insert = db.prepare(
      "INSERT INTO oauth_clients (id, client_id, name, redirect_uris, sector_identifier, created_at) VALUES (?, ?, ?, '[]', ?, 0)",
    );
    if (withCire) insert.run("oc_cire", CIRE_CLIENT_ID, "Cire", "cireweddings.com");
    insert.run("oc_other", "cid_other", "Other", "other.example");
    return db;
  }

  test("L1: the check step shows the database, the client id and the address, and sends nothing", async () => {
    const h = harness();
    expect(await run(["plan-cire-manage-data-link"], h.deps)).toBe(0);
    const lines = [
      `Database: ${OSN_DATABASE}, table oauth_clients.`,
      `Client id: ${CIRE_CLIENT_ID}`,
      `Address: ${ADDRESS}`,
      "Approving set-cire-manage-data-link sets that client's manage_data_url to that address and prints how many rows changed.",
    ];
    expect(h.out).toEqual(lines);
    expect(h.files.get("/github/summary")).toBe(`${lines.join("\n")}\n`);
    expect(h.files.has("/github/output")).toBe(false);
    expect(h.sent).toEqual([]);
  });

  test("L2: one listing of osn-db-prod, one UPDATE with the address and client id as bound parameters, and the count alone", async () => {
    const h = harness({
      env,
      routes: {
        [LIST]: [cfOk([{ ...osnDb, name: "osn-db-prod-old", uuid: CANARY }, osnDb])],
        [QUERY]: [returned([{ client_id: CIRE_CLIENT_ID }])],
      },
    });
    expect(await run(["set-cire-manage-data-link"], h.deps)).toBe(0);
    expect(h.sent.map((s) => s.method)).toEqual(["GET", "POST"]);
    expect(h.sent[0]?.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database?name=osn-db-prod&per_page=100`,
    );
    for (const s of h.sent) {
      expect(s.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(s.redirect).toBe("manual");
    }
    expect(JSON.parse(h.sent[1]?.body ?? "")).toEqual({
      sql: SET_MANAGE_DATA_SQL,
      params: [ADDRESS, CIRE_CLIENT_ID],
    });
    expect(SET_MANAGE_DATA_SQL).not.toContain("'");
    const lines = [setLine, "1 row changed"];
    expect(h.out).toEqual(lines);
    expect(h.files.get("/github/summary")).toBe(`${lines.join("\n")}\n`);
    expectClean(h);
  });

  test("L3: the address is the dev seed's rule on production's organiser host, the one production osn-api pins to cire's client", () => {
    expect(CIRE_MANAGE_DATA_URL).toBe(ADDRESS);
    const osnToml = Bun.TOML.parse(readRepo("osn/api/wrangler.toml")) as {
      env: {
        production: {
          vars: { CIRE_ORGANISER_ORIGIN: string; CIRE_OIDC_CLIENT_ID: string };
          d1_databases: { database_name: string }[];
        };
      };
    };
    const production = osnToml.env.production;
    expect(new URL(CIRE_MANAGE_DATA_URL).origin).toBe(production.vars.CIRE_ORGANISER_ORIGIN);
    expect(CIRE_CLIENT_ID).toBe(production.vars.CIRE_OIDC_CLIENT_ID);
    expect(production.d1_databases.map((d) => d.database_name)).toEqual([OSN_DATABASE]);
  });

  test("L4: on osn's schema the statement sets cire's row alone and returns it; with no cire row it returns none", () => {
    const db = osnSchema(true);
    expect(db.query(SET_MANAGE_DATA_SQL).all(ADDRESS, CIRE_CLIENT_ID)).toEqual([
      { client_id: CIRE_CLIENT_ID },
    ]);
    expect(
      db.query("SELECT client_id, manage_data_url FROM oauth_clients ORDER BY client_id").all(),
    ).toEqual([
      { client_id: CIRE_CLIENT_ID, manage_data_url: ADDRESS },
      { client_id: "cid_other", manage_data_url: null },
    ]);
    expect(db.query(SET_MANAGE_DATA_SQL).all(ADDRESS, CIRE_CLIENT_ID)).toHaveLength(1);

    const empty = osnSchema(false);
    expect(empty.query(SET_MANAGE_DATA_SQL).all(ADDRESS, CIRE_CLIENT_ID)).toEqual([]);
    expect(
      empty.query("SELECT manage_data_url FROM oauth_clients WHERE client_id = 'cid_other'").get(),
    ).toEqual({ manage_data_url: null });
  });

  test("L5: no row, or more than one, refuses and never says 1 row changed", async () => {
    const none = harness({
      env,
      routes: { [LIST]: [cfOk([osnDb])], [QUERY]: [returned([])] },
    });
    expect(await run(["set-cire-manage-data-link"], none.deps)).toBe(1);
    expect(none.text()).toContain(`has client_id ${CIRE_CLIENT_ID}`);
    expect(none.text()).toContain("§3.5");
    expect(none.text()).not.toContain("1 row changed");
    expectClean(none);

    const two = harness({
      env,
      routes: {
        [LIST]: [cfOk([osnDb])],
        [QUERY]: [returned([{ client_id: CIRE_CLIENT_ID }, { client_id: CIRE_CLIENT_ID }])],
      },
    });
    expect(await run(["set-cire-manage-data-link"], two.deps)).toBe(1);
    expect(two.text()).toContain("returned 2 rows, not 1");
    expect(two.text()).not.toContain("1 row changed");
    expectClean(two);
  });

  test("L6: an answer of another shape, or a refused update, prints nothing from it and says dispatching again is safe", async () => {
    const shapes: Response[] = [
      json(200, { success: true, result: CANARY }),
      cfOk([{ results: [{ client_id: CIRE_CLIENT_ID }], success: false, error: CANARY }]),
      cfOk([
        { results: [{ client_id: CIRE_CLIENT_ID }], success: true },
        { results: [{ client_id: CANARY }], success: true },
      ]),
      cfOk([{ success: true, meta: { changes: 1 } }]),
      cfOk([{ results: CANARY, success: true }]),
      returned([CANARY]),
      returned([{ client_id: CANARY }]),
      returned([{ client_id: CIRE_CLIENT_ID, manage_data_url: CANARY }]),
    ];
    for (const answer of shapes) {
      const h = harness({ env, routes: { [LIST]: [cfOk([osnDb])], [QUERY]: [answer] } });
      expect(await run(["set-cire-manage-data-link"], h.deps)).toBe(1);
      expect(h.text()).toContain("may have changed the row");
      expect(h.text()).toContain(AGAIN);
      expect(h.out).not.toContain("1 row changed");
      expectClean(h);
    }

    for (const [answer, said] of [
      [
        json(400, {
          success: false,
          errors: [{ code: 7500, message: `${CANARY} no such column` }],
        }),
        "The update answered 400, codes 7500.",
      ],
      [new Response(CANARY, { status: 200 }), "The update answered 200."],
    ] as const) {
      const refused = harness({ env, routes: { [LIST]: [cfOk([osnDb])], [QUERY]: [answer] } });
      expect(await run(["set-cire-manage-data-link"], refused.deps)).toBe(1);
      expect(refused.text()).toContain(said);
      expect(refused.text()).toContain(AGAIN);
      expect(refused.text()).toContain("20261119150713_oauth_clients_manage_data_url");
      expect(refused.out).not.toContain("1 row changed");
      expectClean(refused);
    }

    const unlisted = harness({ env, routes: { [LIST]: [cfOk([])] } });
    expect(await run(["set-cire-manage-data-link"], unlisted.deps)).toBe(1);
    expect(unlisted.sent.map((s) => s.method)).toEqual(["GET"]);
    expectClean(unlisted);
  });

  test("L7: without either Cloudflare variable it is a usage error, before any request", async () => {
    for (const drop of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
      const h = harness({ env: { ...env, [drop]: "" } });
      expect(await run(["set-cire-manage-data-link"], h.deps)).toBe(2);
      expect(h.text()).toContain(drop);
      expect(h.sent).toEqual([]);
    }
  });
});

describe("plan-register", () => {
  const env = { GITHUB_TOKEN: GH_TOKEN, GITHUB_REPOSITORY: "englishstreetventures/osn" };

  test("P1: reads osn-bridge.ts at production cire-api's commit and the allowlist at osn-api's, and writes both outputs", async () => {
    const h = harness({ env });
    expect(await run(["plan-register"], h.deps)).toBe(0);
    expect(h.shown).toEqual([
      { commit: CIRE_COMMIT, path: "cire/api/src/services/osn-bridge.ts" },
      { commit: OSN_COMMIT, path: "osn/api/src/routes/graph-internal.ts" },
    ]);
    expect(h.files.get("/github/output")).toBe(
      `commit=${CIRE_COMMIT}\nscopes=${FIVE.join(",")}\nmethod=renew\n`,
    );
    expect(h.files.get("/github/summary")).toContain(FIVE.join(", "));
    expect(h.text()).toContain(CIRE_COMMIT);
    expect(h.sent).toEqual([]);
    expectClean(h);
  });

  test("P2: no trusted production record, or a commit that is not a full SHA, refuses", async () => {
    for (const commits of [
      new Map<string, string>(),
      new Map([["osn_api", OSN_COMMIT]]),
      new Map([["cire_api", CIRE_COMMIT]]),
      new Map([
        ["cire_api", `${CIRE_COMMIT.slice(0, 39)};`],
        ["osn_api", OSN_COMMIT],
      ]),
      new Map([
        ["cire_api", "HEAD"],
        ["osn_api", OSN_COMMIT],
      ]),
    ]) {
      const h = harness({ env, deps: { productionCommits: async () => commits } });
      expect(await run(["plan-register"], h.deps)).toBe(1);
      expect(h.shown).toEqual([]);
      expect(h.files.has("/github/output")).toBe(false);
    }
  });

  test("P3: a file git cannot show, or one with no scope, refuses", async () => {
    for (const show of [
      () => undefined,
      (_: string, path: string) => (path.endsWith("osn-bridge.ts") ? "// nothing here\n" : GRAPH),
      (_: string, path: string) => (path.endsWith("osn-bridge.ts") ? BRIDGE : undefined),
      (_: string, path: string) => (path.endsWith("osn-bridge.ts") ? BRIDGE : "// no allowlist\n"),
      (_: string, path: string) => (path.endsWith("osn-bridge.ts") ? BRIDGE : RENEW_ROUTE),
    ]) {
      const h = harness({ env, show });
      expect(await run(["plan-register"], h.deps)).toBe(1);
      expect(h.files.has("/github/output")).toBe(false);
    }
  });

  test("P4: a scope production osn-api does not permit refuses before approval", async () => {
    const h = harness({
      env,
      show: (_, path) =>
        path.endsWith("osn-bridge.ts") ? `${BRIDGE}const ARC_NEW_SCOPE = "events:read";\n` : GRAPH,
    });
    expect(await run(["plan-register"], h.deps)).toBe(1);
    expect(h.text()).toContain("events:read");
    expect(h.files.has("/github/output")).toBe(false);
  });

  test("P5: when main's list differs, both are shown and production's is written", async () => {
    const h = harness({
      env,
      deps: { readFile: () => `${BRIDGE}const ARC_NEXT_SCOPE = "account:erase";\n` },
    });
    expect(await run(["plan-register"], h.deps)).toBe(0);
    expect(
      h.out.some((line) => line.startsWith("::notice::") && line.includes("account:erase")),
    ).toBe(true);
    expect(h.files.get("/github/output")).toContain(`scopes=${FIVE.join(",")}\n`);
  });

  test("P6: the scopes are read from line-start constants only, in source order, once each", () => {
    expect(scopesIn(BRIDGE)).toEqual(FIVE);
    expect(scopesIn(`${BRIDGE}const ARC_AGAIN_SCOPE = "org:read";\n`)).toEqual(FIVE);
    expect(scopesIn(readRepo("cire/api/src/services/osn-bridge.ts"))).toEqual(FIVE);
    const permitted = permittedIn(readRepo("osn/api/src/routes/graph-internal.ts"));
    expect(FIVE.filter((scope) => !permitted.includes(scope))).toEqual([]);
    expect(() => scopesIn('const ARC_BAD_SCOPE = "Graph Read";\n')).toThrow();
  });

  test("P7: without GITHUB_TOKEN or GITHUB_REPOSITORY it is a usage error, before any lookup", async () => {
    for (const drop of ["GITHUB_TOKEN", "GITHUB_REPOSITORY"]) {
      let looked = false;
      const h = harness({
        env: { ...env, [drop]: undefined },
        deps: {
          productionCommits: async () => {
            looked = true;
            return new Map();
          },
        },
      });
      expect(await run(["plan-register"], h.deps)).toBe(2);
      expect(h.text()).toContain(drop);
      expect(looked).toBe(false);
    }
  });

  test("P8: an error from GitHub's API names its class alone, never the body the client quotes", async () => {
    const { impl } = fakeFetch({ "GET https://api.github.com/": [json(500, { message: CANARY })] });
    const h = harness({
      env,
      deps: { productionCommits: () => lookupProductionCommits(impl, env) },
    });
    expect(await run(["plan-register"], h.deps)).toBe(1);
    expect(h.text()).toContain("deployment records");
    expectClean(h);
  });

  test("P10: the real lookup sends GITHUB_TOKEN to GitHub's API alone, and never follows a redirect with it", async () => {
    const { impl, sent } = fakeFetch({
      "GET https://api.github.com/": [
        new Response(CANARY, { status: 302, headers: { location: `https://${CANARY}.example` } }),
      ],
    });
    await expect(lookupProductionCommits(impl, env)).rejects.toThrow();
    expect(sent.length).toBeGreaterThan(0);
    for (const s of sent) {
      expect(s.url.startsWith("https://api.github.com/repos/englishstreetventures/osn/")).toBe(
        true,
      );
      expect(s.redirect).toBe("error");
      expect(s.headers.get("authorization")).toBe(`Bearer ${GH_TOKEN}`);
    }
  });

  test("P9: the real git lookup answers nothing for a commit it lacks and for a path that is not a file", () => {
    expect(gitShow("0".repeat(40), "cire/api/src/services/osn-bridge.ts")).toBeUndefined();
    expect(gitShow("HEAD", "cire/api/src/services/no-such-file.ts")).toBeUndefined();
    expect(gitShow("HEAD", "cire/api/src/services/osn-bridge.ts")).toContain("ARC_STEP_UP_SCOPE");
  });
});

describe("register-cire-arc", () => {
  const RENEW = `PUT https://${PRODUCTION_HOSTS.osnApi}/graph/internal/service-scopes/cire-api`;
  const REGISTER = `POST https://${PRODUCTION_HOSTS.osnApi}/graph/internal/register-service`;
  const REVOKE = `DELETE https://${PRODUCTION_HOSTS.osnApi}/graph/internal/service-keys/`;
  const env = {
    INTERNAL_SERVICE_SECRET: BEARER,
    EXPECTED_COMMIT: CIRE_COMMIT,
    EXPECTED_METHOD: "renew",
    GITHUB_TOKEN: GH_TOKEN,
    GITHUB_REPOSITORY: "englishstreetventures/osn",
  };
  const before = {
    env: { ...env, EXPECTED_METHOD: "fallback" },
    show: (_: string, path: string) =>
      path.endsWith("osn-bridge.ts") ? BRIDGE : GRAPH_BEFORE_RENEW,
  };

  test("R1: before the renewal, one POST with a born-expired throwaway key and production's scopes, then its revoke, each with the bearer, the CI user agent and no redirect", async () => {
    const h = harness({
      ...before,
      routes: { [REGISTER]: [json(200, { ok: true })], [REVOKE]: [json(200, { ok: true })] },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(0);
    expect(h.sent.map((s) => `${s.method} ${s.url}`)).toEqual([`${REGISTER}`, `${REVOKE}${KID}`]);
    for (const s of h.sent) {
      expect(s.headers.get("authorization")).toBe(`Bearer ${BEARER}`);
      expect(s.headers.get("user-agent")).toBe(CI_USER_AGENT);
      expect(s.redirect).toBe("manual");
    }
    expect(JSON.parse(h.sent[0]?.body ?? "")).toEqual({
      serviceId: "cire-api",
      keyId: KID,
      publicKeyJwk: PUBLIC_JWK,
      allowedScopes: FIVE.join(","),
      expiresAt: NOW - 60,
    });
    expect(h.sent[0]?.headers.get("content-type")).toBe("application/json");
    const text = h.text();
    expect(text).toContain("answered 200");
    expect(text).toContain(FIVE.join(", "));
    expect(text).toContain("5 minutes");
    expect(h.files.has("/github/output")).toBe(false);
    expectClean(h);
  });

  test("R2: the real key is an ECDSA P-256 public key with kty, crv, x and y alone, and the real clock is in whole seconds", async () => {
    const jwk = JSON.parse(await generatePublicJwk()) as {
      readonly kty?: string;
      readonly crv?: string;
      readonly x?: string;
      readonly y?: string;
    };
    expect(Object.keys(jwk).toSorted()).toEqual(["crv", "kty", "x", "y"]);
    expect(jwk).toMatchObject({ kty: "EC", crv: "P-256" });
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"],
    );
    expect(key.type).toBe("public");
    const now = nowSeconds();
    expect(Number.isInteger(now)).toBe(true);
    expect(Math.abs(now - Date.now() / 1000)).toBeLessThan(5);
  });

  test("R3: before the renewal, a refusal from osn-api prints its status and that status's hint, never the body; the key is revoked after a 5xx and left alone after a 3xx or 4xx, which wrote nothing", async () => {
    const hints: [number, string][] = [
      [302, "never follows with the bearer"],
      [400, "a scope it does not permit, or a key it cannot import"],
      [401, "INTERNAL_SERVICE_SECRET is not the value osn-api holds"],
      [403, "in front of osn-api"],
      [404, "no such route"],
      [409, "revoked or as another service's"],
      [422, "body malformed"],
      [429, "limited the rate"],
      [500, "did not store the scopes"],
      [501, "registration is off"],
      [503, "unavailable"],
    ];
    for (const [status, hint] of hints) {
      const h = harness({
        ...before,
        routes: {
          [REGISTER]: [
            new Response(CANARY, { status, headers: { location: `https://${CANARY}.example` } }),
          ],
          [REVOKE]: [json(404, { error: CANARY })],
        },
      });
      expect(await run(["register-cire-arc"], h.deps)).toBe(1);
      expect(h.text()).toContain(`answered ${status}`);
      expect({ status, hinted: h.text().includes(hint) }).toEqual({ status, hinted: true });
      expect({ status, sent: h.sent.map((s) => s.method) }).toEqual({
        status,
        sent: status >= 500 ? ["POST", "DELETE"] : ["POST"],
      });
      expectClean(h);
    }
  });

  test("R13: before the renewal, an answer carrying cf-mitigated says Cloudflare answered in osn-api's place, naming the header's value only when it is one short word, never the body", async () => {
    const challenged = harness({
      ...before,
      routes: {
        [REGISTER]: [
          new Response(`<html>${CANARY}</html>`, {
            status: 403,
            headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
          }),
        ],
      },
    });
    expect(await run(["register-cire-arc"], challenged.deps)).toBe(1);
    expect(challenged.text()).toContain(
      "The registration answered 403. Cloudflare answered in osn-api's place (cf-mitigated: challenge); the request never reached osn-api.",
    );
    expect(challenged.text()).not.toContain("in front of osn-api refused");
    expect(challenged.sent.map((s) => s.method)).toEqual(["POST"]);
    expectClean(challenged);

    const odd = harness({
      ...before,
      routes: {
        [REGISTER]: [
          new Response(CANARY, { status: 403, headers: { "cf-mitigated": `${CANARY} challenge` } }),
        ],
      },
    });
    expect(await run(["register-cire-arc"], odd.deps)).toBe(1);
    expect(odd.text()).toContain("Cloudflare answered in osn-api's place (cf-mitigated);");
    expectClean(odd);

    const long = "abcdefghijklmnopqrstu";
    const longer = harness({
      ...before,
      routes: {
        [REGISTER]: [new Response("", { status: 403, headers: { "cf-mitigated": long } })],
      },
    });
    expect(await run(["register-cire-arc"], longer.deps)).toBe(1);
    expect(longer.text()).toContain("(cf-mitigated);");
    expect(longer.text()).not.toContain(long);
  });

  test("R14: everything the script can load imports no package", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const seen = new Set<string>();
    const packages: string[] = [];
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/^#!.*\n/, "");
      for (const { path } of transpiler.scanImports(source)) {
        if (path.startsWith("node:") || path.startsWith("bun:") || path === "bun") continue;
        if (!path.startsWith(".")) {
          packages.push(`${file.slice(root.length + 1)}: ${path}`);
          continue;
        }
        const target = join(file, "..", path);
        walk(target.endsWith(".ts") ? target : `${target}.ts`);
      }
    };
    walk(join(root, "scripts/production-operator.ts"));
    expect(packages).toEqual([]);
    for (const file of ["smoke-check.ts", "release-plan.ts"]) {
      expect(seen.has(join(root, "scripts", file))).toBe(true);
    }
  });

  test("R4: before the renewal, a 200 that does not say ok refuses", async () => {
    for (const body of [
      json(200, { ok: false }),
      json(200, { error: CANARY }),
      new Response(CANARY),
    ]) {
      const h = harness({
        ...before,
        routes: { [REGISTER]: [body], [REVOKE]: [json(200, { ok: true })] },
      });
      expect(await run(["register-cire-arc"], h.deps)).toBe(1);
      expectClean(h);
    }
  });

  test("R5: before the renewal, a request that throws prints the error's class alone, and the revoke is still sent", async () => {
    const h = harness({
      ...before,
      routes: {
        [REGISTER]: [new TypeError(`${CANARY} ${BEARER}`)],
        [REVOKE]: [json(200, { ok: true })],
      },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(1);
    expect(h.text()).toContain("TypeError");
    expect(h.sent.map((s) => s.method)).toEqual(["POST", "DELETE"]);
    expectClean(h);
  });

  test("R6: before the renewal, a failed revoke after a stored registration is a warning, and the run succeeds", async () => {
    for (const revoke of [json(500, { error: CANARY }), new TypeError(CANARY)]) {
      const h = harness({
        ...before,
        routes: { [REGISTER]: [json(200, { ok: true })], [REVOKE]: [revoke] },
      });
      expect(await run(["register-cire-arc"], h.deps)).toBe(0);
      expect(h.out.some((line) => line.startsWith("::warning::"))).toBe(true);
      expectClean(h);
    }
  });

  test("R10: the job sends the scopes it reads again at production cire-api's commit, not main's, by either method, and refuses one production osn-api does not permit", async () => {
    const h = harness({
      env,
      routes: { [RENEW]: [json(200, { ok: true })] },
      deps: { readFile: () => 'const ARC_SCOPE = "graph:read";\n' },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(0);
    expect(h.shown).toEqual([
      { commit: CIRE_COMMIT, path: "cire/api/src/services/osn-bridge.ts" },
      { commit: OSN_COMMIT, path: "osn/api/src/routes/graph-internal.ts" },
    ]);
    expect(JSON.parse(h.sent[0]?.body ?? "")).toEqual({ scopes: FIVE });

    const fallback = harness({
      ...before,
      routes: { [REGISTER]: [json(200, { ok: true })], [REVOKE]: [json(200, { ok: true })] },
      deps: { readFile: () => 'const ARC_SCOPE = "graph:read";\n' },
    });
    expect(await run(["register-cire-arc"], fallback.deps)).toBe(0);
    expect(JSON.parse(fallback.sent[0]?.body ?? "")).toMatchObject({
      allowedScopes: FIVE.join(","),
    });

    const refused = harness({
      env,
      show: (_, path) =>
        path.endsWith("osn-bridge.ts") ? `${BRIDGE}const ARC_NEW_SCOPE = "events:read";\n` : GRAPH,
    });
    expect(await run(["register-cire-arc"], refused.deps)).toBe(1);
    expect(refused.text()).toContain("events:read");
    expect(refused.sent).toEqual([]);
  });

  test("R11: an error no action expected prints its class alone", async () => {
    const h = harness({
      ...before,
      deps: {
        generatePublicJwk: async () => {
          throw new RangeError(`${CANARY} ${BEARER}`);
        },
      },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(1);
    expect(h.out).toHaveLength(2);
    expect(h.out.at(-1)).toBe("::error::register-cire-arc failed (RangeError).");
    expect(h.sent).toEqual([]);
    expectClean(h);
  });

  test("R12: osn-api keeps a service's scopes on the service row, which the throwaway-key renewal relies on", () => {
    const route = readRepo("osn/api/src/routes/graph-internal.ts");
    expect(route).toMatch(
      /\.insert\(serviceAccounts\)[\s\S]*?\.onConflictDoUpdate\(\{\s*target: serviceAccounts\.serviceId,\s*set: \{ allowedScopes: body\.allowedScopes\b/,
    );
    const arc = readRepo("shared/crypto/src/arc.ts");
    expect(arc).toMatch(/allowedScopes: serviceAccounts\.allowedScopes,/);
    expect(arc).toMatch(
      /\.innerJoin\(serviceAccounts, eq\(serviceAccountKeys\.serviceId, serviceAccounts\.serviceId\)\)/,
    );
    const schema = readRepo("osn/db/src/schema/index.ts");
    const keys = /sqliteTable\(\s*"service_account_keys",\s*\{([\s\S]*?)\n {2}\},/.exec(
      schema,
    )?.[1];
    expect(keys).toContain("public_key_jwk");
    expect(keys).not.toMatch(/scope/i);
  });

  test("N1: once production osn-api serves the renewal, one PUT of production's scopes with the bearer, the CI user agent and no redirect, and no key", async () => {
    let keyed = false;
    const h = harness({
      env,
      routes: { [RENEW]: [json(200, { ok: true, scopes: FIVE, staleForUpToSeconds: 300 })] },
      deps: {
        generatePublicJwk: async () => {
          keyed = true;
          return PUBLIC_JWK;
        },
      },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(0);
    expect(h.sent.map((s) => `${s.method} ${s.url}`)).toEqual([RENEW]);
    const [put] = h.sent;
    expect(put?.headers.get("authorization")).toBe(`Bearer ${BEARER}`);
    expect(put?.headers.get("user-agent")).toBe(CI_USER_AGENT);
    expect(put?.headers.get("content-type")).toBe("application/json");
    expect(put?.redirect).toBe("manual");
    expect(JSON.parse(put?.body ?? "")).toEqual({ scopes: FIVE });
    expect(keyed).toBe(false);
    expect(h.out).toEqual([
      "Production osn-api serves PUT /graph/internal/service-scopes/:serviceId: the run sets the scopes and registers no key.",
      `osn-api answered 200: cire-api's 5 scopes are now ${FIVE.join(", ")}.`,
      "Each osn-api isolate keeps a key's scopes for up to 5 minutes, so a host's removal of their Cire data may answer 503 until then.",
      "A 200 shows osn-api stored the scopes; they apply only while cire-api's own key, CIRE_API_ARC_KEY_ID, is registered and live.",
    ]);
    expect(h.files.has("/github/output")).toBe(false);
    expectClean(h);
  });

  test("N2: a refused renewal prints its status and that status's hint, never the body, and sends nothing more; the two refusals osn-api names are told apart only by their fixed tokens", async () => {
    const answers: [Response, string][] = [
      [
        new Response(CANARY, { status: 302, headers: { location: `https://${CANARY}.example` } }),
        "answered 302. osn-api answered a redirect, which this script never follows with the bearer.",
      ],
      [
        json(400, { error: `Unknown scopes: ${CANARY}` }),
        "answered 400. osn-api refused a scope it does not permit.",
      ],
      [json(401, { error: CANARY }), "answered 401. osn-api refused the bearer"],
      [
        new Response(CANARY, { status: 403 }),
        "answered 403. Something in front of osn-api refused",
      ],
      [
        json(404, { error: "unknown_service" }),
        "answered 404. osn-api holds no registration for cire-api: register cire-api's key first",
      ],
      [
        new Response(`NOT_FOUND ${CANARY}`, { status: 404 }),
        "answered 404. osn-api has no such route on this host.",
      ],
      [json(404, { error: CANARY }), "answered 404. osn-api has no such route on this host."],
      [
        json(409, { error: "no_live_key" }),
        "answered 409. osn-api holds no live key for cire-api: each is revoked or expired.",
      ],
      [json(409, { error: CANARY }), "answered 409. osn-api refused the renewal."],
      [json(409, { error: "unknown_service " }), "answered 409. osn-api refused the renewal."],
      [json(409, { error: "unknown_service" }), "answered 409. osn-api refused the renewal."],
      [
        json(404, { error: "no_live_key" }),
        "answered 404. osn-api has no such route on this host.",
      ],
      [json(500, { error: "no_live_key" }), "answered 500. osn-api did not store the scopes."],
      [json(422, { error: CANARY }), "answered 422. osn-api found the body malformed."],
      [json(429, {}), "answered 429. osn-api or Cloudflare limited the rate"],
      [json(500, { error: CANARY }), "answered 500. osn-api did not store the scopes."],
      [json(501, { error: CANARY }), "answered 501. osn-api holds no INTERNAL_SERVICE_SECRET"],
      [new Response(CANARY, { status: 503 }), "answered 503. osn-api is unavailable"],
      [
        new Response(CANARY, { status: 403, headers: { "cf-mitigated": "challenge" } }),
        "answered 403. Cloudflare answered in osn-api's place (cf-mitigated: challenge)",
      ],
      [json(200, { ok: false, error: CANARY }), "answered 200 without ok."],
    ];
    for (const [answer, line] of answers) {
      const h = harness({ env, routes: { [RENEW]: [answer] } });
      expect(await run(["register-cire-arc"], h.deps)).toBe(1);
      expect({ status: answer.status, line: h.text().includes(`The renewal ${line}`) }).toEqual({
        status: answer.status,
        line: true,
      });
      expect(h.sent.map((s) => s.method)).toEqual(["PUT"]);
      expectClean(h);
    }
  });

  test("N3: a renewal that does not complete prints the error's class alone, sends nothing more, and says dispatching again is safe", async () => {
    const h = harness({
      env,
      routes: { [RENEW]: [new DOMException(`${CANARY} ${BEARER}`, "TimeoutError")] },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(1);
    expect(h.text()).toContain("did not complete (TimeoutError)");
    expect(h.text()).toContain("dispatching again is safe");
    expect(h.sent.map((s) => s.method)).toEqual(["PUT"]);
    expectClean(h);
  });

  test("N4: the method the approved job derives must be the one the check job showed, both ways, and EXPECTED_METHOD must be one of the two", async () => {
    const forward = harness({ env: { ...env, EXPECTED_METHOD: "fallback" } });
    expect(await run(["register-cire-arc"], forward.deps)).toBe(1);
    expect(forward.text()).toContain("by the renew method, not the fallback method");
    expect(forward.sent).toEqual([]);
    const back = harness({ ...before, env });
    expect(await run(["register-cire-arc"], back.deps)).toBe(1);
    expect(back.text()).toContain("by the fallback method, not the renew method");
    expect(back.sent).toEqual([]);
    for (const bad of ["", "RENEW", "renew ", "fallback,renew", CANARY]) {
      const usage = harness({ env: { ...env, EXPECTED_METHOD: bad } });
      expect(await run(["register-cire-arc"], usage.deps)).toBe(2);
      expect(usage.text()).toContain("EXPECTED_METHOD");
      expect(usage.sent).toEqual([]);
      expect(usage.text()).not.toContain(CANARY);
    }
  });

  test("N5: the renewal is found on a line that starts with .put( and its path, on that line or the next, never inside a line comment", () => {
    expect(renewRouteIn(GRAPH)).toBe(true);
    expect(
      renewRouteIn(`${GRAPH_BEFORE_RENEW}      .put("/service-scopes/:serviceId", handler)\n`),
    ).toBe(true);
    expect(renewRouteIn(readRepo("osn/api/src/routes/graph-internal.ts"))).toBe(true);
    for (const absent of [
      GRAPH_BEFORE_RENEW,
      `${GRAPH_BEFORE_RENEW}      // .put(\n      //   "/service-scopes/:serviceId",\n`,
      `${GRAPH_BEFORE_RENEW}   * .put(\n   *   "/service-scopes/:serviceId",\n`,
      `${GRAPH_BEFORE_RENEW}      .post(\n        "/service-scopes/:serviceId",\n`,
      `${GRAPH_BEFORE_RENEW}      .put(\n        "/service-scopes/:keyId",\n`,
      `${GRAPH_BEFORE_RENEW}      x.put(\n        "/service-scopes/:serviceId",\n`,
    ]) {
      expect({ absent, found: renewRouteIn(absent) }).toEqual({ absent, found: false });
    }
  });

  test("N6: plan-register shows the approver the method in the log and the summary, and hands it to the approved job", async () => {
    const planEnv = { GITHUB_TOKEN: GH_TOKEN, GITHUB_REPOSITORY: "englishstreetventures/osn" };
    const renewing = harness({ env: planEnv });
    expect(await run(["plan-register"], renewing.deps)).toBe(0);
    const renewLine =
      "Production osn-api serves PUT /graph/internal/service-scopes/:serviceId: the run sets the scopes and registers no key.";
    expect(renewing.out).toContain(renewLine);
    expect(renewing.files.get("/github/summary")).toContain(renewLine);
    expect(renewing.files.get("/github/output")).toContain("method=renew\n");

    const falling = harness({ env: planEnv, show: before.show });
    expect(await run(["plan-register"], falling.deps)).toBe(0);
    const fallbackLine = `Production osn-api (${OSN_COMMIT}) predates PUT /graph/internal/service-scopes/:serviceId: the run registers a throwaway key, already expired, and revokes it (englishstreetventures/osn#2432 removes this path).`;
    expect(falling.out).toContain(fallbackLine);
    expect(falling.files.get("/github/summary")).toContain(fallbackLine);
    expect(falling.files.get("/github/output")).toBe(
      `commit=${CIRE_COMMIT}\nscopes=${FIVE.join(",")}\nmethod=fallback\n`,
    );
  });

  test("N7: the request goes to the route graph-internal.ts declares, under its group's prefix, for cire-api", () => {
    const source = readRepo("osn/api/src/routes/graph-internal.ts");
    const prefix = /new Elysia\(\{ prefix: "([^"]+)" \}\)/.exec(source)?.[1];
    expect(prefix).toBe("/graph/internal");
    expect(RENEW_PATH).toBe(`${prefix}/service-scopes/cire-api`);
    expect(source).toMatch(/serviceId: t\.String\(\{ minLength: 1 \}\)/);
    expect(source).toMatch(/scopes: t\.Array\(/);
  });

  test("R7: a production commit other than the one the check job read refuses before any request", async () => {
    const h = harness({ env: { ...env, EXPECTED_COMMIT: "c".repeat(40) } });
    expect(await run(["register-cire-arc"], h.deps)).toBe(1);
    expect(h.text()).toContain("c".repeat(40));
    expect(h.sent).toEqual([]);
    for (const bad of ["", "HEAD", CIRE_COMMIT.slice(1)]) {
      const usage = harness({ env: { ...env, EXPECTED_COMMIT: bad } });
      expect(await run(["register-cire-arc"], usage.deps)).toBe(2);
      expect(usage.sent).toEqual([]);
    }
  });

  test("R8: without the bearer it is a usage error, before any lookup or request", async () => {
    let looked = false;
    const h = harness({
      env: { ...env, INTERNAL_SERVICE_SECRET: "" },
      deps: {
        productionCommits: async () => {
          looked = true;
          return new Map();
        },
      },
    });
    expect(await run(["register-cire-arc"], h.deps)).toBe(2);
    expect(h.text()).toContain("INTERNAL_SERVICE_SECRET");
    expect(looked).toBe(false);
    expect(h.sent).toEqual([]);
  });

  test("R9: the host is osn-api's production issuer, and the database is zap-api's production one", () => {
    const osnToml = Bun.TOML.parse(readRepo("osn/api/wrangler.toml")) as {
      env: { production: { vars: { OSN_ISSUER_URL: string } } };
    };
    expect(`https://${PRODUCTION_HOSTS.osnApi}`).toBe(osnToml.env.production.vars.OSN_ISSUER_URL);
    const zapToml = Bun.TOML.parse(readRepo("zap/api/wrangler.toml")) as {
      env: { production: { d1_databases: { database_name: string }[] } };
    };
    expect(zapToml.env.production.d1_databases.map((d) => d.database_name)).toEqual([ZAP_DATABASE]);
  });
});

const NOTICE_ID = "privacy-2027-01";
const NOTICE_REGISTRY = {
  [NOTICE_ID]: {
    document: "privacy notice",
    path: "/privacy",
    takesEffect: "2027-01-01",
    changes: ["We now keep sign-in records for 12 months, not 6."],
  },
};
const NOTICE_DIGEST = await noticeDigest(parseChangeNotices(NOTICE_REGISTRY).get(NOTICE_ID)!);

describe("check-notice and send-change-notice", () => {
  const NOTICE_BEARER = "change-notice-secret-for-tests-0123456789abcdef";
  const SEND = `POST https://${PRODUCTION_HOSTS.osnApi}/internal/change-notices/${NOTICE_ID}/send`;
  const REGISTRY = NOTICE_REGISTRY;
  const DIGEST = NOTICE_DIGEST;
  const at = (registry: unknown) => (_: string, path: string) =>
    path === CHANGE_NOTICES_FILE ? JSON.stringify(registry) : undefined;
  const inputs = {
    NOTICE_ID,
    DRY_RUN: "false",
    RESEND_UNCONFIRMED: "false",
    MAX_SENDS: "250",
    GITHUB_TOKEN: GH_TOKEN,
    GITHUB_REPOSITORY: "englishstreetventures/osn",
  };
  const sendEnv = {
    ...inputs,
    OSN_CHANGE_NOTICE_SECRET: NOTICE_BEARER,
    EXPECTED_OSN_COMMIT: OSN_COMMIT,
    EXPECTED_NOTICE_DIGEST: DIGEST,
  };
  const sent = (n: number, sentSoFar: number) =>
    json(200, { ok: true, finished: false, sent: n, failed: 0, sentSoFar, failedSoFar: 0 });
  const finished = (sentSoFar: number) =>
    json(200, { ok: true, finished: true, sent: 0, failed: 0, sentSoFar, failedSoFar: 0 });
  const bodies = (h: Harness) => h.sent.map((s) => JSON.parse(s.body ?? "{}"));
  const clean = (h: Harness) => {
    expectClean(h);
    expect(h.text()).not.toContain(NOTICE_BEARER);
  };

  test("N1: check-notice refuses bad inputs before reading anything", async () => {
    for (const env of [
      { ...inputs, NOTICE_ID: "Privacy_2027" },
      { ...inputs, NOTICE_ID: "" },
      { ...inputs, DRY_RUN: "yes" },
      { ...inputs, RESEND_UNCONFIRMED: "" },
      { ...inputs, MAX_SENDS: "" },
      { ...inputs, MAX_SENDS: "0" },
      { ...inputs, MAX_SENDS: "100001" },
      { ...inputs, MAX_SENDS: "1e3" },
      { ...inputs, MAX_SENDS: "-5" },
    ]) {
      let read = false;
      const h = harness({
        env,
        deps: {
          productionCommits: async () => {
            read = true;
            return new Map();
          },
        },
      });
      expect({ env, code: await run(["check-notice"], h.deps) }).toEqual({ env, code: 2 });
      expect(read).toBe(false);
    }
  });

  test("N2: check-notice reads the registry at the commit production osn-api runs, and shows the notice in full", async () => {
    const h = harness({ env: inputs, show: at(REGISTRY) });
    expect(await run(["check-notice"], h.deps)).toBe(0);
    expect(h.shown).toEqual([{ commit: OSN_COMMIT, path: CHANGE_NOTICES_FILE }]);
    const text = h.text();
    for (const part of [
      NOTICE_ID,
      "privacy notice",
      "/privacy",
      "2027-01-01",
      REGISTRY[NOTICE_ID].changes[0]!,
      DIGEST,
      "250",
    ]) {
      expect(text).toContain(part);
    }
    expect(h.files.get("/github/output")).toBe(
      `osn_commit=${OSN_COMMIT}\nnotice_digest=${DIGEST}\n`,
    );
    expect(text).not.toContain("::warning::");
  });

  test("N3: check-notice refuses a notice production osn-api does not hold, or a registry it cannot read", async () => {
    for (const show of [at({}), at("not an object"), () => undefined, () => "{"]) {
      const h = harness({ env: inputs, show });
      expect(await run(["check-notice"], h.deps)).toBe(1);
      expect(h.files.get("/github/output")).toBeUndefined();
    }
  });

  test("N4: check-notice warns when the notice takes effect in under 30 days, and refuses one already in effect", async () => {
    const soon = { [NOTICE_ID]: { ...REGISTRY[NOTICE_ID], takesEffect: "2026-12-01" } };
    const warned = harness({ env: inputs, show: at(soon) });
    expect(await run(["check-notice"], warned.deps)).toBe(0);
    expect(warned.text()).toContain("::warning::");
    const past = { [NOTICE_ID]: { ...REGISTRY[NOTICE_ID], takesEffect: "2026-11-01" } };
    const refused = harness({ env: inputs, show: at(past) });
    expect(await run(["check-notice"], refused.deps)).toBe(1);
    expect(refused.files.get("/github/output")).toBeUndefined();
  });

  test("N5: send refuses before any request when production moved off the commit or the words the approver saw", async () => {
    for (const env of [
      { ...sendEnv, EXPECTED_OSN_COMMIT: "c".repeat(40) },
      { ...sendEnv, EXPECTED_NOTICE_DIGEST: "0".repeat(64) },
    ]) {
      const h = harness({ env, show: at(REGISTRY) });
      expect(await run(["send-change-notice"], h.deps)).toBe(1);
      expect(h.sent).toEqual([]);
    }
  });

  test("N6: a dry run is one POST with the bearer, the CI user agent, no redirect and the digest, and prints counts", async () => {
    const h = harness({
      env: { ...sendEnv, DRY_RUN: "true" },
      show: at(REGISTRY),
      routes: {
        [SEND]: [
          json(200, {
            ok: true,
            dryRun: true,
            finished: false,
            toSend: 1234,
            skipped: 2,
            sentSoFar: 0,
            failedSoFar: 0,
            unconfirmed: 0,
          }),
        ],
      },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(0);
    expect(h.sent).toHaveLength(1);
    const [call] = h.sent;
    expect(call?.headers.get("authorization")).toBe(`Bearer ${NOTICE_BEARER}`);
    expect(call?.headers.get("user-agent")).toBe(CI_USER_AGENT);
    expect(call?.redirect).toBe("manual");
    expect(bodies(h)).toEqual([{ dryRun: true, expect: DIGEST }]);
    expect(h.text()).toContain("1234");
    clean(h);
  });

  test("N7: a live run sends batch after batch, a second apart, until finished", async () => {
    const waits: number[] = [];
    const h = harness({
      env: sendEnv,
      show: at(REGISTRY),
      deps: { sleep: async (ms) => void waits.push(ms) },
      routes: { [SEND]: [sent(100, 100), sent(50, 150), finished(150)] },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(0);
    expect(bodies(h)).toEqual([
      { dryRun: false, expect: DIGEST, limit: 100 },
      { dryRun: false, expect: DIGEST, limit: 100 },
      { dryRun: false, expect: DIGEST, limit: 100 },
    ]);
    expect(waits.filter((ms) => ms >= 1_000)).toHaveLength(2);
    expect(h.text()).toContain("150");
    clean(h);
  });

  test("N8: max_sends caps every call, and the run stops cleanly when it is reached", async () => {
    const h = harness({
      env: { ...sendEnv, MAX_SENDS: "130" },
      show: at(REGISTRY),
      routes: { [SEND]: [sent(100, 100), sent(30, 130)] },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(0);
    expect(bodies(h).map((b) => b.limit)).toEqual([100, 30]);
    expect(h.text()).toContain("max_sends");
  });

  test("N9: resend_unconfirmed goes on the first call only, and a later unconfirmed batch stops the run", async () => {
    const h = harness({
      env: { ...sendEnv, RESEND_UNCONFIRMED: "true" },
      show: at(REGISTRY),
      routes: {
        [SEND]: [sent(100, 100), json(409, { error: "unconfirmed_batch", unconfirmed: 100 })],
      },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(1);
    expect(bodies(h).map((b) => b.resendUnconfirmed)).toEqual([true, undefined]);
    expect(h.text()).toContain("resend_unconfirmed");
    expect(h.text()).toContain("100");
  });

  test("N9b: resend_unconfirmed is not sent again on the retry of a first call whose answer was lost", async () => {
    const h = harness({
      env: { ...sendEnv, RESEND_UNCONFIRMED: "true" },
      show: at(REGISTRY),
      routes: { [SEND]: [json(503, { error: "unknown_outcome" }), sent(1, 1), finished(1)] },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(0);
    expect(bodies(h).map((b) => b.resendUnconfirmed)).toEqual([true, undefined, undefined]);
  });

  test("N10: a 429 waits 30, 60 and 120 seconds, then stops with the resume hint", async () => {
    const waits: number[] = [];
    const limited = () => json(429, { error: "rate_limited" });
    const h = harness({
      env: sendEnv,
      show: at(REGISTRY),
      deps: { sleep: async (ms) => void waits.push(ms) },
      routes: { [SEND]: [limited(), limited(), limited(), limited()] },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(1);
    expect(waits).toEqual([30_000, 60_000, 120_000]);
    expect(h.sent).toHaveLength(4);
    expect(h.text()).toContain("dispatch again");
  });

  test("N11: an unknown outcome or a busy answer is retried, then stops", async () => {
    const waits: number[] = [];
    const h = harness({
      env: sendEnv,
      show: at(REGISTRY),
      deps: { sleep: async (ms) => void waits.push(ms) },
      routes: {
        [SEND]: [
          json(503, { error: "unknown_outcome" }),
          json(409, { error: "busy" }),
          new TypeError("socket hang up"),
          json(503, { error: "unknown_outcome" }),
        ],
      },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(1);
    expect(waits).toEqual([5_000, 10_000, 20_000]);
    clean(h);
  });

  test("N12: an unconfirmed batch on the first call stops at once with its count and the input that resends it", async () => {
    const h = harness({
      env: sendEnv,
      show: at(REGISTRY),
      routes: { [SEND]: [json(409, { error: "unconfirmed_batch", unconfirmed: 37 })] },
    });
    expect(await run(["send-change-notice"], h.deps)).toBe(1);
    expect(h.sent).toHaveLength(1);
    expect(h.text()).toContain("37");
    expect(h.text()).toContain("resend_unconfirmed");
  });

  test("N13: an answer it does not read stops the run and prints nothing from it", async () => {
    for (const answer of [
      json(200, { ok: true, finished: false, sent: 1.5, failed: 0, sentSoFar: 1, failedSoFar: 0 }),
      json(200, { ok: true, finished: false, sent: -1, failed: 0, sentSoFar: 1, failedSoFar: 0 }),
      json(200, { ok: true, finished: false, sent: 1, failed: 0, sentSoFar: 1, note: CANARY }),
      json(200, { ok: false }),
      json(409, { error: CANARY }),
      new Response(CANARY, { status: 200 }),
    ]) {
      const h = harness({ env: sendEnv, show: at(REGISTRY), routes: { [SEND]: [answer] } });
      expect(await run(["send-change-notice"], h.deps)).toBe(1);
      clean(h);
    }
  });

  test("N15: a commit lookup that fails, names no osn-api commit or a malformed one refuses before any request", async () => {
    for (const productionCommits of [
      async () => {
        throw new TypeError(`${CANARY} lookup`);
      },
      async () => new Map([["cire_api", CIRE_COMMIT]]),
      async () => new Map([["osn_api", "not-a-sha"]]),
    ]) {
      for (const action of ["check-notice", "send-change-notice"]) {
        const h = harness({ env: sendEnv, show: at(REGISTRY), deps: { productionCommits } });
        expect(await run([action], h.deps)).toBe(1);
        expect(h.sent).toEqual([]);
        expect(h.files.get("/github/output")).toBeUndefined();
        clean(h);
      }
    }
  });

  test("N16: a malformed expected commit or digest is a usage error before any read", async () => {
    for (const env of [
      { ...sendEnv, EXPECTED_OSN_COMMIT: "abc" },
      { ...sendEnv, EXPECTED_NOTICE_DIGEST: "ABC" },
      { ...sendEnv, EXPECTED_NOTICE_DIGEST: "" },
    ]) {
      let read = false;
      const h = harness({
        env,
        show: at(REGISTRY),
        deps: {
          productionCommits: async () => {
            read = true;
            return new Map();
          },
        },
      });
      expect(await run(["send-change-notice"], h.deps)).toBe(2);
      expect(read).toBe(false);
    }
  });

  test("N17: a dry run osn-api refuses or answers in another form stops with nothing printed from it", async () => {
    for (const answer of [
      json(401, { error: "Unauthorized" }),
      json(200, { ok: true, finished: false, sent: 0, failed: 0, sentSoFar: 0, failedSoFar: 0 }),
      json(200, { ok: true, dryRun: true, toSend: 1, note: CANARY }),
      new TypeError(`${CANARY} socket`),
    ]) {
      const h = harness({
        env: { ...sendEnv, DRY_RUN: "true" },
        show: at(REGISTRY),
        routes: { [SEND]: [answer] },
      });
      expect(await run(["send-change-notice"], h.deps)).toBe(1);
      expect(h.sent).toHaveLength(1);
      clean(h);
    }
  });

  test("N18: Resend refusing a batch, keyed batches missing, and a registry that does not parse each stop the run with a fixed hint", async () => {
    for (const [answer, hint] of [
      [json(502, { error: "refused" }), "Resend refused the batch"],
      [json(501, { error: "no_batch_transport" }), "keyed batches"],
      [json(500, { error: "bad_registry" }), "does not parse"],
    ] as const) {
      const h = harness({ env: sendEnv, show: at(REGISTRY), routes: { [SEND]: [answer] } });
      expect(await run(["send-change-notice"], h.deps)).toBe(1);
      expect(h.text()).toContain(hint);
      clean(h);
    }
  });

  test("N14: words that changed since the approval, a missing notice, or the route switched off stop the run with a fixed hint", async () => {
    for (const [answer, hint] of [
      [json(409, { error: "notice_changed" }), "words"],
      [json(404, { error: "unknown_notice" }), "release"],
      [json(501, { error: "Change notices are off on this instance" }), "OSN_CHANGE_NOTICE_SECRET"],
      [json(401, { error: "Unauthorized" }), "OSN_CHANGE_NOTICE_SECRET"],
      [json(409, { error: "pending_exceeds_limit", pending: 100 }), "max_sends"],
    ] as const) {
      const h = harness({ env: sendEnv, show: at(REGISTRY), routes: { [SEND]: [answer] } });
      expect(await run(["send-change-notice"], h.deps)).toBe(1);
      expect(h.text()).toContain(hint);
      clean(h);
    }
  });
});

describe("plan-display-names and normalise-display-names", () => {
  const NAMES_BEARER = "change-notice-secret-for-tests-0123456789abcdef";
  const CALL = `POST https://${PRODUCTION_HOSTS.osnApi}${DISPLAY_NAME_PATH}`;
  const RUN = "0d6e1f2a-3b4c-4d5e-8f60-718293a4b5c6";
  const OTHER_RUN = "1e7f2a3b-4c5d-4e6f-9071-8293a4b5c6d7";
  const applyEnv = { OSN_CHANGE_NOTICE_SECRET: NAMES_BEARER, DRY_RUN: "false" };
  const ZERO = {
    scanned: 0,
    kept: 0,
    trimmed: 0,
    blanked: 0,
    tooLong: 0,
    unassigned: 0,
    hidden: 0,
    marks: 0,
    invisible: 0,
    notText: 0,
    written: 0,
  };
  const answer = (
    counts: Partial<typeof ZERO>,
    options: { finished?: boolean; dryRun?: boolean; runId?: string } = {},
  ) =>
    json(200, {
      ok: true,
      dryRun: options.dryRun ?? false,
      runId: options.runId ?? RUN,
      finished: options.finished ?? false,
      ...ZERO,
      ...counts,
    });
  const bodies = (h: Harness) => h.sent.map((s) => JSON.parse(s.body ?? "{}"));
  const clean = (h: Harness) => {
    expectClean(h);
    expect(h.text()).not.toContain(NAMES_BEARER);
  };

  test("D1: plan-display-names refuses a DRY_RUN that is not true or false, and says what approving does", async () => {
    for (const DRY_RUN of [undefined, "", "yes", "TRUE"]) {
      const h = harness({ env: { DRY_RUN } });
      expect({ DRY_RUN, code: await run(["plan-display-names"], h.deps) }).toEqual({
        DRY_RUN,
        code: 2,
      });
      expect(h.text()).toContain("DRY_RUN");
    }
    const dry = harness({ env: { DRY_RUN: "true" } });
    expect(await run(["plan-display-names"], dry.deps)).toBe(0);
    expect(dry.text()).toContain("It changes nothing.");
    expect(dry.text()).not.toContain("Run it again");
    const apply = harness({ env: { DRY_RUN: "false" } });
    expect(await run(["plan-display-names"], apply.deps)).toBe(0);
    expect(apply.files.get("/github/summary")).toContain("stores none");
    expect(apply.files.get("/github/summary")).toContain(
      "Run it again after any restore of osn-db-prod.",
    );
    expect([...dry.sent, ...apply.sent]).toEqual([]);
  });

  test("D2: without the bearer, or with a DRY_RUN that is not true or false, it is a usage error before any request", async () => {
    for (const env of [
      { DRY_RUN: "false" },
      { ...applyEnv, OSN_CHANGE_NOTICE_SECRET: "" },
      { ...applyEnv, DRY_RUN: "" },
      { ...applyEnv, DRY_RUN: "1" },
    ]) {
      const h = harness({ env });
      expect(await run(["normalise-display-names"], h.deps)).toBe(2);
      expect(h.sent).toEqual([]);
      clean(h);
    }
  });

  test("D3: an applied run calls until finished, each call after the first carrying the run's id, with the bearer, the CI user agent and no redirect, and prints counts by reason", async () => {
    const h = harness({
      env: applyEnv,
      routes: {
        [CALL]: [
          answer({
            scanned: 200,
            kept: 180,
            trimmed: 6,
            blanked: 2,
            hidden: 5,
            marks: 7,
            written: 20,
          }),
          answer({
            scanned: 120,
            kept: 100,
            tooLong: 3,
            unassigned: 4,
            invisible: 9,
            notText: 4,
            written: 19,
          }),
          answer({ scanned: 0 }, { finished: true }),
        ],
      },
    });
    expect(await run(["normalise-display-names"], h.deps)).toBe(0);
    expect(bodies(h)).toEqual([
      { dryRun: false },
      { dryRun: false, runId: RUN },
      { dryRun: false, runId: RUN },
    ]);
    for (const call of h.sent) {
      expect(call.headers.get("authorization")).toBe(`Bearer ${NAMES_BEARER}`);
      expect(call.headers.get("user-agent")).toBe(CI_USER_AGENT);
      expect(call.headers.get("content-type")).toBe("application/json");
      expect(call.redirect).toBe("manual");
    }
    expect(h.out.slice(0, 3)).toEqual([
      "Call 1: 200 read, 6 trimmed, 2 blank, 12 refused, 20 written.",
      "Call 2: 120 read, 0 trimmed, 0 blank, 20 refused, 19 written.",
      "Call 3: 0 read, 0 trimmed, 0 blank, 0 refused, 0 written.",
    ]);
    const summary = h.files.get("/github/summary") ?? "";
    for (const line of [
      "Applied run of the display-name rule, finished.",
      "  profiles read: 320",
      "  kept as they are: 280",
      "  trimmed of spaces at either end: 6",
      "  only spaces, stored as none: 2",
      "  refused, too long, stored as none: 3",
      "  refused, a character Unicode has not assigned, stored as none: 4",
      "  refused, a hidden or control character, stored as none: 5",
      "  refused, too many marks on one letter, stored as none: 7",
      "  refused, nothing that shows, stored as none: 9",
      "  refused, not stored as text, stored as none: 4",
      "  written: 39",
    ]) {
      expect(summary).toContain(`${line}\n`);
    }
    expect(summary).toContain("Run it again after any restore of osn-db-prod.");
    expect(summary).not.toContain("lost");
    clean(h);
  });

  test("D4: a dry run sends dryRun true on every call, and says it changed nothing", async () => {
    const h = harness({
      env: { ...applyEnv, DRY_RUN: "true" },
      routes: {
        [CALL]: [
          answer({ scanned: 200, kept: 199, hidden: 1 }, { dryRun: true }),
          answer({ scanned: 3, kept: 3 }, { dryRun: true, finished: true }),
        ],
      },
    });
    expect(await run(["normalise-display-names"], h.deps)).toBe(0);
    expect(bodies(h)).toEqual([{ dryRun: true }, { dryRun: true, runId: RUN }]);
    const text = h.text();
    expect(text).toContain("Dry run of the display-name rule, finished: nothing was changed.");
    expect(text).toContain("Call 1: 200 read, 0 trimmed, 0 blank, 1 refused.");
    expect(text).not.toContain("written");
    expect(text).not.toContain("Run it again");
  });

  test("D5: an answer it does not read stops the run and prints nothing from it", async () => {
    for (const bad of [
      json(200, { ok: true, dryRun: false, runId: RUN, finished: true, ...ZERO, note: CANARY }),
      json(200, { ok: true, dryRun: false, runId: RUN, finished: true, ...ZERO, kept: 1.5 }),
      json(200, { ok: true, dryRun: false, runId: RUN, finished: true, ...ZERO, kept: -1 }),
      json(200, { ok: true, dryRun: false, runId: RUN, finished: "yes", ...ZERO }),
      json(200, { ok: true, dryRun: false, runId: CANARY, finished: true, ...ZERO }),
      json(200, { ok: true, dryRun: false, finished: true, ...ZERO }),
      json(200, {
        ok: true,
        dryRun: false,
        runId: RUN,
        finished: true,
        ...ZERO,
        written: undefined,
      }),
      json(200, { ok: true, dryRun: true, runId: RUN, finished: true, ...ZERO }),
      json(200, { ok: false }),
      new Response(CANARY, { status: 200 }),
    ]) {
      const h = harness({ env: applyEnv, routes: { [CALL]: [bad] } });
      expect(await run(["normalise-display-names"], h.deps)).toBe(1);
      expect(h.text()).toContain("a form this script does not read");
      expect(h.out).toHaveLength(1);
      clean(h);
    }
  });

  test("D6: a later call that answers for another run stops the run, with the totals so far", async () => {
    const h = harness({
      env: applyEnv,
      routes: {
        [CALL]: [
          answer({ scanned: 200, kept: 199, hidden: 1, written: 1 }),
          answer({ scanned: 1, kept: 1 }, { runId: OTHER_RUN, finished: true }),
        ],
      },
    });
    expect(await run(["normalise-display-names"], h.deps)).toBe(1);
    const text = h.text();
    expect(text).toContain("a form this script does not read");
    expect(text).toContain("not finished");
    expect(text).toContain("  written: 1\n");
    expect(text).not.toContain(OTHER_RUN);
    clean(h);
  });

  test("D7: no_run, 404, 501, 401, a redirect, a 422 and Cloudflare's answer each stop the run with a fixed hint", async () => {
    for (const [refusal, hint] of [
      [json(409, { error: "no_run" }), "another dispatch started a run"],
      [json(404, { error: "NOT_FOUND" }), "Release osn-api first"],
      [json(501, { error: "Display-name runs are off on this instance" }), "Set it once"],
      [json(401, { error: "Unauthorized" }), "is not the value osn-api holds"],
      [
        new Response(null, { status: 302, headers: { location: `https://${CANARY}.test/` } }),
        "never follows",
      ],
      [json(422, { error: CANARY }), "answered 422. Nothing from the answer is printed."],
      [json(409, { error: CANARY }), "answered 409. Nothing from the answer is printed."],
      [
        new Response(CANARY, { status: 403, headers: { "cf-mitigated": "challenge" } }),
        "cf-mitigated: challenge",
      ],
    ] as const) {
      const h = harness({ env: applyEnv, routes: { [CALL]: [refusal] } });
      expect(await run(["normalise-display-names"], h.deps)).toBe(1);
      expect(h.sent).toHaveLength(1);
      expect(h.text()).toContain(hint);
      clean(h);
    }
  });

  test("D8: a lost answer, a 5xx, internal and busy are tried again after 5, 10 and 20 seconds, then the run stops", async () => {
    const waits: number[] = [];
    const h = harness({
      env: applyEnv,
      deps: { sleep: async (ms) => void waits.push(ms) },
      routes: {
        [CALL]: [
          new TypeError(`${CANARY} socket hang up`),
          json(503, { error: CANARY }),
          json(409, { error: "busy" }),
          json(500, { error: "internal" }),
        ],
      },
    });
    expect(await run(["normalise-display-names"], h.deps)).toBe(1);
    expect(waits).toEqual([5_000, 10_000, 20_000]);
    expect(h.sent).toHaveLength(4);
    const text = h.text();
    expect(text).toContain("did not answer with counts 4 times in a row (internal)");
    expect(text).toContain("calls whose answer was lost: 3.");
    expect(text).toContain("Dispatch again");
    clean(h);
  });

  test("D9: after a lost answer the run goes on from where osn-api's cursor stands, and the totals count what was lost", async () => {
    const waits: number[] = [];
    const h = harness({
      env: applyEnv,
      deps: { sleep: async (ms) => void waits.push(ms) },
      routes: {
        [CALL]: [
          new TypeError("first call lost"),
          answer({ scanned: 200, kept: 200 }),
          new TypeError("later call lost"),
          json(409, { error: "busy" }),
          answer({ scanned: 2, kept: 2 }, { finished: true }),
        ],
      },
    });
    expect(await run(["normalise-display-names"], h.deps)).toBe(0);
    expect(bodies(h)).toEqual([
      { dryRun: false },
      { dryRun: false },
      { dryRun: false, runId: RUN },
      { dryRun: false, runId: RUN },
      { dryRun: false, runId: RUN },
    ]);
    expect(waits).toEqual([5_000, 5_000, 10_000]);
    expect(h.text()).toContain("calls whose answer was lost: 2.");
    expect(h.text()).toContain(", finished.");
  });

  test("D11: a run that never finishes stops after 100,000 calls", async () => {
    const endless = { shift: () => answer({ scanned: 1, kept: 1 }) } as unknown as Answer[];
    const h = harness({ env: applyEnv, routes: { [CALL]: endless } });
    expect(await run(["normalise-display-names"], h.deps)).toBe(1);
    expect(h.sent).toHaveLength(100_000);
    expect(h.text()).toContain("made 100000 calls without finishing");
    expect(h.text()).toContain("  profiles read: 100000\n");
  });

  test("D10: the path and the counts are the ones osn-api's route declares and answers", () => {
    const route = readRepo("osn/api/src/routes/display-name-sweep.ts");
    const prefix = /prefix: "([^"]+)"/.exec(route)?.[1];
    const path = /\.post\(\s*"([^"]+)"/.exec(route)?.[1];
    expect(`${prefix}${path}`).toBe(DISPLAY_NAME_PATH);
    const service = readRepo("osn/api/src/services/display-name-sweep.ts");
    const block = /export interface DisplayNameSweepCounts \{([^}]*)\}/.exec(service)?.[1] ?? "";
    const fields = [...block.matchAll(/readonly (\w+): number;/g)].map((m) => m[1]);
    expect(fields).toEqual(DISPLAY_NAME_COUNTS.map(([key]) => key));
  });
});

describe("check-replay and replay-deletions", () => {
  const OSN_SECRET = "osn-replay-secret-for-tests-0123456789abcdef";
  const ZAP_SECRET = "zap-replay-secret-for-tests-0123456789abcdef";
  const CIRE_SECRET = "cire-replay-secret-for-tests-0123456789abcdef";
  const OSN_URL = `POST https://${PRODUCTION_HOSTS.osnApi}${REPLAY.path}`;
  const ZAP_URL = `POST https://${PRODUCTION_HOSTS.zapApi}${REPLAY.path}`;
  const CIRE_URL = `POST https://${PRODUCTION_HOSTS.cireApi}${REPLAY.path}`;
  const WEDDING = "wed_CANARYwedding0123456789";
  const SINCE = "2026-11-18T06:00:00Z";
  const RESTORED = "2026-11-18T07:00:00Z";
  const HOLD = "c".repeat(32);
  const CIRE_SECRET_OFF =
    "Delete CIRE_DELETION_REPLAY_SECRET from cire-api and from the production Environment now";
  const inputs = (extra: Record<string, string | undefined> = {}) => ({
    PRODUCT: "osn",
    RESTORE_POINT: SINCE,
    RESTORED_AT: RESTORED,
    DRY_RUN: "false",
    OSN_DELETION_REPLAY_SECRET: OSN_SECRET,
    ZAP_DELETION_REPLAY_SECRET: ZAP_SECRET,
    CIRE_DELETION_REPLAY_SECRET: CIRE_SECRET,
    ...extra,
  });
  const expectNoId = (h: Harness) => {
    expect(h.text()).not.toContain(WEDDING);
    expect(h.text()).not.toContain(CIRE_SECRET);
    expectClean(h);
  };
  const cell = (applied: number, unchanged = 0) => ({
    applied,
    unchanged,
    refused: 0,
    needs_operator: 0,
  });
  const osnCounts = (applied: number) => ({
    account_deletion_requested: cell(applied),
    account_deletion_withdrawn: cell(0, 1),
    profile_deleted: cell(0),
  });
  const cireCounts = (deleted: number) => ({
    organiser_data_removed: cell(0),
    cire_data_erased: cell(0),
    account_erased: cell(1),
    guest_links_removed: cell(0, 1),
    wedding_deleted: cell(deleted),
    wedding_restored: cell(0),
    guest_email_removed: cell(0),
    guest_unsubscribed: cell(0),
    rsvp_digest_stopped: cell(1),
    guest_unlinked: cell(2, 1),
    household_code_replaced: cell(0),
    household_codes_reminted: cell(0),
    vendor_listing_deleted: cell(1, 2),
  });
  const answer = (extra: Record<string, unknown>) =>
    json(200, {
      ok: true,
      dryRun: false,
      done: true,
      cursor: null,
      records: 4,
      unreadable: 1,
      counts: osnCounts(1),
      holdsPlaced: null,
      held: null,
      operatorList: 2,
      holdsList: null,
      sweepsStopped: true,
      note: CANARY,
      ...extra,
    });
  const CURSOR = `${"1".repeat(13)}-profile_deleted-${"a".repeat(32)}`;

  test("RP1: the check says what the run does and by when it must start, and refuses inputs out of bounds", async () => {
    const h = harness({ env: inputs({ DRY_RUN: "true" }) });
    expect(await run(["check-replay"], h.deps)).toBe(0);
    expect(h.text()).toContain(
      "from 2026-11-18T06:00:00Z (the restore point) to 2026-11-18T07:00:00Z",
    );
    expect(h.text()).toContain(
      `Start it before ${new Date(Date.parse(SINCE) + REPLAY.maxAgeMs).toISOString().replace(".000Z", "Z")}`,
    );
    expect(h.sent).toEqual([]);
    for (const env of [
      inputs({ PRODUCT: "pulse" }),
      inputs({ RESTORE_POINT: "2026-10-01T00:00:00Z" }),
      inputs({ RESTORED_AT: SINCE }),
      inputs({ RESTORED_AT: "2027-01-01T00:00:00Z" }),
      inputs({ LOST_WITHDRAWALS_BEFORE: "2026-11-18T05:58:00Z" }),
      inputs({ PRODUCT: "zap", LOST_WITHDRAWALS_BEFORE: "2026-11-18T06:30:00Z" }),
      inputs({ PRODUCT: "cire", LOST_WITHDRAWALS_BEFORE: "2026-11-18T06:30:00Z" }),
      inputs({ PRODUCT: "cire", RELEASE_HOLDS: "not-a-key" }),
      inputs({ RELEASE_HOLDS: "not-a-key" }),
      inputs({ RELEASE_HOLDS: `${HOLD} ${HOLD}` }),
      inputs({ PRODUCT: "zap", RELEASE_HOLDS: HOLD }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["check-replay"], harness({ env }).deps)).toBe(2);
    }
  });

  test("RP2: a run calls osn-api until done, carrying the cursor and one run id, and prints counts and the read commands, never a body or a cursor", async () => {
    const h = harness({
      env: inputs({ LOST_WITHDRAWALS_BEFORE: "2026-11-18T06:30:00Z" }),
      routes: {
        [OSN_URL]: [
          answer({ done: false, cursor: CURSOR, holdsPlaced: 3, held: 3, holdsList: true }),
          answer({ counts: osnCounts(2), held: 2, holdsList: true }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.sent).toHaveLength(2);
    const bodies = h.sent.map((s) => JSON.parse(s.body ?? "{}") as Record<string, unknown>);
    expect(bodies[0]).toEqual({
      since: Date.parse(SINCE),
      restoredAt: Date.parse(RESTORED),
      run: NOW * 1_000,
      dryRun: false,
      holdRequestsBefore: Date.parse("2026-11-18T06:30:00Z"),
    });
    expect(bodies[1]).toEqual({ ...bodies[0], cursor: CURSOR });
    for (const sent of h.sent) {
      expect(sent.headers.get("authorization")).toBe(`Bearer ${OSN_SECRET}`);
      expect(sent.redirect).toBe("manual");
    }
    const text = h.text();
    expect(text).toContain("account_deletion_requested: applied 3, unchanged 0");
    expect(text).toContain("Holds placed: 3. Jobs held now: 2.");
    expect(text).toContain(
      `bunx wrangler r2 object get osn-deletion-records/operator/${String(Date.parse(SINCE)).padStart(13, "0")}-${String(NOW * 1_000).padStart(13, "0")}.json --remote --pipe`,
    );
    expect(text).toContain("osn-deletion-records/operator/holds.json");
    expect(text).not.toContain(CURSOR);
    expect(text).not.toContain(OSN_SECRET);
    expectClean(h);
  });

  test("RP3: a zap run sends only zap's secret to zap-api, and a dry run says so", async () => {
    const h = harness({
      env: inputs({ PRODUCT: "zap", DRY_RUN: "true", OSN_DELETION_REPLAY_SECRET: undefined }),
      routes: {
        [ZAP_URL]: [
          answer({
            dryRun: true,
            counts: { account_erased: cell(2, 1) },
            operatorList: null,
            sweepsStopped: undefined,
          }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.sent[0]?.headers.get("authorization")).toBe(`Bearer ${ZAP_SECRET}`);
    expect(h.text()).toContain("Dry run: nothing was written.");
    expect(h.text()).toContain("account_erased: applied 2, unchanged 1");
    expect(h.text()).not.toContain("Holds");
    expectClean(h);
  });

  test("RP4: each refusal prints its status and a fixed hint, and nothing of the body", async () => {
    for (const [response, hint] of [
      [json(501, { error: "The deletion replay is off on this instance", note: CANARY }), "501"],
      [json(401, { error: "Unauthorized", note: CANARY }), "401"],
      [json(404, { note: CANARY }), "predates the replay"],
      [json(409, { error: "sweeps_not_stopped", note: CANARY }), "sweep/stop"],
      [
        json(409, { error: "window_too_large", records: 701, note: CANARY }),
        "the window holds at least 701 records, more than one call reads",
      ],
      [
        json(409, { error: "window_too_large", note: CANARY }),
        "the window holds more records than one call reads",
      ],
      [json(500, { error: "internal", note: CANARY }), "before the hold's migration"],
      [json(501, { error: "no_bucket", note: CANARY }), "no deletion-record bucket"],
      [json(503, { error: "bucket_unavailable", note: CANARY }), "Dispatch again"],
      [answer({ done: false, cursor: null }), "does not read"],
      [
        new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }),
        "redirect",
      ],
    ] as const) {
      const h = harness({ env: inputs(), routes: { [OSN_URL]: [response] } });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["replay-deletions"], h.deps)).toBe(1);
      expect(h.text()).toContain(hint);
      expectClean(h);
    }
  });

  test("RP5: a lost answer is tried again with the same body, and the counts say a step may be counted unchanged", async () => {
    const h = harness({
      env: inputs(),
      routes: { [OSN_URL]: [new TypeError("lost"), answer({})] },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.sent.map((s) => s.body)).toEqual([h.sent[0]?.body, h.sent[0]?.body]);
    expect(h.text()).toContain("A lost answer was retried");
    const gone = harness({
      env: inputs(),
      routes: { [OSN_URL]: [new TypeError("lost"), new TypeError("lost"), new TypeError("lost")] },
    });
    expect(await run(["replay-deletions"], gone.deps)).toBe(1);
  });

  test("RP6: a window that changed under the run begins it once more, under a new run id", async () => {
    const h = harness({
      env: inputs(),
      routes: {
        [OSN_URL]: [
          answer({ done: false, cursor: CURSOR }),
          json(409, { error: "window_changed" }),
          answer({}),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    const runs = h.sent.map((s) => (JSON.parse(s.body ?? "{}") as { run: number }).run);
    expect(runs[2]).not.toBe(runs[0]);
    expect(JSON.parse(h.sent[2]?.body ?? "{}")).not.toHaveProperty("cursor");
    const twice = harness({
      env: inputs(),
      routes: {
        [OSN_URL]: [json(409, { error: "window_changed" }), json(409, { error: "window_changed" })],
      },
    });
    expect(await run(["replay-deletions"], twice.deps)).toBe(1);
  });

  test("RP7: a release names its keys to osn-api alone, and prints counts and the holds list's command", async () => {
    const h = harness({
      env: inputs({ RELEASE_HOLDS: `${HOLD}, ${"d".repeat(32)}` }),
      routes: {
        [OSN_URL]: [
          json(200, { ok: true, dryRun: false, released: 1, notHeld: 1, held: 4, holdsList: true }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(JSON.parse(h.sent[0]?.body ?? "{}")).toEqual({
      release: [HOLD, "d".repeat(32)],
      dryRun: false,
    });
    expect(h.text()).toContain("Released 1 hold; 1 key names no held job.");
    expect(h.text()).toContain("Jobs still held: 4.");
    expectClean(h);
  });

  test("RP9: more keys than one release call takes go out in calls of 200, and the counts are summed", async () => {
    const keys = Array.from({ length: 201 }, (_, i) => i.toString(16).padStart(32, "0"));
    const h = harness({
      env: inputs({ RELEASE_HOLDS: keys.join(" "), DRY_RUN: "true" }),
      routes: {
        [OSN_URL]: [
          json(200, {
            ok: true,
            dryRun: true,
            released: 199,
            notHeld: 1,
            held: null,
            holdsList: null,
          }),
          json(200, {
            ok: true,
            dryRun: true,
            released: 1,
            notHeld: 0,
            held: null,
            holdsList: null,
          }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(
      h.sent.map((s) => (JSON.parse(s.body ?? "{}") as { release: string[] }).release.length),
    ).toEqual([200, 1]);
    expect(h.text()).toContain("Dry run: would release 200 holds; 1 key names no held job.");
    expectClean(h);
  });

  test("RP10: a run whose operator list or holds list could not be written says to dispatch again", async () => {
    const h = harness({
      env: inputs(),
      routes: { [OSN_URL]: [answer({ operatorList: "not_written" })] },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.text()).toContain("The operator list could not be written: dispatch again");
    const release = harness({
      env: inputs({ RELEASE_HOLDS: HOLD }),
      routes: {
        [OSN_URL]: [
          json(200, {
            ok: true,
            dryRun: false,
            released: 1,
            notHeld: 0,
            held: 0,
            holdsList: false,
          }),
        ],
      },
    });
    expect(await run(["replay-deletions"], release.deps)).toBe(0);
    expect(release.text()).toContain("The holds list could not be written");
  });

  test("RP11: set-osn-api-secret.yml sets OSN_DELETION_REPLAY_SECRET on production alone, and hands it to the step only when chosen", () => {
    const source = readRepo(".github/workflows/set-osn-api-secret.yml");
    expect(source).toContain(
      "SUPPLIED_OSN_DELETION_REPLAY_SECRET: ${{ inputs.secret == 'OSN_DELETION_REPLAY_SECRET' && secrets.OSN_DELETION_REPLAY_SECRET || '' }}",
    );
    expect(source).toMatch(
      /OSN_DELETION_REPLAY_SECRET\)\n\s+tiers="production"; source="supplied"; rotate="allow"; +bytes=0; min_chars=32 ;;/,
    );
    const workflow = Bun.YAML.parse(source) as {
      on: { workflow_dispatch: { inputs: { secret: { options: string[] } } } };
    };
    expect(workflow.on.workflow_dispatch.inputs.secret.options).toContain(
      "OSN_DELETION_REPLAY_SECRET",
    );
  });

  test("RP12: a cire check says what the run holds, that it needs cire's stop, and that the per-run secret comes off after", async () => {
    const live = harness({ env: inputs({ PRODUCT: "cire" }) });
    expect(await run(["check-replay"], live.deps)).toBe(0);
    expect(live.text()).toContain("Replays production cire-api's deletion records from");
    expect(live.text()).toContain(
      "It first holds every soft-deleted wedding that still has an owner and whose restore window was open at the restore point; only a release frees one. It refuses unless cire-deletion-records holds sweep/stop.",
    );
    expect(live.text()).toContain(
      "CIRE_DELETION_REPLAY_SECRET must be on cire-api and in the production Environment for this run",
    );
    expect(live.text()).not.toContain("lost withdrawal");
    const dry = harness({ env: inputs({ PRODUCT: "cire", DRY_RUN: "true" }) });
    expect(await run(["check-replay"], dry.deps)).toBe(0);
    expect(dry.text()).toContain(
      "A live cire run first holds every soft-deleted wedding that still has an owner and whose restore window was open at the restore point.",
    );
    const release = harness({ env: inputs({ PRODUCT: "cire", RELEASE_HOLDS: HOLD }) });
    expect(await run(["check-replay"], release.deps)).toBe(0);
    expect(release.text()).toContain(
      "Releases 1 hold on production cire-api's restored weddings (the wedding purge then takes each wedding past its restore window).",
    );
    expect(release.text()).toContain("CIRE_DELETION_REPLAY_SECRET must be on cire-api");
    for (const h of [live, dry, release]) expect(h.sent).toEqual([]);
  });

  test("RP13: a cire run sends only cire's secret to cire-api, with no lost-withdrawal time, and prints counts of every cire kind and the read commands, never a wedding id", async () => {
    const h = harness({
      env: inputs({ PRODUCT: "cire" }),
      routes: {
        [CIRE_URL]: [
          answer({
            done: false,
            cursor: CURSOR,
            counts: { ...cireCounts(2), [WEDDING]: cell(1) },
            holdsPlaced: 2,
            held: 2,
            holdsList: true,
            subject: WEDDING,
          }),
          answer({ counts: cireCounts(1), held: 1, holdsList: true, weddings: [WEDDING] }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.sent).toHaveLength(2);
    const bodies = h.sent.map((s) => JSON.parse(s.body ?? "{}") as Record<string, unknown>);
    expect(bodies[0]).toEqual({
      since: Date.parse(SINCE),
      restoredAt: Date.parse(RESTORED),
      run: NOW * 1_000,
      dryRun: false,
    });
    expect(bodies[1]).toEqual({ ...bodies[0], cursor: CURSOR });
    for (const sent of h.sent) {
      expect(sent.headers.get("authorization")).toBe(`Bearer ${CIRE_SECRET}`);
      expect(sent.redirect).toBe("manual");
    }
    const text = h.text();
    for (const kind of REPLAY.products.cire.kinds) expect(text).toContain(`  ${kind}: applied`);
    expect(text).toContain("wedding_deleted: applied 3, unchanged 0");
    expect(text).toContain("guest_links_removed: applied 0, unchanged 2");
    expect(text).toContain("rsvp_digest_stopped: applied 2, unchanged 0");
    expect(text).toContain("guest_unlinked: applied 4, unchanged 2");
    expect(text).toContain("vendor_listing_deleted: applied 2, unchanged 4");
    expect(text).toContain("Holds placed: 2. Weddings held now: 1.");
    expect(text).toContain("Wedding purge, guest emails and RSVP digest stopped: yes.");
    expect(text).toContain(
      `bunx wrangler r2 object get cire-deletion-records/operator/${String(Date.parse(SINCE)).padStart(13, "0")}-${String(NOW * 1_000).padStart(13, "0")}.json --remote --pipe`,
    );
    expect(text).toContain("cire-deletion-records/operator/holds.json");
    expect(text).toContain(
      "Delete CIRE_DELETION_REPLAY_SECRET from cire-api and from the production Environment now",
    );
    expect(text).not.toContain(CURSOR);
    expect(text).not.toContain(OSN_SECRET);
    expectNoId(h);
  });

  test("RP14: a cire release names its keys to cire-api alone, and prints counts of weddings, never a wedding id", async () => {
    const h = harness({
      env: inputs({ PRODUCT: "cire", RELEASE_HOLDS: `${HOLD} ${"d".repeat(32)}` }),
      routes: {
        [CIRE_URL]: [
          json(200, {
            ok: true,
            dryRun: false,
            released: 1,
            notHeld: 1,
            held: 3,
            holdsList: true,
            subject: WEDDING,
            weddings: [WEDDING],
          }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.sent.map((s) => s.url)).toEqual([`https://${PRODUCTION_HOSTS.cireApi}${REPLAY.path}`]);
    expect(h.sent[0]?.headers.get("authorization")).toBe(`Bearer ${CIRE_SECRET}`);
    expect(JSON.parse(h.sent[0]?.body ?? "{}")).toEqual({
      release: [HOLD, "d".repeat(32)],
      dryRun: false,
    });
    expect(h.text()).toContain("Released 1 hold; 1 key names no held wedding.");
    expect(h.text()).toContain("Weddings still held: 3.");
    expect(h.text()).toContain(
      "bunx wrangler r2 object get cire-deletion-records/operator/holds.json --remote --pipe",
    );
    expect(h.text()).toContain("Delete CIRE_DELETION_REPLAY_SECRET from cire-api");
    expect(h.text()).not.toContain("job");
    expectNoId(h);
  });

  test("RP15: each cire refusal names cire's secret, bucket or limit, and nothing of the body", async () => {
    for (const [response, hint] of [
      [
        json(501, { error: "The deletion replay is off on this instance", note: CANARY }),
        "cire-api answered 501: it holds no CIRE_DELETION_REPLAY_SECRET of at least 32 characters",
      ],
      [
        json(401, { error: "Unauthorized", note: CANARY }),
        "the production Environment's CIRE_DELETION_REPLAY_SECRET is not the value cire-api holds",
      ],
      [
        new Response(JSON.stringify({ error: "Too many requests", note: CANARY }), {
          status: 429,
          headers: { "retry-after": "60" },
        }),
        "cire-api answered 429: it refused the bearer",
      ],
      [json(422, { error: "invalid_request", note: CANARY }), "cire-api answered 422"],
      [json(409, { error: "sweeps_not_stopped", note: CANARY }), "cire-deletion-records holds no"],
      [
        json(409, { error: "window_too_large", records: 701, note: CANARY }),
        "the deleted weddings that stood at the restore point are held",
      ],
    ] as const) {
      const h = harness({
        env: inputs({ PRODUCT: "cire" }),
        routes: { [CIRE_URL]: [response] },
      });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["replay-deletions"], h.deps)).toBe(1);
      expect(h.sent).toHaveLength(1);
      expect(h.text()).toContain(hint);
      expect(h.text()).toContain(CIRE_SECRET_OFF);
      expectNoId(h);
    }
  });

  test("RP16: a refused cire run or release still says to take the per-run secret off; an osn refusal does not", async () => {
    for (const [env, response] of [
      [inputs({ PRODUCT: "cire" }), json(401, { error: "Unauthorized", note: CANARY })],
      [inputs({ PRODUCT: "cire" }), json(409, { error: "sweeps_not_stopped", note: CANARY })],
      [inputs({ PRODUCT: "cire" }), json(422, { error: "invalid_request", note: CANARY })],
      [
        inputs({ PRODUCT: "cire", RELEASE_HOLDS: HOLD }),
        json(401, { error: "Unauthorized", note: CANARY }),
      ],
      [inputs({ PRODUCT: "cire" }), answer({ done: false, cursor: null })],
    ] as const) {
      const h = harness({ env, routes: { [CIRE_URL]: [response] } });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["replay-deletions"], h.deps)).toBe(1);
      expect(h.text()).toContain(CIRE_SECRET_OFF);
      expectNoId(h);
    }
    const lost = harness({
      env: inputs({ PRODUCT: "cire" }),
      routes: { [CIRE_URL]: [new TypeError("lost"), new TypeError("lost"), new TypeError("lost")] },
    });
    expect(await run(["replay-deletions"], lost.deps)).toBe(1);
    expect(lost.text()).toContain(CIRE_SECRET_OFF);
    const osn = harness({
      env: inputs(),
      routes: { [OSN_URL]: [json(401, { error: "Unauthorized", note: CANARY })] },
    });
    expect(await run(["replay-deletions"], osn.deps)).toBe(1);
    expect(osn.text()).not.toContain("Delete ");
  });

  test("RP17: a refusal a release fixes has a cire run take the per-run secret off first and put a fresh one after; an osn run only releases", async () => {
    const cireSteps =
      "Delete CIRE_DELETION_REPLAY_SECRET from cire-api and from the production Environment, release cire-api, then put a fresh one on both and dispatch again.";
    for (const [response, hint] of [
      [
        () => json(500, { error: "internal", note: CANARY }),
        "before the hold's migration answers so.",
      ],
      [() => json(404, { note: CANARY }), "predates the replay."],
    ] as const) {
      const cire = harness({
        env: inputs({ PRODUCT: "cire" }),
        routes: { [CIRE_URL]: [response()] },
      });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["replay-deletions"], cire.deps)).toBe(1);
      expect(cire.text()).toContain(`${hint} ${cireSteps}`);
      expect(cire.text()).not.toContain("Release cire-api first");
      expectNoId(cire);

      const osn = harness({ env: inputs(), routes: { [OSN_URL]: [response()] } });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await run(["replay-deletions"], osn.deps)).toBe(1);
      expect(osn.text()).toContain(`${hint} Release osn-api first, then dispatch again.`);
      expect(osn.text()).not.toContain("OSN_DELETION_REPLAY_SECRET");
      expectClean(osn);
    }
  });

  test("RP18: a cire run prints the sign-out's counts, summed over its calls and begun again with the run, never an id; an osn run prints none", async () => {
    const signedOut = (sessions: number, households: number, addresses: number) => ({
      sessionsEnded: sessions,
      householdSessionsEnded: households,
      accountEmailsCleared: addresses,
    });
    const h = harness({
      env: inputs({ PRODUCT: "cire" }),
      routes: {
        [CIRE_URL]: [
          answer({ done: false, cursor: CURSOR, counts: cireCounts(1), ...signedOut(9, 9, 9) }),
          json(409, { error: "window_changed" }),
          answer({
            done: false,
            cursor: CURSOR,
            counts: cireCounts(1),
            ...signedOut(4, 2, 0),
            subject: WEDDING,
          }),
          answer({ counts: cireCounts(1), ...signedOut(1, 1, 3), sessions: [WEDDING] }),
        ],
      },
    });
    expect(await run(["replay-deletions"], h.deps)).toBe(0);
    expect(h.text()).toContain(
      "Signed out: organiser sessions ended 5, household sessions ended 3; account addresses cleared 3.",
    );
    expectNoId(h);

    const dry = harness({
      env: inputs({ PRODUCT: "cire", DRY_RUN: "true" }),
      routes: {
        [CIRE_URL]: [answer({ dryRun: true, counts: cireCounts(1), ...signedOut(4, 2, 6) })],
      },
    });
    expect(await run(["replay-deletions"], dry.deps)).toBe(0);
    expect(dry.text()).toContain(
      "A live run would sign out: organiser sessions 4, household sessions 2; account addresses 6.",
    );
    expectNoId(dry);

    const osn = harness({
      env: inputs(),
      routes: { [OSN_URL]: [answer(signedOut(4, 2, 6))] },
    });
    expect(await run(["replay-deletions"], osn.deps)).toBe(0);
    expect(osn.text()).not.toContain("sign");
    expect(osn.text()).not.toContain("Sign");
  });

  test("RP8: the script's literals agree with the routes and services it calls", () => {
    const shared = readRepo("shared/db-utils/src/deletion-replay.ts");
    expect(shared).toContain("export const REPLAY_LOOKBACK_MS = 60_000;");
    expect(shared).toContain(
      "export const REPLAY_MAX_AGE_MS = 31 * 86_400_000 - REPLAY_LOOKBACK_MS - 120 * 60_000;",
    );
    expect(REPLAY.maxAgeMs).toBe(31 * 86_400_000 - 60_000 - 120 * 60_000);
    expect(readRepo(".github/workflows/production-operator.yml")).toMatch(
      /\n {2}replay-deletions:\n(?: {4}.*\n)*? {4}timeout-minutes: 120\n/,
    );
    expect(shared).toContain(
      `export const REPLAY_OUTCOMES = ${JSON.stringify(REPLAY.outcomes).replaceAll(",", ", ")} as const;`,
    );
    expect(shared).toContain(
      `export const REPLAY_CURSOR_PATTERN = ${JSON.stringify(REPLAY.cursorPattern)};`,
    );
    const kindsIn = (source: string, name: string) =>
      [
        ...(new RegExp(`${name} = \\[([^\\]]*)\\]`).exec(source)?.[1] ?? "").matchAll(
          /"([a-z_]+)"/g,
        ),
      ].map((m) => m[1]);
    const osnService = readRepo("osn/api/src/services/deletion-replay.ts");
    expect(kindsIn(osnService, "OSN_REPLAY_KINDS")).toEqual([...REPLAY.products.osn.kinds]);
    expect(osnService).toContain(`export const REPLAY_RELEASE_MAX = ${REPLAY.releaseMax};`);
    expect(kindsIn(readRepo("zap/api/src/services/deletionReplay.ts"), "ZAP_REPLAY_KINDS")).toEqual(
      [...REPLAY.products.zap.kinds],
    );
    const cireService = readRepo("cire/api/src/services/deletion-replay.ts");
    expect(kindsIn(cireService, "CIRE_REPLAY_KINDS")).toEqual([...REPLAY.products.cire.kinds]);
    expect(cireService).toContain(`export const CIRE_REPLAY_RELEASE_MAX = ${REPLAY.releaseMax};`);
    expect(readRepo("cire/api/wrangler.toml")).toMatch(
      new RegExp(
        `binding = "DELETION_RECORDS"\\nbucket_name = "${REPLAY.products.cire.bucket}"\\n`,
      ),
    );
    expect(readRepo("cire/api/src/worker-app.ts")).toContain(
      `${REPLAY.products.cire.secret}?: string;`,
    );
    expect(readRepo("shared/infra/src/secrets/inventory.ts")).toContain(
      `"${REPLAY.products.cire.secret}"`,
    );
    for (const [route, product] of [
      ["osn/api/src/routes/deletion-replay.ts", "osn"],
      ["zap/api/src/routes/deletionReplay.ts", "zap"],
      ["cire/api/src/routes/internal-deletion-replay.ts", "cire"],
    ] as const) {
      const source = readRepo(route);
      const prefix = /prefix: "([^"]+)"|const PREFIX = "([^"]+)"/.exec(source);
      expect(`${prefix?.[1] ?? prefix?.[2]}${/\.post\(\s*"([^"]+)"/.exec(source)?.[1]}`).toBe(
        REPLAY.path,
      );
      const tokens = [
        ...source.matchAll(/error: "([a-z_]+)"/g),
        ...source.matchAll(/badRequest\(set, "([a-z_]+)"\)/g),
      ].map((m) => m[1] ?? "");
      for (const token of tokens)
        expect({ route, token, known: REPLAY_ERRORS.has(token) }).toEqual({
          route,
          token,
          known: true,
        });
      if (product !== "cire") {
        expect(readRepo(product === "osn" ? "osn/api/src/build-deps.ts" : route)).toContain(
          REPLAY.products[product].secret,
        );
      }
    }
    for (const product of ["osn", "zap", "cire"] as const) {
      expect(readRepo("wiki/compliance/backup-dr.md")).toContain(
        `| \`${REPLAY.products[product].bucket}\` | ${product}-api |`,
      );
    }
  });
});

describe("the command line", () => {
  async function cli(args: string[]) {
    const proc = Bun.spawn(["bun", "--no-install", "scripts/production-operator.ts", ...args], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { output: stdout + stderr, exitCode };
  }

  test("X1: each action, run as the workflow runs it with no variables, exits 2 naming what is missing", async () => {
    for (const [action, missing] of [
      ["check-window", "WINDOW_START"],
      ["plan-register", "GITHUB_TOKEN"],
      ["register-cire-arc", "INTERNAL_SERVICE_SECRET"],
      ["count-deletion-fanouts", "WINDOW_START"],
      ["check-notice", "NOTICE_ID"],
      ["send-change-notice", "OSN_CHANGE_NOTICE_SECRET"],
      ["plan-display-names", "DRY_RUN"],
      ["normalise-display-names", "OSN_CHANGE_NOTICE_SECRET"],
      ["set-cire-manage-data-link", "CLOUDFLARE_ACCOUNT_ID"],
      ["check-replay", "PRODUCT"],
      ["replay-deletions", "PRODUCT"],
    ] as const) {
      const result = await cli([action]);
      expect({ action, exitCode: result.exitCode }).toEqual({ action, exitCode: 2 });
      expect(result.output).toContain(missing);
    }
  });

  test("X3: the manage-data link's check, run as the workflow runs it, loads with no install and prints the address", async () => {
    const result = await cli(["plan-cire-manage-data-link"]);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Address: https://host.cireweddings.com/#/remove-data\n");
  });

  test("X2: an unknown action, none, or a known one with anything after it exits 2", async () => {
    expect((await cli(["set-secret"])).exitCode).toBe(2);
    expect((await cli(["constructor"])).exitCode).toBe(2);
    expect((await cli([])).exitCode).toBe(2);
    const h = harness({
      env: { WINDOW_START: "2026-11-16T02:17:49Z", WINDOW_END: "2026-11-17T00:59:22Z" },
    });
    expect(await run(["check-window", "--force"], h.deps)).toBe(2);
    expect(h.out).toEqual([
      "::error::production-operator: usage: production-operator.ts <check-window|plan-register|register-cire-arc|count-deletion-fanouts|check-notice|send-change-notice|plan-display-names|normalise-display-names|plan-cire-manage-data-link|set-cire-manage-data-link|check-replay|replay-deletions>",
    ]);
  });
});

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly name?: string;
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly environment?: unknown;
  readonly concurrency?: unknown;
  readonly permissions?: unknown;
  readonly env?: unknown;
  readonly steps?: readonly Step[];
}

interface Workflow {
  readonly on: Readonly<Record<string, unknown>>;
  readonly env?: unknown;
  readonly permissions?: unknown;
  readonly jobs: Readonly<Record<string, Job>>;
}

describe("the workflow", () => {
  const workflow = Bun.YAML.parse(
    readRepo(".github/workflows/production-operator.yml"),
  ) as Workflow;
  const dispatch = workflow.on.workflow_dispatch as {
    inputs: Record<
      string,
      { type?: string; options?: string[]; default?: unknown; required?: boolean }
    >;
  };
  const ACTIONS = [
    "count-deletion-fanouts",
    "normalise-display-names",
    "register-cire-arc",
    "send-change-notice",
    "set-cire-manage-data-link",
    "replay-deletions",
  ];
  const secretsRead = (fragment: unknown): string[] =>
    [
      ...new Set(
        [...JSON.stringify(fragment ?? {}).matchAll(/\bsecrets\.([A-Za-z0-9_]+)/g)].map(
          (m) => m[1] ?? "",
        ),
      ),
    ].toSorted();
  const steps = (job: string): readonly Step[] => workflow.jobs[job]?.steps ?? [];

  test("F1: it runs only when dispatched", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
  });

  test("F2: the check job holds no secret and no Environment, and refuses any ref but main", () => {
    const check = workflow.jobs.check;
    expect(check?.environment).toBeUndefined();
    expect(secretsRead(check)).toEqual([]);
    const refuse = steps("check")[0];
    expect(refuse?.if).toBe("github.ref != 'refs/heads/main'");
    expect(refuse?.run).toContain("exit 1");
  });

  test("F3: each action is one job, under the production Environment, after the check, that runs only for its own action; the input has no default", () => {
    expect(dispatch.inputs.action?.options).toEqual(ACTIONS);
    expect(dispatch.inputs.action?.default).toBeUndefined();
    expect(dispatch.inputs.action?.required).toBe(true);
    expect(Object.keys(workflow.jobs).toSorted()).toEqual(["check", ...ACTIONS].toSorted());
    for (const action of ACTIONS) {
      const job = workflow.jobs[action];
      expect({ action, environment: job?.environment, needs: job?.needs, if: job?.if }).toEqual({
        action,
        environment: "production",
        needs: "check",
        if: `inputs.action == '${action}'`,
      });
    }
  });

  test("F4: each job reads exactly the secrets its action needs, on its one action step", () => {
    expect(secretsRead(workflow.env)).toEqual([]);
    for (const job of Object.values(workflow.jobs)) expect(secretsRead(job.env)).toEqual([]);
    const reading = (job: string) =>
      steps(job)
        .filter((step) => secretsRead(step).length > 0)
        .map((step) => ({ run: step.run, secrets: secretsRead(step) }));
    expect(reading("register-cire-arc")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts register-cire-arc",
        secrets: ["INTERNAL_SERVICE_SECRET"],
      },
    ]);
    expect(reading("count-deletion-fanouts")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts count-deletion-fanouts",
        secrets: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
      },
    ]);
    expect(reading("replay-deletions")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts replay-deletions",
        secrets: [
          "CIRE_DELETION_REPLAY_SECRET",
          "OSN_DELETION_REPLAY_SECRET",
          "ZAP_DELETION_REPLAY_SECRET",
        ],
      },
    ]);
    const replayEnv = steps("replay-deletions").find((step) => step.run?.includes("scripts/"))?.env;
    expect(dispatch.inputs.product?.options).toEqual(Object.keys(REPLAY.products));
    for (const product of Object.keys(REPLAY.products) as (keyof typeof REPLAY.products)[]) {
      const secret = REPLAY.products[product].secret;
      expect({ secret, env: replayEnv?.[secret] }).toEqual({
        secret,
        env: `\${{ inputs.product == '${product}' && secrets.${secret} || '' }}`,
      });
    }
    expect(workflow.jobs["replay-deletions"]?.concurrency).toEqual({
      group: "production-operator-replay-deletions",
      "cancel-in-progress": false,
    });
    for (const input of [
      "product",
      "restore_point",
      "restored_at",
      "lost_withdrawals_before",
      "release_holds",
    ]) {
      expect({ input, default: dispatch.inputs[input]?.default }).toEqual({
        input,
        default: undefined,
      });
    }
    expect(reading("send-change-notice")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts send-change-notice",
        secrets: ["OSN_CHANGE_NOTICE_SECRET"],
      },
    ]);
    expect(reading("normalise-display-names")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts normalise-display-names",
        secrets: ["OSN_CHANGE_NOTICE_SECRET"],
      },
    ]);
    expect(reading("set-cire-manage-data-link")).toEqual([
      {
        run: "bun --no-install scripts/production-operator.ts set-cire-manage-data-link",
        secrets: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
      },
    ]);
  });

  test("F9: send-change-notice runs one at a time, never cancels a run in progress, and sends what the check job showed", () => {
    expect(workflow.jobs["send-change-notice"]?.concurrency).toEqual({
      group: "production-operator-send-change-notice",
      "cancel-in-progress": false,
    });
    expect(dispatch.inputs.dry_run).toMatchObject({ type: "boolean", default: true });
    expect(dispatch.inputs.resend_unconfirmed).toMatchObject({ type: "boolean", default: false });
    expect(dispatch.inputs.max_sends?.default).toBeUndefined();
    const send = steps("send-change-notice").find((step) => step.run?.includes("scripts/"));
    expect(send?.env).toEqual({
      OSN_CHANGE_NOTICE_SECRET: "${{ secrets.OSN_CHANGE_NOTICE_SECRET }}",
      NOTICE_ID: "${{ inputs.notice_id }}",
      DRY_RUN: "${{ inputs.dry_run }}",
      RESEND_UNCONFIRMED: "${{ inputs.resend_unconfirmed }}",
      MAX_SENDS: "${{ inputs.max_sends }}",
      EXPECTED_OSN_COMMIT: "${{ needs.check.outputs.osn_commit }}",
      EXPECTED_NOTICE_DIGEST: "${{ needs.check.outputs.notice_digest }}",
      GITHUB_TOKEN: "${{ github.token }}",
    });
  });

  test("F10: normalise-display-names runs one at a time, never cancels a run in progress, and takes the dry_run the check job showed", () => {
    expect(workflow.jobs["normalise-display-names"]?.concurrency).toEqual({
      group: "production-operator-normalise-display-names",
      "cancel-in-progress": false,
    });
    const normalise = steps("normalise-display-names").find((step) =>
      step.run?.includes("scripts/"),
    );
    expect(normalise?.env).toEqual({
      OSN_CHANGE_NOTICE_SECRET: "${{ secrets.OSN_CHANGE_NOTICE_SECRET }}",
      DRY_RUN: "${{ inputs.dry_run }}",
    });
    const checkout = steps("normalise-display-names").find((step) =>
      step.uses?.startsWith("actions/checkout@"),
    );
    expect(checkout?.with).toEqual({ "persist-credentials": false });
    expect(workflow.jobs["normalise-display-names"]?.permissions).toBeUndefined();
  });

  test("F8: register-cire-arc runs one at a time and never cancels a run in progress, so the last list stored comes from the newest read", () => {
    expect(workflow.jobs["register-cire-arc"]?.concurrency).toEqual({
      group: "production-operator-register-cire-arc",
      "cancel-in-progress": false,
    });
  });

  test("F5: no run line expands an expression: inputs and secrets reach a step through env alone", () => {
    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps ?? []) expect(step.run ?? "").not.toContain("${{");
    }
  });

  test("F6: nothing is installed or fetched, and every script runs with --no-install", () => {
    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps ?? []) {
        const line = step.run ?? "";
        expect(line).not.toMatch(
          /\bbun (install|i|add)\b|\bbunx\b|\bnpx\b|\bnpm\b|\bcurl\b|\bwget\b/,
        );
        if (line.includes("scripts/")) expect(line).toMatch(/^bun --no-install scripts\//);
        if (step.uses !== undefined) {
          expect(step.uses).toMatch(/^(actions\/checkout|oven-sh\/setup-bun)@/);
        }
      }
    }
  });

  test("F7: the check job runs each action's own check, and the register job refuses unless production is at the commit the check job showed", () => {
    const scriptSteps = (job: string) =>
      steps(job).filter((step) => step.run?.includes("scripts/"));
    expect(
      scriptSteps("check").map((step) => ({
        id: step.id,
        if: step.if,
        run: step.run,
        env: step.env,
      })),
    ).toEqual([
      {
        id: undefined,
        if: "inputs.action == 'count-deletion-fanouts'",
        run: "bun --no-install scripts/production-operator.ts check-window",
        env: { WINDOW_START: "${{ inputs.window_start }}", WINDOW_END: "${{ inputs.window_end }}" },
      },
      {
        id: "plan",
        if: "inputs.action == 'register-cire-arc'",
        run: "bun --no-install scripts/production-operator.ts plan-register",
        env: { GITHUB_TOKEN: "${{ github.token }}" },
      },
      {
        id: "notice",
        if: "inputs.action == 'send-change-notice'",
        run: "bun --no-install scripts/production-operator.ts check-notice",
        env: {
          NOTICE_ID: "${{ inputs.notice_id }}",
          DRY_RUN: "${{ inputs.dry_run }}",
          RESEND_UNCONFIRMED: "${{ inputs.resend_unconfirmed }}",
          MAX_SENDS: "${{ inputs.max_sends }}",
          GITHUB_TOKEN: "${{ github.token }}",
        },
      },
      {
        id: undefined,
        if: "inputs.action == 'normalise-display-names'",
        run: "bun --no-install scripts/production-operator.ts plan-display-names",
        env: { DRY_RUN: "${{ inputs.dry_run }}" },
      },
      {
        id: undefined,
        if: "inputs.action == 'set-cire-manage-data-link'",
        run: "bun --no-install scripts/production-operator.ts plan-cire-manage-data-link",
        env: undefined,
      },
      {
        id: undefined,
        if: "inputs.action == 'replay-deletions'",
        run: "bun --no-install scripts/production-operator.ts check-replay",
        env: {
          PRODUCT: "${{ inputs.product }}",
          RESTORE_POINT: "${{ inputs.restore_point }}",
          RESTORED_AT: "${{ inputs.restored_at }}",
          LOST_WITHDRAWALS_BEFORE: "${{ inputs.lost_withdrawals_before }}",
          RELEASE_HOLDS: "${{ inputs.release_holds }}",
          DRY_RUN: "${{ inputs.dry_run }}",
        },
      },
    ]);
    expect((workflow.jobs.check as { outputs?: unknown }).outputs).toMatchObject({
      commit: "${{ steps.plan.outputs.commit }}",
      method: "${{ steps.plan.outputs.method }}",
      osn_commit: "${{ steps.notice.outputs.osn_commit }}",
      notice_digest: "${{ steps.notice.outputs.notice_digest }}",
    });
    expect(scriptSteps("register-cire-arc")[0]?.env).toEqual({
      INTERNAL_SERVICE_SECRET: "${{ secrets.INTERNAL_SERVICE_SECRET }}",
      EXPECTED_COMMIT: "${{ needs.check.outputs.commit }}",
      EXPECTED_METHOD: "${{ needs.check.outputs.method }}",
      GITHUB_TOKEN: "${{ github.token }}",
    });
    expect(scriptSteps("count-deletion-fanouts")[0]?.env).toMatchObject({
      WINDOW_START: "${{ inputs.window_start }}",
      WINDOW_END: "${{ inputs.window_end }}",
    });
    expect(scriptSteps("set-cire-manage-data-link")).toHaveLength(1);
    expect(scriptSteps("set-cire-manage-data-link")[0]?.env).toEqual({
      CLOUDFLARE_ACCOUNT_ID: "${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
      CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}",
    });
    const depth = (job: string) =>
      steps(job).find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"];
    expect(depth("check")).toBe(
      "${{ inputs.action != 'register-cire-arc' && inputs.action != 'send-change-notice' && 1 || 0 }}",
    );
    expect(depth("register-cire-arc")).toBe(0);
    expect(depth("send-change-notice")).toBe(0);
    for (const job of ["check", "register-cire-arc", "send-change-notice"]) {
      expect(workflow.jobs[job]?.permissions).toEqual({
        contents: "read",
        deployments: "read",
        actions: "read",
      });
    }
  });
});
