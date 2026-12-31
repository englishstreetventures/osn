import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { cloudflareDir } from "./support/cloudflare-dir";

const COPIES = [
  { copy: "src", path: "src/Workers/WorkerProvider.ts" },
  { copy: "lib", path: "lib/Workers/WorkerProvider.js" },
] as const;

const CLOUDFLARE_DIR = cloudflareDir();

const KEPT = ["secret_text", "secret_key"];

describe("KS1: every full script upload keeps the secrets it does not name", () => {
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
    "$copy: the deploy's upload and the placeholder precreate may put over an existing Worker both set keepBindings from it, and nothing sets it otherwise",
    ({ path }) => {
      const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
      const assignments = [...source.matchAll(/keepBindings:\s*([^,\n]+)/g)].map((match) =>
        match[1]?.trim(),
      );
      expect(assignments).toEqual(["[...KEPT_BINDING_TYPES]", "[...KEPT_BINDING_TYPES]"]);
    },
  );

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
