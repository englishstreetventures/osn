import { join } from "node:path";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";

import { apiBundleOptions } from "../src/aot";

const FIXTURES = join(import.meta.dirname, "fixtures", "aot");

const bundle = (name: "clean" | "warning") =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build({
        id: name,
        main: join(FIXTURES, `${name}-worker.ts`),
        compatibility: getCompatibility({
          compatibility: { date: "2025-03-01", flags: ["nodejs_compat", "enable_weak_ref"] },
          isExternal: true,
        }),
        entry: { kind: "external" },
        stack: { name, stage: "dev" },
        extraOptions: apiBundleOptions(
          { entry: join(FIXTURES, `${name}-capture.ts`) },
          { stage: "dev", vars: {}, secrets: [], bindings: [] },
          [],
        ),
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );

describe("the AOT plugin's fatal capture warnings", () => {
  test("A1: a Worker bundled while another Worker's capture warns builds clean, and the one that warned fails", async () => {
    const started = new Promise<void>((resolve) => Object.assign(globalThis, { started: resolve }));
    const warning = bundle("warning").then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );
    await started;
    const clean = await bundle("clean").then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );
    const failed = await warning;
    expect(clean.status).toBe("fulfilled");
    expect(failed.status).toBe("rejected");
    expect(String(failed.status === "rejected" ? failed.reason : "")).toContain(
      "unfrozen slots compile at runtime",
    );
  });
});
