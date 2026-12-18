import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { applySchema } from "@osn/db/testing";

import { clockReaches, prepareRun, pulseKeysRegistered, stackSpecs } from "../src/launcher";
import { appSpecs, baseEnv } from "../src/stack";

describe("clockReaches", () => {
  test("both runtimes report the suite clock under the children's environment", () => {
    expect(clockReaches(baseEnv(process.env, Date.now()))).toEqual([]);
  });

  test("reports every trap in each runtime the clock did not reach", () => {
    const env = baseEnv(process.env, Date.now());
    delete env["E2E_CLOCK_T0"];
    const failures = clockReaches(env);
    for (const runtime of ["bun", "node"]) {
      for (const trap of ["Date.now()", "new Date()", "Date()"]) {
        expect(failures.some((f) => f.startsWith(`${runtime}: ${trap} is`))).toBe(true);
      }
    }
  });

  test("sees a clock that moves Date.now() but not new Date() or Date()", () => {
    const env = baseEnv(process.env, Date.now());
    env["NODE_OPTIONS"] = `--import ${resolve(import.meta.dirname, "support/now-only-clock.mjs")}`;
    const nodeFailures = clockReaches(env).filter((f) => f.startsWith("node:"));
    expect(nodeFailures.some((f) => f.startsWith("node: new Date() is"))).toBe(true);
    expect(nodeFailures.some((f) => f.startsWith("node: Date() is"))).toBe(true);
    expect(nodeFailures.some((f) => f.startsWith("node: Date.now() is"))).toBe(false);
  });

  test("sees a Bun clock that moves Date but not Temporal.Now", () => {
    const env = baseEnv(process.env, Date.now());
    env["BUN_OPTIONS"] =
      `--preload ${resolve(import.meta.dirname, "support/temporal-out-of-reach.mjs")}`;
    const bunFailures = clockReaches(env).filter((f) => f.startsWith("bun:"));
    expect(bunFailures.some((f) => f.startsWith("bun: Temporal.Now.instant() is"))).toBe(true);
    expect(bunFailures.some((f) => f.startsWith("bun: Temporal.Now.zonedDateTimeISO() is"))).toBe(
      true,
    );
    expect(bunFailures.some((f) => f.startsWith("bun: Temporal.Now.plainDateTimeISO() is"))).toBe(
      true,
    );
    expect(bunFailures.some((f) => f.startsWith("bun: Date.now() is"))).toBe(false);
  });

  test("sees a Bun clock that moves Temporal.Now.instant() but not plainDateTimeISO()", () => {
    const env = baseEnv(process.env, Date.now());
    env["BUN_OPTIONS"] =
      `--preload ${resolve(import.meta.dirname, "support/temporal-out-of-reach.mjs")}`;
    env["TEMPORAL_NOW_OUT_OF_REACH"] = "plainDateTimeISO";
    expect(clockReaches(env).filter((f) => f.startsWith("bun:"))).toEqual([
      expect.stringMatching(/^bun: Temporal\.Now\.plainDateTimeISO\(\) is \d+$/),
    ]);
  });
});

describe("pulseKeysRegistered", () => {
  test("is false with one of pulse-api's keys in osn-api's database and true with both", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-pulse-keys-"));
    const dbPath = join(dir, "osn.db");
    const sqlite = new Database(dbPath);
    try {
      sqlite.transaction(() => applySchema(sqlite))();
      sqlite.run(
        "INSERT INTO service_accounts (service_id, allowed_scopes, created_at, updated_at) VALUES ('pulse-api', 'graph:read', 0, 0)",
      );
      const addKey = (keyId: string) =>
        sqlite.run(
          "INSERT INTO service_account_keys (key_id, service_id, public_key_jwk, registered_at) VALUES (?, 'pulse-api', '{}', 0)",
          [keyId],
        );

      addKey("graph-bridge");
      expect(pulseKeysRegistered(dbPath)).toBe(false);
      addKey("leave-app");
      expect(pulseKeysRegistered(dbPath)).toBe(true);
    } finally {
      sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("prepareRun", () => {
  const listen = (): Promise<Server> =>
    new Promise((done) => {
      const server = createServer();
      server.listen(0, "127.0.0.1", () => done(server));
    });
  const portOf = (server: Server): number => {
    const address = server.address();
    return typeof address === "object" && address ? address.port : 0;
  };

  test("a refused run names the port and leaves the last run's artifacts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-prepare-"));
    const sentinel = join(dir, "results.json");
    writeFileSync(sentinel, "last run");
    const server = await listen();
    try {
      const taken = await prepareRun({ osnApi: portOf(server) }, dir, [join(dir, "state")]);
      expect(taken).toEqual([{ name: "osnApi", port: portOf(server) }]);
      expect(existsSync(sentinel)).toBe(true);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  test("with every port free it clears the directory and makes the subdirectories", async () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-prepare-"));
    const sentinel = join(dir, "results.json");
    writeFileSync(sentinel, "last run");
    const server = await listen();
    const port = portOf(server);
    await new Promise<void>((done) => server.close(() => done()));
    expect(await prepareRun({ osnApi: port }, dir, [join(dir, "state")])).toEqual([]);
    expect(existsSync(sentinel)).toBe(false);
    expect(existsSync(join(dir, "state"))).toBe(true);
  });
});

describe("stackSpecs", () => {
  test("with no options it boots the stack's own specs, every app", () => {
    expect(stackSpecs(undefined, undefined, {})).toEqual(appSpecs());
  });

  test("a run's rewrite is what boots, and its apps are picked from the rewritten specs", () => {
    const specs = stackSpecs(undefined, undefined, {
      apps: new Set(["osnApi", "cireHost"]),
      specs: (all) =>
        all.map((spec) =>
          spec.name === "cireHost" ? { ...spec, command: ["serve", "built"] } : spec,
        ),
    });
    expect(specs.map((spec) => spec.name)).toEqual(["osnApi", "cireHost"]);
    expect(specs.find((spec) => spec.name === "cireHost")?.command).toEqual(["serve", "built"]);
  });

  test("the rewrite sees every spec, not only the apps the run boots", () => {
    let seen: string[] = [];
    stackSpecs(undefined, undefined, {
      apps: new Set(["osnApi"]),
      specs: (all) => {
        seen = all.map((spec) => spec.name);
        return all;
      },
    });
    expect(seen).toEqual(appSpecs().map((spec) => spec.name));
  });
});
