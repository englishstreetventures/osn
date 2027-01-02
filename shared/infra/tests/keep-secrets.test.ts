import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Credentials } from "@alchemy.run/cloudflare/Credentials";
import { Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { describe, expect, test } from "vitest";

import { cloudflareDir } from "./support/cloudflare-dir";

const COPIES = [
  { copy: "src", path: "src/Workers/WorkerProvider.ts" },
  { copy: "lib", path: "lib/Workers/WorkerProvider.js" },
] as const;

const CLOUDFLARE_DIR = cloudflareDir();

const KEPT = ["secret_text", "secret_key"];

describe("KS1: every script upload keeps the secrets it does not name", () => {
  test.each(COPIES)(
    "$copy: KEPT_BINDING_TYPES names both secret binding types",
    async ({ path }) => {
      const module = (await import(/* @vite-ignore */ join(CLOUDFLARE_DIR, path))) as {
        readonly KEPT_BINDING_TYPES?: readonly string[];
      };
      expect(module.KEPT_BINDING_TYPES).toEqual(KEPT);
    },
  );

  test.each(COPIES)(
    "$copy: the deploy's upload, both version uploads and the placeholder precreate may put over an existing Worker set keepBindings from it, and nothing sets it otherwise",
    ({ path }) => {
      const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
      const assignments = [...source.matchAll(/keepBindings:\s*([^,\n]+)/g)].map((match) =>
        match[1]?.trim(),
      );
      expect(assignments).toEqual(Array.from({ length: 4 }, () => "[...KEPT_BINDING_TYPES]"));
    },
  );

  test.each(COPIES)("$copy: each of the two version uploads sets its own", ({ path }) => {
    const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
    const uploads = source
      .split(/\.createScriptVersion\(\{/)
      .slice(1)
      .map((after) => /\bmetadata: \{([\s\S]*?)\n\s*files\b/.exec(after)?.[1] ?? "");
    expect(
      uploads.map((metadata) => metadata.includes("keepBindings: [...KEPT_BINDING_TYPES]")),
    ).toEqual([true, true]);
  });

  test.each(COPIES)("$copy: the request Cloudflare receives names them", async ({ path }) => {
    const module = (await import(/* @vite-ignore */ join(CLOUDFLARE_DIR, path))) as {
      readonly KEPT_BINDING_TYPES: readonly string[];
      readonly putWorkerScript: (params: object) => Effect.Effect<unknown, unknown, unknown>;
    };
    const bodies: string[] = [];
    const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      bodies.push(await new Request(input, init).text());
      return Response.json(
        { success: false, errors: [{ code: 1, message: "recorded" }], messages: [], result: null },
        { status: 400 },
      );
    };
    await Effect.runPromiseExit(
      module
        .putWorkerScript({
          accountId: "account",
          scriptName: "worker",
          dispatchNamespace: undefined,
          metadata: {
            mainModule: "worker.js",
            bindings: [],
            keepBindings: [...module.KEPT_BINDING_TYPES],
          },
          files: [new File(["export default {};"], "worker.js")],
        })
        .pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch),
          Effect.provideService(
            Credentials,
            Effect.succeed({
              type: "apiToken" as const,
              apiToken: Redacted.make("token"),
              apiBaseUrl: "https://api.cloudflare.test/client/v4",
            }),
          ),
        ) as Effect.Effect<unknown, unknown, never>,
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(`"keep_bindings":${JSON.stringify(KEPT)}`);
  });

  test.each(COPIES)(
    "$copy: each of the three script uploads carries them: two spread the deploy's metadata, the placeholder sets its own",
    ({ path }) => {
      const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
      const uploads = source
        .split(/yield\* putWorkerScript\(\{/)
        .slice(1)
        .map((after) => /\bmetadata: \{([\s\S]*?)\n\s*files\b/.exec(after)?.[1] ?? "");
      expect(
        uploads.map((metadata) => ({
          deploys: metadata.includes("...metadata,"),
          own: metadata.includes("keepBindings: [...KEPT_BINDING_TYPES]"),
        })),
      ).toEqual([
        { deploys: true, own: false },
        { deploys: true, own: false },
        { deploys: false, own: true },
      ]);
    },
  );
});
