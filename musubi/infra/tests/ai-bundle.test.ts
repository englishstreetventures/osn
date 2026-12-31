import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility";
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { AI_WORKER_BUILD, AI_WORKER_COMPATIBILITY } from "../src/ai-worker";
import {
  evaluateMusubi,
  generateArcPublicJwk,
  removeEvaluations,
  resourcesOf,
  stackEnv,
} from "./evaluate";

afterAll(removeEvaluations);

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const AI_ENTRY = fileURLToPath(new URL("../../ai/src/entry.ts", import.meta.url));

const FREE_LIMIT = 3 * 1024 * 1024;

const textOf = (content: string | Uint8Array): string =>
  typeof content === "string" ? content : new TextDecoder().decode(content);

const bundleAi = Effect.gen(function* () {
  const bundler = yield* WorkerBundle;
  return yield* bundler.build({
    id: "MusubiAi",
    main: AI_ENTRY,
    compatibility: getCompatibility({
      main: AI_ENTRY,
      bundle: true,
      compatibility: {
        date: AI_WORKER_COMPATIBILITY.date,
        flags: [...AI_WORKER_COMPATIBILITY.flags],
      },
      isExternal: true,
    }),
    entry: { kind: "external" },
    stack: { name: "musubi", stage: "dev" },
    extraOptions: {
      input: { external: [...AI_WORKER_BUILD.input.external] },
      output: AI_WORKER_BUILD.output,
    },
  });
}).pipe(Effect.provide(BunServices.layer));

describe("the Musubi AI Worker's bundle", () => {
  let bundle: Effect.Success<typeof bundleAi>;
  let evaluation: Awaited<ReturnType<typeof evaluateMusubi>>;

  beforeAll(async () => {
    bundle = await Effect.runPromise(bundleAi);
    evaluation = await evaluateMusubi({
      stage: "dev",
      env: stackEnv(await generateArcPublicJwk()),
    });
  }, 60_000);

  test("MA1: bundled offline under AI_WORKER_COMPATIBILITY and AI_WORKER_BUILD, its main module exports CireAi, AiAccount and a default handler, no module names bun:sqlite, and every file gzips to 3 MiB or less in total", () => {
    const modules = bundle.files.filter((file) => !file.path.endsWith(".map"));
    const [entry] = bundle.files;
    const exported = new Bun.Transpiler({ loader: "js" }).scan(textOf(entry.content)).exports;
    expect(exported.toSorted()).toEqual(["AiAccount", "CireAi", "default"]);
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

  test("MA2: the dev stack bundles @musubi/ai's entry under AI_WORKER_COMPATIBILITY and AI_WORKER_BUILD, the two values @tools/local-ai bundles and runs it with", () => {
    const props = resourcesOf(evaluation).MusubiAi?.Props;
    expect(props?.main, "the dev stack declares no MusubiAi").toBeDefined();
    expect(resolve(packageDir, props?.main ?? "")).toBe(AI_ENTRY);
    expect(props?.compatibility).toEqual(AI_WORKER_COMPATIBILITY);
    expect(props?.build).toEqual(AI_WORKER_BUILD);
  });
});
