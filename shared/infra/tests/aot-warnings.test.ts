import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";

import { AotCaptureError, aotBundleDefine, elysiaAotPlugin } from "../src/aot";

const FIXTURES = join(import.meta.dirname, "fixtures", "aot");

type Fixture = "clean" | "warning" | "unmanifested" | "second";

type AotPlugin = ReturnType<typeof elysiaAotPlugin>;

interface Probe {
  readonly name: string;
  readonly transform: () => Promise<null>;
}

interface Overlap {
  events?: string[];
  started?: () => void;
  otherBuildActive?: Promise<void>;
}

const overlap: Overlap = globalThis as never;

interface Settled {
  readonly status: "fulfilled" | "rejected";
  readonly reason?: unknown;
}

const bundle = (
  name: Fixture,
  plugins: (aot: AotPlugin) => readonly (AotPlugin | Probe)[] = (aot) => [aot],
): Promise<Settled> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      const aot = elysiaAotPlugin(
        { entry: join(FIXTURES, `${name}-capture.ts`) },
        { stage: "dev", vars: {}, secrets: [], bindings: [] },
      );
      return yield* bundler.build({
        id: name,
        main: join(FIXTURES, `${name}-worker.ts`),
        compatibility: getCompatibility({
          compatibility: { date: "2025-03-01", flags: ["nodejs_compat", "enable_weak_ref"] },
          isExternal: true,
        }),
        entry: { kind: "external" },
        stack: { name, stage: "dev" },
        extraOptions: {
          input: {
            external: [],
            plugins: [...plugins(aot)],
            transform: { define: aotBundleDefine("dev") },
          },
          output: { strictExecutionOrder: false },
        },
      });
    }).pipe(Effect.provide(BunServices.layer)),
  ).then(
    (): Settled => ({ status: "fulfilled" }),
    (reason: unknown): Settled => ({ status: "rejected", reason }),
  );

const refusal = (build: Settled): string => {
  const message = String(build.reason);
  return message.includes(`${AotCaptureError.name}: `) ? message : "";
};

const signal = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const onFirstModule = (name: string, run: () => Promise<void>): Probe => {
  let ran = false;
  return {
    name,
    async transform() {
      if (!ran) {
        ran = true;
        await run();
      }
      return null;
    },
  };
};

afterEach(() => {
  delete overlap.events;
  delete overlap.started;
  delete overlap.otherBuildActive;
});

describe("the AOT plugin's fatal capture warnings", () => {
  test("A1: a Worker bundled while another Worker's capture warns builds clean, and the one that warned fails", async () => {
    const events: string[] = [];
    const active = signal();
    const started = signal();
    Object.assign(overlap, {
      events,
      started: started.resolve,
      otherBuildActive: active.promise,
    });
    const warning = bundle("warning");
    await started.promise;
    const clean = await bundle("clean", (aot) => [
      {
        ...aot,
        buildStart(...args: never[]) {
          const running = aot.buildStart.apply(this, args);
          events.push("clean build active");
          active.resolve();
          return running;
        },
      },
    ]);
    const failed = await warning;
    expect(events).toEqual([
      "warning capture started",
      "clean build active",
      "warning logged",
      "clean capture ran",
    ]);
    expect(clean.status).toBe("fulfilled");
    expect(failed.status).toBe("rejected");
    expect(refusal(failed)).toContain("unfrozen slots compile at runtime");
  });

  test("A2: a capture that leaves an app with no AOT manifest fails the build, naming it", async () => {
    const built = await bundle("unmanifested");
    expect(built.status).toBe("rejected");
    expect(refusal(built)).toContain('(app "admin") gets no AOT manifest');
  });

  test("A3: a warning logged while no capture runs fails every build then running", async () => {
    const secondActive = signal();
    const warned = signal();
    const first = bundle("clean", (aot) => [
      aot,
      onFirstModule("warn-between-captures", async () => {
        await secondActive.promise;
        globalThis.console.warn(
          "[elysia-aot] fixture: unfrozen slots compile at runtime and will fail on workerd.",
        );
        warned.resolve();
      }),
    ]);
    const second = bundle("second", (aot) => [
      aot,
      onFirstModule("hold-second-open", async () => {
        secondActive.resolve();
        await warned.promise;
      }),
    ]);
    const settled = await Promise.all([first, second]);
    expect(settled.map((build) => build.status)).toEqual(["rejected", "rejected"]);
    for (const build of settled)
      expect(refusal(build)).toContain("unfrozen slots compile at runtime");
  });
});

test("Elysia still opens its drift and failure lines with the prefix the Workers' route tests refuse", () => {
  const dist = dirname(fileURLToPath(import.meta.resolve("elysia")));
  const source = readFileSync(join(dist, "compile", "aot.mjs"), "utf8");
  expect(source).toMatch(/`\[elysia-aot\] [^`]*differs from the AOT build/);
  expect(source).toMatch(/`\[elysia-aot\] [^`]*failed to compile/);
});
