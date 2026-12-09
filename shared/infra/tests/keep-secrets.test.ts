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
    "$copy: the upload metadata sets keepBindings from it, and nothing sets it otherwise",
    ({ path }) => {
      const source = readFileSync(join(CLOUDFLARE_DIR, path), "utf8");
      const assignments = [...source.matchAll(/keepBindings:\s*([^,\n]+)/g)].map((match) =>
        match[1]?.trim(),
      );
      expect(assignments).toEqual(["[...KEPT_BINDING_TYPES]"]);
    },
  );
});
