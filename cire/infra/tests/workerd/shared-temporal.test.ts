import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { WORKER_BUNDLE_EXTERNAL } from "@shared/infra/no-alchemy";
import { Effect } from "effect";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  withoutTemporal,
  type Compatibility,
} from "../../../../shared/infra/tests/support/worker-compatibility";
import { cireApiOf } from "./boot";

const MAIN = join(import.meta.dirname, "fixtures/shared-temporal-worker.ts");

const textOf = (content: string | Uint8Array): string =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

const bundleProbe = (compatibility: Compatibility) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bundler = yield* WorkerBundle;
      return yield* bundler.build({
        id: "SharedTemporalProbe",
        main: MAIN,
        compatibility: { date: compatibility.date, flags: [...compatibility.flags] },
        entry: { kind: "external" },
        stack: { name: "cire", stage: "dev" },
        extraOptions: { input: { external: [...WORKER_BUNDLE_EXTERNAL] } },
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );

type Bundle = Awaited<ReturnType<typeof bundleProbe>>;

interface Booted {
  readonly body: unknown;
  readonly failure: string | undefined;
  readonly logs: string;
}

async function boot(dir: string, bundle: Bundle, compatibility: Compatibility): Promise<Booted> {
  const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
  const logs: string[] = [];
  const mf = new Miniflare({
    modulesRoot: dir,
    modules: modules.map((file) => ({ type: "ESModule", path: join(dir, file.path) })),
    compatibilityDate: compatibility.date,
    compatibilityFlags: [...compatibility.flags],
    handleRuntimeStdio: (stdout: Readable, stderr: Readable) => {
      for (const stream of [stdout, stderr])
        stream.on("data", (chunk: Buffer) => logs.push(String(chunk)));
    },
  });
  try {
    const response = await mf.dispatchFetch("https://probe.invalid/");
    return { body: await response.json(), failure: undefined, logs: logs.join("") };
  } catch (error) {
    return { body: undefined, failure: String(error), logs: logs.join("") };
  } finally {
    await mf.dispose().catch(() => undefined);
  }
}

describe("a Worker that imports @shared/temporal, bundled through Alchemy under cire-api's compatibility", () => {
  const compatibility = getCompatibility({
    main: MAIN,
    bundle: true,
    compatibility: {
      date: cireApiOf("dev").compatibility.date,
      flags: [...cireApiOf("dev").compatibility.flags],
    },
    isExternal: true,
  });
  let dir: string;
  let bundle: Bundle;
  let flagged: Booted;
  let bare: Booted;

  beforeAll(async () => {
    bundle = await bundleProbe(compatibility);
    dir = mkdtempSync(join(tmpdir(), "shared-temporal-bundle-"));
    for (const file of bundle.files) {
      mkdirSync(dirname(join(dir, file.path)), { recursive: true });
      writeFileSync(join(dir, file.path), file.content);
    }
    flagged = await boot(dir, bundle, compatibility);
    bare = await boot(dir, bundle, withoutTemporal(compatibility));
  }, 120_000);

  afterAll(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  test("KT3: takes the workerd entry and carries no polyfill code", () => {
    expect(compatibility.flags).toContain("temporal");
    const sources = bundle.files
      .filter((file) => file.path.endsWith(".map"))
      .flatMap(
        (file) =>
          (JSON.parse(textOf(file.content)) as { readonly sources?: string[] }).sources ?? [],
      );
    expect(sources.filter((source) => source.endsWith("implementation/workerd.ts"))).toHaveLength(
      1,
    );
    expect(
      sources.filter((source) =>
        /temporal-(?:polyfill|utils)|implementation\/select\.ts/.test(source),
      ),
    ).toEqual([]);
    const code = bundle.files
      .filter((file) => !file.path.endsWith(".map"))
      .map((file) => textOf(file.content))
      .join("\n");
    expect(code).not.toContain("iso8601");
  });

  test("KT3: runs on workerd's own Temporal and formats its values under the temporal flag", () => {
    expect(flagged.failure).toBeUndefined();
    expect(flagged.body).toEqual({
      now: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/),
      formatted: "17 December 2026",
    });
  });

  test("KT3: refuses to load without the temporal flag, naming the flag", () => {
    expect(bare.failure).toBeDefined();
    expect(bare.logs).toContain(
      "Temporal is not defined: this Worker runs without the `temporal` compatibility flag",
    );
  });
});
