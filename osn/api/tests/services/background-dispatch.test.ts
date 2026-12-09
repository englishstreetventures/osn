import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SERVICES_DIR = join(import.meta.dirname, "../../src/services");

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

function codeOf(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

describe("background work dispatch", () => {
  it("dispatches every service-side detached send through the request's sink", () => {
    const offenders = tsFilesUnder(SERVICES_DIR)
      .filter((file) => /\bforkDetach\b/.test(codeOf(file)))
      .map((file) => file.slice(SERVICES_DIR.length + 1));

    expect(offenders).toEqual([]);
  });

  it("routes all twenty-seven known background sites through forkBackground", () => {
    const total = tsFilesUnder(SERVICES_DIR)
      .map((file) => readFileSync(file, "utf8").split("yield* forkBackground(").length - 1)
      .reduce((sum, n) => sum + n, 0);

    expect(total).toBe(27);
  });
});
