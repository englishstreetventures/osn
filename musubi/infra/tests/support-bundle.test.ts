import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { SUPPORT_WORKER_BUILD, SUPPORT_WORKER_COMPATIBILITY } from "../src/support-worker";
import {
  evaluateMusubi,
  generateArcPublicJwk,
  removeEvaluations,
  resourcesOf,
  stackEnv,
} from "./evaluate";

afterAll(removeEvaluations);

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const SUPPORT_ENTRY = fileURLToPath(new URL("../../support/src/entry.ts", import.meta.url));

const FREE_LIMIT = 3 * 1024 * 1024;

const textOf = (content: string | Uint8Array): string =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

const bundleSupport = Effect.gen(function* () {
  const bundler = yield* WorkerBundle;
  return yield* bundler.build({
    id: "MusubiSupport",
    main: SUPPORT_ENTRY,
    compatibility: getCompatibility({
      main: SUPPORT_ENTRY,
      bundle: true,
      compatibility: {
        date: SUPPORT_WORKER_COMPATIBILITY.date,
        flags: [...SUPPORT_WORKER_COMPATIBILITY.flags],
      },
      isExternal: true,
    }),
    entry: { kind: "external" },
    stack: { name: "musubi", stage: "dev" },
    extraOptions: {
      input: { external: [...SUPPORT_WORKER_BUILD.input.external] },
      output: SUPPORT_WORKER_BUILD.output,
    },
  });
}).pipe(Effect.provide(BunServices.layer));

describe("the Musubi support Worker's bundle", () => {
  let bundle: Effect.Success<typeof bundleSupport>;

  beforeAll(async () => {
    bundle = await Effect.runPromise(bundleSupport);
  }, 60_000);

  test("bundled offline under SUPPORT_WORKER_COMPATIBILITY and SUPPORT_WORKER_BUILD, its main module exports CireSupport, MusubiSupport and a default handler, no module names bun:sqlite, and every file gzips to 3 MiB or less in total", () => {
    const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
    const [entry] = bundle.files;
    const exported = new Bun.Transpiler({ loader: "js" }).scan(textOf(entry.content)).exports;
    expect(exported.toSorted()).toEqual(["CireSupport", "MusubiSupport", "default"]);
    expect(
      modules
        .filter((file) => textOf(file.content).includes("bun:sqlite"))
        .map((file) => file.path),
    ).toEqual([]);
    const gzipBytes = bundle.files.reduce(
      (sum, file) => sum + gzipSync(file.content).byteLength,
      0,
    );
    expect(gzipBytes, `${gzipBytes} bytes gzip, maps included`).toBeLessThanOrEqual(FREE_LIMIT);
  });

  test("the dev stack bundles @musubi/support's entry under SUPPORT_WORKER_COMPATIBILITY and SUPPORT_WORKER_BUILD, the two values @tools/local-support bundles and runs it with", async () => {
    const evaluation = await evaluateMusubi({
      stage: "dev",
      env: stackEnv(await generateArcPublicJwk()),
    });
    const props = resourcesOf(evaluation).MusubiSupport?.Props;
    expect(props?.main, "the dev stack declares no MusubiSupport").toBeDefined();
    expect(resolve(packageDir, props?.main ?? "")).toBe(SUPPORT_ENTRY);
    expect(props?.compatibility).toEqual(SUPPORT_WORKER_COMPATIBILITY);
    expect(props?.build).toEqual(SUPPORT_WORKER_BUILD);
  });
});
