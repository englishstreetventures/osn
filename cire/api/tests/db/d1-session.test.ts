import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { sql } from "drizzle-orm";
import { Effect } from "effect";

import {
  createSessionRoutedClient,
  D1_SESSION_CONSTRAINT,
  runInD1Session,
  withD1Session,
  type D1QueryClient,
} from "../../src/db/d1-session";
import { createD1Db } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { runCire } from "../../src/observability";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { Miniflare } from "../test-helpers/miniflare";

function recordingClient(name: string, log: string[]): D1QueryClient {
  return {
    prepare: (query: string) => {
      log.push(`${name}:prepare:${query}`);
      return { query } as unknown as D1PreparedStatement;
    },
    batch: async <T>(statements: D1PreparedStatement[]) => {
      log.push(`${name}:batch:${statements.length}`);
      return [] as unknown as D1Result<T>[];
    },
  };
}

describe("session routing", () => {
  it("routes prepare and batch to the session in scope", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    const session = recordingClient("session", log);

    await withD1Session(session, async () => {
      client.prepare("select 1");
      await client.batch([]);
    });

    expect(log).toEqual(["session:prepare:select 1", "session:batch:0"]);
  });

  it("restores the fallback once the session scope ends", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");

    await withD1Session(recordingClient("session", log), async () => {
      client.prepare("inside");
    });
    await captureLogs(() => client.prepare("after"));

    expect(log).toEqual(["session:prepare:inside", "binding:prepare:after"]);
  });

  it("keeps concurrent sessions apart", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");

    const request = (name: string) =>
      withD1Session(recordingClient(name, log), async () => {
        client.prepare("first");
        await Promise.resolve();
        client.prepare("second");
      });

    await Promise.all([request("a"), request("b")]);

    expect(log.filter((entry) => entry.startsWith("a:"))).toEqual([
      "a:prepare:first",
      "a:prepare:second",
    ]);
    expect(log.filter((entry) => entry.startsWith("b:"))).toEqual([
      "b:prepare:first",
      "b:prepare:second",
    ]);
  });

  it("opens every session with the first-primary constraint", () => {
    const constraints: string[] = [];
    const log: string[] = [];
    const session = recordingClient("session", log);
    const fake = {
      withSession: (constraint: string) => {
        constraints.push(constraint);
        return session;
      },
    } as unknown as D1Database;

    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    runInD1Session(fake, () => {
      client.prepare("select 1");
    });

    expect(D1_SESSION_CONSTRAINT).toBe("first-primary");
    expect(constraints).toEqual(["first-primary"]);
    expect(log).toEqual(["session:prepare:select 1"]);
  });

  it("survives the Effect scheduler, which is what every service query runs on", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");

    const query = (label: string) =>
      Effect.promise(async () => {
        client.prepare(label);
      });

    const request = (name: string) =>
      withD1Session(recordingClient(name, log), () =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* query("first");
            yield* Effect.yieldNow;
            yield* query("second");
          }),
        ),
      );

    await Promise.all([request("a"), request("b")]);

    expect(log.filter((entry) => entry.startsWith("a:"))).toEqual([
      "a:prepare:first",
      "a:prepare:second",
    ]);
    expect(log.filter((entry) => entry.startsWith("b:"))).toEqual([
      "b:prepare:first",
      "b:prepare:second",
    ]);
  });
});

describe("counting queries that ran outside a session", () => {
  const MISSING = "cire.d1.session_missing";
  const WARNING = "D1 query ran outside a session";

  const warnings = (out: string): string[] =>
    out.split("\n").filter((line) => line.includes(WARNING));

  it("does not count a query a session served", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    const before = await counterValue(MISSING, { entry: "fetch" });

    await withD1Session(recordingClient("session", log), async () => {
      client.prepare("select 1");
      await client.batch([]);
    });

    expect(await counterValue(MISSING, { entry: "fetch" })).toBe(before);
  });

  it("does not count a batch, whose statements were counted as they were prepared", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    const before = await counterValue(MISSING, { entry: "fetch" });

    await captureLogs(() => client.batch([]));

    expect(log).toEqual(["binding:batch:0"]);
    expect(await counterValue(MISSING, { entry: "fetch" })).toBe(before);
  });

  it("warns once per client, but counts every query", async () => {
    const log: string[] = [];
    const first = createSessionRoutedClient(recordingClient("binding", log), "scheduled");
    const before = await counterValue(MISSING, { entry: "scheduled" });

    const out = await captureLogs(() => {
      first.prepare("one");
      first.prepare("two");
    });

    expect(await counterValue(MISSING, { entry: "scheduled" })).toBe(before + 2);
    expect(warnings(out)).toHaveLength(1);
    expect(out).toContain('"entry":"scheduled"');

    const second = createSessionRoutedClient(recordingClient("binding", log), "scheduled");
    expect(warnings(await captureLogs(() => second.prepare("three")))).toHaveLength(1);
  });

  it("counts and warns from inside a cire fiber, and the query still runs", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    const before = await counterValue(MISSING, { entry: "fetch" });

    const out = await captureLogs(() =>
      runCire(
        Effect.promise(async () => {
          client.prepare("nested");
        }),
      ),
    );

    expect(log).toEqual(["binding:prepare:nested"]);
    expect(await counterValue(MISSING, { entry: "fetch" })).toBe(before + 1);
    expect(warnings(out)).toHaveLength(1);
  });

  it("keeps running and counting queries when the warning itself fails", async () => {
    const log: string[] = [];
    const client = createSessionRoutedClient(recordingClient("binding", log), "fetch");
    const before = await counterValue(MISSING, { entry: "fetch" });
    const c = (globalThis as typeof globalThis & { console: Console }).console;
    const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
    let logCalls = 0;
    const boom = (): never => {
      logCalls += 1;
      throw new Error("logger down");
    };
    Object.assign(c, { log: boom, info: boom, warn: boom, error: boom, debug: boom });
    let callsAfterFirst = 0;
    try {
      expect(() => client.prepare("one")).not.toThrow();
      callsAfterFirst = logCalls;
      expect(() => client.prepare("two")).not.toThrow();
    } finally {
      Object.assign(c, original);
    }

    expect(log).toEqual(["binding:prepare:one", "binding:prepare:two"]);
    expect(await counterValue(MISSING, { entry: "fetch" })).toBe(before + 2);
    expect(logCalls).toBe(callsAfterFirst);
  });
});

const MF_TIMEOUT_MS = 30_000;

let mf: Miniflare;
let d1: D1Database;

describe("against a real D1", () => {
  beforeAll(async () => {
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } };",
      d1Databases: { DB: ":memory:" },
    });
    d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
    await d1.prepare("create table probe (id text primary key, label text not null)").run();
  }, MF_TIMEOUT_MS);

  afterAll(async () => {
    await mf?.dispose();
  }, MF_TIMEOUT_MS);

  it(
    "reads back its own writes through a Drizzle handle built over the shim",
    async () => {
      const db: Db = createD1Db(createSessionRoutedClient(d1, "fetch"));

      await runInD1Session(d1, async () => {
        await db.run(sql`insert into probe (id, label) values ('p1', 'written in session')`);
        const rows = await db.all<{ label: string }>(sql`select label from probe where id = 'p1'`);
        expect(rows).toEqual([{ label: "written in session" }]);
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "routes a batch through the session too",
    async () => {
      const db: Db = createD1Db(createSessionRoutedClient(d1, "fetch"));

      await runInD1Session(d1, async () => {
        await (db as unknown as { batch: (s: unknown[]) => Promise<unknown[]> }).batch([
          db.run(sql`insert into probe (id, label) values ('p2', 'batched')`),
          db.run(sql`insert into probe (id, label) values ('p3', 'batched')`),
        ]);
        const rows = await db.all<{ id: string }>(
          sql`select id from probe where label = 'batched' order by id`,
        );
        expect(rows).toEqual([{ id: "p2" }, { id: "p3" }]);
      });
    },
    MF_TIMEOUT_MS,
  );

  it(
    "advances the session's bookmark as the request queries",
    async () => {
      const session = d1.withSession(D1_SESSION_CONSTRAINT);
      const db: Db = createD1Db(createSessionRoutedClient(d1, "fetch"));

      expect(session.getBookmark()).toBeNull();

      await withD1Session(session, async () => {
        await db.all(sql`select label from probe limit 1`);
      });

      expect(session.getBookmark()).not.toBeNull();
    },
    MF_TIMEOUT_MS,
  );

  it(
    "needs nothing from its client but prepare and batch",
    async () => {
      const touched = new Set<string>();
      const guarded = new Proxy(d1 as object, {
        get(target, prop, receiver) {
          const key = String(prop);
          touched.add(key);
          if (key !== "prepare" && key !== "batch") {
            throw new Error(
              `Drizzle's D1 driver reached for \`${key}\`, which a D1DatabaseSession does not have`,
            );
          }
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as unknown as D1QueryClient;

      const db: Db = createD1Db(guarded);

      await db.run(sql`insert into probe (id, label) values ('p5', 'guarded')`);
      const rows = await db.all<{ label: string }>(sql`select label from probe where id = 'p5'`);
      expect(rows).toEqual([{ label: "guarded" }]);

      await (db as unknown as { batch: (s: unknown[]) => Promise<unknown[]> }).batch([
        db.run(sql`insert into probe (id, label) values ('p6', 'guarded batch')`),
      ]);

      expect([...touched].toSorted()).toEqual(["batch", "prepare"]);
    },
    MF_TIMEOUT_MS,
  );

  it(
    "still works with no session in scope",
    async () => {
      const db: Db = createD1Db(createSessionRoutedClient(d1, "fetch"));

      let rows: { label: string }[] = [];
      await captureLogs(async () => {
        await db.run(sql`insert into probe (id, label) values ('p4', 'no session')`);
        rows = await db.all<{ label: string }>(sql`select label from probe where id = 'p4'`);
      });

      expect(rows).toEqual([{ label: "no session" }]);
    },
    MF_TIMEOUT_MS,
  );
});
